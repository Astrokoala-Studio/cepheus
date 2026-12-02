use super::geocoding::{PlaceGeocoder, valid_coordinates, valid_country};
use super::host::normalize;
use super::view_model::properties;
use super::{ProjectHost, error, pick, project_asset_url, project_file, sha, values};
use crate::core::{
    ModelError, ModelQuery, ModelResult, discover_files, entity_key, normalize_nfc, parse_source,
    read_source,
};
use serde_json::{Map, Value, json};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime};

const SOURCE_LIMIT: usize = 1024 * 1024;
const TOTAL_SOURCE_LIMIT: usize = 32 * SOURCE_LIMIT;
const TEXT_OPTIONS: &[(&str, &str)] = &[
    ("label", "labelField"),
    ("summary", "summaryField"),
    ("links", "linkField"),
    ("locale", "locale"),
];
const MAPPING_OPTIONS: &[(&str, &str)] = &[
    ("latitude", "latitudeField"),
    ("longitude", "longitudeField"),
    ("note", "noteField"),
    ("sources", "sourceField"),
    ("search", "searchField"),
    ("region", "regionField"),
    ("country", "country"),
    ("style", "mapStyle"),
];

pub struct InfoCardService {
    host: ProjectHost,
    geocoder: PlaceGeocoder,
    registrations: Mutex<Option<RegistrationCache>>,
}

struct RegistrationCache {
    root: PathBuf,
    candidates: Vec<Candidate>,
    definitions: HashMap<String, Value>,
}

#[derive(PartialEq)]
struct Candidate {
    path: String,
    file: PathBuf,
    size: u64,
    modified: Option<SystemTime>,
}

impl InfoCardService {
    pub fn new(host: ProjectHost) -> Self {
        Self::with_geocoder(host, PlaceGeocoder::default())
    }

    pub fn with_geocoder(host: ProjectHost, geocoder: PlaceGeocoder) -> Self {
        Self {
            host,
            geocoder,
            registrations: Mutex::default(),
        }
    }

