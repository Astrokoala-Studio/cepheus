use super::browser_relations::{self, Relations, check_keys, decode, invalid, reference_ids};
use super::*;
use crate::core::{ModelQuery, ModelSchema, ModelStore, canonical, entity_key};
use serde_json::Map;
use std::{
    collections::{BTreeMap, BTreeSet, HashMap},
    path::Path,
    time::{Duration, Instant},
};
use unicode_normalization::UnicodeNormalization;

fn string(value: &Value) -> &str {
    value.as_str().unwrap_or_default()
}

fn normalize(text: &str) -> String {
    text.nfc().collect::<String>().to_lowercase()
}

pub fn read(host: &ProjectHost, input: &HashMap<String, String>) -> ModelResult<Value> {
    let get = |key: &str| input.get(key).map(String::as_str);
    let project = get("project");
    let name = host.project_name(project)?;
    let directory = host.project_directory(project)?;
    host.with_runtime(project, |runtime| {
        let status = runtime.run("model_status",json!({"limit":50}))?;
        let store = &runtime.store;
        let query = ModelQuery::new(store);
        ModelQuery::new(store).run("model_describe", json!({"section":"types","limit":1}))?;
        let started = Instant::now();
        let tick = || {
            if started.elapsed() > Duration::from_secs(2) {
                Err(error("QUERY_BUDGET_EXCEEDED","Narrow the browser selection."))
            } else { Ok(()) }
        };
        let mode = get("mode").unwrap_or("items");
        if !["items","schema","record","relation-options"].contains(&mode) { return Err(invalid("Unknown browser mode.")); }
        let search = get("q").unwrap_or_default();
        if search.encode_utf16().count() > 200 { return Err(invalid("Search exceeds 200 characters.")); }
        let rules = browser_relations::parse(get("relations"),&query)?;
        let rule_ids: BTreeSet<&str> = rules.iter().map(|rule| string(&rule["id"])).collect();
        let requested_columns = columns(get("columns"),&query,&rule_ids)?;
        let sort = sort_spec(get("sort"),&query,&rule_ids)?;
        let mut selected = if let Some(key) = get("key") { store.record(key) } else { get("id").and_then(|id| store.record(&entity_key(&crate::core::normalize_nfc(id)))) };
        let mut result = pick(&status,&["session","revision","stale","diagnosticCount"]);
        result["project"] = json!(name);
        if mode == "relation-options" {
            merge(&mut result,browser_relations::options(store,get("type").unwrap_or_default(),get("targetType"),&tick)?);
            return Ok(result);
        }
        if mode == "record" {
            let selected = selected.ok_or_else(|| error("RECORD_NOT_FOUND","Item no longer exists."))?;
            result["record"] = record_detail(store,selected,&directory,&tick)?;
            return Ok(result);
        }
        let kind = get("kind").unwrap_or("all");
        let type_name = get("type").unwrap_or_default();
        if !["all","object","edge","group"].contains(&kind) { return Err(invalid("Invalid browser collection.")); }
        let mut kinds = BTreeMap::new();
        let mut types = BTreeMap::new();
        let mut files = BTreeMap::new();
        let field = get("hasField").filter(|raw| !raw.is_empty()).map(|raw| {
            query.field(&json!({"property":decode(raw)?}),"object")
        }).transpose()?;
        let related = get("related").filter(|raw| !raw.is_empty()).map(|raw| {
            if raw.encode_utf16().count() > 4096 { return Err(invalid("Related filter exceeds 4 KiB.")); }
            let mut value = decode(raw)?;
            check_keys(&value,&["property","id"])?;
            if value["id"].as_str().is_none_or(|id| id.encode_utf16().count() > 2000) { return Err(invalid("Related filter needs an object ID.")); }
            value["property"] = query.field(&json!({"property":value["property"]}),"object")?["property"].clone();
            Ok(value)
        }).transpose()?;
        let raw_needle = normalize(search.trim());
        let needle = raw_needle.strip_prefix('@').filter(|word| !word.is_empty()).unwrap_or(&raw_needle);
        let source = get("source").unwrap_or_default();
        let mut scope = Vec::new();
        let mut search_ranks = HashMap::new();
        let mut total = 0;
        for record in store.records() {
            tick()?;
            let record_kind = string(&record["kind"]);
            let record_type = string(&record["type"]);
            *kinds.entry(record_kind).or_insert(0) += 1;
            total += 1;
            if record_kind == "object" { *types.entry(record_type).or_insert(0) += 1; }
            let sources: BTreeSet<_> = values(&record["sources"]).iter().filter_map(|source| source["path"].as_str()).collect();
            for path in &sources { *files.entry(*path).or_insert(0) += 1; }
            if kind != "all" && record_kind != kind
                || !type_name.is_empty() && (record_kind != "object" || record_type != type_name)
                || !source.is_empty() && !sources.contains(source)
                || field.as_ref().is_some_and(|field| missing(&query.field_value(record,field))) { continue; }
            if let Some(related) = &related {
                let value = query.field_value(record,&json!({"property":related["property"]}));
                if !reference_ids(&value,&tick)?.contains(string(&related["id"])) { continue; }
            }
            if mode == "items" && !needle.is_empty() {
                let Some(rank) = search_rank(record,needle,&tick)? else { continue; };
                search_ranks.insert(string(&record["key"]),rank);
            }
            scope.push(record);
        }
        let needed = rules.into_iter().filter(|rule| mode == "schema"
            || requested_columns.as_ref().is_some_and(|columns| columns.iter().any(|column| column.get("relation") == Some(&rule["id"])))
            || sort.get("field").and_then(|field| field.get("relation")) == Some(&rule["id"]));
        let relations = Relations::build(store,&query,needed,&scope,&tick)?;
        let mut page = get("page").unwrap_or("0").parse::<usize>().ok().filter(|page| *page <= 100_000).ok_or_else(|| invalid("Invalid page."))?;
        if page > 0 && (get("session") != status["session"].as_str() || get("revision") != Some(status["revision"].to_string().as_str())) { page = 0; }
        merge(&mut result,json!({"columnMode":if requested_columns.is_some() { "custom" } else { "automatic" },
            "sort":sort,"overview":{"total":total,"kinds":kinds,
                "types":types.into_iter().map(|(name,count)|json!({"name":name,"count":count})).collect::<Vec<_>>(),
                "sources":files.into_iter().map(|(path,count)|json!({"path":path,"count":count})).collect::<Vec<_>>(),
            }}));
        let mut schema = ModelSchema::new(store);
        if mode == "schema" || requested_columns.as_ref().is_some_and(|list| !list.is_empty()) || kind != "all" || !type_name.is_empty() {
            schema.scan(scope.iter().copied())?;
        }
        let table_columns = table_columns(&schema,requested_columns.as_deref(),kind,type_name,&relations);
        if mode == "schema" {
            let order = table_columns.iter().enumerate().map(|(index,column)| (column_key(column),index)).collect::<HashMap<_,_>>();
            let mut keys = schema.fields.keys().chain(order.keys()).chain(relations.profiles.keys()).cloned().collect::<BTreeSet<_>>().into_iter()
                .filter(|key| {
                    let name = relations.profiles.get(key).and_then(|profile| profile["name"].as_str()).map(str::to_owned)
                        .unwrap_or_else(|| path_text(&serde_json::from_str(key).unwrap_or_default()));
                    needle.is_empty() || name.to_lowercase().contains(needle)
                }).collect::<Vec<_>>();
            keys.sort_by(|a,b| order.get(a).copied().unwrap_or(100_000).cmp(&order.get(b).copied().unwrap_or(100_000)).then_with(|| a.cmp(b)));
            let size = if get("scroll") == Some("1") { 24 } else { 12 };
            if let Some(focus) = get("focusField").filter(|focus| !focus.is_empty()) {
                let key = canonical(&decode(focus)?);
                if let Some(index) = keys.iter().position(|item| *item == key) { page = index / size; }
            }
            page = page.min(keys.len().saturating_sub(1)/size);
            let fields: Vec<_> = keys.iter().skip(page*size).take(size).map(|key| {
                if let Some(profile) = relations.profiles.get(key) { profile.clone() }
                else if schema.fields.contains_key(key) { schema.field(key) }
                else { json!({"property":serde_json::from_str::<Value>(key).unwrap_or_default(),"shape":"unknown","valueKinds":{},
                    "presentCount":0,"missingCount":scope.len(),"nullCount":0,"emptyCount":0,"coverageRate":0.0,"presenceRate":0.0,"valueCount":0}) }
            }).collect();
            merge(&mut result,json!({"total":keys.len(),"totalRecords":scope.len(),"page":page,"pageSize":size,"tableColumns":table_columns,"fields":fields}));
        } else {
            let field = &sort["field"];
            let direction = sort["direction"].as_i64().unwrap_or(1);
            let expired = std::cell::Cell::new(false);
            let mut keyed: Vec<_> = scope.iter().map(|record| {
                tick()?;
                Ok((*record, (!sort.is_null()).then(|| sort_value(record,field,&query,&relations))))
            }).collect::<ModelResult<_>>()?;
            keyed.sort_by(|(a,av),(b,bv)| {
                if tick().is_err() { expired.set(true); }
                if let (Some(av),Some(bv)) = (av,bv) {
                    let rank = |value: &Value| if missing(value) { 2 } else if value.is_null() { 1 } else { 0 };
                    let availability = rank(av).cmp(&rank(bv));
                    if !availability.is_eq() { return availability; }
                    let comparison = query.compare_value(av,bv);
                    if !comparison.is_eq() { return if direction < 0 { comparison.reverse() } else { comparison }; }
                }
                let ak = string(&a["key"]);
                let bk = string(&b["key"]);
                search_ranks.get(ak).cmp(&search_ranks.get(bk)).then_with(|| ak.cmp(bk))
            });
            if expired.get() { tick()?; }
            scope = keyed.into_iter().map(|(record,_)| record).collect();
            let size = if get("scroll") == Some("1") { (160 / table_columns.len().max(4)).clamp(2,40) } else { 8 };
            if get("locateRecord") == Some("1") {
                if let Some(index) = selected.and_then(|selected| scope.iter().position(|record| record["key"] == selected["key"])) { page = index / size; }
            }
            page = page.min(scope.len().saturating_sub(1)/size);
            let visible = &scope[page*size..scope.len().min((page+1)*size)];
            if selected.is_none_or(|selected| !scope.iter().any(|record| record["key"] == selected["key"])) { selected = visible.first().copied(); }
            let items: Vec<_> = visible.iter().map(|record| {
                let mut item = summary(record);
                item["values"] = Value::Array(table_columns.iter().map(|column| {
                    if let Some(id) = column["relation"].as_str() {
                        let mut value = preview(relations.value(record,id),0);
                        merge(&mut value,json!({"relation":id,"matchCount":relations.count(record,id),"display":column["rule"]["display"]}));
                        value
                    } else { preview(&query.field_value(record,&json!({"property":column["property"]})),0) }
                }).collect());
                item
            }).collect();
            let detail = if get("details") == Some("0") { None } else {
                selected.map(|record| record_detail(store,record,&directory,&tick)).transpose()?
            };
            merge(&mut result,json!({"total":scope.len(),"page":page,"pageSize":size,"columns":table_columns,"items":items,"record":detail}));
        }
        tick()?;
        if serde_json::to_vec(&result).unwrap_or_default().len() > 256*1024 {
            return Err(error("FIELD_TOO_LARGE","Browser response exceeds 256 KiB. Narrow the selection."));
        }
        Ok(result)
    })
}

