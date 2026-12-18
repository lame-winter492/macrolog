//! Measured expenditure and the weekly check-in (§4.4).
//!
//! Uses the straight line through the raw weigh-ins, not the change in trend weight: the trend
//! lags behind and would put a steady loser's burn 170 to 270 kcal too low (PLAN §7.1).

use crate::date::Day;
use crate::plan::{round10, KCAL_PER_KG};
use crate::trend::{slope, MIN_SPAN, MIN_WEIGH_INS};

pub const WINDOW: i32 = 28;
const MIN_COUNTED: usize = 10;
const MIN_COVERAGE: f64 = 0.7;
pub const MAX_CHANGE: f64 = 150.0;

pub fn measured_tdee(avg_intake_kcal: f64, kg_per_day: f64) -> f64 {
    avg_intake_kcal - kg_per_day * KCAL_PER_KG
}

#[derive(Clone, Debug, PartialEq)]
pub struct Missing {
    pub logged_days: usize,
    pub weigh_ins: usize,
    pub span_days: i32,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Measured {
    pub from: Day,
    pub to: Day,
    pub counted_days: usize,
    pub weigh_ins: usize,
    pub avg_intake_kcal: f64,
    pub weight_change_kg: f64,
    pub tdee_kcal: f64,
}

/// `weigh_ins` and `counted` (day, kcal) may hold more than the window; both in date order.
pub fn measure(
    today: Day,
    weigh_ins: &[(Day, f64)],
    counted: &[(Day, f64)],
) -> Result<Measured, Missing> {
    let first_day = today - WINDOW;
    let in_window = |d: Day| d >= first_day && d < today;
    let w: Vec<_> = weigh_ins.iter().copied().filter(|p| in_window(p.0)).collect();
    let from = w.first().map_or(first_day, |p| p.0);
    let last = w.last().map_or(first_day, |p| p.0);
    let span = last - from;
    // Until the span is long enough its end still moves, so look as far as yesterday.
    let to = if span >= MIN_SPAN { last } else { today - 1 };
    let days: Vec<f64> = counted
        .iter()
        .filter(|(d, _)| *d >= from && *d <= to)
        .map(|(_, kcal)| *kcal)
        .collect();
    let needed = MIN_COUNTED.max((MIN_COVERAGE * f64::from(span) - 1e-9).ceil() as usize);
    let missing = Missing {
        logged_days: needed.saturating_sub(days.len()),
        weigh_ins: MIN_WEIGH_INS.saturating_sub(w.len()),
        span_days: (MIN_SPAN - span).max(0),
    };
    if missing.logged_days > 0 || missing.weigh_ins > 0 || missing.span_days > 0 {
        return Err(missing);
    }
    let per_day = slope(&w).unwrap_or(0.0);
    let avg = days.iter().sum::<f64>() / days.len() as f64;
    Ok(Measured {
        from,
        to,
        counted_days: days.len(),
        weigh_ins: w.len(),
        avg_intake_kcal: avg,
        weight_change_kg: per_day * f64::from(span),
        tdee_kcal: measured_tdee(avg, per_day),
    })
}

/// Outside this the log and the scale don't fit together.
pub fn is_plausible(tdee: f64, resting: f64) -> bool {
    tdee >= resting && tdee <= 2.5 * resting
}

/// The previous estimate moves towards the measured one, at most half way.
pub fn blend(previous: f64, measured: f64, counted_days: usize) -> f64 {
    let w = 0.5 * (counted_days as f64 / f64::from(WINDOW)).min(1.0);
    previous + w * (measured - previous)
}

pub struct Limits {
    pub current_kcal: f64,
    /// Lowest average that keeps every weekday at the floor.
    pub floor_kcal: f64,
    /// Lowest average the safety blocks allow.
    pub block_kcal: f64,
    /// The care notice applies.
    pub care: bool,
}

#[derive(Debug, PartialEq)]
pub struct Proposed {
    pub kcal: f64,
    pub capped: bool,
    pub held: bool,
}

/// The next target for `wanted` kcal. Safety limits win over the limit on the change.
pub fn propose(wanted: f64, l: &Limits) -> Proposed {
    let cur = l.current_kcal;
    let limited = wanted.clamp(cur - MAX_CHANGE, cur + MAX_CHANGE);
    let next = round10(limited);
    // Lowering stops at the floor, or at once while the care notice applies.
    let stop = if l.care { cur } else { l.floor_kcal.min(cur) };
    let kcal = if next < cur { next.max(stop) } else { next }.max(l.block_kcal);
    Proposed {
        kcal,
        capped: limited != wanted && kcal == next,
        held: next < kcal && kcal <= cur,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const L: Limits = Limits {
        current_kcal: 1600.0,
        floor_kcal: 1500.0,
        block_kcal: 1000.0,
        care: false,
    };

    #[test]
    fn proposals() {
        let p = |wanted, l: Limits| propose(wanted, &l);
        let out = |kcal, capped, held| Proposed { kcal, capped, held };
        assert_eq!(p(1643.0, L), out(1640.0, false, false));
        assert_eq!(p(2000.0, L), out(1750.0, true, false));
        assert_eq!(p(1200.0, L), out(1500.0, false, true));
        // Already under the floor: holds.
        assert_eq!(p(1200.0, Limits { current_kcal: 1400.0, ..L }), out(1400.0, false, true));
        assert_eq!(p(1500.0, Limits { care: true, ..L }), out(1600.0, false, true));
        assert_eq!(p(1700.0, Limits { care: true, ..L }), out(1700.0, false, false));
        // A safety limit above the current target isn't delayed by the 150 kcal.
        assert_eq!(p(2300.0, Limits { block_kcal: 2300.0, ..L }), out(2300.0, false, false));
    }
}
