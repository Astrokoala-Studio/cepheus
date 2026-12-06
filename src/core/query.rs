use super::*;
use base64::{
    Engine,
    engine::general_purpose::{URL_SAFE, URL_SAFE_NO_PAD},
};
use serde_json::Map;
use std::{
    cmp::Ordering,
    collections::{BTreeMap, BTreeSet},
    time::{Duration, Instant},
};

const MAX_BYTES: usize = 4 * 1024 * 1024;
fn invalid(message: impl Into<String>) -> ModelError {
    ModelError::new("INVALID_QUERY", message)
}
fn missing() -> Value {
    json!({"$missing":true})
}
fn object(raw: &Value) -> ModelResult<&Map<String, Value>> {
    raw.as_object()
        .ok_or_else(|| invalid("Expected an object."))
}
fn keys(map: &Map<String, Value>, allowed: &[&str]) -> ModelResult<()> {
    if map.keys().any(|key| !allowed.contains(&key.as_str())) {
        return Err(invalid("Unknown query parameter."));
    }
    Ok(())
}
fn bounded(raw: &Value, fallback: usize, max: usize) -> ModelResult<usize> {
    if raw.is_null() {
        return Ok(fallback);
    }
    raw.as_u64()
        .filter(|&n| n >= 1 && n <= max as u64)
        .map(|n| n as usize)
        .ok_or_else(|| invalid(format!("Expected integer from 1 to {max}.")))
}
/// Item counts have no ceiling: omitted means "all rows the response budget allows".
fn items_limit(raw: &Value) -> ModelResult<usize> {
    if raw.is_null() {
        return Ok(usize::MAX);
    }
    raw.as_u64()
        .filter(|&n| n >= 1)
        .map(|n| usize::try_from(n).unwrap_or(usize::MAX))
        .ok_or_else(|| invalid("Expected a positive integer.".to_string()))
}
fn kind(raw: &Value) -> ModelResult<&'static str> {
    match raw.as_str() {
        Some("objects") => Ok("object"),
        Some("relations") => Ok("edge"),
        Some("groups") => Ok("group"),
        _ => Err(invalid("Invalid from collection.")),
    }
}
pub(super) fn validate_value(value: &Value, depth: usize) -> ModelResult<()> {
    if depth > 32 {
        return Err(invalid("Value nesting exceeds 32."));
    }
    match value {
        Value::Null | Value::String(_) | Value::Bool(_) => return Ok(()),
        Value::Number(number)
            if number.is_f64()
                || number
                    .as_f64()
                    .is_some_and(|n| n.abs() <= 9007199254740991.0) =>
        {
            return Ok(());
        }
        Value::Array(items) => {
            for v in items {
                validate_value(v, depth + 1)?;
            }
            return Ok(());
        }
        Value::Object(map) if map.len() == 1 => {
            if value["$ref"]
                .as_str()
                .is_some_and(|id| valid_identifier(&nfc(id)))
            {
                return Ok(());
            }
            if let Some(map) = value["$map"].as_object() {
                for v in map.values() {
                    validate_value(v, depth + 1)?;
                }
                return Ok(());
            }
        }
        _ => {}
    }
    Err(invalid(
        "Invalid model value; mappings use $map and references use $ref.",
    ))
}

enum Filter {
    All(Vec<Self>),
    Any(Vec<Self>),
    Search(String),
    Compare {
        field: Value,
        op: String,
        expected: Value,
        prepared: Matcher,
    },
}

enum Matcher {
    Reference(String),
    Identity(String),
    Canonical(String),
    Alternatives(Vec<Self>),
    Identities(BTreeSet<String>),
}
impl Matcher {
    fn new(value: &Value, identity: bool) -> Self {
        if let Some(id) = value["$ref"].as_str() {
            Self::Reference(nfc(id))
        } else if identity && value.is_string() {
            Self::Identity(nfc(text(value)))
        } else {
            Self::Canonical(canonical(value))
        }
    }
    fn matches(&self, value: &Value) -> bool {
        match self {
            Self::Reference(id) => value["$ref"] == *id,
            Self::Identity(id) => value == id,
            Self::Canonical(expected) => canonical(value) == *expected,
            Self::Alternatives(options) => options.iter().any(|option| option.matches(value)),
            Self::Identities(options) => value.as_str().is_some_and(|item| options.contains(item)),
        }
    }
}

