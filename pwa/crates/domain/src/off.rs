//! Open Food Facts (https://world.openfoodfacts.org): addresses, limits and reading replies.
//! The host does the fetching.

use crate::codes;
use crate::model::*;
use crate::nutrients::{Nutrients, N};
use crate::units;
use serde_json::Value;

const FIELDS: &str = "code,product_name,product_name_de,product_name_en,generic_name,brands,serving_size,serving_quantity,\
serving_quantity_unit,quantity,product_quantity_unit,countries_tags,countries,nutriments";

/// Our limits per minute; the site allows 15 and 10 per address.
pub const PRODUCT_LIMIT: usize = 12;
pub const SEARCH_LIMIT: usize = 8;
pub const CACHE_SECS: i64 = 30 * 86_400;

/// `code` is the 14-digit form.
pub fn product_url(code: &str) -> String {
    let code = codes::off_form(code);
    format!("https://world.openfoodfacts.org/api/v2/product/{code}.json?fields={FIELDS}")
}

pub fn search_url(query: &str, lang: Lang) -> String {
    let mut q = String::new();
    for b in query.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) {
            q.push(b as char);
        } else {
            q.push_str(&format!("%{b:02X}"));
        }
    }
    let langs = if lang == Lang::De { "de,en" } else { "en,de" };
    format!("https://search.openfoodfacts.org/search?q={q}&langs={langs}&boost_phrase=true&page_size=20&fields={FIELDS}")
}

fn num(v: &Value, key: &str) -> Option<f64> {
    let x = match v.get(key)? {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => s.trim().parse().ok(),
        _ => None,
    };
    x.filter(|x| x.is_finite() && *x >= 0.0)
}

fn text(p: &Value, key: &str) -> Option<String> {
    let s = p.get(key)?.as_str()?.trim();
    (!s.is_empty()).then(|| s.to_string())
}

/// Missing stays unknown. `nutriments_estimated` is never read. Vitamins and minerals only
/// where the site uses the same basis as we do. Alcohol is left out: the site has % vol.
fn nutrients(n: &Value) -> Nutrients {
    let grams = [
        (N::Protein, "proteins_100g", 1.0),
        (N::Carbs, "carbohydrates_100g", 1.0),
        (N::Sugars, "sugars_100g", 1.0),
        (N::AddedSugars, "added-sugars_100g", 1.0),
        (N::Fat, "fat_100g", 1.0),
        (N::Saturated, "saturated-fat_100g", 1.0),
        (N::Fibre, "fiber_100g", 1.0),
        (N::Polyols, "polyols_100g", 1.0),
        (N::Erythritol, "erythritol_100g", 1.0),
        (N::Sodium, "sodium_100g", 1e3),
        (N::VitaminC, "vitamin-c_100g", 1e3),
        (N::VitaminD, "vitamin-d_100g", 1e6),
        (N::VitaminB12, "vitamin-b12_100g", 1e6),
        (N::Calcium, "calcium_100g", 1e3),
        (N::Iron, "iron_100g", 1e3),
        (N::Magnesium, "magnesium_100g", 1e3),
        (N::Potassium, "potassium_100g", 1e3),
        (N::Zinc, "zinc_100g", 1e3),
        (N::Iodine, "iodine_100g", 1e6),
    ];
    let mut out = Nutrients::default();
    for (key, name, factor) in grams {
        out[key] = num(n, name).map(|g| g * factor);
    }
    out[N::Kj] = num(n, "energy-kj_100g").or_else(|| num(n, "energy_100g"));
    out[N::Kcal] = num(n, "energy-kcal_100g").or_else(|| out[N::Kj].map(units::kcal_from_kj));
    if out[N::Sodium].is_none() {
        out[N::Sodium] = num(n, "salt_100g").map(units::sodium_mg_from_salt_g);
    }
    out.sync_salt();
    out
}

