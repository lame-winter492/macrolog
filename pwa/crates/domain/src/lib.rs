//! Everything Macrolog knows: model, maths, rules and every operation of the API.
//!
//! No files, no network, no clock and no randomness of its own. The host passes those in
//! (`service::Host`, the `ctx` of each call) and keeps the data through `store::Store`.
//! Rules and their sources: docs/redesign/PLAN.md, the § numbers refer to it.

pub mod activities;
pub mod adaptive;
pub mod codes;
pub mod date;
pub mod energy;
pub mod error;
pub mod food_check;
pub mod migrate;
pub mod model;
pub mod nutrients;
pub mod off;
pub mod order;
pub mod parse;
pub mod plan;
pub mod reference;
pub mod search;
pub mod service;
pub mod store;
pub mod table;
pub mod trend;
pub mod units;

pub use error::{Error, ErrorCode, Result};

/// The app's display name. Change it here (and in the README title) to rename the app.
pub const APP_NAME: &str = "Macrolog";
pub const VERSION: &str = env!("CARGO_PKG_VERSION");
pub const SCHEMA_VERSION: i64 = 3;
