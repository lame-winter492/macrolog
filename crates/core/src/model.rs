use anyhow::{bail, Result};
use serde::{Deserialize, Serialize};

/// Calories and macronutrients (grams).
#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq)]
pub struct Macros {
    pub kcal: f64,
    pub protein: f64,
    pub carbs: f64,
    pub fat: f64,
}

impl Macros {
    pub fn scale(self, f: f64) -> Macros {
        Macros {
            kcal: self.kcal * f,
            protein: self.protein * f,
            carbs: self.carbs * f,
            fat: self.fat * f,
        }
    }

    pub fn add(self, o: Macros) -> Macros {
        Macros {
            kcal: self.kcal + o.kcal,
            protein: self.protein + o.protein,
            carbs: self.carbs + o.carbs,
            fat: self.fat + o.fat,
        }
    }

    fn validate(&self) -> Result<()> {
        for (name, v) in [
            ("calories", self.kcal),
            ("protein", self.protein),
            ("carbs", self.carbs),
            ("fat", self.fat),
        ] {
            if !v.is_finite() || v < 0.0 {
                bail!("{name} must be a number of 0 or more");
            }
        }
        Ok(())
    }
}

/// What the nutrition values of a food refer to.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Basis {
    /// Values are per 100 g (or 100 ml).
    Per100g,
    /// Values are per one serving.
    Serving,
}

impl Basis {
    pub fn as_str(self) -> &'static str {
        match self {
            Basis::Per100g => "per100g",
            Basis::Serving => "serving",
        }
    }
    pub fn parse(s: &str) -> Basis {
        if s == "serving" {
            Basis::Serving
        } else {
            Basis::Per100g
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Unit {
    G,
    Serving,
}

impl Unit {
    pub fn as_str(self) -> &'static str {
        match self {
            Unit::G => "g",
            Unit::Serving => "serving",
        }
    }
    pub fn parse(s: &str) -> Unit {
        if s == "serving" {
            Unit::Serving
        } else {
            Unit::G
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Meal {
    Breakfast,
    Lunch,
    Dinner,
    Snacks,
}

impl Meal {
    pub fn as_str(self) -> &'static str {
        match self {
            Meal::Breakfast => "breakfast",
            Meal::Lunch => "lunch",
            Meal::Dinner => "dinner",
            Meal::Snacks => "snacks",
        }
    }
    pub fn parse(s: &str) -> Meal {
        match s {
            "breakfast" => Meal::Breakfast,
            "lunch" => Meal::Lunch,
            "dinner" => Meal::Dinner,
            _ => Meal::Snacks,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Food {
    #[serde(default)]
    pub id: Option<i64>,
    pub name: String,
    #[serde(default)]
    pub brand: Option<String>,
    /// Barcode, QR code text or any other code that identifies this food.
    #[serde(default)]
    pub barcode: Option<String>,
    pub basis: Basis,
    /// Grams in one serving, if known. Lets you log in grams or servings either way.
    #[serde(default)]
    pub serving_g: Option<f64>,
    /// Free text such as "1 slice" or "1 cup".
    #[serde(default)]
    pub serving_label: Option<String>,
    #[serde(flatten)]
    pub macros: Macros,
    /// "manual" or "openfoodfacts".
    #[serde(default = "manual")]
    pub source: String,
}

fn manual() -> String {
    "manual".into()
}

fn clean(s: &mut Option<String>) {
    if let Some(v) = s {
        let t = v.trim();
        if t.is_empty() {
            *s = None;
        } else if t.len() != v.len() {
            *s = Some(t.to_string());
        }
    }
}

impl Food {
    /// Trim text fields and check values; call before saving.
    pub fn normalize(&mut self) -> Result<()> {
        self.name = self.name.trim().to_string();
        if self.name.is_empty() {
            bail!("A food needs a name");
        }
        clean(&mut self.brand);
        clean(&mut self.barcode);
        clean(&mut self.serving_label);
        if let Some(g) = self.serving_g {
            if !g.is_finite() || g <= 0.0 {
                self.serving_g = None;
            }
        }
        self.macros.validate()
    }

    /// Calories and macros for an amount of this food.
    pub fn macros_for(&self, quantity: f64, unit: Unit) -> Result<Macros> {
        if !quantity.is_finite() || quantity <= 0.0 {
            bail!("Amount must be more than 0");
        }
        let f = match (self.basis, unit, self.serving_g) {
            (Basis::Per100g, Unit::G, _) => quantity / 100.0,
            (Basis::Per100g, Unit::Serving, Some(sg)) => quantity * sg / 100.0,
            (Basis::Serving, Unit::Serving, _) => quantity,
            (Basis::Serving, Unit::G, Some(sg)) => quantity / sg,
            _ => bail!(
                "\"{}\" has no serving size in grams, so it can only be logged in {}",
                self.name,
                if self.basis == Basis::Serving { "servings" } else { "grams" }
            ),
        };
        Ok(self.macros.scale(f))
    }
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Entry {
    pub id: i64,
    pub date: String,
    pub meal: Meal,
    pub food_id: Option<i64>,
    pub food_name: String,
    pub quantity: f64,
    pub unit: Unit,
    #[serde(flatten)]
    pub macros: Macros,
    /// Stable random id (32 hex chars), for syncing with other stores such as Apple Health.
    pub uid: String,
    pub updated_at: String,
}

#[derive(Serialize, Clone, Debug)]
pub struct DaySummary {
    pub date: String,
    pub entries: Vec<Entry>,
    pub totals: Macros,
    pub goals: Macros,
}

#[derive(Serialize, Clone, Debug)]
pub struct DayTotal {
    pub date: String,
    pub entries: i64,
    #[serde(flatten)]
    pub totals: Macros,
}

pub fn default_goals() -> Macros {
    Macros {
        kcal: 2000.0,
        protein: 120.0,
        carbs: 220.0,
        fat: 70.0,
    }
}

/// Checks a `YYYY-MM-DD` date string.
pub fn check_date(d: &str) -> Result<()> {
    let b = d.as_bytes();
    let ok = b.len() == 10
        && b[4] == b'-'
        && b[7] == b'-'
        && b.iter()
            .enumerate()
            .all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit());
    if !ok {
        bail!("Dates must look like 2026-12-31, got \"{d}\"");
    }
    Ok(())
}
