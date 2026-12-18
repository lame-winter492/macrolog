//! The engine for the browser build. `ui/src/local.ts` keeps the records in IndexedDB and
//! fetches pages; everything else happens here, in memory.
//!
//! Messages are JSON with one field:
//! - `open: {rows, settings, utc}` starts with the records the browser has
//! - `upgrade: {state, utc}` starts with the state of the first browser version
//! - `rpc: {op, args, ctx}`, a call of ui/src/api.ts
//! - `resume: {token, reply}`, when a call asked for a page
//!
//! Answers are `{ok}`, `{error}` or `{fetch: {url, resume}}`, with `changes` when records have
//! to be written. `exports` has the few functions a page calls.

use macrolog_domain::migrate::{import_v2, V2, V2_DEFAULT_GOALS};
use macrolog_domain::service::{self, Backup, Host, Reply, Step};
use macrolog_domain::store::{MemStore, Row, Store, Table};
use macrolog_domain::table::FoodTable;
use macrolog_domain::{Error, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;

#[cfg(target_arch = "wasm32")]
mod exports;

/// A record as IndexedDB keeps it.
#[derive(Serialize, Deserialize)]
struct Stored {
    id: i64,
    uid: String,
    updated_at: String,
    deleted_at: Option<String>,
    data: String,
}

#[derive(Serialize, Deserialize)]
struct StoredSetting {
    key: String,
    data: String,
    updated_at: String,
}

/// One of them. Exactly one field is set.
#[derive(Deserialize)]
struct Message {
    open: Option<Open>,
    upgrade: Option<Upgrade>,
    rpc: Option<Value>,
    resume: Option<Resume>,
}
#[derive(Deserialize)]
struct Open {
    rows: BTreeMap<String, Vec<Stored>>,
    settings: Vec<StoredSetting>,
    utc: String,
}
#[derive(Deserialize)]
struct Upgrade {
    state: V2,
    utc: String,
}
#[derive(Deserialize)]
struct Resume {
    token: Value,
    reply: Reply,
}

struct Page {
    random: fn(&mut [u8]),
    table: Option<FoodTable>,
}

impl Host for Page {
    fn random(&self, buf: &mut [u8]) {
        (self.random)(buf);
    }
    fn storage(&self) -> &'static str {
        "browser"
    }
    fn db_path(&self) -> Option<String> {
        None
    }
    fn backups(&self) -> Vec<Backup> {
        vec![]
    }
    fn table(&self) -> Option<&FoodTable> {
        self.table.as_ref()
    }
}

pub struct Engine {
    store: MemStore,
    host: Page,
}

impl Engine {
    pub fn new(random: fn(&mut [u8])) -> Engine {
        Engine {
            store: MemStore::new(),
            host: Page { random, table: None },
        }
    }

    /// The unpacked text of data/foods.bin.
    pub fn load_foods(&mut self, text: Vec<u8>) -> Value {
        let table = String::from_utf8(text)
            .map_err(|_| Error::storage("The food table isn't text"))
            .and_then(FoodTable::load);
        match table {
            Ok(t) => {
                self.host.table = Some(t);
                json!({ "ok": null })
            }
            Err(e) => json!({ "error": e }),
        }
    }

    pub fn call(&mut self, message: &[u8]) -> Value {
        let step = std::str::from_utf8(message)
            .map_err(|e| e.to_string())
            .and_then(|m| serde_json::from_str(m).map_err(|e| e.to_string()))
            .map_err(|e| Error::storage(format!("Unreadable data: {e}")))
            .and_then(|m| self.run(m));
        let mut out = match step {
            Ok(Step::Done(v)) => json!({ "ok": v }),
            Ok(Step::Fetch { url, resume }) => json!({ "fetch": { "url": url, "resume": resume } }),
            Err(e) => json!({ "error": e }),
        };
        if let Some(c) = self.changes() {
            out["changes"] = c;
        }
        out
    }

    fn run(&mut self, m: Message) -> Result<Step> {
        let nothing = Step::Done(Value::Null);
        if let Some(req) = m.rpc {
            service::handle(&mut self.store, &self.host, &req)
        } else if let Some(r) = m.resume {
            service::resume(&mut self.store, &self.host, &r.token, &r.reply).map(Step::Done)
        } else if let Some(o) = m.open {
            self.open(o).map(|()| nothing)
        } else if let Some(u) = m.upgrade {
            self.upgrade(u).map(|()| nothing)
        } else {
            Err(Error::bad_request("Unknown message"))
        }
    }

