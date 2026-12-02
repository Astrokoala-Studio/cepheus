use super::*;
use crate::core::{ModelQuery, ModelSchema, ModelStore, canonical};
use std::collections::{BTreeMap, BTreeSet, HashMap};

pub(super) fn invalid(message: impl Into<String>) -> ModelError {
    error("INVALID_QUERY", message)
}

pub(super) fn decode(source: &str) -> ModelResult<Value> {
    serde_json::from_str(source).map_err(|_| error("INVALID_JSON", "Invalid JSON or URL encoding."))
}

pub(super) fn check_keys(value: &Value, fields: &[&str]) -> ModelResult<()> {
    if value
        .as_object()
        .is_none_or(|map| map.keys().any(|key| !fields.contains(&key.as_str())))
    {
        return Err(invalid("Expected an object with recognized fields."));
    }
    Ok(())
}

pub(super) fn reference_ids<'a>(
    value: &'a Value,
    tick: &impl Fn() -> ModelResult<()>,
) -> ModelResult<BTreeSet<&'a str>> {
    fn walk<'a>(
        value: &'a Value,
        ids: &mut BTreeSet<&'a str>,
        tick: &impl Fn() -> ModelResult<()>,
    ) -> ModelResult<()> {
        tick()?;
        if let Some(id) = value["$ref"].as_str() {
            ids.insert(id);
        } else {
            for child in values(value) {
                walk(child, ids, tick)?;
            }
        }
        Ok(())
    }
    let mut ids = BTreeSet::new();
    walk(value, &mut ids, tick)?;
    Ok(ids)
}

pub(super) fn parse(raw: Option<&str>, query: &ModelQuery<'_>) -> ModelResult<Vec<Value>> {
    let Some(raw) = raw.filter(|raw| !raw.is_empty()) else {
        return Ok(Vec::new());
    };
    if raw.encode_utf16().count() > 16_384 {
        return Err(invalid("Relation rules exceed 16 KiB."));
    }
    let mut rules = decode(raw)?
        .as_array()
        .filter(|rules| rules.len() <= 16)
        .cloned()
        .ok_or_else(|| invalid("Use up to 16 local relation fields."))?;
    let mut ids = BTreeSet::new();
    for rule in &mut rules {
        check_keys(rule, &["id", "name", "targetType", "property", "display"])?;
        let id = rule["id"].as_str().filter(|id| {
            !id.is_empty()
                && id.len() <= 80
                && id
                    .bytes()
                    .all(|ch| ch.is_ascii_alphanumeric() || b"_-".contains(&ch))
        });
        if id.is_none_or(|id| !ids.insert(id.to_owned())) {
            return Err(invalid("Relation IDs must be unique identifiers."));
        }
        if rule["name"]
            .as_str()
            .is_none_or(|name| name.trim().is_empty() || name.encode_utf16().count() > 80)
        {
            return Err(invalid("Relation fields need a name of 1–80 characters."));
        }
        if rule["targetType"]
            .as_str()
            .is_none_or(|name| name.is_empty() || name.encode_utf16().count() > 160)
        {
            return Err(invalid("Select a target type."));
        }
        if !matches!(rule["display"].as_str(), Some("list" | "count")) {
            return Err(invalid("Relation display must be list or count."));
        }
        rule["property"] =
            query.field(&json!({"property":rule["property"]}), "object")?["property"].clone();
    }
    Ok(rules)
}

pub(super) struct Relations {
    values: HashMap<String, HashMap<String, Value>>,
    counts: HashMap<String, HashMap<String, usize>>,
    pub profiles: BTreeMap<String, Value>,
}

fn record_key(record: &Value) -> &str {
    record["key"].as_str().unwrap_or_default()
}

