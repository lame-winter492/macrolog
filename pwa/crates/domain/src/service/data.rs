//! Export, import and deleting everything.

use super::diary::{credit_of, target_on};
use super::planning::check_profile;
use super::*;
use crate::nutrients::{Nutrients, N};
use std::collections::BTreeSet;

/// Settings that belong to the user. Times of online calls don't.
const KEPT_SETTINGS: [&str; 3] = ["settings", "profile", "notices"];
const CONFIRM: &str = "delete all my data";
/// Ids stay exact in JavaScript.
const MAX_ID: i64 = 1 << 53;

/// Replies of Open Food Facts are a cache, kept apart from the user's data (ODbL).
fn exported() -> impl Iterator<Item = Table> {
    Table::ALL.iter().copied().filter(|t| *t != Table::OffCache)
}

/// An import file that was read and checked.
struct Import {
    rows: Vec<(Table, Row)>,
    settings: Vec<(&'static str, String)>,
    has_health_data: bool,
    consent_at: Option<String>,
}

impl Import {
    fn count(&self, t: Table) -> usize {
        self.rows.iter().filter(|r| r.0 == t).count()
    }
}

fn bad(what: impl std::fmt::Display) -> Error {
    Error::import(format!("This file can't be imported: {what}"))
}

/// A table for spreadsheets: semicolons, and a decimal comma where that is usual.
struct Csv {
    kind: &'static str,
    text: String,
    comma: bool,
    rows: usize,
}

impl Csv {
    fn row(&mut self, cells: Vec<Value>) {
        let cells: Vec<String> = cells.iter().map(|c| self.cell(c)).collect();
        self.text.push_str(&cells.join(";"));
        self.text.push_str("\r\n");
        self.rows += 1;
    }

    fn cell(&self, v: &Value) -> String {
        match v {
            Value::Null => String::new(),
            Value::Number(n) if n.is_f64() => {
                let s = format!("{:.6}", n.as_f64().unwrap_or(0.0));
                let s = s.trim_end_matches('0').trim_end_matches('.');
                let s = if s == "-0" { "0" } else { s };
                if self.comma {
                    s.replace('.', ",")
                } else {
                    s.to_string()
                }
            }
            Value::String(s) => {
                // Spreadsheets run text that starts like this as a formula.
                let formula = s.starts_with(['=', '+', '-', '@', '\t', '\r']);
                let s = if formula { format!("'{s}") } else { s.clone() };
                if s.contains([';', '"', '\n', '\r']) {
                    format!("\"{}\"", s.replace('"', "\"\""))
                } else {
                    s
                }
            }
            other => other.to_string(),
        }
    }
}

/// One row out of several lists of cells.
macro_rules! cells {
    ($($v:expr),* $(,)?) => { vec![$(json!($v)),*] };
}

fn nutrient_cells(n: &Nutrients) -> Vec<Value> {
    N::ALL.iter().map(|k| json!(n[*k])).collect()
}

impl<S: Store> E<'_, S> {
    pub(super) fn export_data(&self, a: &Value) -> Result<Value> {
        let stamp = date::text(self.now.local_day);
        match a["format"].as_str() {
            Some("json") => Ok(json!([{
                "name": format!("macrolog-{stamp}.json"),
                "mime": "application/json",
                "content": self.json_file()?,
            }])),
            Some("csv") => {
                let files = self.csv_files()?.into_iter().filter(|f| f.rows > 0).map(|f| {
                    json!({
                        "name": format!("macrolog-{stamp}-{}.csv", f.kind),
                        "mime": "text/csv;charset=utf-8",
                        "content": f.text,
                    })
                });
                Ok(files.collect())
            }
            _ => Err(Error::field("format", FieldCode::Invalid)),
        }
    }

    fn json_file(&self) -> Result<String> {
        let mut tables = serde_json::Map::new();
        for t in exported() {
            let rows = self.s.list(t, &Filter::All)?.into_iter().map(|r| {
                let data: Value = decode(&r.data)?;
                Ok(json!({ "id": r.id, "uid": r.uid, "updated_at": r.updated_at, "data": data }))
            });
            tables.insert(t.name().into(), rows.collect::<Result<_>>()?);
        }
        let mut settings = serde_json::Map::new();
        for k in KEPT_SETTINGS {
            if let Some(v) = self.setting::<Value>(k)? {
                settings.insert(k.into(), v);
            }
        }
        encode(&json!({
            "app": APP_NAME,
            "version": VERSION,
            "schema_version": SCHEMA_VERSION,
            "exported_at": self.now.utc,
            "settings": settings,
            "tables": tables,
        }))
    }

