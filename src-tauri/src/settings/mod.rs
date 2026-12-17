use crate::storage::Database;
use crate::types::AppSettings;
use chrono::Utc;
use rusqlite::params;
use std::collections::HashMap;

pub fn default_settings(db_path: &str) -> AppSettings {
    AppSettings {
        theme: "dark".to_string(),
        font_size: 14,
        font_family: "default".to_string(),
        font_ligatures: false,
        tab_size: 4,
        word_wrap: false,
        autosave: false,
        default_language: "cpp".to_string(),
        default_timeout_ms: 10_000,
        custom_paths: HashMap::new(),
        snippet_storage_path: db_path.to_string(),
    }
}

pub fn get_settings(db: &Database) -> Result<AppSettings, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let mut stmt = conn
        .prepare("SELECT value_json FROM settings WHERE key = 'app_settings'")
        .map_err(|e| e.to_string())?;
    let res: Result<String, _> = stmt.query_row([], |r| r.get(0));
    match res {
        Ok(json) => {
            let mut parsed: AppSettings = serde_json::from_str(&json)
                .unwrap_or_else(|_| default_settings(&db.db_path_str()));
            parsed.snippet_storage_path = db.db_path_str();
            Ok(parsed)
        }
        Err(_) => Ok(default_settings(&db.db_path_str())),
    }
}

pub fn save_settings(db: &Database, mut settings: AppSettings) -> Result<AppSettings, String> {
    settings.snippet_storage_path = db.db_path_str();
    let json = serde_json::to_string(&settings).map_err(|e| e.to_string())?;
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT OR REPLACE INTO settings (key, value_json) VALUES ('app_settings', ?1)",
        params![json],
    )
    .map_err(|e| e.to_string())?;
    Ok(settings)
}

pub fn reset_settings(db: &Database) -> Result<AppSettings, String> {
    save_settings(db, default_settings(&db.db_path_str()))
}

pub fn record_recent_language(db: &Database, language_id: &str) -> Result<Vec<String>, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT OR REPLACE INTO recent_languages (language_id, used_at) VALUES (?1, ?2)",
        params![language_id, Utc::now().to_rfc3339()],
    )
    .map_err(|e| e.to_string())?;
    drop(conn);
    get_recent_languages(db)
}

pub fn get_recent_languages(db: &Database) -> Result<Vec<String>, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let mut stmt = conn
        .prepare("SELECT language_id FROM recent_languages ORDER BY used_at DESC LIMIT 8")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| r.get::<_, String>(0))
        .map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r.map_err(|e| e.to_string())?);
    }
    Ok(out)
}
