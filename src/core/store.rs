use super::*;
use serde_json::Map;
use std::{
    collections::{BTreeMap, BTreeSet},
    sync::{
        Arc,
        atomic::{AtomicU64, Ordering},
    },
    time::{SystemTime, UNIX_EPOCH},
};

#[derive(Clone)]
struct Source {
    hash: Option<String>,
    bytes: usize,
    declarations: Vec<Value>,
    error: Option<Value>,
}
type Index = BTreeMap<String, BTreeSet<String>>;

#[derive(Clone)]
pub struct ModelStore {
    pub max_records: usize,
    pub max_source_bytes: usize,
    pub session: String,
    pub revision: u64,
    pub generation: u64,
    pub published_generation: u64,
    checked_at: Option<String>,
    sources: BTreeMap<String, Arc<Source>>,
    pending: BTreeMap<String, Arc<Source>>,
    contributions: BTreeMap<String, BTreeMap<String, Vec<Value>>>,
    records: BTreeMap<String, Arc<Value>>,
    refs: BTreeMap<String, BTreeMap<String, bool>>,
    pub dependents: Index,
    pub by_kind: Index,
    pub by_type: Index,
    pub outgoing: Index,
    pub incoming: Index,
    pub memberships: Index,
    diagnostics: Vec<Value>,
    diagnostic_count: usize,
    stats: Value,
    last_read_errors: Vec<Value>,
}

impl Default for ModelStore {
    fn default() -> Self {
        Self::new(100000, 32 * 1024 * 1024)
    }
}

fn clock() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::AutoSi, true)
}
fn session_id() -> String {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    format!(
        "{}-{}-{}",
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_micros(),
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    )
}

impl ModelStore {
    pub fn new(max_records: usize, max_source_bytes: usize) -> Self {
        Self {
            max_records,
            max_source_bytes,
            session: session_id(),
            revision: 0,
            generation: 0,
            published_generation: 0,
            checked_at: None,
            sources: BTreeMap::new(),
            pending: BTreeMap::new(),
            contributions: BTreeMap::new(),
            records: BTreeMap::new(),
            refs: BTreeMap::new(),
            dependents: Index::new(),
            by_kind: Index::new(),
            by_type: Index::new(),
            outgoing: Index::new(),
            incoming: Index::new(),
            memberships: Index::new(),
            diagnostics: Vec::new(),
            diagnostic_count: 0,
            stats: json!({}),
            last_read_errors: Vec::new(),
        }
    }
    pub fn record(&self, key: &str) -> Option<&Value> {
        self.records.get(key).map(Arc::as_ref)
    }
    pub fn records(&self) -> impl Iterator<Item = &Value> {
        self.records.values().map(Arc::as_ref)
    }
    pub fn stale(&self) -> bool {
        !self.pending.is_empty() || !self.diagnostics.is_empty()
    }
    pub fn fork(&self) -> ModelResult<Self> {
        if self.stale() {
            return Err(ModelError::new(
                "MODEL_NOT_CURRENT",
                "Model has unpublished changes.",
            ));
        }
        let mut copy = self.clone();
        copy.session = session_id();
        copy.stats = json!({});
        Ok(copy)
    }

    pub fn status(&self) -> Value {
        json!({"session":self.session,"revision":(self.revision!=0).then_some(self.revision),
            "indexState":if !self.diagnostics.is_empty(){"error"}else if self.revision==0{"notReady"}else{"ready"},
            "stale":self.stale(),"observedGeneration":self.generation,"publishedGeneration":self.published_generation,
            "checkedAt":self.checked_at,"diagnostics":self.diagnostics,"diagnosticCount":self.diagnostic_count,
            "diagnosticsLimited":self.diagnostic_count>self.diagnostics.len(),"stats":self.stats,
            "recordCount":self.records.len(),"sourceCount":self.sources.len()})
    }
    pub fn known_sources(&self) -> BTreeMap<String, String> {
        self.sources
            .keys()
            .chain(self.pending.keys())
            .filter_map(|key| Some((key.clone(), self.known_hash(key)?.into())))
            .collect()
    }
    pub fn known_hash(&self, path: &str) -> Option<&str> {
        self.pending
            .get(path)
            .or_else(|| self.sources.get(path))
            .and_then(|source| source.hash.as_deref())
    }

