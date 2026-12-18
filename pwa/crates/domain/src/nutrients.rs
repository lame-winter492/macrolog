//! One set of nutrient values, its sums and how complete they are.

use crate::units;
use serde::de::{self, MapAccess, Visitor};
use serde::ser::SerializeMap;
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use std::fmt;
use std::ops::{Index, IndexMut};

macro_rules! nutrients {
    ($($name:ident = $key:literal),* $(,)?) => {
        #[derive(Clone, Copy, PartialEq, Eq, Debug)]
        #[repr(usize)]
        pub enum N { $($name),* }
        impl N {
            pub const ALL: &'static [N] = &[$(N::$name),*];
            pub fn key(self) -> &'static str { match self { $(N::$name => $key),* } }
            pub fn parse(s: &str) -> Option<N> { match s { $($key => Some(N::$name),)* _ => None } }
        }
        const COUNT: usize = [$($key),*].len();
    };
}

nutrients! {
    Kcal = "kcal", Kj = "kj", Protein = "protein_g", Carbs = "carbs_g", Sugars = "sugars_g",
    AddedSugars = "added_sugars_g", Fat = "fat_g", Saturated = "saturated_g", Fibre = "fibre_g",
    Polyols = "polyols_g", Erythritol = "erythritol_g", Alcohol = "alcohol_g",
    OrganicAcids = "organic_acids_g", Sodium = "sodium_mg", Salt = "salt_g",
    VitaminA = "vitamin_a_ug_rae", VitaminC = "vitamin_c_mg", VitaminD = "vitamin_d_ug",
    VitaminE = "vitamin_e_mg", VitaminB12 = "vitamin_b12_ug", Niacin = "niacin_mg_ne",
    Folate = "folate_ug_dfe", Calcium = "calcium_mg", Iron = "iron_mg", Magnesium = "magnesium_mg",
    Potassium = "potassium_mg", Zinc = "zinc_mg", Iodine = "iodine_ug",
}

/// `None` is unknown, never 0. Salt always follows sodium, which is the stored value.
#[derive(Clone, Copy, PartialEq, Debug, Default)]
pub struct Nutrients([Option<f64>; COUNT]);

impl Index<N> for Nutrients {
    type Output = Option<f64>;
    fn index(&self, n: N) -> &Option<f64> {
        &self.0[n as usize]
    }
}
impl IndexMut<N> for Nutrients {
    fn index_mut(&mut self, n: N) -> &mut Option<f64> {
        &mut self.0[n as usize]
    }
}

impl Nutrients {
    pub fn of(values: &[(N, f64)]) -> Nutrients {
        let mut out = Nutrients::default();
        for (n, v) in values {
            out[*n] = Some(*v);
        }
        out.sync_salt();
        out
    }

    /// The energy value; 0 only for drafts that don't have one yet.
    pub fn kcal(&self) -> f64 {
        self[N::Kcal].unwrap_or(0.0)
    }

    pub fn scale(&self, f: f64) -> Nutrients {
        Nutrients(self.0.map(|v| v.map(|x| x * f)))
    }

    /// Salt given on input wins over sodium; after that salt is worked out from sodium.
    pub fn sync_salt(&mut self) {
        if let Some(salt) = self[N::Salt] {
            let from_salt = units::sodium_mg_from_salt_g(salt);
            // Both given and equal: keep the exact stored sodium.
            if !self[N::Sodium].is_some_and(|s| close(s, from_salt)) {
                self[N::Sodium] = Some(from_salt);
            }
        }
        self[N::Salt] = self[N::Sodium].map(units::salt_g_from_sodium_mg);
    }

    pub fn same_as(&self, o: &Nutrients) -> bool {
        self.0.iter().zip(&o.0).all(|(a, b)| match (a, b) {
            (Some(a), Some(b)) => close(*a, *b),
            (None, None) => true,
            _ => false,
        })
    }

    /// Adds ingredient by ingredient: unknown in one means unknown in the sum.
    pub fn sum_strict<'a>(parts: impl IntoIterator<Item = &'a Nutrients>) -> Nutrients {
        let mut out = Nutrients([Some(0.0); COUNT]);
        for p in parts {
            for (o, v) in out.0.iter_mut().zip(&p.0) {
                *o = o.zip(*v).map(|(a, b)| a + b);
            }
        }
        out
    }
}

/// Equal apart from floating-point noise.
pub fn close(a: f64, b: f64) -> bool {
    (a - b).abs() <= 1e-9 * a.abs().max(b.abs()).max(1.0)
}

impl Serialize for Nutrients {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        let mut m = s.serialize_map(Some(COUNT))?;
        for n in N::ALL {
            m.serialize_entry(n.key(), &self[*n])?;
        }
        m.end()
    }
}

/// How records keep nutrients: only what is known, and sodium without salt.
pub mod compact {
    use super::*;
    pub fn serialize<S: Serializer>(v: &Nutrients, s: S) -> Result<S::Ok, S::Error> {
        let mut m = s.serialize_map(None)?;
        for n in N::ALL {
            if let (Some(x), true) = (v[*n], *n != N::Salt) {
                m.serialize_entry(n.key(), &x)?;
            }
        }
        m.end()
    }
    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<Nutrients, D::Error> {
        Nutrients::deserialize(d)
    }
}

impl<'de> Deserialize<'de> for Nutrients {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Nutrients, D::Error> {
        struct V;
        impl<'de> Visitor<'de> for V {
            type Value = Nutrients;
            fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
                f.write_str("nutrient values")
            }
            fn visit_map<A: MapAccess<'de>>(self, mut m: A) -> Result<Nutrients, A::Error> {
                let mut out = Nutrients::default();
                while let Some(k) = m.next_key::<std::borrow::Cow<str>>()? {
                    let n = N::parse(&k)
                        .ok_or_else(|| de::Error::custom(format!("unknown nutrient {k}")))?;
                    out[n] = m.next_value()?;
                }
                out.sync_salt();
                Ok(out)
            }
        }
        d.deserialize_map(V)
    }
}

/// A sum over entries and how many of them had a value.
#[derive(Serialize, Clone, Copy, Debug, PartialEq)]
pub struct Total {
    pub value: Option<f64>,
    pub known: usize,
    pub of: usize,
}

#[derive(Clone, Debug)]
pub struct Totals([Total; COUNT]);

impl Index<N> for Totals {
    type Output = Total;
    fn index(&self, n: N) -> &Total {
        &self.0[n as usize]
    }
}

impl Totals {
    pub fn of<'a>(entries: impl IntoIterator<Item = &'a Nutrients>) -> Totals {
        let mut sum = [0.0; COUNT];
        let mut known = [0; COUNT];
        let mut of = 0;
        for e in entries {
            of += 1;
            for n in N::ALL {
                // kJ is never missing in a total: it falls back to kcal × 4.184.
                let v = if *n == N::Kj {
                    e[N::Kj].or(e[N::Kcal].map(units::kj_from_kcal))
                } else {
                    e[*n]
                };
                if let Some(v) = v {
                    sum[*n as usize] += v;
                    known[*n as usize] += 1;
                }
            }
        }
        Totals(std::array::from_fn(|i| Total {
            value: (known[i] > 0 || of == 0).then_some(sum[i]),
            known: known[i],
            of,
        }))
    }
}

impl Serialize for Totals {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        let mut m = s.serialize_map(Some(COUNT))?;
        for n in N::ALL {
            m.serialize_entry(n.key(), &self[*n])?;
        }
        m.end()
    }
}
