//! Sorting without a copy of the sort for every type. The standard one costs 3 KB of wasm for
//! each type it's used with, which adds up in a download of 340.

use std::cmp::Ordering;
use std::collections::BTreeMap;

/// Like `Vec::sort_by`.
pub fn sort_by<T>(v: &mut Vec<T>, compare: impl Fn(&T, &T) -> Ordering) {
    let mut order: Vec<usize> = (0..v.len()).collect();
    sort_numbers(&mut order, &|a, b| compare(&v[a], &v[b]));
    let mut old: Vec<Option<T>> = v.drain(..).map(Some).collect();
    v.extend(order.into_iter().filter_map(|i| old[i].take()));
}

/// Like `Vec::sort_by_key`.
pub fn sort_by_key<T, K: Ord>(v: &mut Vec<T>, key: impl Fn(&T) -> K) {
    sort_by(v, |a, b| key(a).cmp(&key(b)));
}

#[inline(never)]
fn sort_numbers(v: &mut [usize], compare: &dyn Fn(usize, usize) -> Ordering) {
    v.sort_by(|a, b| compare(*a, *b));
}

/// Like collecting into a map, which would sort first.
pub fn map<V>(pairs: impl Iterator<Item = (i64, V)>) -> BTreeMap<i64, V> {
    let mut out = BTreeMap::new();
    for (k, v) in pairs {
        out.insert(k, v);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sorts_and_keeps_ties_in_order() {
        let mut v: Vec<(i32, String)> = (0..500).map(|i| (i * 7919 % 10, i.to_string())).collect();
        let mut expected = v.clone();
        expected.sort_by_key(|x| x.0);
        sort_by_key(&mut v, |x| x.0);
        assert_eq!(v, expected);
        sort_by(&mut Vec::<i32>::new(), |a, b| a.cmp(b));
    }
}