pub struct ModelQuery<'a> {
    store: &'a ModelStore,
    started: Instant,
}
impl<'a> ModelQuery<'a> {
    pub fn new(store: &'a ModelStore) -> Self {
        Self {
            store,
            started: Instant::now(),
        }
    }
    fn tick(&self) -> ModelResult<()> {
        if self.started.elapsed() > Duration::from_secs(2) {
            return Err(ModelError::new(
                "QUERY_BUDGET_EXCEEDED",
                "Query exceeded its execution budget.",
            ));
        }
        Ok(())
    }

    pub fn run(mut self, method: &str, input: Value) -> ModelResult<Value> {
        let allowed: &[&str] = match method {
            "model_status" => &["diagnosticCursor", "limit"],
            "model_get" => &["targets", "select", "sources"],
            "model_query" => &["query", "sources", "limit", "cursor"],
            "model_describe" => &["section", "from", "type", "where", "limit", "cursor"],
            "model_neighbors" => &[
                "ids",
                "direction",
                "edgeWhere",
                "groupWhere",
                "includeGroups",
                "depth",
                "nodeLimit",
                "edgeLimit",
                "groupLimit",
                "membershipLimit",
            ],
            _ => return Err(ModelError::new("UNKNOWN_TOOL", method)),
        };
        let parameters = object(&input)?;
        let mut all = vec!["project", "atRevision", "requireFresh"];
        all.extend(allowed);
        keys(parameters, &all)?;
        for flag in ["requireFresh", "sources", "includeGroups"] {
            if parameters
                .get(flag)
                .is_some_and(|value| !value.is_boolean())
            {
                return Err(invalid(format!("{flag} must be boolean.")));
            }
        }
        if parameters
            .get("atRevision")
            .is_some_and(|value| !value.is_i64() && !value.is_u64())
        {
            return Err(invalid("atRevision must be an integer."));
        }
        self.started = Instant::now();
        let mut state = self.store.status();
        if method != "model_status" {
            if self.store.revision == 0 {
                return Err(ModelError::with_details(
                    "MODEL_NOT_READY",
                    "No valid model has been published.",
                    Self::compilation_details(&state),
                ));
            }
            if parameters.contains_key("atRevision") && input["atRevision"] != self.store.revision {
                return Err(ModelError::new(
                    "REVISION_CHANGED",
                    "Model revision changed.",
                ));
            }
            if input["requireFresh"] == true && self.store.stale() {
                return Err(ModelError::with_details(
                    "MODEL_NOT_CURRENT",
                    "Source changes have not been published.",
                    Self::compilation_details(&state),
                ));
            }
        }
        let response = match method {
            "model_status" => self.status(&input, &state)?,
            "model_get" => self.get(&input)?,
            "model_query" => self.query(&input)?,
            "model_describe" => self.describe(&input)?,
            "model_neighbors" => self.neighbors(&input)?,
            _ => unreachable!(),
        };
        let result = state.as_object_mut().unwrap();
        result.shift_remove("diagnostics");
        result.shift_remove("stats");
        result.extend(response.as_object().unwrap().clone());
        if state.to_string().len() > MAX_BYTES {
            return Err(ModelError::new(
                "FIELD_TOO_LARGE",
                "Response exceeds 64 KiB. Select fewer fields or read the source file.",
            ));
        }
        self.tick()?;
        Ok(state)
    }

