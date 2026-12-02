mod edit;
mod identifiers;
mod ignore;
mod parser;
mod query;
mod runtime;
mod schema;
mod store;

pub use runtime::{
    ModelRuntime, discover_bounded, discover_files, knowledge_directory, read_source,
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

pub type ModelResult<T> = Result<T, ModelError>;

#[derive(Clone, Debug)]
pub struct ModelError {
    pub code: String,
    pub message: String,
    pub details: Value,
}

impl ModelError {
    pub fn new(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self::with_details(code, message, json!({}))
    }
    pub fn with_details(
        code: impl Into<String>,
        message: impl Into<String>,
        details: Value,
    ) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
            details,
        }
    }
    pub fn to_json(&self) -> Value {
        let mut result = json!({"code":self.code,"message":self.message});
        if let Some(details) = self.details.as_object() {
            result.as_object_mut().unwrap().extend(details.clone());
        }
        result
    }
}

impl std::fmt::Display for ModelError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.code, self.message)
    }
}
impl std::error::Error for ModelError {}

pub fn canonical(value: &Value) -> String {
    match value {
        Value::Object(map) => {
            let mut keys: Vec<_> = map.keys().collect();
            keys.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
            format!(
                "{{{}}}",
                keys.into_iter()
                    .map(|key| format!("{}:{}", json!(key), canonical(&map[key])))
                    .collect::<Vec<_>>()
                    .join(",")
            )
        }
        Value::Array(list) => format!(
            "[{}]",
            list.iter().map(canonical).collect::<Vec<_>>().join(",")
        ),
        Value::Number(number) if number.is_f64() => {
            let n = number.as_f64().unwrap();
            if n.abs() <= 9007199254740991.0 && n == n.trunc() {
                (n as i64).to_string()
            } else {
                number.to_string()
            }
        }
        _ => value.to_string(),
    }
}
fn hash(data: impl AsRef<[u8]>) -> String {
    format!("{:x}", Sha256::digest(data))
}
pub fn entity_key(id: &str) -> String {
    format!("entity:{id}")
}
pub fn edge_key(source: &str, target: &str) -> String {
    format!("edge:{}", json!([source, target]))
}
pub fn normalize_nfc(text: &str) -> String {
    use unicode_normalization::UnicodeNormalization;
    text.nfc().collect()
}
fn text(value: &Value) -> &str {
    value.as_str().unwrap_or_default()
}
fn len16(value: &str) -> usize {
    value.encode_utf16().count()
}
fn value_kind(v: &Value) -> &'static str {
    match v {
        Value::Null => "null",
        Value::Bool(_) => "boolean",
        Value::Number(_) => "number",
        Value::String(_) => "text",
        Value::Array(_) => "list",
        Value::Object(map) if map.contains_key("$ref") => "reference",
        Value::Object(_) => "map",
    }
}
pub use identifiers::valid as valid_identifier;
use normalize_nfc as nfc;
pub use parser::{ParsedSource, parse_source};
pub use query::ModelQuery;
pub use schema::{FieldProfile, ModelSchema};
pub use store::ModelStore;

pub mod exporter;
mod worker;
pub use edit::{ProjectWriteLock, write_lock};
pub use worker::ModelWorker;

#[cfg(test)]
mod tests;