fn missing(value: &Value) -> bool {
    value
        .as_object()
        .is_some_and(|map| map.len() == 1 && value["$missing"] == true)
}

fn path_text(value: &Value) -> String {
    values(value)
        .iter()
        .filter_map(Value::as_str)
        .collect::<Vec<_>>()
        .join(".")
}

fn columns(
    raw: Option<&str>,
    query: &ModelQuery<'_>,
    rules: &BTreeSet<&str>,
) -> ModelResult<Option<Vec<Value>>> {
    let Some(raw) = raw.filter(|raw| !raw.is_empty()) else {
        return Ok(None);
    };
    if raw.encode_utf16().count() > 8192 {
        return Err(invalid("Column selection exceeds 8 KiB."));
    }
    let decoded = decode(raw)?;
    let paths = decoded
        .as_array()
        .filter(|list| list.len() <= 64)
        .ok_or_else(|| invalid("Select up to 64 column paths."))?;
    let mut result = Vec::new();
    let mut seen = BTreeSet::new();
    for path in paths {
        let normalized = if relation_field(path, rules) {
            path.clone()
        } else {
            query.field(&json!({"property":path}), "object")?["property"].clone()
        };
        if !seen.insert(canonical(&normalized)) {
            return Err(invalid("Duplicate column path."));
        }
        result.push(normalized);
    }
    Ok(Some(result))
}

