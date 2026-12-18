//! Brings version 1 and 2 data into the current records (§3.2). The desktop database and the
//! old browser state both end up here, so both follow the same rules and the same checks.

use crate::codes;
use crate::date::instant_secs;
use crate::error::{Error, Result};
use crate::model::*;
use crate::nutrients::{Nutrients, N};
use crate::store::*;
use crate::units;
use serde::Deserialize;
use std::collections::BTreeMap;

#[derive(Deserialize, Clone, Copy, Debug, PartialEq)]
pub struct V2Macros {
    pub kcal: f64,
    pub protein: f64,
    pub carbs: f64,
    pub fat: f64,
}

/// The old app showed these until the user set goals; they were never the user's.
pub const V2_DEFAULT_GOALS: V2Macros = V2Macros {
    kcal: 2000.0,
    protein: 120.0,
    carbs: 220.0,
    fat: 70.0,
};

#[derive(Deserialize, Clone, Debug)]
pub struct V2Food {
    pub id: i64,
    pub name: String,
    #[serde(default)]
    pub brand: Option<String>,
    #[serde(default)]
    pub barcode: Option<String>,
    pub basis: String,
    #[serde(default)]
    pub serving_g: Option<f64>,
    #[serde(default)]
    pub serving_label: Option<String>,
    pub kcal: f64,
    pub protein: f64,
    pub carbs: f64,
    pub fat: f64,
    #[serde(default)]
    pub source: String,
    #[serde(default)]
    pub archived: bool,
    #[serde(default)]
    pub updated_at: Option<String>,
}

#[derive(Deserialize, Clone, Debug)]
pub struct V2Entry {
    pub id: i64,
    pub date: String,
    pub meal: String,
    #[serde(default)]
    pub food_id: Option<i64>,
    pub food_name: String,
    pub quantity: f64,
    pub unit: String,
    pub kcal: f64,
    pub protein: f64,
    pub carbs: f64,
    pub fat: f64,
    #[serde(default)]
    pub uid: Option<String>,
    #[serde(default)]
    pub updated_at: Option<String>,
    /// The browser state has none; `updated_at` stands in.
    #[serde(default)]
    pub created_at: Option<String>,
}

#[derive(Deserialize, Clone, Debug, Default)]
pub struct V2 {
    pub foods: Vec<V2Food>,
    pub entries: Vec<V2Entry>,
    #[serde(default)]
    pub goals: Option<V2Macros>,
}

fn nutrients(kcal: f64, protein: f64, carbs: f64, fat: f64) -> Nutrients {
    Nutrients::of(&[(N::Kcal, kcal), (N::Protein, protein), (N::Carbs, carbs), (N::Fat, fat)])
}

/// `YYYY-MM-DD HH:MM:SS`, which SQLite wrote in UTC.
fn instant(s: Option<&String>, now: &str) -> String {
    s.map(|s| format!("{}Z", s.trim_end_matches('Z').replace(' ', "T")))
        .filter(|s| instant_secs(s).is_some())
        .unwrap_or_else(|| now.to_string())
}

/// Codes after the move. Two live foods must not end up with the same one: a food that was
/// already written that way keeps it, then the one logged last; the others keep their text.
fn new_codes(v2: &V2) -> BTreeMap<i64, String> {
    let mut last: BTreeMap<i64, i64> = BTreeMap::new();
    for e in &v2.entries {
        if let Some(f) = e.food_id {
            let l = last.entry(f).or_default();
            *l = (*l).max(e.id);
        }
    }
    let mut holder: BTreeMap<String, (bool, i64, i64)> = BTreeMap::new();
    let code = |f: &V2Food| f.barcode.as_ref().map(|c| (c.trim().to_string(), codes::normalise(c)));
    for f in v2.foods.iter().filter(|f| !f.archived) {
        if let Some((old, new)) = code(f) {
            let rank = (old == new, last.get(&f.id).copied().unwrap_or(0), f.id);
            let h = holder.entry(new).or_insert(rank);
            *h = (*h).max(rank);
        }
    }
    let mut out = BTreeMap::new();
    for f in &v2.foods {
        if let Some((old, new)) = code(f) {
            let keeps = f.archived || holder.get(&new).is_some_and(|h| h.2 == f.id);
            out.insert(f.id, if keeps { new } else { old });
        }
    }
    out
}

pub const SLOTS: [(MealKey, Option<(i32, i32)>); 4] = [
    (MealKey::Breakfast, Some((240, 660))),
    (MealKey::Lunch, Some((660, 960))),
    (MealKey::Dinner, Some((1020, 1320))),
    (MealKey::Snacks, None),
];

/// The four meals a new or upgraded diary starts with, as slots 1 to 4.
pub fn seed_slots<S: Store>(s: &mut S, uid: &mut dyn FnMut() -> String, now: &str) -> Result<()> {
    for (i, (key, window)) in SLOTS.iter().enumerate() {
        let rec = Rec {
            id: i as i64 + 1,
            uid: uid(),
            updated_at: now.to_string(),
            deleted_at: None,
            v: MealSlot {
                name: key.name(Lang::En).to_string(),
                key: Some(*key),
                from_min: window.map(|w| w.0),
                to_min: window.map(|w| w.1),
                sort: i as i64,
                removed: false,
            },
        };
        s.put(Table::MealSlot, rec.to_row()?)?;
    }
    Ok(())
}