    /// Columns have the contract's field names, so a file reads the same in every language.
    fn csv(&self, kind: &'static str, head: &[&[&str]]) -> Csv {
        Csv {
            kind,
            // Excel needs the mark to read UTF-8.
            text: format!("\u{feff}{}\r\n", head.concat().join(";")),
            comma: matches!(self.set.region, Region::De | Region::At),
            rows: 0,
        }
    }

    fn csv_files(&self) -> Result<Vec<Csv>> {
        let lang = self.now.lang;
        let nutrients: Vec<&str> = N::ALL.iter().map(|n| n.key()).collect();
        let foods: Vec<Rec<Food>> = self.list(Filter::All)?;
        let names: BTreeMap<i64, &str> = order::map(foods.iter().map(|f| (f.id, f.v.name_in(lang))));
        let slots = self.slots()?;
        let meals: BTreeMap<i64, &str> = order::map(slots.iter().map(|s| (s.id, s.v.name_in(lang))));
        let targets = self.targets()?;

        let mut entries = self.csv(
            "entries",
            &[
                &["id", "date", "meal", "logged_at", "kind", "food_id", "name", "brand"],
                &["quantity", "unit", "amount_label"],
                &nutrients,
            ],
        );
        let mut list: Vec<Rec<Entry>> = self.list(Filter::All)?;
        order::sort_by(&mut list, |a, b| (&a.v.date, a.id).cmp(&(&b.v.date, b.id)));
        for r in &list {
            let e = &r.v;
            let meal = meals.get(&e.meal_id);
            let mut row = cells![r.id, e.date, meal, e.logged_at, e.kind, e.food_id, e.name, e.brand];
            row.extend(cells![e.amount.map(|a| a.quantity), e.amount.map(|a| a.unit), e.amount_label]);
            row.extend(nutrient_cells(&e.nutrients));
            entries.row(row);
        }

        let mut food_file = self.csv(
            "foods",
            &[
                &["id", "name", "brand", "code", "kind", "source", "ref", "verified", "prep"],
                &["basis", "measure", "serving_size", "serving_label", "density_g_per_ml"],
                &["carb_basis", "favourite", "archived"],
                &nutrients,
            ],
        );
        let mut portions = self.csv("portions", &[&["food_id", "food", "label", "size", "measure"]]);
        for r in &foods {
            let v = &r.v;
            let name = v.name_in(lang);
            let mut row = cells![r.id, name, v.brand, v.code, v.kind, v.source, v.table_ref];
            row.extend(cells![v.verified, v.prep, v.basis, v.measure, v.serving_size]);
            row.extend(cells![v.serving_label, v.density_g_per_ml, v.carb_basis]);
            row.extend(cells![v.favourite, v.archived]);
            row.extend(nutrient_cells(&v.nutrients));
            food_file.row(row);
            for p in &v.portions {
                portions.row(cells![r.id, name, p.label, p.size, v.measure]);
            }
        }

        let item_head = ["food_id", "food", "quantity", "unit", "amount_label"];
        let item = |i: &MealItem| {
            let food = names.get(&i.food_id);
            cells![i.food_id, food, i.amount.quantity, i.amount.unit, i.amount_label]
        };
        let recipe_head = ["recipe_food_id", "recipe", "cooked_weight_g", "servings"];
        let mut recipes = self.csv("recipes", &[&recipe_head, &item_head]);
        for r in self.list::<RecipeRecord>(Filter::All)? {
            let v = &r.v;
            for i in &v.ingredients {
                let name = names.get(&v.food_id);
                let mut row = cells![v.food_id, name, v.cooked_weight_g, v.servings];
                row.extend(item(i));
                recipes.row(row);
            }
        }
        let mut saved_meals = self.csv("saved_meals", &[&["id", "name"], &item_head]);
        for r in self.list::<SavedMealRecord>(Filter::All)? {
            for i in &r.v.items {
                let mut row = cells![r.id, r.v.name];
                row.extend(item(i));
                saved_meals.row(row);
            }
        }

        let mut weights = self.csv("weights", &[&["date", "kg", "trend_kg", "source"]]);
        for w in self.weight_points()? {
            weights.row(cells![w.date, w.kg, w.trend_kg, w.source]);
        }
        let mut measurements = self.csv("measurements", &[&["date", "kind", "cm"]]);
        for m in self.list::<MeasurementRecord>(Filter::All)? {
            measurements.row(cells![m.v.date, m.v.kind, m.v.cm]);
        }
        let mut exercise = self.csv(
            "exercise",
            &[
                &["date", "activity_code", "name", "met", "duration_min"],
                &["net_kcal", "credit_kcal"],
            ],
        );
        for x in self.list::<ExerciseRecord>(Filter::All)? {
            let x = x.v;
            let day = date::parse(&x.date).unwrap_or(0);
            let model = target_on(&targets, day).map(|t| t.v.exercise_model);
            let mut row = cells![x.date, x.activity_code, x.name, x.met, x.duration_min];
            row.extend(cells![x.net_kcal, credit_of(&x, model)]);
            exercise.row(row);
        }
        let mut water = self.csv("water", &[&["date", "ml", "at"]]);
        for w in self.list::<Water>(Filter::All)? {
            water.row(cells![w.v.date, w.v.ml, w.v.at]);
        }
        let mut target_file = self.csv(
            "targets",
            &[
                &["valid_from", "kcal", "protein_g", "carbs_g", "fat_g", "origin"],
                &["exercise_model", "weekday_shift_kcal"],
            ],
        );
        for t in &targets {
            let v = &t.v.values;
            // Seven numbers, Monday first, in one cell.
            let shift: Vec<String> = v.weekday_shift_kcal.iter().map(f64::to_string).collect();
            let mut row = cells![t.v.valid_from, v.kcal, v.protein_g, v.carbs_g, v.fat_g];
            row.extend(cells![t.v.origin, t.v.exercise_model, format!("[{}]", shift.join(" "))]);
            target_file.row(row);
        }
        let mut day_marks = self.csv("day_marks", &[&["date", "mark"]]);
        for m in self.list::<DayMarkRecord>(Filter::All)? {
            day_marks.row(cells![m.v.date, m.v.mark]);
        }
        Ok(vec![
            entries, food_file, portions, recipes, saved_meals, weights, measurements, exercise,
            water, target_file, day_marks,
        ])
    }

