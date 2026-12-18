//! Your own foods and the food table: lists, search, checks and saving (§4.7, §4.11, §4.17).

use super::*;
use crate::codes::{self, Code};
use crate::energy::{available, EnergyShare};
use crate::error::gate;
use crate::food_check::{self, FoodCheck};
use crate::nutrients::{close, Nutrients, N};
use crate::parse::{self, Piece, Word};
use crate::search::{step, Folded, Query};
use crate::table::{BLS_FOODS, USDA_FOODS};
use crate::units::{self, values_for};
use std::cmp::Reverse;

#[derive(Deserialize, Clone, Copy, Default, PartialEq)]
#[serde(rename_all = "snake_case")]
pub(super) enum FoodFilter {
    #[default]
    All,
    Favourites,
    Recipes,
}

#[derive(Deserialize)]
struct SearchArgs {
    query: String,
    filter: Option<FoodFilter>,
    limit: Option<usize>,
    offset: Option<usize>,
}

#[derive(Deserialize)]
struct SaveArgs {
    food: FoodDraft,
    #[serde(default)]
    confirm: Vec<WarningCode>,
}

/// How a food was used: newest entry, and entries in the last 90 days.
#[derive(Default, Clone, Copy)]
struct Use {
    last: i64,
    recent: usize,
}

pub(super) struct Found {
    pub food: Rc<Rec<Food>>,
    score: f64,
}

fn page<T>(all: &[T], offset: Option<usize>, limit: usize) -> &[T] {
    let start = offset.unwrap_or(0).min(all.len());
    &all[start..(start + limit).min(all.len())]
}

