pub mod adapters;
pub mod commands;
pub mod execution;
pub mod process;
pub mod runtime_detection;
pub mod runtime_installer;
pub mod sandbox;
pub mod settings;
pub mod snippets;
pub mod storage;
pub mod types;

use commands::AppState;
use process::JobRegistry;
use runtime_detection::RuntimeDetector;
use std::sync::Arc;
use storage::{default_db_path, Database};
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .expect("failed to resolve Tauri app data dir");
            let db_path = default_db_path(&data_dir);
            let db = Arc::new(Database::open(db_path).expect("failed to initialize SQLite database"));
            let detector = Arc::new(RuntimeDetector::default());
            let registry = Arc::new(JobRegistry::default());

            app.manage(AppState {
                db,
                detector,
                registry,
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::detect_runtimes,
            commands::install_runtime,
            commands::execute_program,
            commands::stop_execution,
            commands::list_folders,
            commands::create_folder,
            commands::delete_folder,
            commands::list_snippets,
            commands::create_snippet,
            commands::update_snippet,
            commands::delete_snippet,
            commands::export_backup,
            commands::restore_backup,
            commands::get_settings,
            commands::save_settings,
            commands::reset_settings,
            commands::get_recent_languages,
            commands::record_recent_language,
            commands::get_system_info,
            commands::cleanup_temp_files,
        ])
        .run(tauri::generate_context!())
        .expect("error while running CodeForge");
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::{ExecutionRequest, ExecutionStatus};
    use std::collections::HashMap;

    #[test]
    fn sqlite_snippet_crud_roundtrip() {
        let db = Database::open_in_memory().expect("in-memory db");
        let folder = snippets::create_folder(&db, "Algorithms").expect("folder");
        let created = snippets::create_snippet(
            &db,
            "Binary Search",
            "cpp",
            "int main() { return 0; }",
            "1 2 3",
            "Fast binary search",
            vec!["algorithms".into(), "cpp".into()],
            Some(folder.id.clone()),
        )
        .expect("create");

        assert_eq!(created.title, "Binary Search");
        let list = snippets::list_snippets(&db).expect("list");
        assert_eq!(list.len(), 1);

        let updated = snippets::update_snippet(
            &db,
            &created.id,
            "Binary Search v2",
            "cpp",
            "int main() { return 0; }",
            "",
            "Updated",
            vec!["search".into()],
            None,
        )
        .expect("update");
        assert_eq!(updated.title, "Binary Search v2");

        assert!(snippets::delete_snippet(&db, &created.id).expect("delete"));
        assert!(snippets::list_snippets(&db).expect("list").is_empty());
    }

    #[tokio::test]
    async fn rejects_unregistered_language_safely() {
        let detector = Arc::new(RuntimeDetector::default());
        let registry = Arc::new(JobRegistry::default());
        let req = ExecutionRequest {
            job_id: "test-unsupported".into(),
            language_id: "sql".into(),
            code: "SELECT 1;".into(),
            stdin: String::new(),
            timeout_ms: Some(5000),
            custom_compiler_path: None,
        };
        let res = execution::execute_code(req, detector, registry, HashMap::new()).await;
        assert_eq!(res.status, ExecutionStatus::CompileError);
        assert!(res.error_message.unwrap_or_default().contains("Unsupported"));
    }
}
