//! Expenditure, goal, safety limits and macros (§4.1 to §4.3).

use crate::date::{civil, Day};
use crate::energy::percentages;
use crate::model::*;
use serde::{Deserialize, Serialize};
use serde_json::json;

pub const KCAL_PER_KG: f64 = 7700.0;
pub const HARD_FLOOR: f64 = 800.0;
pub const MAX_RATE: f64 = 1.0;
/// Highest rate offered for gaining. Ours: the research gives no limit.
pub const MAX_GAIN_RATE: f64 = 0.5;
const LOSE_RATES: &[f64] = &[0.25, 0.5, 0.75, 1.0];
const GAIN_RATES: &[f64] = &[0.25, 0.5];
const MIN_BMI: f64 = 18.5;

/// Rounded to 10, half away from zero.
pub fn round10(x: f64) -> f64 {
    (x / 10.0).round() * 10.0
}

/// Daily energy behind a weekly rate.
pub fn kcal_per_day(kg_per_week: f64) -> f64 {
    kg_per_week * KCAL_PER_KG / 7.0
}

/// In the birth month itself the person still counts as younger.
pub fn age(today: Day, birth_year: i32, birth_month: i32) -> i32 {
    let (y, m, _) = civil(today);
    y - birth_year - i32::from(m <= birth_month)
}

pub fn bmi(kg: f64, height_cm: f64) -> f64 {
    let m = height_cm / 100.0;
    kg / (m * m)
}

pub fn mifflin(sex: Sex, kg: f64, cm: f64, age: i32) -> f64 {
    let c = match sex {
        Sex::Male => 5.0,
        Sex::Female => -161.0,
        Sex::Midpoint => -78.0,
    };
    10.0 * kg + 6.25 * cm - 5.0 * f64::from(age) + c
}

pub fn cunningham(kg: f64, body_fat_pct: f64) -> f64 {
    500.0 + 22.0 * kg * (1.0 - body_fat_pct / 100.0)
}

pub fn resting(p: &Profile, kg: f64, age: i32) -> (f64, &'static str) {
    match p.body_fat_pct {
        Some(bf) => (cunningham(kg, bf), "cunningham"),
        None => (mifflin(p.sex_for_calc, kg, p.height_cm, age), "mifflin"),
    }
}

pub fn pal(p: &Profile) -> f64 {
    // Tenths add up exactly, so 1.4 + 0.1 is 1.5 and not 1.4999….
    let job = match p.job {
        Job::Immobile => 12,
        Job::Seated => 14,
        Job::SeatedMoving => 16,
        Job::OnFeet => 18,
        Job::Physical => 20,
    };
    let leisure = i32::from(p.active_leisure);
    let sport = if p.exercise_model == ExerciseModel::LowPal {
        0
    } else {
        match p.sport_days {
            ..=0 => 0,
            1..=2 => 1,
            3 => 2,
            _ => 3,
        }
    };
    f64::from((job + leisure + sport).min(24)) / 10.0
}

pub fn floor(sex: Option<Sex>) -> f64 {
    match sex {
        Some(Sex::Male) => 1500.0,
        Some(Sex::Midpoint) => 1350.0,
        Some(Sex::Female) | None => 1200.0,
    }
}

/// What the safety checks need to know about a person. Needs a profile and a weight.
#[derive(Clone, Debug)]
pub struct Body {
    pub age: i32,
    pub bmi: f64,
    pub pregnancy: Pregnancy,
    pub tdee_kcal: f64,
}

impl Body {
    pub fn no_deficit_reason(&self) -> Option<&'static str> {
        if self.age < 18 {
            Some("under_18")
        } else if self.pregnancy != Pregnancy::None {
            Some("pregnancy")
        } else if self.bmi < MIN_BMI {
            Some("bmi")
        } else {
            None
        }
    }
    /// The lowest target the blocks allow.
    pub fn lowest_target(&self) -> f64 {
        let by_rule = match self.no_deficit_reason() {
            Some(_) => self.tdee_kcal,
            None => self.tdee_kcal - kcal_per_day(MAX_RATE),
        };
        round10(by_rule).max(HARD_FLOOR)
    }
}

