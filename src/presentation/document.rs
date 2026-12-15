use super::host::normalize;
use super::view_model::{compile, presentation_layout, properties};
use super::*;
use crate::core::{ModelQuery, ModelStore, discover_bounded, parse_source};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use percent_encoding::{AsciiSet, NON_ALPHANUMERIC, utf8_percent_encode};
use regex::Regex;
use serde_json::Map;
use std::{
    collections::{BTreeMap, BTreeSet, HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
    sync::{LazyLock, Mutex},
    time::{Duration, Instant, UNIX_EPOCH},
};

const DOCUMENT_LIMIT: usize = 1024 * 1024;
// RFC 2396 component escaping is used for the project asset namespace.
const QUERY_ENCODE: &AsciiSet = &NON_ALPHANUMERIC
    .remove(b'-')
    .remove(b'.')
    .remove(b'_')
    .remove(b'~');
const SEGMENT_ENCODE: &AsciiSet = &QUERY_ENCODE
    .remove(b'!')
    .remove(b'\'')
    .remove(b'(')
    .remove(b')')
    .remove(b'*');
const PRESETS: &[(&str, &str)] = &[
    ("flow", "nodes"),
    ("diagram", "nodes"),
    ("kanban", "items"),
    ("timeline", "items"),
    ("gantt", "items"),
    ("infographic", "items"),
    ("table", "rows"),
    ("graph", "nodes"),
    ("relation-map", "nodes"),
    ("star-map", "nodes"),
    ("map", "places"),
    ("card", "records"),
    ("html", ""),
];

pub fn project_file(project: &Path, relative: &str) -> ModelResult<PathBuf> {
    let root = fs::canonicalize(project)
        .map_err(|_| error("ASSET_NOT_FOUND", "Project asset does not exist."))?;
    let candidate = normalize(&root.join(relative));
    if Path::new(relative).is_absolute() || candidate == root || !candidate.starts_with(&root) {
        return Err(error("ASSET_SCOPE", "Asset must stay inside its project."));
    }
    let physical = fs::canonicalize(candidate).map_err(|_| {
        let mut failure = error("ASSET_NOT_FOUND", "Project asset does not exist.");
        failure.details = json!({"path":relative});
        failure
    })?;
    if !physical.starts_with(&root) || physical == root {
        return Err(error("ASSET_SCOPE", "Asset link escaped its project."));
    }
    if !physical.is_file() {
        return Err(error("ASSET_NOT_FOUND", "Project asset does not exist."));
    }
    Ok(physical)
}

pub fn project_asset_url(project: &str, path: &str) -> String {
    let project = URL_SAFE_NO_PAD.encode(project);
    let path = path
        .split('/')
        .map(|item| utf8_percent_encode(item, SEGMENT_ENCODE).to_string())
        .collect::<Vec<_>>()
        .join("/");
    format!("/p/{project}/{path}")
}

fn strip_cepv_ext(path: &str) -> Option<&str> {
    path.strip_suffix(".cepv")
        .or_else(|| path.strip_suffix(".CEPV"))
}

pub fn cepv_url_display(project: &str, route_target: &str) -> String {
    let trimmed = route_target.trim_start_matches('/');
    if project.is_empty() || project == "." {
        format!("/{trimmed}/cepv")
    } else {
        format!("/{trimmed}/cepv?p={project}")
    }
}

pub fn presentation_url(project: &str, path: &str) -> String {
    let encode = |value: &str| {
        utf8_percent_encode(value, QUERY_ENCODE)
            .to_string()
            .replace("%20", "+")
    };
    if let Some(stem) = strip_cepv_ext(path) {
        let encoded_path = stem
            .split('/')
            .map(|item| utf8_percent_encode(item, SEGMENT_ENCODE).to_string())
            .collect::<Vec<_>>()
            .join("/");
        if project.is_empty() || project == "." {
            format!("/{encoded_path}/cepv")
        } else {
            format!("/{encoded_path}/cepv?p={}", encode(project))
        }
    } else if path.ends_with(".json") {
        format!(
            "/present.html?project={}&viewmodel={}",
            encode(project),
            encode(path)
        )
    } else {
        project_asset_url(project, path)
    }
}

fn module_path(path: &str, module: &str) -> String {
    normalize(
        &Path::new(path)
            .parent()
            .unwrap_or_else(|| Path::new(""))
            .join(module),
    )
    .to_string_lossy()
    .into_owned()
}

fn invalid(message: impl Into<String>) -> ModelError {
    error("INVALID_PRESENTATION", message)
}

fn object<'a>(value: &'a Value, name: &str) -> ModelResult<&'a Map<String, Value>> {
    value
        .as_object()
        .ok_or_else(|| invalid(format!("{name} must be an object.")))
}

