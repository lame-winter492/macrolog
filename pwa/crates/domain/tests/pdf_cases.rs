//! The test cases of the research document (PLAN §6), each under its name there.

mod common;
use common::*;
use macrolog_domain::codes::{self, Code};
use macrolog_domain::energy::{exercise_net_kcal, net_carbs, percentages, recomputed};
use macrolog_domain::model::*;
use macrolog_domain::nutrients::{Nutrients, Totals, N};
use macrolog_domain::{adaptive, plan, trend, units, ErrorCode};

pub type Db = macrolog_domain::store::MemStore;
pub fn new_store() -> Db {
    Db::new()
}

#[test]
fn resting_woman() {
    same(plan::mifflin(Sex::Female, 70.0, 165.0, 35), 1395.25);
}

#[test]
fn resting_man() {
    same(plan::mifflin(Sex::Male, 80.0, 180.0, 30), 1780.0);
}

#[test]
fn target_lose_half_kilo() {
    let mut a = app();
    let calc = a.call("preview_plan", json!({ "profile": woman(), "weight_kg": 70 }));
    assert_eq!(calc["age_years"], 35);
    same(&calc["resting_kcal"], 1395.25);
    same(&calc["pal"], 1.5);
    same(&calc["tdee_kcal"], 2092.875);
    same(&calc["adjustment_kcal"], -550.0);
    same(&calc["raw_target_kcal"], 1542.875);
    same(&calc["target_kcal"], 1540.0);
}

#[test]
fn macros_from_target() {
    let mut a = app();
    let calc = a.call("preview_plan", json!({ "profile": woman(), "weight_kg": 70 }));
    same(&calc["protein_g"], 112.0);
    near(&calc["fat_g"], 51.33, 0.005);
    same(&calc["carbs_g"], 157.5);
    // Under the 45% reference, and only a quiet note about it.
    let w = warning(&calc["warnings"], "carbs_outside_range");
    assert_eq!(w["severity"], "info");
}

#[test]
fn floor_needs_confirmation() {
    let mut a = app();
    a.consent();
    a.weigh(TODAY, 60.0);
    let mut profile = woman();
    profile["job"] = json!("immobile");
    profile["active_leisure"] = json!(false);
    let args = json!({ "profile": profile, "weight_kg": null });
    let e = a.fails("save_plan", args.clone());
    assert_eq!(e.code, ErrorCode::NeedsConfirmation);
    let w = json!(e.details.warnings);
    assert_eq!(codes(&w), ["below_floor"]);
    same(&w[0]["params"]["floor_kcal"], 1200.0);
    assert_eq!(a.call("plan", json!({}))["target"], Value::Null);

    let saved = a.call("save_plan", with(args, json!({ "confirm": ["below_floor"] })));
    assert_eq!(w[0]["params"]["kcal"], saved["target"]["kcal"]);
    assert!(num(&saved["target"]["kcal"]) < 1200.0);
}

#[test]
fn adaptive_tdee() {
    let points: Vec<_> = (0..=21).map(|d| (d, 80.0 - 0.9 * f64::from(d) / 21.0)).collect();
    same(adaptive::measured_tdee(2000.0, trend::slope(&points).unwrap()), 2330.0);
}

#[test]
fn unlogged_day_is_missing() {
    let mut a = app();
    for d in -7..=-2 {
        a.quick(&day(d), 2000.0);
    }
    let s = a.call("summary", json!({ "from": day(-7), "to": day(-1) }));
    same(&s["avg"]["kcal"], 2000.0);
    assert_eq!(s["counted_days"], 6);
    assert_eq!(s["days"], 7);
    let rows = a.call("history", json!({ "from": day(-7), "to": day(-1) }));
    assert_eq!(rows[6]["kcal"], Value::Null);
    assert_eq!(rows[6]["not_counted_reason"], "empty");
}

#[test]
fn trend_sequence() {
    let t = trend::trend(&[(0, 80.0), (1, 79.6), (2, 80.4), (3, 79.8)]);
    for (got, want) in t.iter().zip([80.0, 79.96, 80.004, 79.9836]) {
        same(*got, want);
    }
}

#[test]
fn trend_gap_weight() {
    same(trend::gap_weight(5), 0.40951);
}

#[test]
fn exercise_net() {
    same(exercise_net_kcal(8.0, 70.0, 30.0), 245.0);
    same(8.0 * 70.0 * 0.5, 280.0);
}

