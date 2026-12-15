use super::*;
use crate::core::parse_source;
use serde_json::Map;
use std::collections::HashSet;

const ROLES: &[&str] = &[
    "items", "nodes", "edges", "groups", "rows", "records", "statuses", "places",
];
const METADATA: &[&str] = &["presentation", "title", "audience", "purpose"];

pub(super) fn properties(declaration: &Value) -> Value {
    fn plain(value: &Value) -> Value {
        match value {
            Value::Array(items) => Value::Array(items.iter().map(plain).collect()),
            Value::Object(map) => {
                let map = if map.len() == 1 {
                    map.get("$map").and_then(Value::as_object).unwrap_or(map)
                } else {
                    map
                };
                Value::Object(
                    map.iter()
                        .map(|(key, value)| (key.clone(), plain(value)))
                        .collect(),
                )
            }
            _ => value.clone(),
        }
    }
    plain(&declaration["props"])
}

pub(super) fn presentation_layout(value: &Value) -> ModelResult<Value> {
    let invalid = || {
        error(
            "INVALID_LAYOUT",
            "Layout needs positions keyed by node ID, with finite x/y coordinates.",
        )
    };
    let shape = value
        .as_object()
        .filter(|map| map.keys().all(|key| key == "positions"))
        .ok_or_else(invalid)?;
    let empty = Map::new();
    let positions = match shape.get("positions") {
        None | Some(Value::Null) => &empty,
        Some(value) => value
            .as_object()
            .filter(|map| map.len() <= 4096)
            .ok_or_else(invalid)?,
    };
    for (id, point) in positions {
        if id.is_empty()
            || id.encode_utf16().count() > 256
            || point.as_object().is_none_or(|map| map.len() != 2)
            || ["x", "y"].iter().any(|axis| {
                point[*axis]
                    .as_f64()
                    .is_none_or(|n| !n.is_finite() || n.abs() > 1_000_000.0)
            })
        {
            return Err(invalid());
        }
    }
    Ok(json!({"positions": positions}))
}

pub(super) struct CompiledViewModel {
    pub spec: Value,
    pub local_source: Option<String>,
    pub local: Vec<(String, String)>,
}

pub(super) fn compile(path: &str, source: &str, hash: &str) -> ModelResult<CompiledViewModel> {
    let parsed = parse_source(path, source, hash, 32, false)?;
    let declarations = &parsed.declarations;
    let mut models = declarations
        .iter()
        .filter(|item| item["kind"] == "object" && item["type"] == "ViewModel");
    let declaration = models
        .next()
        .filter(|_| models.next().is_none())
        .ok_or_else(|| {
            error(
                "INVALID_PRESENTATION",
                "A .cepv file needs exactly one ViewModel declaration.",
            )
        })?;
    let line = |value: &Value| value["origin"]["line"].as_u64().unwrap_or(1) as usize;
    let start = line(declaration);
    let end = declarations
        .iter()
        .map(line)
        .filter(|line| *line > start)
        .min()
        .unwrap_or(usize::MAX);
    let mut local_source = None;
    let mut local = Vec::new();
    if declarations.len() > 1 {
        let kept = source
            .split('\n')
            .enumerate()
            .filter_map(|(i, text)| (i + 1 < start || i + 1 >= end).then_some(text))
            .collect::<Vec<_>>()
            .join("\n");
        if !kept.trim().is_empty() {
            local_source = Some(kept);
        }
        local.extend(
            declarations
                .iter()
                .filter(|value| !std::ptr::eq(*value, declaration))
                .map(|value| {
                    (
                        value["key"].as_str().unwrap_or_default().to_owned(),
                        value["id"].as_str().unwrap_or_default().to_owned(),
                    )
                }),
        );
    }
    Ok(CompiledViewModel {
        spec: compile_spec(declaration)?,
        local_source,
        local,
    })
}

fn details(value: &Value) -> Option<Value> {
    if let Some(fields) = value.as_object() {
        if fields.values().all(nonempty) {
            return Some(Value::Array(
                fields
                    .iter()
                    .map(|(field, label)| json!({"field":field,"label":label}))
                    .collect(),
            ));
        }
    } else if value
        .as_array()
        .is_some_and(|fields| fields.iter().all(nonempty))
    {
        return Some(value.clone());
    }
    None
}

fn nonempty(value: &Value) -> bool {
    value.as_str().is_some_and(|text| !text.is_empty())
}