fn keys(value: &Map<String, Value>, allowed: &[&str]) -> ModelResult<()> {
    if value.keys().any(|key| !allowed.contains(&key.as_str())) {
        return Err(invalid("Unknown spec field."));
    }
    Ok(())
}

fn check_name(value: &str) -> ModelResult<()> {
    if value.is_empty()
        || value.len() > 64
        || !value.as_bytes()[0].is_ascii_alphabetic()
        || !value
            .bytes()
            .all(|ch| ch.is_ascii_alphanumeric() || b"_-".contains(&ch))
    {
        return Err(invalid(
            "Dataset, view and mount names need 1–64 ASCII identifier characters.",
        ));
    }
    Ok(())
}

fn alias_for(preset: &str) -> Option<&'static str> {
    PRESETS
        .iter()
        .find_map(|(name, alias)| (*name == preset).then_some(*alias))
}

fn from_view_model(input: &Value, path: &str) -> ModelResult<Value> {
    keys(
        object(input, "spec")?,
        &[
            "format",
            "version",
            "presentation",
            "title",
            "audience",
            "purpose",
            "data",
            "options",
            "layout",
        ],
    )?;
    if input["format"] != "cepheus.viewmodel" || input["version"] != 1 {
        return Err(invalid("Expected format cepheus.viewmodel, version 1."));
    }
    let preset = input["presentation"].as_str().unwrap_or_default().trim();
    let custom_module = preset.ends_with(".js") && !preset.starts_with("builtin:");
    let required = if custom_module {
        None
    } else {
        Some(alias_for(preset).ok_or_else(|| {
            let names = PRESETS.iter().map(|(name, _)| *name).collect::<Vec<_>>();
            invalid(format!(
                "Unknown presentation. Choose {}, or a project .js view module.",
                names.join(", ")
            ))
        })?)
    };
    let data = object(&input["data"], "data")?;
    let options = input
        .get("options")
        .map(|value| object(value, "options"))
        .transpose()?
        .cloned()
        .unwrap_or_default();
    if options.contains_key("layout") {
        return Err(invalid("Declare layout at the ViewModel top level."));
    }
    let layout = input.get("layout").map(presentation_layout).transpose()?;
    if layout.is_some() && !matches!(preset, "flow" | "relation-map" | "diagram") {
        return Err(invalid(
            "Saved node positions currently apply to flow, diagram and relation-map presentations.",
        ));
    }
    if let Some(required) = required {
        let default_aliases = json!([required]);
        let configured_aliases = match preset {
            _ if required == "items" => options.get("itemAliases"),
            "flow" | "diagram" | "star-map" | "relation-map" => options.get("nodeAliases"),
            _ => None,
        };
        let aliases = configured_aliases
            .filter(|value| !value.is_null())
            .unwrap_or(&default_aliases);
        if aliases.as_array().is_none_or(|list| {
            list.is_empty()
                || !list
                    .iter()
                    .all(|alias| alias.as_str().is_some_and(|key| data.contains_key(key)))
        }) {
            return Err(invalid(format!(
                "Bind {required} (or configured aliases) to a runtime query in data."
            )));
        }
    } else if data.is_empty() {
        return Err(invalid(
            "Bind at least one dataset in data for a custom view module.",
        ));
    }
    for key in ["compact", "showTitle"] {
        if options.get(key).is_some_and(|value| !value.is_boolean()) {
            return Err(invalid(format!("{key} must be a boolean.")));
        }
    }
    let mut view_options = json!({"compact":true});
    if preset == "flow" {
        merge(
            &mut view_options,
            json!({"direction":"auto","minimap":false}),
        );
    }
    if preset == "diagram" {
        merge(
            &mut view_options,
            json!({"direction":"auto","minimap":false,"trace":"down"}),
        );
    }
    merge(&mut view_options, Value::Object(options));
    if let Some(layout) = layout {
        view_options["layout"] = layout;
    }
    let default_title = json!(
        Path::new(path)
            .file_stem()
            .unwrap_or_default()
            .to_string_lossy()
    );
    let bindings: Map<String, Value> = data
        .keys()
        .map(|alias| (alias.clone(), json!(alias)))
        .collect();
    let module = if custom_module {
        preset.to_owned()
    } else {
        format!("builtin:{preset}")
    };
    let mut spec = json!({
        "format":"cepheus.presentation","version":1,"id":format!("vm-{}", &sha(path)[..32]),
        "title":input.get("title").filter(|value| !value.is_null()).unwrap_or(&default_title),
        "data":data,"views":[{"id":"main","element":"cepheus-view","module":module,"data":bindings,"options":view_options}]
    });
    merge(&mut spec, pick(input, &["audience", "purpose"]));
    Ok(spec)
}

