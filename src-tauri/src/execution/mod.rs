use crate::adapters::find_adapter;
use crate::process::{run_sandboxed_subprocess, JobRegistry};
use crate::runtime_detection::RuntimeDetector;
use crate::types::{
    ExecutionRequest, ExecutionResult, ExecutionStatus, RuntimeAvailability,
};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;

const MAX_CODE_BYTES: usize = 512 * 1024;

pub fn temp_root_dir() -> PathBuf {
    std::env::temp_dir().join("codeforge-runs")
}

pub fn get_temp_stats() -> (usize, u64) {
    let root = temp_root_dir();
    if !root.exists() {
        return (0, 0);
    }
    let mut count = 0usize;
    let mut bytes = 0u64;
    fn walk(dir: &Path, count: &mut usize, bytes: &mut u64) {
        if let Ok(entries) = std::fs::read_dir(dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if p.is_dir() {
                    walk(&p, count, bytes);
                } else if let Ok(meta) = entry.metadata() {
                    *count += 1;
                    *bytes += meta.len();
                }
            }
        }
    }
    walk(&root, &mut count, &mut bytes);
    (count, bytes)
}

pub fn cleanup_all_temp() -> usize {
    let root = temp_root_dir();
    if !root.exists() {
        return 0;
    }
    let mut removed = 0usize;
    if let Ok(entries) = std::fs::read_dir(&root) {
        for entry in entries.flatten() {
            let p = entry.path();
            let res = if p.is_dir() {
                std::fs::remove_dir_all(&p)
            } else {
                std::fs::remove_file(&p)
            };
            if res.is_ok() {
                removed += 1;
            }
        }
    }
    removed
}

