use super::*;
use std::{
    collections::{BTreeMap, BTreeSet},
    time::{Duration, Instant},
};

pub struct ModelSchema<'a> {
    store: &'a ModelStore,
    pub fields: BTreeMap<String, FieldProfile>,
    pub total_records: usize,
    deadline: Instant,
}

impl<'a> ModelSchema<'a> {
    pub fn new(store: &'a ModelStore) -> Self {
        Self {
            store,
            fields: BTreeMap::new(),
            total_records: 0,
            deadline: Instant::now() + Duration::from_secs(2),
        }
    }
    pub fn scan<'r>(&mut self, records: impl IntoIterator<Item = &'r Value>) -> ModelResult<()> {
        for record in records {
            self.total_records += 1;
            if let Some(props) = record["props"].as_object() {
                for (key, value) in props {
                    self.visit(vec![key.clone()], value)?;
                }
            }
        }
        Ok(())
    }
    fn visit(&mut self, path: Vec<String>, value: &Value) -> ModelResult<()> {
        if Instant::now() > self.deadline {
            return Err(ModelError::new(
                "QUERY_BUDGET_EXCEEDED",
                "Query exceeded its execution budget.",
            ));
        }
        let key = canonical(&json!(path));
        if self.fields.len() >= 4096 && !self.fields.contains_key(&key) {
            return Err(ModelError::new(
                "QUERY_BUDGET_EXCEEDED",
                "Schema exceeds 4096 field paths. Narrow the selection.",
            ));
        }
        self.fields
            .entry(key)
            .or_insert_with(|| FieldProfile {
                path: path.clone(),
                typical_complete: true,
                ..Default::default()
            })
            .add(value, self.store);
        if let Some(contents) = value["$map"].as_object() {
            for (key, value) in contents {
                let mut child = path.clone();
                child.push(key.clone());
                self.visit(child, value)?;
            }
        }
        Ok(())
    }
    pub fn field(&self, key: &str) -> Value {
        self.fields
            .get(key)
            .map_or(Value::Null, |field| field.describe(self.total_records))
    }
    pub fn column(&self, path: &[String]) -> Value {
        let observed = self.fields.get(&canonical(&json!(path)));
        let count = observed.map_or(0, FieldProfile::filled);
        json!({"property":path,"presentCount":observed.map_or(0,|field|field.present),
            "valueCount":count,"coverageRate":if self.total_records==0 {0.0}else {count as f64/self.total_records as f64}})
    }
    pub fn covered_fields(&self, limit: usize) -> Vec<Value> {
        let mut fields: Vec<_> = self
            .fields
            .iter()
            .filter(|(_, field)| {
                field.filled() > 0
                    && field
                        .kinds
                        .keys()
                        .any(|kind| *kind != "map" && *kind != "null")
            })
            .collect();
        fields.sort_by(|(a_key, a), (b_key, b)| {
            b.filled()
                .cmp(&a.filled())
                .then_with(|| a.path.len().cmp(&b.path.len()))
                .then_with(|| a_key.encode_utf16().cmp(b_key.encode_utf16()))
        });
        fields
            .into_iter()
            .take(limit)
            .map(|(_, field)| self.column(&field.path))
            .collect()
    }
}

#[derive(Default)]
pub struct FieldProfile {
    pub path: Vec<String>,
    present: usize,
    nulls: usize,
    empty: usize,
    kinds: BTreeMap<&'static str, usize>,
    item_kinds: BTreeMap<&'static str, usize>,
    empty_kinds: BTreeMap<&'static str, usize>,
    shapes: BTreeSet<&'static str>,
    lists: usize,
    empty_lists: usize,
    reference_lists: usize,
    mixed_reference_lists: usize,
    items: usize,
    single_references: usize,
    lists_with_references: usize,
    references: usize,
    targets: BTreeMap<(String, String), usize>,
    examples: BTreeSet<String>,
    targets_truncated: bool,
    examples_truncated: bool,
    numbers: Vec<f64>,
    lengths: Vec<f64>,
    typical: BTreeMap<String, (Value, usize)>,
    typical_list_count: usize,
    typical_scalar_count: usize,
    typical_complete: bool,
}

