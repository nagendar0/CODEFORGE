# Offline Usage Guide

CodeForge is engineered to work **100% offline** after installation.

## Bundled Offline Assets
- **Monaco Editor & Web Workers**: Bundled directly from `monaco-editor` via Vite (`?worker` imports). No requests are made to `jsdelivr`, `unpkg`, or external font CDNs.
- **Database**: Snippets, folders, recent languages, and settings are stored locally in a single SQLite file (`codeforge.db`).
- **Compilers & Interpreters**: Executed locally via native OS subprocesses.

## Working Without Internet Access

1. **Editing & Switching Languages**: All 24 language definitions, starter templates, syntax highlighters, and editor workers are bundled locally.
2. **Running Programs**: As long as the compiler/interpreter for the selected language is installed on your machine (or `SQL` / `HTML` / `CSS` which run via CodeForge's embedded engines), compilation and execution work completely air-gapped.
3. **Managing Snippets**: Snippets, tags, folders, search, duplication, and JSON backups operate directly against the local SQLite database.
4. **Importing & Exporting**: Source files can be imported from disk and exported directly back to `.c`, `.cpp`, `.py`, `.rs`, `.js`, etc.

## Verifying Offline Operation
1. Disable Wi-Fi / unplug Ethernet (or enable Offline mode in browser devtools).
2. Launch CodeForge (`npm run dev` or the compiled Tauri desktop binary).
3. Select **C**, **C++**, **Python**, **JavaScript**, or **SQL**, enter custom `stdin`, and run code.
4. Save a snippet, restart the application, and confirm the snippet and settings remain intact.
