//! Barcodes (§4.14): one product, one code.

#[derive(Clone, Debug, PartialEq)]
pub enum Code {
    /// A product code with a valid check digit, as 14 digits.
    Product(String),
    /// An in-store number, as 14 digits. Never looked up.
    Restricted(String),
    /// Product length, wrong check digit, as 14 digits.
    Invalid(String),
    /// Any other text.
    Custom(String),
}

fn check_digit_ok(digits: &str) -> bool {
    let sum: u32 = digits
        .bytes()
        .rev()
        .enumerate()
        .map(|(i, b)| u32::from(b - b'0') * if i % 2 == 1 { 3 } else { 1 })
        .sum();
    sum.is_multiple_of(10)
}

/// UPC-E (8 digits, number system 0 or 1) as the 12 digits of its UPC-A form.
fn expand_upc_e(d: &str) -> Option<String> {
    if d.len() != 8 || !(d.starts_with('0') || d.starts_with('1')) {
        return None;
    }
    let body = match &d[6..7] {
        "0" | "1" | "2" => format!("{}{}0000{}", &d[1..3], &d[6..7], &d[3..6]),
        "3" => format!("{}00000{}", &d[1..4], &d[4..6]),
        "4" => format!("{}00000{}", &d[1..5], &d[5..6]),
        _ => format!("{}0000{}", &d[1..6], &d[6..7]),
    };
    Some(format!("{}{body}{}", &d[..1], &d[7..]))
}

/// `format` is the scanner's name for the code type.
pub fn read(text: &str, format: Option<&str>) -> Code {
    let text = text.trim();
    let compact: String = text.split_whitespace().collect();
    if !compact.bytes().all(|b| b.is_ascii_digit()) || !matches!(compact.len(), 8 | 12 | 13 | 14) {
        return Code::Custom(text.to_string());
    }
    let says_upc_e = format.is_some_and(|f| f.eq_ignore_ascii_case("UPC_E"));
    let upc_e = expand_upc_e(&compact).filter(|x| check_digit_ok(x));
    let digits = match upc_e {
        Some(x) if says_upc_e || !check_digit_ok(&compact) => x,
        _ => compact,
    };
    let full = format!("{digits:0>14}");
    // In-store: the 13-digit form starts with 20 to 29 or with 02, or 8 digits start with 2.
    if full.starts_with("02")
        || full.starts_with("002")
        || (digits.len() == 8 && digits.starts_with('2'))
    {
        Code::Restricted(full)
    } else if check_digit_ok(&full) {
        Code::Product(full)
    } else {
        Code::Invalid(full)
    }
}

/// How a food keeps a code: 14 digits for product codes, anything else as written.
pub fn normalise(text: &str) -> String {
    match read(text, None) {
        Code::Product(c) => c,
        _ => text.trim().to_string(),
    }
}

/// The form Open Food Facts uses: EAN-8 as 8 digits, EAN-13 and UPC-A as 13.
pub fn off_form(full: &str) -> &str {
    full.strip_prefix("000000").or_else(|| full.strip_prefix('0')).unwrap_or(full)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kinds() {
        let product = |s: &str| Code::Product(s.into());
        assert_eq!(read("4006381333931", None), product("04006381333931"));
        assert_eq!(read("4 006381 333931", None), product("04006381333931"));
        assert_eq!(read("96385074", None), product("00000096385074"));
        assert_eq!(off_form("00000096385074"), "96385074");
        assert_eq!(off_form("04006381333931"), "4006381333931");
        assert!(matches!(read("20123456", None), Code::Restricted(_)));
        // A 12-digit US in-store number starts with 2, so 02 once padded.
        assert!(matches!(read("212345678901", None), Code::Restricted(_)));
        for s in ["my oats", "123", "grün", "", "٤٠٠٦٣٨١٣"] {
            assert_eq!(read(s, None), Code::Custom(s.into()));
        }
    }
}
