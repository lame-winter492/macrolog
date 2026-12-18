//! Averages, the nutrient report and notices (§4.4, §4.8, §4.10). Averages use counted days
//! only.

use super::diary::DayFacts;
use super::planning::{partial_dates, CheckinStatus};
use super::*;
use crate::energy::EnergyShare;
use crate::nutrients::{Nutrients, Totals, N};
use crate::{plan, reference, trend};

const CARE_DAYS: i32 = 28;
const CHECKIN_DUE_DAYS: i32 = 2;
const PARTIAL_DAYS: i32 = 14;
/// Longest period of a report, about 100 years.
const MAX_DAYS: i32 = 36_600;

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
enum NoticeKind {
    Care,
    CheckinDue,
    PartialDays,
}

/// Values of everything logged on the counted days.
fn counted_values(facts: &[DayFacts]) -> impl Iterator<Item = &Nutrients> {
    let days = facts.iter().filter(|f| f.counted());
    days.flat_map(|f| f.entries.iter().map(|e| &e.v.nutrients))
}

fn average(v: &[f64]) -> Option<f64> {
    (!v.is_empty()).then(|| v.iter().sum::<f64>() / v.len() as f64)
}

/// Average target over the counted days that have one.
fn avg_target(facts: &[DayFacts]) -> Option<f64> {
    let counted = facts.iter().filter(|f| f.counted());
    average(&counted.filter_map(DayFacts::full_target).collect::<Vec<_>>())
}

impl<S: Store> E<'_, S> {
    fn period(&self, facts: &[DayFacts]) -> Value {
        let logged = facts.iter().filter(|f| !f.entries.is_empty() && f.day <= self.today).count();
        let days = facts.iter().filter(|f| f.counted()).count();
        let (avg, share) = if days == 0 {
            (Value::Null, Value::Null)
        } else {
            let t = Totals::of(counted_values(facts));
            let per_day = |n: N| t[n].value.map(|v| v / days as f64);
            let avg = json!({
                "kcal": per_day(N::Kcal),
                "protein_g": per_day(N::Protein),
                "carbs_g": per_day(N::Carbs),
                "fat_g": per_day(N::Fat),
            });
            let parts = counted_values(facts).map(|n| (n.kcal(), EnergyShare::of(n)));
            (avg, json!(EnergyShare::mix(parts)))
        };
        json!({
            "from": facts.first().map(|f| date::text(f.day)),
            "to": facts.last().map(|f| date::text(f.day)),
            "days": facts.len(),
            "logged_days": logged,
            "counted_days": days,
            "avg": avg,
            "share": share,
            "avg_target_kcal": avg_target(facts),
            "partial_dates": partial_dates(facts),
        })
    }

    pub(super) fn summary(&self, a: &Value) -> Result<Value> {
        let (from, to) = self.range(a, MAX_DAYS)?;
        Ok(self.period(&self.facts(from, to)?))
    }

    pub(super) fn weeks(&self, a: &Value) -> Result<Value> {
        let (from, to) = self.range(a, MAX_DAYS)?;
        let first = match self.set.week_start {
            WeekStart::Monday => 0,
            WeekStart::Saturday => 5,
            WeekStart::Sunday => 6,
        };
        let back = |d: Day| (date::weekday(d) as i32 - first).rem_euclid(7);
        let facts = self.facts(from - back(from), to + 6 - back(to))?;
        Ok(facts.chunks(7).map(|w| self.period(w)).collect())
    }

    pub(super) fn nutrients(&self, a: &Value) -> Result<Value> {
        let (from, to) = self.range(a, MAX_DAYS)?;
        let facts = self.facts(from, to)?;
        let days = facts.iter().filter(|f| f.counted()).count();
        let totals = Totals::of(counted_values(&facts));
        let per_day = |n: N| totals[n].value.filter(|_| days > 0).map(|v| v / days as f64);
        let energy = avg_target(&facts).or(per_day(N::Kcal));
        let rows = N::ALL.iter().map(|n| {
            json!({
                "key": n.key(),
                "avg_per_day": per_day(*n),
                "known": totals[*n].known,
                "of": totals[*n].of,
                "reference": reference::reference(*n, self.set.region, energy),
            })
        });
        Ok(rows.collect())
    }

    // ---- notices ----

    /// Why the care notice applies, also after it was closed (§4.10).
    pub(super) fn care(&self) -> Result<Option<&'static str>> {
        let facts = self.facts(self.today - 14, self.today - 1)?;
        // Days that look partial count here, so eating very little isn't taken for bad logging.
        let logged = |f: &&DayFacts| !f.entries.is_empty() && f.mark != DayMark::Incomplete;
        let logged: Vec<f64> = facts.iter().filter(logged).map(|f| f.kcal).collect();
        let floor = plan::floor(self.profile()?.map(|p| p.sex_for_calc));
        if logged.len() >= 10 && average(&logged).is_some_and(|kcal| kcal < floor) {
            return Ok(Some("low_intake"));
        }
        let rate = trend::rate_per_week(&self.weigh_ins()?, self.today, 21);
        Ok(rate.filter(|r| *r < -plan::MAX_RATE - 1e-9).map(|_| "fast_loss"))
    }

    fn recent_partial(&self) -> Result<Vec<String>> {
        Ok(partial_dates(&self.facts(self.today - PARTIAL_DAYS, self.today - 1)?))
    }

    pub(super) fn notices(&self) -> Result<Vec<Value>> {
        let seen: NoticesSeen = self.setting("notices")?.unwrap_or_default();
        let closed = |day: &Option<String>, days: i32| {
            let day = day.as_deref().and_then(date::parse);
            day.is_some_and(|d| (0..days).contains(&(self.today - d)))
        };
        let mut out = Vec::new();
        if let Some(reason) = self.care()?.filter(|_| !closed(&seen.care, CARE_DAYS)) {
            let helplines = reference::helplines(self.set.region);
            out.push(json!({ "kind": "care", "reason": reason, "helplines": helplines }));
        }
        if !closed(&seen.checkin_due, CHECKIN_DUE_DAYS)
            && matches!(self.checkin_status()?, CheckinStatus::Due { .. })
        {
            out.push(json!({ "kind": "checkin_due" }));
        }
        let mut dates = self.recent_partial()?;
        dates.retain(|d| !seen.partial_days.contains(d));
        if !dates.is_empty() {
            out.push(json!({ "kind": "partial_days", "dates": dates }));
        }
        Ok(out)
    }

    pub(super) fn dismiss_notice(&mut self, a: &Value) -> Result<Value> {
        #[derive(Deserialize)]
        struct A {
            kind: NoticeKind,
        }
        let mut seen: NoticesSeen = self.setting("notices")?.unwrap_or_default();
        let today = Some(date::text(self.today));
        match args::<A>(a)?.kind {
            NoticeKind::Care => seen.care = today,
            NoticeKind::CheckinDue => seen.checkin_due = today,
            NoticeKind::PartialDays => seen.partial_days = self.recent_partial()?,
        }
        self.put_setting("notices", &seen)?;
        Ok(Value::Null)
    }
}