impl FieldProfile {
    fn filled(&self) -> usize {
        self.present - self.nulls - self.empty
    }
    fn reference(&mut self, id: &str, store: &ModelStore) {
        self.references += 1;
        if !self.examples.contains(id) {
            if self.examples.len() < 3 && len16(id) <= 160 {
                self.examples.insert(id.into());
            } else {
                self.examples_truncated = true;
            }
        }
        if let Some(target) = store.record(&entity_key(id)) {
            let key = (text(&target["kind"]).into(), text(&target["type"]).into());
            if !self.targets.contains_key(&key) && self.targets.len() >= 32 {
                self.targets_truncated = true;
            } else {
                *self.targets.entry(key).or_default() += 1;
            }
        }
    }
    fn add(&mut self, value: &Value, store: &ModelStore) {
        self.present += 1;
        let kind = value_kind(value);
        *self.kinds.entry(kind).or_default() += 1;
        if value.is_null() {
            self.nulls += 1;
            return;
        }
        if empty(value) || value.as_array().is_some_and(Vec::is_empty) {
            self.empty += 1;
            *self.empty_kinds.entry(kind).or_default() += 1;
        }
        if let Some(number) = value.as_f64() {
            self.numbers.push(number);
        }
        if let Some(list) = value.as_array() {
            self.lists += 1;
            self.lengths.push(list.len() as f64);
            self.typical_list_count += 1;
            if list.is_empty() {
                self.empty_lists += 1;
                return;
            }
            let mut seen = BTreeSet::new();
            let mut refs = 0;
            for item in list {
                self.add_typical(item, Some(&mut seen));
                self.items += 1;
                *self.item_kinds.entry(value_kind(item)).or_default() += 1;
                if let Some(id) = item["$ref"].as_str() {
                    refs += 1;
                    self.reference(id, store);
                }
            }
            if refs > 0 {
                self.lists_with_references += 1;
            }
            if refs == list.len() {
                self.reference_lists += 1;
                self.shapes.insert("referenceList");
            } else {
                if refs > 0 {
                    self.mixed_reference_lists += 1;
                }
                self.shapes.insert("list");
            }
        } else {
            self.typical_scalar_count += 1;
            self.add_typical(value, None);
            self.shapes.insert(kind);
            if let Some(id) = value["$ref"].as_str() {
                self.single_references += 1;
                self.reference(id, store);
            }
        }
    }

    fn add_typical(&mut self, value: &Value, seen: Option<&mut BTreeSet<String>>) {
        if value.is_null() || empty(value) {
            return;
        }
        let key = canonical(value);
        if seen.is_some_and(|seen| !seen.insert(key.clone())) {
            return;
        }
        if let Some(entry) = self.typical.get_mut(&key) {
            entry.1 += 1;
        } else if self.typical.len() < 256 && key.len() <= 512 {
            self.typical.insert(key, (value.clone(), 1));
        } else {
            self.typical_complete = false;
        }
    }

