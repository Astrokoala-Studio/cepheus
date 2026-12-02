use super::*;
use crate::codec::encode_cep_fields;
use serde_json::Map;
use std::{
    collections::{BTreeMap, BTreeSet},
    fs::{self, File, OpenOptions},
    io::{self, Read, Write},
    path::{Component, Path, PathBuf},
    sync::{Mutex, OnceLock},
};

#[derive(Clone, Copy)]
enum Action {
    Create,
    Update,
}
impl Action {
    fn cap(self) -> &'static str {
        match self {
            Self::Create => "Create",
            Self::Update => "Update",
        }
    }
    fn lower(self) -> &'static str {
        match self {
            Self::Create => "create",
            Self::Update => "update",
        }
    }
    fn error(self, suffix: &str, message: impl Into<String>) -> ModelError {
        ModelError::new(format!("{}_{suffix}", self.cap().to_uppercase()), message)
    }
    fn invalid(self, message: impl Into<String>) -> ModelError {
        ModelError::new(format!("INVALID_{}", self.cap().to_uppercase()), message)
    }
    fn io(self, error: io::Error) -> ModelError {
        ModelError::with_details(
            format!("{}_IO", self.cap().to_uppercase()),
            "Cannot write the source file.",
            json!({"message":error.to_string()}),
        )
    }
    fn is_create(self) -> bool {
        matches!(self, Self::Create)
    }
}

fn fields(value: &Value, action: Action) -> ModelResult<Map<String, Value>> {
    if value.is_null() {
        return Ok(Map::new());
    }
    let map = value
        .as_object()
        .ok_or_else(|| action.invalid("set must be a property mapping."))?;
    let map = if action.is_create() && map.len() == 1 {
        value["$map"].as_object().unwrap_or(map)
    } else {
        map
    };
    let mut fields = Map::new();
    for (key, value) in map {
        if key.is_empty() {
            return Err(action.invalid("set must be a property mapping."));
        }
        if fields.insert(nfc(key), value.clone()).is_some() {
            return Err(action.invalid("Duplicate normalized property name."));
        }
    }
    Ok(fields)
}
fn target_key(value: &Value) -> Option<String> {
    let identity = |value: &Value| value.as_str().map(nfc).filter(|id| valid_identifier(id));
    if let Some(id) = identity(value) {
        return Some(entity_key(&id));
    }
    match value.as_object()?.len() {
        1 => Some(entity_key(&identity(&value["id"])?)),
        2 => Some(edge_key(
            &identity(&value["source"])?,
            &identity(&value["target"])?,
        )),
        _ => None,
    }
}
fn selected_file(
    runtime: &ModelRuntime,
    physical: &Path,
    source: &str,
    action: Action,
) -> ModelResult<PathBuf> {
    let relative = if runtime.source_prefix.is_empty() {
        Some(source)
    } else {
        source
            .strip_prefix(&runtime.source_prefix)
            .and_then(|tail| tail.strip_prefix('/'))
    };
    let relative =
        relative.ok_or_else(|| action.error("SCOPE", "Source is outside the selected project."))?;
    let path = Path::new(relative);
    if path.is_absolute() || !relative.ends_with(".cep") {
        return Err(action.error("SCOPE", "Expected a project .cep source."));
    }
    let mut current = physical.to_owned();
    let mut components = path.components().peekable();
    while let Some(component) = components.next() {
        let Component::Normal(segment) = component else {
            return Err(action.error("SCOPE", "Source escaped the selected project."));
        };
        current.push(segment);
        if !fs::symlink_metadata(&current).is_ok_and(|info| {
            if components.peek().is_some() {
                info.is_dir()
            } else {
                info.is_file()
            }
        }) {
            return Err(action.error(
                "SCOPE",
                format!(
                    "Source links and non-regular files cannot be {}.",
                    if action.is_create() {
                        "created in"
                    } else {
                        "updated"
                    }
                ),
            ));
        }
    }
    Ok(current)
}
fn read(path: &Path, action: Action) -> ModelResult<String> {
    let mut bytes = Vec::new();
    File::open(path)
        .map_err(|e| action.io(e))?
        .take(1024 * 1024 + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| action.io(e))?;
    if bytes.len() > 1024 * 1024 {
        return Err(ModelError::new("SOURCE_TOO_LARGE", "Source exceeds 1 MiB."));
    }
    String::from_utf8(bytes)
        .map_err(|_| ModelError::new("SOURCE_ENCODING", "Source must be UTF-8."))
}

