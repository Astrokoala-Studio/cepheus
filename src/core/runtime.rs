use super::ignore::{Ignore, Rules, relative};
use super::*;
use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs::{self, File},
    io::{self, Read},
    path::{Path, PathBuf},
    sync::mpsc,
    time::{Duration, Instant, SystemTime},
};

pub fn knowledge_directory(project: &Path) -> ModelResult<PathBuf> {
    let directory = project.join("cepheus");
    match fs::symlink_metadata(&directory) {
        Ok(metadata) if metadata.file_type().is_symlink() => Err(ModelError::new(
            "SOURCE_SCOPE",
            "Knowledge directory must not be a link.",
        )),
        Ok(metadata) if metadata.is_dir() => Ok(directory),
        Ok(_) => Ok(project.to_owned()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(project.to_owned()),
        Err(_) => Err(ModelError::new(
            "SOURCE_READ_FAILED",
            "Cannot discover project sources.",
        )),
    }
}

struct Discovery {
    files: Vec<PathBuf>,
    directories: BTreeMap<PathBuf, Rules>,
    error: Option<ModelError>,
}
#[derive(Clone, Copy)]
struct DiscoveryLimits {
    case_insensitive: bool,
    max_files: usize,
    timeout: Duration,
}

impl Default for DiscoveryLimits {
    fn default() -> Self {
        Self {
            case_insensitive: false,
            max_files: 4096,
            timeout: Duration::from_secs(10),
        }
    }
}

fn discover(root: &Path, extension: &str, limits: DiscoveryLimits) -> Discovery {
    let mut output = Discovery {
        files: Vec::new(),
        directories: BTreeMap::new(),
        error: None,
    };
    let started = Instant::now();
    let mut entries = 0;
    let read_error =
        |_: io::Error| ModelError::new("SOURCE_READ_FAILED", "Cannot discover project sources.");
    let result = (|| {
        let physical = root.canonicalize().map_err(read_error)?;
        let knowledge = knowledge_directory(root)?;
        let mut ignore = Ignore::new(root);
        let mut queue = Vec::new();
        if knowledge == root {
            queue.push((knowledge, Vec::new()));
        } else {
            let rules = ignore.load(root, Vec::new())?;
            output.directories.insert(root.to_owned(), rules.clone());
            if !ignore.excludes(&knowledge, &rules, true) {
                queue.push((knowledge, rules));
            }
        }
        while let Some((directory, inherited)) = queue.pop() {
            if directory != root
                && fs::symlink_metadata(&directory)
                    .map_err(read_error)?
                    .file_type()
                    .is_symlink()
            {
                return Err(ModelError::new(
                    "SOURCE_CHANGED",
                    "A directory changed during discovery.",
                ));
            }
            if !directory
                .canonicalize()
                .map_err(read_error)?
                .starts_with(&physical)
            {
                return Err(ModelError::new(
                    "SOURCE_SCOPE",
                    "Directory escaped project root.",
                ));
            }
            let rules = ignore.load(&directory, inherited)?;
            output.directories.insert(directory.clone(), rules.clone());
            for entry in fs::read_dir(&directory).map_err(read_error)? {
                entries += 1;
                if entries > 100000 || started.elapsed() > limits.timeout {
                    return Err(ModelError::new(
                        "MODEL_BUDGET_EXCEEDED",
                        "Project discovery budget exceeded.",
                    ));
                }
                let entry = entry.map_err(read_error)?;
                let kind = entry.file_type().map_err(read_error)?;
                let path = entry.path();
                if kind.is_dir() && !ignore.excludes(&path, &rules, true) {
                    queue.push((path, rules.clone()));
                } else if kind.is_file()
                    && path.file_name().is_some_and(|name| {
                        let name = name.to_string_lossy();
                        if limits.case_insensitive {
                            name.as_bytes()
                                .get(name.len().saturating_sub(extension.len())..)
                                .is_some_and(|tail| tail.eq_ignore_ascii_case(extension.as_bytes()))
                        } else {
                            name.ends_with(extension)
                        }
                    })
                    && !ignore.excludes(&path, &rules, false)
                {
                    if output.files.len() >= limits.max_files {
                        return Err(ModelError::new(
                            "MODEL_BUDGET_EXCEEDED",
                            format!("Project exceeds {} model files.", limits.max_files),
                        ));
                    }
                    output.files.push(path);
                }
            }
        }
        Ok(())
    })();
    output.error = result.err();
    output.files.sort();
    output
}
fn extension_with_dot(extension: &str) -> std::borrow::Cow<'_, str> {
    if extension.starts_with('.') {
        extension.into()
    } else {
        format!(".{extension}").into()
    }
}