    // ---- import ----

    fn read_import(&self, a: &Value) -> Result<Import> {
        let content = a["content"]
            .as_str()
            .ok_or_else(|| Error::bad_request("content is missing"))?;
        let file: Value = serde_json::from_str(content.trim_start_matches('\u{feff}'))
            .map_err(|e| bad(format!("it isn't a JSON export ({e})")))?;
        if file["app"] != APP_NAME {
            return Err(bad("it isn't from this app"));
        }
        match file["schema_version"].as_i64() {
            Some(SCHEMA_VERSION) => {}
            Some(v) if v > SCHEMA_VERSION => return Err(Error::newer_schema()),
            _ => return Err(bad("its version is unknown")),
        }
        let tables = file["tables"].as_object().ok_or_else(|| bad("it has no tables"))?;
        if let Some(name) = tables.keys().find(|k| !exported().any(|t| t.name() == *k)) {
            return Err(bad(format!("unknown table {name}")));
        }
        let mut rows = Vec::new();
        for t in exported() {
            let list = match tables.get(t.name()) {
                None => continue,
                Some(v) => v.as_array().ok_or_else(|| bad(format!("{} isn't a list", t.name())))?,
            };
            let (mut ids, mut uids) = (BTreeSet::new(), BTreeSet::new());
            for r in list {
                let row = read_row(t, r)?;
                if !ids.insert(row.id) || !uids.insert(row.uid.clone()) {
                    return Err(bad(format!("{} {} is there twice", t.name(), row.id)));
                }
                rows.push((t, row));
            }
        }
        check_records(&rows)?;
        let health = |r: &(Table, Row)| matches!(r.0, Table::Weight | Table::Measurement);
        let mut out = Import {
            has_health_data: rows.iter().any(health),
            rows,
            settings: vec![],
            consent_at: None,
        };
        for k in KEPT_SETTINGS {
            let v = &file["settings"][k];
            if v.is_null() {
                continue;
            }
            let text = match k {
                "settings" => {
                    let s: Settings = part(k, v)?;
                    let time = s.consent_at.as_deref().map(date::instant_secs);
                    if time == Some(None) {
                        return Err(bad("settings: bad consent_at"));
                    }
                    check_settings(&s).done().map_err(bad)?;
                    out.consent_at = s.consent_at.clone();
                    encode(&s)?
                }
                "profile" => {
                    let p: Profile = part(k, v)?;
                    let mut c = Checks::default();
                    check_profile(&p, self.today, &mut c);
                    c.done().map_err(bad)?;
                    out.has_health_data = true;
                    encode(&p)?
                }
                _ => encode(&part::<NoticesSeen>(k, v)?)?,
            };
            out.settings.push((k, text));
        }
        Ok(out)
    }

