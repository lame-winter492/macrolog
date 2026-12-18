//! Activities with their MET from the 2024 Adult Compendium of Physical Activities.
//! Codes and values checked one by one against pacompendium.com on 18 Dec 2026.
//! The interface translates the names by `code`.

use serde::Serialize;

#[derive(Serialize, Clone, Copy, Debug)]
pub struct Activity {
    pub code: &'static str,
    pub name: &'static str,
    pub met: f64,
}

const fn a(code: &'static str, name: &'static str, met: f64) -> Activity {
    Activity { code, name, met }
}

pub const ACTIVITIES: &[Activity] = &[
    a("17152", "Walking, easy", 2.8),
    a("17190", "Walking, moderate", 3.8),
    a("17200", "Walking, brisk", 4.8),
    a("17082", "Hiking", 5.3),
    a("12020", "Jogging", 7.5),
    a("12030", "Running, 8 km/h", 8.5),
    a("12050", "Running, 10 km/h", 9.3),
    a("01010", "Cycling, leisurely", 4.0),
    a("01011", "Cycling, commuting", 6.8),
    a("01030", "Cycling, moderate", 8.0),
    a("01216", "Stationary bike, light to moderate", 5.0),
    a("01270", "Spin class", 9.0),
    a("18240", "Swimming laps, easy", 5.8),
    a("18230", "Swimming laps, fast", 9.8),
    a("02054", "Weights, general", 3.5),
    a("02050", "Weights, hard", 6.0),
    a("02071", "Rowing machine, moderate", 5.0),
    a("02048", "Elliptical", 5.0),
    a("02150", "Yoga", 2.3),
    a("15610", "Football, casual", 7.0),
    a("15534", "Bouldering", 8.8),
];