pub struct PresentationDocument {
    pub path: String,
    pub revision: String,
    pub spec: Value,
    local_source: Option<String>,
    local: Vec<(String, String)>,
}

impl PresentationDocument {
    pub fn load(project: &Path, path: &str) -> ModelResult<Self> {
        let source_model = path.ends_with(".cepv");
        let json_model = path.ends_with(".json");
        if !source_model && !json_model && !path.ends_with(".html") {
            return Err(invalid(
                "Use a .cepv ViewModel, ViewModel JSON, or an HTML composition.",
            ));
        }
        let file = project_file(project, path)?;
        let bytes = bounded_read(&file, DOCUMENT_LIMIT).map_err(|failure| {
            if failure.kind() == std::io::ErrorKind::InvalidData {
                invalid("Document exceeds 1 MiB.")
            } else {
                invalid("Cannot read the presentation.")
            }
        })?;
        let source =
            std::str::from_utf8(&bytes).map_err(|_| invalid("ViewModel source must be UTF-8."))?;
        let revision = sha(&bytes);
        let (spec, local_source, local) = if source_model {
            let compiled = compile(path, source, &revision)?;
            (
                from_view_model(&compiled.spec, path)?,
                compiled.local_source,
                compiled.local,
            )
        } else {
            let raw = if json_model {
                source
            } else {
                static SCRIPTS: LazyLock<Regex> = LazyLock::new(|| {
                    Regex::new(r"(?is)<!--.*?-->|<script\b([^>]*)>(.*?)</script\s*>").unwrap()
                });
                static SCRIPT_TYPE: LazyLock<Regex> = LazyLock::new(|| {
                    Regex::new(r#"(?i)(?:^|\s)type\s*=\s*(?:"([^"]*)"|'([^']*)')"#).unwrap()
                });
                let mut specifications = SCRIPTS.captures_iter(source).filter_map(|matched| {
                    let kind = SCRIPT_TYPE.captures(matched.get(1)?.as_str())?;
                    (kind.get(1).or_else(|| kind.get(2))?.as_str() == "application/cepheus+json")
                        .then(|| matched.get(2).unwrap().as_str())
                });
                specifications.next().filter(|_| specifications.next().is_none()).ok_or_else(|| {
                    invalid(r#"HTML needs exactly one <script type="application/cepheus+json"> spec."#)
                })?
            };
            let parsed = serde_json::from_str(raw.trim_start_matches('\u{feff}'))
                .map_err(|_| invalid("ViewModel or embedded spec is not valid JSON."))?;
            (
                if json_model {
                    from_view_model(&parsed, path)?
                } else {
                    parsed
                },
                None,
                Vec::new(),
            )
        };
        Self::validate(project, path, &spec)?;
        Ok(Self {
            path: path.into(),
            spec,
            revision,
            local_source,
            local,
        })
    }

    fn validate(project: &Path, path: &str, spec: &Value) -> ModelResult<()> {
        keys(
            object(spec, "spec")?,
            &[
                "format", "version", "id", "title", "audience", "purpose", "data", "views",
            ],
        )?;
        if spec["format"] != "cepheus.presentation" || spec["version"] != 1 {
            return Err(invalid("Expected format cepheus.presentation, version 1."));
        }
        for key in ["id", "title"] {
            if spec[key].as_str().is_none_or(|text| text.trim().is_empty()) {
                return Err(invalid(format!("{key} must be nonempty text.")));
            }
        }
        for key in ["audience", "purpose"] {
            if spec.get(key).is_some_and(|value| !value.is_string()) {
                return Err(invalid(format!("{key} must be text.")));
            }
        }
        let data = object(&spec["data"], "data")?;
        if data.len() > 16 {
            return Err(invalid("At most 16 datasets per presentation."));
        }
        for (name, dataset) in data {
            check_name(name)?;
            keys(object(dataset, "dataset")?, &["query", "limit"])?;
            object(&dataset["query"], "query")?;
            if dataset.get("limit").is_some_and(|value| {
                value
                    .as_u64()
                    .is_none_or(|limit| !(1..=200).contains(&limit))
            }) {
                return Err(invalid("Dataset limit must be an integer from 1 to 200."));
            }
        }
        let mounts = spec["views"]
            .as_array()
            .filter(|views| views.len() <= 32)
            .ok_or_else(|| invalid("views must be a list of at most 32 mounts."))?;
        let mut ids = HashSet::new();
        let mut elements = HashSet::new();
        for view in mounts {
            keys(
                object(view, "view")?,
                &["id", "module", "element", "data", "options"],
            )?;
            for (key, seen) in [("id", &mut ids), ("element", &mut elements)] {
                let name = view[key]
                    .as_str()
                    .ok_or_else(|| invalid(format!("View {key} must be text.")))?;
                check_name(name)?;
                if !seen.insert(name) {
                    return Err(invalid("View IDs and mount elements must be unique."));
                }
            }
            let module = view["module"]
                .as_str()
                .ok_or_else(|| invalid("View module must be text."))?;
            if let Some(preset) = module.strip_prefix("builtin:") {
                if alias_for(preset).is_none() {
                    return Err(invalid(format!("Unknown built-in view: {module}")));
                }
            } else {
                if !module.ends_with(".js") {
                    return Err(invalid("Custom view modules must be JavaScript files."));
                }
                project_file(project, &module_path(path, module))?;
            }
            for (alias, target) in object(&view["data"], "view data bindings")? {
                check_name(alias)?;
                if target.as_str().is_none_or(|key| !data.contains_key(key)) {
                    return Err(invalid("View binding must name a declared dataset."));
                }
            }
            if let Some(options) = view.get("options") {
                object(options, "view options")?;
                if module == "builtin:kanban" {
                    super::kanban::validate(options, path)?;
                }
            }
        }
        Ok(())
    }

    pub fn view_model(&self) -> PresentationViewModel<'_> {
        PresentationViewModel {
            data: &self.spec["data"],
        }
    }

    pub fn definition_revision(&self) -> String {
        if !self.path.ends_with(".cepv") && !self.path.ends_with(".json") {
            return self.revision.clone();
        }
        let mut definition = self.spec.clone();
        for view in definition["views"].as_array_mut().into_iter().flatten() {
            if let Some(options) = view["options"].as_object_mut() {
                options.shift_remove("layout");
            }
        }
        sha(crate::core::canonical(&definition))
    }
}

pub struct PresentationViewModel<'a> {
    pub data: &'a Value,
}

