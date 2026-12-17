//! Barcode lookup in Open Food Facts (https://world.openfoodfacts.org), a free, open food database.

use crate::model::{Basis, Food, Macros};
use anyhow::{Context as _, Result};
use serde_json::Value;

/// True when a code looks like a product barcode (EAN/UPC) worth looking up online.
pub fn is_product_barcode(code: &str) -> bool {
    (8..=14).contains(&code.len()) && code.bytes().all(|b| b.is_ascii_digit())
}

fn num(v: &Value, key: &str) -> Option<f64> {
    match v.get(key)? {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => s.trim().parse().ok(),
        _ => None,
    }
}

/// Returns an unsaved food (values per 100 g), or `None` if the product isn't in the database.
pub async fn lookup(http: &reqwest::Client, code: &str) -> Result<Option<Food>> {
    let url = format!(
        "https://world.openfoodfacts.org/api/v2/product/{code}.json\
         ?fields=code,product_name,generic_name,brands,serving_size,serving_quantity,nutriments"
    );
    let resp = http
        .get(url)
        .send()
        .await
        .context("Couldn't reach Open Food Facts")?;
    if resp.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(None);
    }
    let v: Value = resp
        .error_for_status()
        .context("Open Food Facts returned an error")?
        .json()
        .await
        .context("Open Food Facts sent an unexpected reply")?;
    if v.get("status").and_then(Value::as_i64) != Some(1) {
        return Ok(None);
    }
    Ok(Some(parse_product(code, &v["product"])))
}

fn parse_product(code: &str, p: &Value) -> Food {
    let n = &p["nutriments"];
    let text = |k: &str| {
        p.get(k)
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from)
    };
    let kcal = num(n, "energy-kcal_100g")
        .or_else(|| num(n, "energy_100g").map(|kj| kj / 4.184))
        .unwrap_or(0.0);
    let round1 = |x: f64| (x * 10.0).round() / 10.0;
    Food {
        id: None,
        name: text("product_name")
            .or_else(|| text("generic_name"))
            .unwrap_or_else(|| format!("Product {code}")),
        brand: text("brands").map(|b| b.split(',').next().unwrap_or("").trim().to_string()),
        barcode: Some(code.to_string()),
        basis: Basis::Per100g,
        serving_g: num(p, "serving_quantity").filter(|g| *g > 0.0),
        serving_label: text("serving_size"),
        macros: Macros {
            kcal: kcal.round(),
            protein: round1(num(n, "proteins_100g").unwrap_or(0.0)),
            carbs: round1(num(n, "carbohydrates_100g").unwrap_or(0.0)),
            fat: round1(num(n, "fat_100g").unwrap_or(0.0)),
        },
        source: "openfoodfacts".into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_product() {
        let v: Value = serde_json::json!({
            "product_name": "Crunchy Oats",
            "brands": "Acme, Acme Foods",
            "serving_quantity": "45",
            "serving_size": "45 g",
            "nutriments": { "energy_100g": 1590, "proteins_100g": 12.04, "carbohydrates_100g": 61, "fat_100g": "7.5" }
        });
        let f = parse_product("4006040000000", &v);
        assert_eq!(f.name, "Crunchy Oats");
        assert_eq!(f.brand.as_deref(), Some("Acme"));
        assert_eq!(f.serving_g, Some(45.0));
        assert_eq!(f.macros.kcal, 380.0);
        assert_eq!(f.macros.protein, 12.0);
        assert_eq!(f.macros.fat, 7.5);
    }

    #[test]
    fn barcode_shape() {
        assert!(is_product_barcode("4006040000000"));
        assert!(!is_product_barcode("my-oats"));
        assert!(!is_product_barcode("123"));
    }
}
