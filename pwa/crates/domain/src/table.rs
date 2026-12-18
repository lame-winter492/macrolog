//! The built-in food table (§4.17): BLS 4.0 with USDA foods, portions and densities.
//! Read-only. A food is copied into your own foods the first time you use it.
//!
//! Text from scripts/foods/build.py, one column per line, cells split by tabs. The host
//! unpacks and hands it over; nothing here knows about gzip.

use crate::error::{Error, ErrorCode, Result};
use crate::model::*;
use crate::order;
use crate::nutrients::{Nutrients, N};
use crate::search::{step, Folded, Match, Query};
use std::collections::HashMap;
use std::ops::Range;

pub const FORMAT: &str = "macrolog-foods 1";
/// Foods per source, for `data_sources` before the table is there. A test compares them.
pub const BLS_FOODS: usize = 6628;
pub const USDA_FOODS: usize = 33;

const CODE: usize = 0;
const DE: usize = 1;
const EN: usize = 2;
const WORDS: usize = 3;
const ORDER: usize = 4;
const PORTIONS: usize = 5;
const DENSITY: usize = 6;
const FIRST_NUTRIENT: usize = 7;
const NUTRIENTS: [N; 25] = [
    N::Kcal, N::Kj, N::Protein, N::Carbs, N::Sugars, N::Fat, N::Saturated, N::Fibre, N::Polyols,
    N::Alcohol, N::OrganicAcids, N::Sodium, N::VitaminA, N::VitaminC, N::VitaminD, N::VitaminE,
    N::VitaminB12, N::Niacin, N::Folate, N::Calcium, N::Iron, N::Magnesium, N::Potassium, N::Zinc,
    N::Iodine,
];
const USDA_OFFSET: i64 = 1_000_000_000_000;

pub struct FoodTable {
    columns: Vec<Vec<&'static str>>,
    by_id: HashMap<i64, u32>,
    folded: Folded,
    /// Row, column it came from, words.
    fields: Vec<Field>,
    pub versions: [&'static str; 2],
    pub counts: [usize; 2],
}

struct Field {
    row: u32,
    /// `DE`, `EN`, or `WORDS` with the number of the word.
    from: (usize, usize),
    words: Range<u32>,
}

pub struct Hit {
    pub id: i64,
    pub score: f64,
    /// The other name or search word that matched, when it isn't the name on screen.
    pub matched: Option<&'static str>,
}

/// The negative id of a source's code.
fn id_of(code: &str) -> Option<i64> {
    let number = if code.bytes().all(|b| b.is_ascii_digit()) {
        code.parse::<i64>().ok()? + USDA_OFFSET
    } else {
        i64::from_str_radix(code, 36).ok()?
    };
    Some(-number)
}

/// "bls:F110100" or "usda:174272" for a negative id.
pub fn ref_of(id: i64) -> Option<String> {
    let n = id.checked_neg().filter(|n| *n > 0)?;
    if n >= USDA_OFFSET {
        return Some(format!("usda:{}", n - USDA_OFFSET));
    }
    let mut n = n;
    let mut code = Vec::new();
    while n > 0 {
        code.push(b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"[(n % 36) as usize]);
        n /= 36;
    }
    code.reverse();
    String::from_utf8(code).ok().map(|c| format!("bls:{c}"))
}

pub fn id_of_ref(r: &str) -> Option<i64> {
    id_of(r.strip_prefix("bls:").or_else(|| r.strip_prefix("usda:"))?)
}

pub fn unavailable() -> Error {
    Error::new(ErrorCode::TableUnavailable, "The food table isn't loaded")
}

impl FoodTable {
    /// The table stays for as long as the program runs, so its text is never freed.
    pub fn load(text: String) -> Result<FoodTable> {
        let bad = |what: &str| Error::new(ErrorCode::TableUnavailable, format!("Food table: {what}"));
        let text: &'static str = Box::leak(text.into_boxed_str());
        let mut lines = text.split('\n');
        let head: Vec<&str> = lines.next().unwrap_or_default().split('\t').collect();
        let [FORMAT, bls, usda, bls_foods, usda_foods] = head[..] else {
            return Err(bad("unknown format"));
        };
        let count = |s: &str| s.parse::<usize>().map_err(|_| bad("bad count"));
        let counts = [count(bls_foods)?, count(usda_foods)?];
        let rows = counts[0] + counts[1];
        let columns: Vec<Vec<&str>> = lines.map(|l| l.split('\t').collect()).collect();
        if columns.len() != FIRST_NUTRIENT + NUTRIENTS.len() || columns.iter().any(|c| c.len() != rows) {
            return Err(bad("incomplete"));
        }
        let mut t = FoodTable {
            by_id: HashMap::with_capacity(rows),
            folded: Folded::default(),
            fields: Vec::with_capacity(rows * 2 + 500),
            columns,
            versions: [bls, usda],
            counts,
        };
        for row in 0..rows {
            let id = id_of(t.cell(row, CODE)).ok_or_else(|| bad("bad code"))?;
            if t.by_id.insert(id, row as u32).is_some() {
                return Err(bad("double code"));
            }
            let mut add = |from, text: &str| {
                let words = t.folded.push(text);
                if !words.is_empty() {
                    t.fields.push(Field { row: row as u32, from, words });
                }
            };
            add((DE, 0), t.columns[DE][row]);
            add((EN, 0), t.columns[EN][row]);
            for (i, w) in t.columns[WORDS][row].split(';').enumerate() {
                add((WORDS, i), w);
            }
        }
        Ok(t)
    }

    fn cell(&self, row: usize, column: usize) -> &'static str {
        self.columns[column][row]
    }

    pub fn ids(&self) -> impl Iterator<Item = i64> + '_ {
        self.by_id.keys().copied()
    }

