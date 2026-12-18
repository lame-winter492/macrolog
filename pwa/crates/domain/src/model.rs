//! The types of the API contract (ui/src/api.ts) and the records the store keeps.
//! Wire names are the serde names; changing one changes the API or the stored data.

use crate::error::{Checks, FieldCode};
use crate::nutrients::{compact, Nutrients};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

fn is_none<T>(v: &Option<T>) -> bool {
    v.is_none()
}
fn is_false(v: &bool) -> bool {
    !v
}

macro_rules! names {
    ($(#[$m:meta])* $name:ident { $($(#[$vm:meta])* $v:ident),* $(,)? }) => {
        $(#[$m])*
        #[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
        #[serde(rename_all = "snake_case")]
        pub enum $name { $($(#[$vm])* $v),* }
    };
}
pub(crate) use names;

// ---- amounts ----

names!(Unit { G, Kg, Oz, Lb, Ml, L, Tsp, Tbsp, FlOz, Cup, Serving, Portion });
names!(Measure { G, Ml });
names!(
    /// What a stored base amount counts.
    BaseUnit { G, Ml, Serving }
);

impl From<Measure> for BaseUnit {
    fn from(m: Measure) -> BaseUnit {
        match m {
            Measure::G => BaseUnit::G,
            Measure::Ml => BaseUnit::Ml,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
pub struct Amount {
    pub quantity: f64,
    pub unit: Unit,
    #[serde(default)]
    pub portion_id: Option<i64>,
}

impl Amount {
    pub const MAX: f64 = 100_000.0;

    pub fn new(quantity: f64, unit: Unit) -> Amount {
        Amount {
            quantity,
            unit,
            portion_id: None,
        }
    }
    pub fn portion(quantity: f64, id: i64) -> Amount {
        Amount {
            quantity,
            unit: Unit::Portion,
            portion_id: Some(id),
        }
    }
    /// Checks the number and drops a portion id that doesn't belong to the unit.
    pub fn check(&mut self, at: &str, c: &mut Checks) {
        if !(self.quantity > 0.0 && self.quantity <= Amount::MAX) {
            c.fail(format!("{at}.quantity"), FieldCode::OutOfRange);
        }
        if self.unit != Unit::Portion {
            self.portion_id = None;
        } else if self.portion_id.is_none() {
            c.fail(format!("{at}.portion_id"), FieldCode::Required);
        }
    }
    pub fn same_unit(&self, o: &Amount) -> bool {
        self.unit == o.unit && self.portion_id == o.portion_id
    }
}

/// An amount in the unit the food's values were scaled by.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
pub struct BaseAmount {
    pub amount: f64,
    pub unit: BaseUnit,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Portion {
    pub id: i64,
    pub label: String,
    pub size: f64,
}

// ---- foods ----

names!(
    /// Language of the interface.
    Lang { De, En }
);

names!(FoodKind { Food, Recipe });
names!(FoodSource {
    Manual,
    #[serde(rename = "openfoodfacts")]
    OpenFoodFacts,
    Recipe,
    Import,
    Bls,
    Usda,
});
names!(Basis {
    #[serde(rename = "per100")]
    Per100,
    Serving,
});
names!(CarbBasis { Eu, Us });
names!(Prep { Raw, Cooked });

/// A table food's names. Kept until it is renamed, so it follows the language.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct TableNames {
    #[serde(default, skip_serializing_if = "is_none")]
    pub de: Option<String>,
    pub en: String,
}

impl TableNames {
    /// Name, name in the other language, and the language of the name if it isn't `lang`.
    pub fn show(&self, lang: Lang) -> (&str, Option<&str>, Option<Lang>) {
        match (lang, &self.de) {
            (Lang::De, Some(de)) => (de, Some(&self.en), None),
            (Lang::De, None) => (&self.en, None, Some(Lang::En)),
            (Lang::En, de) => (&self.en, de.as_deref(), None),
        }
    }
    pub fn has(&self, name: &str) -> bool {
        self.en == name || self.de.as_deref() == Some(name)
    }
}

names!(PortionsSource { Usda });
names!(
    /// Table foods with a density: what they are usually measured in.
    Liquid { Drink, Spoon }
);

/// What the food form sends, and what a lookup suggests.
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct FoodDraft {
    #[serde(default)]
    pub id: Option<i64>,
    pub name: String,
    #[serde(default)]
    pub brand: Option<String>,
    #[serde(default)]
    pub code: Option<String>,
    pub source: FoodSource,
    #[serde(default)]
    pub verified: bool,
    #[serde(default)]
    pub prep: Option<Prep>,
    pub basis: Basis,
    pub measure: Measure,
    #[serde(default)]
    pub serving_size: Option<f64>,
    #[serde(default)]
    pub serving_label: Option<String>,
    #[serde(default)]
    pub density_g_per_ml: Option<f64>,
    #[serde(default)]
    pub portions: Vec<Portion>,
    pub carb_basis: CarbBasis,
    pub nutrients: Nutrients,
}

/// A food as stored, values as declared on the label.
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Food {
    pub name: String,
    #[serde(default, skip_serializing_if = "is_none")]
    pub brand: Option<String>,
    #[serde(default, skip_serializing_if = "is_none")]
    pub code: Option<String>,
    pub kind: FoodKind,
    pub source: FoodSource,
    #[serde(default, skip_serializing_if = "is_false")]
    pub verified: bool,
    #[serde(default, skip_serializing_if = "is_none")]
    pub prep: Option<Prep>,
    pub basis: Basis,
    pub measure: Measure,
    #[serde(default, skip_serializing_if = "is_none")]
    pub serving_size: Option<f64>,
    #[serde(default, skip_serializing_if = "is_none")]
    pub serving_label: Option<String>,
    #[serde(default, skip_serializing_if = "is_none")]
    pub density_g_per_ml: Option<f64>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub portions: Vec<Portion>,
    /// Highest portion id ever given out, so an old entry never points at a new portion.
    #[serde(default)]
    pub last_portion_id: i64,
    pub carb_basis: CarbBasis,
    #[serde(with = "compact")]
    pub nutrients: Nutrients,
    #[serde(default, skip_serializing_if = "is_false")]
    pub favourite: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    pub archived: bool,
    pub version: i64,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub accepted_warnings: Vec<WarningCode>,
    /// Where it came from in the food table, such as "bls:F110100". Stays after edits.
    #[serde(default, rename = "ref", skip_serializing_if = "is_none")]
    pub table_ref: Option<String>,
    #[serde(default, skip_serializing_if = "is_none")]
    pub names: Option<TableNames>,
    #[serde(default, skip_serializing_if = "is_none")]
    pub portions_source: Option<PortionsSource>,
    #[serde(default, skip_serializing_if = "is_none")]
    pub liquid: Option<Liquid>,
}

impl Food {
    /// The name on screen. Table foods follow the language until they are renamed.
    pub fn name_in(&self, lang: Lang) -> &str {
        self.names.as_ref().map_or(&self.name, |n| n.show(lang).0)
    }
    pub fn portion_by_id(&self, id: Option<i64>) -> Option<&Portion> {
        self.portions.iter().find(|p| Some(p.id) == id)
    }
    /// Name of the portion or serving an amount was given in.
    pub fn amount_label(&self, a: &Amount) -> Option<String> {
        match a.unit {
            Unit::Portion => self.portion_by_id(a.portion_id).map(|p| p.label.clone()),
            Unit::Serving => self.serving_label.clone(),
            _ => None,
        }
    }
}

impl FoodDraft {
    /// The draft as a food, for checks and shares. Not ready to be stored.
    pub fn to_food(&self) -> Food {
        Food {
            name: self.name.clone(),
            brand: self.brand.clone(),
            code: self.code.clone(),
            kind: FoodKind::Food,
            source: self.source,
            verified: self.verified,
            prep: self.prep,
            basis: self.basis,
            measure: self.measure,
            serving_size: self.serving_size,
            serving_label: self.serving_label.clone(),
            density_g_per_ml: self.density_g_per_ml,
            portions: self.portions.clone(),
            last_portion_id: 0,
            carb_basis: self.carb_basis,
            nutrients: self.nutrients,
            favourite: false,
            archived: false,
            version: 1,
            accepted_warnings: vec![],
            table_ref: None,
            names: None,
            portions_source: None,
            liquid: None,
        }
    }
}

// ---- recipes and saved meals ----

/// A food with an amount, as forms send it.
#[derive(Deserialize, Clone, Debug)]
pub struct Ingredient {
    pub food_id: i64,
    pub amount: Amount,
}

#[derive(Deserialize, Clone, Debug)]
pub struct RecipeDraft {
    #[serde(default)]
    pub food_id: Option<i64>,
    #[serde(default)]
    pub name: String,
    pub ingredients: Vec<Ingredient>,
    #[serde(default)]
    pub cooked_weight_g: Option<f64>,
    pub servings: f64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct RecipeRecord {
    pub food_id: i64,
    pub ingredients: Vec<MealItem>,
    #[serde(default, skip_serializing_if = "is_none")]
    pub cooked_weight_g: Option<f64>,
    pub servings: f64,
}

/// A food with an amount, as recipes and saved meals keep it.
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct MealItem {
    pub food_id: i64,
    pub amount: Amount,
    /// The food's version when this was saved.
    #[serde(default)]
    pub food_version: i64,
    /// Label, values and base from then, for when the food can't be converted any more.
    #[serde(default, skip_serializing_if = "is_none")]
    pub amount_label: Option<String>,
    #[serde(with = "compact")]
    pub nutrients: Nutrients,
    pub base: BaseAmount,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct SavedMealRecord {
    pub name: String,
    pub items: Vec<MealItem>,
}

// ---- diary ----

names!(
    /// The four meals every diary starts with.
    MealKey { Breakfast, Lunch, Dinner, Snacks }
);
impl MealKey {
    pub fn name(self, lang: Lang) -> &'static str {
        match (self, lang) {
            (MealKey::Breakfast, Lang::En) => "Breakfast",
            (MealKey::Lunch, Lang::En) => "Lunch",
            (MealKey::Dinner, Lang::En) => "Dinner",
            (MealKey::Snacks, _) => "Snacks",
            (MealKey::Breakfast, Lang::De) => "Frühstück",
            (MealKey::Lunch, Lang::De) => "Mittagessen",
            (MealKey::Dinner, Lang::De) => "Abendessen",
        }
    }
}
names!(EntryKind { Food, Recipe, Quick });
names!(DayMark { Auto, Complete, Incomplete });

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct MealSlot {
    pub name: String,
    /// Set while one of the default meals hasn't been renamed; the name follows the language.
    #[serde(default, skip_serializing_if = "is_none")]
    pub key: Option<MealKey>,
    #[serde(default)]
    pub from_min: Option<i32>,
    #[serde(default)]
    pub to_min: Option<i32>,
    pub sort: i64,
    #[serde(default, skip_serializing_if = "is_false")]
    pub removed: bool,
}

impl MealSlot {
    pub fn name_in(&self, lang: Lang) -> &str {
        self.key.map_or(&self.name, |k| k.name(lang))
    }
}

#[derive(Deserialize, Clone, Debug)]
pub struct QuickValues {
    #[serde(default)]
    pub name: Option<String>,
    pub kcal: f64,
    #[serde(default)]
    pub protein_g: Option<f64>,
    #[serde(default)]
    pub carbs_g: Option<f64>,
    #[serde(default)]
    pub fat_g: Option<f64>,
}

/// One line of the diary. The nutrients are a snapshot that later food edits never touch.
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Entry {
    pub date: String,
    pub meal_id: i64,
    pub logged_at: String,
    pub kind: EntryKind,
    #[serde(default, skip_serializing_if = "is_none")]
    pub food_id: Option<i64>,
    #[serde(default, skip_serializing_if = "is_none")]
    pub food_version: Option<i64>,
    /// Empty for a quick add without a name.
    pub name: String,
    #[serde(default, skip_serializing_if = "is_none")]
    pub brand: Option<String>,
    #[serde(default, skip_serializing_if = "is_none")]
    pub amount: Option<Amount>,
    #[serde(default, skip_serializing_if = "is_none")]
    pub amount_label: Option<String>,
    #[serde(default, skip_serializing_if = "is_none")]
    pub base: Option<BaseAmount>,
    #[serde(with = "compact")]
    pub nutrients: Nutrients,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct DayMarkRecord {
    pub date: String,
    pub mark: DayMark,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Water {
    pub date: String,
    pub ml: f64,
    pub at: String,
}

// ---- weight, body, exercise ----

names!(WeightSource { Manual, Import, Health });
names!(MeasurementKind { Waist, Hips, Chest, Arm, Thigh });

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Weight {
    pub date: String,
    pub kg: f64,
    pub source: WeightSource,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct MeasurementRecord {
    pub date: String,
    pub kind: MeasurementKind,
    pub cm: f64,
}

names!(ExerciseModel { Static, LowPal, Adaptive });

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ExerciseRecord {
    pub date: String,
    #[serde(default, skip_serializing_if = "is_none")]
    pub activity_code: Option<String>,
    pub name: String,
    #[serde(default, skip_serializing_if = "is_none")]
    pub met: Option<f64>,
    #[serde(default, skip_serializing_if = "is_none")]
    pub duration_min: Option<f64>,
    pub net_kcal: f64,
    /// The setting when this was logged; changing it later leaves past days alone.
    pub share_pct: f64,
}

#[derive(Deserialize, Clone, Debug)]
pub struct ExerciseDraft {
    #[serde(default)]
    pub id: Option<i64>,
    pub date: String,
    #[serde(default)]
    pub activity_code: Option<String>,
    pub name: String,
    #[serde(default)]
    pub met: Option<f64>,
    #[serde(default)]
    pub duration_min: Option<f64>,
    #[serde(default)]
    pub active_kcal: Option<f64>,
}

// ---- profile, targets, check-in ----

names!(Sex { Female, Male, Midpoint });
names!(Job { Immobile, Seated, SeatedMoving, OnFeet, Physical });
names!(Goal { Lose, Maintain, Gain });
names!(Pregnancy { None, Pregnant, Breastfeeding });

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Profile {
    pub sex_for_calc: Sex,
    pub birth_year: i32,
    pub birth_month: i32,
    pub height_cm: f64,
    #[serde(default)]
    pub body_fat_pct: Option<f64>,
    pub job: Job,
    pub active_leisure: bool,
    pub sport_days: i32,
    pub pregnancy: Pregnancy,
    pub goal: Goal,
    pub rate_kg_per_week: f64,
    #[serde(default)]
    pub goal_weight_kg: Option<f64>,
    pub protein_g_per_kg: f64,
    pub fat_pct: f64,
    pub exercise_model: ExerciseModel,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
pub struct Percentages {
    pub protein: i32,
    pub carbs: i32,
    pub fat: i32,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct TargetDraft {
    pub kcal: f64,
    pub protein_g: f64,
    pub carbs_g: f64,
    pub fat_g: f64,
    pub weekday_shift_kcal: Vec<f64>,
}

impl TargetDraft {
    /// Equal apart from the weekday shift.
    pub fn same_figures(&self, o: &TargetDraft) -> bool {
        (self.kcal, self.protein_g, self.carbs_g, self.fat_g) == (o.kcal, o.protein_g, o.carbs_g, o.fat_g)
    }
    /// The shift of a weekday (Monday is 0).
    pub fn shift(&self, weekday: usize) -> f64 {
        self.weekday_shift_kcal.get(weekday).copied().unwrap_or(0.0)
    }
    pub fn lowest_shift(&self) -> f64 {
        self.weekday_shift_kcal.iter().copied().fold(0.0, f64::min)
    }
}

names!(Origin { Plan, Manual, Checkin, Migrated });

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Target {
    pub valid_from: String,
    #[serde(flatten)]
    pub values: TargetDraft,
    pub origin: Origin,
    pub exercise_model: ExerciseModel,
}

names!(Decision { Accepted, Kept });

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Checkin {
    /// 0 in a proposal; filled from the row when a stored one is read.
    #[serde(default)]
    pub id: i64,
    pub date: String,
    pub window_from: String,
    pub window_to: String,
    pub counted_days: usize,
    pub weigh_ins: usize,
    pub avg_intake_kcal: f64,
    pub weight_change_kg: f64,
    pub measured_tdee_kcal: f64,
    pub previous_tdee_kcal: f64,
    pub tdee_kcal: f64,
    pub previous_target_kcal: f64,
    pub target: TargetDraft,
    pub capped: bool,
    pub held: bool,
    pub warnings: Vec<Warning>,
    pub decision: Option<Decision>,
}

// ---- settings ----

names!(Region {
    #[serde(rename = "DE")]
    De,
    #[serde(rename = "AT")]
    At,
    #[serde(rename = "CH")]
    Ch,
    #[serde(rename = "US")]
    Us,
    #[serde(rename = "GB")]
    Gb,
    Other,
});
names!(EnergyUnit { Kcal, Kj });
names!(WeightUnit { Kg, Lb, St });
names!(HeightUnit { Cm, Ft });
names!(Household { Metric, UsRecipe, UsLabel, Au, Uk });
names!(WeekStart { Monday, Sunday, Saturday });

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(default, deny_unknown_fields)]
pub struct Settings {
    pub region: Region,
    pub energy_unit: EnergyUnit,
    pub weight_unit: WeightUnit,
    pub height_unit: HeightUnit,
    pub household: Household,
    pub day_start_min: i32,
    pub week_start: WeekStart,
    pub hide_calories: bool,
    pub hide_macros: bool,
    pub hide_weight: bool,
    pub weigh_in_prompt: bool,
    pub online_lookup: Option<bool>,
    pub exercise_share_pct: f64,
    pub water_enabled: bool,
    pub water_goal_ml: Option<f64>,
    pub consent_at: Option<String>,
}

impl Default for Settings {
    fn default() -> Settings {
        Settings {
            region: Region::Other,
            energy_unit: EnergyUnit::Kcal,
            weight_unit: WeightUnit::Kg,
            height_unit: HeightUnit::Cm,
            household: Household::Metric,
            day_start_min: 0,
            week_start: WeekStart::Monday,
            hide_calories: false,
            hide_macros: false,
            hide_weight: false,
            weigh_in_prompt: true,
            online_lookup: None,
            exercise_share_pct: 50.0,
            water_enabled: false,
            water_goal_ml: None,
            consent_at: None,
        }
    }
}

/// What the user closed, and when (diary days).
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct NoticesSeen {
    pub care: Option<String>,
    pub checkin_due: Option<String>,
    pub partial_days: Vec<String>,
}

/// Times of recent Open Food Facts calls (seconds since 1970), for our own limits.
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct OffCalls {
    pub product: Vec<i64>,
    pub search: Vec<i64>,
    /// The site asked us to wait until then.
    pub blocked_until: i64,
}

/// A stored Open Food Facts reply, kept apart from the user's own data (ODbL).
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct OffCache {
    pub code: String,
    pub fetched_at: String,
    pub reply: Value,
}

// ---- warnings ----

names!(Severity { Info, Confirm, Block });
names!(WarningCode {
    NegativeValue,
    KcalMissing,
    #[serde(rename = "sum_over_100")]
    SumOver100,
    SodiumTooHigh,
    SugarsOverCarbs,
    SaturatesOverFat,
    FibreOverTotalCarbs,
    EnergyMismatch,
    EnergyTooHigh,
    #[serde(rename = "sum_slightly_over_100")]
    SumSlightlyOver100,
    ZeroKcalLabel,
    PossibleDuplicate,
    UnusualWeight,
    #[serde(rename = "below_800")]
    Below800,
    RateTooFast,
    DeficitNotAllowed,
    GoalWeightTooLow,
    NegativeCarbs,
    #[serde(rename = "under_13")]
    Under13,
    BelowFloor,
    LargeDeficit,
    ProteinOutsideRange,
    FatOutsideRange,
    CarbsOutsideRange,
    RoughEstimate,
});

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Warning {
    pub code: WarningCode,
    pub severity: Severity,
    pub params: Map<String, Value>,
}

impl Warning {
    pub fn new(code: WarningCode, severity: Severity, params: &[(&str, Value)]) -> Warning {
        Warning {
            code,
            severity,
            params: params
                .iter()
                .map(|(k, v)| (k.to_string(), v.clone()))
                .collect(),
        }
    }
}