    pub(super) fn preview_import(&self, a: &Value) -> Result<Value> {
        let i = self.read_import(a)?;
        let dates = || i.rows.iter().filter(|r| r.0 == Table::Entry).map(|r| r.1.keys[0].text());
        Ok(json!({
            "foods": i.count(Table::Food),
            "entries": i.count(Table::Entry),
            "weights": i.count(Table::Weight),
            "from": dates().min(),
            "to": dates().max(),
        }))
    }

    pub(super) fn import_data(&mut self, a: &Value) -> Result<Value> {
        let i = self.read_import(a)?;
        // Whoever agreed in the file or here doesn't have to do it again.
        let consent = i.consent_at.clone().or(self.set.consent_at.take());
        self.set.consent_at = consent.clone();
        if i.has_health_data {
            self.need_consent()?;
        }
        self.s.clear()?;
        self.foods.borrow_mut().clear();
        let no_slots = i.count(Table::MealSlot) == 0;
        for (t, row) in i.rows {
            self.s.put(t, row)?;
        }
        if no_slots {
            self.seed()?;
        }
        self.set = Settings::default();
        for (k, text) in i.settings {
            if k == "settings" {
                self.set = decode(&text)?;
            } else {
                self.s.put_setting(k, &text, &self.now.utc)?;
            }
        }
        self.set.consent_at = consent;
        self.put_setting("settings", &self.set.clone())?;
        Ok(Value::Null)
    }

    fn seed(&mut self) -> Result<()> {
        let h = self.h;
        migrate::seed_slots(self.s, &mut || uid(h), &self.now.utc)
    }

    /// The host deletes its backups afterwards.
    pub(super) fn delete_all_data(&mut self, a: &Value) -> Result<Value> {
        if a["confirm"] != CONFIRM {
            return Err(Error::bad_request(format!("Send confirm: \"{CONFIRM}\"")));
        }
        self.s.clear()?;
        self.foods.borrow_mut().clear();
        self.set = Settings::default();
        self.seed()?;
        Ok(Value::Null)
    }
}

fn part<T: DeserializeOwned>(name: &str, v: &Value) -> Result<T> {
    from_value(v).map_err(|e| bad(format!("{name}: {e}")))
}

fn read_row(t: Table, r: &Value) -> Result<Row> {
    let wrong = |what: &str| bad(format!("{} {}: {what}", t.name(), r["id"]));
    let text = |k: &str| r[k].as_str().filter(|s| !s.is_empty() && s.len() <= 100);
    let id = r["id"].as_i64().filter(|i| (1..MAX_ID).contains(i));
    let data = r["data"].to_string();
    Ok(Row {
        id: id.ok_or_else(|| wrong("bad id"))?,
        uid: text("uid").ok_or_else(|| wrong("bad uid"))?.to_string(),
        updated_at: text("updated_at")
            .filter(|s| date::instant_secs(s).is_some())
            .ok_or_else(|| wrong("bad updated_at"))?
            .to_string(),
        deleted_at: None,
        keys: keys_of(t, &data).map_err(|e| wrong(&e.message))?,
        data,
    })
}

