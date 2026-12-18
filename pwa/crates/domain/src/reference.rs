//! Reference figures (§4.8) and helplines (§4.10). Only what the research names; never add
//! one from memory.

use crate::model::Region;
use crate::nutrients::N;
use serde::Serialize;

#[derive(Serialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    AtLeast,
    AtMost,
}

#[derive(Serialize, Clone, Copy, Debug)]
pub struct Reference {
    pub kind: Kind,
    pub amount: f64,
    /// Stable key: DGE, EFSA or DGA.
    pub source: &'static str,
}

enum Rule {
    AtLeast(f64),
    /// At most this part of the day's energy, at so many kcal per gram.
    AtMostEnergy(f64, f64),
}

/// Nutrient, regions (empty: every region without a row of its own), rule, source.
type Row = (N, &'static [Region], Rule, &'static str);

const DACH: &[Region] = &[Region::De, Region::At, Region::Ch];
const TABLE: &[Row] = &[
    (N::Fibre, DACH, Rule::AtLeast(30.0), "DGE"),
    (N::Fibre, &[], Rule::AtLeast(25.0), "EFSA"),
    (N::Saturated, &[], Rule::AtMostEnergy(0.10, 9.0), "DGA"),
    (N::AddedSugars, &[], Rule::AtMostEnergy(0.10, 4.0), "DGE"),
];

/// `kcal`: average target, or average intake without one.
pub fn reference(n: N, region: Region, kcal: Option<f64>) -> Option<Reference> {
    let (_, _, rule, source) = TABLE
        .iter()
        .find(|r| r.0 == n && (r.1.is_empty() || r.1.contains(&region)))?;
    let (kind, amount) = match rule {
        Rule::AtLeast(g) => (Kind::AtLeast, *g),
        Rule::AtMostEnergy(part, per_g) => (Kind::AtMost, kcal? * part / per_g),
    };
    Some(Reference {
        kind,
        amount,
        source,
    })
}

#[derive(Serialize, Clone, Copy, Debug)]
pub struct Helpline {
    pub name: &'static str,
    pub phone: &'static str,
    pub url: Option<&'static str>,
}

/// Both checked 18 Dec 2026. Other regions have none listed; the text points to a doctor.
pub fn helplines(region: Region) -> Vec<Helpline> {
    match region {
        Region::De => vec![Helpline {
            name: "BIÖG",
            phone: "0221 892031",
            url: Some("https://essstoerungen.bioeg.de"),
        }],
        Region::Us => vec![Helpline {
            name: "National Alliance for Eating Disorders",
            phone: "1-866-662-1235",
            url: Some("https://www.allianceforeatingdisorders.com"),
        }],
        _ => vec![],
    }
}