fn project_locks() -> &'static Mutex<BTreeSet<PathBuf>> {
    static LOCKS: OnceLock<Mutex<BTreeSet<PathBuf>>> = OnceLock::new();
    LOCKS.get_or_init(|| Mutex::new(BTreeSet::new()))
}

struct LocalLock(PathBuf);
impl Drop for LocalLock {
    fn drop(&mut self) {
        if let Ok(mut paths) = project_locks().lock() {
            paths.remove(&self.0);
        }
    }
}

pub struct ProjectWriteLock {
    _file: File,
    _local: LocalLock,
}

pub fn write_lock(physical: &Path) -> ModelResult<ProjectWriteLock> {
    let physical = physical.canonicalize().map_err(|e| Action::Update.io(e))?;
    lock(&physical, Action::Update)
}

fn lock(physical: &Path, action: Action) -> ModelResult<ProjectWriteLock> {
    let busy = || {
        ModelError::new(
            "UPDATE_BUSY",
            if action.is_create() {
                "Another write is in progress."
            } else {
                "Another update is in progress."
            },
        )
    };
    let path = physical.join(".cepheus-update.lock");
    if !project_locks()
        .lock()
        .map_err(|_| busy())?
        .insert(path.clone())
    {
        return Err(busy());
    }
    let local = LocalLock(path.clone());
    if fs::symlink_metadata(&path).is_ok_and(|info| !info.is_file()) {
        return Err(action.error(
            "SCOPE",
            format!("{} lock must be a regular project file.", action.cap()),
        ));
    }
    let mut options = OpenOptions::new();
    options.read(true).write(true).create(true).truncate(false);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW);
    }
    let file = options.open(&path).map_err(|e| action.io(e))?;
    if !fs::symlink_metadata(&path).is_ok_and(|info| info.is_file()) {
        return Err(action.error(
            "SCOPE",
            format!("{} lock changed while opening.", action.cap()),
        ));
    }
    #[cfg(unix)]
    {
        use std::os::fd::AsRawFd;
        // POSIX record locks coordinate with existing Dart clients.
        let mut lock: libc::flock = unsafe { std::mem::zeroed() };
        lock.l_type = libc::F_WRLCK as _;
        lock.l_whence = libc::SEEK_SET as _;
        if unsafe { libc::fcntl(file.as_raw_fd(), libc::F_SETLK, &lock) } == -1 {
            return Err(busy());
        }
    }
    #[cfg(not(unix))]
    file.try_lock().map_err(|_| busy())?;
    Ok(ProjectWriteLock {
        _file: file,
        _local: local,
    })
}