fn compile_spec(declaration: &Value) -> ModelResult<Value> {
    let invalid = |message: String, field: &str| {
        let mut failure = error("INVALID_PRESENTATION", message);
        failure.details =
            json!({"source": declaration["origins"].get(field).unwrap_or(&declaration["origin"])});
        failure
    };
    let object = |value: &Value, name: &str| {
        value
            .as_object()
            .cloned()
            .ok_or_else(|| invalid(format!("{name} must be a mapping."), name))
    };
    let input = properties(declaration);
    let common = ["locale", "caption", "compact", "showTitle"];
    let mappings = [
        ("label", "labelField"),
        ("summary", "summaryField"),
        ("status", "statusField"),
        ("progress", "progressField"),
        ("assignee", "assigneeField"),
        ("priority", "priorityField"),
        ("tags", "tagField"),
        ("date", "dateField"),
        ("end", "endField"),
        ("order", "orderField"),
        ("due", "dueField"),
        ("group", "groupField"),
        ("details", "detailFields"),
        ("links", "linkField"),
        ("latitude", "latitudeField"),
        ("longitude", "longitudeField"),
        ("note", "noteField"),
        ("sources", "sourceField"),
    ];
    for key in input.as_object().into_iter().flat_map(|map| map.keys()) {
        if !ROLES.contains(&key.as_str())
            && !METADATA.contains(&key.as_str())
            && !common.contains(&key.as_str())
            && !["data", "options", "layout"].contains(&key.as_str())
            && !mappings.iter().any(|(field, _)| field == key)
        {
            return Err(invalid(format!("Unknown ViewModel field: {key}"), key));
        }
    }
    let mut options = input
        .get("options")
        .map(|value| object(value, "options"))
        .transpose()?
        .unwrap_or_default();
    for (key, field) in mappings {
        let Some(value) = input.get(key) else {
            continue;
        };
        if options.contains_key(field) {
            return Err(invalid(
                format!("Use {key} or options.{field}, not both."),
                key,
            ));
        }
        let value = if key == "details" {
            details(value).ok_or_else(|| {
                invalid(
                    "details must be a list of fields or a field-to-label mapping.".into(),
                    key,
                )
            })?
        } else {
            if !nonempty(value) {
                return Err(invalid(format!("{key} must name a field."), key));
            }
            value.clone()
        };
        options.insert(field.into(), value);
    }
    for key in common {
        if let Some(value) = input.get(key) {
            if options.contains_key(key) {
                return Err(invalid(format!("Declare {key} only once."), key));
            }
            if ["locale", "caption"].contains(&key) && !value.is_string() {
                return Err(invalid(format!("{key} must be text."), key));
            }
            options.insert(key.into(), value.clone());
        }
    }
    let relations = options.get("relations").filter(|value| !value.is_null());
    if relations.is_some() && options.contains_key("referenceFields") {
        return Err(invalid(
            "Use options.relations or options.referenceFields, not both.".into(),
            "options",
        ));
    }
    let mut declared = HashSet::new();
    if let Some(relations) = relations {
        let entries = relations
            .as_array()
            .filter(|list| list.len() <= 32 && list.iter().all(nonempty))
            .ok_or_else(|| {
                invalid(
                    "options.relations must be a list of up to 32 field names.".into(),
                    "options",
                )
            })?;
        for field in entries.iter().filter_map(Value::as_str) {
            if !declared.insert(field) {
                return Err(invalid(
                    format!("Duplicate relation field: {field}"),
                    "options",
                ));
            }
        }
    }
    if let Some(overrides) = options
        .get("relationOverrides")
        .filter(|value| !value.is_null())
    {
        if relations.is_none() {
            return Err(invalid(
                "options.relationOverrides needs options.relations.".into(),
                "options",
            ));
        }
        let mut normalized = Map::new();
        for (field, value) in object(overrides, "relationOverrides")? {
            if !declared.contains(field.as_str()) {
                return Err(invalid(
                    format!("relationOverrides names a field missing from relations: {field}"),
                    "options",
                ));
            }
            let verify_label = |value: &Value| {
                if value == field.as_str() {
                    Err(invalid(
                        format!("Label already equals the field name: {field}. Remove this entry."),
                        "options",
                    ))
                } else {
                    Ok(())
                }
            };
            let value = if value.is_string() {
                verify_label(&value)?;
                value
            } else {
                let mut spec = object(&value, &format!("relationOverrides.{field}"))?;
                for (key, value) in &mut spec {
                    match key.as_str() {
                        "details" => *value = details(value).ok_or_else(|| invalid(format!("relationOverrides.{field}.details must be a list of fields or a field-to-label mapping."), "options"))?,
                        "label" | "summary" | "links" => {
                            if !value.is_string() || key != "label" && !nonempty(value) {
                                return Err(invalid(format!("relationOverrides.{field}.{key} must be text."), "options"));
                            }
                            if key == "label" { verify_label(value)?; }
                        },
                        _ => return Err(invalid(format!("Unknown relation override key: {key}"), "options")),
                    }
                }
                Value::Object(spec)
            };
            normalized.insert(field, value);
        }
        options.insert("relationOverrides".into(), Value::Object(normalized));
    }
    let options = Value::Object(options);
    let mut data = input
        .get("data")
        .map(|value| object(value, "data"))
        .transpose()?
        .unwrap_or_default();
    for &role in ROLES {
        let Some(value) = input.get(role) else {
            continue;
        };
        if data.contains_key(role) {
            return Err(invalid(format!("Declare {role} only once."), role));
        }
        let selector = object(value, role)?;
        for key in selector.keys() {
            if ![
                "ids", "type", "from", "where", "sort", "fields", "limit", "query",
            ]
            .contains(&key.as_str())
            {
                return Err(invalid(
                    format!("Unknown {role} selector field: {key}"),
                    role,
                ));
            }
        }
        let mut query = if let Some(query) = selector.get("query") {
            if selector
                .keys()
                .any(|key| !["query", "limit"].contains(&key.as_str()))
            {
                return Err(invalid(
                    format!("Use {role}.query or selector shorthand, not both."),
                    role,
                ));
            }
            object(query, &format!("{role}.query"))?
        } else {
            let from = match role {
                "edges" => "relations",
                "groups" => "groups",
                _ => "objects",
            };
            let mut query = Map::new();
            query.insert(
                "from".into(),
                selector
                    .get("from")
                    .filter(|value| !value.is_null())
                    .cloned()
                    .unwrap_or(json!(from)),
            );
            for key in ["type", "where"] {
                if let Some(value) = selector.get(key) {
                    query.insert(key.into(), value.clone());
                }
            }
            query
        };
        let from = query
            .get("from")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned();
        if let Some(ids) = selector.get("ids") {
            let ids = ids.as_array().filter(|ids| from != "relations"
                && ids.iter().all(|id| nonempty(id) || id.as_object().is_some_and(|obj| obj.len() == 1 && id["$ref"].is_string())))
                .ok_or_else(|| invalid(format!("{role}.ids must be a list of object/group IDs or @references."), role))?;
            let ids = ids
                .iter()
                .map(|id| id.get("$ref").unwrap_or(id))
                .collect::<Vec<_>>();
            let filter = if ids.is_empty() {
                json!({"$id":{"$exists":false}})
            } else {
                json!({"$id":{"$in":ids}})
            };
            let filter = match query.remove("where") {
                Some(old) => json!({"$and":[old,filter]}),
                None => filter,
            };
            query.insert("where".into(), filter);
        }
        if let Some(sort) = selector.get("sort") {
            let mut sort = match sort {
                Value::String(field) if !field.is_empty() => {
                    [(field.clone(), json!(1))].into_iter().collect()
                }
                Value::Array(items) if !items.is_empty() && items.iter().all(nonempty) => items
                    .iter()
                    .filter_map(Value::as_str)
                    .map(|field| (field.into(), json!(1)))
                    .collect(),
                Value::Object(map) => map.clone(),
                _ => {
                    return Err(invalid(
                        format!(
                            "{role}.sort must be a field, list of fields or direction mapping."
                        ),
                        role,
                    ));
                }
            };
            if from != "relations" && sort.len() < 4 {
                sort.entry("$id").or_insert(json!(1));
            }
            query.insert("sort".into(), Value::Object(sort));
        }
        if !query.contains_key("select") && !query.contains_key("aggregate") {
            let mut fields = inferred_fields(
                role,
                &from,
                input["presentation"].as_str().unwrap_or_default(),
                &options,
            );
            if let Some(extra) = selector.get("fields") {
                let extra = extra
                    .as_array()
                    .filter(|list| list.iter().all(nonempty))
                    .ok_or_else(|| {
                        invalid(
                            format!("{role}.fields must be a list of field names."),
                            role,
                        )
                    })?;
                for field in extra.iter().filter_map(Value::as_str) {
                    if !fields.iter().any(|value| value == field) {
                        fields.push(field.to_owned());
                    }
                }
            }
            if !["rows", "records"].contains(&role)
                || role == "records" && input["presentation"] == "card"
                || selector.contains_key("fields")
            {
                query.insert("select".into(), json!(fields));
            }
        }
        let mut dataset = json!({"query":query});
        if let Some(limit) = selector.get("limit") {
            dataset["limit"] = limit.clone();
        }
        data.insert(role.into(), dataset);
    }
    let mut spec = json!({"format":"cepheus.viewmodel","version":1,"title":declaration["id"],"data":data,"options":options});
    merge(&mut spec, pick(&input, METADATA));
    if let Some(layout) = input.get("layout") {
        spec["layout"] = presentation_layout(layout)?;
    }
    Ok(spec)
}

