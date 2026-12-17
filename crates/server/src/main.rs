//! Local web server: serves the UI and the same API the desktop app uses.
//!
//! Usage: macrolog-server [--port 7878] [--db PATH] [--ui DIR]

use axum::{
    extract::State,
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::post,
    Json, Router,
};
use macrolog_core::{default_db_path, rpc, Context, APP_NAME};
use serde_json::{json, Value};
use std::{net::SocketAddr, path::PathBuf, sync::Arc};
use tower_http::services::{ServeDir, ServeFile};

async fn rpc_handler(State(ctx): State<Arc<Context>>, Json(req): Json<Value>) -> Response {
    match rpc::handle_json(&ctx, req).await {
        Ok(v) => Json(v).into_response(),
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))).into_response(),
    }
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let mut port: u16 = 7878;
    let mut db = default_db_path();
    let mut ui = PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/../../dist"));
    let mut args = std::env::args().skip(1);
    while let Some(a) = args.next() {
        let mut val = || args.next().ok_or_else(|| anyhow::anyhow!("{a} needs a value"));
        match a.as_str() {
            "--port" => port = val()?.parse()?,
            "--db" => db = val()?.into(),
            "--ui" => ui = val()?.into(),
            "-h" | "--help" => {
                println!("{APP_NAME} web server\n\nOptions:\n  --port N    port to listen on (default 7878)\n  --db PATH   database file (default {})\n  --ui DIR    built UI folder (default ./dist)", default_db_path().display());
                return Ok(());
            }
            other => anyhow::bail!("Unknown option {other} (try --help)"),
        }
    }
    if !ui.join("index.html").exists() {
        anyhow::bail!(
            "No built UI found in {}. Run `npm run build` first, or pass --ui DIR.",
            ui.display()
        );
    }

    let ctx = Arc::new(Context::open(&db)?);
    let app = Router::new()
        .route("/api/rpc", post(rpc_handler))
        .fallback_service(ServeDir::new(&ui).fallback(ServeFile::new(ui.join("index.html"))))
        .with_state(ctx);

    // Localhost only: the data is yours and the API has no login.
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let listener = tokio::net::TcpListener::bind(addr).await?;
    println!("{APP_NAME} is running at http://localhost:{port}");
    println!("Database: {}", db.display());
    axum::serve(listener, app).await?;
    Ok(())
}
