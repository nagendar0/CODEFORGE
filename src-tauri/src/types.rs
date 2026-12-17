use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ExecutionMode {
    Compiled,
    Interpreted,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RuntimeAvailability {
    Ready,
    Installed,
    NotInstalled,
    DetectionFailed,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ExecutionStatus {
    Idle,
    Compiling,
    Running,
    Succeeded,
    CompileError,
    RuntimeError,
    TimedOut,
    Terminated,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeStatus {
    pub language_id: String,
    pub status: RuntimeAvailability,
    pub detected_binary: Option<String>,
    pub resolved_path: Option<String>,
    pub version: Option<String>,
    pub custom_path: Option<String>,
    pub missing_dependency: Option<String>,
    pub checked_at: String,
    pub error_message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeInstallResult {
    pub language_id: String,
    pub success: bool,
    pub already_installed: bool,
    pub method: String,
    pub logs: String,
    pub error_message: Option<String>,
    pub runtime: RuntimeStatus,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExecutionRequest {
    pub job_id: String,
    pub language_id: String,
    pub code: String,
    pub stdin: String,
    pub timeout_ms: Option<u64>,
    pub custom_compiler_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExecutionResult {
    pub job_id: String,
    pub language_id: String,
    pub status: ExecutionStatus,
    pub phase: String,
    pub stdout: String,
    pub stderr: String,
    pub compile_output: String,
    pub exit_code: Option<i32>,
    pub duration_ms: u64,
    pub compile_duration_ms: u64,
    pub truncated: bool,
    pub runtime_used: Option<String>,
    pub error_message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnippetFolder {
    pub id: String,
    pub name: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Snippet {
    pub id: String,
    pub title: String,
    pub language_id: String,
    pub code: String,
    pub stdin: String,
    pub description: String,
    pub tags: Vec<String>,
    pub folder_id: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub last_opened_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnippetBackupPayload {
    pub version: u32,
    pub exported_at: String,
    pub folders: Vec<SnippetFolder>,
    pub snippets: Vec<Snippet>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub theme: String,
    pub font_size: u32,
    pub font_family: String,
    #[serde(default)]
    pub font_ligatures: bool,
    pub tab_size: u32,
    pub word_wrap: bool,
    pub autosave: bool,
    pub default_language: String,
    pub default_timeout_ms: u64,
    pub custom_paths: HashMap<String, String>,
    pub snippet_storage_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemStorageInfo {
    pub database_path: String,
    pub temp_directory: String,
    pub temp_entry_count: usize,
    pub temp_size_bytes: u64,
    pub platform: String,
    pub arch: String,
    pub backend_kind: String,
}
