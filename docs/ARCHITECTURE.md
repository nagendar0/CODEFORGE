# CodeForge Architecture

## High-Level Layers

```
+-------------------------------------------------------------------+
| React + TypeScript + Monaco Editor + Tailwind CSS (src/)          |
|  - LanguageSelector   - CodeEditorPane   - InputPanel/OutputPanel |
|  - SnippetDrawer      - SettingsModal    - BottomToolbar          |
+-------------------------------------------------------------------+
                                  |
                     src/services/bridge.ts
              +-------------------+-------------------+
              | (Desktop: Tauri 2 IPC)                | (Web/Local: HTTP)
              v                                       v
+-------------------------------+   +-------------------------------+
| Tauri 2 Rust Backend          |   | Local Node.js Express Backend |
| (src-tauri/src/)              |   | (server.ts + server/)         |
|  - adapters/mod.rs            |   |  - executionEngine.ts         |
|  - runtime_detection/mod.rs   |   |  - runtimeDetector.ts         |
|  - execution/mod.rs           |   |  - db.ts (node:sqlite)        |
|  - process/ & sandbox/        |   +-------------------------------+
|  - storage/ (rusqlite)        |
+-------------------------------+
```

## Key Design Decisions

1. **Adapter-Based Language Registry (`src/data/languages.ts` & `src-tauri/src/adapters/mod.rs`)**:
   Every language defines its identifier, extension, Monaco syntax ID, execution mode (`compiled`, `interpreted`), candidate binaries, default timeout, starter template, and platform install guides.
2. **Dual-Runtime Transport Bridge (`src/services/bridge.ts`)**:
   Detects `window.__TAURI_INTERNALS__` at runtime. Inside the Tauri 2 desktop binary, commands invoke Rust directly over IPC. In browser/Node mode, the same contract routes to the local Express server on port 3000.
3. **Isolated Execution Lifecycle**:
   1. Validate language ID and source size limit (512 KB).
   2. Verify runtime availability via cached `RuntimeDetector`.
   3. Create an isolated temp directory (`<os_temp>/codeforge-runs/<lang>-...`).
   4. Write source file, run compile phase if `compiled`, then execute with piped `stdin`.
   5. Stream/cap `stdout` and `stderr` (256 KB per stream), measure duration, track active job for Stop requests, and delete the temp directory in cleanup.
4. **SQLite Schema**:
   - `folders (id, name, created_at)`
   - `snippets (id, title, language_id, code, stdin, description, tags_json, folder_id, created_at, updated_at, last_opened_at)`
   - `settings (key, value_json)`
   - `recent_languages (language_id, used_at)`