    pub fn apply(
        &mut self,
        changes: BTreeMap<String, Option<String>>,
        read_errors: Vec<Value>,
    ) -> Value {
        let mut sizes: BTreeMap<_, _> = self
            .sources
            .iter()
            .chain(&self.pending)
            .map(|(path, s)| (path.clone(), s.bytes))
            .collect();
        sizes.extend(
            changes
                .iter()
                .map(|(path, source)| (path.clone(), source.as_ref().map_or(0, String::len))),
        );
        self.checked_at = Some(clock());
        self.stats = json!({"parsedFiles":0,"revalidatedRecords":0,"writtenRecords":0});
        if sizes.values().sum::<usize>() > self.max_source_bytes {
            self.generation += 1;
            self.set_diagnostics(vec![json!({"code":"MODEL_BUDGET_EXCEEDED","message":format!("Project source bytes exceed {}.",self.max_source_bytes)})]);
            return self.status();
        }
        let mut parsed = 0;
        let mut staged = false;
        for (path, source) in changes {
            let hash = source.as_ref().map(hash);
            if self.known_hash(&path) == hash.as_deref() {
                continue;
            }
            staged = true;
            let bytes = sizes[&path];
            let mut declarations = Vec::new();
            let mut error = None;
            if let Some(source) = source {
                parsed += 1;
                let result = if bytes > 1024 * 1024 {
                    Err(ModelError::with_details(
                        "SOURCE_TOO_LARGE",
                        "Source exceeds 1 MiB.",
                        json!({"path":path}),
                    ))
                } else {
                    parse_source(&path, &source, hash.as_deref().unwrap(), 32, false)
                };
                match result {
                    Ok(parsed) => declarations = parsed.declarations,
                    Err(problem) => error = Some(problem.to_json()),
                }
            }
            if self
                .sources
                .get(&path)
                .and_then(|source| source.hash.as_ref())
                == hash.as_ref()
            {
                self.pending.remove(&path);
            } else {
                self.pending.insert(
                    path,
                    Arc::new(Source {
                        hash,
                        bytes,
                        declarations,
                        error,
                    }),
                );
            }
        }
        if staged || read_errors != self.last_read_errors {
            self.generation += 1;
        }
        self.last_read_errors = read_errors.clone();
        let mut diagnostics = read_errors;
        diagnostics.extend(
            self.pending
                .values()
                .filter_map(|source| source.error.clone()),
        );
        self.stats["parsedFiles"] = json!(parsed);
        if !diagnostics.is_empty() || self.pending.is_empty() {
            if diagnostics.is_empty() {
                self.revision = self.revision.max(1);
                self.published_generation = self.generation;
            }
            self.set_diagnostics(diagnostics);
            return self.status();
        }
        let mut candidate: BTreeMap<String, BTreeMap<String, Vec<Value>>> = BTreeMap::new();
        for (path, source) in &self.pending {
            let old = self
                .sources
                .get(path)
                .into_iter()
                .flat_map(|s| &s.declarations);
            let keys: BTreeSet<_> = old
                .chain(&source.declarations)
                .map(|item| text(&item["key"]))
                .collect();
            for key in keys {
                candidate
                    .entry(key.into())
                    .or_insert_with(|| self.contributions.get(key).cloned().unwrap_or_default())
                    .remove(path);
            }
            for declaration in &source.declarations {
                candidate
                    .get_mut(text(&declaration["key"]))
                    .unwrap()
                    .entry(path.clone())
                    .or_default()
                    .push(declaration.clone());
            }
        }
        let mut updates = BTreeMap::new();
        let mut references = BTreeMap::new();
        self.stats["revalidatedRecords"] = json!(candidate.len());
        for (key, items) in &candidate {
            match merge(items.values().flatten().collect()) {
                Ok(merged) => {
                    if let Some(record) = &merged {
                        references.insert(key.clone(), references_of(record));
                    } else {
                        references.insert(key.clone(), BTreeMap::new());
                    }
                    updates.insert(key.clone(), merged);
                }
                Err(error) => diagnostics.push(error.to_json()),
            }
        }
        let count = updates
            .iter()
            .fold(self.records.len(), |count, (key, item)| {
                match (self.records.contains_key(key), item.is_some()) {
                    (true, false) => count - 1,
                    (false, true) => count + 1,
                    _ => count,
                }
            });
        if count > self.max_records {
            diagnostics.push(json!({"code":"MODEL_BUDGET_EXCEEDED","message":format!("Model exceeds {} records.",self.max_records)}));
        }
        let current = |key: &str| match updates.get(key) {
            Some(item) => item.as_ref(),
            None => self.record(key),
        };
        let mut owners: BTreeSet<_> = candidate.keys().cloned().collect();
        for key in candidate.keys() {
            if let Some(id) = key.strip_prefix("entity:") {
                if updates.contains_key(key)
                    && self.record(key).map(|r| &r["kind"]) == current(key).map(|r| &r["kind"])
                {
                    continue;
                }
                owners.extend(self.dependents.get(id).into_iter().flatten().cloned());
            }
        }
        for owner in owners {
            for (id, object_only) in references
                .get(&owner)
                .or_else(|| self.refs.get(&owner))
                .into_iter()
                .flatten()
            {
                let target = current(&entity_key(id));
                if target.is_none() || (*object_only && target.unwrap()["kind"] != "object") {
                    let absent = target.is_none();
                    let sources = current(&owner)
                        .and_then(|r| r["referenceOrigins"].get(id).or_else(|| r.get("sources")))
                        .cloned()
                        .unwrap_or(json!([]));
                    diagnostics.push(json!({"code":if absent{"E_UNRESOLVED_REF"}else{"E_TARGET_KIND"},"message":format!("Invalid target @{id}"),"record":owner,"sources":sources,
                        "expected":if *object_only{"An existing object ID"}else{"An existing object or group ID"},
                        "hint":if absent{"Define this ID in a project .cep file, or correct the reference spelling."}
                        else{"Relationship endpoints and group members must refer to objects, not groups."}}));
                }
            }
        }
        if !diagnostics.is_empty() {
            self.set_diagnostics(diagnostics);
            return self.status();
        }
        let mut written = 0;
        for (key, after) in updates {
            if self.record(&key).map(canonical) == after.as_ref().map(canonical) {
                continue;
            }
            if let Some(before) = self.records.remove(&key) {
                self.index(&key, &before, false);
            }
            if let Some(after) = after {
                self.index(&key, &after, true);
                self.records.insert(key, Arc::new(after));
            }
            written += 1;
        }
        self.stats["writtenRecords"] = json!(written);
        for (key, items) in candidate {
            if items.is_empty() {
                self.contributions.remove(&key);
            } else {
                self.contributions.insert(key, items);
            }
        }
        for (path, source) in std::mem::take(&mut self.pending) {
            if source.hash.is_none() {
                self.sources.remove(&path);
            } else {
                self.sources.insert(path, source);
            }
        }
        self.set_diagnostics(Vec::new());
        self.revision += 1;
        self.published_generation = self.generation;
        self.status()
    }