    pub fn scene(
        &self,
        requested: &str,
        project: Option<&str>,
        locale: Option<&str>,
    ) -> ModelResult<Value> {
        let id = normalize_nfc(requested);
        if id.is_empty() {
            return Err(error("INVALID_QUERY", "Missing reference ID."));
        }
        let directory = self.host.project_directory(project)?;
        let name = self.host.project_name(project)?;
        let mut scene = self.host.with_runtime(project, |runtime| {
            runtime.run("model_status", json!({}))?;
            let record = runtime.store.record(&entity_key(&id)).ok_or_else(|| {
                ModelError::with_details("RECORD_NOT_FOUND", "Reference no longer exists.", json!({"id": id}))
            })?;
            let record_type = record["type"].as_str().unwrap_or_default();
            let definition = self.definition(&directory, record_type)?;
            let declared = definition.as_ref().map(|value| &value["options"]);
            let mut options = declared.cloned().unwrap_or_else(|| fallback_options(&record["props"]));
            if options["locale"].is_null() {
                if let Some(locale) = locale.filter(|value| !value.is_empty()) {
                    options["locale"] = json!(locale);
                }
            }

            let map = options["map"].as_object();
            let mut fields = vec!["$id"];
            if record["kind"] == "object" {
                fields.push("$type");
            }
            let selected = ["labelField", "summaryField", "linkField"].into_iter()
                .filter_map(|key| options[key].as_str())
                .chain(values(&options["detailFields"]).iter().filter_map(|field| {
                    field.as_str().or_else(|| field["field"].as_str())
                }))
                .chain(map_fields(map))
                .chain(map.and_then(|map| map.get("searchField").and_then(Value::as_str).or(options["labelField"].as_str())));
            for field in selected {
                if !fields.contains(&field) {
                    fields.push(field);
                }
            }
            let from = if record["kind"] == "group" { "groups" } else { "objects" };
            let records = ModelQuery::new(&runtime.store).run("model_query", json!({
                "project": name,
                "limit": 1,
                "query": {"from": from, "where": {"$id": id}, "select": fields},
            }))?;
            let places = if let Some(map) = map {
                let mut select = vec!["$id", options["labelField"].as_str().unwrap_or("$id")];
                select.extend(map_fields(Some(map)));
                Some(ModelQuery::new(&runtime.store).run("model_query", json!({
                    "project": name,
                    "limit": 200,
                    "query": {
                        "from": "objects",
                        "type": record_type,
                        "where": {
                            (map["latitudeField"].as_str().expect("validated latitude field")): {"$exists": true},
                            (map["longitudeField"].as_str().expect("validated longitude field")): {"$exists": true},
                        },
                        "select": select,
                        "sort": {"$id": 1},
                    },
                }))?)
            } else {
                None
            };
            let row = dataset_row(&records);
            let label = options["labelField"].as_str().unwrap_or("$id");
            let title = row.get(label)
                .filter(|_| label == "$id" || !label.starts_with('$'))
                .and_then(Value::as_str).filter(|label| !label.is_empty()).unwrap_or(&id);
            let mut info = json!({"id": id, "type": record_type, "registered": definition.is_some()});
            if let Some(map) = map {
                info["location"] = location(&row, map, label);
            }
            let mut presentation = json!({
                "id": "reference-info",
                "title": title,
                "revision": sha(definition.as_ref().unwrap_or(&options).to_string()),
            });
            let module = definition.as_ref().and_then(|definition| definition["module"].as_str()).unwrap_or("builtin:card");
            let module_url = if let Some(definition) = &definition {
                let path = definition["path"].as_str().expect("registered source path");
                presentation["path"] = json!(path);
                if module == "builtin:card" {
                    "/cepheus/views/card.js".to_string()
                } else {
                    project_asset_url(project.unwrap_or(&self.host.default_project), &module_path(path, module))
                }
            } else {
                "/cepheus/views/card.js".to_string()
            };
            let mut datasets = json!({"records": records});
            let mut data = json!({"records": "records"});
            if let Some(places) = places {
                datasets["places"] = places;
                data["places"] = json!("places");
            }
            options["info"] = json!(true);
            options["hideMissing"] = json!(true);
            Ok(json!({
                "format": "cepheus.scene",
                "version": 1,
                "project": name,
                "info": info,
                "presentation": presentation,
                "model": pick(&runtime.store.status(), &["session", "revision", "indexState", "stale", "diagnosticCount"]),
                "datasets": datasets,
                "views": [{
                    "id": "info", "element": "cepheus-reference-info",
                    "module": module, "moduleUrl": module_url, "data": data, "options": options,
                }],
            }))
        })?;
        let request = &scene["info"]["location"];
        if request["status"] == "pending" {
            if let Some(cached) = self.geocoder.cached(
                request["name"].as_str().unwrap_or_default(),
                request["region"].as_str().unwrap_or_default(),
                request["country"].as_str(),
            ) {
                apply_location(&mut scene, &cached);
            }
        }
        Ok(scene)
    }

    pub fn location_scene(
        &self,
        id: &str,
        project: Option<&str>,
        locale: Option<&str>,
    ) -> ModelResult<Value> {
        let initial = self.scene(id, project, locale)?;
        let request = &initial["info"]["location"];
        if request["status"] != "pending" {
            return Ok(initial);
        }
        let result = self.geocoder.search(
            request["name"].as_str().unwrap_or_default(),
            request["region"].as_str().unwrap_or_default(),
            request["country"].as_str(),
        );
        let mut current = self.scene(id, project, locale)?;
        if current["info"]["location"] == *request {
            apply_location(&mut current, &result);
        }
        Ok(current)
    }