fn relation_field(field: &Value, rules: &BTreeSet<&str>) -> bool {
    field.as_object().is_some_and(|map| map.len() == 1)
        && field["relation"]
            .as_str()
            .is_some_and(|id| rules.contains(id))
}

fn sort_spec(
    raw: Option<&str>,
    query: &ModelQuery<'_>,
    rules: &BTreeSet<&str>,
) -> ModelResult<Value> {
    let Some(raw) = raw.filter(|raw| !raw.is_empty()) else {
        return Ok(Value::Null);
    };
    if raw.encode_utf16().count() > 4096 {
        return Err(invalid("Sort specification exceeds 4 KiB."));
    }
    let mut value = decode(raw)?;
    check_keys(&value, &["field", "direction"])?;
    if !matches!(value["direction"].as_i64(), Some(1 | -1)) {
        return Err(invalid("Sort direction must be 1 or -1."));
    }
    let field = &value["field"];
    if !relation_field(field, rules)
        && !(field.as_object().is_some_and(|map| map.len() == 1)
            && matches!(
                field["meta"].as_str(),
                Some("identity" | "type" | "summary")
            ))
    {
        value["field"] = query.field(field, "object")?;
    }
    Ok(value)
}

fn summary_value(record: &Value) -> &Value {
    ["简介", "summary", "description"]
        .into_iter()
        .find_map(|key| record["props"].get(key).filter(|value| !value.is_null()))
        .unwrap_or(&Value::Null)
}