fn inferred_fields(role: &str, from: &str, preset: &str, options: &Value) -> Vec<String> {
    let mut fields = Vec::new();
    let mut add = |field: &str| {
        if !field.is_empty() && !fields.iter().any(|existing| existing == field) {
            fields.push(field.to_owned());
        }
    };
    let opt = |name: &str| options[name].as_str().unwrap_or_default();
    let default = |name: &str, default: &'static str| options[name].as_str().unwrap_or(default);
    if from == "relations" {
        add("$source");
        add("$target");
    } else {
        add("$id");
        if from == "groups" {
            add("$members");
        }
    }
    let add_details = |entries: &Value, add: &mut dyn FnMut(&str)| {
        for detail in values(entries) {
            add(detail
                .as_str()
                .or_else(|| detail["field"].as_str())
                .unwrap_or_default());
        }
    };
    if role == "edges" {
        add(opt("sourceField"));
        add(opt("targetField"));
        add(default(
            "edgeLabelField",
            if preset == "star-map" {
                "语义类型"
            } else {
                "label"
            },
        ));
        if matches!(preset, "flow" | "relation-map" | "diagram") {
            add(default("edgeSummaryField", "summary"));
            add(opt("edgeLinkField"));
            add_details(&options["edgeDetailFields"], &mut add);
        }
        if preset == "diagram" {
            add(default("variantField", "variant"));
            add(opt("edgeLabelField"));
        }
        if preset == "relation-map" {
            for field in ["身份", "语义类型", "mutual", "双向"] {
                add(field);
            }
            add(opt("edgeColorField"));
        }
    } else if role == "groups" && preset == "relation-map" {
        for field in ["label", "名称", "summary", "简介", "color"] {
            add(field);
        }
        for key in ["groupLabelField", "groupSummaryField", "groupColorField"] {
            add(opt(key));
        }
    } else if role == "groups" && preset == "diagram" {
        for field in ["label", "名称", "summary", "简介", "kind", "类型"] {
            add(field);
        }
        for key in ["groupLabelField", "groupSummaryField", "groupKindField"] {
            add(opt(key));
        }
    } else if !["groups", "rows"].contains(&role) {
        if from == "objects" {
            add("$type");
        }
        add(opt("idField"));
        add(default(
            "labelField",
            if preset == "star-map" {
                "名称"
            } else {
                "label"
            },
        ));
        add(default(
            "summaryField",
            if preset == "star-map" {
                "简介"
            } else {
                "summary"
            },
        ));
        for key in ["groupField", "selectionMembersField", "clusterField"] {
            add(opt(key));
        }
        if role == "places" {
            add(default("latitudeField", "latitude"));
            add(default("longitudeField", "longitude"));
            add(opt("noteField"));
            add(opt("sourceField"));
        }
        if role == "statuses" {
            for (key, fallback) in [
                ("columnLabelField", "label"),
                ("columnOrderField", "order"),
                ("columnLimitField", "wipLimit"),
                ("columnColorField", "color"),
                ("columnSummaryField", "description"),
            ] {
                add(default(key, fallback));
            }
        }
        if preset == "kanban" && role == "items" {
            for (key, fallback) in [
                ("statusField", "status"),
                ("progressField", "progress"),
                ("dueField", "due"),
                ("orderField", "order"),
            ] {
                add(default(key, fallback));
            }
            for key in ["assigneeField", "priorityField", "tagField", "rowField"] {
                add(opt(key));
            }
            add_details(&options["badgeFields"], &mut add);
        }
        if role == "items" {
            if preset == "infographic" {
                add(default("groupField", "$type"));
                add(opt("breakdownField"));
            }
            add(default("dateField", "start"));
            add(default("endField", "end"));
            add(opt("orderField"));
        }
        if preset == "relation-map" && role == "nodes" {
            for field in ["名称", "字", "subtitle", "简介", "阵营", "标签", "tags", "color", "avatar"] {
                add(field);
            }
            for key in ["subtitleField", "tagField", "avatarField", "colorField"] {
                add(opt(key));
            }
        }
        if preset == "diagram" && role == "nodes" {
            for field in ["kind", "类型", "sublabel", "职责", "tag", "标记"] {
                add(field);
            }
            for key in ["kindField", "sublabelField", "tagField"] {
                add(opt(key));
            }
        }
        if matches!(role, "items" | "records")
            || role == "nodes" && matches!(preset, "flow" | "diagram" | "graph" | "star-map" | "relation-map")
        {
            add(opt("linkField"));
            add_details(&options["detailFields"], &mut add);
        }
        add_details(&options["referenceFields"], &mut add);
        add_details(&options["relations"], &mut add);
        if let Some(overrides) = options["relationOverrides"].as_object() {
            for item in overrides.values().filter(|item| item.is_object()) {
                add(item["summary"].as_str().unwrap_or_default());
                add(item["links"].as_str().unwrap_or_default());
                add_details(&item["details"], &mut add);
            }
        }
    }
    fields
}
