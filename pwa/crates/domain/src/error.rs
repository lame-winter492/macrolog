//! The one error shape of the API (`ErrorBody` in ui/src/api.ts). `message` is for logs;
//! screens translate `code`, the field paths and the warning codes.

use crate::model::{Severity, Warning, WarningCode};
use serde::Serialize;

pub type Result<T> = std::result::Result<T, Error>;

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ErrorCode {
    Validation,
    Blocked,
    NeedsConfirmation,
    CodeInUse,
    NotFound,
    UnitNotConvertible,
    ConsentRequired,
    ImportInvalid,
    NewerSchema,
    Storage,
    TableUnavailable,
    BadRequest,
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum FieldCode {
    Required,
    NotANumber,
    OutOfRange,
    Invalid,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct FieldError {
    pub field: String,
    pub code: FieldCode,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct Details {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fields: Option<Vec<FieldError>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub warnings: Option<Vec<Warning>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub food_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
pub struct Error {
    pub code: ErrorCode,
    pub message: String,
    pub details: Box<Details>,
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}
impl std::error::Error for Error {}

impl Error {
    pub fn new(code: ErrorCode, message: impl Into<String>) -> Error {
        Error {
            code,
            message: message.into(),
            details: Box::default(),
        }
    }
    pub fn bad_request(m: impl Into<String>) -> Error {
        Error::new(ErrorCode::BadRequest, m)
    }
    pub fn storage(m: impl Into<String>) -> Error {
        Error::new(ErrorCode::Storage, m)
    }
    pub fn import(m: impl Into<String>) -> Error {
        Error::new(ErrorCode::ImportInvalid, m)
    }
    pub fn not_found(what: &str, id: i64) -> Error {
        Error::new(ErrorCode::NotFound, format!("{what} {id} not found"))
    }
    pub fn field(field: impl Into<String>, code: FieldCode) -> Error {
        Error::fields(vec![FieldError {
            field: field.into(),
            code,
        }])
    }
    pub fn fields(fields: Vec<FieldError>) -> Error {
        let names: Vec<_> = fields
            .iter()
            .map(|f| format!("{} {:?}", f.field, f.code))
            .collect();
        let mut e = Error::new(
            ErrorCode::Validation,
            format!("Check these fields: {}", names.join(", ")),
        );
        e.details.fields = Some(fields);
        e
    }
    pub fn with_food(mut self, id: i64, name: &str) -> Error {
        self.details.food_id = Some(id);
        self.details.name = Some(name.to_string());
        self
    }
    pub fn newer_schema() -> Error {
        Error::new(
            ErrorCode::NewerSchema,
            "This data was written by a newer version of the app. Update the app to open it.",
        )
    }
}

/// Collects field errors so a form gets all of them at once.
#[derive(Default)]
pub struct Checks(pub Vec<FieldError>);

impl Checks {
    pub fn fail(&mut self, field: impl Into<String>, code: FieldCode) {
        self.0.push(FieldError {
            field: field.into(),
            code,
        });
    }
    pub fn range(&mut self, field: impl Into<String>, v: f64, min: f64, max: f64) {
        if !(min..=max).contains(&v) {
            self.fail(field, FieldCode::OutOfRange);
        }
    }
    pub fn done(self) -> Result<()> {
        if self.0.is_empty() {
            Ok(())
        } else {
            Err(Error::fields(self.0))
        }
    }
}

/// Stops on blocks, then on confirm-level warnings that the caller hasn't confirmed.
/// Returns the codes that were confirmed.
pub fn gate(warnings: &[Warning], confirm: &[WarningCode]) -> Result<Vec<WarningCode>> {
    let of = |s: Severity| -> Vec<Warning> {
        warnings.iter().filter(|w| w.severity == s).cloned().collect()
    };
    let fail = |code, message: &str, list: Vec<Warning>| {
        let names: Vec<_> = list.iter().map(|w| format!("{:?}", w.code)).collect();
        let mut e = Error::new(code, format!("{message}: {}", names.join(", ")));
        e.details.warnings = Some(list);
        Err(e)
    };
    let blocks = of(Severity::Block);
    if !blocks.is_empty() {
        return fail(ErrorCode::Blocked, "This can't be saved", blocks);
    }
    let asks = of(Severity::Confirm);
    if asks.iter().any(|w| !confirm.contains(&w.code)) {
        return fail(ErrorCode::NeedsConfirmation, "This needs a confirmation", asks);
    }
    let mut codes: Vec<_> = asks.iter().map(|w| w.code).collect();
    codes.dedup();
    Ok(codes)
}