/// Writes everything from the old data into an empty store, then checks it.
pub fn import_v2<S: Store>(
    s: &mut S,
    v2: &V2,
    uid: &mut dyn FnMut() -> String,
    now: &str,
) -> Result<()> {
    seed_slots(s, uid, now)?;
    let new_codes = new_codes(v2);
    let mut foods = BTreeMap::new();
    for f in &v2.foods {
        let food = Food {
            name: f.name.clone(),
            brand: f.brand.clone(),
            code: new_codes.get(&f.id).cloned(),
            kind: FoodKind::Food,
            source: if f.source == "openfoodfacts" {
                FoodSource::OpenFoodFacts
            } else {
                FoodSource::Manual
            },
            verified: false,
            prep: None,
            basis: if f.basis == "serving" { Basis::Serving } else { Basis::Per100 },
            measure: Measure::G,
            serving_size: f.serving_g.filter(|g| *g > 0.0),
            serving_label: f.serving_label.clone(),
            density_g_per_ml: None,
            portions: vec![],
            last_portion_id: 0,
            carb_basis: CarbBasis::Eu,
            nutrients: nutrients(f.kcal, f.protein, f.carbs, f.fat),
            favourite: false,
            archived: f.archived,
            version: 1,
            accepted_warnings: vec![],
            table_ref: None,
            names: None,
            portions_source: None,
            liquid: None,
        };
        let rec = Rec {
            id: f.id,
            uid: uid(),
            updated_at: instant(f.updated_at.as_ref(), now),
            deleted_at: None,
            v: food,
        };
        s.put(Table::Food, rec.to_row()?)?;
        foods.insert(f.id, rec.v);
    }
    for e in &v2.entries {
        let food = e.food_id.and_then(|id| foods.get(&id));
        let (unit, base) = if e.unit == "serving" {
            (Unit::Serving, BaseUnit::Serving)
        } else {
            (Unit::G, BaseUnit::G)
        };
        let amount = Amount::new(e.quantity, unit);
        let nutrients = nutrients(e.kcal, e.protein, e.carbs, e.fat);
        // The old app kept no versions. A food whose values no longer give this entry has
        // changed since: version 0 makes "this food has newer values" true.
        let current = food.and_then(|f| {
            units::values_for(f, 0, &amount, Household::Metric).ok().map(|v| v.0)
        });
        let logged_at = instant(e.created_at.as_ref().or(e.updated_at.as_ref()), now);
        let rec = Rec {
            id: e.id,
            uid: e.uid.clone().filter(|u| !u.is_empty()).unwrap_or_else(&mut *uid),
            updated_at: instant(e.updated_at.as_ref(), &logged_at),
            deleted_at: None,
            v: Entry {
                date: e.date.clone(),
                meal_id: match e.meal.as_str() {
                    "breakfast" => 1,
                    "lunch" => 2,
                    "dinner" => 3,
                    _ => 4,
                },
                logged_at,
                kind: EntryKind::Food,
                food_id: e.food_id.filter(|_| food.is_some()),
                food_version: food
                    .map(|_| i64::from(current.is_none_or(|c| c.same_as(&nutrients)))),
                name: e.food_name.clone(),
                brand: food.and_then(|f| f.brand.clone()),
                amount: Some(amount),
                amount_label: food.and_then(|f| f.amount_label(&amount)),
                base: Some(BaseAmount {
                    amount: e.quantity,
                    unit: base,
                }),
                nutrients,
            },
        };
        s.put(Table::Entry, rec.to_row()?)?;
    }
    if let Some(g) = v2.goals.filter(|g| g.kcal > 0.0) {
        let rec = Rec {
            id: 1,
            uid: uid(),
            updated_at: now.to_string(),
            deleted_at: None,
            v: Target {
                valid_from: "1970-01-01".into(),
                values: TargetDraft {
                    kcal: g.kcal,
                    protein_g: g.protein,
                    carbs_g: g.carbs,
                    fat_g: g.fat,
                    weekday_shift_kcal: vec![0.0; 7],
                },
                origin: Origin::Migrated,
                exercise_model: ExerciseModel::Static,
            },
        };
        s.put(Table::Target, rec.to_row()?)?;
    }
    verify(s, v2)
}

/// Same number of rows, and for every date the same sums within 1e-6.
fn verify<S: Store>(s: &S, v2: &V2) -> Result<()> {
    let bad = |what: &str| {
        Err(Error::storage(format!(
            "The upgrade was stopped because {what} didn't match. Nothing was changed."
        )))
    };
    let foods = s.list(Table::Food, &Filter::All)?;
    let rows = s.list(Table::Entry, &Filter::All)?;
    if foods.len() != v2.foods.len() || rows.len() != v2.entries.len() {
        return bad("the number of foods or entries");
    }
    let mut sums: BTreeMap<String, [f64; 4]> = BTreeMap::new();
    for e in &v2.entries {
        let t = sums.entry(e.date.clone()).or_default();
        for (t, v) in t.iter_mut().zip([e.kcal, e.protein, e.carbs, e.fat]) {
            *t += v;
        }
    }
    for r in rows {
        let e: Rec<Entry> = Rec::from_row(r)?;
        let Some(t) = sums.get_mut(&e.v.date) else {
            return bad("a date");
        };
        for (t, k) in t.iter_mut().zip([N::Kcal, N::Protein, N::Carbs, N::Fat]) {
            match e.v.nutrients[k] {
                Some(v) => *t -= v,
                None => return bad("a value"),
            }
        }
    }
    let same = |d: &f64| d.is_finite() && d.abs() <= 1e-6;
    if !sums.values().flatten().all(same) {
        return bad("a day's totals");
    }
    Ok(())
}