    pub(super) fn compilation_details(state: &Value) -> Value {
        let mut diagnostics = Vec::new();
        let mut bytes = 0;
        for row in state["diagnostics"]
            .as_array()
            .into_iter()
            .flatten()
            .take(10)
        {
            bytes += row.to_string().len();
            if bytes > 16384 {
                break;
            }
            diagnostics.push(row);
        }
        json!({"revision":state["revision"],"stale":state["stale"],"diagnostics":diagnostics,
            "diagnosticCount":state["diagnosticCount"],"diagnosticsTruncated":state["diagnosticCount"].as_u64().unwrap_or(0)>diagnostics.len() as u64,
            "hint":"Fix the source diagnostics and query again. Use model_status for paginated diagnostics."})
    }
    fn cursor(&self, offset: usize, hash: &str, generation: u64) -> String {
        URL_SAFE.encode(json!({"session":self.store.session,"revision":generation,"query":hash,"offset":offset}).to_string())
    }
    fn decode_cursor(&self, raw: &Value, hash: &str, generation: u64) -> ModelResult<usize> {
        if raw.is_null() {
            return Ok(0);
        }
        let problem = || invalid("Invalid cursor.");
        let raw = raw
            .as_str()
            .filter(|raw| raw.len() <= 2048)
            .ok_or_else(problem)?;
        let data = URL_SAFE
            .decode(raw)
            .or_else(|_| URL_SAFE_NO_PAD.decode(raw))
            .map_err(|_| problem())?;
        let data: Value = serde_json::from_slice(&data).map_err(|_| problem())?;
        object(&data)?;
        if data["session"] != self.store.session || data["revision"] != generation {
            return Err(ModelError::new(
                "REVISION_CHANGED",
                "Cursor version has expired.",
            ));
        }
        let offset = data["offset"]
            .as_u64()
            .filter(|&n| n <= self.store.max_records as u64 * 64);
        if data["query"] != hash || offset.is_none() {
            return Err(invalid("Cursor does not match query."));
        }
        Ok(offset.unwrap() as usize)
    }
    fn status(&self, input: &Value, state: &Value) -> ModelResult<Value> {
        let all = state["diagnostics"].as_array().unwrap();
        let limit = items_limit(&input["limit"])?;
        let hash = hash(canonical(&state["diagnostics"]));
        let offset =
            self.decode_cursor(&input["diagnosticCursor"], &hash, self.store.generation)?;
        let mut rows = Vec::new();
        let mut bytes = 0;
        for row in all.iter().skip(offset).take(limit) {
            bytes += row.to_string().len();
            if bytes > 49152 && !rows.is_empty() {
                break;
            }
            rows.push(row);
        }
        let mut out = state.clone();
        out["diagnostics"] = json!(rows);
        out["nextCursor"] = json!((offset + rows.len() < all.len()).then(|| self.cursor(
            offset + rows.len(),
            &hash,
            self.store.generation
        )));
        Ok(out)
    }

    pub fn field(&self, raw: &Value, kind: &str) -> ModelResult<Value> {
        let spec = match raw.as_str() {
            Some(raw) => match raw.strip_prefix('$') {
                Some(meta) => json!({"meta":meta}),
                None => json!({"property":raw.split('.').collect::<Vec<_>>()}),
            },
            None => raw.clone(),
        };
        let map = object(&spec)?;
        keys(map, &["meta", "property"])?;
        if map.contains_key("meta") == map.contains_key("property") {
            return Err(invalid("Field needs exactly one of meta or property."));
        }
        if let Some(meta) = map.get("meta") {
            let allowed = match kind {
                "edge" => ["source", "target"],
                "group" => ["id", "members"],
                _ => ["id", "type"],
            };
            if !meta.as_str().is_some_and(|name| allowed.contains(&name)) {
                return Err(invalid("Invalid metadata field."));
            }
            return Ok(spec);
        }
        let path = spec["property"]
            .as_array()
            .filter(|path| !path.is_empty() && path.len() <= 32)
            .and_then(|path| {
                path.iter()
                    .map(|v| v.as_str().filter(|s| !s.is_empty()).map(nfc))
                    .collect::<Option<Vec<_>>>()
            })
            .ok_or_else(|| invalid("Invalid property path."))?;
        Ok(json!({"property":path}))
    }

