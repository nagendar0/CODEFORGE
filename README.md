# CodeForge

**CodeForge** is a lightweight, offline-first, cross-platform multi-language compiler IDE built with **React, TypeScript, Monaco Editor, Tailwind CSS**, and **Tauri 2 (Rust)** alongside an equivalent local Node.js backend for browser-based development.

CodeForge runs completely offline with zero cloud compiler APIs, zero external CDNs, zero accounts, and local SQLite persistence.

## Core Features

- **13 Language Adapters**: Systems (`C`, `C++`, `Rust`, `Go`, `Zig`) and General (`Python`, `Java`, `C#`, `PHP`, `Ruby`, `Kotlin`, `Swift`, `Dart`).
- **Offline Bundled Monaco Editor**: Syntax highlighting, line numbers, bracket matching, indentation, autocomplete, document formatting, and keyboard shortcuts (`Ctrl/Cmd + Enter` to run, `Ctrl/Cmd + S` to save).
- **Real Local Execution Engine**: Writes source code to an isolated temporary directory, runs compilation (for compiled languages) and execution separately, feeds custom `stdin`, captures `stdout` / `stderr` / compiler errors, enforces timeouts, and supports immediate process termination.
- **Automatic Runtime Detection**: Probes system `PATH` and user-configured custom executable paths, extracts versions, caches results, and clearly reports missing toolchains without ever faking execution.
- **Local SQLite Snippet Manager**: Save, edit, search (by title, language, or tags), organize into folders, duplicate, import/export source files, and create/restore JSON backups.

## Setup & Running Locally

### Prerequisites
- **Node.js 22+** (includes built-in `node:sqlite` for the local Node server)
- **Rust & Cargo** + Tauri 2 system prerequisites (only required when building native desktop installers; see [Tauri Prerequisites](https://v2.tauri.app/start/prerequisites/))
- Any language compilers/interpreters you want to execute (see [Compiler & Runtime Guide](./docs/COMPILER_GUIDE.md))

### 1. Install Dependencies
```bash
npm install
```

### 2. Run Local Web/Node IDE (Port 3000)
```bash
npm run dev
```

### 3. Run Desktop App in Development (Tauri 2)
```bash
npm run tauri:dev
```

### 4. Build Cross-Platform Desktop Installers
```bash
# Builds Windows (.msi / .exe NSIS), Linux (.AppImage / .deb), or macOS (.app / .dmg) on target OS
npm run tauri:build
```

### 5. Run Automated Tests
```bash
# Frontend + Node local execution engine + SQLite persistence tests
npm test

# Rust backend unit tests (inside src-tauri)
cargo test --manifest-path src-tauri/Cargo.toml
```

## Documentation

- [Compiler & Runtime Installation Guide](./docs/COMPILER_GUIDE.md)
- [Offline Usage Guide](./docs/OFFLINE_GUIDE.md)
- [Architecture Documentation](./docs/ARCHITECTURE.md)
- [Security & Sandboxing Documentation](./docs/SECURITY.md)