/// Safety and range checks for any target, however it came about (§4.2, §4.3).
pub fn check_target(t: &TargetDraft, floor_kcal: f64, body: Option<&Body>) -> Vec<Warning> {
    use Severity::*;
    use WarningCode::*;
    let mut out = Vec::new();
    let mut warn = |code, severity, params: &[(&str, serde_json::Value)]| {
        out.push(Warning::new(code, severity, params));
    };
    let lowest = t.kcal + t.lowest_shift();

    let fixed = 4.0 * t.protein_g + 9.0 * t.fat_g;
    if t.carbs_g + t.lowest_shift() / 4.0 < -1e-9 || fixed > t.kcal + 10.0 {
        warn(
            NegativeCarbs,
            Block,
            &[("kcal", json!(lowest)), ("protein_fat_kcal", json!(fixed))],
        );
    }
    let floor_figures = [("kcal", json!(lowest)), ("floor_kcal", json!(floor_kcal))];
    if lowest < HARD_FLOOR {
        warn(Below800, Block, &floor_figures);
    } else if lowest < floor_kcal {
        warn(BelowFloor, Confirm, &floor_figures);
    }

    if let Some(b) = body {
        if b.age < 13 {
            warn(Under13, Block, &[]);
        }
        let min_kcal = b.lowest_target();
        // Compared after rounding, so a plan at exactly 1 kg a week passes.
        if t.kcal < round10(b.tdee_kcal - kcal_per_day(MAX_RATE)) {
            let rate = (b.tdee_kcal - t.kcal) * 7.0 / KCAL_PER_KG;
            warn(
                RateTooFast,
                Block,
                &[("rate_kg_per_week", json!(rate)), ("min_kcal", json!(min_kcal))],
            );
        }
        if let Some(reason) = b.no_deficit_reason() {
            if lowest < round10(b.tdee_kcal) {
                warn(
                    DeficitNotAllowed,
                    Block,
                    &[("reason", json!(reason)), ("min_kcal", json!(min_kcal))],
                );
            }
        }
        let deficit = b.tdee_kcal - lowest;
        if deficit > 750.0 {
            warn(LargeDeficit, Info, &[("deficit_kcal", json!(deficit))]);
        }
        if b.age < 19 || b.age > 78 {
            warn(RoughEstimate, Info, &[]);
        }
    }

    let carbs = 4.0 * t.carbs_g.max(0.0);
    let sum = fixed + carbs;
    if sum > 0.0 {
        for (code, kcal, min, max) in [
            (ProteinOutsideRange, 4.0 * t.protein_g, 10.0, 35.0),
            (FatOutsideRange, 9.0 * t.fat_g, 20.0, 35.0),
            (CarbsOutsideRange, carbs, 45.0, 60.0),
        ] {
            let pct = kcal / sum * 100.0;
            if pct < min - 1e-9 || pct > max + 1e-9 {
                let figures = [("pct", json!(pct)), ("min_pct", json!(min)), ("max_pct", json!(max))];
                warn(code, Info, &figures);
            }
        }
    }
    out
}

#[derive(Serialize, Clone, Debug)]
pub struct Allowed {
    pub goal: Goal,
    pub rates: Vec<f64>,
}

/// `PlanCalc` in api.ts: every step of how a target came about.
#[derive(Serialize, Clone, Debug)]
pub struct PlanCalc {
    pub weight_kg: f64,
    pub age_years: i32,
    pub bmi: f64,
    pub resting_kcal: f64,
    pub resting_formula: &'static str,
    pub pal: Option<f64>,
    pub tdee_kcal: f64,
    pub tdee_source: &'static str,
    pub adjustment_kcal: f64,
    pub raw_target_kcal: f64,
    pub target_kcal: f64,
    pub protein_g: f64,
    pub carbs_g: f64,
    pub fat_g: f64,
    pub split_pct: Percentages,
    pub protein_weight_kg: f64,
    pub protein_weight_source: &'static str,
    pub allowed: Vec<Allowed>,
    pub no_deficit_reason: Option<&'static str>,
    pub warnings: Vec<Warning>,
}

/// Weight that protein is based on. With a BMI of 30 or more it isn't the current one.
pub fn protein_weight(p: &Profile, kg: f64) -> (f64, &'static str) {
    if bmi(kg, p.height_cm) < 30.0 {
        return (kg, "current");
    }
    match p.goal_weight_kg {
        Some(goal) if goal < kg => (goal, "goal"),
        _ => {
            let m = p.height_cm / 100.0;
            (25.0 * m * m, "bmi25")
        }
    }
}

/// Protein first, then fat, carbs take the rest. Carbs may come out negative here.
pub fn macros(kcal: f64, p: &Profile, kg: f64) -> (f64, f64, f64) {
    let protein = p.protein_g_per_kg * protein_weight(p, kg).0;
    let fat = p.fat_pct / 100.0 * kcal / 9.0;
    (protein, (kcal - 4.0 * protein - 9.0 * fat) / 4.0, fat)
}

