//! Calendar days as plain numbers (days since 1970-01-01), and the clock a caller sends along.

use crate::error::{Error, Result};
use crate::model::Lang;

pub type Day = i32;

fn from_civil(y: i32, m: i32, d: i32) -> Day {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y.rem_euclid(400);
    let doy = (153 * ((m + 9) % 12) + 2) / 5 + d - 1;
    era * 146_097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719_468
}

pub fn civil(day: Day) -> (i32, i32, i32) {
    let z = day + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let m = (mp + 2) % 12 + 1;
    (yoe + era * 400 + i32::from(m <= 2), m, doy - (153 * mp + 2) / 5 + 1)
}

fn digits(s: &str, at: usize, len: usize) -> Option<i32> {
    let part = s.as_bytes().get(at..at + len)?;
    part.iter().try_fold(0, |n, c| {
        c.is_ascii_digit().then(|| n * 10 + i32::from(c - b'0'))
    })
}

/// Reads a real date written as `YYYY-MM-DD`.
pub fn parse(s: &str) -> Option<Day> {
    let b = s.as_bytes();
    if b.len() != 10 || b[4] != b'-' || b[7] != b'-' {
        return None;
    }
    let (y, m, d) = (digits(s, 0, 4)?, digits(s, 5, 2)?, digits(s, 8, 2)?);
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) {
        return None;
    }
    let day = from_civil(y, m, d);
    (civil(day) == (y, m, d)).then_some(day)
}

pub fn text(day: Day) -> String {
    let (y, m, d) = civil(day);
    format!("{y:04}-{m:02}-{d:02}")
}

/// Monday is 0.
pub fn weekday(day: Day) -> usize {
    (day + 3).rem_euclid(7) as usize
}

fn clock(s: &str, at: usize) -> Option<i32> {
    let (h, m) = (digits(s, at, 2)?, digits(s, at + 3, 2)?);
    (s.as_bytes()[at + 2] == b':' && h < 24 && m < 60).then_some(h * 60 + m)
}

/// Seconds since 1970 of `YYYY-MM-DDTHH:MM:SSZ`.
pub fn instant_secs(s: &str) -> Option<i64> {
    if s.len() != 20 || !s.is_ascii() || s.as_bytes()[10] != b'T' || !s.ends_with('Z') {
        return None;
    }
    let sec = digits(s, 17, 2).filter(|x| *x < 61)?;
    Some(i64::from(parse(&s[..10])?) * 86_400 + i64::from(clock(s, 11)?) * 60 + i64::from(sec))
}

pub fn instant_text(secs: i64) -> String {
    let t = secs.rem_euclid(86_400);
    format!(
        "{}T{:02}:{:02}:{:02}Z",
        text(secs.div_euclid(86_400) as Day),
        t / 3600,
        t / 60 % 60,
        t % 60
    )
}

/// The caller's clock: one UTC instant and the wall clock at the same moment.
#[derive(Clone, Debug)]
pub struct Now {
    pub utc: String,
    pub secs: i64,
    pub local_day: Day,
    pub local_min: i32,
    pub lang: Lang,
}

impl Now {
    pub fn read(utc: &str, local: &str, lang: Option<&str>) -> Result<Now> {
        let bad = || Error::bad_request("ctx needs utc as 2026-12-31T23:59:59Z and local as 2026-12-31T23:59");
        let secs = instant_secs(utc).ok_or_else(bad)?;
        if local.len() != 16 || !local.is_ascii() || local.as_bytes()[10] != b'T' {
            return Err(bad());
        }
        Ok(Now {
            utc: utc.to_string(),
            secs,
            local_day: parse(&local[..10]).ok_or_else(bad)?,
            local_min: clock(local, 11).ok_or_else(bad)?,
            lang: if lang == Some("de") { Lang::De } else { Lang::En },
        })
    }

    /// The diary day: the wall clock moved back by the start of the day.
    pub fn diary_day(&self, day_start_min: i32) -> Day {
        self.local_day - i32::from(self.local_min < day_start_min)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trips() {
        assert_eq!(parse("1970-01-01"), Some(0));
        assert_eq!(weekday(0), 3);
        assert_eq!(weekday(parse("2026-12-18").unwrap()), 4);
        for d in (-200_000..200_000).step_by(37) {
            assert_eq!(parse(&text(d)), Some(d));
        }
        assert_eq!(parse("2026-02-29"), None);
        assert_eq!(parse("2028-02-29").map(text).as_deref(), Some("2028-02-29"));
        assert_eq!(parse("2026-1-1"), None);
        let s = "2026-12-18T09:08:07Z";
        assert_eq!(instant_text(instant_secs(s).unwrap()), s);
    }
}
