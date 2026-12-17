//! Core logic and storage shared by the desktop app and the local web server.

mod db;
mod model;
mod off;
pub mod rpc;

pub use db::Db;
pub use model::*;
pub use rpc::{Context, Request};

use std::path::PathBuf;

/// The app's display name. Change it here (and in the README title) to rename the app.
pub const APP_NAME: &str = "Macrolog";
pub const VERSION: &str = env!("CARGO_PKG_VERSION");

/// Where the database lives by default, e.g. `%LOCALAPPDATA%\Macrolog\data.db` on Windows.
/// The desktop app and the web server share this file.
pub fn default_db_path() -> PathBuf {
    dirs::data_local_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(APP_NAME)
        .join("data.db")
}
