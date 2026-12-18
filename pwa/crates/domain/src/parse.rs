//! Reads "200 g skyr, 2 eggs, 300 kcal" (§4.12). Local rules only, always confirmed by the user.

use crate::model::Unit;
use crate::units::kcal_from_kj;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Word {
    /// A unit, and how many of it the word stands for ("Pfund" is 500 g).
    Unit(Unit, f64),
    /// A piece or slice: a portion with one of these labels, else a serving.
    Piece(&'static [&'static str]),
    Kcal,
    Kj,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Piece {
    Quick(f64),
    /// `count` is `None` when no amount was written.
    Food {
        count: Option<(f64, Option<Word>)>,
        name: String,
    },
}

const SLICE: &[&str] = &["slice", "slices", "scheibe", "scheiben"];
const EACH: &[&str] = &["piece", "pieces", "pc", "pcs", "stueck", "stuecke"];

fn unit_word(w: &str) -> Option<Word> {
    use Unit::*;
    let u = |unit| Some(Word::Unit(unit, 1.0));
    match w {
        "g" | "gr" | "gram" | "grams" | "gramm" => u(G),
        "kg" | "kilo" | "kilos" | "kilogram" | "kilograms" | "kilogramm" => u(Kg),
        "oz" | "ounce" | "ounces" | "unze" | "unzen" => u(Oz),
        "lb" | "lbs" | "pound" | "pounds" => u(Lb),
        "pfund" => Some(Word::Unit(G, 500.0)),
        "ml" | "milliliter" | "milliliters" | "millilitre" | "millilitres" => u(Ml),
        "cl" => Some(Word::Unit(Ml, 10.0)),
        "dl" => Some(Word::Unit(Ml, 100.0)),
        "l" | "liter" | "liters" | "litre" | "litres" => u(L),
        "tsp" | "teaspoon" | "teaspoons" | "tl" | "teelöffel" => u(Tsp),
        "tbsp" | "tablespoon" | "tablespoons" | "el" | "esslöffel" => u(Tbsp),
        "cup" | "cups" | "tasse" | "tassen" => u(Cup),
        "serving" | "servings" | "portion" | "portions" | "portionen" => u(Serving),
        "slice" | "slices" | "scheibe" | "scheiben" => Some(Word::Piece(SLICE)),
        "piece" | "pieces" | "pc" | "pcs" | "stück" | "stücke" => Some(Word::Piece(EACH)),
        "kcal" | "cal" | "cals" | "calorie" | "calories" | "kalorie" | "kalorien" => {
            Some(Word::Kcal)
        }
        "kj" | "kilojoule" | "kilojoules" => Some(Word::Kj),
        _ => None,
    }
}

fn number_word(w: &str) -> Option<f64> {
    Some(match w {
        "a" | "an" | "one" | "ein" | "eine" | "einen" | "eins" => 1.0,
        "two" | "zwei" => 2.0,
        "three" | "drei" => 3.0,
        "four" | "vier" => 4.0,
        "five" | "fünf" => 5.0,
        "six" | "sechs" => 6.0,
        "seven" | "sieben" => 7.0,
        "eight" | "acht" => 8.0,
        "nine" | "neun" => 9.0,
        "ten" | "zehn" => 10.0,
        "half" | "halbe" | "halber" | "halbes" | "halben" => 0.5,
        _ => return None,
    })
}

fn fraction(c: char) -> Option<f64> {
    match c {
        '½' => Some(0.5),
        '¼' => Some(0.25),
        '¾' => Some(0.75),
        _ => None,
    }
}

/// The leading word of letters, and the rest after it and a full stop.
fn take_word(s: &str) -> (&str, &str) {
    let end = s.find(|c: char| !c.is_alphabetic()).unwrap_or(s.len());
    let rest = &s[end..];
    (&s[..end], rest.strip_prefix('.').unwrap_or(rest))
}

/// Digits with an optional decimal comma or point.
fn take_decimal(s: &str) -> Option<(f64, &str)> {
    let b = s.as_bytes();
    let mut end = b.iter().take_while(|c| c.is_ascii_digit()).count();
    if end == 0 {
        return None;
    }
    if matches!(b.get(end), Some(b'.' | b',')) && b.get(end + 1).is_some_and(u8::is_ascii_digit) {
        end += 1 + b[end + 1..].iter().take_while(|c| c.is_ascii_digit()).count();
    }
    let value = s[..end].replace(',', ".").parse().ok()?;
    Some((value, &s[end..]))
}

