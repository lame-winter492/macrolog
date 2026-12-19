//! Every operation of the API (ui/src/api.ts). Each call is one transaction: all or nothing.
//!
//! `handle` answers at once or asks for a web page (`Step::Fetch`); the host fetches it and
//! hands the reply to `resume`.

mod body;
mod catalog;
mod data;
mod diary;
mod foods;
mod online;
mod planning;
mod recipes;
mod reports;

use crate::date::{self, Day, Now};
use crate::error::{Checks, Error, FieldCode, Result};
use crate::migrate;
use crate::model::*;
use crate::order;
use crate::store::*;
use crate::table::{self, FoodTable};
use crate::{APP_NAME, SCHEMA_VERSION, VERSION};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::cell::RefCell;
use std::collections::BTreeMap;
use std::rc::Rc;

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Backup {
    pub name: String,
    pub created_at: String,
    pub bytes: u64,
}

/// What the engine can't do or know by itself.
pub trait Host {
    fn random(&self, buf: &mut [u8]);
    /// "file" or "browser".
    fn storage(&self) -> &'static str;
    fn db_path(&self) -> Option<String>;
    fn backups(&self) -> Vec<Backup>;
    /// The built-in food table. The browser loads it late and may not have it yet.
    fn table(&self) -> Option<&FoodTable>;
}

pub enum Step {
    Done(Value),
    /// Get this address, then call `resume` with the token and the reply.
    Fetch { url: String, resume: Value },
}

/// What came back from a fetch. Status 0: no connection.
#[derive(Deserialize, Clone, Debug, Default)]
pub struct Reply {
    pub status: u16,
    #[serde(default)]
    pub body: String,
    /// The Retry-After header in seconds.
    #[serde(default)]
    pub retry_after_s: Option<i64>,
}

/// Every operation, and whether it writes.
pub const OPS: &[(&str, bool)] = &[
    ("info", false),
    ("get_settings", false),
    ("set_settings", true),
    ("give_consent", true),
    ("notices", false),
    ("dismiss_notice", true),
    ("today", false),
    ("day", false),
    ("history", false),
    ("summary", false),
    ("weeks", false),
    ("preview_entry", false),
    ("log_entries", true),
    ("update_entry", true),
    ("delete_entries", true),
    ("restore_entries", true),
    ("copy_entries", true),
    ("set_day_mark", true),
    ("suggestions", false),
    ("parse_text", false),
    ("meal_slots", false),
    ("save_meal_slots", true),
    ("search_foods", false),
    ("search_table", false),
    ("search_catalog", false),
    ("data_sources", false),
    ("food", false),
    ("check_food", false),
    ("save_food", true),
    ("set_favourite", true),
    ("archive_food", true),
    ("restore_food", true),
    ("lookup_code", true),
    ("search_online", true),
    ("recipe", false),
    ("preview_recipe", false),
    ("save_recipe", true),
    ("saved_meals", false),
    ("save_meal", true),
    ("delete_meal", true),
    ("log_meal", true),
    ("weights", false),
    ("save_weight", true),
    ("delete_weight", true),
    ("measurements", false),
    ("save_measurement", true),
    ("delete_measurement", true),
    ("activities", false),
    ("save_exercise", true),
    ("delete_exercise", true),
    ("add_water", true),
    ("delete_water", true),
    ("plan", false),
    ("preview_plan", false),
    ("save_plan", true),
    ("balance_target", false),
    ("save_target", true),
    ("answer_checkin", true),
    ("nutrients", false),
    ("export_data", false),
    ("preview_import", false),
    ("import_data", true),
    ("delete_all_data", true),
];

/// Gives a new store its meals. Safe to call on every start.
pub fn init<S: Store>(s: &mut S, h: &dyn Host, utc: &str) -> Result<()> {
    if s.next_id(Table::MealSlot)? > 1 {
        return Ok(());
    }
    s.begin(true)?;
    // Another process may have been faster.
    let r = s.next_id(Table::MealSlot).and_then(|next| match next {
        1 => migrate::seed_slots(s, &mut || uid(h), utc),
        _ => Ok(()),
    });
    finish(s, r)
}

