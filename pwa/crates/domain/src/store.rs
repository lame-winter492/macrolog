//! Where records live. `MemStore` is the browser's engine (IndexedDB keeps its rows) and the
//! one used in tests; crates/core has the SQLite one. Both hold the same rows.

use crate::error::{Error, Result};
use crate::model::*;
use serde::de::DeserializeOwned;
use serde::Serialize;
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

macro_rules! tables {
    ($($name:ident = $text:literal [$($col:literal),*]),* $(,)?) => {
        #[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug, Hash)]
        pub enum Table { $($name),* }
        impl Table {
            pub const ALL: &'static [Table] = &[$(Table::$name),*];
            pub fn name(self) -> &'static str { match self { $(Table::$name => $text),* } }
            /// Columns kept next to the record, for finding it.
            pub fn columns(self) -> &'static [&'static str] {
                match self { $(Table::$name => &[$($col),*]),* }
            }
            pub fn parse(s: &str) -> Option<Table> {
                match s { $($text => Some(Table::$name),)* _ => None }
            }
        }
    };
}

tables! {
    Food = "food" ["code", "archived", "ref"],
    Recipe = "recipe" ["food_id"],
    Entry = "entry" ["date", "meal_id", "food_id"],
    MealSlot = "meal_slot" ["sort"],
    SavedMeal = "saved_meal" [],
    Target = "target" ["valid_from"],
    Checkin = "checkin" ["date"],
    Weight = "weight" ["date"],
    Measurement = "measurement" ["date", "kind"],
    Exercise = "exercise" ["date"],
    Water = "water" ["date"],
    DayMark = "day_mark" ["date"],
    OffCache = "off_cache" ["code", "fetched_at"],
}

#[derive(Clone, Debug, PartialEq, PartialOrd)]
pub enum Key {
    Null,
    Int(i64),
    Text(String),
}

impl Key {
    pub fn int(&self) -> Option<i64> {
        match self {
            Key::Int(i) => Some(*i),
            _ => None,
        }
    }
    pub fn text(&self) -> &str {
        match self {
            Key::Text(s) => s,
            _ => "",
        }
    }
}
impl From<i64> for Key {
    fn from(v: i64) -> Key {
        Key::Int(v)
    }
}
impl From<&str> for Key {
    fn from(v: &str) -> Key {
        Key::Text(v.to_string())
    }
}
impl From<&String> for Key {
    fn from(v: &String) -> Key {
        Key::Text(v.clone())
    }
}
impl<T: Into<Key>> From<Option<T>> for Key {
    fn from(v: Option<T>) -> Key {
        v.map_or(Key::Null, Into::into)
    }
}

/// One stored record: its JSON plus what finding and syncing need.
#[derive(Clone, Debug, PartialEq)]
pub struct Row {
    pub id: i64,
    pub uid: String,
    pub updated_at: String,
    pub deleted_at: Option<String>,
    pub data: String,
    /// In the order of `Table::columns`.
    pub keys: Vec<Key>,
}