pub fn discover_files(root: &Path, extension: &str) -> ModelResult<Vec<PathBuf>> {
    let discovery = discover(
        root,
        &extension_with_dot(extension),
        DiscoveryLimits::default(),
    );
    if let Some(error) = discovery.error {
        return Err(error);
    }
    Ok(discovery.files)
}

/// Lists project files within a caller-selected discovery budget. The boolean
/// reports whether discovery stopped at its file, entry, or time limit.
pub fn discover_bounded(
    root: &Path,
    extension: &str,
    case_insensitive: bool,
    max_files: usize,
    timeout: Duration,
) -> ModelResult<(Vec<PathBuf>, bool)> {
    let limits = DiscoveryLimits {
        case_insensitive,
        max_files,
        timeout,
    };
    let discovery = discover(root, &extension_with_dot(extension), limits);
    match discovery.error {
        Some(error) if error.code == "MODEL_BUDGET_EXCEEDED" => Ok((discovery.files, true)),
        Some(error) => Err(error),
        None => Ok((discovery.files, false)),
    }
}

pub fn read_source(root: &Path, path: &Path) -> ModelResult<String> {
    let name = relative(root, path);
    let physical = root
        .canonicalize()
        .map_err(|_| ModelError::new("SOURCE_READ_FAILED", "Cannot discover project sources."))?;
    let path = if path.starts_with(root) {
        path.to_owned()
    } else {
        root.join(path)
    };
    let (source, _) = read_file(&physical, &path, &name)?;
    Ok(source)
}
fn read_file(physical: &Path, path: &Path, name: &str) -> ModelResult<(String, Stamp)> {
    let error = |code, message| ModelError::with_details(code, message, json!({"path":name}));
    let read_error = |_: io::Error| error("SOURCE_READ_FAILED", "Cannot read source.");
    let resolved = path.canonicalize().map_err(read_error)?;
    if resolved == physical || !resolved.starts_with(physical) {
        return Err(error("SOURCE_SCOPE", "File escaped project root."));
    }
    let before = fs::symlink_metadata(path).map_err(read_error)?;
    if !before.is_file() {
        return Err(error("SOURCE_CHANGED", "Source changed while reading."));
    }
    if before.len() > 1024 * 1024 {
        return Err(error(
            "MODEL_BUDGET_EXCEEDED",
            "Source size budget exceeded.",
        ));
    }
    let mut bytes = Vec::with_capacity(before.len() as usize + 1);
    File::open(path)
        .map_err(read_error)?
        .take(before.len() + 1)
        .read_to_end(&mut bytes)
        .map_err(read_error)?;
    let after = fs::symlink_metadata(path).map_err(read_error)?;
    if !after.is_file()
        || bytes.len() as u64 != before.len()
        || before.len() != after.len()
        || before.modified().ok() != after.modified().ok()
        || path.canonicalize().map_err(read_error)? != resolved
    {
        return Err(error("SOURCE_CHANGED", "Source changed while reading."));
    }
    let hash = hash(&bytes);
    let source =
        String::from_utf8(bytes).map_err(|_| error("SOURCE_ENCODING", "Source must be UTF-8."))?;
    Ok((
        source,
        Stamp {
            size: before.len(),
            modified: before.modified().ok(),
            hash,
        },
    ))
}
fn modified(path: &Path) -> Option<SystemTime> {
    fs::symlink_metadata(path).ok()?.modified().ok()
}
struct Stamp {
    size: u64,
    modified: Option<SystemTime>,
    hash: String,
}
struct Watch {
    watcher: Option<RecommendedWatcher>,
    receiver: mpsc::Receiver<notify::Result<notify::Event>>,
    directories: BTreeSet<PathBuf>,
    events: u64,
    background: u64,
    last_revision: Option<u64>,
    last_trigger: Option<&'static str>,
    last_scan: Instant,
    error: Option<String>,
    dirty: bool,
    rules: BTreeMap<PathBuf, Rules>,
    directory_stamps: BTreeMap<PathBuf, Option<SystemTime>>,
    physical_root: Option<PathBuf>,
    pending: Option<Instant>,
}

