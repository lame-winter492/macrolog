//! A whole app in memory for tests. crates/core runs the same test files on SQLite: each test
//! binary says which store it uses with `crate::Db` and `crate::new_store`.
#![allow(dead_code)]

use macrolog_domain::service::{self, Backup, Host, Reply, Step};
use macrolog_domain::table::FoodTable;
use macrolog_domain::{Error, ErrorCode};
pub use serde_json::{json, Value};
use std::cell::Cell;

pub struct TestHost {
    seed: Cell<u64>,
    pub table: Option<&'static FoodTable>,
}

impl Host for TestHost {
    fn random(&self, buf: &mut [u8]) {
        for b in buf {
            let x = self.seed.get().wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            self.seed.set(x);
            *b = (x >> 56) as u8;
        }
    }
    fn storage(&self) -> &'static str {
        "file"
    }
    fn db_path(&self) -> Option<String> {
        None
    }
    fn backups(&self) -> Vec<Backup> {
        vec![]
    }
    fn table(&self) -> Option<&FoodTable> {
        self.table
    }
}

pub struct App {
    pub s: crate::Db,
    pub h: TestHost,
    pub utc: String,
    pub local: String,
    pub lang: &'static str,
}

/// An empty diary on Friday, 18 December 2026, noon.
pub fn app() -> App {
    let h = TestHost {
        seed: Cell::new(7),
        table: None,
    };
    let mut s = crate::new_store();
    service::init(&mut s, &h, "2026-12-18T11:00:00Z").unwrap();
    App {
        s,
        h,
        utc: "2026-12-18T11:00:00Z".into(),
        local: "2026-12-18T12:00".into(),
        lang: "en",
    }
}

/// "Today" as a diary day, and days around it.
pub const TODAY: &str = "2026-12-18";
pub fn day(offset: i32) -> String {
    use macrolog_domain::date;
    date::text(date::parse(TODAY).unwrap() + offset)
}

impl App {
    /// Moves the clock to noon of a day, so many days from `TODAY`.
    pub fn go(&mut self, offset: i32) -> &mut App {
        self.utc = format!("{}T11:00:00Z", day(offset));
        self.local = format!("{}T12:00", day(offset));
        self
    }

    fn request(&self, op: &str, args: Value) -> Value {
        json!({ "op": op, "args": args, "ctx": { "utc": self.utc, "local": self.local, "lang": self.lang } })
    }

    pub fn step(&mut self, op: &str, args: Value) -> Result<Step, Error> {
        let req = self.request(op, args);
        service::handle(&mut self.s, &self.h, &req)
    }

    pub fn try_call(&mut self, op: &str, args: Value) -> Result<Value, Error> {
        match self.step(op, args)? {
            Step::Done(v) => Ok(v),
            Step::Fetch { url, .. } => panic!("{op} wants to fetch {url}"),
        }
    }

    pub fn call(&mut self, op: &str, args: Value) -> Value {
        self.try_call(op, args.clone())
            .unwrap_or_else(|e| panic!("{op} {args}: {e} {}", json!(e.details)))
    }

    pub fn fails(&mut self, op: &str, args: Value) -> Error {
        match self.try_call(op, args.clone()) {
            Err(e) => e,
            Ok(v) => panic!("{op} {args} should fail, but gave {v}"),
        }
    }

    /// The code of a failure and the codes of its warnings or the names of its fields.
    pub fn refusal(&mut self, op: &str, args: Value) -> (ErrorCode, Vec<String>) {
        let e = self.fails(op, args);
        let list = match (&e.details.fields, &e.details.warnings) {
            (Some(f), _) => f.iter().map(|f| f.field.clone()).collect(),
            (_, Some(w)) => w.iter().map(|w| text(&json!(w.code))).collect(),
            _ => vec![],
        };
        (e.code, list)
    }

    /// Runs an online operation against a given reply. Also gives the address.
    pub fn online(&mut self, op: &str, args: Value, status: u16, body: &str) -> (String, Value) {
        let Step::Fetch { url, resume } = self.step(op, args).unwrap() else {
            panic!("{op} didn't fetch");
        };
        let reply = Reply {
            status,
            body: body.into(),
            retry_after_s: None,
        };
        let v = service::resume(&mut self.s, &self.h, &resume, &reply).unwrap();
        (url, v)
    }

    // ---- shortcuts ----

    pub fn consent(&mut self) -> &mut App {
        self.call("give_consent", json!({}));
        self
    }