#[derive(Clone, Debug)]
pub enum Filter {
    All,
    Is(&'static str, Key),
    /// Inclusive at both ends.
    Between(&'static str, Key, Key),
}

pub trait Store {
    /// Any row, also a deleted one.
    fn get(&self, t: Table, id: i64) -> Result<Option<Row>>;
    /// Rows that aren't deleted, by id.
    fn list(&self, t: Table, f: &Filter) -> Result<Vec<Row>>;
    /// Ids and keys of rows that aren't deleted, by id. Cheaper than `list`.
    fn keys(&self, t: Table) -> Result<Vec<(i64, Vec<Key>)>>;
    /// Adds the row or replaces the one with its id.
    fn put(&mut self, t: Table, row: Row) -> Result<()>;
    /// One more than any id ever used.
    fn next_id(&self, t: Table) -> Result<i64>;
    fn setting(&self, key: &str) -> Result<Option<String>>;
    fn put_setting(&mut self, key: &str, data: &str, updated_at: &str) -> Result<()>;
    /// Removes every row and setting for good.
    fn clear(&mut self) -> Result<()>;
    fn begin(&mut self, write: bool) -> Result<()>;
    fn commit(&mut self) -> Result<()>;
    fn rollback(&mut self);
}

/// A type of record and the table it belongs to.
pub trait Data: Serialize + DeserializeOwned + Clone {
    const TABLE: Table;
    fn keys(&self) -> Vec<Key>;
}

macro_rules! data {
    ($($t:ty => $table:ident |$v:ident| [$($k:expr),*];)*) => {
        $(impl Data for $t {
            const TABLE: Table = Table::$table;
            fn keys(&self) -> Vec<Key> { let $v = self; let _ = $v; vec![$($k.into()),*] }
        })*
        /// Reads a record of a table and gives its keys; fails when the JSON doesn't fit.
        pub fn keys_of(t: Table, data: &str) -> Result<Vec<Key>> {
            match t { $(Table::$table => Ok(decode::<$t>(data)?.keys())),* }
        }
    };
}

data! {
    Food => Food |v| [v.code.as_ref(), i64::from(v.archived), v.table_ref.as_ref()];
    RecipeRecord => Recipe |v| [v.food_id];
    Entry => Entry |v| [&v.date, v.meal_id, v.food_id];
    MealSlot => MealSlot |v| [v.sort];
    SavedMealRecord => SavedMeal |v| [];
    Target => Target |v| [&v.valid_from];
    Checkin => Checkin |v| [&v.date];
    Weight => Weight |v| [&v.date];
    MeasurementRecord => Measurement |v| [&v.date, kind_key(v.kind)];
    ExerciseRecord => Exercise |v| [&v.date];
    Water => Water |v| [&v.date];
    DayMarkRecord => DayMark |v| [&v.date];
    OffCache => OffCache |v| [&v.code, &v.fetched_at];
}

pub fn kind_key(k: MeasurementKind) -> &'static str {
    match k {
        MeasurementKind::Waist => "waist",
        MeasurementKind::Hips => "hips",
        MeasurementKind::Chest => "chest",
        MeasurementKind::Arm => "arm",
        MeasurementKind::Thigh => "thigh",
    }
}

pub fn decode<T: DeserializeOwned>(data: &str) -> Result<T> {
    serde_json::from_str(data).map_err(|e| Error::storage(format!("Unreadable record: {e}")))
}

/// Goes through text: one way of reading keeps the wasm small.
pub fn from_value<T: DeserializeOwned>(v: &Value) -> serde_json::Result<T> {
    serde_json::from_str(&v.to_string())
}

pub fn encode<T: Serialize>(v: &T) -> Result<String> {
    serde_json::to_string(v).map_err(|e| Error::storage(format!("Can't store this record: {e}")))
}

/// A record with the fields every table has.
#[derive(Clone, Debug)]
pub struct Rec<T> {
    pub id: i64,
    pub uid: String,
    pub updated_at: String,
    pub deleted_at: Option<String>,
    pub v: T,
}

impl<T: Data> Rec<T> {
    pub fn from_row(r: Row) -> Result<Rec<T>> {
        Ok(Rec {
            v: decode(&r.data)
                .map_err(|e| Error::storage(format!("{} {}: {e}", T::TABLE.name(), r.id)))?,
            id: r.id,
            uid: r.uid,
            updated_at: r.updated_at,
            deleted_at: r.deleted_at,
        })
    }
    pub fn to_row(&self) -> Result<Row> {
        Ok(Row {
            id: self.id,
            uid: self.uid.clone(),
            updated_at: self.updated_at.clone(),
            deleted_at: self.deleted_at.clone(),
            data: encode(&self.v)?,
            keys: self.v.keys(),
        })
    }
}

// ---- in memory ----

type Setting = (String, String);
type Tables = BTreeMap<Table, BTreeMap<i64, Row>>;

#[derive(Default)]
struct Undo {
    rows: Vec<(Table, i64, Option<Row>)>,
    settings: Vec<(String, Option<Setting>)>,
    cleared: Option<(Tables, BTreeMap<String, Setting>)>,
}

/// What changed since the last `take_changes`, for a host that keeps the rows elsewhere.
#[derive(Default, Debug)]
pub struct Changes {
    pub cleared: bool,
    pub rows: BTreeSet<(Table, i64)>,
    pub settings: BTreeSet<String>,
}

#[derive(Default)]
pub struct MemStore {
    tables: Tables,
    settings: BTreeMap<String, Setting>,
    undo: Option<Undo>,
    changes: Changes,
}

impl MemStore {
    pub fn new() -> MemStore {
        MemStore::default()
    }
    /// Puts a row back as the host stored it.
    pub fn load(&mut self, t: Table, mut row: Row) -> Result<()> {
        row.keys = keys_of(t, &row.data)
            .map_err(|e| Error::storage(format!("{} {}: {e}", t.name(), row.id)))?;
        self.tables.entry(t).or_default().insert(row.id, row);
        Ok(())
    }
    pub fn load_setting(&mut self, key: String, data: String, updated_at: String) {
        self.settings.insert(key, (data, updated_at));
    }
    pub fn take_changes(&mut self) -> Changes {
        std::mem::take(&mut self.changes)
    }
    pub fn setting_row(&self, key: &str) -> Option<&Setting> {
        self.settings.get(key)
    }
    pub fn row(&self, t: Table, id: i64) -> Option<&Row> {
        self.tables.get(&t)?.get(&id)
    }
    fn live(&self, t: Table) -> impl Iterator<Item = &Row> {
        self.tables
            .get(&t)
            .into_iter()
            .flat_map(|rows| rows.values())
            .filter(|r| r.deleted_at.is_none())
    }
}

fn column(t: Table, name: &str) -> Result<usize> {
    t.columns()
        .iter()
        .position(|c| *c == name)
        .ok_or_else(|| Error::storage(format!("{} has no column {name}", t.name())))
}

impl Store for MemStore {
    fn get(&self, t: Table, id: i64) -> Result<Option<Row>> {
        Ok(self.row(t, id).cloned())
    }
    fn list(&self, t: Table, f: &Filter) -> Result<Vec<Row>> {
        Ok(match f {
            Filter::All => self.live(t).cloned().collect(),
            Filter::Is(c, k) => {
                let i = column(t, c)?;
                self.live(t).filter(|r| r.keys[i] == *k).cloned().collect()
            }
            Filter::Between(c, a, b) => {
                let i = column(t, c)?;
                let inside = |r: &&Row| r.keys[i] >= *a && r.keys[i] <= *b;
                self.live(t).filter(inside).cloned().collect()
            }
        })
    }
    fn keys(&self, t: Table) -> Result<Vec<(i64, Vec<Key>)>> {
        Ok(self.live(t).map(|r| (r.id, r.keys.clone())).collect())
    }
    fn put(&mut self, t: Table, row: Row) -> Result<()> {
        let id = row.id;
        let old = self.tables.entry(t).or_default().insert(id, row);
        if let Some(u) = &mut self.undo {
            u.rows.push((t, id, old));
        }
        Ok(())
    }
    fn next_id(&self, t: Table) -> Result<i64> {
        let last = self.tables.get(&t).and_then(|rows| rows.keys().next_back());
        Ok(last.map_or(1, |id| id + 1))
    }
    fn setting(&self, key: &str) -> Result<Option<String>> {
        Ok(self.settings.get(key).map(|s| s.0.clone()))
    }
    fn put_setting(&mut self, key: &str, data: &str, updated_at: &str) -> Result<()> {
        let new = (data.to_string(), updated_at.to_string());
        let old = self.settings.insert(key.to_string(), new);
        if let Some(u) = &mut self.undo {
            u.settings.push((key.to_string(), old));
        }
        Ok(())
    }
    fn clear(&mut self) -> Result<()> {
        let old = (std::mem::take(&mut self.tables), std::mem::take(&mut self.settings));
        if let Some(u) = &mut self.undo {
            if u.cleared.is_none() {
                // Bring the old state back to what it was before this transaction.
                let (mut tables, mut settings) = old;
                revert(&mut tables, &mut settings, u);
                u.cleared = Some((tables, settings));
            } else {
                u.rows.clear();
                u.settings.clear();
            }
        }
        Ok(())
    }
    fn begin(&mut self, _write: bool) -> Result<()> {
        self.undo = Some(Undo::default());
        Ok(())
    }
    fn commit(&mut self) -> Result<()> {
        if let Some(u) = self.undo.take() {
            if u.cleared.is_some() {
                self.changes = Changes {
                    cleared: true,
                    ..Changes::default()
                };
            }
            self.changes.rows.extend(u.rows.iter().map(|(t, id, _)| (*t, *id)));
            self.changes.settings.extend(u.settings.into_iter().map(|(k, _)| k));
        }
        Ok(())
    }
    fn rollback(&mut self) {
        if let Some(mut u) = self.undo.take() {
            match u.cleared.take() {
                Some((tables, settings)) => {
                    self.tables = tables;
                    self.settings = settings;
                }
                None => revert(&mut self.tables, &mut self.settings, &mut u),
            }
        }
    }
}

fn revert(tables: &mut Tables, settings: &mut BTreeMap<String, Setting>, u: &mut Undo) {
    for (t, id, old) in u.rows.drain(..).rev() {
        let rows = tables.entry(t).or_default();
        match old {
            Some(row) => rows.insert(id, row),
            None => rows.remove(&id),
        };
    }
    for (key, old) in u.settings.drain(..).rev() {
        match old {
            Some(v) => settings.insert(key, v),
            None => settings.remove(&key),
        };
    }
}
