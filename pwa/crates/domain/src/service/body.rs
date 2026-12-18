//! Weight, measurements, exercise and water (§4.5, §4.9).

use super::diary::credit_of;
use super::*;
use crate::activities::ACTIVITIES;
use crate::energy::exercise_net_kcal;
use crate::error::gate;
use crate::trend;

/// Weights the app can work with.
pub(super) const KG: (f64, f64) = (25.0, 400.0);

#[derive(Serialize, Clone)]
pub(super) struct WeightPoint {
    pub id: i64,
    pub date: String,
    pub kg: f64,
    pub trend_kg: f64,
    pub source: WeightSource,
}

#[derive(Deserialize)]
struct WeightArgs {
    date: String,
    kg: f64,
    #[serde(default)]
    confirm: Vec<WarningCode>,
}

#[derive(Deserialize)]
struct ExerciseArgs {
    exercise: ExerciseDraft,
}

#[derive(Deserialize)]
struct WaterArgs {
    date: String,
    ml: f64,
}

pub(super) fn exercise_out(x: &Rec<ExerciseRecord>, model: Option<ExerciseModel>) -> Value {
    json!({
        "id": x.id,
        "date": x.v.date,
        "activity_code": x.v.activity_code,
        "name": x.v.name,
        "met": x.v.met,
        "duration_min": x.v.duration_min,
        "net_kcal": x.v.net_kcal,
        "credit_kcal": credit_of(&x.v, model),
    })
}

fn measurement_out(m: &Rec<MeasurementRecord>) -> Value {
    json!({ "id": m.id, "date": m.v.date, "kind": m.v.kind, "cm": m.v.cm })
}