impl PresentationViewModel<'_> {
    pub fn evaluate(
        &self,
        store: &ModelStore,
        name: &str,
        require_fresh: bool,
    ) -> ModelResult<Map<String, Value>> {
        let start = Instant::now();
        let mut datasets = Map::new();
        for (alias, definition) in object(self.data, "data")? {
            if start.elapsed() >= Duration::from_secs(2) {
                return Err(error(
                    "QUERY_BUDGET_EXCEEDED",
                    "Scene exceeded its execution budget.",
                ));
            }
            let query = &definition["query"];
            let limit = definition["limit"].as_u64().unwrap_or(200);
            let mut result = ModelQuery::new(store).run(
                "model_query",
                json!({
                    "project":name,"requireFresh":require_fresh,"query":query,"limit":limit
                }),
            )?;
            result["query"] = query.clone();
            result["limit"] = json!(limit);
            datasets.insert(alias.clone(), result);
        }
        if start.elapsed() >= Duration::from_secs(2) {
            return Err(error(
                "QUERY_BUDGET_EXCEEDED",
                "Scene exceeded its execution budget.",
            ));
        }
        Ok(datasets)
    }
}

pub struct PresentationService {
    host: ProjectHost,
    overlays: Mutex<HashMap<String, ModelStore>>,
}

impl PresentationService {
    pub fn new(host: ProjectHost) -> Self {
        Self {
            host,
            overlays: Mutex::default(),
        }
    }

