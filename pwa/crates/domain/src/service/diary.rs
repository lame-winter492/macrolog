//! Days, entries, meals and what is suggested for them (§4.4, §4.16).

use super::*;
use crate::energy::EnergyShare;
use crate::nutrients::{Nutrients, Totals, N};
use crate::units::{self, not_convertible, values_for, Sizes};
use std::cmp::Reverse;
use std::collections::BTreeSet;

#[derive(Serialize)]
struct EntryOut<'a> {
    id: i64,
    uid: &'a str,
    date: &'a str,
    meal_id: i64,
    logged_at: &'a str,
    kind: EntryKind,
    food_id: Option<i64>,
    name: &'a str,
    unnamed: bool,
    brand: Option<&'a str>,
    amount: Option<Amount>,
    amount_label: Option<&'a str>,
    nutrients: &'a Nutrients,
    share: EnergyShare,
    food_changed: bool,
    updated_at: &'a str,
}

/// One diary day with everything that decides whether it counts.
pub(super) struct DayFacts {
    pub day: Day,
    /// In meal order, then in the order they were logged.
    pub entries: Vec<Rec<Entry>>,
    pub kcal: f64,
    pub mark: DayMark,
    /// Target for this weekday, without exercise.
    pub target_kcal: Option<f64>,
    pub credit_kcal: f64,
    pub reason: Option<&'static str>,
}

impl DayFacts {
    pub fn counted(&self) -> bool {
        self.reason.is_none()
    }
    pub fn full_target(&self) -> Option<f64> {
        self.target_kcal.map(|t| t + self.credit_kcal)
    }
}

/// The target in force on a day: the latest that starts on or before it.
pub(super) fn target_on(targets: &[Rec<Target>], day: Day) -> Option<&Rec<Target>> {
    let day = date::text(day);
    targets.iter().rev().find(|t| t.v.valid_from <= day)
}

pub(super) fn credit_of(x: &ExerciseRecord, model: Option<ExerciseModel>) -> f64 {
    if model == Some(ExerciseModel::LowPal) {
        x.net_kcal * x.share_pct / 100.0
    } else {
        0.0
    }
}

#[derive(Deserialize)]
struct ItemArg {
    food_id: Option<i64>,
    amount: Option<Amount>,
    quick: Option<QuickValues>,
}
#[derive(Deserialize)]
struct LogArgs {
    date: String,
    meal_id: i64,
    items: Vec<ItemArg>,
}
#[derive(Deserialize)]
struct PreviewArgs {
    food_id: Option<i64>,
    entry_id: Option<i64>,
    #[serde(default)]
    use_current_values: bool,
    amount: Amount,
}
#[derive(Deserialize)]
struct UpdateArgs {
    id: i64,
    date: Option<String>,
    meal_id: Option<i64>,
    amount: Option<Amount>,
    quick: Option<QuickValues>,
    #[serde(default)]
    use_current_values: bool,
}
#[derive(Deserialize)]
struct Ids {
    ids: Vec<i64>,
}
#[derive(Deserialize)]
struct CopyArgs {
    entry_ids: Vec<i64>,
    to_date: String,
    to_meal_id: Option<i64>,
}
#[derive(Deserialize)]
struct DateArg {
    date: String,
}
#[derive(Deserialize)]
struct MarkArgs {
    date: String,
    mark: DayMark,
}
#[derive(Deserialize)]
struct SuggestArgs {
    date: String,
    meal_id: i64,
}
#[derive(Deserialize)]
struct SlotArg {
    id: i64,
    #[serde(default)]
    name: String,
    key: Option<MealKey>,
    from_min: Option<i32>,
    to_min: Option<i32>,
}