    fn definition(&self, root: &Path, record_type: &str) -> ModelResult<Option<Value>> {
        let started = Instant::now();
        let mut candidates = Vec::new();
        let mut total = 0_u64;
        let files = discover_files(root, ".cepv").map_err(|failure| {
            if failure.code == "MODEL_BUDGET_EXCEEDED" {
                registration_budget("Info card discovery exceeded its budget.")
            } else {
                failure
            }
        })?;
        for file in files {
            if started.elapsed() > Duration::from_secs(2) {
                return Err(registration_budget(
                    "Info card discovery exceeded its budget.",
                ));
            }
            let file = root.join(file);
            let path = file
                .strip_prefix(root)
                .unwrap_or(&file)
                .to_string_lossy()
                .replace(std::path::MAIN_SEPARATOR, "/");
            let file = project_file(root, &path)?;
            let metadata = fs::metadata(&file).map_err(source_read_error)?;
            total = total.saturating_add(metadata.len());
            if metadata.len() > SOURCE_LIMIT as u64 || total > TOTAL_SOURCE_LIMIT as u64 {
                return Err(registration_budget(
                    "Info card sources exceed their size budget.",
                ));
            }
            candidates.push(Candidate {
                path,
                file,
                size: metadata.len(),
                modified: metadata.modified().ok(),
            });
        }

        if started.elapsed() > Duration::from_secs(2) {
            return Err(registration_budget(
                "Info card discovery exceeded its budget.",
            ));
        }

        let mut cached = self
            .registrations
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        if let Some(cached) = cached
            .as_ref()
            .filter(|cache| cache.root == root && cache.candidates == candidates)
        {
            return Ok(cached.definitions.get(record_type).cloned());
        }
        let definitions = parse_registrations(root, &candidates)?;
        let selected = definitions.get(record_type).cloned();
        *cached = Some(RegistrationCache {
            root: root.into(),
            candidates,
            definitions,
        });
        Ok(selected)
    }
}

fn fallback_options(props: &Value) -> Value {
    let details: Vec<_> = props
        .as_object()
        .into_iter()
        .flatten()
        .filter(|(_, value)| match value.as_str() {
            Some(text) => text.encode_utf16().count() <= 600,
            None => value.to_string().encode_utf16().count() <= 1500,
        })
        .take(6)
        .map(|(key, _)| key)
        .collect();
    json!({"labelField": "$id", "detailFields": details})
}

fn map_fields(map: Option<&Map<String, Value>>) -> impl Iterator<Item = &str> {
    map.into_iter()
        .flatten()
        .filter(|(key, _)| key.ends_with("Field"))
        .filter_map(|(_, value)| value.as_str())
}

fn dataset_row(dataset: &Value) -> Map<String, Value> {
    values(&dataset["columns"])
        .iter()
        .zip(values(&dataset["rows"][0]))
        .map(|(column, value)| {
            let key = if let Some(meta) = column["meta"].as_str() {
                format!("${meta}")
            } else {
                values(&column["property"])
                    .iter()
                    .filter_map(Value::as_str)
                    .collect::<Vec<_>>()
                    .join(".")
            };
            (key, value.clone())
        })
        .collect()
}

fn location(row: &Map<String, Value>, map: &Map<String, Value>, label: &str) -> Value {
    let field = |key| {
        map.get(key)
            .and_then(Value::as_str)
            .and_then(|field| row.get(field))
            .unwrap_or(&Value::Null)
    };
    let name = map
        .get("searchField")
        .and_then(Value::as_str)
        .or(Some(label))
        .and_then(|key| row.get(key))
        .and_then(Value::as_str)
        .unwrap_or_default();
    let region = field("regionField").as_str().unwrap_or_default();
    let status = if valid_coordinates(field("latitudeField"), field("longitudeField")) {
        "model"
    } else if name.is_empty() {
        "not_found"
    } else {
        "pending"
    };
    let mut location = json!({"status": status, "name": name, "region": region});
    if let Some(country) = map.get("country") {
        location["country"] = country.clone();
    }
    location
}

