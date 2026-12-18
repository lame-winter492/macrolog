//! Trend weight, rate of change and the goal date range (§4.5).

use crate::date::Day;
use crate::model::Goal;

/// A whole power by multiplying, so every platform gets the same bits.
fn pow(base: f64, mut n: u32) -> f64 {
    let (mut out, mut b) = (1.0, base);
    while n > 0 {
        if n & 1 == 1 {
            out *= b;
        }
        b *= b;
        n >>= 1;
    }
    out
}

/// How much a weigh-in counts after a gap of so many days.
pub fn gap_weight(days: i32) -> f64 {
    1.0 - pow(0.9, days.max(0) as u32)
}

/// Trend value after each weigh-in. `points` are in date order, one per day.
pub fn trend(points: &[(Day, f64)]) -> Vec<f64> {
    let mut out: Vec<f64> = Vec::with_capacity(points.len());
    for (i, (day, kg)) in points.iter().enumerate() {
        out.push(match out.last() {
            None => *kg,
            Some(t) => t + gap_weight(day - points[i - 1].0) * (kg - t),
        });
    }
    out
}

/// Kilograms per day of the least-squares line through raw weigh-ins.
pub fn slope(points: &[(Day, f64)]) -> Option<f64> {
    let n = points.len() as f64;
    let first = points.first()?.0;
    let x = |d: Day| f64::from(d - first);
    let mx = points.iter().map(|p| x(p.0)).sum::<f64>() / n;
    let my = points.iter().map(|p| p.1).sum::<f64>() / n;
    let var: f64 = points.iter().map(|p| (x(p.0) - mx) * (x(p.0) - mx)).sum();
    let cov: f64 = points.iter().map(|p| (x(p.0) - mx) * (p.1 - my)).sum();
    (var > 0.0).then(|| cov / var)
}

pub const MIN_SPAN: i32 = 14;
pub const MIN_WEIGH_INS: usize = 6;

/// kg per week over the `window` days up to today, or `None` without 14 days of span and 6
/// weigh-ins.
pub fn rate_per_week(points: &[(Day, f64)], today: Day, window: i32) -> Option<f64> {
    let recent: Vec<_> = points
        .iter()
        .copied()
        .filter(|(d, _)| *d <= today && *d > today - window)
        .collect();
    let span = recent.last()?.0 - recent.first()?.0;
    if span < MIN_SPAN || recent.len() < MIN_WEIGH_INS {
        return None;
    }
    slope(&recent).map(|s| s * 7.0)
}

/// When the goal would be reached at a quarter faster and a quarter slower than now.
pub fn goal_range(
    trend_kg: f64,
    goal_kg: f64,
    goal: Goal,
    rate_per_week: f64,
    today: Day,
) -> Option<(Day, Day)> {
    let left = goal_kg - trend_kg;
    let reached = match goal {
        Goal::Lose => left >= 0.0,
        Goal::Gain => left <= 0.0,
        Goal::Maintain => left == 0.0,
    };
    if reached || rate_per_week.abs() < 0.1 || (left > 0.0) != (rate_per_week > 0.0) {
        return None;
    }
    let days = |speed: f64| (left / (rate_per_week * speed) * 7.0).ceil();
    let (early, late) = (days(1.25), days(0.75));
    (early <= 730.0).then(|| (today + early as Day, today + late as Day))
}

/// More than 5% away from the last trend value: probably a typo.
pub fn is_unusual(kg: f64, trend_kg: f64) -> bool {
    (kg - trend_kg).abs() > 0.05 * trend_kg
}
