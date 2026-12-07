mod browser;
mod browser_relations;
mod document;
mod geocoding;
mod host;
mod info_card;
mod kanban;
mod layout;
mod server;
mod usage;
mod view_model;

pub use browser::read as read_model_browser;
pub use document::{
    PresentationDocument, PresentationIndex, PresentationService, PresentationViewModel,
    presentation_url, project_asset_url, project_file,
};
pub use geocoding::PlaceGeocoder;
pub use host::{ProjectHost, WatchLease};
pub use info_card::InfoCardService;
pub use layout::save_presentation_layout;
pub use server::{PresentationServer, ServerShutdown};
pub use usage::{ViewUsage, ViewUsageStore};

use crate::core::{ModelError, ModelResult};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

fn error(code: &str, message: impl Into<String>) -> ModelError {
    ModelError::new(code, message.into())
}

fn sha(bytes: impl AsRef<[u8]>) -> String {
    format!("{:x}", Sha256::digest(bytes.as_ref()))
}

fn values(value: &Value) -> &[Value] {
    value.as_array().map(Vec::as_slice).unwrap_or_default()
}

fn pick(value: &Value, keys: &[&str]) -> Value {
    Value::Object(
        keys.iter()
            .filter_map(|key| value.get(*key).map(|v| (key.to_string(), v.clone())))
            .collect(),
    )
}

fn merge(target: &mut Value, source: Value) {
    if let (Some(target), Value::Object(source)) = (target.as_object_mut(), source) {
        target.extend(source);
    }
}

fn bounded_read(path: &std::path::Path, limit: usize) -> std::io::Result<Vec<u8>> {
    use std::io::Read;
    let mut bytes = Vec::new();
    std::fs::File::open(path)?
        .take((limit + 1) as u64)
        .read_to_end(&mut bytes)?;
    if bytes.len() > limit {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "File exceeds its size limit.",
        ));
    }
    Ok(bytes)
}
