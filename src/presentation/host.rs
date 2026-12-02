use super::*;
use crate::core::ModelRuntime;
use std::{
    collections::HashMap,
    env, fs,
    path::{Component, Path, PathBuf},
    sync::{Arc, Mutex, Weak},
    time::Duration,
};

#[derive(Clone)]
pub struct ProjectHost {
    pub root: PathBuf,
    pub default_project: String,
    inner: Arc<Mutex<HostState>>,
}

#[derive(Default)]
struct HostState {
    runtimes: HashMap<PathBuf, ModelRuntime>,
    watch_count: usize,
    watch_generation: u64,
}

#[must_use = "keep the lease alive while watching project sources"]
pub struct WatchLease {
    host: Weak<Mutex<HostState>>,
}

impl Drop for WatchLease {
    fn drop(&mut self) {
        if let Some(host) = self.host.upgrade() {
            let mut inner = host.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
            inner.watch_count -= 1;
            if inner.watch_count == 0 {
                for runtime in inner.runtimes.values_mut() {
                    runtime.stop_watching();
                }
            }
        }
    }
}

pub(super) fn normalize(path: &Path) -> PathBuf {
    let mut result = PathBuf::new();
    for component in path.components() {
        match component {
            Component::CurDir => {}
            Component::ParentDir => {
                if result.file_name().is_some() {
                    result.pop();
                } else if !result.has_root() {
                    result.push(component);
                }
            }
            part => result.push(part),
        }
    }
    result
}

impl ProjectHost {
    pub fn new(root: impl AsRef<Path>, default_project: Option<String>) -> Self {
        let root = normalize(&env::current_dir().unwrap_or_default().join(root));
        Self {
            root,
            default_project: default_project.unwrap_or_else(|| ".".into()),
            inner: Arc::default(),
        }
    }

    pub fn project_directory(&self, project: Option<&str>) -> ModelResult<PathBuf> {
        let requested = project.unwrap_or(&self.default_project).trim();
        let candidate = normalize(&self.root.join(requested));
        if !candidate.starts_with(&self.root) {
            return Err(ModelError::with_details(
                "PROJECT_SCOPE",
                "Project must stay inside the authorized root.",
                json!({"root":self.root,"project":candidate}),
            ));
        }
        if !candidate.is_dir() {
            return Err(ModelError::with_details(
                "PROJECT_NOT_FOUND",
                "Project directory does not exist.",
                json!({"project":candidate}),
            ));
        }
        let root = fs::canonicalize(&self.root)
            .map_err(|_| error("PROJECT_NOT_FOUND", "Project directory does not exist."))?;
        let physical = fs::canonicalize(candidate)
            .map_err(|_| error("PROJECT_NOT_FOUND", "Project directory does not exist."))?;
        if !physical.starts_with(root) {
            return Err(error(
                "PROJECT_SCOPE",
                "Project link escaped the authorized root.",
            ));
        }
        Ok(physical)
    }

    pub fn project_name(&self, project: Option<&str>) -> ModelResult<String> {
        let directory = self.project_directory(project)?;
        let root = fs::canonicalize(&self.root)
            .map_err(|_| error("PROJECT_NOT_FOUND", "Project directory does not exist."))?;
        if root == directory {
            return Ok(root
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned());
        }
        Ok(directory
            .strip_prefix(root)
            .map_err(|_| error("PROJECT_SCOPE", "Project escaped its root."))?
            .to_string_lossy()
            .replace(std::path::MAIN_SEPARATOR, "/"))
    }

    pub fn watch(&self) -> ModelResult<WatchLease> {
        let directory = self.project_directory(None)?;
        let mut inner = self
            .inner
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let host = Arc::downgrade(&self.inner);
        let lease_host = host.clone();
        if inner.watch_count == 0 {
            inner
                .runtimes
                .entry(directory.clone())
                .or_insert_with(|| ModelRuntime::new(directory));
            if let Err(failure) = inner
                .runtimes
                .values_mut()
                .try_for_each(ModelRuntime::start_watching)
            {
                for runtime in inner.runtimes.values_mut() {
                    runtime.stop_watching();
                }
                return Err(failure);
            }
            inner.watch_generation = inner.watch_generation.wrapping_add(1);
            let generation = inner.watch_generation;
            std::thread::Builder::new()
                .name("cepheus-watcher".into())
                .spawn(move || {
                    loop {
                        std::thread::sleep(Duration::from_millis(100));
                        let Some(inner) = host.upgrade() else {
                            break;
                        };
                        let mut inner = inner
                            .lock()
                            .unwrap_or_else(|poisoned| poisoned.into_inner());
                        if inner.watch_count == 0 || inner.watch_generation != generation {
                            break;
                        }
                        for runtime in inner.runtimes.values_mut() {
                            runtime.poll_watcher();
                        }
                    }
                })
                .map_err(|failure| {
                    for runtime in inner.runtimes.values_mut() {
                        runtime.stop_watching();
                    }
                    error("WATCH_FAILED", failure.to_string())
                })?;
        }
        inner.watch_count += 1;
        Ok(WatchLease { host: lease_host })
    }

    pub fn with_runtime<T>(
        &self,
        project: Option<&str>,
        action: impl FnOnce(&mut ModelRuntime) -> ModelResult<T>,
    ) -> ModelResult<T> {
        let directory = self.project_directory(project)?;
        let mut inner = self
            .inner
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if !inner.runtimes.contains_key(&directory) {
            let mut runtime = ModelRuntime::new(directory.clone());
            if inner.watch_count != 0 {
                runtime.start_watching()?;
            }
            inner.runtimes.insert(directory.clone(), runtime);
        }
        action(
            inner
                .runtimes
                .get_mut(&directory)
                .expect("runtime inserted"),
        )
    }

    pub fn run(&self, method: &str, mut input: Value, project: Option<&str>) -> ModelResult<Value> {
        let selected = match input.get("project") {
            Some(Value::String(path)) => Some(path.clone()),
            Some(value) if !value.is_null() => {
                return Err(error("INVALID_PROJECT", "Project must be a path string."));
            }
            _ => project.map(str::to_owned),
        };
        let name = self.project_name(selected.as_deref())?;
        let body = input
            .as_object_mut()
            .ok_or_else(|| error("INVALID_QUERY", "Expected an object."))?;
        body.insert("project".into(), json!(name));
        self.with_runtime(selected.as_deref(), |runtime| runtime.run(method, input))
    }

    pub fn status(&self, project: Option<&str>) -> ModelResult<Value> {
        self.run("model_status", json!({"limit": 50}), project)
    }

    pub fn query(&self, query: Value, project: Option<&str>, limit: usize) -> ModelResult<Value> {
        self.run(
            "model_query",
            json!({"query": query, "limit": limit}),
            project,
        )
    }
}