impl<S: Store> E<'_, S> {
    // ---- output ----

    pub(super) fn foods_out(&self, foods: &[Rc<Rec<Food>>]) -> Result<Value> {
        if foods.is_empty() {
            return Ok(json!([]));
        }
        let mut last: BTreeMap<i64, i64> = order::map(foods.iter().map(|f| (f.id, 0)));
        for (id, k) in self.s.keys(Table::Entry)? {
            if let Some(l) = k[2].int().and_then(|f| last.get_mut(&f)) {
                *l = id;
            }
        }
        foods.iter().map(|f| self.food_with_last(f, last[&f.id])).collect()
    }

    pub(super) fn food_out(&self, f: &Rec<Food>) -> Result<Value> {
        let entries = self.s.list(Table::Entry, &Filter::Is("food_id", f.id.into()))?;
        self.food_with_last(f, entries.last().map_or(0, |e| e.id))
    }

    /// `last_entry`: id of the newest entry with this food, or 0.
    fn food_with_last(&self, r: &Rec<Food>, last_entry: i64) -> Result<Value> {
        let f = &r.v;
        let h = self.set.household;
        let last = match last_entry {
            0 => None,
            id => self.get::<Entry>(id)?.v.amount,
        };
        let portion = f.portions.first().map(|p| Amount::portion(1.0, p.id));
        let hundred = match (f.measure, f.liquid) {
            (Measure::Ml, _) | (_, Some(Liquid::Drink)) => Unit::Ml,
            _ => Unit::G,
        };
        let options = [
            last,
            Some(Amount::new(1.0, Unit::Serving)),
            portion.filter(|_| f.table_ref.is_some()),
            Some(Amount::new(100.0, hundred)),
        ];
        let suggested = options.into_iter().flatten().find_map(|a| {
            let (nutrients, _) = values_for(f, r.id, &a, h).ok()?;
            let label = f.amount_label(&a);
            Some(json!({ "amount": a, "amount_label": label, "nutrients": nutrients }))
        });
        let (name, alt_name, name_lang) = match &f.names {
            Some(n) => n.show(self.now.lang),
            None => (f.name.as_str(), None, None),
        };
        Ok(json!({
            "id": r.id,
            "uid": r.uid,
            "saved": r.id > 0,
            "ref": f.table_ref,
            "name": name,
            "alt_name": alt_name,
            "name_lang": name_lang,
            "portions_source": f.portions_source,
            "brand": f.brand,
            "code": f.code,
            "kind": f.kind,
            "source": f.source,
            "verified": f.verified,
            "prep": f.prep,
            "basis": f.basis,
            "measure": f.measure,
            "serving_size": f.serving_size,
            "serving_label": f.serving_label,
            "density_g_per_ml": f.density_g_per_ml,
            "portions": f.portions,
            "carb_basis": f.carb_basis,
            "nutrients": f.nutrients,
            "favourite": f.favourite,
            "archived": f.archived,
            "version": f.version,
            "share": EnergyShare::of(&available(&f.nutrients, f.carb_basis)),
            "units": units::units_of(f, h),
            "suggested": suggested,
            "accepted_warnings": f.accepted_warnings,
            "updated_at": r.updated_at,
        }))
    }

    // ---- search ----

    /// Best score of a food's fields. Every word must be in one field: name and brand, the
    /// name in the other language and brand, or one of the table's search words.
    fn score_food(&self, q: &Query, f: &Food) -> Option<f64> {
        let name = f.name_in(self.now.lang);
        if !q.has_words() {
            return q.in_text(name).then_some(100.0);
        }
        let mut text = Folded::default();
        let mut fields = Vec::new();
        let alt = f.names.as_ref().and_then(|n| n.show(self.now.lang).1);
        for name in std::iter::once(name).chain(alt) {
            let start = text.push(name).start;
            let end = f.brand.as_deref().map(|b| text.push(b).end);
            fields.push(start..end.unwrap_or(text.words.len() as u32));
        }
        // Words of ours only make sense as long as it still goes by the table's name.
        let id = f.table_ref.as_deref().filter(|_| f.names.is_some()).and_then(table::id_of_ref);
        if let (Some(id), Some(t)) = (id, self.h.table()) {
            fields.extend(t.words(id).map(|w| text.push(w)));
        }
        fields.into_iter().filter_map(|r| q.score(&text, r)).map(|m| m.score).reduce(f64::max)
    }

    /// Your foods that aren't hidden, in the order of §4.11.
    pub(super) fn find_foods(&self, query: &str, filter: FoodFilter) -> Result<Vec<Found>> {
        let since = date::text(self.today - 90);
        let mut uses: BTreeMap<i64, Use> = BTreeMap::new();
        for (id, k) in self.s.keys(Table::Entry)? {
            if let Some(food) = k[2].int() {
                let u = uses.entry(food).or_default();
                u.last = id;
                u.recent += usize::from(k[0].text() >= since.as_str());
            }
        }
        let q = Query::new(query);
        let code = codes::normalise(query);
        let mut hits = Vec::new();
        for f in self.list::<Food>(Filter::Is("archived", 0.into()))? {
            let wanted = match filter {
                FoodFilter::All => true,
                FoodFilter::Favourites => f.v.favourite,
                FoodFilter::Recipes => f.v.kind == FoodKind::Recipe,
            };
            if !wanted {
                continue;
            }
            let by_code = !code.is_empty() && f.v.code.as_ref() == Some(&code);
            let score = if q.is_empty() || by_code {
                Some(100.0)
            } else {
                self.score_food(&q, &f.v)
            };
            if let Some(score) = score {
                let name = f.v.name_in(self.now.lang).to_lowercase();
                let u = uses.get(&f.id).copied().unwrap_or_default();
                hits.push((name, u, Found { food: Rc::new(f), score }));
            }
        }
        if q.is_empty() {
            order::sort_by(&mut hits, |a, b| (Reverse(a.1.last), &a.0).cmp(&(Reverse(b.1.last), &b.0)));
        } else {
            let rank = |(_, u, h): &(String, Use, Found)| {
                let f = &h.food.v;
                // The best two steps are one here: what you use comes first.
                let step = step(h.score).max(1);
                (step, Reverse(u.recent), !f.favourite, !f.verified, f.brand.is_some())
            };
            order::sort_by(&mut hits, |a, b| rank(a).cmp(&rank(b)).then_with(|| a.0.cmp(&b.0)));
        }
        Ok(hits.into_iter().map(|h| h.2).collect())
    }

    pub(super) fn search_foods(&self, a: &Value) -> Result<Value> {
        let p: SearchArgs = args(a)?;
        let limit = p.limit.unwrap_or(50);
        if limit > 200 {
            return Err(Error::field("limit", FieldCode::OutOfRange));
        }
        let all = self.find_foods(&p.query, p.filter.unwrap_or_default())?;
        let items: Vec<_> = page(&all, p.offset, limit).iter().map(|f| f.food.clone()).collect();
        Ok(json!({ "items": self.foods_out(&items)?, "total": all.len() }))
    }

    /// Table foods you don't have yet.
    fn find_in_table(&self, query: &str) -> Result<Vec<table::Hit>> {
        let t = self.h.table().ok_or_else(table::unavailable)?;
        let q = Query::new(query);
        if !q.has_words() {
            return Ok(vec![]);
        }
        let mut owned = std::collections::BTreeSet::new();
        for (_, k) in self.s.keys(Table::Food)? {
            if k[1].int() == Some(0) {
                owned.extend(table::id_of_ref(k[2].text()));
            }
        }
        Ok(t.search(&q, self.now.lang, &|id| owned.contains(&id)))
    }

    pub(super) fn search_table(&self, a: &Value) -> Result<Value> {
        let p: SearchArgs = args(a)?;
        let limit = p.limit.unwrap_or(8);
        if limit > 50 {
            return Err(Error::field("limit", FieldCode::OutOfRange));
        }
        let all = self.find_in_table(&p.query)?;
        let mut items = Vec::new();
        for h in page(&all, p.offset, limit) {
            let food = self.food_with_last(&*self.food(h.id)?, 0)?;
            items.push(json!({ "food": food, "matched": h.matched }));
        }
        Ok(json!({ "items": items, "total": all.len() }))
    }

    pub(super) fn data_sources(&self) -> Value {
        json!([
            {
                "key": "bls",
                "title": "Bundeslebensmittelschlüssel (BLS)",
                "version": "4.0 (2025)",
                "citation": "Max Rubner-Institut: Bundeslebensmittelschlüssel (BLS), Version 4.0, Karlsruhe 2025",
                "url": "https://www.blsdb.de/",
                "license": "CC BY 4.0",
                "license_url": "https://creativecommons.org/licenses/by/4.0/",
                "foods": BLS_FOODS,
            },
            {
                "key": "usda",
                "title": "FoodData Central",
                "version": "SR Legacy (2018-04), FNDDS 2021-2023 (2024-10)",
                "citation": "U.S. Department of Agriculture, Agricultural Research Service: FoodData Central",
                "url": "https://fdc.nal.usda.gov/",
                "license": "CC0 1.0",
                "license_url": "https://creativecommons.org/publicdomain/zero/1.0/",
                "foods": USDA_FOODS,
            },
            {
                "key": "openfoodfacts",
                "title": "Open Food Facts",
                "version": null,
                "citation": "Open Food Facts contributors",
                "url": "https://world.openfoodfacts.org/",
                "license": "ODbL 1.0",
                "license_url": "https://opendatacommons.org/licenses/odbl/1-0/",
                "foods": null,
            },
        ])
    }

    // ---- text entry ----

    pub(super) fn parse_text(&self, a: &Value) -> Result<Value> {
        #[derive(Deserialize)]
        struct A {
            text: String,
        }
        let text = args::<A>(a)?.text;
        if text.chars().count() > 2_000 {
            return Err(Error::field("text", FieldCode::OutOfRange));
        }
        let own = self.list::<Food>(Filter::Is("archived", 0.into()))?;
        // A food of yours with these words, or one of the table that is called exactly this.
        let is_food = |t: &str, least: f64| {
            let q = Query::new(t);
            !q.is_empty()
                && (own.iter().any(|f| self.score_food(&q, &f.v).is_some_and(|s| s >= least))
                    || self.h.table().is_some_and(|t| t.has_exactly(&q)))
        };
        let mut items = Vec::new();
        for raw in parse::split(&text, &|t| is_food(t, 55.0)).into_iter().take(50) {
            let (mut amount, mut count, mut quick, mut matches) = (None, None, None, vec![]);
            match parse::read(&raw, &|t| is_food(t, 100.0)) {
                Piece::Quick(kcal) => quick = Some(kcal),
                Piece::Food { count: n, name } => {
                    matches = self.matches(&name)?;
                    if let Some((n, word)) = n {
                        let best = matches.first().map(|f: &Rc<Rec<Food>>| &f.v);
                        amount = amount_for(n, word, best);
                        count = amount.is_none().then_some(n);
                    }
                }
            }
            items.push(json!({
                "raw": raw,
                "amount": amount,
                "count": count,
                "quick_kcal": quick,
                "matches": self.foods_out(&matches)?,
            }));
        }
        Ok(Value::Array(items))
    }

    /// The best 5 of your foods and the table, yours first where both are as good.
    fn matches(&self, name: &str) -> Result<Vec<Rc<Rec<Food>>>> {
        if name.is_empty() {
            return Ok(vec![]);
        }
        let mut all = Vec::new();
        for f in self.find_foods(name, FoodFilter::All)?.into_iter().take(5) {
            all.push((step(f.score), f.food));
        }
        if self.h.table().is_some() {
            for h in self.find_in_table(name)?.into_iter().take(5) {
                all.push((step(h.score), self.food(h.id)?));
            }
        }
        order::sort_by_key(&mut all, |m| m.0);
        all.truncate(5);
        Ok(all.into_iter().map(|m| m.1).collect())
    }

    // ---- checks and saving ----

    /// Checks a draft and looks for a food that is the same already.
    pub(super) fn check_draft(&self, food: &Food, id: Option<i64>) -> Result<FoodCheck> {
        let mut check = food_check::check(food);
        let name = Folded::new(&food.name);
        if id.is_none() && !name.words.is_empty() {
            let brand = Folded::new(food.brand.as_deref().unwrap_or_default());
            let same = |f: &Rec<Food>| {
                let values = [N::Kcal, N::Protein, N::Carbs, N::Fat].iter().all(|k| {
                    match (f.v.nutrients[*k], food.nutrients[*k]) {
                        (Some(a), Some(b)) => (a - b).abs() < 0.05,
                        (a, b) => a == b,
                    }
                });
                values
                    && f.v.basis == food.basis
                    && name.same_as(&Folded::new(f.v.name_in(self.now.lang)))
                    && brand.same_as(&Folded::new(f.v.brand.as_deref().unwrap_or_default()))
            };
            let all = self.list::<Food>(Filter::Is("archived", 0.into()))?;
            if let Some(f) = all.iter().find(|f| same(f)) {
                check.warnings.push(Warning::new(
                    WarningCode::PossibleDuplicate,
                    Severity::Confirm,
                    &[("food_id", json!(f.id)), ("name", json!(f.v.name_in(self.now.lang)))],
                ));
            }
        }
        Ok(check)
    }

    pub(super) fn check_food(&self, a: &Value) -> Result<Value> {
        let mut p: SaveArgs = args(a)?;
        food_check::fill_kcal(&mut p.food.nutrients);
        Ok(json!(self.check_draft(&p.food.to_food(), p.food.id)?))
    }

    /// Your food that has this code and isn't hidden.
    pub(super) fn food_by_code(&self, code: &str) -> Result<Option<Rec<Food>>> {
        let found: Vec<Rec<Food>> = self.list(Filter::Is("code", code.into()))?;
        Ok(found.into_iter().find(|f| !f.v.archived))
    }

    fn check_code_free(&self, code: &str, id: Option<i64>) -> Result<()> {
        match self.food_by_code(code)?.filter(|f| Some(f.id) != id) {
            None => Ok(()),
            Some(f) => {
                let name = f.v.name_in(self.now.lang);
                let message = format!("\"{name}\" already has this code");
                Err(Error::new(crate::ErrorCode::CodeInUse, message).with_food(f.id, name))
            }
        }
    }

    pub(super) fn save_food(&mut self, a: &Value) -> Result<Value> {
        let p: SaveArgs = args(a)?;
        let d = p.food;
        let id = d.id.map(|id| self.own_id(id)).transpose()?;
        let old = id.map(|id| self.food(id)).transpose()?;
        if old.as_ref().is_some_and(|f| f.v.kind == FoodKind::Recipe) {
            // Recipes are saved with save_recipe, or they'd lose touch with their ingredients.
            return Err(Error::field("food.id", FieldCode::Invalid));
        }

        let mut c = Checks::default();
        let mut food = d.to_food();
        food.name = check_name(&d.name, "food.name", &mut c);
        food.brand = check_text(&d.brand, "food.brand", &mut c);
        food.serving_label = check_text(&d.serving_label, "food.serving_label", &mut c);
        if food.serving_size.is_some_and(|x| !(x > 0.0 && x <= Amount::MAX)) {
            c.fail("food.serving_size", FieldCode::OutOfRange);
        }
        if let Some(x) = food.density_g_per_ml {
            c.range("food.density_g_per_ml", x, 0.01, 25.0);
        }
        let old_code = old.as_ref().and_then(|f| f.v.code.clone());
        food.code = clean(&d.code);
        // A code that was accepted before (by an older version, say) stays as it is.
        if let Some(text) = food.code.take_if(|c| Some(&*c) != old_code.as_ref()) {
            match codes::read(&text, None) {
                Code::Product(x) | Code::Custom(x) if x.chars().count() <= 2_000 => {
                    food.code = Some(x);
                }
                _ => c.fail("food.code", FieldCode::Invalid),
            }
        }
        let mut last_id = old.as_ref().map_or(0, |f| f.v.last_portion_id);
        let mut ids = std::collections::BTreeSet::new();
        for (i, q) in food.portions.iter_mut().enumerate() {
            q.label = check_name(&q.label, &format!("food.portions.{i}.label"), &mut c);
            if !(q.size > 0.0 && q.size <= Amount::MAX) {
                c.fail(format!("food.portions.{i}.size"), FieldCode::OutOfRange);
            }
            if !old.as_ref().is_some_and(|f| f.v.portion_by_id(Some(q.id)).is_some()) {
                last_id += 1;
                q.id = last_id;
            }
            if !ids.insert(q.id) {
                c.fail(format!("food.portions.{i}.id"), FieldCode::Invalid);
            }
        }
        food.last_portion_id = last_id;
        c.done()?;

        food_check::fill_kcal(&mut food.nutrients);
        if let Some(code) = &food.code {
            self.check_code_free(code, id)?;
        }
        let from_table = |s: FoodSource| matches!(s, FoodSource::Bls | FoodSource::Usda);
        if from_table(food.source) {
            food.source = FoodSource::Manual;
        }
        if let Some(o) = old.as_ref().map(|o| &o.v) {
            food.favourite = o.favourite;
            food.archived = o.archived;
            food.version = o.version + i64::from(values_changed(o, &food));
            food.table_ref = o.table_ref.clone();
            food.portions_source = o.portions_source;
            food.liquid = o.liquid;
            if o.names.as_ref().is_some_and(|n| n.has(&food.name)) {
                food.names = o.names.clone();
            }
            if o.table_ref.is_some() {
                let same = o.nutrients.same_as(&food.nutrients)
                    && (o.basis, o.measure, o.carb_basis)
                        == (food.basis, food.measure, food.carb_basis);
                food.source = if same { o.source } else { FoodSource::Manual };
            }
        }
        // The table's own values aren't questioned, only edits to them.
        if !from_table(food.source) {
            let check = self.check_draft(&food, id)?;
            food.accepted_warnings = gate(&check.warnings, &p.confirm)?;
        }

        let rec = match old {
            None => self.add(food)?,
            Some(old) => {
                let mut rec = (*old).clone();
                rec.v = food;
                self.save_food_record(&mut rec)?;
                rec
            }
        };
        self.food_out(&rec)
    }

    pub(super) fn set_favourite(&mut self, a: &Value) -> Result<Value> {
        #[derive(Deserialize)]
        struct A {
            id: i64,
            favourite: bool,
        }
        let p: A = args(a)?;
        let food = self.food(p.id)?;
        if food.v.favourite == p.favourite {
            return self.food_out(&food);
        }
        let id = self.own_id(p.id)?;
        let mut rec = (*self.food(id)?).clone();
        rec.v.favourite = p.favourite;
        self.save_food_record(&mut rec)?;
        self.food_out(&rec)
    }

    pub(super) fn archive_food(&mut self, a: &Value) -> Result<Value> {
        let mut rec = (*self.food(args::<IdArg>(a)?.id)?).clone();
        if rec.id > 0 && !rec.v.archived {
            rec.v.archived = true;
            self.save_food_record(&mut rec)?;
        }
        Ok(Value::Null)
    }

    pub(super) fn restore_food(&mut self, a: &Value) -> Result<Value> {
        let mut rec = (*self.food(args::<IdArg>(a)?.id)?).clone();
        if rec.v.archived {
            if let Some(code) = &rec.v.code {
                self.check_code_free(code, Some(rec.id))?;
            }
            if let Some(r) = &rec.v.table_ref {
                // Only one of your foods stands for a table food.
                if self.foods_with_ref(r)?.iter().any(|f| !f.v.archived) {
                    rec.v.table_ref = None;
                    rec.v.source = FoodSource::Manual;
                }
            }
            rec.v.archived = false;
            self.save_food_record(&mut rec)?;
        }
        self.food_out(&rec)
    }
}

