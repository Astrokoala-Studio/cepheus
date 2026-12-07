use super::*;
use serde_json::Map;
use std::{
    collections::HashMap,
    env, fs,
    io::Write,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{SystemTime, UNIX_EPOCH},
};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct ViewUsage {
    pub count: u64,
    pub last_visited: u64,
}

#[derive(Clone)]
pub struct ViewUsageStore {
    path: Option<PathBuf>,
    lock: Arc<Mutex<()>>,
}

impl Default for ViewUsageStore {
    fn default() -> Self {
        Self::new()
    }
}

impl ViewUsageStore {
    pub fn new() -> Self {
        Self {
            path: default_usage_path(),
            lock: Arc::new(Mutex::new(())),
        }
    }

    pub fn with_path(path: PathBuf) -> Self {
        Self {
            path: Some(path),
            lock: Arc::new(Mutex::new(())),
        }
    }

    pub fn record_visit(&self, project_root: &Path, view: &str) -> ModelResult<ViewUsage> {
        let view = view.trim();
        if view.is_empty() || view.len() > 512 {
            return Err(error("INVALID_VIEW", "Missing or invalid view path."));
        }
        let Some(path) = &self.path else {
            return Ok(ViewUsage {
                count: 1,
                last_visited: now_millis(),
            });
        };
        let _guard = self.lock.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let project_key = project_key(project_root);
        let mut document = read_document(path);
        let projects = ensure_object(&mut document, "projects");
        let views = ensure_object(
            projects
                .entry(project_key)
                .or_insert_with(|| Value::Object(Map::new())),
            "",
        );
        let now = now_millis();
        let entry = views
            .entry(view.to_owned())
            .or_insert_with(|| json!({"count": 0, "lastVisited": 0}));
        let next_count = entry["count"].as_u64().unwrap_or(0).saturating_add(1);
        *entry = json!({"count": next_count, "lastVisited": now});
        document["version"] = json!(1);
        write_document(path, &document)?;
        Ok(ViewUsage {
            count: next_count,
            last_visited: now,
        })
    }

    pub fn counts_for_project(&self, project_root: &Path) -> HashMap<String, ViewUsage> {
        let Some(path) = &self.path else {
            return HashMap::new();
        };
        let _guard = self.lock.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let document = read_document(path);
        let key = project_key(project_root);
        let Some(views) = document["projects"].get(&key).and_then(Value::as_object) else {
            return HashMap::new();
        };
        views
            .iter()
            .filter_map(|(view, value)| {
                let count = value["count"].as_u64()?;
                let last_visited = value["lastVisited"].as_u64().unwrap_or(0);
                Some((
                    view.clone(),
                    ViewUsage {
                        count,
                        last_visited,
                    },
                ))
            })
            .collect()
    }
}

fn default_usage_path() -> Option<PathBuf> {
    if let Some(dir) = env::var_os("CEPHEUS_STATE_DIR").filter(|value| !value.is_empty()) {
        return Some(PathBuf::from(dir).join("view-usage.json"));
    }
    #[cfg(target_os = "windows")]
    {
        if let Some(dir) = env::var_os("LOCALAPPDATA").filter(|value| !value.is_empty()) {
            return Some(PathBuf::from(dir).join("cepheus").join("view-usage.json"));
        }
        if let Some(dir) = env::var_os("APPDATA").filter(|value| !value.is_empty()) {
            return Some(PathBuf::from(dir).join("cepheus").join("view-usage.json"));
        }
        env::var_os("USERPROFILE")
            .filter(|value| !value.is_empty())
            .map(|home| PathBuf::from(home).join(".cepheus").join("view-usage.json"))
    }
    #[cfg(target_os = "macos")]
    {
        env::var_os("HOME")
            .filter(|value| !value.is_empty())
            .map(|home| {
                PathBuf::from(home)
                    .join("Library")
                    .join("Application Support")
                    .join("cepheus")
                    .join("view-usage.json")
            })
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        if let Some(dir) = env::var_os("XDG_DATA_HOME").filter(|value| !value.is_empty()) {
            return Some(PathBuf::from(dir).join("cepheus").join("view-usage.json"));
        }
        env::var_os("HOME")
            .filter(|value| !value.is_empty())
            .map(|home| {
                PathBuf::from(home)
                    .join(".local")
                    .join("share")
                    .join("cepheus")
                    .join("view-usage.json")
            })
    }
}

