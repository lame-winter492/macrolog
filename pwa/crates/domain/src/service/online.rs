//! Scanned codes and Open Food Facts (§4.14). Nothing leaves the device unless the user has
//! allowed lookups.

use super::*;
use crate::codes::{self, Code};
use crate::energy::EnergyShare;
use crate::off;

#[derive(Deserialize)]
struct LookupArgs {
    code: String,
    format: Option<String>,
}
#[derive(Deserialize)]
struct QueryArg {
    query: String,
}

fn problem(kind: &str, code: Option<&str>) -> Value {
    json!({ "kind": kind, "code": code })
}

fn rate_limited(code: Option<&str>, seconds: i64) -> Value {
    json!({ "kind": "rate_limited", "code": code, "retry_after_s": seconds })
}

impl<S: Store> E<'_, S> {
    /// Takes one call from our own limit. Gives the seconds to wait when there is none left.
    fn take_call(&mut self, search: bool) -> Result<Option<i64>> {
        let mut calls: OffCalls = self.setting("off_calls")?.unwrap_or_default();
        let now = self.now.secs;
        // A clock that was set back must not block lookups for hours.
        let recent = |t: &i64| *t > now - 60 && *t <= now;
        calls.product.retain(recent);
        calls.search.retain(recent);
        if calls.blocked_until > now + 3600 {
            calls.blocked_until = 0;
        }
        let (list, limit) = if search {
            (&mut calls.search, off::SEARCH_LIMIT)
        } else {
            (&mut calls.product, off::PRODUCT_LIMIT)
        };
        let full = if list.len() >= limit {
            list[0] + 60 - now
        } else {
            0
        };
        let wait = full.max(calls.blocked_until - now);
        if wait > 0 {
            return Ok(Some(wait));
        }
        list.push(now);
        self.put_setting("off_calls", &calls)?;
        Ok(None)
    }

    fn fetch(&self, url: String, op: &str, code: Option<&str>) -> Step {
        let lang = if self.now.lang == Lang::De {
            "de"
        } else {
            "en"
        };
        let min = self.now.local_min;
        let day = date::text(self.now.local_day);
        let local = format!("{day}T{:02}:{:02}", min / 60, min % 60);
        let resume = json!({
            "op": op, "code": code, "utc": self.now.utc, "local": local, "lang": lang,
        });
        Step::Fetch { url, resume }
    }

    pub(super) fn lookup_code(&mut self, a: &Value) -> Result<Step> {
        let p: LookupArgs = args(a)?;
        let text = p.code.trim();
        if text.is_empty() {
            return Err(Error::field("code", FieldCode::Required));
        }
        if let Some(f) = self.food_by_code(text)? {
            return self.own(&f, text);
        }
        let code = match codes::read(text, p.format.as_deref()) {
            Code::Custom(c) => return Ok(Step::Done(problem("custom", Some(&c)))),
            Code::Restricted(c) => return Ok(Step::Done(problem("restricted", Some(&c)))),
            Code::Invalid(c) => return Ok(Step::Done(problem("invalid", Some(&c)))),
            Code::Product(c) => c,
        };
        if let Some(f) = self.food_by_code(&code)? {
            return self.own(&f, &code);
        }
        if let Some(product) = super::catalog::by_code(&code) {
            let draft = product.draft();
            let check = self.check_draft(&draft.to_food(), None)?;
            return Ok(Step::Done(json!({
                "kind": "found", "code": code, "draft": draft, "check": check,
                "cached": false, "catalog_source": product.source,
            })));
        }
        if self.set.online_lookup != Some(true) {
            return Ok(Step::Done(problem("lookup_off", Some(&code))));
        }
        let cached = self.cached(&code)?;
        let fresh = |c: &&Rec<OffCache>| {
            date::instant_secs(&c.v.fetched_at).is_some_and(|t| self.now.secs - t < off::CACHE_SECS)
        };
        if let Some(c) = cached.as_ref().filter(fresh) {
            return self.found(&code, &c.v.reply, true).map(Step::Done);
        }
        if let Some(wait) = self.take_call(false)? {
            return Ok(Step::Done(match cached {
                Some(c) => self.found(&code, &c.v.reply, true)?,
                None => rate_limited(Some(&code), wait),
            }));
        }
        Ok(self.fetch(off::product_url(&code), "lookup_code", Some(&code)))
    }

    fn own(&self, f: &Rec<Food>, code: &str) -> Result<Step> {
        Ok(Step::Done(
            json!({ "kind": "own", "code": code, "food": self.food_out(f)? }),
        ))
    }

    pub(super) fn search_catalog(&self, a: &Value) -> Result<Value> {
        let query = args::<QueryArg>(a)?.query;
        if query.chars().count() > MAX_TEXT {
            return Err(Error::field("query", FieldCode::OutOfRange));
        }
        let mut items = Vec::new();
        for product in super::catalog::search(&query) {
            let draft = product.draft();
            if self
                .food_by_code(draft.code.as_deref().unwrap_or_default())?
                .is_some()
            {
                continue;
            }
            let n = crate::energy::available(&draft.nutrients, draft.carb_basis);
            items.push(json!({
                "draft": draft, "share": EnergyShare::of(&n), "source": product.source,
            }));
        }
        Ok(json!(items))
    }

    pub(super) fn search_online(&mut self, a: &Value) -> Result<Step> {
        let query = args::<QueryArg>(a)?.query;
        let query = query.trim();
        if query.is_empty() {
            return Err(Error::field("query", FieldCode::Required));
        }
        if query.chars().count() > MAX_TEXT {
            return Err(Error::field("query", FieldCode::OutOfRange));
        }
        if self.set.online_lookup != Some(true) {
            return Ok(Step::Done(problem("lookup_off", None)));
        }
        if let Some(wait) = self.take_call(true)? {
            return Ok(Step::Done(rate_limited(None, wait)));
        }
        Ok(self.fetch(off::search_url(query, self.now.lang), "search_online", None))
    }

    fn cached(&self, code: &str) -> Result<Option<Rec<OffCache>>> {
        let found = self.list::<OffCache>(Filter::Is("code", code.into()))?;
        Ok(found.into_iter().next())
    }

    fn found(&self, code: &str, product: &Value, cached: bool) -> Result<Value> {
        let draft = off::draft(product, Some(code.to_string()), self.now.lang);
        let check = self.check_draft(&draft.to_food(), None)?;
        Ok(json!({
            "kind": "found", "code": code, "draft": draft, "check": check, "cached": cached,
        }))
    }

    pub(super) fn resume_online(&mut self, token: &Value, reply: &Reply) -> Result<Value> {
        let wait = reply.retry_after_s.unwrap_or(60).clamp(1, 3600);
        if reply.status == 429 {
            let mut calls: OffCalls = self.setting("off_calls")?.unwrap_or_default();
            calls.blocked_until = self.now.secs + wait;
            self.put_setting("off_calls", &calls)?;
        }
        // The site answers 404 with a normal body when it doesn't know a product. Anything
        // else, such as a login page of a hotel network, counts as no connection.
        let body: Option<Value> = match reply.status {
            200 | 404 => serde_json::from_str(&reply.body)
                .ok()
                .filter(Value::is_object),
            _ => None,
        };
        match token["op"].as_str() {
            Some("lookup_code") => {
                let code = token["code"]
                    .as_str()
                    .ok_or_else(|| Error::bad_request("The token has no code"))?;
                self.product_reply(code, body, (reply.status == 429).then_some(wait))
            }
            Some("search_online") if reply.status == 429 => Ok(rate_limited(None, wait)),
            Some("search_online") => self.search_reply(body),
            _ => Err(Error::bad_request("Unknown token")),
        }
    }

    fn product_reply(
        &mut self,
        code: &str,
        body: Option<Value>,
        wait: Option<i64>,
    ) -> Result<Value> {
        let cached = self.cached(code)?;
        let Some(body) = body else {
            return Ok(match (cached, wait) {
                // Better an old answer than none.
                (Some(c), _) => self.found(code, &c.v.reply, true)?,
                (None, Some(wait)) => rate_limited(Some(code), wait),
                (None, None) => problem("offline", Some(code)),
            });
        };
        let Some(product) = off::product(&body) else {
            return Ok(problem("not_found", Some(code)));
        };
        let v = OffCache {
            code: code.to_string(),
            fetched_at: self.now.utc.clone(),
            reply: product.clone(),
        };
        match cached {
            Some(mut rec) => {
                rec.v = v;
                self.save(&mut rec)?;
            }
            None => {
                self.add(v)?;
            }
        }
        self.found(code, product, false)
    }

    fn search_reply(&self, body: Option<Value>) -> Result<Value> {
        let Some(products) = body
            .as_ref()
            .and_then(|b| b["hits"].as_array().or_else(|| b["products"].as_array()))
        else {
            return Ok(problem("offline", None));
        };
        let mut items = Vec::new();
        let mut seen = std::collections::BTreeSet::new();
        // Keep the provider ranking within each market; Germany first in German.
        let mut products: Vec<_> = products.iter().collect();
        if self.now.lang == Lang::De {
            products.sort_by_key(|p| {
                !p["countries"]
                    .as_array()
                    .or_else(|| p["countries_tags"].as_array())
                    .is_some_and(|a| a.iter().any(|c| c.as_str() == Some("en:germany")))
            });
        }
        for p in products {
            let code = match codes::read(p["code"].as_str().unwrap_or_default(), None) {
                Code::Product(c) => Some(c),
                _ => None,
            };
            let draft = off::draft(p, code, self.now.lang);
            if draft.name.is_empty() || draft.code.as_ref().is_some_and(|c| !seen.insert(c.clone()))
            {
                continue;
            }
            let own = match &draft.code {
                Some(c) => self.food_by_code(c)?.map(|f| f.id),
                None => None,
            };
            let n = crate::energy::available(&draft.nutrients, draft.carb_basis);
            items.push(json!({
                "draft": draft, "share": EnergyShare::of(&n), "own_food_id": own,
            }));
        }
        Ok(json!({ "kind": "results", "items": items }))
    }
}
