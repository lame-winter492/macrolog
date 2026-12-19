//! A small offline shelf with sources tied to the exact package GTIN.
use crate::codes::{self, Code};
use crate::model::*;
use crate::nutrients::{Nutrients, N};
use crate::search::{Folded, Query};
use crate::units;

pub(super) struct Product {
    code: &'static str,
    name: &'static str,
    aliases: &'static str,
    pub source: &'static str,
    // Per 100 g: kcal, kJ, fat, saturated, carbs, sugars, fibre, protein, salt.
    label: [f64; 9],
}

const PRODUCTS: &[Product] = &[
    Product {
        code: "8076809513746",
        name: "Pesto alla Genovese (190 g)",
        aliases: "gruen gruenes basil pesto basilikum",
        source: "https://dokumente.kastner.at/lmiv/kastner/319305.pdf#page=1",
        label: [492., 2030., 47., 5.3, 11., 5., 3., 4.7, 3.2],
    },
    Product {
        code: "8076809523547",
        name: "Pesto Rosso (200 g)",
        aliases: "rot rotes tomaten tomato red",
        source: "https://germanfoodcorner.de/barilla-pesto-rosso-200g-3275-4685",
        label: [324., 1341., 28., 3.7, 13.2, 7.5, 2., 3.8, 3.],
    },
    Product {
        code: "8076809580724",
        name: "Pesto alla Genovese Senza Aglio (190 g)",
        aliases: "basil basilikum ohne knoblauch garlic free",
        source: "https://produkte.globus.de/essig-oel-gewuerze-sossen/sossen-gewuerze/sossen-bindemittel/8076809580724/pesto-genovese-ohne-knoblauch",
        label: [492., 2030., 47., 5.3, 11., 5., 3., 4.7, 3.2],
    },
    Product {
        code: "8076809581868",
        name: "Pesto Basilico e Pistacchio (190 g)",
        aliases: "basil basilikum pistazie pistazien pistachio",
        // GTIN independently matched to the manufacturer's EU label:
        // https://www.carrefour.it/p/barilla-pesto-basilico-e-pistacchio-condimento-e-sugo-per-pasta-190-g/8076809581868.html
        source: "https://www.barilla.com/de-de/produkte/pesto/pesto/pesto-basilico-und-pistacchio",
        label: [477., 1968., 44., 4.2, 13., 5., 8.1, 3.2, 2.9],
    },
];

impl Product {
    pub fn draft(&self) -> FoodDraft {
        let [kcal, kj, fat, saturated, carbs, sugars, fibre, protein, salt] = self.label;
        let mut nutrients = Nutrients::default();
        for (n, value) in [
            (N::Kcal, kcal),
            (N::Kj, kj),
            (N::Fat, fat),
            (N::Saturated, saturated),
            (N::Carbs, carbs),
            (N::Sugars, sugars),
            (N::Fibre, fibre),
            (N::Protein, protein),
            (N::Sodium, units::sodium_mg_from_salt_g(salt)),
        ] {
            nutrients[n] = Some(value);
        }
        nutrients.sync_salt();
        FoodDraft {
            id: None,
            name: self.name.into(),
            brand: Some("Barilla".into()),
            code: Some(codes::normalise(self.code)),
            source: FoodSource::Import,
            verified: false,
            prep: None,
            basis: Basis::Per100,
            measure: Measure::G,
            serving_size: None,
            serving_label: None,
            density_g_per_ml: None,
            portions: vec![],
            carb_basis: CarbBasis::Eu,
            nutrients,
        }
    }
}

pub(super) fn by_code(code: &str) -> Option<&'static Product> {
    PRODUCTS.iter().find(|p| codes::off_form(code) == p.code)
}

pub(super) fn search(text: &str) -> Vec<&'static Product> {
    if let Code::Product(code) = codes::read(text, None) {
        return by_code(&code).into_iter().collect();
    }
    let q = Query::new(text);
    let mut ranked: Vec<_> = PRODUCTS
        .iter()
        .filter_map(|product| {
            let mut terms = Folded::default();
            let field = terms.push(&format!("Barilla {} {}", product.name, product.aliases));
            Some((q.score(&terms, field)?.score, product))
        })
        .collect();
    ranked.sort_by(|a, b| b.0.total_cmp(&a.0));
    ranked.into_iter().map(|(_, p)| p).take(16).collect()
}