pub fn handle<S: Store>(s: &mut S, h: &dyn Host, req: &Value) -> Result<Step> {
    let op = req["op"].as_str().unwrap_or_default();
    let (_, write) = OPS
        .iter()
        .find(|o| o.0 == op)
        .ok_or_else(|| Error::bad_request(format!("Unknown operation \"{op}\"")))?;
    let now = Now::read(
        req["ctx"]["utc"].as_str().unwrap_or_default(),
        req["ctx"]["local"].as_str().unwrap_or_default(),
        req["ctx"]["lang"].as_str(),
    )?;
    let empty = json!({});
    let args = req.get("args").filter(|a| a.is_object()).unwrap_or(&empty);
    s.begin(*write)?;
    let r = E::new(s, h, now).and_then(|mut e| e.run(op, args));
    finish(s, r)
}

pub fn resume<S: Store>(s: &mut S, h: &dyn Host, token: &Value, reply: &Reply) -> Result<Value> {
    let now = Now::read(
        token["utc"].as_str().unwrap_or_default(),
        token["local"].as_str().unwrap_or_default(),
        token["lang"].as_str(),
    )?;
    s.begin(true)?;
    let r = E::new(s, h, now).and_then(|mut e| e.resume_online(token, reply));
    finish(s, r)
}

fn finish<S: Store, T>(s: &mut S, r: Result<T>) -> Result<T> {
    let r = r.and_then(|v| s.commit().map(|()| v));
    if r.is_err() {
        s.rollback();
    }
    r
}

pub fn uid(h: &dyn Host) -> String {
    let mut b = [0u8; 16];
    h.random(&mut b);
    b.iter().map(|b| format!("{b:02x}")).collect()
}

/// Reads the arguments of an operation.
fn args<T: DeserializeOwned>(a: &Value) -> Result<T> {
    from_value(a).map_err(|e| Error::bad_request(format!("Bad arguments: {e}")))
}

/// Field errors for numbers that are missing or text, before `args` would give up on them.
/// Paths are written like `food.serving_size`.
fn numbers(a: &Value, paths: &[&str]) -> Result<()> {
    let mut c = Checks::default();
    for p in paths {
        check_number(a, p, &mut c);
    }
    c.done()
}

fn check_number(a: &Value, path: &str, c: &mut Checks) {
    match a.pointer(&format!("/{}", path.replace('.', "/"))) {
        None | Some(Value::Null) => c.fail(path, FieldCode::Required),
        Some(Value::Number(_)) => {}
        Some(_) => c.fail(path, FieldCode::NotANumber),
    }
}

const MAX_TEXT: usize = 200;

/// Trimmed text, `None` when empty.
fn clean(s: &Option<String>) -> Option<String> {
    s.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(String::from)
}

fn check_name(name: &str, field: &str, c: &mut Checks) -> String {
    let name = name.trim();
    if name.is_empty() {
        c.fail(field, FieldCode::Required);
    } else if name.chars().count() > MAX_TEXT {
        c.fail(field, FieldCode::OutOfRange);
    }
    name.to_string()
}

fn check_text(s: &Option<String>, field: &str, c: &mut Checks) -> Option<String> {
    let s = clean(s);
    if s.as_ref().is_some_and(|s| s.chars().count() > MAX_TEXT) {
        c.fail(field, FieldCode::OutOfRange);
    }
    s
}

fn day_arg(field: &str, s: &str) -> Result<Day> {
    date::parse(s).ok_or_else(|| Error::field(field, FieldCode::Invalid))
}

/// One call: the store inside its transaction, the clock and the settings.
struct E<'a, S: Store> {
    s: &'a mut S,
    h: &'a dyn Host,
    now: Now,
    set: Settings,
    today: Day,
    foods: RefCell<BTreeMap<i64, Rc<Rec<Food>>>>,
}

#[derive(Deserialize)]
struct IdArg {
    id: i64,
}
#[derive(Deserialize)]
struct RangeArg {
    from: String,
    to: String,
}

