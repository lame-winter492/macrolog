// No console window behind the app in release builds on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use macrolog_core::{default_db_path, rpc, Context, APP_NAME};
use serde_json::Value;
use tauri::Manager;

#[tauri::command]
async fn rpc(ctx: tauri::State<'_, Context>, req: Value) -> Result<Value, String> {
    rpc::handle_json(&ctx, req).await
}

fn main() {
    let ctx = Context::open(&default_db_path()).expect("could not open the database");
    tauri::Builder::default()
        .manage(ctx)
        .invoke_handler(tauri::generate_handler![rpc])
        .setup(|app| {
            if let Some(w) = app.get_webview_window("main") {
                w.set_title(APP_NAME)?;
                w.show()?;
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running the app");
}