    pub fn scene(
        &self,
        path: &str,
        project: Option<&str>,
        require_fresh: bool,
    ) -> ModelResult<Value> {
        let directory = self.host.project_directory(project)?;
        let document = PresentationDocument::load(&directory, path)?;
        let name = self.host.project_name(project)?;
        let token = project.unwrap_or(&self.host.default_project);
        self.host.with_runtime(project, |runtime| {
            runtime.run("model_status", json!({"requireFresh": require_fresh}))?;
            let state = runtime.store.status();
            if let Some(source) = &document.local_source {
                for (key, id) in &document.local {
                    if runtime.store.record(key).is_some() {
                        return Err(invalid(format!("A local declaration reuses the model identity {id}; rename it or promote it to a .cep file.")));
                    }
                }
                if state["stale"] == true {
                    return Err(error("MODEL_NOT_CURRENT", "Model changes are unpublished; local declarations wait for a current model."));
                }
                let key = format!("{}|{}|{}|{}", directory.display(), document.revision, state["session"], state["revision"]);
                let mut overlays = self.overlays.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
                if !overlays.contains_key(&key) {
                    let mut overlay = runtime.store.fork()?;
                    let publication = overlay.apply(BTreeMap::from([(format!("{path}#local"),Some(source.clone()))]), Vec::new());
                    if let Some(diagnostic) = values(&publication["diagnostics"]).first() {
                        return Err(invalid(diagnostic["message"].as_str().unwrap_or("Local declarations are invalid.")));
                    }
                    if overlays.len() >= 4 { overlays.clear(); }
                    overlays.insert(key.clone(), overlay);
                }
                Self::evaluate(&document, &overlays[&key], &state, &name, token, require_fresh)
            } else {
                Self::evaluate(&document, &runtime.store, &state, &name, token, require_fresh)
            }
        })
    }

    fn evaluate(
        document: &PresentationDocument,
        store: &ModelStore,
        state: &Value,
        name: &str,
        token: &str,
        require_fresh: bool,
    ) -> ModelResult<Value> {
        let datasets = document.view_model().evaluate(store, name, require_fresh)?;
        let mut presentation = pick(&document.spec, &["id", "title", "audience", "purpose"]);
        merge(
            &mut presentation,
            json!({"path":document.path,"revision":document.revision,"definitionRevision":document.definition_revision()}),
        );
        let mut views = values(&document.spec["views"]).to_vec();
        for view in &mut views {
            let module = view["module"].as_str().unwrap_or_default();
            if let Some(preset) = module.strip_prefix("builtin:") {
                let role = alias_for(preset).unwrap_or_default();
                let alias = view["data"][role].as_str().unwrap_or_default();
                if let Some(fields) = datasets
                    .get(alias)
                    .and_then(|dataset| observed_fields(store, dataset))
                {
                    for field in values(&view["options"]["relations"])
                        .iter()
                        .filter_map(Value::as_str)
                    {
                        if !fields.contains(field) {
                            let mut failure = invalid(format!(
                                "Relation field is not a property of the selected records: {field}{}",
                                super::kanban::suggestion(field, &fields)
                            ));
                            failure.details = json!({"path":document.path,"field":field});
                            return Err(failure);
                        }
                    }
                }
                if preset == "kanban" {
                    super::kanban::check_scene(
                        &view["options"],
                        &datasets,
                        |dataset| observed_fields(store, dataset),
                        &document.path,
                    )?;
                }
                view["moduleUrl"] = json!(format!("/cepheus/views/{preset}.js"));
            } else {
                view["moduleUrl"] = json!(project_asset_url(
                    token,
                    &module_path(&document.path, module)
                ));
            }
        }
        let scene = json!({
            "format":"cepheus.scene","version":1,"project":name,"presentation":presentation,
            "model":pick(state,&["session","revision","indexState","stale","diagnosticCount"]),
            "datasets":datasets,"views":views,
        });
        if serde_json::to_vec(&scene).unwrap_or_default().len() > DOCUMENT_LIMIT {
            return Err(error(
                "SCENE_TOO_LARGE",
                "Scene exceeds 1 MiB; narrow its datasets.",
            ));
        }
        Ok(scene)
    }
}

pub(super) fn observed_fields(store: &ModelStore, dataset: &Value) -> Option<BTreeSet<String>> {
    let id = values(&dataset["columns"])
        .iter()
        .position(|column| column["meta"] == "id")?;
    let types: HashSet<&str> = values(&dataset["rows"])
        .iter()
        .filter_map(|row| {
            let id = row.get(id)?.as_str()?;
            store.record(&crate::core::entity_key(id))?["type"].as_str()
        })
        .collect();
    if types.is_empty() {
        return None;
    }
    Some(
        store
            .records()
            .filter(|record| {
                record["kind"] == "object"
                    && record["type"]
                        .as_str()
                        .is_some_and(|name| types.contains(name))
            })
            .flat_map(|record| {
                record["props"]
                    .as_object()
                    .into_iter()
                    .flat_map(|props| props.keys().cloned())
            })
            .collect(),
    )
}

#[derive(Default)]
pub struct PresentationIndex {
    cache: Mutex<HashMap<(PathBuf, u128, u64), Value>>,
}