impl<'a, S: Store> E<'a, S> {
    fn new(s: &'a mut S, h: &'a dyn Host, now: Now) -> Result<E<'a, S>> {
        let set = match s.setting("settings")? {
            Some(d) => decode(&d)?,
            None => Settings::default(),
        };
        Ok(E {
            today: now.diary_day(set.day_start_min),
            s,
            h,
            now,
            set,
            foods: RefCell::default(),
        })
    }

    fn run(&mut self, op: &str, a: &Value) -> Result<Step> {
        let v = match op {
            "info" => self.info()?,
            "get_settings" => json!(self.set),
            "set_settings" => self.set_settings(a)?,
            "give_consent" => self.give_consent()?,
            "notices" => json!(self.notices()?),
            "dismiss_notice" => self.dismiss_notice(a)?,
            "today" => json!(date::text(self.today)),
            "day" => self.day(a)?,
            "history" => self.history(a)?,
            "summary" => self.summary(a)?,
            "weeks" => self.weeks(a)?,
            "preview_entry" => self.preview_entry(a)?,
            "log_entries" => self.log_entries(a)?,
            "update_entry" => self.update_entry(a)?,
            "delete_entries" => self.delete_entries(a)?,
            "restore_entries" => self.restore_entries(a)?,
            "copy_entries" => self.copy_entries(a)?,
            "set_day_mark" => self.set_day_mark(a)?,
            "suggestions" => self.suggestions(a)?,
            "parse_text" => self.parse_text(a)?,
            "meal_slots" => self.meal_slots()?,
            "save_meal_slots" => self.save_meal_slots(a)?,
            "search_foods" => self.search_foods(a)?,
            "search_table" => self.search_table(a)?,
            "search_catalog" => self.search_catalog(a)?,
            "data_sources" => self.data_sources(),
            "food" => {
                let f = self.food(args::<IdArg>(a)?.id)?;
                self.food_out(&f)?
            }
            "check_food" => self.check_food(a)?,
            "save_food" => self.save_food(a)?,
            "set_favourite" => self.set_favourite(a)?,
            "archive_food" => self.archive_food(a)?,
            "restore_food" => self.restore_food(a)?,
            "lookup_code" => return self.lookup_code(a),
            "search_online" => return self.search_online(a),
            "recipe" => self.recipe(a)?,
            "preview_recipe" => self.preview_recipe(a)?,
            "save_recipe" => self.save_recipe(a)?,
            "saved_meals" => self.saved_meals()?,
            "save_meal" => self.save_meal(a)?,
            "delete_meal" => self.delete::<SavedMealRecord>(a)?,
            "log_meal" => self.log_meal(a)?,
            "weights" => self.weights(a)?,
            "save_weight" => self.save_weight(a)?,
            "delete_weight" => self.delete::<Weight>(a)?,
            "measurements" => self.measurements(a)?,
            "save_measurement" => self.save_measurement(a)?,
            "delete_measurement" => self.delete::<MeasurementRecord>(a)?,
            "activities" => json!(crate::activities::ACTIVITIES),
            "save_exercise" => self.save_exercise(a)?,
            "delete_exercise" => self.delete::<ExerciseRecord>(a)?,
            "add_water" => self.add_water(a)?,
            "delete_water" => self.delete::<Water>(a)?,
            "plan" => self.plan_state()?,
            "preview_plan" => self.preview_plan(a)?,
            "save_plan" => self.save_plan(a)?,
            "balance_target" => self.balance_target(a)?,
            "save_target" => self.save_target(a)?,
            "answer_checkin" => self.answer_checkin(a)?,
            "nutrients" => self.nutrients(a)?,
            "export_data" => self.export_data(a)?,
            "preview_import" => self.preview_import(a)?,
            "import_data" => self.import_data(a)?,
            "delete_all_data" => self.delete_all_data(a)?,
            _ => return Err(Error::bad_request(format!("Unknown operation \"{op}\""))),
        };
        Ok(Step::Done(v))
    }

    // ---- records ----

    /// A record that isn't deleted.
    fn get<T: Data>(&self, id: i64) -> Result<Rec<T>> {
        match self.s.get(T::TABLE, id)? {
            Some(r) if r.deleted_at.is_none() => Rec::from_row(r),
            _ => Err(Error::not_found(T::TABLE.name(), id)),
        }
    }

    fn list<T: Data>(&self, f: Filter) -> Result<Vec<Rec<T>>> {
        self.s.list(T::TABLE, &f)?.into_iter().map(Rec::from_row).collect()
    }

    fn between<T: Data>(&self, from: Day, to: Day) -> Result<Vec<Rec<T>>> {
        let key = |d| Key::Text(date::text(d));
        self.list(Filter::Between("date", key(from), key(to)))
    }

    fn add<T: Data>(&mut self, v: T) -> Result<Rec<T>> {
        let rec = Rec {
            id: self.s.next_id(T::TABLE)?,
            uid: uid(self.h),
            updated_at: self.now.utc.clone(),
            deleted_at: None,
            v,
        };
        self.s.put(T::TABLE, rec.to_row()?)?;
        Ok(rec)
    }

    fn save<T: Data>(&mut self, rec: &mut Rec<T>) -> Result<()> {
        rec.updated_at = self.now.utc.clone();
        self.s.put(T::TABLE, rec.to_row()?)
    }

    fn remove<T: Data>(&mut self, mut rec: Rec<T>) -> Result<()> {
        rec.deleted_at = Some(self.now.utc.clone());
        self.save(&mut rec)
    }

    /// Deletes by id; deleting twice is fine.
    fn delete<T: Data>(&mut self, a: &Value) -> Result<Value> {
        let id = args::<IdArg>(a)?.id;
        match self.s.get(T::TABLE, id)? {
            None => Err(Error::not_found(T::TABLE.name(), id)),
            Some(r) if r.deleted_at.is_some() => Ok(Value::Null),
            Some(r) => self.remove(Rec::<T>::from_row(r)?).map(|()| Value::Null),
        }
    }

    /// Any food by id, also one hidden from lists. A negative id is a food of the built-in
    /// table, or your own copy of it once there is one.
    fn food(&self, id: i64) -> Result<Rc<Rec<Food>>> {
        if let Some(f) = self.foods.borrow().get(&id) {
            return Ok(f.clone());
        }
        let f = if id > 0 {
            self.get::<Food>(id)?
        } else {
            let not_found = || Error::not_found("food", id);
            let r = table::ref_of(id).ok_or_else(not_found)?;
            match self.foods_with_ref(&r)?.into_iter().find(|f| !f.v.archived) {
                Some(own) => own,
                None => Rec {
                    id,
                    uid: String::new(),
                    updated_at: String::new(),
                    deleted_at: None,
                    v: self
                        .h
                        .table()
                        .ok_or_else(table::unavailable)?
                        .food(id, self.now.lang)
                        .ok_or_else(not_found)?,
                },
            }
        };
        let f = Rc::new(f);
        self.foods.borrow_mut().insert(id, f.clone());
        Ok(f)
    }

    /// Your foods that came from this place in the table, newest first.
    fn foods_with_ref(&self, r: &str) -> Result<Vec<Rec<Food>>> {
        let mut found = self.list::<Food>(Filter::Is("ref", r.into()))?;
        found.reverse();
        Ok(found)
    }

    /// Makes a table food yours the first time it is used, and gives its real id.
    fn own_id(&mut self, id: i64) -> Result<i64> {
        let food = self.food(id)?;
        if food.id > 0 {
            return Ok(food.id);
        }
        let r = food.v.table_ref.clone().unwrap_or_default();
        // One that was deleted comes back, unless its values had been edited.
        let untouched = |f: &Rec<Food>| matches!(f.v.source, FoodSource::Bls | FoodSource::Usda);
        if let Some(mut old) = self.foods_with_ref(&r)?.into_iter().find(untouched) {
            old.v.archived = false;
            if let Some(code) = &old.v.code {
                if self.food_by_code(code)?.is_some() {
                    old.v.code = None;
                }
            }
            self.save_food_record(&mut old)?;
            return Ok(old.id);
        }
        self.foods.borrow_mut().clear();
        Ok(self.add(food.v.clone())?.id)
    }

    fn save_food_record(&mut self, rec: &mut Rec<Food>) -> Result<()> {
        // Negative ids may be in there too.
        self.foods.borrow_mut().clear();
        self.save(rec)
    }

    fn setting<T: DeserializeOwned>(&self, key: &str) -> Result<Option<T>> {
        self.s.setting(key)?.map(|d| decode(&d)).transpose()
    }

    fn put_setting<T: Serialize>(&mut self, key: &str, v: &T) -> Result<()> {
        self.s.put_setting(key, &encode(v)?, &self.now.utc)
    }

    /// `from..=to` of at most `max` days.
    fn range(&self, a: &Value, max: i32) -> Result<(Day, Day)> {
        let r: RangeArg = args(a)?;
        let (from, to) = (day_arg("from", &r.from)?, day_arg("to", &r.to)?);
        if to < from {
            return Err(Error::field("to", FieldCode::Invalid));
        }
        if to - from >= max {
            return Err(Error::field("to", FieldCode::OutOfRange));
        }
        Ok((from, to))
    }

    fn need_consent(&self) -> Result<()> {
        if self.set.consent_at.is_some() {
            return Ok(());
        }
        Err(Error::new(
            crate::ErrorCode::ConsentRequired,
            "Health data can't be saved before you agree to it",
        ))
    }

    // ---- app and settings ----

    fn info(&self) -> Result<Value> {
        let mut has_data = false;
        for t in Table::ALL {
            if !matches!(t, Table::MealSlot | Table::OffCache) {
                has_data |= self.s.next_id(*t)? > 1;
            }
        }
        let asked = self.set.consent_at.is_none();
        Ok(json!({
            "app_name": APP_NAME,
            "version": VERSION,
            "schema_version": SCHEMA_VERSION,
            "storage": self.h.storage(),
            "db_path": self.h.db_path(),
            "needs_onboarding": asked && !has_data,
            "needs_consent": asked && has_data,
            "backups": self.h.backups(),
        }))
    }

    fn set_settings(&mut self, a: &Value) -> Result<Value> {
        let changes = a["changes"]
            .as_object()
            .ok_or_else(|| Error::bad_request("set_settings needs changes"))?;
        let mut c = Checks::default();
        let mut new = serde_json::to_value(&self.set).unwrap_or_default();
        for (k, v) in changes {
            let field = format!("changes.{k}");
            if k == "consent_at" || new.get(k).is_none() {
                c.fail(field, FieldCode::Invalid);
                continue;
            }
            let old = std::mem::replace(&mut new[k], v.clone());
            if from_value::<Settings>(&new).is_err() {
                c.fail(field, FieldCode::Invalid);
                new[k] = old;
            }
        }
        let new: Settings = args(&new)?;
        c.0.extend(check_settings(&new).0);
        c.done()?;
        self.set = new;
        self.put_setting("settings", &self.set.clone())?;
        Ok(json!(self.set))
    }

    fn give_consent(&mut self) -> Result<Value> {
        if self.set.consent_at.is_none() {
            self.set.consent_at = Some(self.now.utc.clone());
            self.put_setting("settings", &self.set.clone())?;
        }
        Ok(json!(self.set))
    }
}

fn check_settings(s: &Settings) -> Checks {
    let mut c = Checks::default();
    c.range("changes.day_start_min", f64::from(s.day_start_min), 0.0, 360.0);
    c.range("changes.exercise_share_pct", s.exercise_share_pct, 0.0, 100.0);
    c.range("changes.water_goal_ml", s.water_goal_ml.unwrap_or(1.0), 1.0, 20_000.0);
    c
}

/// A sum that is 0, not -0, when there is nothing to add.
fn sum(v: impl IntoIterator<Item = f64>) -> f64 {
    v.into_iter().fold(0.0, |a, b| a + b)
}
