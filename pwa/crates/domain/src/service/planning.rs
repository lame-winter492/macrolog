//! Profile, targets and the weekly check-in (§4.1 to §4.4). Every way to a target goes
//! through the same safety checks.

use super::diary::{target_on, DayFacts};
use super::*;
use crate::adaptive::{self, Limits};
use crate::energy::percentages;
use crate::error::gate;
use crate::plan::{self, As, Body, Field};

/// How long an accepted check-in replaces the formula.
const MEASURED_DAYS: i32 = 56;
const CHECKIN_DAYS: i32 = 7;
const TARGET_NUMBERS: [&str; 4] =
    ["target.kcal", "target.protein_g", "target.carbs_g", "target.fat_g"];

#[derive(Deserialize)]
struct PlanArgs {
    profile: Profile,
    weight_kg: Option<f64>,
    weekday_shift_kcal: Option<Vec<f64>>,
    #[serde(default)]
    confirm: Vec<WarningCode>,
}
#[derive(Deserialize)]
struct TargetArgs {
    target: TargetDraft,
    #[serde(default)]
    confirm: Vec<WarningCode>,
}
#[derive(Deserialize)]
struct BalanceArgs {
    target: TargetDraft,
    field: Field,
    value: f64,
    #[serde(rename = "as")]
    as_: As,
}
#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
enum Answer {
    Accept,
    Keep,
}
#[derive(Deserialize)]
struct AnswerArgs {
    decision: Answer,
    #[serde(default)]
    confirm: Vec<WarningCode>,
}

#[derive(Serialize)]
#[serde(tag = "state", rename_all = "snake_case")]
pub(super) enum CheckinStatus {
    NoPlan,
    Collecting {
        logged_days_needed: usize,
        weigh_ins_needed: usize,
        span_days_needed: i32,
        partial_dates: Vec<String>,
    },
    Waiting {
        next: String,
        last: Option<Box<Checkin>>,
    },
    Implausible {
        measured_kcal: f64,
        partial_dates: Vec<String>,
    },
    Due {
        proposal: Box<Checkin>,
    },
}

fn target_out(t: &Rec<Target>) -> Value {
    let v = &t.v.values;
    let mut out = json!(t.v);
    out["id"] = json!(t.id);
    out["split_pct"] = json!(percentages(v.protein_g, v.carbs_g, v.fat_g));
    out
}

/// Days without a mark that look as if something is missing.
pub(super) fn partial_dates(facts: &[DayFacts]) -> Vec<String> {
    let partial = |f: &&DayFacts| f.reason == Some("looks_partial");
    facts.iter().filter(partial).map(|f| date::text(f.day)).collect()
}

fn check_shift(shift: &[f64], field: &str, c: &mut Checks) {
    let whole = shift.iter().all(|x| x.fract() == 0.0 && x.abs() <= 10_000.0);
    if shift.len() != 7 || !whole || sum(shift.iter().copied()) != 0.0 {
        c.fail(field, FieldCode::Invalid);
    }
}

fn check_target_numbers(t: &TargetDraft) -> Result<()> {
    let mut c = Checks::default();
    c.range("target.kcal", t.kcal, 1.0, 20_000.0);
    c.range("target.protein_g", t.protein_g, 0.0, 5_000.0);
    // Negative carbs are a block with an explanation, not a typing error.
    c.range("target.carbs_g", t.carbs_g, -5_000.0, 5_000.0);
    c.range("target.fat_g", t.fat_g, 0.0, 5_000.0);
    check_shift(&t.weekday_shift_kcal, "target.weekday_shift_kcal", &mut c);
    c.done()
}

/// Limits of the form (§4.2).
pub(super) fn check_profile(q: &Profile, today: Day, c: &mut Checks) {
    c.range("profile.birth_month", f64::from(q.birth_month), 1.0, 12.0);
    let age = plan::age(today, q.birth_year, q.birth_month);
    if !(0..=100).contains(&age) {
        c.fail("profile.birth_year", FieldCode::OutOfRange);
    }
    c.range("profile.height_cm", q.height_cm, 100.0, 250.0);
    if let Some(bf) = q.body_fat_pct {
        c.range("profile.body_fat_pct", bf, 3.0, 70.0);
    }
    c.range("profile.sport_days", f64::from(q.sport_days), 0.0, 7.0);
    let rate = q.rate_kg_per_week;
    match q.goal {
        Goal::Maintain => {}
        // More than 1 kg is a block with an explanation, not a typing error.
        Goal::Lose => c.range("profile.rate_kg_per_week", rate, 0.05, 5.0),
        Goal::Gain => c.range("profile.rate_kg_per_week", rate, 0.05, plan::MAX_GAIN_RATE),
    }
    if let Some(kg) = q.goal_weight_kg {
        c.range("profile.goal_weight_kg", kg, body::KG.0, body::KG.1);
    }
    c.range("profile.protein_g_per_kg", q.protein_g_per_kg, 0.5, 3.0);
    c.range("profile.fat_pct", q.fat_pct, 15.0, 50.0);
    if q.exercise_model == ExerciseModel::Adaptive {
        c.fail("profile.exercise_model", FieldCode::Invalid);
    }
}

