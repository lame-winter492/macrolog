//! The rules of PLAN §4, each test under its name in §6. Expected numbers are worked out by hand
//! from the plan, not copied from the program.

mod common;
use common::*;
use macrolog_domain::codes::{self, Code};
use macrolog_domain::date;
use macrolog_domain::service::OPS;
use macrolog_domain::{plan, ErrorCode};
use std::collections::BTreeSet;

pub type Db = macrolog_domain::store::MemStore;
pub fn new_store() -> Db {
    Db::new()
}

const ZERO: [i32; 7] = [0; 7];

/// A target with 100 g protein, 40 g fat and the rest as carbs.
fn target(kcal: f64, shift: [i32; 7]) -> Value {
    json!({
        "kcal": kcal, "protein_g": 100, "fat_g": 40, "carbs_g": (kcal - 760.0) / 4.0,
        "weekday_shift_kcal": shift,
    })
}

/// 35 years old, 70 kg: resting 1,395.25, expenditure 2,092.875.
fn planned(a: &mut App, profile: Value, kg: f64) {
    a.consent();
    let confirm = json!(["below_floor", "unusual_weight"]);
    a.call("save_plan", json!({ "profile": profile, "weight_kg": kg, "confirm": confirm }));
}

fn maintain() -> Value {
    with(woman(), json!({ "goal": "maintain", "rate_kg_per_week": 0 }))
}

/// `days` days up to yesterday with the same intake and a straight line of weigh-ins.
fn track(a: &mut App, days: i32, kcal: f64, from_kg: f64, kg_per_day: f64) {
    for d in -days..0 {
        a.go(d);
        a.quick(&day(d), kcal);
        a.weigh(&day(d), from_kg + kg_per_day * f64::from(d + days));
    }
    a.go(0);
}

fn proposal(a: &mut App) -> Value {
    let c = a.call("plan", json!({}))["checkin"].clone();
    assert_eq!(c["state"], "due", "{c}");
    c["proposal"].clone()
}

fn no_deficit(profile: Value, kg: f64, reason: &str) {
    let mut a = app();
    a.consent();
    let args = json!({ "profile": profile, "weight_kg": kg });
    let calc = a.call("preview_plan", args.clone());
    let goals: Vec<_> = calc["allowed"].as_array().unwrap().iter().map(|g| text(&g["goal"])).collect();
    assert!(!goals.contains(&"lose".to_string()), "{goals:?}");
    assert_eq!(calc["no_deficit_reason"], reason);
    let w = warning(&calc["warnings"], "deficit_not_allowed");
    assert_eq!((&w["severity"], &w["params"]["reason"]), (&json!("block"), &json!(reason)));
    // Not by skipping the form either.
    let all = ["below_floor", "unusual_weight", "deficit_not_allowed"];
    let refused = a.refusal("save_plan", with(args, json!({ "confirm": all })));
    assert_eq!(refused.0, ErrorCode::Blocked);

    let calm = with(profile, json!({ "goal": "maintain", "rate_kg_per_week": 0 }));
    let saved = a.call("save_plan", json!({ "profile": calm, "weight_kg": kg }));
    let tdee = num(&saved["calc"]["tdee_kcal"]);
    let low = target((tdee - 100.0).round(), ZERO);
    let refused = a.refusal("save_target", json!({ "target": low, "confirm": all }));
    assert_eq!(refused, (ErrorCode::Blocked, vec!["deficit_not_allowed".into()]));
    // A weekday below it counts as well.
    let shifted = target((tdee + 50.0).round(), [-300, 50, 50, 50, 50, 50, 50]);
    let refused = a.refusal("save_target", json!({ "target": shifted, "confirm": all }));
    assert_eq!(refused, (ErrorCode::Blocked, vec!["deficit_not_allowed".into()]));
}

// ---- plan ----

#[test]
fn noise_free_loss_is_unbiased() {
    for days in [14, 21, 28] {
        let mut a = app();
        // Weigh-ins on both ends of the span.
        let n = days.max(15);
        a.go(-n);
        planned(&mut a, woman(), 80.0);
        track(&mut a, n, 2000.0, 80.0, -0.5 / 7.0);
        let p = proposal(&mut a);
        near(&p["measured_tdee_kcal"], 2550.0, 1.0);
        assert_eq!(p["counted_days"], n);
    }
}

#[test]
fn age_in_birth_month() {
    let age = |s: &str| plan::age(date::parse(s).unwrap(), 1991, 6);
    assert_eq!(age("2026-05-31"), 34);
    assert_eq!(age("2026-06-30"), 34);
    assert_eq!(age("2026-07-01"), 35);
}

#[test]
fn under_18_no_deficit() {
    // Turns 18 this month, and still counts as 17.
    let young = with(woman(), json!({ "birth_year": 2008, "birth_month": 12 }));
    no_deficit(young.clone(), 70.0, "under_18");
    let mut a = app();
    let calc = a.call("preview_plan", json!({ "profile": young, "weight_kg": 70 }));
    assert_eq!(calc["allowed"].as_array().unwrap().len(), 1, "gaining isn't offered either");
    let child = with(woman(), json!({ "birth_year": 2014 }));
    a.consent();
    let refused = a.refusal("save_plan", json!({ "profile": child, "weight_kg": 40 }));
    assert_eq!(refused.0, ErrorCode::Blocked);
    assert!(refused.1.contains(&"under_13".into()));
}

#[test]
fn bmi_below_18_5_no_deficit() {
    // 50 kg at 165 cm is 18.37; 51 kg is 18.73.
    no_deficit(woman(), 50.0, "bmi");
    let calc = app().call("preview_plan", json!({ "profile": woman(), "weight_kg": 51 }));
    assert_eq!(calc["no_deficit_reason"], Value::Null);
    let goal = with(woman(), json!({ "goal_weight_kg": 50 }));
    let calc = app().call("preview_plan", json!({ "profile": goal, "weight_kg": 60 }));
    assert_eq!(warning(&calc["warnings"], "goal_weight_too_low")["severity"], "block");
}

#[test]
fn pregnancy_no_deficit() {
    no_deficit(with(woman(), json!({ "pregnancy": "pregnant" })), 70.0, "pregnancy");
    no_deficit(with(woman(), json!({ "pregnancy": "breastfeeding" })), 70.0, "pregnancy");
}

#[test]
fn rate_cap_manual_target() {
    let mut a = app();
    planned(&mut a, maintain(), 70.0);
    // 1 kg a week is 1,100 kcal a day: nothing under 992.875, which is saved as 990.
    let all = json!(["below_floor", "rate_too_fast"]);
    let e = a.fails("save_target", json!({ "target": target(980.0, ZERO), "confirm": all }));
    assert_eq!(e.code, ErrorCode::Blocked);
    let w = json!(e.details.warnings);
    let min = num(&warning(&w, "rate_too_fast")["params"]["min_kcal"]);
    same(min, 990.0);
    a.call("save_target", json!({ "target": target(min, ZERO), "confirm": all }));
    let refused = a.refusal("save_target", json!({ "target": target(790.0, ZERO), "confirm": all }));
    assert!(refused.1.contains(&"below_800".into()));
}

#[test]
fn targets_need_no_profile_but_have_limits() {
    let mut a = app();
    let refused = a.refusal("save_target", json!({ "target": target(790.0, ZERO) }));
    assert_eq!(refused, (ErrorCode::Blocked, vec!["below_800".into()]));
    let refused = a.refusal("save_target", json!({ "target": target(1190.0, ZERO) }));
    assert_eq!(refused, (ErrorCode::NeedsConfirmation, vec!["below_floor".into()]));
    a.call("save_target", json!({ "target": target(1200.0, ZERO) }));
    let off = with(target(1500.0, ZERO), json!({ "carbs_g": 100 }));
    assert_eq!(a.refusal("save_target", json!({ "target": off })).0, ErrorCode::Validation);
}