fn ready(runtime: &mut ModelRuntime, input: &Value, action: Action) -> ModelResult<Value> {
    let state = runtime.refresh_for_write();
    if state["stale"] == true || state["indexState"] != "ready" {
        return Err(ModelError::with_details(
            "MODEL_NOT_CURRENT",
            format!(
                "Repair source errors before {}.",
                if action.is_create() {
                    "creating"
                } else {
                    "updating"
                }
            ),
            json!({"diagnostics":state["diagnostics"]}),
        ));
    }
    if !input["atRevision"].is_null() && input["atRevision"] != runtime.store.revision {
        return Err(ModelError::new(
            "REVISION_CHANGED",
            "Model revision changed.",
        ));
    }
    Ok(state)
}
fn newline(original: &str, action: Action) -> ModelResult<&'static str> {
    let newline = if original.contains("\r\n") {
        "\r\n"
    } else {
        "\n"
    };
    if original.replace(newline, "").contains(['\r', '\n']) {
        return Err(action.error("NEWLINES", "Source needs uniform LF or CRLF line endings."));
    }
    Ok(newline)
}
fn candidate(runtime: &ModelRuntime, source: &str, next: &str, action: Action) -> ModelResult<()> {
    let result = runtime.store.fork()?.apply(
        BTreeMap::from([(source.to_owned(), Some(next.to_owned()))]),
        Vec::new(),
    );
    if result["stale"] == true || result["indexState"] != "ready" {
        return Err(ModelError::with_details(
            format!("{}_INVALID", action.cap().to_uppercase()),
            format!("{} would make the model invalid.", action.cap()),
            json!({"diagnostics":result["diagnostics"]}),
        ));
    }
    Ok(())
}
fn finish(
    runtime: &mut ModelRuntime,
    physical: &Path,
    mut result: Value,
    next: String,
    action: Action,
) -> ModelResult<Value> {
    let source = text(&result["source"]);
    let original_hash = text(&result["sourceHash"]);
    let snapshot = runtime.store.known_sources();
    let state = runtime.refresh_for_write();
    let path = selected_file(runtime, physical, source, action)?;
    if state["stale"] == true
        || snapshot != runtime.store.known_sources()
        || hash(read(&path, action)?) != original_hash
    {
        return Err(ModelError::new(
            "SOURCE_CHANGED",
            format!("Project changed while preparing the {}.", action.lower()),
        ));
    }
    let mut staged = tempfile::Builder::new()
        .prefix(".cepheus-write-")
        .tempfile_in(path.parent().unwrap())
        .map_err(|e| action.io(e))?;
    staged
        .write_all(next.as_bytes())
        .and_then(|_| staged.as_file().sync_all())
        .map_err(|e| action.io(e))?;
    let metadata = fs::metadata(&path).map_err(|e| action.io(e))?;
    staged
        .as_file()
        .set_permissions(metadata.permissions())
        .map_err(|e| action.io(e))?;
    selected_file(runtime, physical, source, action)?;
    if hash(read(&path, action)?) != original_hash {
        return Err(ModelError::new(
            "SOURCE_CHANGED",
            "Source changed before replacement.",
        ));
    }
    staged.persist(&path).map_err(|e| action.io(e.error))?;
    let published = runtime.refresh_for_write();
    result["previousSourceHash"] = result["sourceHash"].clone();
    result["sourceHash"] = result["nextSourceHash"].clone();
    result["revision"] = published["revision"].clone();
    result["stale"] = published["stale"].clone();
    if published["stale"] == true {
        result["diagnostics"] = published["diagnostics"].clone();
    }
    Ok(result)
}

pub(super) fn edit(runtime: &mut ModelRuntime, method: &str, input: Value) -> ModelResult<Value> {
    let action = if method == "model_create" {
        Action::Create
    } else {
        Action::Update
    };
    let allowed: &[&str] = if action.is_create() {
        &[
            "project",
            "type",
            "id",
            "set",
            "source",
            "expectedSourceHash",
            "atRevision",
            "preview",
        ]
    } else {
        &[
            "project",
            "target",
            "set",
            "unset",
            "source",
            "declarationLine",
            "expectedSourceHash",
            "atRevision",
            "preview",
        ]
    };
    if !input
        .as_object()
        .is_some_and(|map| map.keys().all(|key| allowed.contains(&key.as_str())))
    {
        return Err(action.invalid(format!("Unknown {} parameter.", action.lower())));
    }
    if !input["preview"].is_null() && !input["preview"].is_boolean() {
        return Err(action.invalid("preview must be boolean."));
    }
    if !input["atRevision"].is_null()
        && !input["atRevision"].is_i64()
        && !input["atRevision"].is_u64()
    {
        return Err(action.invalid("atRevision must be an integer."));
    }
    let preview = input["preview"] == true;
    if (!input["expectedSourceHash"].is_null() || (!preview && !action.is_create()))
        && !input["expectedSourceHash"].as_str().is_some_and(|s| {
            s.len() == 64
                && s.bytes()
                    .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        })
    {
        return Err(action.invalid(if action.is_create() {
            "expectedSourceHash must be a SHA-256 hex digest."
        } else {
            "Writing requires expectedSourceHash from a sourced read or preview."
        }));
    }
    if action.is_create() {
        create(runtime, &input, action, preview)
    } else {
        update(runtime, &input, action, preview)
    }
}