impl<S: Store> E<'_, S> {
    // ---- shared by reports, plan and notices ----

    /// Live targets, oldest first.
    pub(super) fn targets(&self) -> Result<Vec<Rec<Target>>> {
        let mut t: Vec<Rec<Target>> = self.list(Filter::All)?;
        order::sort_by(&mut t, |a, b| (&a.v.valid_from, a.id).cmp(&(&b.v.valid_from, b.id)));
        Ok(t)
    }

    /// All slots in their order, removed ones last.
    pub(super) fn slots(&self) -> Result<Vec<Rec<MealSlot>>> {
        let mut s: Vec<Rec<MealSlot>> = self.list(Filter::All)?;
        order::sort_by_key(&mut s, |s| (s.v.removed, s.v.sort, s.id));
        Ok(s)
    }

    /// Why a day with these facts doesn't count, or `None` when it does (§4.4).
    fn not_counted(&self, f: &DayFacts) -> Option<&'static str> {
        if f.entries.is_empty() {
            return Some("empty");
        }
        if f.day > self.today {
            return Some("future");
        }
        match f.mark {
            DayMark::Complete => None,
            DayMark::Incomplete => Some("incomplete"),
            DayMark::Auto if f.day == self.today => Some("today"),
            DayMark::Auto => {
                let least = f.target_kcal.map_or(600.0, |t| 0.5 * t);
                (f.kcal < least).then_some("looks_partial")
            }
        }
    }

    pub(super) fn facts(&self, from: Day, to: Day) -> Result<Vec<DayFacts>> {
        let slots = self.slots()?;
        let places = order::map(slots.iter().enumerate().map(|(i, s)| (s.id, i)));
        let targets = self.targets()?;
        let mut out: Vec<DayFacts> = (from..=to)
            .map(|day| DayFacts {
                day,
                entries: vec![],
                kcal: 0.0,
                mark: DayMark::Auto,
                target_kcal: target_on(&targets, day)
                    .map(|t| t.v.values.kcal + t.v.values.shift(date::weekday(day))),
                credit_kcal: 0.0,
                reason: None,
            })
            .collect();
        let at = |d: &str| date::parse(d).map(|d| (d - from) as usize);
        for e in self.between::<Entry>(from, to)? {
            if let Some(f) = at(&e.v.date).and_then(|i| out.get_mut(i)) {
                f.kcal += e.v.nutrients.kcal();
                f.entries.push(e);
            }
        }
        for m in self.between::<DayMarkRecord>(from, to)? {
            if let Some(f) = at(&m.v.date).and_then(|i| out.get_mut(i)) {
                f.mark = m.v.mark;
            }
        }
        for x in self.between::<ExerciseRecord>(from, to)? {
            if let Some(f) = at(&x.v.date).and_then(|i| out.get_mut(i)) {
                let model = target_on(&targets, f.day).map(|t| t.v.exercise_model);
                f.credit_kcal += credit_of(&x.v, model);
            }
        }
        for f in &mut out {
            let place = |e: &Rec<Entry>| places.get(&e.v.meal_id).copied().unwrap_or(usize::MAX);
            order::sort_by_key(&mut f.entries, |e| (place(e), e.id));
            f.reason = self.not_counted(f);
        }
        Ok(out)
    }

    // ---- entries ----

    fn entry_out<'r>(&self, r: &'r Rec<Entry>) -> Result<EntryOut<'r>> {
        let e = &r.v;
        let mut food_changed = false;
        if let (Some(id), Some(version), Some(amount)) = (e.food_id, e.food_version, &e.amount) {
            let food = self.food(id)?;
            if food.v.version > version {
                // Newer, and it would make a difference to this entry.
                food_changed = values_for(&food.v, id, amount, self.set.household)
                    .is_ok_and(|(n, _)| !n.same_as(&e.nutrients));
            }
        }
        Ok(EntryOut {
            id: r.id,
            uid: &r.uid,
            date: &e.date,
            meal_id: e.meal_id,
            logged_at: &e.logged_at,
            kind: e.kind,
            food_id: e.food_id,
            name: &e.name,
            unnamed: e.kind == EntryKind::Quick && e.name.is_empty(),
            brand: e.brand.as_deref(),
            amount: e.amount,
            amount_label: e.amount_label.as_deref(),
            nutrients: &e.nutrients,
            share: EnergyShare::of(&e.nutrients),
            food_changed,
            updated_at: &r.updated_at,
        })
    }

    /// A new entry from a food's current values. `food_id` is one of your own foods.
    fn entry_of(&self, food_id: i64, amount: Amount, day: &str, meal_id: i64) -> Result<Entry> {
        let food = self.food(food_id)?;
        let (nutrients, base) = values_for(&food.v, food_id, &amount, self.set.household)?;
        Ok(Entry {
            date: day.to_string(),
            meal_id,
            logged_at: self.now.utc.clone(),
            kind: match food.v.kind {
                FoodKind::Food => EntryKind::Food,
                FoodKind::Recipe => EntryKind::Recipe,
            },
            food_id: Some(food.id),
            food_version: Some(food.v.version),
            name: food.v.name_in(self.now.lang).to_string(),
            brand: food.v.brand.clone(),
            amount: Some(amount),
            amount_label: food.v.amount_label(&amount),
            base: Some(base),
            nutrients,
        })
    }

    fn quick_entry(&self, q: &QuickValues, at: &str, day: &str, meal_id: i64) -> Result<Entry> {
        let mut c = Checks::default();
        let name = check_text(&q.name, &format!("{at}.name"), &mut c);
        c.range(format!("{at}.kcal"), q.kcal, 0.0, 20_000.0);
        let mut n = Nutrients::of(&[(N::Kcal, q.kcal)]);
        for (key, k, v) in [
            ("protein_g", N::Protein, q.protein_g),
            ("carbs_g", N::Carbs, q.carbs_g),
            ("fat_g", N::Fat, q.fat_g),
        ] {
            if let Some(v) = v {
                c.range(format!("{at}.{key}"), v, 0.0, 5_000.0);
                n[k] = Some(v);
            }
        }
        c.done()?;
        Ok(Entry {
            date: day.to_string(),
            meal_id,
            logged_at: self.now.utc.clone(),
            kind: EntryKind::Quick,
            food_id: None,
            food_version: None,
            name: name.unwrap_or_default(),
            brand: None,
            amount: None,
            amount_label: None,
            base: None,
            nutrients: n,
        })
    }

    /// The entry with another amount. Scales its own snapshot, also when the food has changed
    /// since, unless the caller asks for the food's current values.
    fn with_amount(&self, e: &Entry, amount: Amount, use_current: bool) -> Result<Entry> {
        let (Some(old), Some(base)) = (e.amount, e.base) else {
            return Err(Error::field("amount", FieldCode::Invalid));
        };
        let id = e.food_id.unwrap_or(0);
        if use_current {
            let fresh = self.entry_of(id, amount, &e.date, e.meal_id)?;
            return Ok(Entry {
                logged_at: e.logged_at.clone(),
                ..fresh
            });
        }
        let mut out = e.clone();
        let factor = if amount.same_unit(&old) {
            amount.quantity / old.quantity
        } else {
            let food = e.food_id.map(|id| self.food(id)).transpose()?;
            let h = self.set.household;
            let plain = match &food {
                Some(f) => units::plain(&f.v, &amount, h),
                None => units::size_of(amount.unit, h).map(|(s, m)| (s * amount.quantity, m.into())),
            };
            let sizes = food.as_ref().map_or(Sizes::default(), |f| f.v.sizes());
            let new = plain
                .and_then(|(x, unit)| units::convert(x, unit, base.unit, &sizes))
                .ok_or_else(|| not_convertible(id, &e.name))?;
            out.amount_label = food.and_then(|f| f.v.amount_label(&amount));
            new / base.amount
        };
        out.amount = Some(amount);
        out.base = Some(BaseAmount {
            amount: base.amount * factor,
            unit: base.unit,
        });
        out.nutrients = e.nutrients.scale(factor);
        Ok(out)
    }

    pub(super) fn preview_entry(&self, a: &Value) -> Result<Value> {
        numbers(a, &["amount.quantity"])?;
        let mut p: PreviewArgs = args(a)?;
        let mut c = Checks::default();
        p.amount.check("amount", &mut c);
        c.done()?;
        let nutrients = match (p.entry_id, p.food_id) {
            (Some(id), _) => {
                let e: Rec<Entry> = self.get(id)?;
                self.with_amount(&e.v, p.amount, p.use_current_values)?.nutrients
            }
            (None, Some(id)) => values_for(&self.food(id)?.v, id, &p.amount, self.set.household)?.0,
            _ => return Err(Error::bad_request("preview_entry needs food_id or entry_id")),
        };
        Ok(json!({ "nutrients": nutrients, "share": EnergyShare::of(&nutrients) }))
    }

    /// Only meals that haven't been removed can be logged to.
    pub(super) fn check_meal(&self, id: i64, field: &str) -> Result<()> {
        match self.get::<MealSlot>(id) {
            Ok(s) if !s.v.removed => Ok(()),
            _ => Err(Error::field(field, FieldCode::Invalid)),
        }
    }

    pub(super) fn add_entries(&mut self, entries: Vec<Entry>) -> Result<Value> {
        let mut out = Vec::new();
        for e in entries {
            out.push(self.add(e)?);
        }
        let out: Result<Vec<_>> = out.iter().map(|e| self.entry_out(e)).collect();
        Ok(json!(out?))
    }

    pub(super) fn log_entries(&mut self, a: &Value) -> Result<Value> {
        let mut c = Checks::default();
        for (i, item) in a["items"].as_array().into_iter().flatten().enumerate() {
            let path = if item["quick"].is_object() { "quick.kcal" } else { "amount.quantity" };
            check_number(a, &format!("items.{i}.{path}"), &mut c);
        }
        c.done()?;
        let mut p: LogArgs = args(a)?;
        day_arg("date", &p.date)?;
        self.check_meal(p.meal_id, "meal_id")?;
        if p.items.is_empty() {
            return Err(Error::field("items", FieldCode::Required));
        }
        let mut c = Checks::default();
        for (i, item) in p.items.iter_mut().enumerate() {
            if let Some(amount) = &mut item.amount {
                amount.check(&format!("items.{i}.amount"), &mut c);
            }
        }
        c.done()?;
        let mut new = Vec::new();
        for (i, item) in p.items.iter().enumerate() {
            new.push(match (item.food_id, item.amount, &item.quick) {
                (_, _, Some(q)) => {
                    self.quick_entry(q, &format!("items.{i}.quick"), &p.date, p.meal_id)?
                }
                (Some(id), Some(amount), None) => {
                    let id = self.own_id(id)?;
                    self.entry_of(id, amount, &p.date, p.meal_id)?
                }
                _ => return Err(Error::bad_request("An item needs food_id and amount, or quick")),
            });
        }
        self.add_entries(new)
    }

    pub(super) fn update_entry(&mut self, a: &Value) -> Result<Value> {
        for (k, path) in [("amount", "amount.quantity"), ("quick", "quick.kcal")] {
            if a[k].is_object() {
                numbers(a, &[path])?;
            }
        }
        let p: UpdateArgs = args(a)?;
        let mut rec: Rec<Entry> = self.get(p.id)?;
        let quick = rec.v.kind == EntryKind::Quick;
        if let Some(q) = &p.quick {
            if !quick {
                return Err(Error::field("quick", FieldCode::Invalid));
            }
            let new = self.quick_entry(q, "quick", &rec.v.date, rec.v.meal_id)?;
            rec.v = Entry {
                logged_at: rec.v.logged_at,
                ..new
            };
        }
        if p.amount.is_some() || p.use_current_values {
            let mut amount = p
                .amount
                .or(rec.v.amount)
                .filter(|_| !quick)
                .ok_or_else(|| Error::field("amount", FieldCode::Invalid))?;
            let mut c = Checks::default();
            amount.check("amount", &mut c);
            c.done()?;
            rec.v = self.with_amount(&rec.v, amount, p.use_current_values)?;
        }
        if let Some(d) = &p.date {
            rec.v.date = date::text(day_arg("date", d)?);
        }
        if let Some(m) = p.meal_id.filter(|m| *m != rec.v.meal_id) {
            self.check_meal(m, "meal_id")?;
            rec.v.meal_id = m;
        }
        self.save(&mut rec)?;
        Ok(json!(self.entry_out(&rec)?))
    }

    pub(super) fn delete_entries(&mut self, a: &Value) -> Result<Value> {
        for id in args::<Ids>(a)?.ids {
            match self.s.get(Table::Entry, id)? {
                None => return Err(Error::not_found("entry", id)),
                Some(r) if r.deleted_at.is_none() => self.remove(Rec::<Entry>::from_row(r)?)?,
                Some(_) => {}
            }
        }
        Ok(Value::Null)
    }

    pub(super) fn restore_entries(&mut self, a: &Value) -> Result<Value> {
        for id in args::<Ids>(a)?.ids {
            if let Some(r) = self.s.get(Table::Entry, id)?.filter(|r| r.deleted_at.is_some()) {
                let mut rec: Rec<Entry> = Rec::from_row(r)?;
                rec.deleted_at = None;
                self.save(&mut rec)?;
            }
        }
        Ok(Value::Null)
    }

    pub(super) fn copy_entries(&mut self, a: &Value) -> Result<Value> {
        let p: CopyArgs = args(a)?;
        let day = date::text(day_arg("to_date", &p.to_date)?);
        if let Some(m) = p.to_meal_id {
            self.check_meal(m, "to_meal_id")?;
        }
        let mut new = Vec::new();
        for id in p.entry_ids {
            let old = self.get::<Entry>(id)?.v;
            let meal_id = p.to_meal_id.unwrap_or(old.meal_id);
            let current = match (old.food_id, old.amount) {
                (Some(food), Some(amount)) => self.entry_of(food, amount, &day, meal_id).ok(),
                _ => None,
            };
            // Quick adds, and foods that can't be converted any more, keep their snapshot.
            new.push(current.unwrap_or_else(|| Entry {
                date: day.clone(),
                meal_id,
                logged_at: self.now.utc.clone(),
                ..old
            }));
        }
        self.add_entries(new)
    }

    // ---- days ----

    pub(super) fn day(&self, a: &Value) -> Result<Value> {
        let day = day_arg("date", &args::<DateArg>(a)?.date)?;
        let facts = self.facts(day, day)?;
        let f = &facts[0];
        let slots = self.slots()?;
        let mut meals = Vec::new();
        for s in &slots {
            let of_meal = || f.entries.iter().filter(|e| e.v.meal_id == s.id);
            if s.v.removed && of_meal().next().is_none() {
                continue;
            }
            let entries: Result<Vec<_>> = of_meal().map(|e| self.entry_out(e)).collect();
            meals.push(json!({
                "slot": self.slot_out(s),
                "entries": entries?,
                "totals": Totals::of(of_meal().map(|e| &e.v.nutrients)),
            }));
        }
        let targets = self.targets()?;
        let target = target_on(&targets, day);
        let model = target.map(|t| t.v.exercise_model);
        let target_out = target.map(|t| {
            let values = &t.v.values;
            let shift = values.shift(date::weekday(day));
            let full = values.kcal + shift + f.credit_kcal;
            let position = if (f.kcal - full).abs() <= 0.05 * full {
                "around"
            } else if f.kcal < full {
                "below"
            } else {
                "above"
            };
            json!({
                "target_id": t.id,
                "kcal": values.kcal + shift,
                "protein_g": values.protein_g,
                "carbs_g": values.carbs_g + shift / 4.0,
                "fat_g": values.fat_g,
                "exercise_credit_kcal": f.credit_kcal,
                "remaining_kcal": full - f.kcal,
                "position": position,
            })
        });
        let exercises = self.between::<ExerciseRecord>(day, day)?;
        let exercises: Vec<_> = exercises.iter().map(|x| super::body::exercise_out(x, model)).collect();
        let water: Vec<Rec<Water>> = self.between(day, day)?;
        let glasses = water.iter().map(|w| json!({ "id": w.id, "ml": w.v.ml, "at": w.v.at }));
        let text = date::text(day);
        Ok(json!({
            "date": text,
            "is_today": day == self.today,
            "meals": meals,
            "totals": Totals::of(f.entries.iter().map(|e| &e.v.nutrients)),
            "target": target_out,
            "mark": f.mark,
            "counted": f.counted(),
            "not_counted_reason": f.reason,
            "exercises": exercises,
            "exercise_model": model,
            "water_ml": sum(water.iter().map(|w| w.v.ml)),
            "water": glasses.collect::<Vec<_>>(),
            "weight": self.weight_points()?.into_iter().find(|w| w.date == text),
            "suggested_meal_id": suggested_meal(&slots, self.now.local_min),
        }))
    }

    pub(super) fn history(&self, a: &Value) -> Result<Value> {
        let (from, to) = self.range(a, 400)?;
        let mut rows = Vec::new();
        for f in self.facts(from, to)? {
            let t = Totals::of(f.entries.iter().map(|e| &e.v.nutrients));
            // Nothing logged is missing, not 0.
            let of = |n: N| t[n].value.filter(|_| !f.entries.is_empty());
            let bands = f.entries.iter().map(|e| {
                json!({
                    "kcal": e.v.nutrients.kcal(),
                    "share": EnergyShare::of(&e.v.nutrients),
                    "meal_id": e.v.meal_id,
                })
            });
            rows.push(json!({
                "date": date::text(f.day),
                "entries": f.entries.len(),
                "mark": f.mark,
                "counted": f.counted(),
                "not_counted_reason": f.reason,
                "kcal": of(N::Kcal),
                "protein_g": of(N::Protein),
                "carbs_g": of(N::Carbs),
                "fat_g": of(N::Fat),
                "target_kcal": f.full_target(),
                "bands": bands.collect::<Vec<_>>(),
            }));
        }
        Ok(Value::Array(rows))
    }

    pub(super) fn set_day_mark(&mut self, a: &Value) -> Result<Value> {
        let p: MarkArgs = args(a)?;
        let day = day_arg("date", &p.date)?;
        if p.mark == DayMark::Complete && self.between::<Entry>(day, day)?.is_empty() {
            return Err(Error::field("mark", FieldCode::Invalid));
        }
        let old = self.between::<DayMarkRecord>(day, day)?.into_iter().next();
        match (old, p.mark) {
            (Some(rec), DayMark::Auto) => self.remove(rec)?,
            (None, DayMark::Auto) => {}
            (Some(mut rec), mark) => {
                rec.v.mark = mark;
                self.save(&mut rec)?;
            }
            (None, mark) => {
                self.add(DayMarkRecord {
                    date: date::text(day),
                    mark,
                })?;
            }
        }
        Ok(Value::Null)
    }

    pub(super) fn suggestions(&self, a: &Value) -> Result<Value> {
        let p: SuggestArgs = args(a)?;
        let day = day_arg("date", &p.date)?;
        let (day, since) = (date::text(day), date::text(day - 60));
        // (entry id, date, food) of this meal, newest first.
        let all = self.s.keys(Table::Entry)?;
        let mut mine: Vec<(i64, &str, Option<i64>)> = all
            .iter()
            .filter(|(_, k)| k[1].int() == Some(p.meal_id))
            .map(|(id, k)| (*id, k[0].text(), k[2].int()))
            .collect();
        order::sort_by_key(&mut mine, |e| Reverse(e.0));

        let mut seen = BTreeSet::new();
        let recent = mine.iter().filter_map(|e| e.2).filter(|id| seen.insert(*id));
        // Food to (uses, newest entry).
        let mut uses: BTreeMap<i64, (usize, i64)> = BTreeMap::new();
        for (id, d, food) in &mine {
            if let Some(food) = food.filter(|_| *d >= since.as_str() && *d <= day.as_str()) {
                uses.entry(food).or_insert((0, *id)).0 += 1;
            }
        }
        let mut uses: Vec<_> = uses.into_iter().collect();
        order::sort_by_key(&mut uses, |(_, u)| Reverse(*u));
        let frequent = uses.into_iter().map(|u| u.0);
        let favourites = self.find_foods("", super::foods::FoodFilter::Favourites)?;
        let favourites: Vec<_> = favourites.into_iter().map(|h| h.food).collect();

        let last_day = mine.iter().map(|e| e.1).filter(|d| *d < day.as_str()).max();
        let last_time = match last_day {
            None => Value::Null,
            Some(d) => {
                let key = Key::from(d);
                let mut e: Vec<Rec<Entry>> = self.list(Filter::Is("date", key))?;
                e.retain(|e| e.v.meal_id == p.meal_id);
                json!({
                    "date": d,
                    "entry_ids": e.iter().map(|e| e.id).collect::<Vec<_>>(),
                    "names": e.iter().map(|e| &e.v.name).collect::<Vec<_>>(),
                    "kcal": sum(e.iter().map(|e| e.v.nutrients.kcal())),
                })
            }
        };
        Ok(json!({
            "recent": self.foods_out(&self.first_live(recent)?)?,
            "frequent": self.foods_out(&self.first_live(frequent)?)?,
            "favourites": self.foods_out(&favourites)?,
            "saved_meals": self.saved_meals()?,
            "last_time": last_time,
        }))
    }

    /// The first 12 of these foods that aren't hidden.
    fn first_live(&self, ids: impl Iterator<Item = i64>) -> Result<Vec<Rc<Rec<Food>>>> {
        let mut out = Vec::new();
        for id in ids {
            let f = self.food(id)?;
            if !f.v.archived {
                out.push(f);
            }
            if out.len() == 12 {
                break;
            }
        }
        Ok(out)
    }

    // ---- meal slots ----

    fn slot_out(&self, s: &Rec<MealSlot>) -> Value {
        json!({
            "id": s.id,
            "name": s.v.name_in(self.now.lang),
            "key": s.v.key,
            "from_min": s.v.from_min,
            "to_min": s.v.to_min,
        })
    }

    pub(super) fn meal_slots(&self) -> Result<Value> {
        let slots = self.slots()?;
        Ok(slots.iter().filter(|s| !s.v.removed).map(|s| self.slot_out(s)).collect())
    }

    pub(super) fn save_meal_slots(&mut self, a: &Value) -> Result<Value> {
        #[derive(Deserialize)]
        struct A {
            slots: Vec<SlotArg>,
        }
        let p: A = args(a)?;
        let mut c = Checks::default();
        if !(1..=10).contains(&p.slots.len()) {
            c.fail("slots", FieldCode::OutOfRange);
        }
        let mut old = order::map(self.slots()?.into_iter().map(|s| (s.id, s)));
        let mut ids = BTreeSet::new();
        let mut keys = Vec::new();
        let mut new = Vec::new();
        for (i, s) in p.slots.iter().enumerate() {
            let at = |f: &str| format!("slots.{i}.{f}");
            let name = match s.key {
                Some(key) => key.name(Lang::En).to_string(),
                None => check_name(&s.name, &at("name"), &mut c),
            };
            if let Some(key) = s.key {
                if keys.contains(&key) {
                    c.fail(at("key"), FieldCode::Invalid);
                }
                keys.push(key);
            }
            match (s.from_min, s.to_min) {
                (None, None) => {}
                (Some(from), Some(to)) => {
                    c.range(at("from_min"), f64::from(from), 0.0, 1439.0);
                    c.range(at("to_min"), f64::from(to), 0.0, 1440.0);
                    if from == to {
                        c.fail(at("to_min"), FieldCode::Invalid);
                    }
                }
                (None, _) => c.fail(at("from_min"), FieldCode::Required),
                (_, None) => c.fail(at("to_min"), FieldCode::Required),
            }
            if s.id != 0 && !(old.contains_key(&s.id) && ids.insert(s.id)) {
                c.fail(at("id"), FieldCode::Invalid);
            }
            let slot = MealSlot {
                name,
                key: s.key,
                from_min: s.from_min,
                to_min: s.to_min,
                sort: i as i64,
                removed: false,
            };
            new.push((s.id, slot));
        }
        c.done()?;
        for (id, v) in new {
            match old.remove(&id) {
                None => {
                    self.add(v)?;
                }
                Some(rec) if rec.v == v => {}
                Some(mut rec) => {
                    rec.v = v;
                    self.save(&mut rec)?;
                }
            }
        }
        for mut rec in old.into_values().filter(|s| !s.v.removed) {
            rec.v.removed = true;
            self.save(&mut rec)?;
        }
        self.meal_slots()
    }
}

/// The meal whose window holds this time, else one without a window, else the last to start.
fn suggested_meal(slots: &[Rec<MealSlot>], min: i32) -> i64 {
    let live = || slots.iter().filter(|s| !s.v.removed);
    let inside = |s: &&Rec<MealSlot>| match (s.v.from_min, s.v.to_min) {
        (Some(a), Some(b)) if a <= b => min >= a && min < b,
        // Over midnight.
        (Some(a), Some(b)) => min >= a || min < b,
        _ => false,
    };
    let started = |s: &&Rec<MealSlot>| s.v.from_min.is_some_and(|a| a <= min);
    live()
        .find(inside)
        .or_else(|| live().find(|s| s.v.from_min.is_none()))
        .or_else(|| live().filter(started).max_by_key(|s| s.v.from_min))
        .or_else(|| live().max_by_key(|s| s.v.from_min))
        .map_or(0, |s| s.id)
}