pub struct ModelRuntime {
    pub root: PathBuf,
    pub source_prefix: String,
    pub store: ModelStore,
    verified: BTreeMap<String, Stamp>,
    watch: Option<Watch>,
    refreshed: bool,
}
impl ModelRuntime {
    pub fn new(root: impl Into<PathBuf>) -> Self {
        Self::with_prefix(root, "")
    }
    pub fn with_prefix(root: impl Into<PathBuf>, prefix: impl Into<String>) -> Self {
        let root = root.into();
        let root = if root.is_absolute() {
            root
        } else {
            std::env::current_dir().map_or(root.clone(), |cwd| cwd.join(&root))
        };
        Self {
            root,
            source_prefix: prefix.into(),
            store: ModelStore::default(),
            verified: BTreeMap::new(),
            watch: None,
            refreshed: false,
        }
    }
    pub fn start_watching(&mut self) -> ModelResult<()> {
        if self.watch.is_some() {
            return Ok(());
        }
        let (sender, receiver) = mpsc::channel();
        let watcher = notify::recommended_watcher(move |event| {
            let _ = sender.send(event);
        });
        let error = watcher
            .as_ref()
            .err()
            .map(|_| "Native watch unavailable; using reconciliation.".to_owned());
        self.watch = Some(Watch {
            watcher: watcher.ok(),
            receiver,
            directories: BTreeSet::new(),
            events: 0,
            background: 0,
            last_revision: None,
            last_trigger: None,
            last_scan: Instant::now(),
            error,
            dirty: true,
            rules: BTreeMap::new(),
            directory_stamps: BTreeMap::new(),
            physical_root: None,
            pending: None,
        });
        self.background_refresh("startup");
        Ok(())
    }
    pub fn stop_watching(&mut self) {
        self.watch = None;
    }
    pub fn watch_status(&self) -> Value {
        let Some(watch) = &self.watch else {
            return json!({"enabled":false,"directories":0,"events":0,"backgroundRefreshes":0,"pending":false,"dirty":!self.refreshed});
        };
        let mut status = json!({"enabled":true,"directories":watch.directories.len(),"events":watch.events,"backgroundRefreshes":watch.background,
            "pending":watch.pending.is_some(),"dirty":watch.dirty});
        if let Some(last) = watch.last_revision {
            status["lastRevision"] = json!(last);
        }
        if let Some(trigger) = watch.last_trigger {
            status["lastTrigger"] = json!(trigger);
        }
        if let Some(error) = &watch.error {
            status["error"] = json!(error);
        }
        status
    }
    fn background_refresh(&mut self, trigger: &'static str) {
        if let Some(watch) = &mut self.watch {
            watch.background += 1;
            watch.last_trigger = Some(trigger);
        }
        self.refresh();
        if let Some(watch) = &mut self.watch {
            watch.last_revision = (self.store.revision > 0).then_some(self.store.revision);
        }
    }
    pub fn poll_watcher(&mut self) {
        let Some(watch) = &mut self.watch else {
            return;
        };
        let knowledge = self.root.join("cepheus");
        let has_knowledge = knowledge.is_dir();
        let ignore = Ignore::new(&self.root);
        let mut changed = Vec::new();
        for event in watch.receiver.try_iter() {
            let Ok(event) = event else {
                watch.error = Some("Native watch interrupted; retrying on reconciliation.".into());
                watch.dirty = true;
                continue;
            };
            if event.kind.is_access() {
                continue;
            }
            for path in event.paths {
                // FSEvents reports canonical paths, even when the caller
                // registered a root through an alias such as macOS /var.
                let path = if path.starts_with(&self.root) {
                    path
                } else if let Some(relative) = watch
                    .physical_root
                    .as_ref()
                    .and_then(|root| path.strip_prefix(root).ok())
                {
                    if relative.as_os_str().is_empty() {
                        self.root.clone()
                    } else {
                        self.root.join(relative)
                    }
                } else {
                    continue;
                };
                if path == self.root || path == knowledge || path == self.root.join(".cepignore") {
                    changed.push(path);
                    continue;
                }
                if !path.starts_with(&self.root) || (has_knowledge && !path.starts_with(&knowledge))
                {
                    continue;
                }
                let Some(rules) = path.parent().and_then(|parent| watch.rules.get(parent)) else {
                    continue;
                };
                let directory = path.is_dir()
                    || watch.directories.contains(&path)
                    || matches!(
                        &event.kind,
                        notify::EventKind::Remove(notify::event::RemoveKind::Folder)
                    );
                if path.file_name().is_some_and(|name| name == ".cepignore")
                    || (directory || path.extension().is_some_and(|ext| ext == "cep"))
                        && !ignore.excludes(&path, rules, directory)
                {
                    changed.push(path);
                }
            }
        }
        if !changed.is_empty() {
            watch.events += changed.len() as u64;
            watch.dirty = true;
            watch.pending = Some(Instant::now() + Duration::from_millis(150));
        }
        for path in changed {
            if path == self.root {
                self.verified.clear();
                continue;
            }
            let name = relative(&self.root, &path);
            let name = if self.source_prefix.is_empty() {
                name
            } else {
                format!("{}/{name}", self.source_prefix)
            };
            self.verified.retain(|key, _| {
                key != &name
                    && !key
                        .strip_prefix(&name)
                        .is_some_and(|tail| tail.starts_with('/'))
            });
        }
        if watch
            .pending
            .is_some_and(|deadline| Instant::now() >= deadline)
        {
            watch.pending = None;
            self.background_refresh("fileEvent");
        } else if watch.pending.is_none() && watch.last_scan.elapsed() >= Duration::from_secs(5) {
            watch.last_scan = Instant::now();
            let changed = watch.error.is_some()
                || watch.dirty
                || watch
                    .directory_stamps
                    .iter()
                    .any(|(path, stamp)| modified(path) != *stamp)
                || self.verified.iter().any(|(name, stamp)| {
                    let path = name
                        .strip_prefix(&self.source_prefix)
                        .unwrap_or(name)
                        .trim_start_matches('/');
                    fs::symlink_metadata(self.root.join(path)).map_or(true, |metadata| {
                        !metadata.is_file()
                            || metadata.len() != stamp.size
                            || metadata.modified().ok() != stamp.modified
                    })
                });
            if changed {
                self.background_refresh("reconcile");
            }
        }
    }

