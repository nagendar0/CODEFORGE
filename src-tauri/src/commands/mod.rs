use crate::execution::{cleanup_all_temp, execute_code, get_temp_stats, temp_root_dir};
use crate::process::JobRegistry;
use crate::runtime_detection::RuntimeDetector;
use crate::runtime_installer::install_runtime_native;
use crate::settings;
use crate::snippets;
use crate::storage::Database;
use crate::types::{
    AppSettings, ExecutionRequest, ExecutionResult, RuntimeInstallResult, RuntimeStatus, Snippet,
    SnippetBackupPayload, SnippetFolder, SystemStorageInfo,
};
use serde::Deserialize;
use std::sync::Arc;
use tauri::State;

pub struct AppState {
    pub db: Arc<Database>,
    pub detector: Arc<RuntimeDetector>,
    pub registry: Arc<JobRegistry>,
}

#[tauri::command]
pub fn detect_runtimes(state: State<'_, AppState>, refresh: bool) -> Result<Vec<RuntimeStatus>, String> {
    let current_settings = settings::get_settings(&state.db)?;
    Ok(state.detector.detect_all(&current_settings.custom_paths, refresh))
}

#[tauri::command]
pub async fn install_runtime(
    state: State<'_, AppState>,
    language_id: String,
) -> Result<RuntimeInstallResult, String> {
    let current_settings = settings::get_settings(&state.db)?;
    install_runtime_native(&language_id, state.detector.clone(), &current_settings.custom_paths).await
}

#[tauri::command]
pub async fn execute_program(
    state: State<'_, AppState>,
    request: ExecutionRequest,
) -> Result<ExecutionResult, String> {
    let current_settings = settings::get_settings(&state.db)?;
    let _ = settings::record_recent_language(&state.db, &request.language_id);
    Ok(execute_code(
        request,
        state.detector.clone(),
        state.registry.clone(),
        current_settings.custom_paths,
    )
    .await)
}

#[tauri::command]
pub async fn stop_execution(state: State<'_, AppState>, job_id: String) -> Result<bool, String> {
    Ok(state.registry.stop(&job_id).await)
}

#[tauri::command]
pub fn list_folders(state: State<'_, AppState>) -> Result<Vec<SnippetFolder>, String> {
    snippets::list_folders(&state.db)
}

#[tauri::command]
pub fn create_folder(state: State<'_, AppState>, name: String) -> Result<SnippetFolder, String> {
    snippets::create_folder(&state.db, &name)
}

#[tauri::command]
pub fn delete_folder(state: State<'_, AppState>, id: String) -> Result<(), String> {
    snippets::delete_folder(&state.db, &id)
}

#[tauri::command]
pub fn list_snippets(state: State<'_, AppState>) -> Result<Vec<Snippet>, String> {
    snippets::list_snippets(&state.db)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnippetInput {
    pub title: String,
    pub language_id: String,
    pub code: String,
    pub stdin: Option<String>,
    pub description: Option<String>,
    pub tags: Option<Vec<String>>,
    pub folder_id: Option<String>,
}

#[tauri::command]
pub fn create_snippet(state: State<'_, AppState>, input: SnippetInput) -> Result<Snippet, String> {
    snippets::create_snippet(
        &state.db,
        &input.title,
        &input.language_id,
        &input.code,
        input.stdin.as_deref().unwrap_or(""),
        input.description.as_deref().unwrap_or(""),
        input.tags.unwrap_or_default(),
        input.folder_id,
    )
}

#[tauri::command]
pub fn update_snippet(
    state: State<'_, AppState>,
    id: String,
    input: SnippetInput,
) -> Result<Snippet, String> {
    snippets::update_snippet(
        &state.db,
        &id,
        &input.title,
        &input.language_id,
        &input.code,
        input.stdin.as_deref().unwrap_or(""),
        input.description.as_deref().unwrap_or(""),
        input.tags.unwrap_or_default(),
        input.folder_id,
    )
}

#[tauri::command]
pub fn delete_snippet(state: State<'_, AppState>, id: String) -> Result<bool, String> {
    snippets::delete_snippet(&state.db, &id)
}

#[tauri::command]
pub fn export_backup(state: State<'_, AppState>) -> Result<SnippetBackupPayload, String> {
    snippets::export_backup(&state.db)
}

#[tauri::command]
pub fn restore_backup(
    state: State<'_, AppState>,
    backup: SnippetBackupPayload,
) -> Result<(usize, usize), String> {
    snippets::restore_backup(&state.db, backup)
}

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> Result<AppSettings, String> {
    settings::get_settings(&state.db)
}

#[tauri::command]
pub fn save_settings(state: State<'_, AppState>, new_settings: AppSettings) -> Result<AppSettings, String> {
    state.detector.clear_cache();
    settings::save_settings(&state.db, new_settings)
}

#[tauri::command]
pub fn reset_settings(state: State<'_, AppState>) -> Result<AppSettings, String> {
    state.detector.clear_cache();
    settings::reset_settings(&state.db)
}

#[tauri::command]
pub fn get_recent_languages(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    settings::get_recent_languages(&state.db)
}

#[tauri::command]
pub fn record_recent_language(state: State<'_, AppState>, language_id: String) -> Result<Vec<String>, String> {
    settings::record_recent_language(&state.db, &language_id)
}

#[tauri::command]
pub fn get_system_info(state: State<'_, AppState>) -> Result<SystemStorageInfo, String> {
    let (count, bytes) = get_temp_stats();
    Ok(SystemStorageInfo {
        database_path: state.db.db_path_str(),
        temp_directory: temp_root_dir().to_string_lossy().to_string(),
        temp_entry_count: count,
        temp_size_bytes: bytes,
        platform: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        backend_kind: "tauri".to_string(),
    })
}

#[tauri::command]
pub fn cleanup_temp_files() -> Result<usize, String> {
    Ok(cleanup_all_temp())
}
