use crate::storage::Database;
use crate::types::{Snippet, SnippetBackupPayload, SnippetFolder};
use chrono::Utc;
use rusqlite::params;
use std::collections::HashMap;
use uuid::Uuid;

pub fn list_folders(db: &Database) -> Result<Vec<SnippetFolder>, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let mut stmt = conn
        .prepare("SELECT id, name, created_at FROM folders ORDER BY name ASC")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |row| {
            Ok(SnippetFolder {
                id: row.get(0)?,
                name: row.get(1)?,
                created_at: row.get(2)?,
            })
        })
        .map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r.map_err(|e| e.to_string())?);
    }
    Ok(out)
}

pub fn create_folder(db: &Database, name: &str) -> Result<SnippetFolder, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("Folder name cannot be empty".to_string());
    }
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    if let Ok(existing) = conn.query_row(
        "SELECT id, name, created_at FROM folders WHERE LOWER(name) = LOWER(?1)",
        params![trimmed],
        |row| {
            Ok(SnippetFolder {
                id: row.get(0)?,
                name: row.get(1)?,
                created_at: row.get(2)?,
            })
        },
    ) {
        return Ok(existing);
    }

    let folder = SnippetFolder {
        id: Uuid::new_v4().to_string(),
        name: trimmed.to_string(),
        created_at: Utc::now().to_rfc3339(),
    };
    conn.execute(
        "INSERT INTO folders (id, name, created_at) VALUES (?1, ?2, ?3)",
        params![folder.id, folder.name, folder.created_at],
    )
    .map_err(|e| e.to_string())?;
    Ok(folder)
}

pub fn delete_folder(db: &Database, folder_id: &str) -> Result<(), String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    conn.execute("DELETE FROM folders WHERE id = ?1", params![folder_id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn list_snippets(db: &Database) -> Result<Vec<Snippet>, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let mut stmt = conn
        .prepare(
            "SELECT id, title, language_id, code, stdin, description, tags_json, folder_id, created_at, updated_at, last_opened_at
             FROM snippets ORDER BY updated_at DESC",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |row| {
            let tags_raw: String = row.get(6)?;
            let tags: Vec<String> = serde_json::from_str(&tags_raw).unwrap_or_default();
            Ok(Snippet {
                id: row.get(0)?,
                title: row.get(1)?,
                language_id: row.get(2)?,
                code: row.get(3)?,
                stdin: row.get(4)?,
                description: row.get(5)?,
                tags,
                folder_id: row.get(7)?,
                created_at: row.get(8)?,
                updated_at: row.get(9)?,
                last_opened_at: row.get(10)?,
            })
        })
        .map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r.map_err(|e| e.to_string())?);
    }
    Ok(out)
}

pub fn create_snippet(
    db: &Database,
    title: &str,
    language_id: &str,
    code: &str,
    stdin: &str,
    description: &str,
    tags: Vec<String>,
    folder_id: Option<String>,
) -> Result<Snippet, String> {
    let now = Utc::now().to_rfc3339();
    let id = Uuid::new_v4().to_string();
    let clean_title = if title.trim().is_empty() {
        "Untitled Snippet".to_string()
    } else {
        title.trim().to_string()
    };
    let tags_json = serde_json::to_string(&tags).unwrap_or_else(|_| "[]".to_string());
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT INTO snippets (id, title, language_id, code, stdin, description, tags_json, folder_id, created_at, updated_at, last_opened_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        params![
            id,
            clean_title,
            language_id,
            code,
            stdin,
            description,
            tags_json,
            folder_id,
            now,
            now,
            now
        ],
    )
    .map_err(|e| e.to_string())?;

    Ok(Snippet {
        id,
        title: clean_title,
        language_id: language_id.to_string(),
        code: code.to_string(),
        stdin: stdin.to_string(),
        description: description.to_string(),
        tags,
        folder_id,
        created_at: now.clone(),
        updated_at: now.clone(),
        last_opened_at: Some(now),
    })
}

pub fn update_snippet(
    db: &Database,
    id: &str,
    title: &str,
    language_id: &str,
    code: &str,
    stdin: &str,
    description: &str,
    tags: Vec<String>,
    folder_id: Option<String>,
) -> Result<Snippet, String> {
    let now = Utc::now().to_rfc3339();
    let tags_json = serde_json::to_string(&tags).unwrap_or_else(|_| "[]".to_string());
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let changed = conn
        .execute(
            "UPDATE snippets SET title = ?1, language_id = ?2, code = ?3, stdin = ?4, description = ?5, tags_json = ?6, folder_id = ?7, updated_at = ?8 WHERE id = ?9",
            params![title, language_id, code, stdin, description, tags_json, folder_id, now, id],
        )
        .map_err(|e| e.to_string())?;
    if changed == 0 {
        return Err("Snippet not found".to_string());
    }
    drop(conn);
    list_snippets(db)?
        .into_iter()
        .find(|s| s.id == id)
        .ok_or_else(|| "Snippet not found".to_string())
}

pub fn delete_snippet(db: &Database, id: &str) -> Result<bool, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let changed = conn
        .execute("DELETE FROM snippets WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    Ok(changed > 0)
}

pub fn export_backup(db: &Database) -> Result<SnippetBackupPayload, String> {
    Ok(SnippetBackupPayload {
        version: 1,
        exported_at: Utc::now().to_rfc3339(),
        folders: list_folders(db)?,
        snippets: list_snippets(db)?,
    })
}

pub fn restore_backup(db: &Database, payload: SnippetBackupPayload) -> Result<(usize, usize), String> {
    let mut folder_map = HashMap::new();
    let mut f_count = 0usize;
    for f in payload.folders {
        if !f.name.trim().is_empty() {
            let created = create_folder(db, &f.name)?;
            folder_map.insert(f.id, created.id);
            f_count += 1;
        }
    }
    let mut s_count = 0usize;
    for s in payload.snippets {
        let mapped = s.folder_id.and_then(|fid| folder_map.get(&fid).cloned());
        create_snippet(
            db,
            &s.title,
            &s.language_id,
            &s.code,
            &s.stdin,
            &s.description,
            s.tags,
            mapped,
        )?;
        s_count += 1;
    }
    Ok((f_count, s_count))
}
