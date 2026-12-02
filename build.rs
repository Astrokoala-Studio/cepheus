use sha2::{Digest, Sha256};
use std::env;
use std::fmt::Write as _;
use std::fs;
use std::path::{Path, PathBuf};

fn collect_files(dir: &Path, files: &mut Vec<PathBuf>) -> std::io::Result<()> {
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let kind = entry.file_type()?;
        if kind.is_dir() {
            collect_files(&entry.path(), files)?;
        } else if kind.is_file() {
            files.push(entry.path());
        }
    }
    Ok(())
}

fn verify_views() -> Result<(), Box<dyn std::error::Error>> {
    let compiled = Path::new("web/views/compiled");
    let metadata: serde_json::Value =
        serde_json::from_slice(&fs::read(compiled.join("build.json"))?)?;
    for (group, base) in [("sources", Path::new("ui")), ("files", compiled)] {
        let entries = metadata[group]
            .as_object()
            .ok_or("missing view build manifest entries")?;
        for (name, expected) in entries {
            let path = base.join(name);
            println!("cargo:rerun-if-changed={}", path.display());
            let text = fs::read_to_string(&path)?;
            let digest = format!("{:x}", Sha256::digest(text.replace("\r\n", "\n")));
            if expected.as_str() != Some(&digest) {
                return Err(format!("{} is out of date. Rebuild views with npm ci --prefix ui and npm run build --prefix ui", path.display()).into());
            }
        }
    }
    Ok(())
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    verify_views()?;
    let mut files = Vec::new();
    for dir in ["web", "skills/cepheus"] {
        println!("cargo:rerun-if-changed={dir}");
        collect_files(Path::new(dir), &mut files)?;
    }
    let mut names: Vec<_> = files
        .iter()
        .map(|p| p.to_string_lossy().replace('\\', "/"))
        .collect();
    names.sort();
    let mut module = format!("pub fn paths() -> &'static [&'static str] {{ &{names:?} }}\n");
    module.push_str("pub fn get(path: &str) -> Option<&'static [u8]> { match path {\n");
    for name in names {
        writeln!(
            module,
            "{name:?} => Some(include_bytes!(concat!(env!(\"CARGO_MANIFEST_DIR\"), \"/\", {name:?}))),"
        )?;
    }
    module.push_str("_ => None, } }\n");
    fs::write(
        PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("assets.rs"),
        module,
    )?;
    Ok(())
}