    /// A food per 100 g. Gives its id.
    pub fn food(&mut self, name: &str, n: Value) -> i64 {
        let v = self.call("save_food", json!({ "food": draft(name, n), "confirm": ALL_FOOD }));
        id(&v)
    }

    /// Logs grams of a food for breakfast. Gives the entry.
    pub fn log(&mut self, date: &str, food: i64, g: f64) -> Value {
        let items = json!([{ "food_id": food, "amount": grams(g) }]);
        self.call("log_entries", json!({ "date": date, "meal_id": 1, "items": items }))[0].clone()
    }

    /// Logs energy alone.
    pub fn quick(&mut self, date: &str, kcal: f64) -> Value {
        let items = json!([{ "quick": { "kcal": kcal } }]);
        self.call("log_entries", json!({ "date": date, "meal_id": 4, "items": items }))[0].clone()
    }

    pub fn weigh(&mut self, date: &str, kg: f64) {
        self.call("save_weight", json!({ "date": date, "kg": kg, "confirm": ["unusual_weight"] }));
    }

    pub fn day(&mut self, date: &str) -> Value {
        self.call("day", json!({ "date": date }))
    }
}

pub const ALL_FOOD: [&str; 5] = [
    "energy_mismatch",
    "energy_too_high",
    "sum_slightly_over_100",
    "zero_kcal_label",
    "possible_duplicate",
];

pub fn draft(name: &str, nutrients: Value) -> Value {
    json!({
        "id": null, "name": name, "brand": null, "code": null, "source": "manual",
        "verified": false, "prep": null, "basis": "per100", "measure": "g",
        "serving_size": null, "serving_label": null, "density_g_per_ml": null, "portions": [],
        "carb_basis": "eu", "nutrients": nutrients,
    })
}

/// `v` with some fields replaced.
pub fn with(mut v: Value, changes: Value) -> Value {
    for (k, x) in changes.as_object().unwrap() {
        v[k] = x.clone();
    }
    v
}

pub fn grams(g: f64) -> Value {
    json!({ "quantity": g, "unit": "g", "portion_id": null })
}

/// The woman of the PDF: 165 cm, 35, PAL 1.5, half a kilo a week.
pub fn woman() -> Value {
    json!({
        "sex_for_calc": "female", "birth_year": 1991, "birth_month": 6, "height_cm": 165,
        "body_fat_pct": null, "job": "seated", "active_leisure": true, "sport_days": 0,
        "pregnancy": "none", "goal": "lose", "rate_kg_per_week": 0.5, "goal_weight_kg": null,
        "protein_g_per_kg": 1.6, "fat_pct": 30, "exercise_model": "static",
    })
}

pub fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or_else(|| panic!("{v} isn't a number"))
}
pub fn text(v: &Value) -> String {
    v.as_str().unwrap_or_else(|| panic!("{v} isn't text")).to_string()
}
pub fn id(v: &Value) -> i64 {
    v["id"].as_i64().unwrap_or_else(|| panic!("{v} has no id"))
}
pub fn codes(warnings: &Value) -> Vec<String> {
    warnings.as_array().unwrap().iter().map(|w| text(&w["code"])).collect()
}
/// The warning with this code.
pub fn warning<'a>(warnings: &'a Value, code: &str) -> &'a Value {
    let found = warnings.as_array().unwrap().iter().find(|w| w["code"] == code);
    found.unwrap_or_else(|| panic!("no {code} in {warnings}"))
}

#[track_caller]
pub fn near(a: impl Num, b: f64, within: f64) {
    let a = a.num();
    assert!((a - b).abs() <= within, "{a} isn't {b} ± {within}");
}
#[track_caller]
pub fn same(a: impl Num, b: f64) {
    near(a, b, 1e-9 * b.abs().max(1.0));
}

pub trait Num {
    fn num(&self) -> f64;
}
impl Num for f64 {
    fn num(&self) -> f64 {
        *self
    }
}
impl Num for &Value {
    fn num(&self) -> f64 {
        num(self)
    }
}

/// The real table, data/foods.bin.
pub fn food_table() -> &'static FoodTable {
    static TABLE: std::sync::LazyLock<FoodTable> = std::sync::LazyLock::new(|| {
        use std::io::Read;
        let packed: &[u8] = include_bytes!("../../../../data/foods.bin");
        let mut text = String::new();
        flate2::read::GzDecoder::new(packed).read_to_string(&mut text).unwrap();
        FoodTable::load(text).unwrap()
    });
    &TABLE
}