#[test]
fn energy_check_eu() {
    let mut a = app();
    let n = json!({ "kcal": 300, "protein_g": 10, "carbs_g": 60, "fat_g": 20, "fibre_g": 5 });
    let check = a.call("check_food", json!({ "food": draft("Bar", n.clone()) }));
    same(&check["energy"]["computed_kcal"], 470.0);
    let w = warning(&check["warnings"], "energy_mismatch");
    assert_eq!(w["severity"], "confirm");
    same(&w["params"]["declared_kcal"], 300.0);
    let refused = a.refusal("save_food", json!({ "food": draft("Bar", n) }));
    assert_eq!(refused, (ErrorCode::NeedsConfirmation, vec!["energy_mismatch".into()]));
}

#[test]
fn kilojoules_by_factor() {
    let n = Nutrients::of(&[(N::Protein, 10.0), (N::Carbs, 0.0), (N::Fat, 0.0)]);
    assert_eq!(recomputed(&n, CarbBasis::Eu), Some((40.0, 170.0)));
}

#[test]
fn net_carbs_by_basis() {
    let n = |carbs| Nutrients::of(&[(N::Carbs, carbs), (N::Fibre, 8.0)]);
    assert_eq!(net_carbs(&n(30.0), CarbBasis::Us), Some(22.0));
    assert_eq!(net_carbs(&n(22.0), CarbBasis::Eu), Some(22.0));
    // What isn't known can't be taken off.
    let unknown = Nutrients::of(&[(N::Carbs, 30.0)]);
    assert_eq!(net_carbs(&unknown, CarbBasis::Us), Some(30.0));
}

#[test]
fn salt_and_iu() {
    same(units::salt_g_from_sodium_mg(400.0), 1.0);
    same(units::vitamin_d_ug(1000.0), 25.0);
}

#[test]
fn sum_then_round() {
    let third = Nutrients::of(&[(N::Kcal, 33.4)]);
    let sum = Totals::of([&third, &third, &third])[N::Kcal].value.unwrap();
    same(sum, 100.2);
    same(sum.round(), 100.0);
}

#[test]
fn percent_split() {
    let p = percentages(1.0 / 4.0, 1.0 / 4.0, 1.0 / 9.0);
    assert_eq!((p.protein, p.carbs, p.fat), (34, 33, 33));
}

#[test]
fn barcode_upc() {
    assert_eq!(codes::read("036000291452", None), Code::Product("00036000291452".into()));
}

#[test]
fn barcode_bad_check() {
    assert!(matches!(codes::read("4006381333932", None), Code::Invalid(_)));
    let mut a = app();
    a.call("set_settings", json!({ "changes": { "online_lookup": true } }));
    // `call` fails the test if this wants to go online.
    let r = a.call("lookup_code", json!({ "code": "4006381333932", "format": "EAN_13" }));
    assert_eq!(r["kind"], "invalid");
}

#[test]
fn barcode_restricted() {
    let mut a = app();
    a.call("set_settings", json!({ "changes": { "online_lookup": true } }));
    let r = a.call("lookup_code", json!({ "code": "2012345678903", "format": null }));
    assert_eq!(r, json!({ "kind": "restricted", "code": "02012345678903" }));
}

#[test]
fn travel_keeps_date() {
    let mut a = app();
    // 23:30 in Berlin.
    a.utc = "2026-12-18T22:30:00Z".into();
    a.local = "2026-12-18T23:30".into();
    let today = text(&a.call("today", json!({})));
    a.quick(&today, 500.0);
    // The same moment and an hour later on a New York clock.
    a.local = "2026-12-18T17:30".into();
    assert_eq!(a.day("2026-12-18")["meals"][3]["entries"][0]["date"], "2026-12-18");
    a.utc = "2026-12-19T06:30:00Z".into();
    a.local = "2026-12-19T01:30".into();
    same(&a.day("2026-12-18")["totals"]["kcal"]["value"], 500.0);
    same(&a.day("2026-12-19")["totals"]["kcal"]["value"], 0.0);
}

#[test]
fn food_edit_keeps_history() {
    let mut a = app();
    let food = a.food("Skyr", json!({ "kcal": 60, "protein_g": 10, "carbs_g": 4, "fat_g": 0.2 }));
    a.log(&day(-1), food, 200.0);
    let before = a.day(&day(-1));
    let n = json!({ "kcal": 80, "protein_g": 14, "carbs_g": 5, "fat_g": 0.3 });
    let edited = with(draft("Skyr", n), json!({ "id": food }));
    a.call("save_food", json!({ "food": edited }));
    let after = a.day(&day(-1));
    same(&after["totals"]["kcal"]["value"], 120.0);
    assert_eq!(before["totals"], after["totals"]);
    let entry = &after["meals"][0]["entries"][0];
    assert_eq!(entry["nutrients"], before["meals"][0]["entries"][0]["nutrients"]);
    assert_eq!(entry["food_changed"], true);
}
