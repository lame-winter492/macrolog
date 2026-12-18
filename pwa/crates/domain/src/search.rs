//! Food search (§4.11): umlauts, plurals, German compounds and typos. Your own foods and the
//! food table score words the same way; the table folds its words once, when it is loaded.

use std::ops::Range;

/// One word of a folded text: umlauts written out (ä is "ae") and reduced (ä is "a"). The two
/// are the same range where there is no umlaut.
#[derive(Clone, Debug)]
pub struct Span {
    full: Range<u32>,
    short: Range<u32>,
}

/// A text in lower case without accents, cut into words.
#[derive(Clone, Debug, Default)]
pub struct Folded {
    buf: String,
    pub words: Vec<Span>,
}

fn cut<'a>(buf: &'a str, r: &Range<u32>) -> &'a str {
    &buf[r.start as usize..r.end as usize]
}

fn plain(c: char) -> Option<&'static str> {
    Some(match c {
        'à' | 'á' | 'â' | 'ã' | 'å' | 'ā' | 'ă' | 'ą' => "a",
        'æ' => "ae",
        'ç' | 'ć' | 'ĉ' | 'ċ' | 'č' => "c",
        'ď' | 'đ' | 'ð' => "d",
        'è' | 'é' | 'ê' | 'ë' | 'ē' | 'ĕ' | 'ė' | 'ę' | 'ě' => "e",
        'ĝ' | 'ğ' | 'ġ' | 'ģ' => "g",
        'ĥ' | 'ħ' => "h",
        'ì' | 'í' | 'î' | 'ï' | 'ĩ' | 'ī' | 'ĭ' | 'į' | 'ı' => "i",
        'ĵ' => "j",
        'ķ' => "k",
        'ĺ' | 'ļ' | 'ľ' | 'ŀ' | 'ł' => "l",
        'ñ' | 'ń' | 'ņ' | 'ň' => "n",
        'ò' | 'ó' | 'ô' | 'õ' | 'ø' | 'ō' | 'ŏ' | 'ő' => "o",
        'œ' => "oe",
        'ŕ' | 'ŗ' | 'ř' => "r",
        'ś' | 'ŝ' | 'ş' | 'š' | 'ș' => "s",
        'ţ' | 'ť' | 'ŧ' | 'ț' => "t",
        'ù' | 'ú' | 'û' | 'ũ' | 'ū' | 'ŭ' | 'ů' | 'ű' | 'ų' => "u",
        'ŵ' => "w",
        'ý' | 'ÿ' | 'ŷ' => "y",
        'ź' | 'ż' | 'ž' => "z",
        'ß' => "ss",
        _ => return None,
    })
}

impl Folded {
    pub fn new(text: &str) -> Folded {
        let mut f = Folded::default();
        f.push(text);
        f
    }

    /// Adds the words of another text. Gives their place in `words`.
    pub fn push(&mut self, text: &str) -> Range<u32> {
        let first = self.words.len() as u32;
        let buf = &mut self.buf;
        let mut start = buf.len();
        // The reduced form, only kept while it differs.
        let mut short = String::new();
        let mut differs = false;
        let words = &mut self.words;
        let mut flush = |buf: &mut String, start: &mut usize, short: &mut String, differs: &mut bool| {
            if buf.len() > *start {
                let full = *start as u32..buf.len() as u32;
                let reduced = if *differs {
                    buf.push_str(short);
                    full.end..buf.len() as u32
                } else {
                    full.clone()
                };
                words.push(Span { full, short: reduced });
            }
            *start = buf.len();
            short.clear();
            *differs = false;
        };
        for c in text.chars() {
            if c.is_ascii() {
                if c.is_ascii_alphanumeric() {
                    buf.push(c.to_ascii_lowercase());
                    short.push(c.to_ascii_lowercase());
                } else {
                    flush(buf, &mut start, &mut short, &mut differs);
                }
                continue;
            }
            for c in c.to_lowercase() {
                let umlaut = match c {
                    'ä' => "a",
                    'ö' => "o",
                    'ü' => "u",
                    _ => "",
                };
                // A separate diaeresis turns the a, o or u before it into an umlaut.
                if c == '\u{308}' && short.ends_with(['a', 'o', 'u']) {
                    buf.push('e');
                    differs = true;
                } else if ('\u{300}'..='\u{36f}').contains(&c) {
                    // Any other separate accent is dropped.
                } else if !umlaut.is_empty() {
                    buf.push_str(umlaut);
                    buf.push('e');
                    short.push_str(umlaut);
                    differs = true;
                } else if let Some(p) = plain(c) {
                    buf.push_str(p);
                    short.push_str(p);
                } else if c.is_alphanumeric() {
                    buf.push(c);
                    short.push(c);
                } else {
                    flush(buf, &mut start, &mut short, &mut differs);
                }
            }
        }
        flush(buf, &mut start, &mut short, &mut differs);
        first..self.words.len() as u32
    }