// Lookup gives a display string; the search index gives a list of taxonomy tags.
fn brands(product: &Value) -> Option<String> {
    if let Some(raw) = text(product, "brands") {
        return raw
            .split(',')
            .map(str::trim)
            .find(|s| !s.is_empty())
            .map(str::to_string);
    }
    product["brands"]
        .as_array()?
        .iter()
        .filter_map(Value::as_str)
        .find_map(|tag| {
            let label = tag.split_once(':').map_or(tag, |(_, label)| label).trim();
            if label.is_empty() {
                return None;
            }
            let mut chars = label.chars();
            Some(chars.next()?.to_uppercase().collect::<String>() + chars.as_str())
        })
}

/// Only accept an unambiguous single label size (not e.g. "6 x 250 ml" or a range).
/// OFF's numeric serving_quantity is already normalized to g or ml when present.
fn label_size(value: &str) -> Option<(f64, Measure)> {
    let v = value.trim();
    let split = v.find(|c: char| !c.is_ascii_digit() && c != '.' && c != ',')?;
    let amount: f64 = v[..split].replace(',', ".").parse().ok()?;
    let (unit, multiplier) = match v[split..].trim().to_ascii_lowercase().as_str() {
        "g" => (Measure::G, 1.0),
        "kg" => (Measure::G, 1000.0),
        "ml" => (Measure::Ml, 1.0),
        "cl" => (Measure::Ml, 10.0),
        "dl" => (Measure::Ml, 100.0),
        "l" => (Measure::Ml, 1000.0),
        _ => return None,
    };
    (amount > 0.0 && (amount * multiplier).is_finite()).then_some((amount * multiplier, unit))
}

/// "45 g" says nothing a serving size doesn't.
fn is_plain_amount(s: &str) -> bool {
    s.chars()
        .all(|c| c.is_ascii_digit() || " .,".contains(c) || "gmlGML".contains(c))
}

/// One product as a food to check and save, values per 100 g or ml. Its name is the one in
/// `lang` when the site has it.
pub fn draft(product: &Value, code: Option<String>, lang: Lang) -> FoodDraft {
    let own_name = match lang {
        Lang::De => "product_name_de",
        Lang::En => "product_name_en",
    };
    let explicit_unit = |key| {
        text(product, key)
            .and_then(|u| label_size(&format!("1{u}")))
            .map(|p| p.1)
    };
    let labeled_serving = text(product, "serving_size").and_then(|s| label_size(&s));
    let measure = explicit_unit("serving_quantity_unit")
        .or_else(|| labeled_serving.map(|p| p.1))
        .or_else(|| explicit_unit("product_quantity_unit"))
        .or_else(|| {
            text(product, "quantity")
                .and_then(|s| label_size(&s))
                .map(|p| p.1)
        })
        .unwrap_or(Measure::G);
    let only_north_america = product["countries_tags"]
        .as_array()
        .or_else(|| product["countries"].as_array())
        .is_some_and(|a| {
            !a.is_empty()
                && a.iter()
                    .all(|c| matches!(c.as_str(), Some("en:united-states" | "en:canada")))
        });
    FoodDraft {
        id: None,
        name: [own_name, "product_name", "generic_name"]
            .iter()
            .find_map(|k| text(product, k))
            .map(|n| n.chars().take(200).collect())
            .unwrap_or_default(),
        brand: brands(product),
        code,
        source: FoodSource::OpenFoodFacts,
        verified: false,
        prep: None,
        basis: Basis::Per100,
        measure,
        serving_size: num(product, "serving_quantity")
            .filter(|x| *x > 0.0)
            .or_else(|| labeled_serving.filter(|p| p.1 == measure).map(|p| p.0)),
        serving_label: text(product, "serving_size").filter(|s| !is_plain_amount(s)),
        density_g_per_ml: None,
        portions: vec![],
        carb_basis: if only_north_america {
            CarbBasis::Us
        } else {
            CarbBasis::Eu
        },
        nutrients: nutrients(&product["nutriments"]),
    }
}

/// The product of a reply, or `None` when the site doesn't have it.
pub fn product(reply: &Value) -> Option<&Value> {
    let found = reply.get("status").and_then(Value::as_i64) == Some(1);
    reply.get("product").filter(|p| found && p.is_object())
}