/// Signed daily change for a goal.
pub fn adjustment(p: &Profile) -> f64 {
    match p.goal {
        Goal::Lose => -kcal_per_day(p.rate_kg_per_week),
        Goal::Maintain => 0.0,
        Goal::Gain => kcal_per_day(p.rate_kg_per_week),
    }
}

pub fn body(p: &Profile, kg: f64, today: Day, measured_tdee: Option<f64>) -> Body {
    let age = age(today, p.birth_year, p.birth_month);
    Body {
        age,
        bmi: bmi(kg, p.height_cm),
        pregnancy: p.pregnancy,
        tdee_kcal: measured_tdee.unwrap_or_else(|| resting(p, kg, age).0 * pal(p)),
    }
}

/// Target and steps for a profile and weight. `measured_tdee` comes from an accepted
/// check-in and replaces the formula.
pub fn calculate(p: &Profile, kg: f64, today: Day, measured_tdee: Option<f64>) -> PlanCalc {
    let b = body(p, kg, today, measured_tdee);
    let (resting_kcal, resting_formula) = resting(p, kg, b.age);
    let adjustment_kcal = adjustment(p);
    let raw = b.tdee_kcal + adjustment_kcal;
    let target_kcal = round10(raw);
    let (protein_g, carbs, fat_g) = macros(target_kcal, p, kg);
    let draft = TargetDraft {
        kcal: target_kcal,
        protein_g,
        carbs_g: carbs,
        fat_g,
        weekday_shift_kcal: vec![0.0; 7],
    };
    let mut warnings = check_target(&draft, floor(Some(p.sex_for_calc)), Some(&b));
    let m = p.height_cm / 100.0;
    let min_goal = MIN_BMI * m * m;
    if p.goal_weight_kg.is_some_and(|g| g < min_goal) {
        warnings.push(Warning::new(
            WarningCode::GoalWeightTooLow,
            Severity::Block,
            &[("min_kg", json!(min_goal))],
        ));
    }

    let no_deficit_reason = b.no_deficit_reason();
    let mut allowed = Vec::new();
    if no_deficit_reason.is_none() {
        let fits = |r: &f64| round10(b.tdee_kcal - kcal_per_day(*r)) >= HARD_FLOOR;
        allowed.push(Allowed {
            goal: Goal::Lose,
            rates: LOSE_RATES.iter().copied().filter(fits).collect(),
        });
    }
    allowed.push(Allowed {
        goal: Goal::Maintain,
        rates: vec![],
    });
    if b.age >= 18 {
        allowed.push(Allowed {
            goal: Goal::Gain,
            rates: GAIN_RATES.to_vec(),
        });
    }

    let carbs_g = carbs.max(0.0);
    let (protein_weight_kg, protein_weight_source) = protein_weight(p, kg);
    PlanCalc {
        weight_kg: kg,
        age_years: b.age,
        bmi: b.bmi,
        resting_kcal,
        resting_formula,
        pal: measured_tdee.is_none().then(|| pal(p)),
        tdee_kcal: b.tdee_kcal,
        tdee_source: if measured_tdee.is_some() { "measured" } else { "formula" },
        adjustment_kcal,
        raw_target_kcal: raw,
        target_kcal,
        protein_g,
        carbs_g,
        fat_g,
        split_pct: percentages(protein_g, carbs_g, fat_g),
        protein_weight_kg,
        protein_weight_source,
        allowed,
        no_deficit_reason,
        warnings,
    }
}

names!(Field { Kcal, Protein, Carbs, Fat });
names!(As { Amount, Percent });

/// Keeps kcal, grams and percent in step after one of them was edited (§4.3).
pub fn balance(t: &TargetDraft, field: Field, value: f64, as_: As) -> TargetDraft {
    let mut t = t.clone();
    let grams = |per_g: f64, kcal: f64| match as_ {
        As::Amount => value,
        As::Percent => value / 100.0 * kcal / per_g,
    };
    match field {
        Field::Kcal => {
            let fat_part = if t.kcal > 0.0 { 9.0 * t.fat_g / t.kcal } else { 0.3 };
            t.kcal = value;
            t.fat_g = fat_part * value / 9.0;
        }
        Field::Protein => t.protein_g = grams(4.0, t.kcal),
        Field::Fat => t.fat_g = grams(9.0, t.kcal),
        Field::Carbs => {
            let left = (t.kcal - 4.0 * t.protein_g).max(0.0);
            t.carbs_g = grams(4.0, t.kcal).min(left / 4.0);
            t.fat_g = (left - 4.0 * t.carbs_g) / 9.0;
            return t;
        }
    }
    t.carbs_g = (t.kcal - 4.0 * t.protein_g - 9.0 * t.fat_g) / 4.0;
    t
}
