//! One request/response API used by both front ends: the desktop app calls it through a Tauri
//! command, the browser version through `POST /api/rpc`. Both send `{"op": ..., "args": {...}}`.

use crate::model::*;
use crate::{off, Db, APP_NAME, VERSION};
use anyhow::Result;
use serde::Deserialize;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::time::Duration;

pub struct Context {
    pub db: Db,
    pub db_path: PathBuf,
    http: reqwest::Client,
}

impl Context {
    pub fn open(db_path: &Path) -> Result<Context> {
        Ok(Context {
            db: Db::open(db_path)?,
            db_path: db_path.to_path_buf(),
            http: reqwest::Client::builder()
                .user_agent(format!("{APP_NAME}/{VERSION} (personal food tracker)"))
                .timeout(Duration::from_secs(10))
                .build()?,
        })
    }
}

#[derive(Deserialize, Debug)]
#[serde(tag = "op", content = "args", rename_all = "snake_case")]
pub enum Request {
    Info,
    ListFoods {
        #[serde(default)]
        query: Option<String>,
    },
    SaveFood {
        food: Food,
    },
    DeleteFood {
        id: i64,
    },
    /// Finds a code in your own foods first, then (for product barcodes) in Open Food Facts.
    LookupCode {
        code: String,
    },
    LogEntry {
        date: String,
        meal: Meal,
        food_id: i64,
        quantity: f64,
        unit: Unit,
    },
    UpdateEntry {
        id: i64,
        meal: Meal,
        quantity: f64,
        unit: Unit,
    },
    DeleteEntry {
        id: i64,
    },
    Day {
        date: String,
    },
    GetGoals,
    SetGoals {
        goals: Macros,
    },
    History {
        from: String,
        to: String,
    },
}

pub async fn handle(ctx: &Context, req: Request) -> Result<Value> {
    let db = &ctx.db;
    Ok(match req {
        Request::Info => json!({
            "app_name": APP_NAME,
            "version": VERSION,
            "db_path": ctx.db_path.display().to_string(),
        }),
        Request::ListFoods { query } => json!(db.list_foods(query.as_deref())?),
        Request::SaveFood { food } => json!(db.save_food(food)?),
        Request::DeleteFood { id } => {
            db.delete_food(id)?;
            json!(null)
        }
        Request::LookupCode { code } => {
            let code = code.trim().to_string();
            if let Some(f) = db.food_by_barcode(&code)? {
                json!({ "local": f, "remote": null, "error": null })
            } else if off::is_product_barcode(&code) {
                match off::lookup(&ctx.http, &code).await {
                    Ok(remote) => json!({ "local": null, "remote": remote, "error": null }),
                    Err(e) => json!({ "local": null, "remote": null, "error": format!("{e:#}") }),
                }
            } else {
                json!({ "local": null, "remote": null, "error": null })
            }
        }
        Request::LogEntry {
            date,
            meal,
            food_id,
            quantity,
            unit,
        } => json!(db.log_entry(&date, meal, food_id, quantity, unit)?),
        Request::UpdateEntry {
            id,
            meal,
            quantity,
            unit,
        } => json!(db.update_entry(id, meal, quantity, unit)?),
        Request::DeleteEntry { id } => {
            db.delete_entry(id)?;
            json!(null)
        }
        Request::Day { date } => json!(db.day(&date)?),
        Request::GetGoals => json!(db.goals()?),
        Request::SetGoals { goals } => json!(db.set_goals(goals)?),
        Request::History { from, to } => json!(db.history(&from, &to)?),
    })
}

/// Parses a raw JSON request and runs it; errors come back as plain messages.
pub async fn handle_json(ctx: &Context, req: Value) -> std::result::Result<Value, String> {
    let req: Request =
        serde_json::from_value(req).map_err(|e| format!("Bad request: {e}"))?;
    handle(ctx, req).await.map_err(|e| format!("{e:#}"))
}
