//! Energy and where it comes from (§4.3, §4.7).

use crate::model::{CarbBasis, Percentages};
use crate::nutrients::{Nutrients, N};
use serde::Serialize;

/// Shares of the energy, adding up to 1, or all 0 without energy.
#[derive(Serialize, Clone, Copy, Debug, Default, PartialEq)]
pub struct EnergyShare {
    pub protein: f64,
    pub carbs: f64,
    pub fat: f64,
    pub other: f64,
    pub unknown: f64,
}

impl EnergyShare {
    /// `n` must hold available carbohydrate.
    pub fn of(n: &Nutrients) -> EnergyShare {
        let kcal = n.kcal();
        if kcal <= 0.0 {
            return EnergyShare::default();
        }
        let p = n[N::Protein].map(|g| 4.0 * g);
        let c = n[N::Carbs].map(|g| 4.0 * g);
        let f = n[N::Fat].map(|g| 9.0 * g);
        let sum = p.unwrap_or(0.0) + c.unwrap_or(0.0) + f.unwrap_or(0.0);
        let all_known = p.is_some() && c.is_some() && f.is_some();
        let whole = if !all_known {
            kcal.max(sum)
        } else if kcal - sum <= 0.05 * kcal {
            sum
        } else {
            kcal
        };
        let part = |x: Option<f64>| x.unwrap_or(0.0) / whole;
        let rest = ((whole - sum) / whole).max(0.0);
        EnergyShare {
            protein: part(p),
            carbs: part(c),
            fat: part(f),
            other: if all_known { rest } else { 0.0 },
            unknown: if all_known { 0.0 } else { rest },
        }
    }

    /// Several shares as one, weighted by energy.
    pub fn mix(parts: impl IntoIterator<Item = (f64, EnergyShare)>) -> EnergyShare {
        let mut sum = [0.0; 5];
        let mut total = 0.0;
        for (kcal, s) in parts {
            if kcal > 0.0 {
                total += kcal;
                for (t, v) in sum.iter_mut().zip([s.protein, s.carbs, s.fat, s.other, s.unknown]) {
                    *t += v * kcal;
                }
            }
        }
        if total > 0.0 {
            sum = sum.map(|v| v / total);
        }
        let [protein, carbs, fat, other, unknown] = sum;
        EnergyShare {
            protein,
            carbs,
            fat,
            other,
            unknown,
        }
    }
}

/// Whole percentages that add up to 100: largest remainder, ties to protein, carbs, fat.
pub fn percentages(protein_g: f64, carbs_g: f64, fat_g: f64) -> Percentages {
    let parts = [4.0 * protein_g, 4.0 * carbs_g, 9.0 * fat_g].map(|x| x.max(0.0));
    let sum: f64 = parts.iter().sum();
    let mut whole = [0.0; 3];
    if sum > 0.0 {
        let exact = parts.map(|x| x / sum * 100.0);
        whole = exact.map(|x| (x + 1e-9).floor());
        let missing = 100 - whole.iter().sum::<f64>() as i32;
        for _ in 0..missing {
            let mut best = 0;
            for i in 1..3 {
                if exact[i] - whole[i] > exact[best] - whole[best] + 1e-9 {
                    best = i;
                }
            }
            whole[best] += 1.0;
        }
    }
    Percentages {
        protein: whole[0] as i32,
        carbs: whole[1] as i32,
        fat: whole[2] as i32,
    }
}

/// Carbohydrate without fibre. US labels lose their fibre when it is known.
pub fn net_carbs(n: &Nutrients, basis: CarbBasis) -> Option<f64> {
    let carbs = n[N::Carbs]?;
    Some(match (basis, n[N::Fibre]) {
        (CarbBasis::Us, Some(fibre)) => (carbs - fibre).max(0.0),
        _ => carbs,
    })
}

/// The same values with available carbohydrate, the only kind used outside foods.
pub fn available(n: &Nutrients, basis: CarbBasis) -> Nutrients {
    let mut out = *n;
    out[N::Carbs] = net_carbs(n, basis);
    out
}

/// Energy worked out from the label's own parts: (kcal, kJ). EU 1169/2011 Annex XIV; on a US
/// label fibre is already inside the carbs. `None` unless protein, carbs and fat are known.
pub fn recomputed(n: &Nutrients, basis: CarbBasis) -> Option<(f64, f64)> {
    let (protein, carbs, fat) = (n[N::Protein]?, n[N::Carbs]?, n[N::Fat]?);
    let or0 = |k: N| n[k].unwrap_or(0.0);
    let fibre = match basis {
        CarbBasis::Eu => or0(N::Fibre),
        CarbBasis::Us => 0.0,
    };
    // Grams, kcal per gram, kJ per gram. Erythritol counts as 0.
    let parts = [
        (carbs - or0(N::Polyols), 4.0, 17.0),
        (or0(N::Polyols) - or0(N::Erythritol), 2.4, 10.0),
        (protein, 4.0, 17.0),
        (fat, 9.0, 37.0),
        (fibre, 2.0, 8.0),
        (or0(N::Alcohol), 7.0, 29.0),
        (or0(N::OrganicAcids), 3.0, 13.0),
    ];
    Some((
        parts.iter().map(|(g, kcal, _)| g * kcal).sum(),
        parts.iter().map(|(g, _, kj)| g * kj).sum(),
    ))
}

/// Exercise energy without resting energy (§4.9).
pub fn exercise_net_kcal(met: f64, kg: f64, minutes: f64) -> f64 {
    (met - 1.0) * kg * minutes / 60.0
}