    fn set_diagnostics(&mut self, diagnostics: Vec<Value>) {
        self.diagnostic_count = diagnostics.len();
        self.diagnostics = diagnostics
            .into_iter()
            .take(200)
            .map(|mut d| {
                let mut truncated = Vec::new();
                for field in ["message", "expected", "actual", "hint", "record"] {
                    if let Some(string) = d[field].as_str().filter(|s| len16(s) > 1024) {
                        d[field] = json!(format!(
                            "{}…",
                            String::from_utf16_lossy(
                                &string.encode_utf16().take(1024).collect::<Vec<_>>()
                            )
                        ));
                        truncated.push(field);
                    }
                }
                if !truncated.is_empty() {
                    d["truncatedFields"] = json!(truncated);
                }
                if let Some(sources) = d["sources"]
                    .as_array_mut()
                    .filter(|sources| sources.len() > 8)
                {
                    let count = sources.len();
                    sources.truncate(8);
                    d["sourceCount"] = json!(count);
                    d["sourcesTruncated"] = json!(true);
                }
                d
            })
            .collect();
    }

    fn index(&mut self, key: &str, record: &Value, add: bool) {
        let update = |index: &mut Index, name: &str| {
            if add {
                index.entry(name.into()).or_default().insert(key.into());
            } else if let Some(keys) = index.get_mut(name) {
                keys.remove(key);
                if keys.is_empty() {
                    index.remove(name);
                }
            }
        };
        let kind = text(&record["kind"]);
        update(&mut self.by_kind, kind);
        match kind {
            "object" => update(&mut self.by_type, text(&record["type"])),
            "edge" => {
                update(&mut self.outgoing, text(&record["source"]));
                update(&mut self.incoming, text(&record["target"]));
            }
            "group" => {
                for id in record["members"].as_array().into_iter().flatten() {
                    update(&mut self.memberships, text(id));
                }
            }
            _ => {}
        }
        let refs = if add {
            references_of(record)
        } else {
            self.refs.remove(key).unwrap_or_default()
        };
        for target in refs.keys() {
            update(&mut self.dependents, target);
        }
        if add {
            self.refs.insert(key.into(), refs);
        }
    }
}