fn apply_location(scene: &mut Value, result: &Value) {
    super::merge(&mut scene["info"]["location"], result.clone());
    if result["status"] != "matched" {
        return;
    }
    let map = &mut scene["views"][0]["options"]["map"];
    let latitude = map["latitudeField"]
        .as_str()
        .expect("validated latitude field")
        .to_owned();
    let longitude = map["longitudeField"]
        .as_str()
        .expect("validated longitude field")
        .to_owned();
    let note = map["noteField"]
        .as_str()
        .unwrap_or("$locationNote")
        .to_owned();
    let sources = map["sourceField"]
        .as_str()
        .unwrap_or("$locationSources")
        .to_owned();
    map["noteField"] = json!(note);
    map["sourceField"] = json!(sources);
    let point = &result["match"];
    let data = Map::from_iter([
        ("$id".into(), scene["info"]["id"].clone()),
        (latitude, point["latitude"].clone()),
        (longitude, point["longitude"].clone()),
        (note, point["description"].clone()),
        (sources, json!([point["source"]])),
    ]);
    let columns: Vec<_> = data
        .keys()
        .map(|key| {
            if let Some(meta) = key.strip_prefix('$') {
                json!({"meta": meta})
            } else {
                json!({"property": key.split('.').collect::<Vec<_>>()})
            }
        })
        .collect();
    scene["datasets"]["location"] = json!({
        "session": scene["model"]["session"],
        "revision": scene["model"]["revision"],
        "derived": true,
        "origin": "geocoder",
        "truncated": false,
        "columns": columns,
        "rows": [data.values().collect::<Vec<_>>()],
    });
    scene["views"][0]["data"]["location"] = json!("location");
}

fn invalid(message: impl Into<String>, declaration: &Value) -> ModelError {
    ModelError::with_details(
        "INVALID_INFO_CARD",
        message,
        json!({"source": declaration["origin"]}),
    )
}

fn registration_budget(message: &str) -> ModelError {
    error("INFO_CARD_BUDGET_EXCEEDED", message)
}

fn source_read_error(failure: std::io::Error) -> ModelError {
    error("SOURCE_READ_FAILED", failure.to_string())
}

fn module_path(path: &str, module: &str) -> String {
    let directory = Path::new(path).parent().unwrap_or_else(|| Path::new(""));
    normalize(&directory.join(module))
        .to_string_lossy()
        .replace(std::path::MAIN_SEPARATOR, "/")
}

fn parse_registrations(
    root: &Path,
    candidates: &[Candidate],
) -> ModelResult<HashMap<String, Value>> {
    let mut result = HashMap::new();
    for candidate in candidates {
        let source = read_source(root, &candidate.file).map_err(|failure| {
            if failure.code == "MODEL_BUDGET_EXCEEDED" {
                registration_budget("Info card sources exceed their size budget.")
            } else {
                failure
            }
        })?;
        if !source.lines().any(|line| {
            line.trim_start_matches('\u{feff}').starts_with("InfoCard ")
                || line
                    .trim_start_matches('\u{feff}')
                    .starts_with("InfoCard\t")
        }) {
            continue;
        }
        let hash = sha(&source);
        for declaration in parse_source(&candidate.path, &source, &hash, 32, false)?.declarations {
            if declaration["type"] != "InfoCard" || declaration["kind"] != "object" {
                return Err(invalid(
                    "Keep InfoCard declarations in a separate .cepv file.",
                    &declaration,
                ));
            }
            let record_type = declaration["id"].as_str().unwrap_or_default();
            if result.contains_key(record_type) {
                return Err(invalid(
                    format!("Duplicate default info card for {record_type}."),
                    &declaration,
                ));
            }
            let config = properties(&declaration);
            let (options, module) = parse_configuration(&config, &declaration)?;
            if module != "builtin:card" {
                project_file(root, &module_path(&candidate.path, module))?;
            }
            result.insert(
                record_type.to_string(),
                json!({
                    "path": candidate.path,
                    "hash": hash,
                    "module": module,
                    "options": options,
                }),
            );
        }
    }
    Ok(result)
}