    /// Our own search words for a food.
    pub fn words(&self, id: i64) -> impl Iterator<Item = &'static str> {
        let row = self.by_id.get(&id).map(|r| *r as usize);
        row.map_or("", |r| self.cell(r, WORDS)).split(';').filter(|w| !w.is_empty())
    }

    /// The food as it would be saved now, portions in this language.
    pub fn food(&self, id: i64, lang: Lang) -> Option<Food> {
        let row = *self.by_id.get(&id)? as usize;
        let usda = row >= self.counts[0];
        let mut nutrients = Nutrients::default();
        for (i, n) in NUTRIENTS.iter().enumerate() {
            nutrients[*n] = self.cell(row, FIRST_NUTRIENT + i).parse().ok();
        }
        nutrients.sync_salt();
        let portions: Vec<Portion> = self
            .cell(row, PORTIONS)
            .split(';')
            .filter_map(|p| {
                let mut p = p.split('|');
                let (en, de, size) = (p.next()?, p.next()?, p.next()?.parse().ok()?);
                let label = if lang == Lang::De { de } else { en };
                Some((label.to_string(), size))
            })
            .enumerate()
            .map(|(i, (label, size))| Portion { id: i as i64 + 1, label, size })
            .collect();
        // "d1.031" for drinks, "s0.913" for what is measured with a spoon.
        let density = self.cell(row, DENSITY);
        let density_g_per_ml = density.get(1..).and_then(|d| d.parse().ok());
        let liquid = match density.get(..1) {
            Some("d") => Some(Liquid::Drink),
            Some("s") => Some(Liquid::Spoon),
            _ => None,
        };
        let names = TableNames {
            de: Some(self.cell(row, DE)).filter(|n| !n.is_empty()).map(String::from),
            en: self.cell(row, EN).to_string(),
        };
        let from_usda = !usda && (!portions.is_empty() || density_g_per_ml.is_some());
        Some(Food {
            name: names.show(lang).0.to_string(),
            brand: None,
            code: None,
            kind: FoodKind::Food,
            source: if usda { FoodSource::Usda } else { FoodSource::Bls },
            verified: false,
            prep: None,
            basis: Basis::Per100,
            measure: Measure::G,
            serving_size: None,
            serving_label: None,
            density_g_per_ml,
            last_portion_id: portions.len() as i64,
            portions,
            carb_basis: if usda { CarbBasis::Us } else { CarbBasis::Eu },
            nutrients,
            favourite: false,
            archived: false,
            version: 1,
            accepted_warnings: vec![],
            table_ref: ref_of(id),
            names: Some(names),
            portions_source: from_usda.then_some(PortionsSource::Usda),
            liquid,
        })
    }

    /// Hits in the order of §4.11, without the foods `skip` names.
    pub fn search(&self, q: &Query, lang: Lang, skip: &dyn Fn(i64) -> bool) -> Vec<Hit> {
        // Lower is better, compared from left to right.
        type Rank = (u8, bool, bool, u32, bool, usize);
        let rank = |f: &Field, m: &Match| -> Rank {
            let order = self.cell(f.row as usize, ORDER).parse().unwrap_or(u32::MAX);
            (step(m.score), order == u32::MAX, !m.whole, order, !m.first, f.words.len())
        };
        let mut best: Vec<(Rank, &Field, f64)> = Vec::new();
        for f in &self.fields {
            let Some(m) = q.score(&self.folded, f.words.clone()) else {
                continue;
            };
            let r = rank(f, &m);
            match best.last_mut() {
                // Fields of one food follow each other.
                Some(b) if b.1.row == f.row => {
                    if r < b.0 {
                        *b = (r, f, m.score);
                    }
                }
                _ => best.push((r, f, m.score)),
            }
        }
        let (own, other) = if lang == Lang::De { (DE, EN) } else { (EN, DE) };
        let shown = |row: usize| match self.cell(row, own) {
            "" => self.cell(row, other),
            name => name,
        };
        order::sort_by(&mut best, |a, b| {
            let key = |x: &(Rank, &Field, f64)| {
                let row = x.1.row as usize;
                (x.0, shown(row).chars().count(), self.cell(row, CODE))
            };
            key(a).cmp(&key(b))
        });
        best.into_iter()
            .map(|(_, f, score)| {
                let row = f.row as usize;
                let text = match f.from {
                    (WORDS, i) => self.cell(row, WORDS).split(';').nth(i).unwrap_or_default(),
                    (column, _) => self.cell(row, column),
                };
                // The name on screen may match as well, only less well.
                let name_matches = || {
                    let name = Folded::new(shown(row));
                    let all = 0..name.words.len() as u32;
                    q.score(&name, all).is_some()
                };
                Hit {
                    id: id_of(self.cell(row, CODE)).unwrap_or(0),
                    score,
                    matched: (text != shown(row) && !name_matches()).then_some(text),
                }
            })
            .filter(|h| !skip(h.id))
            .collect()
    }

    /// Whether a name or search word says exactly this.
    pub fn has_exactly(&self, q: &Query) -> bool {
        self.fields
            .iter()
            .any(|f| q.score(&self.folded, f.words.clone()).is_some_and(|m| m.whole))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_and_refs() {
        for r in ["bls:F110100", "bls:X929212", "usda:174272"] {
            let id = id_of_ref(r).unwrap();
            assert!(id < 0 && id.abs() < 1 << 53);
            assert_eq!(ref_of(id).as_deref(), Some(r));
        }
        assert_eq!(ref_of(5), None);
        assert_eq!(ref_of(i64::MIN), None);
    }
}
