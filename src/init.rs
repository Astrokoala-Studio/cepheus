use crate::assets;
use crate::core::{ModelError, ModelResult};
use serde_json::{Value, json};
use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};

const SKILL_ASSET_PREFIX: &str = "skills/cepheus/";
const SKILL_PATH: &str = ".agents/skills/cepheus";
const IGNORE_TEMPLATE: &str =
    "# Gitignore syntax, relative to this file.\ndrafts/\narchive/\n*.bak.cep\n~*\n.obsidian/\n";
const STARTER_TEMPLATE: &str = "# Facts live in cepheus/; presentation ViewModels use .cepv.\n人物 张三\n  语言: 汉语\n  简介: 示例人物，可以修改或删除。\n\n人物 李四\n  认识: @张三\n  身份: 同学\n";

pub fn skill_assets() -> impl Iterator<Item = (&'static str, &'static [u8])> {
    assets::paths().iter().filter_map(|path| {
        let relative = path.strip_prefix(SKILL_ASSET_PREFIX)?;
        Some((relative, assets::get(path)?))
    })
}

pub fn guide_text(topic: &str) -> Option<&'static str> {
    assets::get(&format!("{SKILL_ASSET_PREFIX}references/{topic}.md"))
        .and_then(|bytes| std::str::from_utf8(bytes).ok())
}

pub fn skill_conflict(directory: &Path) -> io::Result<Option<PathBuf>> {
    for (relative, contents) in skill_assets() {
        let path = directory.join(relative);
        if read_existing(&path)?.is_some_and(|existing| existing != contents) {
            return Ok(Some(path));
        }
    }
    Ok(None)
}

pub fn export_skill(directory: &Path) -> io::Result<usize> {
    let mut count = 0;
    for (relative, contents) in skill_assets() {
        write_file(&directory.join(relative), contents)?;
        count += 1;
    }
    Ok(count)
}

pub fn run_init(root: &Path, project: Option<&str>, force: bool) -> ModelResult<Value> {
    let (root, directory, name) = project_directory(root, project)?;
    migrate_legacy_skill(&directory).map_err(io_error)?;
    let files = [
        (".cepignore".into(), IGNORE_TEMPLATE.as_bytes()),
        ("cepheus/示例.cep".into(), STARTER_TEMPLATE.as_bytes()),
    ]
    .into_iter()
    .chain(installed_skill_files());
    let mut created = Vec::new();
    let mut skipped = Vec::new();
    for (relative, contents) in files {
        let file = directory.join(&relative);
        if file.is_file() && !force {
            skipped.push(relative);
        } else {
            write_file(&file, contents).map_err(io_error)?;
            created.push(relative);
        }
    }
    Ok(json!({
        "root": root,
        "directory": directory,
        "project": name,
        "created": created,
        "skipped": skipped,
        "next": format!("cepheus status --root \"{}\" --project .", directory.display()),
    }))
}

pub fn run_upgrade(root: &Path, project: Option<&str>) -> ModelResult<Value> {
    let (root, directory, name) = project_directory(root, project)?;
    if !directory.is_dir() {
        return Err(ModelError::new(
            "PROJECT_NOT_FOUND",
            "Project does not exist.",
        ));
    }
    migrate_legacy_skill(&directory).map_err(io_error)?;
    let mut created = Vec::new();
    let mut updated = Vec::new();
    let mut unchanged = Vec::new();
    for (relative, contents) in installed_skill_files() {
        let file = directory.join(&relative);
        match read_existing(&file).map_err(io_error)? {
            Some(current) if current == contents => {
                unchanged.push(relative);
                continue;
            }
            Some(_) => updated.push(relative),
            None => created.push(relative),
        }
        write_file(&file, contents).map_err(io_error)?;
    }
    let state = if !updated.is_empty() {
        "updated"
    } else if !created.is_empty() {
        "created"
    } else {
        "unchanged"
    };
    Ok(json!({
        "root": root,
        "directory": directory,
        "project": name,
        "skill": format!("{SKILL_PATH}/SKILL.md"),
        "state": state,
        "created": created,
        "updated": updated,
        "unchanged": unchanged,
        "version": env!("CARGO_PKG_VERSION"),
    }))
}

fn installed_skill_files() -> impl Iterator<Item = (String, &'static [u8])> {
    skill_assets().map(|(relative, contents)| (format!("{SKILL_PATH}/{relative}"), contents))
}

fn read_existing(path: &Path) -> io::Result<Option<Vec<u8>>> {
    match fs::read(path) {
        Ok(contents) => Ok(Some(contents)),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error),
    }
}

fn write_file(path: &Path, contents: &[u8]) -> io::Result<()> {
    fs::create_dir_all(
        path.parent()
            .expect("skill and scaffold files have parents"),
    )?;
    fs::write(path, contents)
}

fn migrate_legacy_skill(directory: &Path) -> io::Result<()> {
    let canonical = directory.join(SKILL_PATH);
    let legacy = directory.join("agents/skills/cepheus");
    if canonical.is_dir() || !legacy.is_dir() {
        return Ok(());
    }
    fs::create_dir_all(canonical.parent().expect("skill directory has a parent"))?;
    fs::rename(legacy, canonical)?;
    let skills = directory.join("agents/skills");
    if fs::read_dir(&skills)?.next().is_none() {
        fs::remove_dir(skills)?;
        let agents = directory.join("agents");
        if fs::read_dir(&agents)?.next().is_none() {
            fs::remove_dir(agents)?;
        }
    }
    Ok(())
}

pub fn absolute_path(path: &Path) -> io::Result<PathBuf> {
    let path = std::path::absolute(path)?;
    let mut normalized = PathBuf::new();
    for component in path.components() {
        match component {
            Component::ParentDir if normalized.file_name().is_some() => {
                normalized.pop();
            }
            Component::ParentDir | Component::CurDir => {}
            _ => normalized.push(component),
        }
    }
    Ok(normalized)
}

fn project_directory(
    root: &Path,
    project: Option<&str>,
) -> ModelResult<(PathBuf, PathBuf, String)> {
    let base = absolute_path(root).map_err(io_error)?;
    let requested = Path::new(project.unwrap_or(".").trim());
    let scope_error = || ModelError::new("PROJECT_SCOPE", "Project must stay inside the root.");
    if requested.has_root() || matches!(requested.components().next(), Some(Component::Prefix(_))) {
        return Err(scope_error());
    }
    let target = absolute_path(&base.join(requested)).map_err(io_error)?;
    let relative = target.strip_prefix(&base).map_err(|_| scope_error())?;
    let name = if relative.as_os_str().is_empty() {
        ".".into()
    } else {
        relative
            .iter()
            .map(|part| part.to_string_lossy())
            .collect::<Vec<_>>()
            .join("/")
    };
    Ok((base, target, name))
}

pub fn io_error(error: io::Error) -> ModelError {
    ModelError::new("IO_ERROR", error.to_string())
}