/// Dates, amounts and links between records. Types were checked when they were read.
fn check_records(rows: &[(Table, Row)]) -> Result<()> {
    let ids = |t: Table| -> BTreeSet<i64> {
        rows.iter().filter(|r| r.0 == t).map(|r| r.1.id).collect()
    };
    let foods = ids(Table::Food);
    let mut slots = ids(Table::MealSlot);
    let mut live_slots = slots.is_empty();
    if slots.is_empty() {
        // The four default meals will be there.
        slots.extend(1..=4);
    }
    let mut unique = BTreeSet::new();
    for (t, r) in rows {
        // Every check gives whether it holds; the first that doesn't names the record.
        let need = |ok: bool, what: &str| {
            ok.then_some(()).ok_or_else(|| bad(format!("{} {}: {what}", t.name(), r.id)))
        };
        let day = |s: &str| need(date::parse(s).is_some(), "bad date");
        let above_0 = |x: f64| need(x > 0.0, "bad amount");
        let food = |id: i64| need(foods.contains(&id), "its food is missing");
        let values = |n: &Nutrients| {
            let positive = N::ALL.iter().all(|k| n[*k].is_none_or(|v| v >= 0.0));
            need(positive && n[N::Kcal].is_some(), "bad nutrients")
        };
        let items = |list: &[MealItem]| {
            for i in list {
                food(i.food_id)?;
                above_0(i.amount.quantity)?;
                above_0(i.base.amount)?;
                values(&i.nutrients)?;
            }
            need(!list.is_empty(), "it is empty")
        };
        // One live record for each of these.
        let mut only_one = |key: String| need(unique.insert((*t, key)), "there twice");
        match t {
            Table::Food => {
                let f: Food = decode(&r.data)?;
                values(&f.nutrients)?;
                for x in f.serving_size.iter().chain(&f.density_g_per_ml) {
                    above_0(*x)?;
                }
                let mut seen = BTreeSet::new();
                for p in &f.portions {
                    above_0(p.size)?;
                    need(seen.insert(p.id) && p.id <= f.last_portion_id, "bad portions")?;
                }
                if !f.archived {
                    for (kind, key) in [("code", &f.code), ("ref", &f.table_ref)] {
                        if let Some(key) = key {
                            only_one(format!("{kind} {key}"))?;
                        }
                    }
                }
            }
            Table::Recipe => {
                let x: RecipeRecord = decode(&r.data)?;
                food(x.food_id)?;
                above_0(x.servings)?;
                above_0(x.cooked_weight_g.unwrap_or(1.0))?;
                items(&x.ingredients)?;
                only_one(x.food_id.to_string())?;
            }
            Table::SavedMeal => items(&decode::<SavedMealRecord>(&r.data)?.items)?,
            Table::Entry => {
                let e: Entry = decode(&r.data)?;
                day(&e.date)?;
                need(date::instant_secs(&e.logged_at).is_some(), "bad logged_at")?;
                values(&e.nutrients)?;
                need(slots.contains(&e.meal_id), "its meal is missing")?;
                if let Some(id) = e.food_id {
                    food(id)?;
                }
                above_0(e.amount.map_or(1.0, |a| a.quantity))?;
                above_0(e.base.map_or(1.0, |b| b.amount))?;
            }
            Table::MealSlot => live_slots |= !decode::<MealSlot>(&r.data)?.removed,
            Table::Target => {
                let x: Target = decode(&r.data)?;
                let v = &x.values;
                day(&x.valid_from)?;
                above_0(v.kcal)?;
                let grams = [v.protein_g, v.carbs_g, v.fat_g].iter().all(|g| *g >= 0.0);
                need(grams && v.weekday_shift_kcal.len() == 7, "bad values")?;
            }
            Table::Checkin => {
                let x: Checkin = decode(&r.data)?;
                day(&x.date)?;
                above_0(x.tdee_kcal)?;
            }
            Table::Weight => {
                let x: Weight = decode(&r.data)?;
                day(&x.date)?;
                above_0(x.kg)?;
                only_one(x.date)?;
            }
            Table::Measurement => {
                let x: MeasurementRecord = decode(&r.data)?;
                day(&x.date)?;
                above_0(x.cm)?;
                only_one(format!("{} {}", x.date, kind_key(x.kind)))?;
            }
            Table::Exercise => day(&decode::<ExerciseRecord>(&r.data)?.date)?,
            Table::Water => {
                let x: Water = decode(&r.data)?;
                day(&x.date)?;
                above_0(x.ml)?;
            }
            Table::DayMark => {
                let x: DayMarkRecord = decode(&r.data)?;
                day(&x.date)?;
                only_one(x.date)?;
            }
            Table::OffCache => {}
        }
    }
    live_slots.then_some(()).ok_or_else(|| bad("it has no meals"))
}