impl PresentationIndex {
    pub fn list(&self, host: &ProjectHost, project: Option<&str>) -> ModelResult<Value> {
        let root = host.project_directory(project)?;
        let mut entries = Vec::new();
        let start = Instant::now();
        let budget = Duration::from_secs(3);
        let (discovered, mut truncated) = discover_bounded(&root, ".cepv", true, 500, budget)?;
        let mut cache = self
            .cache
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        for file in discovered {
            if start.elapsed() > budget {
                truncated = true;
                break;
            }
            let file = root.join(file);
            let relative = file
                .strip_prefix(&root)
                .unwrap_or(&file)
                .to_string_lossy()
                .replace(std::path::MAIN_SEPARATOR, "/");
            let Ok(file) = project_file(&root, &relative) else {
                continue;
            };
            let Ok(metadata) = fs::metadata(&file) else {
                continue;
            };
            let modified = metadata
                .modified()
                .ok()
                .and_then(|date| date.duration_since(UNIX_EPOCH).ok())
                .map_or(0, |date| date.as_millis());
            let key = (file.clone(), modified, metadata.len());
            if let Some(entry) = cache.get(&key) {
                entries.push(entry.clone());
                continue;
            }
            let describe = || -> ModelResult<Option<Value>> {
                let bytes = bounded_read(&file, DOCUMENT_LIMIT).map_err(|failure| {
                    if failure.kind() == std::io::ErrorKind::InvalidData {
                        invalid("Document exceeds 1 MiB.")
                    } else {
                        error("SOURCE_READ_FAILED", "Cannot read the ViewModel.")
                    }
                })?;
                let source = std::str::from_utf8(&bytes)
                    .map_err(|_| error("SOURCE_ENCODING", "ViewModel source must be UTF-8."))?;
                let declarations =
                    parse_source(&relative, source, &sha(bytes.as_slice()), 32, false)?
                        .declarations;
                let Some(declaration) = declarations
                    .iter()
                    .find(|item| item["kind"] == "object" && item["type"] == "ViewModel")
                else {
                    return Ok(None);
                };
                let props = properties(declaration);
                let text = |name: &str| {
                    props[name]
                        .as_str()
                        .filter(|value| !value.trim().is_empty())
                };
                let mut result = json!({
                    "path":relative,"title":text("title").or(declaration["id"].as_str()),"presentation":text("presentation"),
                    "valid":true,"modified":modified,
                });
                for name in ["purpose", "audience"] {
                    if let Some(value) = text(name) {
                        result[name] = json!(value);
                    }
                }
                if !props["layout"].is_null() {
                    result["layout"] = json!(true);
                }
                if let Err(failure) = PresentationDocument::load(&root, &relative) {
                    result["valid"] = json!(false);
                    result["error"] = json!({"code":failure.code,"message":failure.message});
                }
                Ok(Some(result))
            };
            let entry = match describe() {
                Ok(Some(entry)) => entry,
                Ok(None) => continue,
                Err(failure) => {
                    json!({"path":relative,"title":file.file_stem().unwrap_or_default().to_string_lossy(),"presentation":null,
                    "valid":false,"error":{"code":failure.code,"message":failure.message},"modified":modified})
                }
            };
            if cache.len() >= 1024 {
                cache.clear();
            }
            cache.insert(key, entry.clone());
            entries.push(entry);
        }
        let (compositions, composition_truncated) =
            discover_bounded(&root, ".presentation.html", true, 200, budget)?;
        truncated |= composition_truncated;
        for file in compositions {
            if start.elapsed() > budget {
                truncated = true;
                break;
            }
            let file = root.join(file);
            let relative = file
                .strip_prefix(&root)
                .unwrap_or(&file)
                .to_string_lossy()
                .replace(std::path::MAIN_SEPARATOR, "/");
            let Ok(file) = project_file(&root, &relative) else {
                continue;
            };
            let Ok(metadata) = fs::metadata(&file) else {
                continue;
            };
            let modified = metadata
                .modified()
                .ok()
                .and_then(|date| date.duration_since(UNIX_EPOCH).ok())
                .map_or(0, |date| date.as_millis());
            let key = (file.clone(), modified, metadata.len());
            if let Some(entry) = cache.get(&key) {
                entries.push(entry.clone());
                continue;
            }
            let entry = match PresentationDocument::load(&root, &relative) {
                Ok(document) => {
                    let spec = &document.spec;
                    let mut entry = json!({
                        "path":relative,
                        "title":spec["title"].as_str().or_else(|| spec["id"].as_str()).unwrap_or(&relative),
                        "presentation":"html","valid":true,"modified":modified,
                    });
                    for name in ["purpose", "audience"] {
                        if let Some(value) = spec[name].as_str().filter(|value| !value.trim().is_empty()) {
                            entry[name] = json!(value);
                        }
                    }
                    entry
                }
                Err(failure) => json!({
                    "path":relative,
                    "title":relative,
                    "presentation":"html","valid":false,"modified":modified,
                    "error":{"code":failure.code,"message":failure.message}
                }),
            };
            if cache.len() >= 1024 {
                cache.clear();
            }
            cache.insert(key, entry.clone());
            entries.push(entry);
        }
        let rank = |value: &Value| {
            PRESETS
                .iter()
                .position(|(name, _)| value["presentation"] == *name)
                .unwrap_or(PRESETS.len())
        };
        entries.sort_by(|a, b| {
            rank(a)
                .cmp(&rank(b))
                .then_with(|| {
                    a["title"]
                        .as_str()
                        .unwrap_or_default()
                        .to_lowercase()
                        .cmp(&b["title"].as_str().unwrap_or_default().to_lowercase())
                })
                .then_with(|| a["path"].as_str().cmp(&b["path"].as_str()))
        });
        let project_path = project.unwrap_or(&host.default_project);
        let mut stem_counts: HashMap<String, usize> = HashMap::new();
        for entry in &entries {
            if let Some(stem) = entry["path"]
                .as_str()
                .and_then(strip_cepv_ext)
                .and_then(|value| value.rsplit('/').next())
            {
                *stem_counts.entry(stem.to_owned()).or_insert(0) += 1;
            }
        }
        for entry in &mut entries {
            if let Some(without_ext) = entry["path"].as_str().and_then(strip_cepv_ext) {
                let file_stem = without_ext.rsplit('/').next().unwrap_or(without_ext);
                let target = if stem_counts.get(file_stem).copied().unwrap_or(0) == 1 {
                    file_stem
                } else {
                    without_ext
                };
                entry["url"] = json!(cepv_url_display(project_path, target));
            }
        }
        Ok(
            json!({"project":host.project_name(project)?,"projectPath":project_path,"count":entries.len(),"truncated":truncated,"presentations":entries}),
        )
    }