/// "2", "1,5", "1/2", "½", "1 ½", "two".
fn take_number(s: &str) -> Option<(f64, &str)> {
    let single = |s: &str| s.chars().next().and_then(fraction);
    if let Some(f) = single(s) {
        return Some((f, &s[s.chars().next()?.len_utf8()..]));
    }
    if let Some((n, rest)) = take_decimal(s) {
        if let Some((d, after)) = rest.strip_prefix('/').and_then(take_decimal) {
            return (d > 0.0).then_some((n / d, after));
        }
        let next = rest.trim_start();
        if let Some(f) = single(next) {
            return Some((n + f, &next[next.chars().next()?.len_utf8()..]));
        }
        return Some((n, rest));
    }
    let (w, rest) = take_word(s);
    let n = number_word(&w.to_lowercase())?;
    rest.starts_with(char::is_whitespace).then_some((n, rest))
}

/// A number with an optional unit. Gives the rest of the text.
fn take_amount(s: &str) -> Option<(f64, Option<Word>, &str)> {
    let (n, rest) = take_number(s)?;
    let mut rest = rest.trim_start();
    // "2 x eggs", "2x eggs"
    for times in ["x", "X", "×"] {
        if let Some(r) = rest.strip_prefix(times) {
            if r.starts_with(char::is_whitespace) {
                rest = r.trim_start();
                break;
            }
        }
    }
    let (w, after) = take_word(rest);
    let w = w.to_lowercase();
    if w == "fl" || w == "fluid" {
        let (w2, after) = take_word(after.trim_start());
        if matches!(w2.to_lowercase().as_str(), "oz" | "ounce" | "ounces") {
            return Some((n, Some(Word::Unit(Unit::FlOz, 1.0)), after));
        }
    }
    match unit_word(&w) {
        Some(unit) => Some((n, Some(unit), after)),
        None => Some((n, None, rest)),
    }
}

fn clean_name(s: &str) -> &str {
    let s = s.trim();
    for w in ["of ", "von ", "x "] {
        if s.is_char_boundary(w.len()) && s.len() > w.len() && s[..w.len()].eq_ignore_ascii_case(w) {
            return s[w.len()..].trim();
        }
    }
    s
}

/// `is_food`: the text as it stands names a food, such as "7 Up".
pub fn read(piece: &str, is_food: &dyn Fn(&str) -> bool) -> Piece {
    let piece = piece.trim();
    let plain = || Piece::Food {
        count: None,
        name: piece.to_string(),
    };
    let build = |n: f64, w: Option<Word>, name: &str| match w {
        Some(Word::Kcal) => Piece::Quick(n),
        Some(Word::Kj) => Piece::Quick(kcal_from_kj(n)),
        w => Piece::Food {
            count: Some((n, w)),
            name: clean_name(name).to_string(),
        },
    };
    if is_food(piece) {
        return plain();
    }
    if let Some((n, w, rest)) = take_amount(piece).filter(|(n, ..)| *n > 0.0) {
        return build(n, w, rest);
    }
    // "skyr 200 g"
    for (i, _) in piece.match_indices(' ') {
        if let Some((n, Some(w), rest)) = take_amount(piece[i..].trim_start()) {
            if rest.trim().is_empty() && n > 0.0 {
                return build(n, Some(w), &piece[..i]);
            }
        }
    }
    plain()
}

/// Cuts the text into one piece per food. `is_food` keeps "mac and cheese" together.
pub fn split(text: &str, is_food: &dyn Fn(&str) -> bool) -> Vec<String> {
    let chars: Vec<char> = text.chars().collect();
    let mut segments = vec![String::new()];
    for (i, c) in chars.iter().enumerate() {
        let digit = |j: Option<usize>| {
            j.and_then(|j| chars.get(j)).is_some_and(char::is_ascii_digit)
        };
        let cut = match c {
            '\n' | '\r' | ';' | '+' => true,
            ',' => !(digit(i.checked_sub(1)) && digit(Some(i + 1))),
            _ => false,
        };
        if cut {
            segments.push(String::new());
        } else if let Some(s) = segments.last_mut() {
            s.push(*c);
        }
    }
    let mut out = Vec::new();
    for s in segments {
        let tokens: Vec<&str> = s.split_whitespace().collect();
        let is_and = |t: &&str| t.eq_ignore_ascii_case("and") || t.eq_ignore_ascii_case("und");
        let parts: Vec<&[&str]> = tokens.split(|t| is_and(t)).collect();
        // Positions in `tokens` where each part starts and ends.
        let mut bounds = Vec::new();
        let mut at = 0;
        for p in &parts {
            bounds.push((at, at + p.len()));
            at += p.len() + 1;
        }
        let mut i = 0;
        while i < parts.len() {
            let mut j = parts.len();
            loop {
                let piece = tokens[bounds[i].0..bounds[j - 1].1].join(" ");
                let name = match take_amount(&piece) {
                    Some((_, _, rest)) => clean_name(rest),
                    None => &piece,
                };
                if j == i + 1 || is_food(name) {
                    if !piece.is_empty() {
                        out.push(piece);
                    }
                    i = j;
                    break;
                }
                j -= 1;
            }
        }
    }
    out
}