impl<S: Store> E<'_, S> {
    /// Every weigh-in with its trend, oldest first.
    pub(super) fn weight_points(&self) -> Result<Vec<WeightPoint>> {
        let mut all: Vec<Rec<Weight>> = self.list(Filter::All)?;
        order::sort_by(&mut all, |a, b| a.v.date.cmp(&b.v.date));
        let days: Vec<(Day, f64)> =
            all.iter().map(|w| (date::parse(&w.v.date).unwrap_or(0), w.v.kg)).collect();
        let points = all.into_iter().zip(trend::trend(&days));
        Ok(points
            .map(|(w, trend_kg)| WeightPoint {
                id: w.id,
                date: w.v.date,
                kg: w.v.kg,
                trend_kg,
                source: w.v.source,
            })
            .collect())
    }

    /// Raw weigh-ins as (day, kg), oldest first.
    pub(super) fn weigh_ins(&self) -> Result<Vec<(Day, f64)>> {
        let points = self.weight_points()?;
        Ok(points.iter().filter_map(|p| Some((date::parse(&p.date)?, p.kg))).collect())
    }

    /// Trend weight on a day: from the last weigh-in up to then.
    pub(super) fn trend_weight(&self, day: Day) -> Result<Option<f64>> {
        let day = date::text(day);
        let points = self.weight_points()?;
        Ok(points.iter().rev().find(|p| p.date <= day).map(|p| p.trend_kg))
    }

    pub(super) fn weights(&self, a: &Value) -> Result<Value> {
        let (from, to) = self.range(a, i32::MAX)?;
        let (from, to, today) = (date::text(from), date::text(to), date::text(self.today));
        let all = self.weight_points()?;
        let latest = all.iter().rev().find(|p| p.date <= today).cloned();
        let rate = trend::rate_per_week(&self.weigh_ins()?, self.today, 28);
        let profile = self.profile()?;
        let goal_kg = profile.as_ref().and_then(|p| p.goal_weight_kg);
        let range = match (&profile, &latest, goal_kg, rate) {
            (Some(p), Some(l), Some(g), Some(r)) => {
                trend::goal_range(l.trend_kg, g, p.goal, r, self.today)
            }
            _ => None,
        };
        let points: Vec<_> = all.into_iter().filter(|p| p.date >= from && p.date <= to).collect();
        Ok(json!({
            "points": points,
            "latest": latest,
            "rate_kg_per_week": rate,
            "goal_weight_kg": goal_kg,
            "goal_range": range.map(|(a, b)| {
                json!({ "earliest": date::text(a), "latest": date::text(b) })
            }),
        }))
    }

    /// A day that has begun: nobody weighs in tomorrow.
    fn past_day(&self, field: &str, s: &str) -> Result<Day> {
        let day = day_arg(field, s)?;
        if day > self.today.max(self.now.local_day) {
            return Err(Error::field(field, FieldCode::OutOfRange));
        }
        Ok(day)
    }

    /// The warning for a weight far from the trend before that day.
    pub(super) fn check_weight(&self, day: Day, kg: f64) -> Result<Option<Warning>> {
        let last = self.trend_weight(day - 1)?;
        Ok(last.filter(|t| trend::is_unusual(kg, *t)).map(|t| {
            Warning::new(
                WarningCode::UnusualWeight,
                Severity::Confirm,
                &[("kg", json!(kg)), ("trend_kg", json!(t))],
            )
        }))
    }

    pub(super) fn put_weight(&mut self, day: Day, kg: f64) -> Result<()> {
        let v = Weight {
            date: date::text(day),
            kg,
            source: WeightSource::Manual,
        };
        match self.between::<Weight>(day, day)?.into_iter().next() {
            Some(mut rec) => {
                rec.v = v;
                self.save(&mut rec)
            }
            None => self.add(v).map(|_| ()),
        }
    }

    pub(super) fn save_weight(&mut self, a: &Value) -> Result<Value> {
        self.need_consent()?;
        numbers(a, &["kg"])?;
        let p: WeightArgs = args(a)?;
        let day = self.past_day("date", &p.date)?;
        let mut c = Checks::default();
        c.range("kg", p.kg, KG.0, KG.1);
        c.done()?;
        let warning = self.check_weight(day, p.kg)?;
        gate(warning.as_slice(), &p.confirm)?;
        self.put_weight(day, p.kg)?;
        let text = date::text(day);
        Ok(json!(self.weight_points()?.into_iter().find(|w| w.date == text)))
    }

    pub(super) fn measurements(&self, a: &Value) -> Result<Value> {
        let (from, to) = self.range(a, i32::MAX)?;
        let mut all: Vec<Rec<MeasurementRecord>> = self.between(from, to)?;
        order::sort_by(&mut all, |a, b| (&a.v.date, a.id).cmp(&(&b.v.date, b.id)));
        Ok(all.iter().map(measurement_out).collect())
    }

    pub(super) fn save_measurement(&mut self, a: &Value) -> Result<Value> {
        self.need_consent()?;
        numbers(a, &["cm"])?;
        let p: MeasurementRecord = args(a)?;
        let day = self.past_day("date", &p.date)?;
        let mut c = Checks::default();
        c.range("cm", p.cm, 5.0, 400.0);
        c.done()?;
        let same = self.between::<MeasurementRecord>(day, day)?;
        let rec = match same.into_iter().find(|m| m.v.kind == p.kind) {
            Some(mut rec) => {
                rec.v = p;
                self.save(&mut rec)?;
                rec
            }
            None => self.add(p)?,
        };
        Ok(measurement_out(&rec))
    }

    pub(super) fn save_exercise(&mut self, a: &Value) -> Result<Value> {
        let p: ExerciseDraft = args::<ExerciseArgs>(a)?.exercise;
        let day = day_arg("exercise.date", &p.date)?;
        let old = p.id.map(|id| self.get::<ExerciseRecord>(id)).transpose()?;
        let mut c = Checks::default();
        let code = clean(&p.activity_code);
        let known = code.as_ref().and_then(|c| ACTIVITIES.iter().find(|a| a.code == c));
        if code.is_some() && known.is_none() {
            c.fail("exercise.activity_code", FieldCode::Invalid);
        }
        let name = match known {
            Some(a) if p.name.trim().is_empty() => a.name.to_string(),
            _ => check_name(&p.name, "exercise.name", &mut c),
        };
        let (met, duration_min, net_kcal) = if let Some(kcal) = p.active_kcal {
            c.range("exercise.active_kcal", kcal, 0.0, 10_000.0);
            (None, None, kcal)
        } else {
            self.met_kcal(day, p.met.or(known.map(|a| a.met)), p.duration_min, &mut c)?
        };
        c.done()?;
        let v = ExerciseRecord {
            date: date::text(day),
            activity_code: code,
            name,
            met,
            duration_min,
            net_kcal,
            share_pct: old.as_ref().map_or(self.set.exercise_share_pct, |o| o.v.share_pct),
        };
        let rec = match old {
            Some(mut rec) => {
                rec.v = v;
                self.save(&mut rec)?;
                rec
            }
            None => self.add(v)?,
        };
        let targets = self.targets()?;
        let model = super::diary::target_on(&targets, day).map(|t| t.v.exercise_model);
        Ok(exercise_out(&rec, model))
    }

    /// MET, minutes and energy without resting energy, for the weight on that day.
    fn met_kcal(
        &self,
        day: Day,
        met: Option<f64>,
        minutes: Option<f64>,
        c: &mut Checks,
    ) -> Result<(Option<f64>, Option<f64>, f64)> {
        match met {
            None => c.fail("exercise.met", FieldCode::Required),
            Some(m) => c.range("exercise.met", m, 1.0, 25.0),
        }
        match minutes {
            None => c.fail("exercise.duration_min", FieldCode::Required),
            Some(m) => c.range("exercise.duration_min", m, 1.0, 1440.0),
        }
        let (Some(m), Some(min)) = (met, minutes) else {
            return Ok((None, None, 0.0));
        };
        // For days before the first weigh-in, the first one.
        let kg = match self.trend_weight(day)? {
            Some(kg) => Some(kg),
            None => self.weigh_ins()?.first().map(|w| w.1),
        };
        if kg.is_none() {
            c.fail("exercise.met", FieldCode::Invalid);
        }
        Ok((met, minutes, exercise_net_kcal(m, kg.unwrap_or(0.0), min)))
    }

    pub(super) fn add_water(&mut self, a: &Value) -> Result<Value> {
        numbers(a, &["ml"])?;
        let p: WaterArgs = args(a)?;
        let day = day_arg("date", &p.date)?;
        let mut c = Checks::default();
        c.range("ml", p.ml, 1.0, 10_000.0);
        c.done()?;
        let at = self.now.utc.clone();
        self.add(Water {
            date: date::text(day),
            ml: p.ml,
            at,
        })?;
        Ok(Value::Null)
    }
}
