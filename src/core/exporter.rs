//! Extension contract. The model compiler does not load exporters.
use super::ModelResult;
use serde_json::Value;
use std::collections::BTreeMap;
use std::io::Write;

pub trait ModelExporter {
    fn descriptor(&self) -> Value;
    fn validate(&self, input_description: &Value, options: &Value) -> ModelResult<Vec<Value>>;
    fn run(&self, context: &mut dyn ExportContext) -> ModelResult<ExportResult>;
}

pub trait ExportContext {
    fn project(&self) -> &str;
    fn session(&self) -> &str;
    fn revision(&self) -> u64;
    fn query_hash(&self) -> &str;
    fn options(&self) -> &Value;
    fn cancelled(&self) -> bool;
    /// The host supplies chunks from a frozen publication.
    fn read_chunks(&mut self) -> Box<dyn Iterator<Item = ModelResult<Value>> + '_>;
    fn create_artifact(
        &mut self,
        relative_name: &str,
        media_type: &str,
    ) -> ModelResult<Box<dyn ExportArtifact>>;
    fn progress(&mut self, completed: u64, total: Option<u64>, message: Option<&str>);
}

pub trait ExportArtifact: Write {
    fn finish(self: Box<Self>) -> ModelResult<Value>;
    fn abort(self: Box<Self>) -> ModelResult<()>;
}

pub struct ExportResult {
    pub status: ExportStatus,
    pub artifacts: Vec<Value>,
    pub record_counts: BTreeMap<String, u64>,
    pub diagnostics: Vec<Value>,
}

pub enum ExportStatus {
    Completed,
    Prepared,
    Failed,
    Cancelled,
}