    fn typical(&self) -> Value {
        let denominator = self.present - self.nulls;
        let mut values: Vec<_> = self.typical.iter().collect();
        values.sort_by(|(ak, (_, a)), (bk, (_, b))| {
            b.cmp(a)
                .then_with(|| ak.encode_utf16().cmp(bk.encode_utf16()))
        });
        let frequent =
            self.typical_complete && values.first().is_some_and(|(_, (_, count))| *count > 1);
        let mut output = json!({"basis":if self.typical_list_count==0{"values"}else if self.typical_scalar_count==0{"listItems"}else{"mixed"},
            "mode":if frequent{"frequent"}else{"examples"},"complete":self.typical_complete,"denominator":denominator,
            "values":values.into_iter().take(3).map(|(_,(value,count))|json!({"value":value,"count":count,"rate":*count as f64/denominator as f64})).collect::<Vec<_>>()});
        if self.typical_complete {
            output["distinctCount"] = json!(self.typical.len());
        }
        output
    }
    fn describe(&self, total: usize) -> Value {
        let mut shapes = self.shapes.clone();
        if self.lists > 0 && !shapes.contains("list") && !shapes.contains("referenceList") {
            shapes.insert("list");
        }
        let shape = match shapes.len() {
            0 => "unknown",
            1 => shapes.first().unwrap(),
            _ => "mixed",
        };
        let mut result = json!({"property":self.path,"shape":shape,"valueKinds":self.kinds,
            "presentCount":self.present,"missingCount":total-self.present,"nullCount":self.nulls,
            "emptyCount":self.empty,"emptyKinds":self.empty_kinds,"valueCount":self.filled(),
            "presenceRate":self.present as f64/total as f64,"coverageRate":self.filled() as f64/total as f64,"typicalValues":self.typical()});
        if !self.numbers.is_empty() {
            result["numeric"] = numbers(&self.numbers);
        }
        if self.lists > 0 {
            result["list"] = json!({"count":self.lists,"emptyCount":self.empty_lists,
            "referenceListCount":self.reference_lists,"mixedReferenceListCount":self.mixed_reference_lists,
            "itemCount":self.items,"itemKinds":self.item_kinds,"length":numbers(&self.lengths)});
        }
        if self.references > 0 {
            result["references"] = json!({"singleCount":self.single_references,
            "listCount":self.lists_with_references,"occurrences":self.references,
            "targets":self.targets.iter().map(|((kind,ty),count)|json!({"kind":kind,"type":ty,"occurrences":count})).collect::<Vec<_>>(),
            "targetsTruncated":self.targets_truncated,"examples":self.examples,"examplesTruncated":self.examples_truncated});
        }
        result
    }
}
fn empty(value: &Value) -> bool {
    value.as_str().is_some_and(|s| s.trim().is_empty())
        || value["$map"].as_object().is_some_and(|map| map.is_empty())
}
fn numbers(values: &[f64]) -> Value {
    let mut sorted = values.to_vec();
    sorted.sort_by(f64::total_cmp);
    let count = sorted.len();
    let middle = count / 2;
    let min = sorted[0];
    let max = sorted[count - 1];
    let scale = min.abs().max(max.abs());
    let mut mean = 0.0;
    let mut correction = 0.0;
    for number in &sorted {
        let scaled = if scale == 0.0 {
            0.0
        } else {
            number / scale / count as f64
        } - correction;
        let next = mean + scaled;
        correction = (next - mean) - scaled;
        mean = next;
    }
    json!({"count":count,"mean":mean.clamp(-1.0,1.0)*scale,"median":if count%2==1 {sorted[middle]} else {sorted[middle-1]/2.0+sorted[middle]/2.0},
        "min":min,"max":max})
}
pub(super) fn check_contract(
    store: &ModelStore,
    ty: &str,
    props: &serde_json::Map<String, Value>,
) -> ModelResult<()> {
    let mut schema = ModelSchema::new(store);
    schema.scan(
        store
            .by_type
            .get(ty)
            .into_iter()
            .flatten()
            .filter_map(|key| store.record(key)),
    )?;
    fn check(
        schema: &ModelSchema<'_>,
        ty: &str,
        path: Vec<String>,
        value: &Value,
    ) -> ModelResult<()> {
        if let Some(field) = schema.fields.get(&canonical(&json!(path))) {
            let mismatch = |actual: &str, counts: &BTreeMap<&str, usize>| {
                let expected: Vec<_> = counts
                    .keys()
                    .copied()
                    .filter(|kind| *kind != "null")
                    .collect();
                if actual != "null" && !expected.is_empty() && !expected.contains(&actual) {
                    return Err(ModelError::with_details(
                        "FIELD_TYPE_MISMATCH",
                        format!(
                            "Field {} on type {ty} already uses {}.",
                            path.join("."),
                            expected.join(" / ")
                        ),
                        json!({"type":ty,"property":path,"expected":expected,"actual":actual}),
                    ));
                }
                Ok(())
            };
            let reference = |item: &Value| {
                if field.targets_truncated || field.targets.is_empty() {
                    return Ok(());
                }
                if let Some(target) = item["$ref"]
                    .as_str()
                    .and_then(|id| schema.store.record(&entity_key(id)))
                {
                    let kind = text(&target["kind"]);
                    let target_type = text(&target["type"]);
                    if !field
                        .targets
                        .keys()
                        .any(|(k, t)| k == kind && t == target_type)
                    {
                        return Err(ModelError::with_details(
                            "FIELD_TYPE_MISMATCH",
                            format!(
                                "Field {} on type {ty} refers to a different category.",
                                path.join(".")
                            ),
                            json!({"type":ty,"property":path,"expectedTargets":field.describe(schema.total_records)["references"]["targets"],
                                "actualTarget":{"kind":kind,"type":target_type}}),
                        ));
                    }
                }
                Ok(())
            };
            let actual = value_kind(value);
            mismatch(actual, &field.kinds)?;
            if actual == "reference" {
                reference(value)?;
            }
            if let Some(items) = value.as_array() {
                for item in items {
                    mismatch(value_kind(item), &field.item_kinds)?;
                    reference(item)?;
                }
            }
        }
        if let Some(contents) = value["$map"]
            .as_object()
            .or_else(|| value.as_object().filter(|map| !map.contains_key("$ref")))
        {
            for (key, item) in contents {
                let mut nested = path.clone();
                nested.push(key.clone());
                check(schema, ty, nested, item)?;
            }
        }
        Ok(())
    }
    for (name, value) in props {
        check(&schema, ty, vec![name.clone()], value)?;
    }
    Ok(())
}
