//! Plausibility checks for new and edited foods (§4.7).

use crate::energy::{self, EnergyShare};
use crate::model::*;
use crate::nutrients::{Nutrients, N};
use crate::units;
use serde::Serialize;
use serde_json::json;

#[derive(Serialize, Clone, Debug)]
pub struct EnergyCheck {
    pub declared_kcal: f64,
    pub computed_kcal: f64,
    pub computed_kj: f64,
    /// How far the label is from the recomputed value. Never negative.
    pub deviation_pct: f64,
}

#[derive(Serialize, Clone, Debug)]
pub struct FoodCheck {
    pub warnings: Vec<Warning>,
    pub energy: Option<EnergyCheck>,
    pub net_carbs_g: Option<f64>,
    pub share: Option<EnergyShare>,
}

/// Works kcal out from kJ when the label only has kJ.
pub fn fill_kcal(n: &mut Nutrients) {
    if n[N::Kcal].is_none() {
        n[N::Kcal] = n[N::Kj].map(units::kcal_from_kj);
    }
}

/// Values per basis times this are values per 100 g/ml. `None` for servings of unknown size.
fn to_per100(f: &Food) -> Option<f64> {
    match f.basis {
        Basis::Per100 => Some(1.0),
        Basis::Serving => f.serving_size.filter(|s| *s > 0.0).map(|s| 100.0 / s),
    }
}

pub fn check(food: &Food) -> FoodCheck {
    use Severity::*;
    use WarningCode::*;
    let mut n = food.nutrients;
    fill_kcal(&mut n);
    let us = food.carb_basis == CarbBasis::Us;
    let mut out = Vec::new();
    let mut warn = |code, severity, params: &[(&str, serde_json::Value)]| {
        out.push(Warning::new(code, severity, params));
    };

    for k in N::ALL {
        if n[*k].is_some_and(|v| !v.is_finite() || v < 0.0) {
            warn(NegativeValue, Block, &[("field", json!(k.key()))]);
        }
    }
    if n[N::Kcal].is_none() {
        warn(KcalMissing, Block, &[]);
    }

    // Two values of the same label, also for servings of unknown size.
    let per100 = to_per100(food);
    let k = per100.unwrap_or(1.0);
    let mut inside = |part: N, whole: N, code| {
        if let (Some(p), Some(w)) = (n[part], n[whole]) {
            if p * k > w * k + 0.1 {
                warn(code, Block, &[("part_g", json!(p)), ("whole_g", json!(w))]);
            }
        }
    };
    inside(N::Sugars, N::Carbs, SugarsOverCarbs);
    inside(N::Saturated, N::Fat, SaturatesOverFat);
    if us {
        inside(N::Fibre, N::Carbs, FibreOverTotalCarbs);
    }

    if let Some(k) = per100 {
        let v = n.scale(k);
        if let Some(mg) = v[N::Sodium].filter(|mg| *mg > 40_000.0) {
            warn(SodiumTooHigh, Block, &[("sodium_mg", json!(mg))]);
        }
        let g = |x: N| v[x].unwrap_or(0.0);
        // US carbs already contain the fibre.
        let fibre = if us { 0.0 } else { g(N::Fibre) };
        let sum = g(N::Protein) + g(N::Fat) + g(N::Carbs) + fibre + g(N::Salt) + g(N::Alcohol);
        let limit = match (food.measure, food.density_g_per_ml) {
            (Measure::G, _) => 100.0,
            (Measure::Ml, Some(d)) => 100.0 * d,
            (Measure::Ml, None) => 140.0,
        };
        let figures = [("sum_g", json!(sum)), ("limit_g", json!(limit))];
        if sum > 1.05 * limit + 1e-9 {
            warn(SumOver100, Block, &figures);
        } else if sum > limit + 1e-9 {
            warn(SumSlightlyOver100, Confirm, &figures);
        }
        if let Some(kcal) = v[N::Kcal].filter(|x| *x > 900.0) {
            warn(EnergyTooHigh, Confirm, &[("kcal", json!(kcal))]);
        }
    }

    let energy = match (n[N::Kcal], energy::recomputed(&n, food.carb_basis)) {
        (Some(declared), Some((computed, computed_kj))) => {
            let off = (declared - computed).abs();
            Some(EnergyCheck {
                declared_kcal: declared,
                computed_kcal: computed,
                computed_kj,
                deviation_pct: if off == 0.0 {
                    0.0
                } else if computed > 0.0 {
                    off / computed * 100.0
                } else {
                    100.0
                },
            })
        }
        _ => None,
    };
    if let Some(e) = &energy {
        let figures = [
            ("declared_kcal", json!(e.declared_kcal)),
            ("computed_kcal", json!(e.computed_kcal)),
            ("deviation_pct", json!(e.deviation_pct)),
        ];
        if e.deviation_pct > 20.0 && (e.declared_kcal - e.computed_kcal).abs() * k > 10.0 {
            warn(EnergyMismatch, Confirm, &figures);
        }
        if us && food.basis == Basis::Serving && e.declared_kcal == 0.0 && e.computed_kcal > 0.0 {
            warn(ZeroKcalLabel, Confirm, &figures);
        }
    }

    FoodCheck {
        warnings: out,
        energy,
        net_carbs_g: energy::net_carbs(&n, food.carb_basis),
        share: n[N::Kcal].map(|_| EnergyShare::of(&energy::available(&n, food.carb_basis))),
    }
}
