use crate::model::*;
use anyhow::{anyhow, bail, Context as _, Result};
use rusqlite::{params, Connection, OptionalExtension, Row};
use std::path::Path;
use std::sync::Mutex;

pub struct Db {
    conn: Mutex<Connection>,
}

const SCHEMA_V1: &str = "
CREATE TABLE foods (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    brand TEXT,
    barcode TEXT,
    basis TEXT NOT NULL,
    serving_g REAL,
    serving_label TEXT,
    kcal REAL NOT NULL,
    protein REAL NOT NULL,
    carbs REAL NOT NULL,
    fat REAL NOT NULL,
    source TEXT NOT NULL DEFAULT 'manual',
    archived INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX foods_barcode ON foods(barcode) WHERE barcode IS NOT NULL AND archived = 0;
CREATE TABLE entries (
    id INTEGER PRIMARY KEY,
    date TEXT NOT NULL,
    meal TEXT NOT NULL,
    food_id INTEGER REFERENCES foods(id) ON DELETE SET NULL,
    food_name TEXT NOT NULL,
    quantity REAL NOT NULL,
    unit TEXT NOT NULL,
    kcal REAL NOT NULL,
    protein REAL NOT NULL,
    carbs REAL NOT NULL,
    fat REAL NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX entries_date ON entries(date);
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
";

/// v2: every entry gets a stable id and a last-changed time, so a future sync (Apple Health,
/// another device) can match entries up instead of duplicating them.
const SCHEMA_V2: &str = "
ALTER TABLE entries ADD COLUMN uid TEXT;
ALTER TABLE entries ADD COLUMN updated_at TEXT;
UPDATE entries SET uid = lower(hex(randomblob(16))), updated_at = created_at;
CREATE UNIQUE INDEX entries_uid ON entries(uid);
";

const FOOD_COLS: &str =
    "id, name, brand, barcode, basis, serving_g, serving_label, kcal, protein, carbs, fat, source";
const ENTRY_COLS: &str =
    "id, date, meal, food_id, food_name, quantity, unit, kcal, protein, carbs, fat, uid, updated_at";

fn food_row(r: &Row) -> rusqlite::Result<Food> {
    Ok(Food {
        id: Some(r.get(0)?),
        name: r.get(1)?,
        brand: r.get(2)?,
        barcode: r.get(3)?,
        basis: Basis::parse(&r.get::<_, String>(4)?),
        serving_g: r.get(5)?,
        serving_label: r.get(6)?,
        macros: Macros {
            kcal: r.get(7)?,
            protein: r.get(8)?,
            carbs: r.get(9)?,
            fat: r.get(10)?,
        },
        source: r.get(11)?,
    })
}

fn entry_row(r: &Row) -> rusqlite::Result<Entry> {
    Ok(Entry {
        id: r.get(0)?,
        date: r.get(1)?,
        meal: Meal::parse(&r.get::<_, String>(2)?),
        food_id: r.get(3)?,
        food_name: r.get(4)?,
        quantity: r.get(5)?,
        unit: Unit::parse(&r.get::<_, String>(6)?),
        macros: Macros {
            kcal: r.get(7)?,
            protein: r.get(8)?,
            carbs: r.get(9)?,
            fat: r.get(10)?,
        },
        uid: r.get(11)?,
        updated_at: r.get(12)?,
    })
}

fn map_unique(e: rusqlite::Error, barcode: &Option<String>) -> anyhow::Error {
    if let rusqlite::Error::SqliteFailure(f, _) = &e {
        if f.extended_code == rusqlite::ffi::SQLITE_CONSTRAINT_UNIQUE {
            return anyhow!(
                "Another food already uses the code {}",
                barcode.as_deref().unwrap_or("")
            );
        }
    }
    e.into()
}

impl Db {
    pub fn open(path: &Path) -> Result<Db> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir)
                .with_context(|| format!("creating {}", dir.display()))?;
        }
        let conn = Connection::open(path).with_context(|| format!("opening {}", path.display()))?;
        Self::init(conn)
    }

    pub fn open_in_memory() -> Result<Db> {
        Self::init(Connection::open_in_memory()?)
    }

    fn init(conn: Connection) -> Result<Db> {
        conn.busy_timeout(std::time::Duration::from_secs(5))?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "foreign_keys", "ON")?;
        let version: i64 = conn.pragma_query_value(None, "user_version", |r| r.get(0))?;
        if version < 1 {
            conn.execute_batch(&format!(
                "BEGIN; {SCHEMA_V1} PRAGMA user_version = 1; COMMIT;"
            ))?;
        }
        if version < 2 {
            conn.execute_batch(&format!(
                "BEGIN; {SCHEMA_V2} PRAGMA user_version = 2; COMMIT;"
            ))?;
        }
        Ok(Db {
            conn: Mutex::new(conn),
        })
    }

    fn conn(&self) -> std::sync::MutexGuard<'_, Connection> {
        self.conn.lock().unwrap_or_else(|p| p.into_inner())
    }

    // ---- foods ----

    /// Active foods, most recently logged first, then by name.
    pub fn list_foods(&self, query: Option<&str>) -> Result<Vec<Food>> {
        let c = self.conn();
        let pattern = format!("%{}%", query.unwrap_or("").trim());
        let mut stmt = c.prepare(&format!(
            "SELECT {FOOD_COLS} FROM foods f
             WHERE archived = 0 AND (name LIKE ?1 OR IFNULL(brand,'') LIKE ?1 OR IFNULL(barcode,'') = ?2)
             ORDER BY (SELECT MAX(e.id) FROM entries e WHERE e.food_id = f.id) DESC NULLS LAST,
                      name COLLATE NOCASE"
        ))?;
        let rows = stmt
            .query_map(params![pattern, query.unwrap_or("").trim()], food_row)?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    /// Any food by id, including deleted ones (entries may still refer to them).
    pub fn get_food(&self, id: i64) -> Result<Food> {
        self.conn()
            .query_row(
                &format!("SELECT {FOOD_COLS} FROM foods WHERE id = ?1"),
                [id],
                food_row,
            )
            .optional()?
            .ok_or_else(|| anyhow!("Food {id} not found"))
    }

    pub fn food_by_barcode(&self, code: &str) -> Result<Option<Food>> {
        Ok(self
            .conn()
            .query_row(
                &format!("SELECT {FOOD_COLS} FROM foods WHERE barcode = ?1 AND archived = 0"),
                [code.trim()],
                food_row,
            )
            .optional()?)
    }

    pub fn save_food(&self, mut food: Food) -> Result<Food> {
        food.normalize()?;
        let id = {
            let c = self.conn();
            let m = food.macros;
            let p = params![
                food.name,
                food.brand,
                food.barcode,
                food.basis.as_str(),
                food.serving_g,
                food.serving_label,
                m.kcal,
                m.protein,
                m.carbs,
                m.fat,
                food.source,
            ];
            match food.id {
                Some(id) => {
                    let n = c
                        .execute(
                            "UPDATE foods SET name=?1, brand=?2, barcode=?3, basis=?4, serving_g=?5,
                             serving_label=?6, kcal=?7, protein=?8, carbs=?9, fat=?10, source=?11,
                             updated_at=datetime('now') WHERE id=?12 AND archived = 0",
                            rusqlite::params_from_iter(p.iter().copied().chain([&id as _])),
                        )
                        .map_err(|e| map_unique(e, &food.barcode))?;
                    if n == 0 {
                        bail!("Food {id} not found");
                    }
                    id
                }
                None => {
                    c.execute(
                        "INSERT INTO foods (name, brand, barcode, basis, serving_g, serving_label,
                         kcal, protein, carbs, fat, source) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)",
                        p,
                    )
                    .map_err(|e| map_unique(e, &food.barcode))?;
                    c.last_insert_rowid()
                }
            }
        };
        self.get_food(id)
    }

    /// Hides a food from the list. Past log entries keep their values.
    pub fn delete_food(&self, id: i64) -> Result<()> {
        self.conn().execute(
            "UPDATE foods SET archived = 1, updated_at = datetime('now') WHERE id = ?1",
            [id],
        )?;
        Ok(())
    }

    // ---- entries ----

    pub fn log_entry(
        &self,
        date: &str,
        meal: Meal,
        food_id: i64,
        quantity: f64,
        unit: Unit,
    ) -> Result<Entry> {
        check_date(date)?;
        let food = self.get_food(food_id)?;
        let m = food.macros_for(quantity, unit)?;
        let id = {
            let c = self.conn();
            c.execute(
                "INSERT INTO entries (date, meal, food_id, food_name, quantity, unit, kcal, protein, carbs, fat,
                 uid, updated_at)
                 VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10, lower(hex(randomblob(16))), datetime('now'))",
                params![
                    date,
                    meal.as_str(),
                    food_id,
                    food.name,
                    quantity,
                    unit.as_str(),
                    m.kcal,
                    m.protein,
                    m.carbs,
                    m.fat
                ],
            )?;
            c.last_insert_rowid()
        };
        self.get_entry(id)
    }

    pub fn get_entry(&self, id: i64) -> Result<Entry> {
        self.conn()
            .query_row(
                &format!("SELECT {ENTRY_COLS} FROM entries WHERE id = ?1"),
                [id],
                entry_row,
            )
            .optional()?
            .ok_or_else(|| anyhow!("Entry {id} not found"))
    }

    /// Changes meal, amount or unit; calories and macros are recalculated from the food.
    pub fn update_entry(&self, id: i64, meal: Meal, quantity: f64, unit: Unit) -> Result<Entry> {
        let old = self.get_entry(id)?;
        let m = match old.food_id {
            Some(fid) => self.get_food(fid)?.macros_for(quantity, unit)?,
            None if unit == old.unit && old.quantity > 0.0 => {
                old.macros.scale(quantity / old.quantity)
            }
            None => bail!("The food for this entry no longer exists, so its unit can't change"),
        };
        self.conn().execute(
            "UPDATE entries SET meal=?1, quantity=?2, unit=?3, kcal=?4, protein=?5, carbs=?6, fat=?7,
             updated_at=datetime('now') WHERE id=?8",
            params![meal.as_str(), quantity, unit.as_str(), m.kcal, m.protein, m.carbs, m.fat, id],
        )?;
        self.get_entry(id)
    }

    pub fn delete_entry(&self, id: i64) -> Result<()> {
        self.conn().execute("DELETE FROM entries WHERE id = ?1", [id])?;
        Ok(())
    }

    pub fn day(&self, date: &str) -> Result<DaySummary> {
        check_date(date)?;
        let entries = {
            let c = self.conn();
            let mut stmt = c.prepare(&format!(
                "SELECT {ENTRY_COLS} FROM entries WHERE date = ?1 ORDER BY id"
            ))?;
            let rows = stmt
                .query_map([date], entry_row)?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            rows
        };
        let totals = entries
            .iter()
            .fold(Macros::default(), |a, e| a.add(e.macros));
        Ok(DaySummary {
            date: date.to_string(),
            entries,
            totals,
            goals: self.goals()?,
        })
    }

    /// Daily totals for days in `from..=to` that have entries.
    pub fn history(&self, from: &str, to: &str) -> Result<Vec<DayTotal>> {
        check_date(from)?;
        check_date(to)?;
        let c = self.conn();
        let mut stmt = c.prepare(
            "SELECT date, COUNT(*), SUM(kcal), SUM(protein), SUM(carbs), SUM(fat)
             FROM entries WHERE date BETWEEN ?1 AND ?2 GROUP BY date ORDER BY date",
        )?;
        let rows = stmt
            .query_map([from, to], |r| {
                Ok(DayTotal {
                    date: r.get(0)?,
                    entries: r.get(1)?,
                    totals: Macros {
                        kcal: r.get(2)?,
                        protein: r.get(3)?,
                        carbs: r.get(4)?,
                        fat: r.get(5)?,
                    },
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    // ---- goals ----

    pub fn goals(&self) -> Result<Macros> {
        let v: Option<String> = self
            .conn()
            .query_row("SELECT value FROM settings WHERE key = 'goals'", [], |r| {
                r.get(0)
            })
            .optional()?;
        Ok(v.and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_else(default_goals))
    }

    pub fn set_goals(&self, goals: Macros) -> Result<Macros> {
        for v in [goals.kcal, goals.protein, goals.carbs, goals.fat] {
            if !v.is_finite() || v < 0.0 {
                bail!("Goals must be numbers of 0 or more");
            }
        }
        self.conn().execute(
            "INSERT INTO settings (key, value) VALUES ('goals', ?1)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            [serde_json::to_string(&goals)?],
        )?;
        Ok(goals)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn oats() -> Food {
        Food {
            id: None,
            name: "Oats".into(),
            brand: None,
            barcode: Some("123".into()),
            basis: Basis::Per100g,
            serving_g: Some(40.0),
            serving_label: Some("1 bowl".into()),
            macros: Macros {
                kcal: 380.0,
                protein: 13.0,
                carbs: 60.0,
                fat: 7.0,
            },
            source: "manual".into(),
        }
    }

    #[test]
    fn log_and_total() {
        let db = Db::open_in_memory().unwrap();
        let f = db.save_food(oats()).unwrap();
        let id = f.id.unwrap();
        db.log_entry("2026-12-17", Meal::Breakfast, id, 50.0, Unit::G)
            .unwrap();
        db.log_entry("2026-12-17", Meal::Snacks, id, 1.0, Unit::Serving)
            .unwrap();
        let day = db.day("2026-12-17").unwrap();
        assert_eq!(day.entries.len(), 2);
        assert_eq!(day.entries[0].uid.len(), 32);
        assert_ne!(day.entries[0].uid, day.entries[1].uid);
        assert!((day.totals.kcal - 380.0 * 0.9).abs() < 1e-9);
        let h = db.history("2026-12-01", "2026-12-31").unwrap();
        assert_eq!(h.len(), 1);
        assert_eq!(h[0].entries, 2);
        assert_eq!(db.list_foods(None).unwrap().len(), 1);
        assert!(db.food_by_barcode("123").unwrap().is_some());
    }

    #[test]
    fn duplicate_barcode_is_rejected() {
        let db = Db::open_in_memory().unwrap();
        db.save_food(oats()).unwrap();
        let err = db.save_food(oats()).unwrap_err().to_string();
        assert!(err.contains("already uses"), "{err}");
    }

    #[test]
    fn serving_food_needs_size_for_grams() {
        let mut f = oats();
        f.basis = Basis::Serving;
        f.serving_g = None;
        assert!(f.macros_for(10.0, Unit::G).is_err());
        assert_eq!(f.macros_for(2.0, Unit::Serving).unwrap().kcal, 760.0);
    }

    #[test]
    fn goals_round_trip() {
        let db = Db::open_in_memory().unwrap();
        assert_eq!(db.goals().unwrap(), default_goals());
        let g = Macros {
            kcal: 1800.0,
            protein: 150.0,
            carbs: 150.0,
            fat: 60.0,
        };
        db.set_goals(g).unwrap();
        assert_eq!(db.goals().unwrap(), g);
    }
}