impl Relations {
    pub fn build(
        store: &ModelStore,
        query: &ModelQuery<'_>,
        rules: impl Iterator<Item = Value>,
        scope: &[&Value],
        tick: &impl Fn() -> ModelResult<()>,
    ) -> ModelResult<Self> {
        let mut relations = Self {
            values: HashMap::new(),
            counts: HashMap::new(),
            profiles: BTreeMap::new(),
        };
        for rule in rules {
            let id = rule["id"].as_str().unwrap_or_default().to_owned();
            let mut reverse: BTreeMap<String, BTreeSet<&str>> = BTreeMap::new();
            for key in store
                .by_type
                .get(rule["targetType"].as_str().unwrap_or_default())
                .into_iter()
                .flatten()
            {
                tick()?;
                let Some(record) = store.record(key) else {
                    continue;
                };
                let value = query.field_value(record, &json!({"property":rule["property"]}));
                for target in reference_ids(&value, tick)? {
                    reverse
                        .entry(target.to_owned())
                        .or_default()
                        .insert(record["id"].as_str().unwrap_or_default());
                }
            }
            let mut values = HashMap::new();
            let mut counts = HashMap::new();
            let mut synthetic = Vec::new();
            for record in scope {
                tick()?;
                let matches = if record["kind"] == "object" {
                    reverse.get(record["id"].as_str().unwrap_or_default())
                } else {
                    None
                };
                let count = matches.map_or(0, BTreeSet::len);
                let value = if rule["display"] == "count" {
                    json!(count)
                } else {
                    Value::Array(
                        matches
                            .into_iter()
                            .flatten()
                            .map(|id| json!({"$ref":id}))
                            .collect(),
                    )
                };
                let key = record_key(record).to_owned();
                synthetic.push(json!({"props":{(&id):value}}));
                values.insert(key.clone(), value);
                counts.insert(key, count);
            }
            let mut schema = ModelSchema::new(store);
            schema.scan(synthetic.iter())?;
            let mut profile = if schema.fields.is_empty() {
                json!({"shape":if rule["display"] == "count" { "number" } else { "referenceList" },
                    "valueKinds":{},"presentCount":0,"missingCount":0,"nullCount":0,"emptyCount":0,
                    "valueCount":0,"coverageRate":0.0,"presenceRate":0.0})
            } else {
                schema.field(&canonical(&json!([id])))
            };
            profile
                .as_object_mut()
                .map(|object| object.shift_remove("property"));
            merge(
                &mut profile,
                json!({"relation":id,"name":rule["name"],"rule":rule}),
            );
            relations
                .profiles
                .insert(canonical(&json!({"relation":id})), profile);
            relations.values.insert(id.clone(), values);
            relations.counts.insert(id, counts);
        }
        Ok(relations)
    }

    pub fn value(&self, record: &Value, id: &str) -> &Value {
        self.values
            .get(id)
            .and_then(|values| values.get(record_key(record)))
            .unwrap_or(&Value::Null)
    }

    pub fn count(&self, record: &Value, id: &str) -> usize {
        self.counts
            .get(id)
            .and_then(|counts| counts.get(record_key(record)))
            .copied()
            .unwrap_or_default()
    }

    pub fn column(&self, id: &str) -> Value {
        self.profiles
            .get(&canonical(&json!({"relation":id})))
            .map_or(Value::Null, |profile| {
                pick(
                    profile,
                    &[
                        "relation",
                        "name",
                        "rule",
                        "presentCount",
                        "valueCount",
                        "coverageRate",
                    ],
                )
            })
    }
}

pub(super) fn options(
    store: &ModelStore,
    source_type: &str,
    requested: Option<&str>,
    tick: &impl Fn() -> ModelResult<()>,
) -> ModelResult<Value> {
    let mut incoming: BTreeMap<&str, BTreeSet<&str>> = BTreeMap::new();
    for source in store
        .by_type
        .get(source_type)
        .into_iter()
        .flatten()
        .filter_map(|key| store.record(key))
    {
        for key in store
            .dependents
            .get(source["id"].as_str().unwrap_or_default())
            .into_iter()
            .flatten()
        {
            tick()?;
            if let Some(record) = store
                .record(key)
                .filter(|record| record["kind"] == "object")
            {
                incoming
                    .entry(record["type"].as_str().unwrap_or_default())
                    .or_default()
                    .insert(key);
            }
        }
    }
    let count = |name: &str| incoming.get(name).map_or(0, BTreeSet::len);
    let mut types = store.by_type.keys().map(String::as_str).collect::<Vec<_>>();
    types.sort_by(|a, b| count(b).cmp(&count(a)).then_with(|| a.cmp(b)));
    let target_type = requested.or_else(|| types.first().copied());
    let mut schema = ModelSchema::new(store);
    schema.scan(
        store
            .by_type
            .get(target_type.unwrap_or_default())
            .into_iter()
            .flatten()
            .filter_map(|key| store.record(key)),
    )?;
    let mut fields = Vec::new();
    for key in schema.fields.keys() {
        tick()?;
        let field = schema.field(key);
        if field["references"].is_null() {
            continue;
        }
        let targets = &field["references"]["targets"];
        fields.push(json!({"property":field["property"],"targets":targets,
            "matchesSource":values(targets).iter().any(|target| target["kind"] == "object" && target["type"] == source_type)}));
    }
    fields.sort_by(|a, b| {
        b["matchesSource"]
            .as_bool()
            .cmp(&a["matchesSource"].as_bool())
            .then_with(|| canonical(&a["property"]).cmp(&canonical(&b["property"])))
    });
    Ok(
        json!({"types":types.iter().map(|name| json!({"name":name,"incomingCount":count(name)})).collect::<Vec<_>>(),
        "targetType":target_type,"fields":fields}),
    )
}
