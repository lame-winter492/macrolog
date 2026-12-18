//! Recipes and saved meals (§4.15).

use super::foods::{mixed, values_changed};
use super::*;
use crate::energy::EnergyShare;
use crate::nutrients::{Nutrients, N};
use crate::units::{self, values_for};
use std::collections::BTreeSet;

/// One food of a recipe or meal with its values now.
struct Part {
    item: MealItem,
    name: String,
    archived: bool,
    /// `None` when the food has no known weight.
    grams: Option<f64>,
}

#[derive(Deserialize)]
struct MealArgs {
    id: Option<i64>,
    name: String,
    items: Option<Vec<Ingredient>>,
    entry_ids: Option<Vec<i64>>,
}
#[derive(Deserialize)]
struct LogMealArgs {
    id: i64,
    date: String,
    meal_id: i64,
}
#[derive(Deserialize)]
struct RecipeArgs {
    recipe: RecipeDraft,
}
#[derive(Deserialize)]
struct FoodIdArg {
    food_id: i64,
}

impl<S: Store> E<'_, S> {
    /// A food and amount with the values it has now.
    fn part(&self, food_id: i64, amount: Amount) -> Result<Part> {
        let food = self.food(food_id)?;
        let h = self.set.household;
        let (nutrients, base) = values_for(&food.v, food_id, &amount, h)?;
        Ok(Part {
            item: MealItem {
                food_id: food.id,
                amount,
                food_version: food.v.version,
                amount_label: food.v.amount_label(&amount),
                nutrients,
                base,
            },
            name: food.v.name_in(self.now.lang).to_string(),
            archived: food.v.archived,
            grams: units::to_grams(&food.v, &amount, h),
        })
    }

    /// The same for something saved earlier: if the food can't be converted any more, the
    /// values from then.
    fn saved_part(&self, item: &MealItem) -> Result<Part> {
        match self.part(item.food_id, item.amount) {
            Err(e) if e.code == crate::ErrorCode::UnitNotConvertible => {
                let food = self.food(item.food_id)?;
                Ok(Part {
                    item: item.clone(),
                    name: food.v.name_in(self.now.lang).to_string(),
                    archived: food.v.archived,
                    grams: None,
                })
            }
            r => r,
        }
    }

    // ---- recipes ----

    /// Reads and checks a recipe form. Name and ingredients may still be missing in a preview.
    fn recipe_arg(&self, a: &Value, preview: bool) -> Result<RecipeDraft> {
        let mut c = Checks::default();
        check_number(a, "recipe.servings", &mut c);
        for i in 0..a["recipe"]["ingredients"].as_array().map_or(0, Vec::len) {
            check_number(a, &format!("recipe.ingredients.{i}.amount.quantity"), &mut c);
        }
        c.done()?;
        let mut r = args::<RecipeArgs>(a)?.recipe;
        let mut c = Checks::default();
        if !preview {
            r.name = check_name(&r.name, "recipe.name", &mut c);
            if r.ingredients.is_empty() {
                c.fail("recipe.ingredients", FieldCode::Required);
            }
        }
        if !(r.servings > 0.0 && r.servings <= 1000.0) {
            c.fail("recipe.servings", FieldCode::OutOfRange);
        }
        if r.cooked_weight_g.is_some_and(|g| !(g > 0.0 && g <= Amount::MAX)) {
            c.fail("recipe.cooked_weight_g", FieldCode::OutOfRange);
        }
        for (i, x) in r.ingredients.iter_mut().enumerate() {
            x.amount.check(&format!("recipe.ingredients.{i}.amount"), &mut c);
            if let Some(id) = r.food_id {
                if self.contains(x.food_id, id)? {
                    c.fail(format!("recipe.ingredients.{i}.food_id"), FieldCode::Invalid);
                }
            }
        }
        c.done()?;
        Ok(r)
    }

    fn recipe_record(&self, food_id: i64) -> Result<Option<Rec<RecipeRecord>>> {
        let found = self.list::<RecipeRecord>(Filter::Is("food_id", food_id.into()))?;
        Ok(found.into_iter().next())
    }

    /// Whether a food is this recipe or has it inside, at any depth.
    fn contains(&self, food_id: i64, recipe: i64) -> Result<bool> {
        let mut seen = BTreeSet::new();
        let mut todo = vec![food_id];
        while let Some(id) = todo.pop() {
            if id == recipe {
                return Ok(true);
            }
            if seen.insert(id) {
                let inside = self.recipe_record(id)?;
                todo.extend(inside.iter().flat_map(|r| &r.v.ingredients).map(|i| i.food_id));
            }
        }
        Ok(false)
    }

    /// `RecipePreview` of these ingredients.
    fn recipe_values(&self, parts: &[Part], cooked: Option<f64>, servings: f64) -> Value {
        let total = Nutrients::sum_strict(parts.iter().map(|p| &p.item.nutrients));
        let raw = parts.iter().map(|p| p.grams).collect::<Option<Vec<_>>>().map(sum);
        let mut missing = serde_json::Map::new();
        for k in N::ALL.iter().filter(|k| total[**k].is_none()) {
            let mut names: Vec<&str> = vec![];
            for p in parts.iter().filter(|p| p.item.nutrients[*k].is_none()) {
                if !names.contains(&p.name.as_str()) {
                    names.push(&p.name);
                }
            }
            missing.insert(k.key().into(), json!(names));
        }
        let ingredients = parts.iter().map(|p| {
            json!({
                "food_id": p.item.food_id,
                "name": p.name,
                "amount": p.item.amount,
                "amount_label": p.item.amount_label,
                "nutrients": p.item.nutrients,
                "share": EnergyShare::of(&p.item.nutrients),
                "archived": p.archived,
            })
        });
        json!({
            "ingredients": ingredients.collect::<Vec<_>>(),
            "total": total,
            "per_serving": total.scale(1.0 / servings),
            "per_100g": cooked.map(|g| total.scale(100.0 / g)),
            "raw_weight_g": raw,
            "yield_factor": cooked.zip(raw).filter(|(_, r)| *r > 0.0).map(|(c, r)| c / r),
            "missing": missing,
        })
    }

    pub(super) fn preview_recipe(&self, a: &Value) -> Result<Value> {
        let r = self.recipe_arg(a, true)?;
        let parts: Result<Vec<_>> =
            r.ingredients.iter().map(|i| self.part(i.food_id, i.amount)).collect();
        Ok(self.recipe_values(&parts?, r.cooked_weight_g, r.servings))
    }

    pub(super) fn recipe(&self, a: &Value) -> Result<Value> {
        self.recipe_out(args::<FoodIdArg>(a)?.food_id)
    }

    /// Ingredients with their values now; `food` keeps what was saved until the next save.
    fn recipe_out(&self, food_id: i64) -> Result<Value> {
        let food = self.food(food_id)?;
        let rec = self
            .recipe_record(food.id)?
            .ok_or_else(|| Error::not_found("recipe", food_id))?;
        let r = &rec.v;
        let parts: Result<Vec<_>> = r.ingredients.iter().map(|i| self.saved_part(i)).collect();
        let mut out = self.recipe_values(&parts?, r.cooked_weight_g, r.servings);
        let mut stale = false;
        for i in &r.ingredients {
            stale |= self.food(i.food_id)?.v.version > i.food_version;
        }
        out["food"] = self.food_out(&food)?;
        out["cooked_weight_g"] = json!(r.cooked_weight_g);
        out["servings"] = json!(r.servings);
        out["stale"] = json!(stale);
        Ok(out)
    }

    pub(super) fn save_recipe(&mut self, a: &Value) -> Result<Value> {
        let r = self.recipe_arg(a, false)?;
        let old = r.food_id.map(|id| self.food(id)).transpose()?;
        if old.as_ref().is_some_and(|f| f.v.kind != FoodKind::Recipe) {
            return Err(Error::field("recipe.food_id", FieldCode::Invalid));
        }
        let mut items = Vec::new();
        for i in &r.ingredients {
            let id = self.own_id(i.food_id)?;
            items.push(self.part(id, i.amount)?.item);
        }
        let total = Nutrients::sum_strict(items.iter().map(|i| &i.nutrients));
        let (basis, nutrients, serving_size) = match r.cooked_weight_g {
            Some(g) => (Basis::Per100, total.scale(100.0 / g), Some(g / r.servings)),
            None => (Basis::Serving, total.scale(1.0 / r.servings), None),
        };
        let mut food = FoodDraft {
            id: None,
            name: r.name,
            brand: None,
            code: None,
            source: FoodSource::Recipe,
            verified: false,
            prep: None,
            basis,
            measure: Measure::G,
            serving_size,
            serving_label: None,
            density_g_per_ml: None,
            portions: vec![],
            carb_basis: CarbBasis::Eu,
            nutrients,
        }
        .to_food();
        food.kind = FoodKind::Recipe;
        let food_id = match old {
            None => self.add(food)?.id,
            Some(o) => {
                food.favourite = o.v.favourite;
                food.archived = o.v.archived;
                food.version = o.v.version + i64::from(values_changed(&o.v, &food));
                let mut rec = (*o).clone();
                rec.v = food;
                self.save_food_record(&mut rec)?;
                rec.id
            }
        };
        let v = RecipeRecord {
            food_id,
            ingredients: items,
            cooked_weight_g: r.cooked_weight_g,
            servings: r.servings,
        };
        match self.recipe_record(food_id)? {
            None => {
                self.add(v)?;
            }
            Some(mut rec) => {
                rec.v = v;
                self.save(&mut rec)?;
            }
        }
        self.recipe_out(food_id)
    }

    // ---- saved meals ----

    fn meal_out(&self, m: &Rec<SavedMealRecord>) -> Result<Value> {
        let parts: Result<Vec<_>> = m.v.items.iter().map(|i| self.saved_part(i)).collect();
        let parts = parts?;
        let values: Vec<Nutrients> = parts.iter().map(|p| p.item.nutrients).collect();
        let (kcal, share) = mixed(&values);
        let items = parts.iter().map(|p| {
            json!({
                "food_id": p.item.food_id,
                "name": p.name,
                "amount": p.item.amount,
                "amount_label": p.item.amount_label,
                "nutrients": p.item.nutrients,
                "share": EnergyShare::of(&p.item.nutrients),
            })
        });
        Ok(json!({
            "id": m.id,
            "name": m.v.name,
            "items": items.collect::<Vec<_>>(),
            "kcal": kcal,
            "share": share,
        }))
    }

    pub(super) fn saved_meals(&self) -> Result<Value> {
        let mut all: Vec<Rec<SavedMealRecord>> = self.list(Filter::All)?;
        order::sort_by_key(&mut all, |m| (m.v.name.to_lowercase(), m.id));
        all.iter().map(|m| self.meal_out(m)).collect()
    }

    pub(super) fn save_meal(&mut self, a: &Value) -> Result<Value> {
        let mut c = Checks::default();
        for i in 0..a["items"].as_array().map_or(0, Vec::len) {
            check_number(a, &format!("items.{i}.amount.quantity"), &mut c);
        }
        c.done()?;
        let p: MealArgs = args(a)?;
        let old = p.id.map(|id| self.get::<SavedMealRecord>(id)).transpose()?;
        let mut c = Checks::default();
        let name = check_name(&p.name, "name", &mut c);
        let mut list = p.items.unwrap_or_default();
        for (i, x) in list.iter_mut().enumerate() {
            x.amount.check(&format!("items.{i}.amount"), &mut c);
        }
        c.done()?;
        let mut items = Vec::new();
        for x in list {
            let id = self.own_id(x.food_id)?;
            items.push(self.part(id, x.amount)?.item);
        }
        for id in p.entry_ids.unwrap_or_default() {
            let e = self.get::<Entry>(id)?.v;
            // Quick adds have no food behind them.
            if let (Some(food_id), Some(amount), Some(base)) = (e.food_id, e.amount, e.base) {
                let saved = MealItem {
                    food_id,
                    amount,
                    food_version: e.food_version.unwrap_or(0),
                    amount_label: e.amount_label,
                    nutrients: e.nutrients,
                    base,
                };
                items.push(self.saved_part(&saved)?.item);
            }
        }
        if items.is_empty() {
            return Err(Error::field("items", FieldCode::Required));
        }
        let v = SavedMealRecord { name, items };
        let rec = match old {
            Some(mut rec) => {
                rec.v = v;
                self.save(&mut rec)?;
                rec
            }
            None => self.add(v)?,
        };
        self.meal_out(&rec)
    }

    pub(super) fn log_meal(&mut self, a: &Value) -> Result<Value> {
        let p: LogMealArgs = args(a)?;
        let day = date::text(day_arg("date", &p.date)?);
        self.check_meal(p.meal_id, "meal_id")?;
        let meal = self.get::<SavedMealRecord>(p.id)?;
        let mut new = Vec::new();
        for i in &meal.v.items {
            let part = self.saved_part(i)?;
            let food = self.food(i.food_id)?;
            new.push(Entry {
                date: day.clone(),
                meal_id: p.meal_id,
                logged_at: self.now.utc.clone(),
                kind: match food.v.kind {
                    FoodKind::Food => EntryKind::Food,
                    FoodKind::Recipe => EntryKind::Recipe,
                },
                food_id: Some(food.id),
                food_version: Some(part.item.food_version),
                name: part.name,
                brand: food.v.brand.clone(),
                amount: Some(part.item.amount),
                amount_label: part.item.amount_label,
                base: Some(part.item.base),
                nutrients: part.item.nutrients,
            });
        }
        self.add_entries(new)
    }
}