fn sort_value(
    record: &Value,
    field: &Value,
    query: &ModelQuery<'_>,
    relations: &Relations,
) -> Value {
    if let Some(id) = field["relation"].as_str() {
        return json!(relations.count(record, id));
    }
    match field["meta"].as_str() {
        Some("identity") if record["kind"] == "edge" => json!(format!(
            "{} → {}",
            string(&record["source"]),
            string(&record["target"])
        )),
        Some("identity") => record["id"].clone(),
        Some("type") if record["kind"] == "object" => record["type"].clone(),
        Some("type") => record["kind"].clone(),
        Some("summary") => {
            if summary_value(record).is_null() {
                json!("")
            } else {
                summary_value(record).clone()
            }
        }
        _ => query.field_value(record, field),
    }
}

fn column_key(column: &Value) -> String {
    if column["relation"].is_null() {
        canonical(&column["property"])
    } else {
        canonical(&json!({"relation":column["relation"]}))
    }
}

fn table_columns(
    schema: &ModelSchema<'_>,
    requested: Option<&[Value]>,
    kind: &str,
    type_name: &str,
    relations: &Relations,
) -> Vec<Value> {
    match requested {
        Some(columns) => columns
            .iter()
            .map(|column| {
                if let Some(id) = column["relation"].as_str() {
                    relations.column(id)
                } else {
                    schema.column(
                        &values(column)
                            .iter()
                            .filter_map(Value::as_str)
                            .map(str::to_owned)
                            .collect::<Vec<_>>(),
                    )
                }
            })
            .collect(),
        None if kind != "all" || !type_name.is_empty() => schema.covered_fields(4),
        None => Vec::new(),
    }
}

fn display(value: &Value) -> String {
    if value.is_null() {
        String::new()
    } else {
        value
            .as_str()
            .map_or_else(|| value.to_string(), str::to_owned)
    }
}

fn summary(record: &Value) -> Value {
    let mut output = pick(
        record,
        &["key", "kind", "id", "type", "source", "target", "members"],
    );
    let sources = values(&record["sources"]);
    merge(
        &mut output,
        json!({"summary":display(summary_value(record)).chars().take(240).collect::<String>(),
        "sources":sources.iter().take(3).collect::<Vec<_>>(),"sourceCount":sources.len()}),
    );
    output
}