fn references_of(record: &Value) -> BTreeMap<String, bool> {
    fn visit(value: &Value, refs: &mut BTreeMap<String, bool>) {
        if let Some(id) = value["$ref"].as_str() {
            refs.entry(id.into()).or_insert(false);
        }
        if let Some(map) = value["$map"].as_object() {
            for item in map.values() {
                visit(item, refs);
            }
        }
        if let Some(list) = value.as_array() {
            for item in list {
                visit(item, refs);
            }
        }
    }
    let mut refs = BTreeMap::new();
    for value in record["props"].as_object().unwrap().values() {
        visit(value, &mut refs);
    }
    if record["kind"] == "edge" {
        refs.insert(text(&record["source"]).into(), true);
        refs.insert(text(&record["target"]).into(), true);
    }
    for id in record["members"].as_array().into_iter().flatten() {
        refs.insert(text(id).into(), true);
    }
    refs
}

fn merge(items: Vec<&Value>) -> ModelResult<Option<Value>> {
    let Some(first) = items.first() else {
        return Ok(None);
    };
    let sources = items
        .iter()
        .map(|item| item["origin"].clone())
        .collect::<Vec<_>>();
    let mut props = Map::new();
    let mut origins = Map::new();
    let mut refs = Map::new();
    for item in items.iter().copied() {
        if first["kind"] != item["kind"] || first["type"] != item["type"] {
            return Err(ModelError::with_details(
                "E_TYPE_CONFLICT",
                format!("Conflicting categories for {}.", text(&first["id"])),
                json!({
                "sources":[first["origin"],item["origin"]],"expected":first["type"],"actual":item["type"],
                "hint":"Use the same category for this ID in every file, or rename an unrelated object ID."}),
            ));
        }
        for (id, spans) in item["referenceOrigins"].as_object().unwrap() {
            refs.entry(id.clone())
                .or_insert_with(|| json!([]))
                .as_array_mut()
                .unwrap()
                .extend(spans.as_array().unwrap().clone());
        }
        for (name, value) in item["props"].as_object().unwrap() {
            let mut value = value.clone();
            let source = &item["origins"][name];
            if first["kind"] == "group" && name == "成员" {
                let mut members=value.as_array().filter(|members|members.len()>=2)
                    .and_then(|members|members.iter().map(|member|member["$ref"].as_str()).collect::<Option<Vec<_>>>())
                    .ok_or_else(||ModelError::with_details("E_INVALID_MEMBERS","A group needs at least two object references.",
                        json!({"source":source,"expected":"[@刘备, @关羽]","hint":"Provide at least two distinct object references."})))?;
                members.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
                if members.windows(2).any(|pair| pair[0] == pair[1]) {
                    return Err(ModelError::with_details(
                        "E_INVALID_MEMBERS",
                        "Duplicate group member.",
                        json!({"source":source,"hint":"List each member only once."}),
                    ));
                }
                value = json!(
                    members
                        .into_iter()
                        .map(|id| json!({"$ref":id}))
                        .collect::<Vec<_>>()
                );
            }
            let entries = origins
                .entry(name.clone())
                .or_insert_with(|| json!([]))
                .as_array_mut()
                .unwrap();
            entries.push(source.clone());
            if props
                .get(name)
                .is_some_and(|old| canonical(old) != canonical(&value))
            {
                return Err(ModelError::with_details(
                    "E_PROPERTY_CONFLICT",
                    format!("Conflicting values for {}.{name}.", text(&first["id"])),
                    json!({
                    "sources":entries,"hint":"Choose one value and make all contributions agree; maps and lists are not merged automatically."}),
                ));
            }
            props.insert(name.clone(), value);
        }
    }
    let mut result = json!({"origins":origins,"referenceOrigins":refs,"sources":sources});
    for key in ["key", "kind", "id", "type", "source", "target"] {
        if let Some(value) = first.get(key) {
            result[key] = value.clone();
        }
    }
    if first["kind"] == "group" {
        let members=props.shift_remove("成员").ok_or_else(||ModelError::with_details("E_INVALID_MEMBERS","Missing group members.",json!({
            "sources":sources,"expected":"[@刘备, @关羽]","hint":"Add an indented list of at least two distinct object references."})))?;
        result["members"] = json!(
            members
                .as_array()
                .unwrap()
                .iter()
                .map(|member| &member["$ref"])
                .collect::<Vec<_>>()
        );
    }
    result["props"] = json!(props);
    Ok(Some(result))
}