    pub fn resolve_cepv(
        &self,
        host: &ProjectHost,
        project: Option<&str>,
        target: &str,
    ) -> ModelResult<String> {
        let trimmed = target.trim().trim_start_matches('/');
        let trimmed = trimmed.strip_suffix("/cepv").unwrap_or(trimmed);
        if trimmed.is_empty() {
            return Err(error("INVALID_PRESENTATION", "Missing presentation path."));
        }
        let root = host.project_directory(project)?;
        if trimmed.ends_with(".cepv") || trimmed.ends_with(".CEPV") || trimmed.ends_with(".json") || trimmed.ends_with(".html") {
            return Ok(trimmed.to_owned());
        }
        let direct = format!("{trimmed}.cepv");
        if project_file(&root, &direct).is_ok() {
            return Ok(direct);
        }
        let listed = self.list(host, project)?;
        let entries = values(&listed["presentations"]);
        let mut exact_matches = Vec::new();
        let mut stem_matches = Vec::new();
        for entry in entries {
            let Some(path) = entry["path"].as_str() else {
                continue;
            };
            let Some(without_ext) = strip_cepv_ext(path) else {
                continue;
            };
            if without_ext == trimmed {
                exact_matches.push(path.to_owned());
            } else if without_ext.rsplit('/').next() == Some(trimmed) {
                stem_matches.push(path.to_owned());
            }
        }
        if exact_matches.len() == 1 {
            return Ok(exact_matches.remove(0));
        }
        if stem_matches.len() == 1 {
            return Ok(stem_matches.remove(0));
        }
        if stem_matches.len() > 1 {
            return Err(error(
                "AMBIGUOUS_PRESENTATION",
                format!(
                    "Multiple .cepv files match '{trimmed}'. Include the folder path, e.g. /{}/cepv.",
                    strip_cepv_ext(&stem_matches[0]).unwrap_or(&stem_matches[0])
                ),
            ));
        }
        Err(error("ASSET_NOT_FOUND", format!("ViewModel '{trimmed}.cepv' does not exist.")))
    }