#[test]
fn weekday_shift_sums_to_zero() {
    let mut a = app();
    let mut try_shift = |s: Value| {
        let t = with(target(2000.0, ZERO), json!({ "weekday_shift_kcal": s }));
        a.try_call("save_target", json!({ "target": t })).map_err(|e| e.code)
    };
    for bad in [
        json!([100, 0, 0, 0, 0, 0, 0]),
        json!([0.5, -0.5, 0, 0, 0, 0, 0]),
        json!([0, 0, 0, 0, 0, 0]),
    ] {
        assert_eq!(try_shift(bad).unwrap_err(), ErrorCode::Validation);
    }
    let saved = try_shift(json!([-100, -100, -100, -100, -100, 250, 250])).unwrap();
    assert_eq!(saved["target"]["weekday_shift_kcal"][5], 250.0);
    // Today is a Friday, tomorrow a Saturday. Only carbs move.
    let friday = a.day(TODAY)["target"].clone();
    same(&friday["kcal"], 1900.0);
    same(&friday["carbs_g"], 310.0 - 25.0);
    let saturday = a.day(&day(1))["target"].clone();
    same(&saturday["kcal"], 2250.0);
    same(&saturday["carbs_g"], 310.0 + 62.5);
    same(&saturday["protein_g"], 100.0);
}

#[test]
fn weekday_shift_checks_each_day() {
    let mut a = app();
    let t = target(1300.0, [-240, 40, 40, 40, 40, 40, 40]);
    let e = a.fails("save_target", json!({ "target": t }));
    assert_eq!(e.code, ErrorCode::NeedsConfirmation);
    same(&warning(&json!(e.details.warnings), "below_floor")["params"]["kcal"], 1060.0);
    let t = target(1300.0, [-600, 100, 100, 100, 100, 100, 100]);
    let refused = a.refusal("save_target", json!({ "target": t, "confirm": ["below_floor"] }));
    assert_eq!(refused.0, ErrorCode::Blocked);
    assert!(refused.1.contains(&"below_800".into()));
}

#[test]
fn a_mere_shift_keeps_the_origin() {
    let mut a = app();
    planned(&mut a, woman(), 70.0);
    let t = a.call("plan", json!({}))["target"].clone();
    let figures = json!({
        "kcal": t["kcal"], "protein_g": t["protein_g"], "carbs_g": t["carbs_g"], "fat_g": t["fat_g"],
        "weekday_shift_kcal": [-50, 0, 0, 0, 0, 50, 0],
    });
    let origin = |p: Value| p["target"]["origin"].clone();
    let shifted = a.call("save_target", json!({ "target": figures }));
    assert_eq!((origin(shifted), &t["origin"]), (json!("plan"), &json!("plan")));
    let by_hand = a.call("save_target", json!({ "target": target(1800.0, ZERO) }));
    assert_eq!(origin(by_hand), "manual");
}

#[test]
fn negative_carbs_blocked() {
    let mut a = app();
    a.consent();
    // 210 g protein and half of 1,540 as fat: 840 + 770 kcal.
    let p = with(woman(), json!({ "protein_g_per_kg": 3, "fat_pct": 50 }));
    let args = json!({ "profile": p, "weight_kg": 70 });
    let calc = a.call("preview_plan", args.clone());
    let w = warning(&calc["warnings"], "negative_carbs");
    assert_eq!(w["severity"], "block");
    near(&w["params"]["protein_fat_kcal"], 1610.0, 1e-6);
    assert!(num(&calc["carbs_g"]) >= 0.0);
    assert_eq!(a.refusal("save_plan", args).0, ErrorCode::Blocked);
    // 10 g of carbs can't give 60 kcal on Mondays.
    let t = json!({
        "kcal": 2000, "protein_g": 220, "fat_g": 120, "carbs_g": 10,
        "weekday_shift_kcal": [-60, 10, 10, 10, 10, 10, 10],
    });
    let refused = a.refusal("save_target", json!({ "target": t }));
    assert_eq!(refused, (ErrorCode::Blocked, vec!["negative_carbs".into()]));
}

#[test]
fn a_new_target_leaves_past_days_alone() {
    let mut a = app();
    a.go(-5);
    a.call("save_target", json!({ "target": target(1800.0, ZERO) }));
    a.go(0);
    let history = json!({ "from": day(-6), "to": day(-1) });
    let before = a.call("history", history.clone());
    assert_eq!(before[0]["target_kcal"], Value::Null, "no target yet on that day");
    same(&before[1]["target_kcal"], 1800.0);
    a.call("save_target", json!({ "target": target(2200.0, ZERO) }));
    planned(&mut a, with(woman(), json!({ "exercise_model": "low_pal" })), 70.0);
    assert_eq!(a.call("history", history), before);
    same(&a.day(TODAY)["target"]["kcal"], 1540.0);
}

// ---- entries ----

fn bread(kcal: f64) -> Value {
    json!({ "kcal": kcal, "protein_g": 10, "carbs_g": 40, "fat_g": 2 })
}

#[test]
fn amount_edit_uses_snapshot() {
    let mut a = app();
    let food = a.food("Bread", bread(220.0));
    let e = id(&a.log(TODAY, food, 100.0));
    let edited = with(draft("Bread", bread(240.0)), json!({ "id": food }));
    a.call("save_food", json!({ "food": edited, "confirm": ALL_FOOD }));
    let args = json!({ "id": e, "amount": grams(150.0) });
    same(&a.call("update_entry", args.clone())["nutrients"]["kcal"], 330.0);
    a.call("archive_food", json!({ "id": food }));
    same(&a.call("update_entry", json!({ "id": e, "amount": grams(50.0) }))["nutrients"]["kcal"], 110.0);
    let now = a.call("update_entry", with(args, json!({ "use_current_values": true })));
    same(&now["nutrients"]["kcal"], 360.0);
    assert_eq!(now["food_changed"], false);
}

#[test]
fn copy_uses_current_values() {
    let mut a = app();
    let food = a.food("Bread", bread(220.0));
    let first = id(&a.log(&day(-1), food, 100.0));
    let quick = id(&a.quick(&day(-1), 90.0));
    let edited = with(draft("Bread", bread(240.0)), json!({ "id": food }));
    a.call("save_food", json!({ "food": edited, "confirm": ALL_FOOD }));
    let copy = json!({ "entry_ids": [first, quick], "to_date": TODAY, "to_meal_id": null });
    let new = a.call("copy_entries", copy);
    same(&new[0]["nutrients"]["kcal"], 240.0);
    same(&new[1]["nutrients"]["kcal"], 90.0);
    assert_eq!((&new[0]["meal_id"], &new[1]["meal_id"]), (&json!(1), &json!(4)));
    same(&a.day(&day(-1))["totals"]["kcal"]["value"], 310.0);
}

#[test]
fn quick_add_has_unknown_macros() {
    let mut a = app();
    let e = a.quick(TODAY, 300.0);
    assert_eq!(e["nutrients"]["protein_g"], Value::Null);
    assert_eq!((&e["unnamed"], &e["name"]), (&json!(true), &json!("")));
    same(&e["share"]["unknown"], 1.0);
    let t = &a.day(TODAY)["totals"];
    assert_eq!(t["protein_g"], json!({ "value": null, "known": 0, "of": 1 }));
    assert_eq!(t["kcal"], json!({ "value": 300.0, "known": 1, "of": 1 }));
}

#[test]
fn total_counts_known() {
    let mut a = app();
    let with_fibre = a.food("A", with(bread(220.0), json!({ "fibre_g": 5 })));
    let without = a.food("B", bread(220.0));
    a.log(TODAY, with_fibre, 200.0);
    a.log(TODAY, without, 100.0);
    let t = &a.day(TODAY)["totals"];
    assert_eq!(t["fibre_g"], json!({ "value": 10.0, "known": 1, "of": 2 }));
    assert_eq!(t["protein_g"], json!({ "value": 30.0, "known": 2, "of": 2 }));
    // kJ is worked out where the label has none.
    near(&t["kj"]["value"], 660.0 * 4.184, 1e-6);
    let empty = &a.day(&day(-1))["totals"]["kcal"];
    assert_eq!(*empty, json!({ "value": 0.0, "known": 0, "of": 0 }));
}