fn preview(value: &Value, depth: usize) -> Value {
    if let Some(text) = value.as_str() {
        let clipped: String = text.chars().take(180).collect();
        return json!({"truncated":clipped.len() < text.len(),"value":clipped});
    }
    if let Some(list) = value.as_array() {
        if depth >= 2 {
            return json!({"value":[],"truncated":!list.is_empty()});
        }
        let previews = list
            .iter()
            .take(3)
            .map(|item| preview(item, depth + 1))
            .collect::<Vec<_>>();
        return json!({"value":previews.iter().map(|item| &item["value"]).collect::<Vec<_>>(),
            "truncated":list.len()>3 || previews.iter().any(|item| item["truncated"] == true)});
    }
    if let Some(map) = value["$map"].as_object() {
        if depth >= 2 {
            return json!({"value":{"$map":{}},"truncated":!map.is_empty()});
        }
        let mut truncated = map.len() > 2;
        let items: Map<_, _> = map
            .iter()
            .take(2)
            .map(|(key, item)| {
                let item = preview(item, depth + 1);
                truncated |= item["truncated"] == true;
                (key.clone(), item["value"].clone())
            })
            .collect();
        return json!({"value":{"$map":items},"truncated":truncated});
    }
    json!({"value":value,"truncated":false})
}

fn search_rank(
    record: &Value,
    needle: &str,
    tick: &impl Fn() -> ModelResult<()>,
) -> ModelResult<Option<usize>> {
    let rank = |text: &str, exact| {
        let value = normalize(text);
        if value == needle {
            Some(exact)
        } else if value.starts_with(needle) {
            Some(2)
        } else if value.contains(needle) {
            Some(3)
        } else {
            None
        }
    };
    let mut best = if record["kind"] == "edge" {
        None
    } else {
        rank(string(&record["id"]), 0)
    };
    fn scan_names(
        value: &Value,
        best: &mut Option<usize>,
        rank: &impl Fn(&str, usize) -> Option<usize>,
        tick: &impl Fn() -> ModelResult<()>,
    ) -> ModelResult<()> {
        tick()?;
        if let Some(text) = value.as_str() {
            if let Some(rank) = rank(text, 1) {
                *best = Some(rank.min(best.unwrap_or(usize::MAX)));
            }
        }
        for child in values(value) {
            scan_names(child, best, rank, tick)?;
        }
        Ok(())
    }
    let name_fields = [
        "name",
        "label",
        "title",
        "alias",
        "aliases",
        "displayname",
        "display_name",
        "名称",
        "名字",
        "姓名",
        "标题",
        "别名",
        "别称",
    ];
    for (key, value) in record["props"].as_object().into_iter().flatten() {
        if name_fields.contains(&key.to_lowercase().as_str()) {
            scan_names(value, &mut best, &rank, tick)?;
        }
    }
    if best.is_some() {
        return Ok(best);
    }
    if !json!([
        record["id"],
        record["type"],
        record["props"],
        record["members"],
        record["source"],
        record["target"]
    ])
    .to_string()
    .to_lowercase()
    .contains(needle)
    {
        return Ok(None);
    }
    if ["source", "target"]
        .iter()
        .map(|key| &record[*key])
        .chain(values(&record["members"]))
        .filter_map(Value::as_str)
        .any(|id| id.to_lowercase() == needle)
    {
        return Ok(Some(4));
    }

    fn visit(
        value: &Value,
        needle: &str,
        rank: &mut usize,
        tick: &impl Fn() -> ModelResult<()>,
    ) -> ModelResult<()> {
        tick()?;
        if *rank == 4 {
            return Ok(());
        }
        if let Some(id) = value["$ref"].as_str() {
            if id.to_lowercase() == needle {
                *rank = 4;
            }
        } else if let Some(map) = value["$map"].as_object().or_else(|| value.as_object()) {
            for child in map.values() {
                visit(child, needle, rank, tick)?;
            }
        } else if let Some(list) = value.as_array() {
            for child in list {
                visit(child, needle, rank, tick)?;
            }
        } else if !value.is_null() && display(value).to_lowercase() == needle {
            *rank = 5;
        }
        Ok(())
    }
    let mut nested_rank = 6;
    for value in record["props"]
        .as_object()
        .into_iter()
        .flat_map(|props| props.values())
    {
        visit(value, needle, &mut nested_rank, tick)?;
    }
    Ok(Some(nested_rank))
}