fn create(
    runtime: &mut ModelRuntime,
    input: &Value,
    action: Action,
    preview: bool,
) -> ModelResult<Value> {
    let identifier = |name: &str| {
        let raw = input[name]
            .as_str()
            .ok_or_else(|| action.invalid(format!("{name} must be text.")))?;
        let id = nfc(raw.trim());
        if !valid_identifier(&id) {
            return Err(action.invalid(format!("{name} must be a valid identifier.")));
        }
        Ok(id)
    };
    let ty = identifier("type")?;
    let id = identifier("id")?;
    let props = fields(&input["set"], action)?;
    if props.len() > 100 {
        return Err(action.invalid("Create supports at most 100 fields."));
    }
    let requested = if input["source"].is_null() {
        None
    } else {
        Some(
            input["source"]
                .as_str()
                .filter(|path| {
                    !Path::new(path).is_absolute()
                        && !path.starts_with('\\')
                        && path.ends_with(".cep")
                })
                .ok_or_else(|| action.invalid("source must be a relative .cep path."))?
                .replace('\\', "/"),
        )
    };
    let physical = runtime.root.canonicalize().map_err(|e| action.io(e))?;
    let _lock = lock(&physical, action)?;
    ready(runtime, input, action)?;
    let type_keys = runtime.store.by_type.get(&ty).ok_or_else(|| {
        ModelError::with_details(
            "TYPE_NOT_FOUND",
            format!("Category {ty} does not exist."),
            json!({"type":ty,"types":runtime.store.by_type.keys().take(50).collect::<Vec<_>>()}),
        )
    })?;
    if let Some(existing) = runtime.store.record(&entity_key(&id)) {
        return Err(ModelError::with_details(
            "RECORD_EXISTS",
            "A definition with this identity already exists.",
            json!({"id":id,"kind":existing["kind"],"type":existing["type"]}),
        ));
    }
    super::schema::check_contract(&runtime.store, &ty, &props)?;
    let source = if let Some(requested) = requested {
        requested
    } else {
        let mut coverage = BTreeMap::<String, BTreeSet<&str>>::new();
        for key in type_keys {
            if let Some(record) = runtime.store.record(key) {
                for origin in record["sources"].as_array().into_iter().flatten() {
                    coverage
                        .entry(text(&origin["path"]).to_owned())
                        .or_default()
                        .insert(key);
                }
            }
        }
        coverage
            .into_iter()
            .max_by(|(a, ak), (b, bk)| {
                ak.len()
                    .cmp(&bk.len())
                    .then_with(|| b.encode_utf16().cmp(a.encode_utf16()))
            })
            .map(|(path, _)| path)
            .ok_or_else(|| {
                ModelError::with_details(
                    "CREATE_SOURCE",
                    format!("Category {ty} has no writable source."),
                    json!({"type":ty}),
                )
            })?
    };
    if runtime.store.known_hash(&source).is_none() {
        return Err(ModelError::with_details(
            "CREATE_SOURCE",
            "Source is not a discovered project file.",
            json!({"source":source}),
        ));
    }
    let path = selected_file(runtime, &physical, &source, action)?;
    let original = read(&path, action)?;
    let source_hash = hash(&original);
    if input["expectedSourceHash"]
        .as_str()
        .is_some_and(|hash| hash != source_hash)
    {
        return Err(ModelError::with_details(
            "SOURCE_CHANGED",
            "Source changed; read or preview it again.",
            json!({"source":source,"sourceHash":source_hash}),
        ));
    }
    let newline = newline(&original, action)?;
    let parsed = parse_source(&source, &original, &source_hash, 32, false)?;
    let unit = parsed.unit.as_deref().unwrap_or("  ");
    let declaration = format!(
        "{ty} {id}\n{}",
        encode_cep_fields(&props, unit, 1, 32, true)?
    );
    let mut next = original;
    if !next.is_empty() {
        if !next.ends_with(newline) {
            next.push_str(newline);
        }
        if !next.ends_with(&newline.repeat(2)) {
            next.push_str(newline);
        }
    }
    let line = next.bytes().filter(|&b| b == b'\n').count() + 1;
    next.push_str(&declaration.replace('\n', newline));
    candidate(runtime, &source, &next, action)?;
    let result = json!({"ok":true,"preview":preview,"changed":true,"type":ty,"id":id,"source":source,"declarationLine":line,
        "declaration":declaration,"sourceHash":source_hash,"nextSourceHash":hash(&next),"session":runtime.store.session,"revision":runtime.store.revision});
    if preview {
        Ok(result)
    } else {
        finish(runtime, &physical, result, next, action)
    }
}