impl<S: Store> E<'_, S> {
    pub(super) fn profile(&self) -> Result<Option<Profile>> {
        self.setting("profile")
    }

    /// Answered check-ins, oldest first.
    fn checkins(&self) -> Result<Vec<Checkin>> {
        let mut all: Vec<Rec<Checkin>> = self.list(Filter::All)?;
        order::sort_by(&mut all, |a, b| (&a.v.date, a.id).cmp(&(&b.v.date, b.id)));
        Ok(all.into_iter().map(|r| Checkin { id: r.id, ..r.v }).collect())
    }

    /// The burn from a check-in accepted in the last 8 weeks.
    fn measured_tdee(&self) -> Result<Option<f64>> {
        let recent = |c: &&Checkin| {
            c.decision == Some(Decision::Accepted)
                && date::parse(&c.date).is_some_and(|d| d >= self.today - MEASURED_DAYS)
        };
        Ok(self.checkins()?.iter().rev().find(recent).map(|c| c.tdee_kcal))
    }

    // ---- plan ----

    /// Reads a plan form and checks every field. Gives the weight to calculate with.
    fn plan_arg(&self, a: &Value) -> Result<(PlanArgs, f64)> {
        numbers(
            a,
            &[
                "profile.birth_year",
                "profile.birth_month",
                "profile.height_cm",
                "profile.sport_days",
                "profile.rate_kg_per_week",
                "profile.protein_g_per_kg",
                "profile.fat_pct",
            ],
        )?;
        let mut p: PlanArgs = args(a)?;
        if p.profile.goal == Goal::Maintain {
            p.profile.rate_kg_per_week = 0.0;
        }
        let mut c = Checks::default();
        check_profile(&p.profile, self.today, &mut c);
        let kg = p.weight_kg.or(self.trend_weight(self.today)?);
        match (kg, p.weight_kg) {
            (None, _) => c.fail("weight_kg", FieldCode::Required),
            (_, Some(typed)) => c.range("weight_kg", typed, body::KG.0, body::KG.1),
            _ => {}
        }
        c.done()?;
        Ok((p, kg.unwrap_or_default()))
    }

    pub(super) fn preview_plan(&self, a: &Value) -> Result<Value> {
        let (p, kg) = self.plan_arg(a)?;
        Ok(json!(plan::calculate(&p.profile, kg, self.today, self.measured_tdee()?)))
    }

    pub(super) fn save_plan(&mut self, a: &Value) -> Result<Value> {
        self.need_consent()?;
        let (p, kg) = self.plan_arg(a)?;
        let measured = self.measured_tdee()?;
        let calc = plan::calculate(&p.profile, kg, self.today, measured);
        let b = plan::body(&p.profile, kg, self.today, measured);
        // Under 13 there is no plan at all, and the block below says so.
        if p.profile.goal == Goal::Gain && (13..18).contains(&b.age) {
            return Err(Error::field("profile.goal", FieldCode::Invalid));
        }
        let floor = plan::floor(Some(p.profile.sex_for_calc));
        let mut draft = TargetDraft {
            kcal: calc.target_kcal,
            protein_g: calc.protein_g,
            carbs_g: (calc.target_kcal - 4.0 * calc.protein_g - 9.0 * calc.fat_g) / 4.0,
            fat_g: calc.fat_g,
            weekday_shift_kcal: vec![0.0; 7],
        };
        if let Some(shift) = p.weekday_shift_kcal {
            let mut c = Checks::default();
            check_shift(&shift, "weekday_shift_kcal", &mut c);
            c.done()?;
            draft.weekday_shift_kcal = shift;
        } else if let Some(t) = target_on(&self.targets()?, self.today) {
            // The shift stays, unless the new target leaves no room for it: the form that sent
            // this doesn't show it, so a block would be a dead end.
            let shifted = TargetDraft {
                weekday_shift_kcal: t.v.values.weekday_shift_kcal.clone(),
                ..draft.clone()
            };
            let w = plan::check_target(&shifted, floor, Some(&b));
            if !w.iter().any(|w| w.severity == Severity::Block) {
                draft = shifted;
            }
        }
        let mut warnings = plan::check_target(&draft, floor, Some(&b));
        let goal = |w: &&Warning| w.code == WarningCode::GoalWeightTooLow;
        warnings.extend(calc.warnings.iter().filter(goal).cloned());
        if p.weight_kg.is_some() {
            warnings.extend(self.check_weight(self.today, kg)?);
        }
        gate(&warnings, &p.confirm)?;

        self.put_setting("profile", &p.profile)?;
        if p.weight_kg.is_some() {
            self.put_weight(self.today, kg)?;
        }
        let model = match measured {
            Some(_) => ExerciseModel::Adaptive,
            None => p.profile.exercise_model,
        };
        self.start_target(draft, Origin::Plan, model)?;
        self.plan_state()
    }

    /// Starts a target today, in place of those that start today or later.
    fn start_target(&mut self, values: TargetDraft, origin: Origin, model: ExerciseModel) -> Result<()> {
        let today = date::text(self.today);
        let mut same = None;
        for t in self.targets()? {
            if t.v.valid_from == today && same.is_none() {
                same = Some(t);
            } else if t.v.valid_from >= today {
                self.remove(t)?;
            }
        }
        let v = Target {
            valid_from: today,
            values,
            origin,
            exercise_model: model,
        };
        match same {
            Some(mut rec) => {
                rec.v = v;
                self.save(&mut rec)
            }
            None => self.add(v).map(|_| ()),
        }
    }

    pub(super) fn plan_state(&self) -> Result<Value> {
        let profile = self.profile()?;
        let kg = self.trend_weight(self.today)?;
        let measured = self.measured_tdee()?;
        let targets = self.targets()?;
        let calc = match (&profile, kg) {
            (Some(p), Some(kg)) => Some(plan::calculate(p, kg, self.today, measured)),
            _ => None,
        };
        let mut checkins = self.checkins()?;
        checkins.reverse();
        Ok(json!({
            "profile": profile,
            "weight_kg": kg,
            "target": target_on(&targets, self.today).map(target_out),
            "calc": calc,
            "history": targets.iter().rev().map(target_out).collect::<Vec<_>>(),
            "checkin": self.checkin_status()?,
            "checkins": checkins,
        }))
    }

    // ---- targets by hand ----

    /// The floor, and the body as far as profile and weight are known.
    fn safety(&self) -> Result<(f64, Option<Body>)> {
        let Some(p) = self.profile()? else {
            return Ok((plan::floor(None), None));
        };
        let measured = self.measured_tdee()?;
        let kg = self.trend_weight(self.today)?;
        let floor = plan::floor(Some(p.sex_for_calc));
        Ok((floor, kg.map(|kg| plan::body(&p, kg, self.today, measured))))
    }

    pub(super) fn balance_target(&self, a: &Value) -> Result<Value> {
        numbers(a, &TARGET_NUMBERS)?;
        numbers(a, &["value"])?;
        let p: BalanceArgs = args(a)?;
        check_target_numbers(&p.target)?;
        let max = match (p.as_, p.field) {
            (As::Percent, Field::Kcal) => return Err(Error::field("as", FieldCode::Invalid)),
            (As::Percent, _) => 100.0,
            (As::Amount, Field::Kcal) => 20_000.0,
            (As::Amount, _) => 5_000.0,
        };
        let mut c = Checks::default();
        c.range("value", p.value, 0.0, max);
        c.done()?;
        let mut t = plan::balance(&p.target, p.field, p.value, p.as_);
        let (floor, body) = self.safety()?;
        let warnings = plan::check_target(&t, floor, body.as_ref());
        // The warning carries the figures; the form never shows a negative number.
        t.carbs_g = t.carbs_g.max(0.0);
        Ok(json!({
            "split_pct": percentages(t.protein_g, t.carbs_g, t.fat_g),
            "target": t,
            "warnings": warnings,
        }))
    }

    pub(super) fn save_target(&mut self, a: &Value) -> Result<Value> {
        numbers(a, &TARGET_NUMBERS)?;
        let p: TargetArgs = args(a)?;
        check_target_numbers(&p.target)?;
        let t = p.target;
        let (floor, body) = self.safety()?;
        let warnings = plan::check_target(&t, floor, body.as_ref());
        let of = 4.0 * t.protein_g + 4.0 * t.carbs_g + 9.0 * t.fat_g;
        let negative = warnings.iter().any(|w| w.code == WarningCode::NegativeCarbs);
        if !negative && (of - t.kcal).abs() > 10.0 {
            return Err(Error::field("target.kcal", FieldCode::Invalid));
        }
        gate(&warnings, &p.confirm)?;
        let model = match (self.measured_tdee()?, self.profile()?) {
            (Some(_), _) => ExerciseModel::Adaptive,
            (None, Some(p)) => p.exercise_model,
            (None, None) => ExerciseModel::Static,
        };
        // Spreading the same target over the week differently doesn't make it the user's own.
        let origin = match target_on(&self.targets()?, self.today) {
            Some(now) if now.v.origin != Origin::Migrated && now.v.values.same_figures(&t) => now.v.origin,
            _ => Origin::Manual,
        };
        self.start_target(t, origin, model)?;
        self.plan_state()
    }

    // ---- check-in ----

    pub(super) fn checkin_status(&self) -> Result<CheckinStatus> {
        let targets = self.targets()?;
        let (Some(profile), Some(target)) = (self.profile()?, target_on(&targets, self.today)) else {
            return Ok(CheckinStatus::NoPlan);
        };
        let last = self.checkins()?.pop().map(Box::new);
        // A date in the future (the clock was wrong) doesn't make anyone wait.
        let next = |from: &str| {
            let from = date::parse(from)?;
            let wait = (0..CHECKIN_DAYS).contains(&(self.today - from));
            wait.then(|| date::text(from + CHECKIN_DAYS))
        };
        if let Some(next) = last.as_ref().and_then(|c| next(&c.date)) {
            return Ok(CheckinStatus::Waiting { next, last });
        }
        let facts = self.facts(self.today - adaptive::WINDOW, self.today - 1)?;
        let partial = partial_dates(&facts);
        let counted: Vec<(Day, f64)> =
            facts.iter().filter(|f| f.counted()).map(|f| (f.day, f.kcal)).collect();
        let m = match adaptive::measure(self.today, &self.weigh_ins()?, &counted) {
            Ok(m) => m,
            Err(missing) => {
                return Ok(CheckinStatus::Collecting {
                    logged_days_needed: missing.logged_days,
                    weigh_ins_needed: missing.weigh_ins,
                    span_days_needed: missing.span_days,
                    partial_dates: partial,
                })
            }
        };
        if let Some(next) = targets.first().and_then(|t| next(&t.v.valid_from)) {
            return Ok(CheckinStatus::Waiting { next, last });
        }
        let kg = self.trend_weight(self.today)?.unwrap_or_default();
        let formula = plan::body(&profile, kg, self.today, None);
        if !adaptive::is_plausible(m.tdee_kcal, plan::resting(&profile, kg, formula.age).0) {
            return Ok(CheckinStatus::Implausible {
                measured_kcal: m.tdee_kcal,
                partial_dates: partial,
            });
        }
        let previous = last.map_or(formula.tdee_kcal, |c| c.tdee_kcal);
        let tdee = adaptive::blend(previous, m.tdee_kcal, m.counted_days);
        let b = Body {
            tdee_kcal: tdee,
            ..formula
        };
        let no_deficit = b.no_deficit_reason().is_some();
        let change = plan::adjustment(&profile);
        let change = if no_deficit { change.max(0.0) } else { change };

        // Limits hold on every weekday, so a day below the average raises them.
        let current = &target.v.values;
        let down = -current.lowest_shift();
        let floor = plan::floor(Some(profile.sex_for_calc));
        let by_day = if no_deficit { b.lowest_target() } else { plan::HARD_FLOOR };
        let next = adaptive::propose(
            tdee + change,
            &Limits {
                current_kcal: current.kcal,
                floor_kcal: floor + down,
                block_kcal: b.lowest_target().max(by_day + down),
                care: self.care()?.is_some(),
            },
        );
        let (protein_g, carbs_g, fat_g) = plan::macros(next.kcal, &profile, kg);
        let mut draft = TargetDraft {
            kcal: next.kcal,
            protein_g,
            carbs_g,
            fat_g,
            weekday_shift_kcal: current.weekday_shift_kcal.clone(),
        };
        let warnings = plan::check_target(&draft, floor, Some(&b));
        draft.carbs_g = carbs_g.max(0.0);
        Ok(CheckinStatus::Due {
            proposal: Box::new(Checkin {
                id: 0,
                date: date::text(self.today),
                window_from: date::text(m.from),
                window_to: date::text(m.to),
                counted_days: m.counted_days,
                weigh_ins: m.weigh_ins,
                avg_intake_kcal: m.avg_intake_kcal,
                weight_change_kg: m.weight_change_kg,
                measured_tdee_kcal: m.tdee_kcal,
                previous_tdee_kcal: previous,
                tdee_kcal: tdee,
                previous_target_kcal: current.kcal,
                target: draft,
                capped: next.capped,
                held: next.held,
                warnings,
                decision: None,
            }),
        })
    }

    pub(super) fn answer_checkin(&mut self, a: &Value) -> Result<Value> {
        let p: AnswerArgs = args(a)?;
        let CheckinStatus::Due { proposal } = self.checkin_status()? else {
            return Err(Error::bad_request("There is no check-in to answer"));
        };
        let mut c = *proposal;
        c.decision = Some(match p.decision {
            Answer::Accept => {
                gate(&c.warnings, &p.confirm)?;
                self.start_target(c.target.clone(), Origin::Checkin, ExerciseModel::Adaptive)?;
                Decision::Accepted
            }
            Answer::Keep => Decision::Kept,
        });
        self.add(c)?;
        self.plan_state()
    }
}