#[test]
fn a_failed_call_changes_nothing() {
    let mut a = app();
    let food = a.food("Bread", bread(220.0));
    let before = a.call("export_data", json!({ "format": "json" }));
    let items = json!([{ "food_id": food, "amount": grams(50.0) }, { "food_id": 99, "amount": grams(50.0) }]);
    a.fails("log_entries", json!({ "date": TODAY, "meal_id": 1, "items": items }));
    let ml = json!({ "quantity": 1, "unit": "ml", "portion_id": null });
    let items = json!([{ "quick": { "kcal": 5 } }, { "food_id": food, "amount": ml }]);
    let refused = a.refusal("log_entries", json!({ "date": TODAY, "meal_id": 1, "items": items }));
    assert_eq!(refused.0, ErrorCode::UnitNotConvertible);
    assert_eq!(a.call("export_data", json!({ "format": "json" })), before);
}

// ---- recipes ----

/// 200 g of A (100 kcal, 5 g fibre) and 100 g of B (300 kcal, fibre unknown).
fn dish(a: &mut App, cooked: Value) -> Value {
    let x = a.food("A", json!({ "kcal": 100, "protein_g": 5, "carbs_g": 10, "fat_g": 4, "fibre_g": 5 }));
    let y = a.food("B", json!({ "kcal": 300, "protein_g": 10, "carbs_g": 30, "fat_g": 15 }));
    json!({
        "food_id": null, "name": "Dish", "cooked_weight_g": cooked, "servings": 2,
        "ingredients": [{ "food_id": x, "amount": grams(200.0) }, { "food_id": y, "amount": grams(100.0) }],
    })
}

#[test]
fn recipe_cooked_weight() {
    let mut a = app();
    let recipe = dish(&mut a, json!(250));
    let r = a.call("save_recipe", json!({ "recipe": recipe }));
    same(&r["total"]["kcal"], 500.0);
    same(&r["per_100g"]["kcal"], 200.0);
    same(&r["per_serving"]["kcal"], 250.0);
    same(&r["raw_weight_g"], 300.0);
    near(&r["yield_factor"], 250.0 / 300.0, 1e-9);
    assert_eq!(r["food"]["basis"], "per100");
    let e = a.log(TODAY, id(&r["food"]), 125.0);
    same(&e["nutrients"]["kcal"], 250.0);
    assert_eq!(e["kind"], "recipe");
}

#[test]
fn recipe_without_weight() {
    let mut a = app();
    let recipe = dish(&mut a, Value::Null);
    let r = a.call("save_recipe", json!({ "recipe": recipe }));
    assert_eq!((&r["per_100g"], &r["yield_factor"]), (&Value::Null, &Value::Null));
    assert_eq!((&r["food"]["basis"], &r["food"]["units"]), (&json!("serving"), &json!(["serving"])));
    same(&r["food"]["nutrients"]["kcal"], 250.0);
    let items = json!([{ "food_id": r["food"]["id"], "amount": grams(100.0) }]);
    let refused = a.refusal("log_entries", json!({ "date": TODAY, "meal_id": 1, "items": items }));
    assert_eq!(refused.0, ErrorCode::UnitNotConvertible);
}

#[test]
fn recipe_unknown_nutrient() {
    let mut a = app();
    let recipe = dish(&mut a, json!(250));
    let r = a.call("preview_recipe", json!({ "recipe": recipe }));
    assert_eq!(r["total"]["fibre_g"], Value::Null);
    assert_eq!(r["missing"]["fibre_g"], json!(["B"]));
    same(&r["total"]["protein_g"], 20.0);
    assert_eq!(r["missing"].get("protein_g"), None);
}

#[test]
fn recipe_cycle_rejected() {
    let mut a = app();
    let recipe = dish(&mut a, json!(250));
    let inner = id(&a.call("save_recipe", json!({ "recipe": recipe }))["food"]);
    let uses = |id: i64, name: &str, food: i64| {
        json!({ "recipe": {
            "food_id": if id == 0 { Value::Null } else { json!(id) }, "name": name,
            "cooked_weight_g": 100, "servings": 1,
            "ingredients": [{ "food_id": food, "amount": grams(50.0) }],
        }})
    };
    let outer = id(&a.call("save_recipe", uses(0, "Outer", inner))["food"]);
    for bad in [uses(inner, "Dish", inner), uses(inner, "Dish", outer)] {
        let refused = a.refusal("save_recipe", bad);
        assert_eq!(refused, (ErrorCode::Validation, vec!["recipe.ingredients.0.food_id".into()]));
    }
}

#[test]
fn recipe_is_stale_until_saved_again() {
    let mut a = app();
    let recipe = dish(&mut a, json!(250));
    let food = id(&a.call("save_recipe", json!({ "recipe": recipe }))["food"]);
    let first = recipe["ingredients"][0]["food_id"].clone();
    let edited = json!({ "kcal": 150, "protein_g": 5, "carbs_g": 22, "fat_g": 4, "fibre_g": 5 });
    let edited = with(draft("A", edited), json!({ "id": first }));
    a.call("save_food", json!({ "food": edited, "confirm": ALL_FOOD }));
    let r = a.call("recipe", json!({ "food_id": food }));
    assert_eq!(r["stale"], true);
    same(&r["food"]["nutrients"]["kcal"], 200.0);
    let r = a.call("save_recipe", json!({ "recipe": with(recipe, json!({ "food_id": food })) }));
    assert_eq!(r["stale"], false);
    same(&r["food"]["nutrients"]["kcal"], 240.0);
}

// ---- exercise ----

/// An hour at MET 9 with 70 kg: 560 kcal without resting energy. Gives the day.
fn hour_of_sport(a: &mut App) -> Value {
    let x = json!({ "id": null, "date": TODAY, "name": "Run", "met": 9, "duration_min": 60, "active_kcal": null });
    let saved = a.call("save_exercise", json!({ "exercise": x }));
    near(&saved["net_kcal"], 560.0, 1e-6);
    a.day(TODAY)
}

#[test]
fn exercise_not_added_when_static() {
    let mut a = app();
    planned(&mut a, maintain(), 70.0);
    let d = hour_of_sport(&mut a);
    same(&d["exercises"][0]["credit_kcal"], 0.0);
    same(&d["target"]["exercise_credit_kcal"], 0.0);
    assert_eq!(d["exercise_model"], "static");
    same(&d["target"]["remaining_kcal"], 2090.0);
}

#[test]
fn exercise_credit_when_low_pal() {
    let mut a = app();
    let p = with(maintain(), json!({ "exercise_model": "low_pal", "sport_days": 4 }));
    planned(&mut a, p, 70.0);
    let d = hour_of_sport(&mut a);
    // The sport days aren't in the target, and half of the hour is added.
    same(&d["target"]["kcal"], 2090.0);
    near(&d["target"]["exercise_credit_kcal"], 280.0, 1e-6);
    near(&d["target"]["remaining_kcal"], 2370.0, 1e-6);
    // The share is kept with the record.
    a.call("set_settings", json!({ "changes": { "exercise_share_pct": 100 } }));
    near(&a.day(TODAY)["target"]["exercise_credit_kcal"], 280.0, 1e-6);
}

