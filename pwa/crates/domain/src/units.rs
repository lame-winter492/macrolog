//! The one place for unit conversions (§4.6).

use crate::error::{Error, ErrorCode, Result};
use crate::model::*;
use crate::nutrients::Nutrients;

pub const KJ_PER_KCAL: f64 = 4.184;
pub const G_PER_LB: f64 = 453.6;
pub const KG_PER_LB: f64 = 0.4536;
pub const LB_PER_STONE: f64 = 14.0;

pub fn kcal_from_kj(kj: f64) -> f64 {
    kj / KJ_PER_KCAL
}
pub fn kj_from_kcal(kcal: f64) -> f64 {
    kcal * KJ_PER_KCAL
}
pub fn salt_g_from_sodium_mg(mg: f64) -> f64 {
    mg * 2.5 / 1000.0
}
pub fn sodium_mg_from_salt_g(g: f64) -> f64 {
    g * 1000.0 / 2.5
}

// Vitamin units of older and US labels. No entry fields yet.
pub fn vitamin_d_ug(iu: f64) -> f64 {
    iu * 0.025
}
pub fn vitamin_a_ug_rae(retinol_iu: f64, beta_carotene_iu: f64) -> f64 {
    retinol_iu * 0.3 + beta_carotene_iu * 0.05
}
pub fn vitamin_e_mg(natural_iu: f64, synthetic_iu: f64) -> f64 {
    natural_iu * 0.67 + synthetic_iu * 0.45
}
pub fn folate_ug_dfe(food_folate_ug: f64, folic_acid_ug: f64) -> f64 {
    food_folate_ug + folic_acid_ug * 1.7
}
pub fn niacin_mg_ne(niacin_mg: f64, tryptophan_mg: f64) -> f64 {
    niacin_mg + tryptophan_mg / 60.0
}

/// Size of one unit in grams or millilitres. `None` for servings and portions.
pub fn size_of(unit: Unit, h: Household) -> Option<(f64, Measure)> {
    use Household::*;
    use Measure::*;
    Some(match unit {
        Unit::G => (1.0, G),
        Unit::Kg => (1000.0, G),
        Unit::Oz => (if h == UsLabel { 28.0 } else { 28.35 }, G),
        Unit::Lb => (G_PER_LB, G),
        Unit::Ml => (1.0, Ml),
        Unit::L => (1000.0, Ml),
        Unit::Tsp => (5.0, Ml),
        Unit::Tbsp => (if h == Au { 20.0 } else { 15.0 }, Ml),
        Unit::FlOz => (
            match h {
                UsLabel => 30.0,
                Uk => 28.41,
                _ => 29.57,
            },
            Ml,
        ),
        Unit::Cup => (
            match h {
                UsRecipe => 236.6,
                UsLabel => 240.0,
                _ => 250.0,
            },
            Ml,
        ),
        Unit::Serving | Unit::Portion => return None,
    })
}

/// What `convert` needs to know about a food.
#[derive(Clone, Copy, Debug, Default)]
pub struct Sizes {
    /// One serving, in g or ml.
    pub serving: Option<(f64, Measure)>,
    pub density: Option<f64>,
}

impl Food {
    pub fn sizes(&self) -> Sizes {
        Sizes {
            serving: self.serving_size.map(|s| (s, self.measure)),
            density: self.density_g_per_ml,
        }
    }
    pub fn base_unit(&self) -> BaseUnit {
        match self.basis {
            Basis::Per100 => self.measure.into(),
            Basis::Serving => BaseUnit::Serving,
        }
    }
    /// What the values are multiplied by for an amount in the food's base unit.
    pub fn factor(&self, base: f64) -> f64 {
        match self.basis {
            Basis::Per100 => base / 100.0,
            Basis::Serving => base,
        }
    }
}