    fn value<'r>(&self, record: &'r Value, spec: &Value) -> Option<&'r Value> {
        if let Some(meta) = spec["meta"].as_str() {
            return Some(&record[meta]);
        }
        let mut map = &record["props"];
        let mut value = None;
        for segment in spec["property"].as_array()? {
            value = map.get(segment.as_str()?);
            map = &value?["$map"];
        }
        value
    }
    pub fn field_value(&self, record: &Value, spec: &Value) -> Value {
        self.value(record, spec).cloned().unwrap_or_else(missing)
    }

    pub fn compare_value(&self, a: &Value, b: &Value) -> Ordering {
        fn rank(value: &Value) -> u8 {
            if value["$missing"] == true {
                return 8;
            }
            match value_kind(value) {
                "number" => 0,
                "text" => 1,
                "boolean" => 2,
                "reference" => 3,
                "list" => 4,
                "map" => 5,
                _ => 7,
            }
        }
        rank(a).cmp(&rank(b)).then_with(|| {
            if let (Some(a), Some(b)) = (a.as_f64(), b.as_f64()) {
                a.total_cmp(&b)
            } else if let (Some(a), Some(b)) = (a.as_str(), b.as_str()) {
                a.cmp(b)
            } else {
                canonical(a).cmp(&canonical(b))
            }
        })
    }

    fn filter(
        &self,
        raw: &Value,
        kind: &str,
        depth: usize,
        count: &mut usize,
    ) -> ModelResult<Filter> {
        if raw.is_null() {
            return Ok(Filter::All(Vec::new()));
        }
        *count += 1;
        if depth > 4 || *count > 64 {
            return Err(invalid("Filter is too complex."));
        }
        let spec = object(raw)?;
        if let Some(op) = raw["op"].as_str().filter(|_| raw["field"].is_object()) {
            keys(spec, &["field", "op", "value"])?;
            if !spec.contains_key("value") && op != "exists" {
                return Err(invalid("Missing filter value."));
            }
            let expected = if op == "exists" && raw["value"].is_null() {
                json!(true)
            } else {
                raw["value"].clone()
            };
            return self.comparison(self.field(&raw["field"], kind)?, op, expected);
        }
        let mut filters = Vec::new();
        for (key, value) in spec {
            if key == "$search" {
                let needle = value
                    .as_str()
                    .filter(|s| !s.trim().is_empty() && len16(s) <= 128)
                    .ok_or_else(|| invalid("$search needs 1–128 characters of text."))?;
                *count += 1;
                if *count > 64 {
                    return Err(invalid("Filter is too complex."));
                }
                filters.push(Filter::Search(nfc(needle.trim()).to_lowercase()));
            } else if key == "$and" || key == "$or" {
                let values = value
                    .as_array()
                    .filter(|v| !v.is_empty() && v.len() <= 32)
                    .ok_or_else(|| invalid("Logical operator requires 1–32 filters."))?;
                let tests = values
                    .iter()
                    .map(|v| self.filter(v, kind, depth + 1, count))
                    .collect::<ModelResult<_>>()?;
                filters.push(if key == "$and" {
                    Filter::All(tests)
                } else {
                    Filter::Any(tests)
                });
            } else {
                let field = self.field(&json!(key), kind)?;
                if let Some(map) = value
                    .as_object()
                    .filter(|m| !m.contains_key("$ref") && !m.contains_key("$map"))
                {
                    if map.is_empty() {
                        return Err(invalid("Empty operator expression."));
                    }
                    for (op, wanted) in map {
                        *count += 1;
                        let op = op
                            .strip_prefix('$')
                            .filter(|_| *count <= 64)
                            .ok_or_else(|| invalid("Invalid filter operator."))?;
                        filters.push(self.comparison(field.clone(), op, wanted.clone())?);
                    }
                } else {
                    *count += 1;
                    if *count > 64 {
                        return Err(invalid("Filter is too complex."));
                    }
                    filters.push(self.comparison(field, "eq", value.clone())?);
                }
            }
        }
        Ok(Filter::All(filters))
    }
    fn comparison(&self, field: Value, op: &str, expected: Value) -> ModelResult<Filter> {
        if ![
            "exists", "eq", "ne", "in", "lt", "lte", "gt", "gte", "contains",
        ]
        .contains(&op)
        {
            return Err(invalid(format!("Unknown operator: {op}")));
        }
        let identity = ["id", "type", "source", "target"].contains(&text(&field["meta"]));
        let prepared = match op {
            "exists" => {
                if !expected.is_boolean() {
                    return Err(invalid("$exists requires boolean."));
                }
                Matcher::new(&expected, false)
            }
            "in" => {
                let values = expected
                    .as_array()
                    .filter(|v| !v.is_empty() && v.len() <= 100)
                    .ok_or_else(|| invalid("$in requires 1–100 values."))?;
                for value in values {
                    validate_value(value, 0)?;
                }
                if identity && values.iter().all(Value::is_string) {
                    Matcher::Identities(values.iter().map(|v| nfc(text(v))).collect())
                } else {
                    Matcher::Alternatives(
                        values.iter().map(|v| Matcher::new(v, identity)).collect(),
                    )
                }
            }
            _ => {
                validate_value(&expected, 0)?;
                if ["lt", "lte", "gt", "gte"].contains(&op) && !expected.is_number() {
                    return Err(invalid("Range comparison requires a number."));
                }
                Matcher::new(&expected, identity)
            }
        };
        Ok(Filter::Compare {
            field,
            op: op.into(),
            expected,
            prepared,
        })
    }
    fn test(&self, filter: &Filter, record: &Value) -> ModelResult<bool> {
        self.tick()?;
        match filter {
            Filter::All(tests) => {
                for test in tests {
                    if !self.test(test, record)? {
                        return Ok(false);
                    }
                }
                Ok(true)
            }
            Filter::Any(tests) => {
                for test in tests {
                    if self.test(test, record)? {
                        return Ok(true);
                    }
                }
                Ok(false)
            }
            Filter::Search(needle) => {
                fn flatten(value: &Value, depth: usize) -> String {
                    match value {
                        Value::Null => String::new(),
                        Value::String(s) => s.clone(),
                        Value::Bool(_) | Value::Number(_) => value.to_string(),
                        Value::Array(items) if depth <= 8 => items
                            .iter()
                            .map(|v| flatten(v, depth + 1))
                            .collect::<Vec<_>>()
                            .join("\n"),
                        Value::Object(map) if depth <= 8 => map
                            .values()
                            .map(|v| flatten(v, depth + 1))
                            .collect::<Vec<_>>()
                            .join("\n"),
                        _ => String::new(),
                    }
                }
                let content = ["id", "type", "source", "target", "props", "members"]
                    .map(|key| {
                        if ["props", "members"].contains(&key) {
                            flatten(&record[key], 0)
                        } else {
                            record[key].as_str().unwrap_or("null").to_owned()
                        }
                    })
                    .join("\n")
                    .to_lowercase();
                Ok(content.contains(needle))
            }
            Filter::Compare {
                field,
                op,
                expected,
                prepared,
            } => {
                let value = self.value(record, field);
                if op == "exists" {
                    return Ok(value.is_some() == (expected == true));
                }
                let Some(value) = value else {
                    return Ok(false);
                };
                let numbers = value.as_f64().zip(expected.as_f64());
                Ok(match op.as_str() {
                    "eq" | "in" => prepared.matches(value),
                    "ne" => !prepared.matches(value),
                    "contains" => value
                        .as_array()
                        .is_some_and(|items| items.iter().any(|v| prepared.matches(v))),
                    "lt" => numbers.is_some_and(|(a, b)| a < b),
                    "lte" => numbers.is_some_and(|(a, b)| a <= b),
                    "gt" => numbers.is_some_and(|(a, b)| a > b),
                    "gte" => numbers.is_some_and(|(a, b)| a >= b),
                    _ => false,
                })
            }
        }
    }
    pub fn filter_matches(&self, raw: &Value, kind: &str, record: &Value) -> ModelResult<bool> {
        self.test(&self.filter(raw, kind, 0, &mut 0)?, record)
    }
    fn collection(&self, kind: &str, ty: &Value) -> ModelResult<impl Iterator<Item = &'a Value>> {
        if !ty.is_null() && (kind != "object" || !ty.is_string()) {
            return Err(invalid("type applies to objects only and must be text."));
        }
        let keys = if ty.is_null() {
            self.store.by_kind.get(kind)
        } else {
            self.store.by_type.get(&nfc(text(ty)))
        };
        let store = self.store;
        Ok(keys
            .into_iter()
            .flatten()
            .filter_map(move |key| store.record(key)))
    }
    fn columns(&self, raw: &Value, kind: &str) -> ModelResult<Vec<Value>> {
        if raw.is_null() {
            let fields: &[&str] = match kind {
                "edge" => &["source", "target"],
                "group" => &["id"],
                _ => &["id", "type"],
            };
            return Ok(fields.iter().map(|name| json!({"meta":name})).collect());
        }
        raw.as_array()
            .filter(|v| !v.is_empty() && v.len() <= 32)
            .ok_or_else(|| invalid("select requires 1–32 fields."))?
            .iter()
            .map(|v| self.field(v, kind))
            .collect()
    }
    fn get(&self, input: &Value) -> ModelResult<Value> {
        let targets = input["targets"]
            .as_array()
            .filter(|v| !v.is_empty() && v.len() <= 100)
            .ok_or_else(|| invalid("targets requires 1–100 identities."))?;
        let mut rows = Vec::new();
        for target in targets {
            self.tick()?;
            let key = target_key(target).ok_or_else(|| invalid("Expected id or source/target."))?;
            let Some(record) = self.store.record(&key) else {
                rows.push(json!({"identity":target,"found":false}));
                continue;
            };
            let sources = input["sources"] == true;
            if let Some(select) = input.get("select") {
                let columns = self.columns(select, text(&record["kind"]))?;
                let values = columns
                    .iter()
                    .map(|field| self.field_value(record, field))
                    .collect::<Vec<_>>();
                let mut row =
                    json!({"identity":target,"found":true,"columns":columns,"values":values});
                if sources {
                    row["origins"] = record["origins"].clone();
                }
                rows.push(row);
            } else {
                let mut record = record.as_object().unwrap().clone();
                record.shift_remove("key");
                if !sources {
                    for key in ["origins", "sources", "referenceOrigins"] {
                        record.shift_remove(key);
                    }
                }
                rows.push(json!({"identity":target,"found":true,"record":record}));
            }
        }
        Ok(json!({"items":rows}))
    }

    fn query(&self, input: &Value) -> ModelResult<Value> {
        let q = &input["query"];
        keys(
            object(q)?,
            &["from", "type", "where", "select", "sort", "aggregate"],
        )?;
        let kind = kind(&q["from"])?;
        if q.get("type")
            .is_some_and(|ty| kind != "object" || !ty.is_string())
        {
            return Err(invalid("Invalid type selector."));
        }
        let filter = self.filter(&q["where"], kind, 0, &mut 0)?;
        let columns = self.columns(&q["select"], kind)?;
        let mut order = Vec::new();
        if let Some(sort) = q.get("sort") {
            let sort = object(sort)?;
            if sort.len() > 4 {
                return Err(invalid("At most four sort fields."));
            }
            for (name, direction) in sort {
                let direction = direction
                    .as_i64()
                    .filter(|&v| v == 1 || v == -1)
                    .ok_or_else(|| invalid("Sort direction must be 1 or -1."))?;
                order.push((self.field(&json!(name), kind)?, direction));
            }
        }
        let limit = items_limit(&input["limit"])?;
        let hash = hash(canonical(
            &json!({"query":q,"sources":input["sources"]==true,"project":input["project"]}),
        ));
        let offset = self.decode_cursor(&input["cursor"], &hash, self.store.revision)?;
        let mut matches = Vec::new();
        for record in self.collection(kind, &q["type"])? {
            if self.test(&filter, record)? {
                matches.push(record);
            }
        }
        if let Some(aggregate) = q.get("aggregate") {
            if q.get("select").is_some() || q.get("sort").is_some() {
                return Err(invalid("Aggregate cannot use select/sort."));
            }
            keys(object(aggregate)?, &["op", "groupBy"])?;
            if aggregate["op"] != "count" {
                return Err(invalid("Unsupported aggregate."));
            }
            let Some(group_by) = aggregate.get("groupBy") else {
                return Ok(json!({"count":matches.len(),"coverage":"complete","truncated":false}));
            };
            let field = self.field(group_by, kind)?;
            let mut groups: BTreeMap<String, (Value, usize)> = BTreeMap::new();
            for record in matches {
                self.tick()?;
                let value = self.field_value(record, &field);
                if value["$missing"] != true && ["map", "list"].contains(&value_kind(&value)) {
                    return Err(ModelError::new(
                        "UNSUPPORTED_GROUP_VALUE",
                        "Group by scalar fields only.",
                    ));
                }
                groups.entry(canonical(&value)).or_insert((value, 0)).1 += 1;
            }
            return self.page(
                groups
                    .into_values()
                    .map(|(value, count)| json!({"value":value,"count":count})),
                offset,
                limit,
                &hash,
                "groups",
            );
        }
        let missing = missing();
        let mut expired = false;
        matches.sort_by(|a, b| {
            if self.tick().is_err() {
                expired = true;
            }
            for (field, direction) in &order {
                let cmp = self.compare_value(
                    self.value(a, field).unwrap_or(&missing),
                    self.value(b, field).unwrap_or(&missing),
                );
                if cmp != Ordering::Equal {
                    return if *direction == 1 { cmp } else { cmp.reverse() };
                }
            }
            if kind == "edge" {
                text(&a["source"])
                    .cmp(text(&b["source"]))
                    .then_with(|| text(&a["target"]).cmp(text(&b["target"])))
            } else {
                text(&a["id"]).cmp(text(&b["id"]))
            }
        });
        if expired {
            self.tick()?;
        }
        let sources = input["sources"] == true;
        let rows=matches.into_iter().map(|record|{
            let mut row=json!({"values":columns.iter().map(|field|self.field_value(record,field)).collect::<Vec<_>>()});
            if sources{row["origins"]=record["origins"].clone();}
            row
        });
        let mut result = self.page(rows, offset, limit, &hash, "items")?;
        let items = result
            .as_object_mut()
            .unwrap()
            .shift_remove("items")
            .unwrap();
        let items = items.as_array().unwrap();
        result["columns"] = json!(columns);
        result["rows"] = json!(items.iter().map(|item| &item["values"]).collect::<Vec<_>>());
        if sources {
            result["origins"] = json!(
                items
                    .iter()
                    .map(|item| &item["origins"])
                    .collect::<Vec<_>>()
            );
        }
        Ok(result)
    }

    fn page(
        &self,
        all: impl Iterator<Item = Value>,
        offset: usize,
        limit: usize,
        hash: &str,
        key: &str,
    ) -> ModelResult<Value> {
        let mut rows = Vec::new();
        let mut more = false;
        let mut bytes = 2048;
        for item in all.skip(offset) {
            self.tick()?;
            let size = item.to_string().len();
            if rows.len() == limit || bytes + size > MAX_BYTES - 4096 {
                if rows.is_empty() {
                    return Err(ModelError::new(
                        "FIELD_TOO_LARGE",
                        "Projected row exceeds response budget.",
                    ));
                }
                more = true;
                break;
            }
            rows.push(item);
            bytes += size;
        }
        Ok(
            json!({key:rows,"truncated":more,"coverage":if more{"page"}else{"complete"},
            "nextCursor":more.then(||self.cursor(offset+rows.len(),hash,self.store.revision))}),
        )
    }

    fn describe(&self, input: &Value) -> ModelResult<Value> {
        let section = input["section"].as_str().unwrap_or("types");
        if !input["section"].is_null() && !input["section"].is_string() {
            return Err(invalid("Unknown describe section."));
        }
        let kind = if input["from"].is_null() {
            "object"
        } else {
            kind(&input["from"])?
        };
        if input.get("where").is_some() && section != "schema" {
            return Err(invalid("where applies to the schema section only."));
        }
        let mut rows = BTreeMap::<String, Value>::new();
        let mut schema = ModelSchema::new(self.store);
        match section {
            "types" => {
                for (ty, records) in &self.store.by_type {
                    self.tick()?;
                    rows.insert(ty.clone(), json!({"type":ty,"count":records.len()}));
                }
            }
            "properties" => {
                fn visit(
                    query: &ModelQuery<'_>,
                    rows: &mut BTreeMap<String, Value>,
                    path: Vec<String>,
                    value: &Value,
                ) -> ModelResult<()> {
                    query.tick()?;
                    let kind = value_kind(value);
                    let key = canonical(&json!([path, kind]));
                    let row = rows
                        .entry(key)
                        .or_insert_with(|| json!({"property":path,"valueKind":kind,"count":0}));
                    row["count"] = json!(row["count"].as_u64().unwrap() + 1);
                    if let Some(contents) = value["$map"].as_object() {
                        for (key, value) in contents {
                            let mut child = path.clone();
                            child.push(key.clone());
                            visit(query, rows, child, value)?;
                        }
                    }
                    Ok(())
                }
                for record in self.collection(kind, &input["type"])? {
                    self.tick()?;
                    for (key, value) in record["props"].as_object().unwrap() {
                        visit(self, &mut rows, vec![key.clone()], value)?;
                    }
                }
            }
            "schema" => {
                let test = self.filter(&input["where"], kind, 0, &mut 0)?;
                for record in self.collection(kind, &input["type"])? {
                    if self.test(&test, record)? {
                        schema.scan(std::iter::once(record))?;
                    }
                }
            }
            _ => return Err(invalid("Unknown describe section.")),
        }
        let hash = hash(canonical(
            &json!({"section":section,"from":input["from"],"type":input["type"],"where":input["where"],"project":input["project"]}),
        ));
        let offset = self.decode_cursor(&input["cursor"], &hash, self.store.revision)?;
        let limit = items_limit(&input["limit"])?;
        if section == "schema" {
            let mut result = self.page(
                schema.fields.keys().map(|key| schema.field(key)),
                offset,
                limit,
                &hash,
                "items",
            )?;
            result["schemaKind"] = json!("observed");
            result["totalRecords"] = json!(schema.total_records);
            result["fieldCount"] = json!(schema.fields.len());
            Ok(result)
        } else {
            self.page(rows.into_values(), offset, limit, &hash, "items")
        }
    }

    fn neighbors(&self, input: &Value) -> ModelResult<Value> {
        let ids = input["ids"]
            .as_array()
            .filter(|v| !v.is_empty())
            .and_then(|ids| {
                ids.iter()
                    .map(|id| id.as_str().map(nfc))
                    .collect::<Option<Vec<_>>>()
            })
            .ok_or_else(|| invalid("ids requires at least one object ID."))?;
        let depth = bounded(&input["depth"], 1, 3)?;
        let node_limit = items_limit(&input["nodeLimit"])?;
        let edge_limit = items_limit(&input["edgeLimit"])?;
        let group_limit = items_limit(&input["groupLimit"])?;
        let member_limit = items_limit(&input["membershipLimit"])?;
        let direction = if input["direction"].is_null() {
            "both"
        } else {
            text(&input["direction"])
        };
        if !["in", "out", "both"].contains(&direction) {
            return Err(invalid("Invalid direction."));
        }
        let edge_test = self.filter(&input["edgeWhere"], "edge", 0, &mut 0)?;
        let group_test = self.filter(&input["groupWhere"], "group", 0, &mut 0)?;
        let mut nodes = Map::new();
        let mut edges = Map::new();
        let mut groups = Map::new();
        let mut memberships = Vec::new();
        let mut visited = BTreeSet::new();
        let mut truncated = false;
        let add_node = |id: &str, nodes: &mut Map<String, Value>, truncated: &mut bool| {
            if nodes.contains_key(id) {
                return true;
            }
            let Some(record) = self
                .store
                .record(&entity_key(id))
                .filter(|r| r["kind"] == "object")
            else {
                return false;
            };
            if nodes.len() >= node_limit {
                *truncated = true;
                return false;
            }
            nodes.insert(id.to_owned(), json!({"id":id,"type":record["type"]}));
            true
        };
        let mut frontier = ids;
        for id in &frontier {
            add_node(id, &mut nodes, &mut truncated);
        }
        for _ in 0..depth {
            let mut next = Vec::new();
            for id in frontier {
                self.tick()?;
                if !nodes.contains_key(&id) || !visited.insert(id.clone()) {
                    continue;
                }
                let outgoing = (direction != "in")
                    .then(|| self.store.outgoing.get(&id))
                    .flatten();
                let incoming = (direction != "out")
                    .then(|| self.store.incoming.get(&id))
                    .flatten();
                for key in outgoing
                    .into_iter()
                    .flatten()
                    .chain(incoming.into_iter().flatten())
                {
                    let record = self.store.record(key).unwrap();
                    if edges.contains_key(key) || !self.test(&edge_test, record)? {
                        continue;
                    }
                    if edges.len() >= edge_limit {
                        truncated = true;
                        break;
                    }
                    let other = if record["source"] == id {
                        text(&record["target"])
                    } else {
                        text(&record["source"])
                    };
                    if !add_node(other, &mut nodes, &mut truncated) {
                        continue;
                    }
                    edges.insert(key.clone(),json!({"source":record["source"],"target":record["target"],"props":record["props"]}));
                    next.push(other.to_owned());
                }
                if input["includeGroups"] == false {
                    continue;
                }
                for key in self.store.memberships.get(&id).into_iter().flatten() {
                    self.tick()?;
                    let record = self.store.record(key).unwrap();
                    let group = text(&record["id"]);
                    if groups.contains_key(group) || !self.test(&group_test, record)? {
                        continue;
                    }
                    if groups.len() >= group_limit {
                        truncated = true;
                        break;
                    }
                    let all = record["members"].as_array().unwrap();
                    let mut complete = true;
                    for member in all {
                        self.tick()?;
                        let member = text(member);
                        if memberships.len() >= member_limit
                            || !add_node(member, &mut nodes, &mut truncated)
                        {
                            complete = false;
                            truncated = true;
                            continue;
                        }
                        memberships.push(json!({"group":group,"member":member}));
                        next.push(member.to_owned());
                    }
                    groups.insert(group.into(),json!({"id":group,"props":record["props"],"memberCount":all.len(),"membersComplete":complete}));
                }
            }
            frontier = next;
        }
        Ok(
            json!({"nodes":nodes.into_values().collect::<Vec<_>>(),"edges":edges.into_values().collect::<Vec<_>>(),
            "groups":groups.into_values().collect::<Vec<_>>(),"memberships":memberships,
            "depth":depth,"truncated":truncated,"coverage":if truncated{"partial"}else{"complete"},"stopReason":truncated.then_some("budget")}),
        )
    }
}
pub(super) fn target_key(target: &Value) -> Option<String> {
    match target.as_object()?.len() {
        1 => Some(entity_key(&nfc(target["id"].as_str()?))),
        2 => Some(edge_key(
            &nfc(target["source"].as_str()?),
            &nfc(target["target"].as_str()?),
        )),
        _ => None,
    }
}