#[test]
fn exercise_not_added_when_adaptive() {
    let mut a = app();
    a.go(-28);
    planned(&mut a, with(maintain(), json!({ "exercise_model": "low_pal" })), 70.0);
    track(&mut a, 28, 2100.0, 70.0, 0.0);
    a.call("answer_checkin", json!({ "decision": "accept" }));
    let d = hour_of_sport(&mut a);
    assert_eq!(d["exercise_model"], "adaptive");
    same(&d["exercises"][0]["credit_kcal"], 0.0);
    same(&d["target"]["exercise_credit_kcal"], 0.0);
}

// ---- which days count ----

#[test]
fn looks_partial_excluded() {
    let mut a = app();
    a.quick(&day(-9), 590.0);
    a.quick(&day(-8), 610.0);
    a.go(-7);
    a.call("save_target", json!({ "target": target(2000.0, ZERO) }));
    a.go(0);
    a.quick(&day(-3), 990.0);
    a.quick(&day(-2), 1010.0);
    let range = json!({ "from": day(-9), "to": day(-1) });
    let s = a.call("summary", range.clone());
    assert_eq!(s["partial_dates"], json!([day(-9), day(-3)]));
    assert_eq!((&s["logged_days"], &s["counted_days"]), (&json!(4), &json!(2)));
    same(&s["avg"]["kcal"], 810.0);
    assert_eq!(a.day(&day(-3))["not_counted_reason"], "looks_partial");
    // It stays in the diary, and counts once the user says so.
    a.call("set_day_mark", json!({ "date": day(-3), "mark": "complete" }));
    a.call("set_day_mark", json!({ "date": day(-2), "mark": "incomplete" }));
    let s = a.call("summary", range);
    assert_eq!(s["partial_dates"], json!([day(-9)]));
    same(&s["avg"]["kcal"], 800.0);
}

#[test]
fn complete_mark_includes_today() {
    let mut a = app();
    a.quick(TODAY, 1800.0);
    let range = json!({ "from": TODAY, "to": TODAY });
    assert_eq!(a.call("summary", range.clone())["avg"], Value::Null);
    assert_eq!(a.day(TODAY)["not_counted_reason"], "today");
    a.call("set_day_mark", json!({ "date": TODAY, "mark": "complete" }));
    same(&a.call("summary", range)["avg"]["kcal"], 1800.0);
    let refused = a.refusal("set_day_mark", json!({ "date": day(-1), "mark": "complete" }));
    assert_eq!(refused.0, ErrorCode::Validation);
}

#[test]
fn day_start_0400() {
    let mut a = app();
    a.call("set_settings", json!({ "changes": { "day_start_min": 240 } }));
    let mut at = |local: &str| {
        a.local = local.into();
        text(&a.call("today", json!({})))
    };
    assert_eq!(at("2026-12-19T03:59"), "2026-12-18");
    assert_eq!(at("2026-12-19T04:00"), "2026-12-19");
    assert_eq!(at("2027-01-01T00:10"), "2026-12-31");
}

// ---- check-in ----

#[test]
fn checkin_caps_change() {
    let mut a = app();
    a.go(-28);
    planned(&mut a, woman(), 70.0);
    track(&mut a, 28, 2400.0, 70.0, 0.0);
    let p = proposal(&mut a);
    near(&p["measured_tdee_kcal"], 2400.0, 1e-6);
    near(&p["previous_tdee_kcal"], 2092.875, 1e-6);
    // Half of the way with 28 counted days: 2,246.4 - 550 is 156 more than 1,540.
    near(&p["tdee_kcal"], 2246.4375, 1e-6);
    same(&p["target"]["kcal"], 1690.0);
    assert_eq!((&p["capped"], &p["held"]), (&json!(true), &json!(false)));
    // Nothing changes before the answer. "Keep" keeps the target and the estimate.
    same(&a.day(TODAY)["target"]["kcal"], 1540.0);
    let s = a.call("answer_checkin", json!({ "decision": "keep" }));
    same(&s["target"]["kcal"], 1540.0);
    near(&s["checkins"][0]["tdee_kcal"], 2246.4375, 1e-6);
    assert_eq!(s["checkins"][0]["decision"], "kept");
    // Only an accepted estimate replaces the formula.
    assert_eq!(s["calc"]["tdee_source"], "formula");
    assert_eq!(s["checkin"]["state"], "waiting");
    assert_eq!(s["checkin"]["next"], day(7));
}

#[test]
fn checkin_never_below_floor() {
    let run = |kcal: f64| {
        let mut a = app();
        a.go(-28);
        planned(&mut a, woman(), 60.0);
        a.call("save_target", json!({ "target": target(kcal, ZERO), "confirm": ["below_floor"] }));
        track(&mut a, 28, 1300.0, 60.0, 0.0);
        proposal(&mut a)
    };
    // 1,621 - 550 is 1,071, and 150 less than 1,250 is 1,100: still not under 1,200.
    let p = run(1250.0);
    same(&p["target"]["kcal"], 1200.0);
    assert_eq!(p["held"], true);
    // Already under it on the user's own decision: stays.
    let p = run(1150.0);
    same(&p["target"]["kcal"], 1150.0);
    assert_eq!(p["held"], true);
}

#[test]
fn checkin_held_by_care() {
    let mut a = app();
    a.go(-28);
    planned(&mut a, woman(), 60.0);
    let before = a.call("plan", json!({}))["target"]["kcal"].clone();
    same(&before, 1390.0);
    track(&mut a, 28, 1190.0, 60.0, -0.05);
    let notices = a.call("notices", json!({}));
    assert_eq!((&notices[0]["kind"], &notices[0]["reason"]), (&json!("care"), &json!("low_intake")));
    let p = proposal(&mut a);
    assert!(num(&p["tdee_kcal"]) - 550.0 < 1300.0);
    assert_eq!((&p["target"]["kcal"], &p["held"]), (&before, &json!(true)));
}

#[test]
fn care_counts_partial_days() {
    let mut a = app();
    a.call("set_settings", json!({ "changes": { "region": "DE" } }));
    for d in -14..-4 {
        a.quick(&day(d), 500.0);
    }
    // Every one of them looks partial.
    let range = json!({ "from": day(-14), "to": day(-1) });
    assert_eq!(a.call("summary", range)["counted_days"], 0);
    let care = |a: &mut App| {
        let all = a.call("notices", json!({}));
        all.as_array().unwrap().iter().find(|n| n["kind"] == "care").cloned()
    };
    let n = care(&mut a).expect("a care notice");
    assert_eq!(n["reason"], "low_intake");
    assert_eq!(n["helplines"][0]["phone"], "0221 892031");
    a.call("set_settings", json!({ "changes": { "region": "GB" } }));
    assert_eq!(care(&mut a).unwrap()["helplines"], json!([]));
    // Dismissed for 28 days.
    a.call("dismiss_notice", json!({ "kind": "care" }));
    assert_eq!(care(&mut a), None);
    // Nine days are too few to say anything.
    let mut a = app();
    for d in -14..-5 {
        a.quick(&day(d), 500.0);
    }
    assert_eq!(care(&mut a), None);
}

// ---- codes and Open Food Facts ----

/// What scanning a product brings back.
fn scan(a: &mut App, product: Value) -> Value {
    a.call("set_settings", json!({ "changes": { "online_lookup": true } }));
    let body = json!({ "status": 1, "product": product }).to_string();
    let args = json!({ "code": "4006381333931", "format": "EAN_13" });
    let (url, r) = a.online("lookup_code", args, 200, &body);
    assert!(url.starts_with("https://world.openfoodfacts.org/api/v2/product/4006381333931.json"));
    assert_eq!(r["kind"], "found", "{r}");
    r
}

#[test]
fn off_missing_is_null() {
    let mut a = app();
    let n = json!({ "energy-kcal_100g": 50, "proteins_100g": 0, "salt_100g": 0.5 });
    let r = scan(&mut a, json!({ "product_name": "Drink", "nutriments": n }));
    let n = &r["draft"]["nutrients"];
    same(&n["protein_g"], 0.0);
    same(&n["sodium_mg"], 200.0);
    for k in ["fat_g", "carbs_g", "fibre_g", "kj", "iron_mg"] {
        assert_eq!(n[k], Value::Null, "{k}");
    }
    // The second scan doesn't ask again.
    let args = json!({ "code": "4006381333931", "format": null });
    assert_eq!(a.call("lookup_code", args)["cached"], true);
}