    fn open(&mut self, o: Open) -> Result<()> {
        self.store = MemStore::new();
        for (name, rows) in o.rows {
            let t = Table::parse(&name)
                .ok_or_else(|| Error::storage(format!("Unknown table {name}")))?;
            for r in rows {
                let row = Row {
                    id: r.id,
                    uid: r.uid,
                    updated_at: r.updated_at,
                    deleted_at: r.deleted_at,
                    data: r.data,
                    keys: vec![],
                };
                self.store.load(t, row)?;
            }
        }
        for s in o.settings {
            self.store.load_setting(s.key, s.data, s.updated_at);
        }
        service::init(&mut self.store, &self.host, &o.utc)
    }

    fn upgrade(&mut self, mut u: Upgrade) -> Result<()> {
        // It always had goals; only other ones than these were the user's.
        u.state.goals = u.state.goals.filter(|g| *g != V2_DEFAULT_GOALS);
        self.store = MemStore::new();
        self.store.begin(true)?;
        let host = &self.host;
        import_v2(&mut self.store, &u.state, &mut || service::uid(host), &u.utc)?;
        self.store.commit()
    }

    fn changes(&mut self) -> Option<Value> {
        let c = self.store.take_changes();
        if !c.cleared && c.rows.is_empty() && c.settings.is_empty() {
            return None;
        }
        let mut rows: BTreeMap<&str, Vec<Stored>> = BTreeMap::new();
        for (t, id) in c.rows {
            if let Some(r) = self.store.row(t, id).cloned() {
                rows.entry(t.name()).or_default().push(Stored {
                    id: r.id,
                    uid: r.uid,
                    updated_at: r.updated_at,
                    deleted_at: r.deleted_at,
                    data: r.data,
                });
            }
        }
        let settings: Vec<_> = c
            .settings
            .into_iter()
            .filter_map(|key| {
                let (data, updated_at) = self.store.setting_row(&key)?.clone();
                Some(StoredSetting { key, data, updated_at })
            })
            .collect();
        Some(json!({ "cleared": c.cleared, "rows": rows, "settings": settings }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn random(b: &mut [u8]) {
        getrandom::fill(b).unwrap();
    }

    fn send(e: &mut Engine, m: Value) -> Value {
        e.call(m.to_string().as_bytes())
    }

    fn rpc(e: &mut Engine, op: &str, args: Value) -> Value {
        let ctx = json!({ "utc": "2026-12-18T11:00:00Z", "local": "2026-12-18T12:00" });
        send(e, json!({ "rpc": { "op": op, "args": args, "ctx": ctx } }))
    }

    const UTC: &str = "2026-12-18T11:00:00Z";

    fn old_state() -> Value {
        json!({
            "foods": [{
                "id": 3, "name": "Skyr", "brand": null, "barcode": "4006381333931", "basis": "per100g",
                "serving_g": 150, "serving_label": "Becher", "kcal": 62, "protein": 11, "carbs": 4,
                "fat": 0.2, "source": "manual", "archived": false,
            }],
            "entries": [{
                "id": 8, "date": "2026-12-01", "meal": "lunch", "food_id": 3, "food_name": "Skyr",
                "quantity": 2, "unit": "serving", "kcal": 186, "protein": 33, "carbs": 12, "fat": 0.6,
                "uid": "abc", "updated_at": "2026-12-01 11:30:00",
            }],
            "goals": { "kcal": 2000, "protein": 120, "carbs": 220, "fat": 70 },
            "nextFood": 4, "nextEntry": 9,
        })
    }

    #[test]
    fn upgrades_the_first_browser_version() {
        let mut e = Engine::new(random);
        let out = send(&mut e, json!({ "upgrade": { "state": old_state(), "utc": UTC } }));
        assert_eq!(out["ok"], Value::Null, "{out}");
        assert_eq!(out["changes"]["rows"]["food"][0]["id"], 3);
        assert_eq!(out["changes"]["rows"]["meal_slot"].as_array().unwrap().len(), 4);
        let day = rpc(&mut e, "day", json!({ "date": "2026-12-01" }));
        assert_eq!(day["ok"]["totals"]["kcal"]["value"], 186.0);
        assert_eq!(day["ok"]["meals"][1]["entries"][0]["uid"], "abc");
        // Nobody set the goals it came with.
        assert_eq!(day["ok"]["target"], Value::Null);

        let mut own = old_state();
        own["goals"]["kcal"] = json!(1900);
        send(&mut e, json!({ "upgrade": { "state": own, "utc": UTC } }));
        let day = rpc(&mut e, "day", json!({ "date": "2026-12-01" }));
        assert_eq!(day["ok"]["target"]["kcal"], 1900.0);
    }

    /// ui/src/local.ts makes an object store for each table, by name.
    #[test]
    fn the_page_knows_every_table() {
        let page = include_str!("../../../ui/src/local.ts");
        let list = page.split("const TABLES = [").nth(1).unwrap().split(']').next().unwrap();
        let theirs: Vec<_> = list.split('\'').skip(1).step_by(2).collect();
        let ours: Vec<_> = Table::ALL.iter().map(|t| t.name()).collect();
        assert_eq!(theirs, ours);
        assert!(page.contains(&format!("const SCHEMA = {};", macrolog_domain::SCHEMA_VERSION)));
    }

    /// What was written out and read in again is the same diary.
    #[test]
    fn changes_rebuild_the_store() {
        let mut e = Engine::new(random);
        let mut rows: BTreeMap<String, BTreeMap<i64, Value>> = BTreeMap::new();
        let mut settings: BTreeMap<String, Value> = BTreeMap::new();
        let mut keep = |out: &Value| {
            let Some(c) = out.get("changes") else { return };
            if c["cleared"] == true {
                rows.clear();
                settings.clear();
            }
            for (t, list) in c["rows"].as_object().unwrap() {
                for r in list.as_array().unwrap() {
                    rows.entry(t.clone()).or_default().insert(r["id"].as_i64().unwrap(), r.clone());
                }
            }
            for s in c["settings"].as_array().unwrap() {
                settings.insert(s["key"].as_str().unwrap().into(), s.clone());
            }
        };
        keep(&send(&mut e, json!({ "upgrade": { "state": old_state(), "utc": UTC } })));
        keep(&rpc(&mut e, "delete_all_data", json!({ "confirm": "delete all my data" })));
        keep(&rpc(&mut e, "give_consent", json!({})));
        keep(&rpc(&mut e, "save_weight", json!({ "date": "2026-12-18", "kg": 70 })));
        let quick = json!([{ "quick": { "kcal": 300 } }, { "quick": { "kcal": 200 } }]);
        let items = json!({ "date": "2026-12-18", "meal_id": 1, "items": quick });
        let logged = rpc(&mut e, "log_entries", items);
        keep(&logged);
        keep(&rpc(&mut e, "delete_entries", json!({ "ids": [logged["ok"][0]["id"]] })));
        // A refused call leaves nothing to write.
        let refused = rpc(&mut e, "save_weight", json!({ "date": "2026-12-18", "kg": 20 }));
        assert!(refused.get("error").is_some() && refused.get("changes").is_none());
        assert!(rpc(&mut e, "day", json!({ "date": "2026-12-18" })).get("changes").is_none());

        let before = rpc(&mut e, "export_data", json!({ "format": "json" }));
        let rows: BTreeMap<_, Vec<_>> =
            rows.into_iter().map(|(t, r)| (t, r.into_values().collect())).collect();
        let settings: Vec<_> = settings.into_values().collect();
        let mut again = Engine::new(random);
        let out = send(
            &mut again,
            json!({ "open": { "rows": rows, "settings": settings, "utc": UTC } }),
        );
        assert!(out.get("changes").is_none(), "{out}");
        assert_eq!(rpc(&mut again, "export_data", json!({ "format": "json" })), before);
        // Ids of deleted entries aren't used again.
        let quick = json!([{ "quick": { "kcal": 1 } }]);
        let next = json!({ "date": "2026-12-18", "meal_id": 1, "items": quick });
        assert_eq!(rpc(&mut again, "log_entries", next)["ok"][0]["id"], 3);
    }
}
