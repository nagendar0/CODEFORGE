# Security & Sandboxing Architecture

CodeForge executes user-supplied code locally. The following safeguards are implemented across both the Rust (`src-tauri/src/sandbox/`, `process/`) and Node.js (`server/executionEngine.ts`) execution engines:

## Implemented Safeguards

1. **Zero Shell Concatenation**:
   All compilers and interpreters are launched using direct process spawning (`tokio::process::Command::new` in Rust; `child_process.spawn(..., { shell: false })` in Node.js) with explicit argument arrays. User input is never interpolated into a shell command string.
2. **Strict Language Allowlist**:
   Only registered language IDs in the adapter registry can be executed. Custom executable overrides are checked to ensure the path resolves to an existing regular file.
3. **Environment Variable Sanitization**:
   Child processes receive only a minimal allowlist of environment variables (`PATH`, `HOME`, `USERPROFILE`, `LANG`, `LC_ALL`, `TERM`, and Windows system roots) plus isolated `TMPDIR`/`TEMP`/`TMP` pointing to the run's temporary directory. Host secrets are stripped.
4. **Temporary Working Directory Confinement & Cleanup**:
   Every execution creates a fresh unique temp directory under `<os_temp>/codeforge-runs/`, runs inside it, and removes it recursively when finished. Residual directories can also be purged from **Settings → Clear Temporary Files**.
5. **Timeouts, Output Caps, and Process-Tree Termination**:
   - Source code input is capped at 512 KB.
   - `stdout` and `stderr` are each capped at 256 KB to prevent memory exhaustion.
   - Every run enforces a configurable timeout (1,000 ms – 60,000 ms).
   - Stopping a job or hitting a timeout terminates the entire process tree:
     - **Unix/Linux/macOS**: Child runs in its own process group (`setpgid(0, 0)`) and receives `SIGKILL` on `-pgid`.
     - **Windows**: Child is attached to a Windows Job Object configured with `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE` and `JOB_OBJECT_LIMIT_PROCESS_MEMORY` (512 MB cap), and terminated via `TerminateJobObject` / `taskkill /T /F`.
6. **Unix Resource Limits (`rlimit`)**:
   In the Rust/Tauri backend on Unix systems, `pre_exec` applies `RLIMIT_CPU` (aligned with execution timeout) and `RLIMIT_FSIZE` (32 MB max file write).
7. **Parameterized SQLite Queries**:
   All SQLite reads and writes use prepared statements with bound parameters.

## Explicit Sandbox Limitations

CodeForge is a **developer compiler IDE**, not a kernel-level multi-tenant container runtime (such as Firecracker or gVisor):
- Native compiled binaries or interpreted scripts run under the **current desktop user's OS account**.
- Unless wrapped in an external OS sandbox (e.g., `bubblewrap` / `seccomp` on Linux or AppContainer on Windows), user code can still read files accessible to the current OS user or open outbound local sockets if the language runtime permits it.
- Do **not** execute untrusted code from unknown third parties with elevated/administrator privileges.