/// Moves an amount between grams, millilitres and servings. `None` when the food doesn't
/// say how (no density, no serving size).
pub fn convert(x: f64, from: BaseUnit, to: BaseUnit, s: &Sizes) -> Option<f64> {
    use BaseUnit::*;
    if from == to {
        return Some(x);
    }
    match (from, to) {
        (G, Ml) => Some(x / s.density.filter(|d| *d > 0.0)?),
        (Ml, G) => Some(x * s.density?),
        (Serving, _) => {
            let (size, m) = s.serving?;
            convert(x * size, m.into(), to, s)
        }
        _ => {
            let (size, m) = s.serving.filter(|(size, _)| *size > 0.0)?;
            Some(convert(x, from, m.into(), s)? / size)
        }
    }
}

/// An amount of a food in grams, millilitres or servings, before converting between them.
pub fn plain(food: &Food, a: &Amount, h: Household) -> Option<(f64, BaseUnit)> {
    match a.unit {
        Unit::Serving => Some((a.quantity, BaseUnit::Serving)),
        Unit::Portion => {
            let p = food.portion_by_id(a.portion_id)?;
            Some((a.quantity * p.size, food.measure.into()))
        }
        unit => size_of(unit, h).map(|(size, m)| (a.quantity * size, m.into())),
    }
}

pub fn not_convertible(id: i64, name: &str) -> Error {
    Error::new(
        ErrorCode::UnitNotConvertible,
        format!("\"{name}\" has no weight, portion or density to convert this amount with"),
    )
    .with_food(id, name)
}

/// The amount in the unit the food's values refer to.
pub fn to_base(food: &Food, a: &Amount, h: Household) -> Option<BaseAmount> {
    let (x, from) = plain(food, a, h)?;
    let unit = food.base_unit();
    Some(BaseAmount {
        amount: convert(x, from, unit, &food.sizes())?,
        unit,
    })
}

/// Grams of an amount, for a recipe's raw weight.
pub fn to_grams(food: &Food, a: &Amount, h: Household) -> Option<f64> {
    let (x, from) = plain(food, a, h)?;
    convert(x, from, BaseUnit::G, &food.sizes())
}

/// Values (with available carbohydrate) and base for an amount, or the error naming the food.
pub fn values_for(
    food: &Food,
    id: i64,
    a: &Amount,
    h: Household,
) -> Result<(Nutrients, BaseAmount)> {
    let base = to_base(food, a, h).ok_or_else(|| not_convertible(id, &food.name))?;
    let per_basis = crate::energy::available(&food.nutrients, food.carb_basis);
    Ok((per_basis.scale(food.factor(base.amount)), base))
}

/// Units a food can be logged in, best first.
pub fn units_of(food: &Food, h: Household) -> Vec<Unit> {
    use Unit::*;
    let (main, near, far): (Unit, &[Unit], &[Unit]) = match food.measure {
        Measure::G => (G, &[Kg, Oz, Lb], &[Ml, L, Tsp, Tbsp, Cup, FlOz]),
        Measure::Ml => (Ml, &[L, Tsp, Tbsp, Cup, FlOz], &[G, Kg, Oz, Lb]),
    };
    let first: &[Unit] = match (food.liquid, food.basis) {
        (Some(Liquid::Drink), _) => &[Ml, Serving, Portion, L, Cup, G],
        (Some(Liquid::Spoon), _) => &[G, Serving, Portion, Tbsp, Tsp, Ml],
        (None, Basis::Per100) => &[main, Serving, Portion],
        (None, Basis::Serving) => &[Serving, Portion, main],
    };
    let works = |u: &Unit| {
        let a = match (u, food.portions.first()) {
            (Portion, None) => return false,
            (Portion, Some(p)) => Amount::portion(1.0, p.id),
            (u, _) => Amount::new(1.0, *u),
        };
        to_base(food, &a, h).is_some()
    };
    let mut out = Vec::new();
    for u in first.iter().chain(near).chain(far) {
        if !out.contains(u) && works(u) {
            out.push(*u);
        }
    }
    out
}