fn update(
    runtime: &mut ModelRuntime,
    input: &Value,
    action: Action,
    preview: bool,
) -> ModelResult<Value> {
    let set = fields(&input["set"], action)?;
    let empty = Vec::new();
    let unset_raw = if input["unset"].is_null() {
        &empty
    } else {
        input["unset"]
            .as_array()
            .ok_or_else(|| action.invalid("unset must contain property names."))?
    };
    let unset = unset_raw
        .iter()
        .map(|raw| raw.as_str().filter(|name| !name.is_empty()).map(nfc))
        .collect::<Option<Vec<_>>>()
        .ok_or_else(|| action.invalid("unset must contain property names."))?;
    if set.len() + unset_raw.len() > 100 || (set.is_empty() && unset.is_empty()) {
        return Err(action.invalid("Update needs 1..100 field operations."));
    }
    if unset.iter().any(|name| set.contains_key(name)) {
        return Err(action.invalid("A property cannot be both set and unset."));
    }
    let key = target_key(&input["target"]).ok_or_else(|| {
        action.invalid("target must be an object/group ID or a source/target pair.")
    })?;
    if !input["source"].is_null() && !input["source"].is_string() {
        return Err(action.invalid("source must be a relative source path."));
    }
    if !input["declarationLine"].is_null()
        && input["declarationLine"]
            .as_u64()
            .is_none_or(|line| line == 0)
    {
        return Err(action.invalid("declarationLine must be positive."));
    }
    let physical = runtime.root.canonicalize().map_err(|e| action.io(e))?;
    let _lock = lock(&physical, action)?;
    ready(runtime, input, action)?;
    let record = runtime
        .store
        .record(&key)
        .ok_or_else(|| ModelError::new("RECORD_NOT_FOUND", "Update target does not exist."))?;
    let candidates: BTreeSet<_> = record["sources"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|origin| text(&origin["path"]))
        .collect();
    let source = if let Some(requested) = input["source"].as_str() {
        if !candidates.contains(requested) {
            return Err(action.error("SOURCE", "Source does not contribute this definition."));
        }
        requested
    } else if candidates.len() == 1 {
        *candidates.first().unwrap()
    } else {
        return Err(ModelError::with_details(
            "UPDATE_AMBIGUOUS_SOURCE",
            "Specify source for a definition with multiple sources.",
            json!({"sources":candidates}),
        ));
    };
    let path = selected_file(runtime, &physical, source, action)?;
    let original = read(&path, action)?;
    let source_hash = hash(&original);
    if input["expectedSourceHash"]
        .as_str()
        .is_some_and(|expected| expected != source_hash)
        || runtime.store.known_hash(source) != Some(&source_hash)
    {
        return Err(ModelError::with_details(
            "SOURCE_CHANGED",
            "Source changed; read or preview it again.",
            json!({"source":source,"sourceHash":source_hash}),
        ));
    }
    let newline = newline(&original, action)?;
    let parsed = parse_source(source, &original, &source_hash, 32, true)?;
    let declarations: Vec<_> = parsed
        .declarations
        .iter()
        .enumerate()
        .filter(|(_, item)| {
            item["key"] == key
                && (input["declarationLine"].is_null()
                    || item["origin"]["line"] == input["declarationLine"])
        })
        .collect();
    if declarations.len() != 1 {
        return Err(ModelError::with_details(
            "UPDATE_AMBIGUOUS_DECLARATION",
            "Specify declarationLine to select one source definition.",
            json!({"lines":declarations.iter().map(|(_,item)|&item["origin"]["line"]).collect::<Vec<_>>()}),
        ));
    }
    let (selected, declaration) = declarations[0];
    let unit = parsed.unit.as_deref().unwrap_or("  ");
    let level = if declaration["kind"] == "edge" { 3 } else { 1 };
    let props = declaration["props"].as_object().unwrap();
    let ranges = &declaration["editRanges"];
    // Translate the protocol's UTF-16 offsets to byte ranges for string edits.
    let mut offsets = Vec::new();
    for (byte, c) in original.char_indices() {
        offsets.push(byte);
        if c.len_utf16() == 2 {
            offsets.push(byte);
        }
    }
    offsets.push(original.len());
    let byte_offset = |value: &Value| offsets[value.as_u64().unwrap() as usize];
    let after_line = |end: usize| {
        if original[end..].starts_with("\r\n") {
            end + 2
        } else if original[end..].starts_with('\n') {
            end + 1
        } else {
            end
        }
    };
    let comment_positions: BTreeSet<_> = parsed
        .comment_offsets
        .iter()
        .map(|at| offsets[*at])
        .collect();
    let comments = |start, end| {
        let mut result = String::new();
        for &at in comment_positions.range(start..end) {
            let tail = &original[at..];
            let comment = tail.find('\n').map_or(tail, |next| &tail[..next + 1]);
            result.push_str(&unit.repeat(level));
            result.push_str(comment.trim_start());
            if !comment.ends_with('\n') {
                result.push_str(newline);
            }
        }
        result
    };
    let mut edits = Vec::new();
    let mut added = Map::new();
    let mut typed_set = Map::new();
    let mut changed_set = Vec::new();
    let mut changed_unset = Vec::new();
    for (key, value) in set {
        let field = Map::from_iter([(key.clone(), value.clone())]);
        let serialized = encode_cep_fields(&field, "  ", 1, 32, true)?;
        let typed = parse_source(
            "<update>",
            &format!("Value Payload\n{serialized}"),
            "",
            32,
            false,
        )?
        .declarations[0]["props"][&key]
            .clone();
        let changes = props
            .get(&key)
            .is_none_or(|old| canonical(old) != canonical(&typed));
        typed_set.insert(key.clone(), typed);
        if !changes {
            continue;
        }
        changed_set.push(key.clone());
        if !props.contains_key(&key) {
            added.insert(key, value);
            continue;
        }
        let start = byte_offset(&ranges[&key]["start"]);
        let end = byte_offset(&ranges[&key]["end"]);
        let end_with_newline = after_line(end);
        let mut replacement =
            encode_cep_fields(&field, unit, level, 32, true)?.replace('\n', newline);
        if end == end_with_newline {
            replacement.truncate(replacement.len() - newline.len());
        }
        edits.push((
            start,
            end_with_newline,
            format!("{}{replacement}", comments(start, end)),
        ));
    }
    if record["kind"] == "object" && !typed_set.is_empty() {
        super::schema::check_contract(&runtime.store, text(&record["type"]), &typed_set)?;
    }
    for field in unset {
        if changed_unset.contains(&field) {
            continue;
        }
        if record["origins"][&field]
            .as_array()
            .into_iter()
            .flatten()
            .any(|origin| origin["path"] != source)
        {
            return Err(action.error(
                "MULTIPLE_SOURCES",
                format!("Property {field} also exists in another source."),
            ));
        }
        if !props.contains_key(&field) {
            continue;
        }
        let start = byte_offset(&ranges[&field]["start"]);
        let end = byte_offset(&ranges[&field]["end"]);
        edits.push((start, after_line(end), comments(start, end)));
        changed_unset.push(field);
    }
    if !added.is_empty() {
        let header_end = byte_offset(&declaration["origin"]["endUtf16Offset"]);
        let insertion = after_line(header_end);
        let prefix = if insertion == header_end { newline } else { "" };
        edits.push((
            insertion,
            insertion,
            format!(
                "{prefix}{}",
                encode_cep_fields(&added, unit, level, 32, true)?.replace('\n', newline)
            ),
        ));
    }
    edits.sort_by_key(|edit| std::cmp::Reverse((edit.0, edit.1)));
    let mut next = original.clone();
    for (start, end, value) in edits {
        next.replace_range(start..end, &value);
    }
    let changed = next != original;
    let next_hash = hash(&next);
    let reparsed = parse_source(source, &next, &next_hash, 32, false)?;
    if reparsed.declarations.len() != parsed.declarations.len() {
        return Err(action.error("PATCH_FAILED", "Update changed the declaration structure."));
    }
    let mut wanted = props.clone();
    wanted.extend(typed_set);
    for field in &changed_unset {
        wanted.shift_remove(field);
    }
    let wanted = json!(wanted);
    for (index, (before, after)) in parsed
        .declarations
        .iter()
        .zip(&reparsed.declarations)
        .enumerate()
    {
        let wanted = if index == selected {
            &wanted
        } else {
            &before["props"]
        };
        if before["key"] != after["key"] || canonical(wanted) != canonical(&after["props"]) {
            return Err(action.error("PATCH_FAILED", "Update changed an unrelated value."));
        }
    }
    if changed {
        candidate(runtime, source, &next, action)?;
    }
    let result = json!({"ok":true,"preview":preview,"changed":changed,"target":input["target"],"source":source,
        "declarationLine":declaration["origin"]["line"],"sourceHash":source_hash,"nextSourceHash":next_hash,"set":changed_set,"unset":changed_unset,
        "session":runtime.store.session,"revision":runtime.store.revision});
    if preview || !changed {
        Ok(result)
    } else {
        finish(runtime, &physical, result, next, action)
    }
}