    pub(super) fn refresh_for_write(&mut self) -> Value {
        self.verified.clear();
        self.refresh()
    }

    fn source_name(&self, path: &Path) -> String {
        let name = relative(&self.root, path);
        if self.source_prefix.is_empty() {
            name
        } else {
            format!("{}/{name}", self.source_prefix)
        }
    }

    pub fn refresh(&mut self) -> Value {
        let discovery = discover(&self.root, ".cep", DiscoveryLimits::default());
        let mut seen = BTreeSet::new();
        let mut changes = BTreeMap::new();
        let mut errors = Vec::new();
        let mut complete = discovery.error.is_none();
        let mut bytes = 0_u64;
        if let Some(error) = discovery.error {
            errors.push(error.to_json());
        }
        let verified = self
            .watch
            .as_ref()
            .is_some_and(|watch| watch.watcher.is_some() && watch.error.is_none());
        if let Ok(physical) = self.root.canonicalize() {
            for path in &discovery.files {
                let name = self.source_name(path);
                seen.insert(name.clone());
                if let Ok(stat) = fs::symlink_metadata(path) {
                    bytes += stat.len();
                    if bytes > self.store.max_source_bytes as u64 {
                        errors.push(json!({"code":"MODEL_BUDGET_EXCEEDED","message":"Project source size budget exceeded."}));
                        complete = false;
                        break;
                    }
                    if verified
                        && self.verified.get(&name).is_some_and(|stamp| {
                            stamp.size == stat.len()
                                && stamp.modified == stat.modified().ok()
                                && stat.is_file()
                                && self.store.known_hash(&name) == Some(&stamp.hash)
                        })
                    {
                        continue;
                    }
                }
                match read_file(&physical, path, &name) {
                    Ok((source, stamp)) => {
                        if self.store.known_hash(&name) != Some(&stamp.hash) {
                            changes.insert(name.clone(), Some(source));
                        }
                        self.verified.insert(name, stamp);
                    }
                    Err(error) => errors.push(error.to_json()),
                }
            }
        } else if errors.is_empty() {
            errors.push(
                json!({"code":"SOURCE_READ_FAILED","message":"Cannot discover project sources."}),
            );
            complete = false;
        }
        if complete {
            for name in self.store.known_sources().into_keys() {
                if !seen.contains(&name) {
                    changes.insert(name, None);
                }
            }
            self.verified.retain(|name, _| seen.contains(name));
        }
        if let Some(watch) = &mut self.watch {
            watch.last_scan = Instant::now();
            watch.dirty = !complete;
            if let Ok(physical_root) = self.root.canonicalize() {
                watch.physical_root = Some(physical_root);
            }
            watch.directory_stamps = discovery
                .directories
                .keys()
                .map(|dir| (dir.clone(), modified(dir)))
                .collect();
            watch.rules = discovery.directories.clone();
            if let Some(watcher) = &mut watch.watcher {
                let old = watch
                    .directories
                    .iter()
                    .filter(|dir| {
                        !dir.is_dir() || complete && !discovery.directories.contains_key(*dir)
                    })
                    .cloned()
                    .collect::<Vec<_>>();
                for dir in old {
                    let _ = watcher.unwatch(&dir);
                    watch.directories.remove(&dir);
                }
                for new in discovery
                    .directories
                    .keys()
                    .filter(|dir| !watch.directories.contains(*dir))
                    .cloned()
                    .collect::<Vec<_>>()
                {
                    if watch.directories.len() >= 4096 {
                        watch.error=Some("Native watch directory limit reached; using reconciliation for remaining directories.".into());
                        break;
                    }
                    if watcher.watch(&new, RecursiveMode::NonRecursive).is_ok() {
                        watch.directories.insert(new);
                    } else {
                        watch.error = Some(
                            "Cannot watch a project directory; retrying on reconciliation.".into(),
                        );
                    }
                }
                if complete && watch.directories.len() == discovery.directories.len() {
                    watch.error = None;
                }
            }
        }
        self.refreshed = complete;
        self.store.apply(changes, errors)
    }

    pub fn run(&mut self, method: &str, input: Value) -> ModelResult<Value> {
        self.poll_watcher();
        if method == "model_update" || method == "model_create" {
            return super::edit::edit(self, method, input);
        }
        if self.watch.as_ref().is_none_or(|watch| watch.dirty) || input["requireFresh"] == true {
            self.refresh();
        }
        let mut result = ModelQuery::new(&self.store).run(method, input)?;
        if method == "model_status" {
            result["watcher"] = self.watch_status();
        }
        Ok(result)
    }
}