#[test]
fn off_ignores_estimates() {
    let r = scan(&mut app(), json!({
        "product_name": "Jam", "nutriments": { "energy-kcal_100g": 250 },
        "nutriments_estimated": { "proteins_100g": 1, "fat_100g": 2, "iron_100g": 3 },
        "nutriments_estimated_ingredients": { "carbohydrates_100g": 60 },
    }));
    let n = r["draft"]["nutrients"].as_object().unwrap().clone();
    let known: Vec<_> = n.iter().filter(|(_, v)| !v.is_null()).map(|(k, _)| k.as_str()).collect();
    assert_eq!(known, ["kcal"]);
}

#[test]
fn online_problems_are_answers() {
    let mut a = app();
    let args = json!({ "code": "4006381333931", "format": null });
    assert_eq!(a.call("lookup_code", args.clone())["kind"], "lookup_off");
    assert_eq!(a.call("search_online", json!({ "query": "skyr" }))["kind"], "lookup_off");
    a.call("set_settings", json!({ "changes": { "online_lookup": true } }));
    assert_eq!(a.online("lookup_code", args.clone(), 0, "").1["kind"], "offline");
    assert_eq!(a.online("lookup_code", args.clone(), 200, "<html>").1["kind"], "offline");
    assert_eq!(a.online("lookup_code", args.clone(), 404, r#"{"status":0}"#).1["kind"], "not_found");
    assert_eq!(a.online("lookup_code", args, 429, "").1["kind"], "rate_limited");
}

#[test]
fn packaged_barilla_catalog_search_and_scan_are_offline() {
    let mut a = app();
    a.lang = "de";
    let search = |a: &mut App, query: &str| a.call("search_catalog", json!({ "query": query }));
    let hits = search(&mut a, "Barilla Pesto");
    let hits = hits.as_array().unwrap();
    assert_eq!(hits.len(), 4);
    let names = ["8076809513746", "8076809523547", "8076809580724", "8076809581868"];
    for (code, kcal) in names.into_iter().zip([492.0, 324.0, 492.0, 477.0]) {
        let scanned = a.call("lookup_code", json!({ "code": code, "format": "EAN_13" }));
        assert_eq!(scanned["kind"], "found");
        assert!(scanned["catalog_source"].as_str().unwrap().starts_with("https://"));
        same(&scanned["draft"]["nutrients"]["kcal"], kcal);
        assert!(hits.iter().any(|h| h["draft"] == scanned["draft"]));
        assert_eq!(search(&mut a, code)[0]["draft"], scanned["draft"]);
    }
    assert_eq!(search(&mut a, "Barilla Pesto Rosso").as_array().unwrap().len(), 1);
    assert_eq!(search(&mut a, "Barilla Pesto Pistazie").as_array().unwrap().len(), 1);
    assert!(search(&mut a, "oats").as_array().unwrap().is_empty());
    let guanciale = search(&mut a, "Guanciale");
    assert_eq!(guanciale.as_array().unwrap().len(), 1);
    same(&guanciale[0]["draft"]["nutrients"]["kcal"], 559.0);
    assert_eq!(guanciale[0]["draft"]["brand"], "EDEKA Herzstücke");
    assert!(guanciale[0]["draft"]["nutrients"]["fibre_g"].is_null());
    let scanned = a.call("lookup_code", json!({ "code": "4311501127902", "format": "EAN_13" }));
    assert_eq!(scanned["draft"], guanciale[0]["draft"]);
}

#[test]
fn off_modern_search_localizes_and_de_duplicates_hits() {
    let mut a = app();
    a.lang = "de";
    a.call("set_settings", json!({ "changes": { "online_lookup": true } }));
    let eu = json!({
        "code": "8076809581868", "product_name": "Pesto", "product_name_de": "Pistazienpesto",
        "brands": ["xx:barilla"], "countries": ["en:france", "en:germany"],
        "nutriments": {"energy-kcal_100g": 477},
    });
    let us = json!({
        "code": "4006381333931", "product_name_en": "Red pesto", "product_name": "Red pesto",
        "brands": ["xx:favourites"], "countries": ["en:united-states"],
        "nutriments": {"energy-kcal_100g": 320},
    });
    let body = json!({"hits": [us, eu, eu], "count": 3});
    let (url, results) = a.online("search_online", json!({"query": "Barilla & Pesto"}), 200, &body.to_string());
    assert!(url.starts_with("https://search.openfoodfacts.org/search?q=Barilla%20%26%20Pesto&langs=de,en"));
    let items = results["items"].as_array().unwrap();
    assert_eq!(items.len(), 2);
    assert_eq!(items[0]["draft"]["name"], "Pistazienpesto");
    assert_eq!(items[0]["draft"]["brand"], "Barilla");
    assert_eq!(items[0]["draft"]["carb_basis"], "eu");
    assert_eq!(items[1]["draft"]["carb_basis"], "us");
}

#[test]
fn upc_e_expands() {
    let full = Code::Product("00042100005264".into());
    assert_eq!(codes::read("04252614", Some("UPC_E")), full);
    assert_eq!(codes::read("042100005264", None), full);
}

#[test]
fn us_sum_excludes_fibre() {
    let mut a = app();
    let n = json!({ "kcal": 345, "protein_g": 8, "carbs_g": 88, "fat_g": 2, "fibre_g": 12 });
    let mut sums = |basis: &str| {
        let food = with(draft("Flakes", n.clone()), json!({ "carb_basis": basis }));
        let c = a.call("check_food", json!({ "food": food }));
        codes(&c["warnings"]).into_iter().filter(|c| c.starts_with("sum")).collect::<Vec<_>>()
    };
    assert!(sums("us").is_empty());
    assert_eq!(sums("eu"), ["sum_over_100"]);
}

// ---- search and text entry ----

/// The names found, best first.
fn find(a: &mut App, query: &str) -> Vec<String> {
    let r = a.call("search_foods", json!({ "query": query }));
    r["items"].as_array().unwrap().iter().map(|f| text(&f["name"])).collect()
}

fn pantry(names: &[&str]) -> App {
    let mut a = app();
    for (i, n) in names.iter().enumerate() {
        a.food(n, json!({ "kcal": 100 + i }));
    }
    a
}

#[test]
fn search_compound_both_ways() {
    let mut a = pantry(&["Vollkornbrot", "Brot, Vollkorn", "Butter"]);
    assert_eq!(find(&mut a, "vollkornbrot"), ["Vollkornbrot", "Brot, Vollkorn"]);
    assert_eq!(find(&mut a, "brot"), ["Brot, Vollkorn", "Vollkornbrot"]);
    assert!(find(&mut a, "brot butter").is_empty(), "every word has to match");
}

#[test]
fn search_typo() {
    let mut a = pantry(&["Joghurt", "Mozzarella", "Tee"]);
    assert_eq!(find(&mut a, "jogurt"), ["Joghurt"]);
    assert_eq!(find(&mut a, "mozarela"), ["Mozzarella"]);
    assert_eq!(find(&mut a, "mozz"), ["Mozzarella"]);
    assert!(find(&mut a, "reh").is_empty(), "three letters are too few to guess");
}

#[test]
fn search_umlaut_forms() {
    let mut a = pantry(&["Müsli", "Weißbrot", "Crème fraîche"]);
    for q in ["müsli", "MÜSLI", "muesli", "musli"] {
        assert_eq!(find(&mut a, q), ["Müsli"], "{q}");
    }
    assert_eq!(find(&mut a, "weissbrot"), ["Weißbrot"]);
    assert_eq!(find(&mut a, "creme fraiche"), ["Crème fraîche"]);
}

#[test]
fn search_plural() {
    let mut a = pantry(&["Banane", "Tomate", "Berry", "Apple"]);
    for (q, f) in [("bananen", "Banane"), ("tomaten", "Tomate"), ("berries", "Berry"), ("apples", "Apple")] {
        assert_eq!(find(&mut a, q), [f], "{q}");
    }
}

fn parse(a: &mut App, text: &str) -> Vec<Value> {
    a.call("parse_text", json!({ "text": text })).as_array().unwrap().clone()
}

/// Quantity, unit and the first food.
fn line(v: &Value) -> (f64, String, String) {
    (num(&v["amount"]["quantity"]), text(&v["amount"]["unit"]), text(&v["matches"][0]["name"]))
}

#[test]
fn parse_german_and_english() {
    let mut a = pantry(&["Skyr", "Mac and cheese"]);
    let portion = json!([{ "id": 0, "label": "Scheibe", "size": 50 }]);
    let bread = with(draft("Brot", json!({ "kcal": 240 })), json!({ "portions": portion }));
    a.call("save_food", json!({ "food": bread }));
    let egg = with(draft("Eier", json!({ "kcal": 137 })), json!({ "serving_size": 55 }));
    a.call("save_food", json!({ "food": egg }));
    let milk = with(draft("Milch", json!({ "kcal": 64 })), json!({ "measure": "ml" }));
    a.call("save_food", json!({ "food": milk }));

    let got = parse(&mut a, "200 g Skyr, zwei Eier und 1,5 EL Milch\n2 Scheiben Brot; 300 kcal");
    let lines: Vec<_> = got[..4].iter().map(line).collect();
    let expect = [(200.0, "g", "Skyr"), (2.0, "serving", "Eier"), (1.5, "tbsp", "Milch"), (2.0, "portion", "Brot")];
    for (l, e) in lines.iter().zip(expect) {
        assert_eq!((l.0, l.1.as_str(), l.2.as_str()), e);
    }
    assert_eq!(got[3]["amount"]["portion_id"], 1);
    same(&got[4]["quick_kcal"], 300.0);
    assert_eq!(got[4]["matches"], json!([]));

    let got = parse(&mut a, "½ cup of milch and 100g mac and cheese, unicorn steak, skyr");
    assert_eq!(line(&got[0]), (0.5, "cup".into(), "Milch".into()));
    assert_eq!(line(&got[1]), (100.0, "g".into(), "Mac and cheese".into()));
    assert_eq!((&got[2]["matches"], &got[2]["raw"]), (&json!([]), &json!("unicorn steak")));
    assert_eq!((&got[3]["amount"], &got[3]["count"]), (&Value::Null, &Value::Null));
    // Nothing was logged.
    assert_eq!(a.day(TODAY)["totals"]["kcal"]["of"], 0);
}

#[test]
fn parse_count_without_portion() {
    let mut a = pantry(&["Tofu"]);
    let got = parse(&mut a, "2 tofu");
    assert_eq!((&got[0]["amount"], &got[0]["count"]), (&Value::Null, &json!(2.0)));
    assert_eq!(got[0]["matches"][0]["name"], "Tofu");
}

// ---- the food table ----

fn with_table() -> App {
    let mut a = app();
    a.h.table = Some(food_table());
    a
}

fn table_id(r: &str) -> i64 {
    macrolog_domain::table::id_of_ref(r).unwrap()
}

const APPLE: &str = "bls:F110100";
const MILK: &str = "bls:M111300";

fn in_table(a: &mut App, query: &str) -> Vec<Value> {
    let r = a.call("search_table", json!({ "query": query, "limit": 50 }));
    r["items"].as_array().unwrap().clone()
}

#[test]
fn table_loads() {
    let t = food_table();
    let ids: Vec<i64> = t.ids().collect();
    assert_eq!(ids.len(), t.counts[0] + t.counts[1]);
    assert_eq!(t.counts, [6628, 33]);
    assert_eq!(ids.iter().collect::<BTreeSet<_>>().len(), ids.len());
    assert!(ids.iter().all(|i| *i < 0 && *i > -(1 << 53)));
    let mut a = with_table();
    for i in ids {
        let f = a.call("food", json!({ "id": i }));
        assert!(f["nutrients"]["kcal"].is_number(), "{f}");
        assert_eq!((&f["saved"], &f["uid"], &f["verified"]), (&json!(false), &json!(""), &json!(false)));
        assert_eq!(f["source"], text(&f["ref"]).split(':').next().unwrap());
        assert_eq!(table_id(&text(&f["ref"])), i);
        assert!(num(&f["suggested"]["amount"]["quantity"]) > 0.0);
    }
    let sources = a.call("data_sources", json!({}));
    assert_eq!((&sources[0]["foods"], &sources[1]["foods"]), (&json!(6628), &json!(33)));
}

#[test]
fn table_everyday_queries() {
    let first = [
        ("Apfel", "Apfel roh"), ("Ei", "Hühnerei roh"), ("Milch", "Vollmilch frisch, 3,5 %"),
        ("Haferflocken", "Hafer Flocken"), ("Hähnchenbrust", "Hähnchen Brustfilet, roh"),
        ("Brokkoli", "Broccoli roh"), ("Reis gekocht", "Reis poliert, gekocht"),
        ("Nudeln", "Teigwaren eifrei"), ("Käse", "Gouda"), ("Hafermilch", "Haferdrink"),
        ("Hüttenkäse", "Körniger Frischkäse"), ("Linsen", "Linse reif, gekocht"),
        ("apple", "Apfel roh"), ("eggs", "Hühnerei roh"), ("oats", "Hafer Flocken"),
        ("oat milk", "Haferdrink"), ("chicken breast", "Hähnchen Brustfilet, roh"),
        ("cooked rice", "Reis poliert, gekocht"), ("cottage cheese", "Körniger Frischkäse"),
        ("bell pepper", "Gemüsepaprika"), ("Käsekuchen", "Käsekuchen/Quarkkuchen (Mürbeteig)"),
        ("Kekse", "Butterkekse"), ("cheesecake", "Käsekuchen/Quarkkuchen (Mürbeteig)"),
        ("haehnchenbrust", "Hähnchen Brustfilet, roh"), ("brokoli", "Broccoli roh"),
    ];
    let mut a = with_table();
    for lang in ["de", "en"] {
        a.lang = lang;
        for (q, name) in first {
            let hits = in_table(&mut a, q);
            let hit = &hits.first().unwrap_or_else(|| panic!("{q} finds nothing"))["food"];
            let german = if lang == "de" { &hit["name"] } else { &hit["alt_name"] };
            assert!(text(german).starts_with(name), "{q} ({lang}): {german}");
        }
    }
    assert!(in_table(&mut a, "").is_empty());
}

#[test]
fn table_missing_is_null_trace_is_zero() {
    let mut a = with_table();
    // BLS: vitamin C of oat flakes is "<LOD or <LOQ", polyols of tofu are "-".
    let oats = a.call("food", json!({ "id": table_id("bls:C133000") }));
    same(&oats["nutrients"]["vitamin_c_mg"], 0.0);
    same(&oats["nutrients"]["sodium_mg"], 1.98);
    near(&oats["nutrients"]["salt_g"], 0.00495, 1e-9);
    let tofu = a.call("food", json!({ "id": table_id("bls:H861000") }));
    assert_eq!(tofu["nutrients"]["polyols_g"], Value::Null);
    assert_eq!(tofu["nutrients"]["erythritol_g"], Value::Null);
}

#[test]
fn table_us_carbs_lose_fibre() {
    let mut a = with_table();
    let bagel = table_id("usda:175050");
    let f = a.call("food", json!({ "id": bagel }));
    assert_eq!((&f["carb_basis"], &f["nutrients"]["carbs_g"]), (&json!("us"), &json!(53.4)));
    near(&a.log(TODAY, bagel, 200.0)["nutrients"]["carbs_g"], 2.0 * (53.4 - 2.3), 1e-9);
}

#[test]
fn table_first_use_saves_once() {
    let mut a = with_table();
    let apple = table_id(APPLE);
    a.call("food", json!({ "id": apple }));
    a.call("preview_entry", json!({ "food_id": apple, "amount": grams(50.0) }));
    assert!(find(&mut a, "").is_empty(), "looking saves nothing");
    let item = json!({ "food_id": apple, "amount": grams(100.0) });
    let items = json!([item, item]);
    let e = a.call("log_entries", json!({ "date": TODAY, "meal_id": 1, "items": items }));
    let own = e[0]["food_id"].as_i64().unwrap();
    assert!(own > 0);
    assert_eq!(e[1]["food_id"], own);
    assert_eq!(a.log(TODAY, apple, 10.0)["food_id"], own);
    assert_eq!(a.call("set_favourite", json!({ "id": apple, "favourite": true }))["id"], own);
    let r = a.call("search_foods", json!({ "query": "" }));
    assert_eq!(r["total"], 1);
    let f = &r["items"][0];
    assert_eq!((&f["saved"], &f["ref"], &f["source"]), (&json!(true), &json!(APPLE), &json!("bls")));
    assert_eq!(f["portions"][0]["label"], "medium");
    same(&f["portions"][0]["size"], 200.0);
}

#[test]
fn table_failed_log_saves_nothing() {
    let mut a = with_table();
    let items = json!([
        { "food_id": table_id(APPLE), "amount": grams(100.0) },
        { "food_id": 12345, "amount": grams(100.0) },
    ]);
    a.fails("log_entries", json!({ "date": TODAY, "meal_id": 1, "items": items }));
    assert!(find(&mut a, "").is_empty());
    assert_eq!(in_table(&mut a, "apfel roh")[0]["food"]["id"], table_id(APPLE));
}

#[test]
fn table_id_resolves_after_saving() {
    let mut a = with_table();
    let apple = table_id(APPLE);
    let own = a.log(TODAY, apple, 100.0)["food_id"].clone();
    let f = a.call("food", json!({ "id": apple }));
    assert_eq!((&f["id"], &f["saved"]), (&own, &json!(true)));
    // Also without the table, as when its download failed.
    a.h.table = None;
    assert_eq!(a.call("food", json!({ "id": apple }))["id"], own);
    let e = a.fails("food", json!({ "id": table_id(MILK) }));
    assert_eq!(e.code, ErrorCode::TableUnavailable);
    assert_eq!(a.fails("search_table", json!({ "query": "milk" })).code, ErrorCode::TableUnavailable);
    assert_eq!(parse(&mut a, "100 g apple")[0]["matches"][0]["id"], own);
}

#[test]
fn table_hidden_when_owned() {
    let mut a = with_table();
    let refs = |hits: Vec<Value>| hits.iter().map(|h| text(&h["food"]["ref"])).collect::<Vec<_>>();
    let before = refs(in_table(&mut a, "apfel"));
    assert_eq!(before[0], APPLE);
    a.log(TODAY, table_id(APPLE), 100.0);
    assert!(!refs(in_table(&mut a, "apfel")).contains(&APPLE.to_string()));
    // Found among your own, in both languages and by the table's extra words.
    for q in ["apfel", "apple", "äpfel"] {
        assert_eq!(find(&mut a, q), ["Apple raw"], "{q}");
    }
}

#[test]
fn table_deleted_food_returns() {
    let mut a = with_table();
    let apple = table_id(APPLE);
    let own = a.log(TODAY, apple, 100.0)["food_id"].clone();
    a.call("archive_food", json!({ "id": own }));
    assert_eq!(in_table(&mut a, "apfel")[0]["food"]["id"], apple);
    // Using it again brings back the same food.
    assert_eq!(a.log(TODAY, apple, 100.0)["food_id"], own);
    assert_eq!(a.call("food", json!({ "id": own }))["archived"], false);
    // Not when its values were the user's own.
    let f = a.call("food", json!({ "id": own }));
    let n = json!({ "kcal": 52, "carbs_g": 11.4 });
    a.call("save_food", json!({ "food": with(f, json!({ "nutrients": n })), "confirm": ALL_FOOD }));
    a.call("archive_food", json!({ "id": own }));
    let new = a.log(TODAY, apple, 100.0);
    assert_ne!(new["food_id"], own);
    same(&new["nutrients"]["kcal"], 58.0);
}

#[test]
fn table_edit_becomes_manual() {
    let mut a = with_table();
    let f = a.call("food", json!({ "id": table_id(APPLE) }));
    // A new portion leaves the values alone.
    let mine = with(f.clone(), json!({ "portions": [{ "id": 0, "label": "from the garden", "size": 90 }] }));
    let saved = a.call("save_food", json!({ "food": mine }));
    assert!(id(&saved) > 0);
    assert_eq!((&saved["source"], &saved["ref"]), (&json!("bls"), &json!(APPLE)));
    let n = with(saved["nutrients"].clone(), json!({ "kcal": 55 }));
    let edited = a.call("save_food", json!({ "food": with(saved, json!({ "nutrients": n })) }));
    assert_eq!((&edited["source"], &edited["ref"]), (&json!("manual"), &json!(APPLE)));
    assert_eq!(edited["version"], 2);
}

#[test]
fn table_name_follows_language() {
    let mut a = with_table();
    let own = a.log(TODAY, table_id(APPLE), 100.0)["food_id"].clone();
    let names = |a: &mut App, lang| {
        a.lang = lang;
        let f = a.call("food", json!({ "id": own }));
        (text(&f["name"]), f["alt_name"].clone(), f["name_lang"].clone())
    };
    assert_eq!(names(&mut a, "en"), ("Apple raw".into(), json!("Apfel roh"), Value::Null));
    assert_eq!(names(&mut a, "de"), ("Apfel roh".into(), json!("Apple raw"), Value::Null));
    // The entry keeps the name it was logged with.
    assert_eq!(a.day(TODAY)["meals"][0]["entries"][0]["name"], "Apple raw");
    let f = a.call("food", json!({ "id": own }));
    a.call("save_food", json!({ "food": with(f, json!({ "name": "Mein Apfel" })) }));
    assert_eq!(names(&mut a, "en"), ("Mein Apfel".into(), Value::Null, Value::Null));
    // USDA has English names only.
    let bagel = json!({ "id": table_id("usda:175050") });
    a.lang = "de";
    let f = a.call("food", bagel.clone());
    assert_eq!((&f["name_lang"], &f["alt_name"]), (&json!("en"), &Value::Null));
    a.lang = "en";
    assert_eq!(a.call("food", bagel)["name_lang"], Value::Null);
}

#[test]
fn table_milk_200_ml() {
    let mut a = with_table();
    let milk = table_id(MILK);
    let f = a.call("food", json!({ "id": milk }));
    assert_eq!((&f["units"][0], &f["portions_source"]), (&json!("ml"), &json!("usda")));
    let ml = json!({ "quantity": 200, "unit": "ml", "portion_id": null });
    let by_volume = a.call("preview_entry", json!({ "food_id": milk, "amount": ml }));
    let by_weight = a.call("preview_entry", json!({ "food_id": milk, "amount": grams(206.2) }));
    near(&by_volume["nutrients"]["kcal"], 62.0 * 2.062, 1e-9);
    near(&by_weight["nutrients"]["kcal"], 62.0 * 2.062, 1e-9);
}

// ---- the whole API ----

#[test]
fn operations_are_those_of_the_contract() {
    let api = include_str!("../../../ui/src/api.ts");
    let api = &api[api.find("export const api = {").unwrap()..];
    // call<Type>('name'…
    let theirs: BTreeSet<&str> =
        api.split(">('").skip(1).map(|s| s.split('\'').next().unwrap()).collect();
    let ours: BTreeSet<&str> = OPS.iter().map(|o| o.0).collect();
    assert_eq!(ours, theirs);
    assert_eq!(ours.len(), OPS.len());
}

#[test]
fn consent_comes_first() {
    let mut a = app();
    let weight = json!({ "date": TODAY, "kg": 70 });
    let waist = json!({ "date": TODAY, "kind": "waist", "cm": 80 });
    let plan = json!({ "profile": woman(), "weight_kg": 70 });
    for (op, args) in [("save_weight", weight.clone()), ("save_measurement", waist), ("save_plan", plan)] {
        assert_eq!(a.fails(op, args).code, ErrorCode::ConsentRequired, "{op}");
    }
    a.consent();
    a.call("save_weight", weight);
}

#[test]
fn export_delete_import_gives_the_same_data() {
    let mut a = with_table();
    a.go(-28);
    planned(&mut a, woman(), 70.0);
    track(&mut a, 28, 1900.0, 70.1, -0.0123);
    a.call("answer_checkin", json!({ "decision": "accept" }));
    let recipe = dish(&mut a, json!(333.3));
    let food = id(&a.call("save_recipe", json!({ "recipe": recipe }))["food"]);
    a.log(TODAY, food, 123.4);
    let gone = id(&a.log(TODAY, table_id(APPLE), 33.3));
    a.call("delete_entries", json!({ "ids": [gone] }));
    a.call("add_water", json!({ "date": TODAY, "ml": 250 }));
    a.call("set_day_mark", json!({ "date": TODAY, "mark": "complete" }));
    a.call("set_settings", json!({ "changes": { "region": "AT", "hide_weight": true } }));

    let file = a.call("export_data", json!({ "format": "json" }))[0]["content"].clone();
    let look = |a: &mut App| {
        let range = json!({ "from": day(-30), "to": TODAY });
        ["plan", "day", "history", "weights", "nutrients", "meal_slots", "saved_meals", "get_settings"]
            .map(|op| a.call(op, with(range.clone(), json!({ "date": TODAY }))))
    };
    let before = look(&mut a);
    let preview = a.call("preview_import", json!({ "content": file }));
    assert_eq!((&preview["foods"], &preview["weights"]), (&json!(4), &json!(28)));

    a.call("delete_all_data", json!({ "confirm": "delete all my data" }));
    assert_eq!(a.call("info", json!({}))["needs_onboarding"], true);
    assert!(find(&mut a, "").is_empty());
    a.call("import_data", json!({ "content": file }));
    assert_eq!(look(&mut a), before);
    assert_eq!(a.call("export_data", json!({ "format": "json" }))[0]["content"], file);

    // A damaged file leaves everything as it was.
    let broken = text(&file).replacen("\"kcal\":", "\"kcal\":\"x\",\"k\":", 1);
    let e = a.fails("import_data", json!({ "content": broken }));
    assert_eq!(e.code, ErrorCode::ImportInvalid);
    assert_eq!(look(&mut a), before);
}

#[test]
fn csv_is_for_german_excel() {
    let mut a = app();
    a.call("set_settings", json!({ "changes": { "region": "DE" } }));
    let food = a.food("Brot; \"dunkel\"", bread(220.0));
    a.log(TODAY, food, 12.5);
    let files = a.call("export_data", json!({ "format": "csv" }));
    let entries = files.as_array().unwrap().iter().find(|f| text(&f["name"]).contains("entries"));
    let content = text(&entries.unwrap()["content"]);
    assert!(content.starts_with('\u{feff}'));
    let row = content.lines().nth(1).unwrap();
    assert!(row.contains("\"Brot; \"\"dunkel\"\"\"") && row.contains(";27,5;"), "{row}");
    // Elsewhere with a point.
    a.call("set_settings", json!({ "changes": { "region": "US" } }));
    let files = a.call("export_data", json!({ "format": "csv" }));
    assert!(files.to_string().contains("27.5"));
}

// Two different OFF responses must resolve the same drink and retain the per-100 basis.
// Label reference: https://www.orangina.de/orangina-original (DE original, not Zero/Rouge).
// The barcode and serving metadata here are synthetic; never rely on this as a product identifier.
#[test]
fn drink_from_lookup_or_search_scales_once_in_preview_diary_and_recipe() {
    let product = json!({
        "code": "4006381333931", "product_name": "Orangina Original test fixture",
        "quantity": "0,5 L", "serving_size": "20 cl",
        "nutriments": { "energy-kcal_100g": 43.0, "energy-kcal_serving": 86.0,
            "energy-kj_100g": 183.0, "carbohydrates_100g": 10.1 }
    });
    let mut a = app();
    let scanned = scan(&mut a, product.clone())["draft"].clone();
    let body = json!({"hits": [product]}).to_string();
    let (_, results) = a.online("search_online", json!({"query":"Orangina"}), 200, &body);
    assert_eq!(results["items"][0]["draft"], scanned);
    assert_eq!(scanned["basis"], "per100");
    assert_eq!(scanned["measure"], "ml");
    same(&scanned["serving_size"], 200.0);
    same(&scanned["nutrients"]["kcal"], 43.0);
    let f = a.call("save_food", json!({"food":scanned,"confirm":ALL_FOOD}));
    let fid = id(&f);
    let amount = |q: f64, u: &str| json!({"quantity":q, "unit":u, "portion_id":null});
    for (q, u, expected) in [
        (50.0, "ml", 21.5),
        (500.0, "ml", 215.0),
        (0.5, "l", 215.0),
        (2.5, "serving", 215.0),
    ] {
        let v = a.call("preview_entry", json!({"food_id":fid,"amount":amount(q,u)}));
        same(&v["nutrients"]["kcal"], expected);
    }
    let parts = json!([{"food_id":fid,"amount":amount(500.0,"ml")}]);
    let e = a.call(
        "log_entries",
        json!({"date":TODAY, "meal_id":1, "items":parts}),
    );
    same(&e[0]["nutrients"]["kcal"], 215.0);
    same(&a.day(TODAY)["totals"]["kcal"]["value"], 215.0);
    let recipe = json!({"food_id":null,"name":"Two drink portions","cooked_weight_g":null,
        "servings":2,"ingredients":parts});
    let v = a.call("save_recipe", json!({"recipe":recipe}));
    same(&v["total"]["kcal"], 215.0);
    same(&v["per_serving"]["kcal"], 107.5);
    assert!(a
        .try_call(
            "preview_entry",
            json!({"food_id":fid,"amount":grams(500.0)})
        )
        .is_err());
    // Changing the definition later does not rewrite a historical entry.
    let mut edited = scanned;
    edited["id"] = json!(fid);
    edited["nutrients"]["kcal"] = json!(44.0);
    a.call("save_food", json!({"food":edited,"confirm":ALL_FOOD}));
    same(&a.day(TODAY)["totals"]["kcal"]["value"], 215.0);
}

#[test]
fn product_package_is_not_a_serving_or_a_density() {
    use macrolog_domain::{
        model::{Lang, Measure},
        off,
    };
    let label = |p: Value| off::draft(&p, None, Lang::De);
    let f = label(json!({"quantity":"0.5 L"}));
    assert_eq!(f.measure, Measure::Ml);
    assert_eq!(f.serving_size, None);
    assert_eq!(f.density_g_per_ml, None);
    let f = label(json!({"quantity":"6 x 250 ml", "serving_size":"50 g"}));
    assert_eq!(f.measure, Measure::G);
    assert_eq!(f.serving_size, Some(50.0));
    // When OFF provides both, serving_quantity is normalized already.
    let f = label(json!({"serving_size":"20 cl", "serving_quantity":"200"}));
    assert_eq!(f.serving_size, Some(200.0));
}