    pub fn word(&self, i: usize) -> &str {
        cut(&self.buf, &self.words[i].full)
    }

    /// Whether both texts have the same words.
    pub fn same_as(&self, o: &Folded) -> bool {
        self.words.len() == o.words.len()
            && (0..self.words.len()).all(|i| self.word(i) == o.word(i))
    }

    pub fn has_word(&self, w: &str) -> bool {
        (0..self.words.len()).any(|i| self.word(i) == w)
    }
}

/// Whether the edit distance (a swap of two neighbours counts 1) is at most `max`.
fn within(a: &[char], b: &[char], max: usize) -> bool {
    if a.len().abs_diff(b.len()) > max {
        return false;
    }
    let w = b.len() + 1;
    let mut before = vec![0; w];
    let mut prev: Vec<usize> = (0..w).collect();
    let mut cur = vec![0; w];
    for i in 1..=a.len() {
        cur[0] = i;
        let mut least = i;
        for j in 1..w {
            let same = a[i - 1] == b[j - 1];
            let mut d = (prev[j - 1] + usize::from(!same))
                .min(prev[j] + 1)
                .min(cur[j - 1] + 1);
            if i > 1 && j > 1 && a[i - 1] == b[j - 2] && a[i - 2] == b[j - 1] {
                d = d.min(before[j - 2] + 1);
            }
            cur[j] = d;
            least = least.min(d);
        }
        if least > max {
            return false;
        }
        std::mem::swap(&mut before, &mut prev);
        std::mem::swap(&mut prev, &mut cur);
    }
    prev[w - 1] <= max
}

/// A word without one ending, 4 letters must stay. True: it ended in -ies, so a y belongs there.
fn stem(w: &str) -> (&str, bool) {
    if let Some(base) = w.strip_suffix("ies").filter(|b| b.len() >= 3) {
        return (base, true);
    }
    let base = ["en", "er", "es", "n", "e", "s"]
        .iter()
        .find_map(|e| w.strip_suffix(e).filter(|b| b.len() >= 4));
    (base.unwrap_or(w), false)
}

fn same_stem(a: (&str, bool), b: (&str, bool)) -> bool {
    match (a.1, b.1) {
        (true, false) => b.0.strip_suffix('y') == Some(a.0),
        (false, true) => a.0.strip_suffix('y') == Some(b.0),
        _ => a.0 == b.0,
    }
}

/// Whether `word` is made of several of these food words, with an s, n, en or es between them.
fn splits_into(word: &str, parts: &[&str], first: bool) -> bool {
    parts.iter().any(|p| {
        let Some(rest) = word.strip_prefix(p) else {
            return false;
        };
        if rest.is_empty() {
            return !first;
        }
        ["", "s", "n", "en", "es"].iter().any(|link| {
            rest.strip_prefix(link)
                .is_some_and(|r| !r.is_empty() && splits_into(r, parts, false))
        })
    })
}

/// How well one field of a food matches.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Match {
    /// Average word score, 0 to 100.
    pub score: f64,
    /// The field says what the query says and nothing else.
    pub whole: bool,
    /// The first word of the field is in the query.
    pub first: bool,
}

/// A query, prepared once for many foods.
pub struct Query {
    folded: Folded,
    /// Letters of both forms of each word.
    letters: Vec<[Vec<char>; 2]>,
    /// For names without letters or digits, such as an emoji.
    raw: String,
}

impl Query {
    pub fn new(text: &str) -> Query {
        let folded = Folded::new(text);
        let letters = folded.words.iter().map(|w| {
            let of = |r| cut(&folded.buf, r).chars().collect();
            [of(&w.full), if w.short == w.full { vec![] } else { of(&w.short) }]
        });
        Query {
            letters: letters.collect(),
            raw: text.trim().to_lowercase(),
            folded,
        }
    }

    pub fn is_empty(&self) -> bool {
        self.raw.is_empty()
    }

    /// Whether there is anything to compare word by word.
    pub fn has_words(&self) -> bool {
        !self.folded.words.is_empty()
    }

    /// For queries without letters or digits.
    pub fn in_text(&self, name: &str) -> bool {
        name.to_lowercase().contains(&self.raw)
    }

    /// `None` when a word of the query isn't in the field.
    pub fn score(&self, text: &Folded, field: Range<u32>) -> Option<Match> {
        let words = &text.words[field.start as usize..field.end as usize];
        if words.is_empty() || !self.has_words() {
            return None;
        }
        let mut sum = 0;
        for i in 0..self.letters.len() {
            match self.word_score(i, &text.buf, words) {
                0 => return None,
                s => sum += s,
            }
        }
        let score = f64::from(sum) / self.letters.len() as f64;
        Some(Match {
            score,
            whole: score >= 95.0 && words.len() == self.letters.len(),
            first: (0..self.letters.len())
                .any(|i| self.word_score(i, &text.buf, &words[..1]) >= 95),
        })
    }