fn record_detail(
    store: &ModelStore,
    record: &Value,
    project: &Path,
    tick: &impl Fn() -> ModelResult<()>,
) -> ModelResult<Value> {
    let mut references = Vec::new();
    fn visit(
        value: &Value,
        path: &mut Vec<String>,
        output: &mut Vec<Value>,
        tick: &impl Fn() -> ModelResult<()>,
    ) -> ModelResult<()> {
        tick()?;
        if let Some(id) = value["$ref"].as_str() {
            output.push(json!({"id":id,"property":path}));
        } else if let Some(map) = value["$map"].as_object() {
            for (key, item) in map {
                path.push(key.clone());
                visit(item, path, output, tick)?;
                path.pop();
            }
        } else {
            for item in values(value) {
                visit(item, path, output, tick)?;
            }
        }
        Ok(())
    }
    for (key, value) in record["props"].as_object().into_iter().flatten() {
        visit(value, &mut vec![key.clone()], &mut references, tick)?;
    }
    for id in values(&record["members"]) {
        references.push(json!({"id":id,"property":["$members"]}));
    }
    if record["kind"] == "edge" {
        for key in ["source", "target"] {
            references.push(json!({"id":record[key],"property":[format!("${key}")]}));
        }
    }
    let mut incoming = Vec::new();
    let mut incoming_count = 0;
    for key in store
        .dependents
        .get(string(&record["id"]))
        .into_iter()
        .flatten()
    {
        tick()?;
        if let Some(other) = store.record(key) {
            incoming_count += 1;
            if incoming.len() < 40 {
                incoming.push(summary(other));
            }
        }
    }
    let definitions = values(&record["sources"]);
    let sources: Vec<_> = definitions
        .iter()
        .take(3)
        .map(|source| {
            let mut snippet = source.clone();
            if let Some((text, truncated)) = source_excerpt(project, source) {
                snippet["text"] = json!(text);
                snippet["truncated"] = json!(truncated);
            } else {
                snippet["unavailable"] = json!(true);
            }
            snippet
        })
        .collect();
    let mut result = summary(record);
    merge(
        &mut result,
        json!({"props":record["props"],"origins":record["origins"],
        "definitions":definitions.iter().take(256).map(|origin|pick(origin,&["path","line","sourceHash"])).collect::<Vec<_>>(),
        "sources":sources,"references":references.iter().take(40).collect::<Vec<_>>(),"referenceCount":references.len(),
        "incoming":incoming,"incomingCount":incoming_count}),
    );
    if serde_json::to_vec(&result).unwrap_or_default().len() > 128 * 1024 {
        return Err(error(
            "FIELD_TOO_LARGE",
            "Selected item exceeds the browser detail budget.",
        ));
    }
    Ok(result)
}

fn source_excerpt(project: &Path, source: &Value) -> Option<(String, bool)> {
    let file = project_file(project, source["path"].as_str()?).ok()?;
    let bytes = bounded_read(&file, 1024 * 1024).ok()?;
    if sha(&bytes) != source["sourceHash"].as_str()? {
        return None;
    }
    let text = std::str::from_utf8(&bytes).ok()?;
    let start = source["line"].as_u64()?.checked_sub(1)? as usize;
    let mut lines = text.lines().skip(start);
    let first = lines.next()?;
    let mut text = first.to_owned();
    let mut truncated = false;
    let mut count = 1;
    for line in lines.take_while(|line| {
        line.trim().is_empty()
            || line.starts_with(char::is_whitespace)
            || line.trim_start().starts_with('#')
    }) {
        if count >= 80 {
            truncated = true;
            break;
        }
        text.push('\n');
        text.push_str(line);
        count += 1;
    }
    let clipped = text.chars().take(8192).collect::<String>();
    truncated |= clipped.len() < text.len();
    Some((clipped, truncated))
}