pub async fn execute_code(
    req: ExecutionRequest,
    detector: Arc<RuntimeDetector>,
    registry: Arc<JobRegistry>,
    saved_custom_paths: HashMap<String, String>,
) -> ExecutionResult {
    let Some(adapter) = find_adapter(&req.language_id) else {
        return ExecutionResult {
            job_id: req.job_id,
            language_id: req.language_id.clone(),
            status: ExecutionStatus::CompileError,
            phase: "validation".to_string(),
            stdout: String::new(),
            stderr: String::new(),
            compile_output: String::new(),
            exit_code: Some(1),
            duration_ms: 0,
            compile_duration_ms: 0,
            truncated: false,
            runtime_used: None,
            error_message: Some(format!("Unsupported language: {}", req.language_id)),
        };
    };

    if req.code.len() > MAX_CODE_BYTES {
        return ExecutionResult {
            job_id: req.job_id,
            language_id: req.language_id,
            status: ExecutionStatus::CompileError,
            phase: "validation".to_string(),
            stdout: String::new(),
            stderr: String::new(),
            compile_output: String::new(),
            exit_code: Some(1),
            duration_ms: 0,
            compile_duration_ms: 0,
            truncated: false,
            runtime_used: None,
            error_message: Some("Source code exceeds 512 KB execution limit.".to_string()),
        };
    }

    let mut effective_paths = saved_custom_paths;
    if let Some(ref custom) = req.custom_compiler_path {
        if !custom.trim().is_empty() {
            effective_paths.insert(adapter.id.to_string(), custom.trim().to_string());
        }
    }

    let runtime = detector.detect_one(adapter, &effective_paths, false);

    if runtime.status == RuntimeAvailability::NotInstalled
        || runtime.status == RuntimeAvailability::DetectionFailed
        || runtime.resolved_path.is_none()
    {
        return ExecutionResult {
            job_id: req.job_id,
            language_id: req.language_id,
            status: ExecutionStatus::RuntimeError,
            phase: "validation".to_string(),
            stdout: String::new(),
            stderr: runtime
                .missing_dependency
                .clone()
                .unwrap_or_else(|| "Runtime not installed".to_string()),
            compile_output: String::new(),
            exit_code: None,
            duration_ms: 0,
            compile_duration_ms: 0,
            truncated: false,
            runtime_used: None,
            error_message: runtime.missing_dependency,
        };
    }

    let runtime_path = runtime.resolved_path.unwrap();
    let timeout_ms = req
        .timeout_ms
        .unwrap_or(adapter.default_timeout_ms)
        .clamp(1000, 60_000);

    let root = temp_root_dir();
    if let Err(e) = std::fs::create_dir_all(&root) {
        return error_result(&req.job_id, &req.language_id, format!("Temp dir error: {}", e));
    }
    let work_dir = match tempfile::Builder::new()
        .prefix(&format!("{}-", adapter.id))
        .tempdir_in(&root)
    {
        Ok(dir) => dir,
        Err(e) => return error_result(&req.job_id, &req.language_id, format!("Temp dir error: {}", e)),
    };

    let src_path = work_dir.path().join(adapter.default_filename);
    if let Err(e) = std::fs::write(&src_path, &req.code) {
        return error_result(&req.job_id, &req.language_id, format!("Write error: {}", e));
    }

    let exe_name = if cfg!(windows) { "program.exe" } else { "program" };
    let out_bin = work_dir.path().join(exe_name);
    let src_str = src_path.to_string_lossy().to_string();
    let out_str = out_bin.to_string_lossy().to_string();
    let work_str = work_dir.path().to_string_lossy().to_string();

    let (compile_args, mut run_cmd, mut run_args): (Option<Vec<String>>, String, Vec<String>) =
        match adapter.id {
            "c" => (
                Some(vec!["-std=c17".into(), "-O2".into(), "-Wall".into(), src_str, "-o".into(), out_str.clone()]),
                out_str,
                vec![],
            ),
            "cpp" => (
                Some(vec!["-std=c++20".into(), "-O2".into(), "-Wall".into(), src_str, "-o".into(), out_str.clone()]),
                out_str,
                vec![],
            ),
            "rust" => (
                Some(vec![src_str, "-o".into(), out_str.clone()]),
                out_str,
                vec![],
            ),
            "go" => (
                Some(vec!["build".into(), "-o".into(), out_str.clone(), src_str]),
                out_str,
                vec![],
            ),
            "zig" => (
                Some(vec!["build-exe".into(), src_str, format!("-femit-bin={}", out_str)]),
                out_str,
                vec![],
            ),
            "java" => {
                let java_bin = Path::new(&runtime_path)
                    .parent()
                    .map(|p| p.join(if cfg!(windows) { "java.exe" } else { "java" }))
                    .filter(|p| p.exists())
                    .map(|p| p.to_string_lossy().to_string())
                    .unwrap_or_else(|| "java".to_string());
                (
                    Some(vec![src_str]),
                    java_bin,
                    vec!["-cp".into(), work_str, "Main".into()],
                )
            }
            "kotlin" => {
                let jar = work_dir.path().join("program.jar").to_string_lossy().to_string();
                (
                    Some(vec![src_str, "-include-runtime".into(), "-d".into(), jar.clone()]),
                    "java".to_string(),
                    vec!["-jar".into(), jar],
                )
            }
            "csharp" => {
                let csproj = "<Project Sdk=\"Microsoft.NET.Sdk\"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net8.0</TargetFramework><ImplicitUsings>enable</ImplicitUsings><Nullable>enable</Nullable></PropertyGroup></Project>";
                let _ = std::fs::write(work_dir.path().join("App.csproj"), csproj);
                let out_dir = work_dir.path().join("out");
                let dll = out_dir.join("App.dll").to_string_lossy().to_string();
                (
                    Some(vec!["build".into(), "--nologo".into(), "-o".into(), out_dir.to_string_lossy().to_string()]),
                    runtime_path.clone(),
                    vec![dll],
                )
            }
            "dart" => (None, runtime_path.clone(), vec!["run".into(), src_str]),
            _ => (None, runtime_path.clone(), vec![src_str]),
        };

    let mut compile_duration_ms = 0u64;
    let mut compile_warnings = String::new();

    if let Some(c_args) = compile_args {
        match run_sandboxed_subprocess(
            registry.clone(),
            &req.job_id,
            &runtime_path,
            &c_args,
            work_dir.path(),
            "",
            timeout_ms,
        )
        .await
        {
            Ok(outcome) => {
                compile_duration_ms = outcome.duration_ms;
                let combined = [outcome.stderr.clone(), outcome.stdout.clone()]
                    .into_iter()
                    .filter(|s| !s.is_empty())
                    .collect::<Vec<_>>()
                    .join("\n");
                if outcome.terminated {
                    return ExecutionResult {
                        job_id: req.job_id,
                        language_id: req.language_id,
                        status: ExecutionStatus::Terminated,
                        phase: "compile".to_string(),
                        stdout: String::new(),
                        stderr: String::new(),
                        compile_output: combined,
                        exit_code: outcome.exit_code,
                        duration_ms: compile_duration_ms,
                        compile_duration_ms,
                        truncated: outcome.truncated,
                        runtime_used: runtime.version,
                        error_message: Some("Compilation stopped by user.".to_string()),
                    };
                }
                if outcome.timed_out {
                    return ExecutionResult {
                        job_id: req.job_id,
                        language_id: req.language_id,
                        status: ExecutionStatus::TimedOut,
                        phase: "compile".to_string(),
                        stdout: String::new(),
                        stderr: String::new(),
                        compile_output: combined,
                        exit_code: outcome.exit_code,
                        duration_ms: compile_duration_ms,
                        compile_duration_ms,
                        truncated: outcome.truncated,
                        runtime_used: runtime.version,
                        error_message: Some(format!("Compilation exceeded {} ms timeout.", timeout_ms)),
                    };
                }
                if outcome.exit_code != Some(0) {
                    return ExecutionResult {
                        job_id: req.job_id,
                        language_id: req.language_id,
                        status: ExecutionStatus::CompileError,
                        phase: "compile".to_string(),
                        stdout: String::new(),
                        stderr: String::new(),
                        compile_output: combined,
                        exit_code: outcome.exit_code,
                        duration_ms: compile_duration_ms,
                        compile_duration_ms,
                        truncated: outcome.truncated,
                        runtime_used: runtime.version,
                        error_message: Some("Compilation failed.".to_string()),
                    };
                }
                compile_warnings = combined;
            }
            Err(e) => return error_result(&req.job_id, &req.language_id, e),
        }
    }

    if run_cmd.is_empty() {
        run_cmd = runtime_path.clone();
        run_args.clear();
    }

    match run_sandboxed_subprocess(
        registry,
        &req.job_id,
        &run_cmd,
        &run_args,
        work_dir.path(),
        &req.stdin,
        timeout_ms,
    )
    .await
    {
        Ok(outcome) => {
            let status = if outcome.terminated {
                ExecutionStatus::Terminated
            } else if outcome.timed_out {
                ExecutionStatus::TimedOut
            } else if outcome.exit_code == Some(0) {
                ExecutionStatus::Succeeded
            } else {
                ExecutionStatus::RuntimeError
            };

            let error_message = match status {
                ExecutionStatus::Succeeded => None,
                ExecutionStatus::Terminated => Some("Execution terminated by user.".to_string()),
                ExecutionStatus::TimedOut => Some(format!("Execution exceeded {} ms timeout.", timeout_ms)),
                _ => Some(format!(
                    "Process exited with code {}",
                    outcome.exit_code.map(|c| c.to_string()).unwrap_or_else(|| "unknown".into())
                )),
            };

            ExecutionResult {
                job_id: req.job_id,
                language_id: req.language_id,
                status,
                phase: "run".to_string(),
                stdout: outcome.stdout,
                stderr: outcome.stderr,
                compile_output: compile_warnings,
                exit_code: outcome.exit_code,
                duration_ms: compile_duration_ms + outcome.duration_ms,
                compile_duration_ms,
                truncated: outcome.truncated,
                runtime_used: runtime.version.or(runtime.detected_binary),
                error_message,
            }
        }
        Err(e) => error_result(&req.job_id, &req.language_id, e),
    }
}

fn error_result(job_id: &str, language_id: &str, msg: String) -> ExecutionResult {
    ExecutionResult {
        job_id: job_id.to_string(),
        language_id: language_id.to_string(),
        status: ExecutionStatus::RuntimeError,
        phase: "run".to_string(),
        stdout: String::new(),
        stderr: msg.clone(),
        compile_output: String::new(),
        exit_code: None,
        duration_ms: 0,
        compile_duration_ms: 0,
        truncated: false,
        runtime_used: None,
        error_message: Some(msg),
    }
}