    fn word_score(&self, i: usize, buf: &str, food: &[Span]) -> u32 {
        let q = &self.folded.words[i];
        let mut forms = [cut(&self.folded.buf, &q.full), cut(&self.folded.buf, &q.short)];
        let forms: &mut [&str] = if q.full == q.short { &mut forms[..1] } else { &mut forms };
        let stems = [stem(forms[0]), stem(forms[forms.len() - 1])];
        let long = self.letters[i][0].len() >= 3;
        let mut best = 0;
        for w in food {
            let (full, short) = (cut(buf, &w.full), cut(buf, &w.short));
            for (n, f) in [full, short].into_iter().enumerate() {
                if n == 1 && w.full == w.short {
                    break;
                }
                for (q, q_stem) in forms.iter().zip(&stems) {
                    if f == *q {
                        return 100;
                    }
                    let s = if same_stem(stem(f), *q_stem) {
                        95
                    } else if f.starts_with(q) {
                        80
                    } else if long && f.contains(q) {
                        60
                    } else {
                        0
                    };
                    best = best.max(s);
                }
            }
        }
        if best > 0 {
            return best;
        }
        if food.len() > 1 && long {
            let parts = |short: bool| -> Vec<&str> {
                food.iter()
                    .map(|w| cut(buf, if short { &w.short } else { &w.full }))
                    .filter(|p| p.len() >= 3 && p.chars().count() >= 3)
                    .collect()
            };
            let umlauts = food.iter().any(|w| w.full != w.short);
            if forms.iter().any(|q| {
                splits_into(q, &parts(false), true) || (umlauts && splits_into(q, &parts(true), true))
            }) {
                return 55;
            }
        }
        let typo = |q: &Vec<char>| {
            let max = match q.len() {
                0..=3 => return false,
                4..=7 => 1,
                _ => 2,
            };
            food.iter().any(|w| {
                let close = |f: &str| {
                    if f.len() + max < q.len() {
                        return false;
                    }
                    // A longer word is cut, so half a word with a typo is found too.
                    let mut f: Vec<char> = f.chars().take(q.len() + max + 1).collect();
                    within(q, &f, max) || (f.len() > q.len() + 1 && {
                        f.truncate(q.len() + 1);
                        within(q, &f, max)
                    })
                };
                close(cut(buf, &w.full)) || (w.full != w.short && close(cut(buf, &w.short)))
            })
        };
        if self.letters[i].iter().any(typo) {
            40
        } else {
            0
        }
    }
}

/// Steps for sorting by score: the word itself, its start, inside a word, similar.
pub fn step(score: f64) -> u8 {
    if score >= 95.0 {
        0
    } else if score >= 80.0 {
        1
    } else if score >= 55.0 {
        2
    } else {
        3
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn score(q: &str, food: &str) -> f64 {
        let f = Folded::new(food);
        let all = 0..f.words.len() as u32;
        Query::new(q).score(&f, all).map_or(0.0, |m| m.score)
    }

    #[test]
    fn folding() {
        let f = Folded::new("Müsli, Crème-brûlée Groß u\u{308}ber ÄÖ 3,5%");
        let words: Vec<_> = (0..f.words.len()).map(|i| f.word(i)).collect();
        assert_eq!(words, ["muesli", "creme", "brulee", "gross", "ueber", "aeoe", "3", "5"]);
        assert!(Folded::new("🍕 !").words.is_empty());
        assert_eq!(Folded::new("خبز أسمر").words.len(), 2);
    }

    #[test]
    fn word_scores() {
        assert_eq!(score("brot", "Brot"), 100.0);
        assert_eq!(score("Nudel", "Nudeln"), 95.0);
        assert_eq!(score("berries", "Berry"), 95.0);
        assert_eq!(score("voll", "Vollkornbrot"), 80.0);
        assert_eq!(score("brot", "Vollkornbrot"), 60.0);
        assert_eq!(score("vollkornbrot", "Brot, Vollkorn"), 55.0);
        assert_eq!(score("haferflocken", "Hafer Flocken"), 55.0);
        assert_eq!(score("hafreflocken", "Haferflocken"), 40.0);
        assert_eq!(score("bannae", "Banane"), 40.0);
        assert_eq!(score("ei", "Reis"), 0.0);
        assert_eq!(score("musli", "Müsli"), 100.0);
        assert_eq!(score("muesli", "Müsli"), 100.0);
        assert_eq!(score("müsli", "Musli"), 100.0);
        assert_eq!(score("skyr arla", "Arla Skyr natur"), 100.0);
        assert_eq!(score("skyr lidl", "Arla Skyr natur"), 0.0);
    }
}