/// Whether the same amount could now come to something else.
pub(super) fn values_changed(a: &Food, b: &Food) -> bool {
    let differs = |a: Option<f64>, b: Option<f64>| match (a, b) {
        (Some(a), Some(b)) => !close(a, b),
        (a, b) => a != b,
    };
    let portion = |p: &Portion| b.portion_by_id(Some(p.id)).is_some_and(|q| !close(p.size, q.size));
    !a.nutrients.same_as(&b.nutrients)
        || (a.basis, a.measure, a.carb_basis) != (b.basis, b.measure, b.carb_basis)
        || differs(a.serving_size, b.serving_size)
        || differs(a.density_g_per_ml, b.density_g_per_ml)
        || a.portions.iter().any(portion)
}

/// The amount a written number and unit mean for the best match. `None` for a bare number when
/// the food has neither a serving nor a portion.
fn amount_for(n: f64, w: Option<Word>, food: Option<&Food>) -> Option<Amount> {
    let labels: &[&str] = match w {
        Some(Word::Unit(unit, each)) if unit != Unit::Serving => {
            return Some(Amount::new(n * each, unit));
        }
        Some(Word::Piece(labels)) => labels,
        _ => &[],
    };
    let food = food?;
    let named = food.portions.iter().find(|p| {
        let label = Folded::new(&p.label);
        labels.iter().any(|l| label.has_word(l))
    });
    if let Some(p) = named {
        return Some(Amount::portion(n, p.id));
    }
    if food.basis == Basis::Serving || food.serving_size.is_some() {
        return Some(Amount::new(n, Unit::Serving));
    }
    food.portions.first().map(|p| Amount::portion(n, p.id))
}

/// Total energy and share of several amounts.
pub(super) fn mixed(parts: &[Nutrients]) -> (f64, EnergyShare) {
    (
        sum(parts.iter().map(Nutrients::kcal)),
        EnergyShare::mix(parts.iter().map(|n| (n.kcal(), EnergyShare::of(n)))),
    )
}