fn project_key(project_root: &Path) -> String {
    fs::canonicalize(project_root)
        .unwrap_or_else(|_| project_root.to_path_buf())
        .to_string_lossy()
        .into_owned()
}

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |duration| duration.as_millis() as u64)
}

fn read_document(path: &Path) -> Value {
    let Ok(bytes) = fs::read(path) else {
        return json!({"version": 1, "projects": {}});
    };
    serde_json::from_slice(&bytes)
        .ok()
        .filter(Value::is_object)
        .unwrap_or_else(|| json!({"version": 1, "projects": {}}))
}

fn ensure_object<'a>(value: &'a mut Value, key: &str) -> &'a mut Map<String, Value> {
    if key.is_empty() {
        if !value.is_object() {
            *value = Value::Object(Map::new());
        }
        return value.as_object_mut().expect("object");
    }
    if !value.is_object() {
        *value = Value::Object(Map::new());
    }
    let root = value.as_object_mut().expect("object");
    let entry = root
        .entry(key.to_owned())
        .or_insert_with(|| Value::Object(Map::new()));
    if !entry.is_object() {
        *entry = Value::Object(Map::new());
    }
    entry.as_object_mut().expect("object")
}

fn write_document(path: &Path, document: &Value) -> ModelResult<()> {
    let parent = path
        .parent()
        .ok_or_else(|| error("SERVER_ERROR", "Invalid usage state path."))?;
    fs::create_dir_all(parent).map_err(|failure| error("SERVER_ERROR", failure.to_string()))?;
    let bytes = serde_json::to_vec_pretty(document)
        .map_err(|failure| error("SERVER_ERROR", failure.to_string()))?;
    let mut temp = tempfile::NamedTempFile::new_in(parent)
        .map_err(|failure| error("SERVER_ERROR", failure.to_string()))?;
    temp.write_all(&bytes)
        .and_then(|_| temp.flush())
        .map_err(|failure| error("SERVER_ERROR", failure.to_string()))?;
    temp.persist(path)
        .map_err(|failure| error("SERVER_ERROR", failure.error.to_string()))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn records_and_persists_view_visits_per_project() {
        let state_dir = tempfile::tempdir().unwrap();
        let project_a = tempfile::tempdir().unwrap();
        let project_b = tempfile::tempdir().unwrap();
        let file = state_dir.path().join("view-usage.json");

        let store = ViewUsageStore::with_path(file.clone());
        assert!(store.counts_for_project(project_a.path()).is_empty());

        let first = store.record_visit(project_a.path(), "flow.cepv").unwrap();
        assert_eq!(first.count, 1);
        let second = store.record_visit(project_a.path(), "flow.cepv").unwrap();
        assert_eq!(second.count, 2);
        store.record_visit(project_a.path(), "kanban.cepv").unwrap();
        store.record_visit(project_b.path(), "other.cepv").unwrap();

        let reloaded = ViewUsageStore::with_path(file);
        let counts_a = reloaded.counts_for_project(project_a.path());
        assert_eq!(counts_a.get("flow.cepv").map(|u| u.count), Some(2));
        assert_eq!(counts_a.get("kanban.cepv").map(|u| u.count), Some(1));
        assert!(!counts_a.contains_key("other.cepv"));

        let counts_b = reloaded.counts_for_project(project_b.path());
        assert_eq!(counts_b.get("other.cepv").map(|u| u.count), Some(1));
    }
}