    pub fn list_with_usage(
        &self,
        host: &ProjectHost,
        project: Option<&str>,
        usage: &ViewUsageStore,
    ) -> ModelResult<Value> {
        let mut listed = self.list(host, project)?;
        let project_dir = host.project_directory(project)?;
        let counts = usage.counts_for_project(&project_dir);
        if let Some(entries) = listed["presentations"].as_array_mut() {
            for entry in entries.iter_mut() {
                let view_path = entry["path"].as_str().unwrap_or_default();
                let stats = counts.get(view_path).copied().unwrap_or_default();
                entry["visitCount"] = json!(stats.count);
                entry["lastVisited"] = json!(stats.last_visited);
            }
            entries.sort_by_key(|entry| {
                (
                    std::cmp::Reverse(entry["visitCount"].as_u64().unwrap_or(0)),
                    std::cmp::Reverse(entry["lastVisited"].as_u64().unwrap_or(0)),
                )
            });
        }
        Ok(listed)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn index_reports_bounded_discovery_and_invalid_documents() {
        let directory = tempfile::tempdir().unwrap();
        let host = ProjectHost::new(directory.path(), None);
        let index = PresentationIndex::default();
        let source = "ViewModel Steps\n  presentation: flow\n  nodes:\n    type: Step\n";
        fs::write(directory.path().join("upper.CEPV"), source).unwrap();
        let listed = index.list(&host, None).unwrap();
        assert_eq!(listed["count"], 1);
        assert_eq!(listed["presentations"][0]["path"], "upper.CEPV");
        assert_eq!(listed["presentations"][0]["valid"], false);
        assert_eq!(listed["truncated"], false);

        for ordinal in 0..500 {
            fs::write(
                directory.path().join(format!("example-{ordinal}.cepv")),
                source,
            )
            .unwrap();
        }
        let listed = index.list(&host, None).unwrap();
        assert_eq!(listed["count"], 500);
        assert_eq!(listed["truncated"], true);
    }

    #[test]
    fn diagram_presentation_binds_kinds_boundaries_and_accepts_layout() {
        let directory = tempfile::tempdir().unwrap();
        fs::write(
            directory.path().join("model.cep"),
            "服务 网关\n  类型: frontend\n  职责: 统一鉴权\n  依赖: [@订单服务]\n\n服务 订单服务\n  类型: backend\n\n关系 交易域\n  成员: [@网关, @订单服务]\n",
        )
        .unwrap();
        fs::write(
            directory.path().join("下单架构.cepv"),
            "ViewModel 下单架构\n  presentation: diagram\n  nodes:\n    type: 服务\n  edges:\n    from: relations\n  groups:\n    from: groups\n  options:\n    kindField: 类型\n    sublabelField: 职责\n    relations: [依赖]\n",
        )
        .unwrap();
        let host = ProjectHost::new(directory.path(), None);
        let service = PresentationService::new(host.clone());
        let scene = service.scene("下单架构.cepv", None, true).unwrap();
        let view = &scene["views"][0];
        assert_eq!(view["module"], "builtin:diagram");
        assert_eq!(view["options"]["trace"], "down");
        assert_eq!(view["options"]["compact"], true);
        assert_eq!(view["options"]["direction"], "auto");
        assert_eq!(view["data"]["nodes"], "nodes");
        assert_eq!(view["data"]["groups"], "groups");

        fs::write(
            directory.path().join("看板.cepv"),
            "ViewModel 看板\n  presentation: table\n  rows:\n    type: 服务\n  layout:\n    positions:\n      网关:\n        x: 12\n        y: 8\n",
        )
        .unwrap();
        let error = service.scene("看板.cepv", None, true).unwrap_err();
        assert!(
            error.to_string().contains("flow, diagram and relation-map"),
            "{error}"
        );
    }

    #[test]
    fn cepv_supports_custom_js_view_module() {
        let directory = tempfile::tempdir().unwrap();
        fs::write(
            directory.path().join("model.cep"),
            "Option Alpha\n  score: 9\n",
        )
        .unwrap();
        fs::write(
            directory.path().join("matrix.view.js"),
            "export function mount() { return { dispose() {} }; }\n",
        )
        .unwrap();
        fs::write(
            directory.path().join("tradeoff.cepv"),
            "ViewModel Tradeoff\n  presentation: matrix.view.js\n  items:\n    type: Option\n",
        )
        .unwrap();
        let host = ProjectHost::new(directory.path(), None);
        let service = PresentationService::new(host.clone());
        let scene = service.scene("tradeoff.cepv", None, true).unwrap();
        let view = &scene["views"][0];
        assert_eq!(view["module"], "matrix.view.js");
        assert!(
            view["moduleUrl"]
                .as_str()
                .is_some_and(|url| url.ends_with("/matrix.view.js")),
            "{view}"
        );
        let listed = PresentationIndex::default().list(&host, None).unwrap();
        assert_eq!(listed["count"], 1);
        assert_eq!(listed["presentations"][0]["valid"], true);
        assert_eq!(listed["presentations"][0]["presentation"], "matrix.view.js");
    }
}