fn parse_configuration<'a>(
    config: &'a Value,
    declaration: &Value,
) -> ModelResult<(Value, &'a str)> {
    let mut options = json!({"labelField": "$id"});
    let config = config.as_object().expect("parsed definition properties");
    for key in config.keys() {
        if !matches!(
            key.as_str(),
            "module" | "label" | "summary" | "details" | "links" | "locale" | "map"
        ) {
            return Err(invalid(
                format!("Unknown info card field: {key}."),
                declaration,
            ));
        }
    }
    let nonempty = |value: &Value| value.as_str().is_some_and(|text| !text.is_empty());
    for (key, option) in TEXT_OPTIONS {
        if let Some(value) = config.get(*key) {
            if !nonempty(value) {
                return Err(invalid(
                    format!("{key} must be nonempty text."),
                    declaration,
                ));
            }
            options[*option] = value.clone();
        }
    }
    options["detailFields"] = match config.get("details") {
        None | Some(Value::Null) => json!([]),
        Some(Value::Array(details)) if details.iter().all(nonempty) => json!(details),
        Some(Value::Object(details)) if details.values().all(nonempty) => {
            json!(
                details
                    .iter()
                    .map(|(field, label)| json!({"field": field, "label": label}))
                    .collect::<Vec<_>>()
            )
        }
        _ => {
            return Err(invalid(
                "details must be a field list or label mapping.",
                declaration,
            ));
        }
    };
    if let Some(mapping) = config.get("map") {
        options["map"] = parse_mapping(mapping)?;
    }
    let module = match config.get("module") {
        None | Some(Value::Null) => "builtin:card",
        Some(Value::String(module)) if module == "builtin:card" || module.ends_with(".js") => {
            module
        }
        _ => {
            return Err(error(
                "INVALID_INFO_CARD",
                "Use builtin:card or a project JavaScript view.",
            ));
        }
    };
    Ok((options, module))
}

fn parse_mapping(mapping: &Value) -> ModelResult<Value> {
    let mapping = mapping
        .as_object()
        .filter(|mapping| {
            mapping.contains_key("latitude")
                && mapping.contains_key("longitude")
                && mapping.iter().all(|(key, value)| {
                    MAPPING_OPTIONS.iter().any(|(allowed, _)| key == allowed)
                        && value.as_str().is_some_and(|value| !value.is_empty())
                })
        })
        .ok_or_else(|| {
            error(
                "INVALID_INFO_CARD",
                "map needs latitude/longitude field names; note/sources are optional.",
            )
        })?;
    if mapping
        .get("country")
        .and_then(Value::as_str)
        .is_some_and(|country| !valid_country(country))
    {
        return Err(error(
            "INVALID_INFO_CARD",
            "map.country must be a two-letter country code.",
        ));
    }
    if mapping
        .get("style")
        .and_then(Value::as_str)
        .is_some_and(|style| {
            !matches!(
                style,
                "liberty" | "positron" | "bright" | "dark" | "3d" | "offline"
            )
        })
    {
        return Err(error(
            "INVALID_INFO_CARD",
            "map.style must be liberty, positron, bright, dark, 3d or offline.",
        ));
    }
    let mut options = Map::new();
    for key in ["country", "style"] {
        if let Some(value) = mapping.get(key) {
            let option = if key == "style" { "mapStyle" } else { key };
            options.insert(option.into(), value.clone());
        }
    }
    for (key, value) in mapping {
        if !matches!(key.as_str(), "country" | "style") {
            let (_, option) = MAPPING_OPTIONS
                .iter()
                .find(|(allowed, _)| key == allowed)
                .expect("checked mapping");
            options.insert((*option).into(), value.clone());
        }
    }
    Ok(Value::Object(options))
}
