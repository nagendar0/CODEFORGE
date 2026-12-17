use crate::adapters::{LanguageAdapter, ADAPTERS};
use crate::types::{RuntimeAvailability, RuntimeStatus};
use chrono::Utc;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;

#[derive(Default)]
pub struct RuntimeDetector {
    cache: Mutex<HashMap<String, RuntimeStatus>>,
}

impl RuntimeDetector {
    pub fn clear_cache(&self) {
        if let Ok(mut guard) = self.cache.lock() {
            guard.clear();
        }
    }

    pub fn detect_all(
        &self,
        custom_paths: &HashMap<String, String>,
        force_refresh: bool,
    ) -> Vec<RuntimeStatus> {
        if force_refresh {
            self.clear_cache();
        }
        ADAPTERS
            .iter()
            .map(|adapter| self.detect_one(adapter, custom_paths, force_refresh))
            .collect()
    }

    pub fn detect_one(
        &self,
        adapter: &LanguageAdapter,
        custom_paths: &HashMap<String, String>,
        force_refresh: bool,
    ) -> RuntimeStatus {
        let custom = custom_paths
            .get(adapter.id)
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let cache_key = format!("{}::{}", adapter.id, custom.as_deref().unwrap_or(""));

        if !force_refresh {
            if let Ok(guard) = self.cache.lock() {
                if let Some(cached) = guard.get(&cache_key) {
                    return cached.clone();
                }
            }
        }

        let checked_at = Utc::now().to_rfc3339();
        let status = self.probe_native(adapter, custom, checked_at);

        if let Ok(mut guard) = self.cache.lock() {
            guard.insert(cache_key, status.clone());
        }
        status
    }

    fn probe_native(
        &self,
        adapter: &LanguageAdapter,
        custom: Option<String>,
        checked_at: String,
    ) -> RuntimeStatus {
        if let Some(custom_path) = custom {
            let p = PathBuf::from(&custom_path);
            if !p.is_file() {
                return RuntimeStatus {
                    language_id: adapter.id.to_string(),
                    status: RuntimeAvailability::DetectionFailed,
                    detected_binary: p.file_name().map(|n| n.to_string_lossy().to_string()),
                    resolved_path: Some(custom_path.clone()),
                    version: None,
                    custom_path: Some(custom_path.clone()),
                    missing_dependency: Some(format!("Executable not found at {}", custom_path)),
                    checked_at,
                    error_message: Some("Invalid custom executable path".to_string()),
                };
            }
            let bin_name = p
                .file_stem()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_else(|| adapter.id.to_string());
            let version = probe_version(&p, &bin_name);
            return RuntimeStatus {
                language_id: adapter.id.to_string(),
                status: if version.is_some() {
                    RuntimeAvailability::Ready
                } else {
                    RuntimeAvailability::Installed
                },
                detected_binary: Some(bin_name),
                resolved_path: Some(p.to_string_lossy().to_string()),
                version: version.or_else(|| Some("Executable verified".to_string())),
                custom_path: Some(custom_path),
                missing_dependency: None,
                checked_at,
                error_message: None,
            };
        }

        if adapter.id == "java" {
            let javac = find_executable("javac");
            let java = find_executable("java");
            if let (Some(jc), Some(_j)) = (javac, java) {
                let version = probe_version(&jc, "javac");
                return RuntimeStatus {
                    language_id: "java".to_string(),
                    status: RuntimeAvailability::Ready,
                    detected_binary: Some("javac".to_string()),
                    resolved_path: Some(jc.to_string_lossy().to_string()),
                    version: version.or_else(|| Some("JDK detected".to_string())),
                    custom_path: None,
                    missing_dependency: None,
                    checked_at,
                    error_message: None,
                };
            }
            return RuntimeStatus {
                language_id: "java".to_string(),
                status: RuntimeAvailability::NotInstalled,
                detected_binary: None,
                resolved_path: None,
                version: None,
                custom_path: None,
                missing_dependency: Some("Missing JDK (javac and java)".to_string()),
                checked_at,
                error_message: None,
            };
        }

        for candidate in adapter.binaries {
            if let Some(resolved) = find_executable(candidate) {
                let version = probe_version(&resolved, candidate);
                return RuntimeStatus {
                    language_id: adapter.id.to_string(),
                    status: if version.is_some() {
                        RuntimeAvailability::Ready
                    } else {
                        RuntimeAvailability::Installed
                    },
                    detected_binary: Some((*candidate).to_string()),
                    resolved_path: Some(resolved.to_string_lossy().to_string()),
                    version: version.or_else(|| Some(format!("{} detected", candidate))),
                    custom_path: None,
                    missing_dependency: None,
                    checked_at,
                    error_message: None,
                };
            }
        }

        RuntimeStatus {
            language_id: adapter.id.to_string(),
            status: RuntimeAvailability::NotInstalled,
            detected_binary: None,
            resolved_path: None,
            version: None,
            custom_path: None,
            missing_dependency: Some(format!("Missing runtime: {}", adapter.binaries.join(" or "))),
            checked_at,
            error_message: None,
        }
    }
}

pub fn user_home_dir() -> Option<PathBuf> {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
}

pub fn extra_toolchain_bin_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Some(home) = user_home_dir() {
        dirs.push(home.join(".codeforge").join("bin"));
        dirs.push(home.join(".cargo").join("bin"));
        dirs.push(home.join("go").join("bin"));
        dirs.push(home.join(".dotnet"));
        dirs.push(home.join(".codeforge").join("toolchains").join("dotnet"));
        dirs.push(home.join(".local").join("share").join("swiftly").join("bin"));
        #[cfg(not(windows))]
        dirs.push(home.join(".local").join("bin"));
        #[cfg(windows)]
        dirs.push(home.join("scoop").join("shims"));
    }
    #[cfg(windows)]
    {
        dirs.push(PathBuf::from("C:\\msys64\\ucrt64\\bin"));
        dirs.push(PathBuf::from("C:\\msys64\\mingw64\\bin"));
        dirs.push(PathBuf::from("C:\\mingw64\\bin"));
        dirs.push(PathBuf::from("C:\\Program Files\\LLVM\\bin"));
        dirs.push(PathBuf::from("C:\\Program Files\\Go\\bin"));
        dirs.push(PathBuf::from("C:\\Program Files\\dotnet"));
        dirs.push(PathBuf::from("C:\\ProgramData\\chocolatey\\bin"));
        if let Some(local_app) = std::env::var_os("LOCALAPPDATA") {
            let py_base = PathBuf::from(local_app).join("Programs").join("Python");
            if let Ok(entries) = std::fs::read_dir(&py_base) {
                for entry in entries.flatten() {
                    let p = entry.path();
                    if p.is_dir() {
                        dirs.push(p);
                    }
                }
            }
        }
    }
    #[cfg(not(windows))]
    {
        dirs.push(PathBuf::from("/opt/homebrew/bin"));
        dirs.push(PathBuf::from("/opt/homebrew/sbin"));
        dirs.push(PathBuf::from("/home/linuxbrew/.linuxbrew/bin"));
        dirs.push(PathBuf::from("/usr/local/go/bin"));
        dirs.push(PathBuf::from("/usr/local/bin"));
        dirs.push(PathBuf::from("/Library/Developer/CommandLineTools/usr/bin"));
        dirs.push(PathBuf::from("/usr/bin"));
        dirs.push(PathBuf::from("/bin"));
        dirs.push(PathBuf::from("/snap/bin"));
    }
    dirs
}

pub fn augmented_path() -> std::ffi::OsString {
    let mut paths: Vec<PathBuf> = extra_toolchain_bin_dirs()
        .into_iter()
        .filter(|d| d.is_dir())
        .collect();
    if let Some(existing) = std::env::var_os("PATH") {
        for p in std::env::split_paths(&existing) {
            if !paths.contains(&p) {
                paths.push(p);
            }
        }
    }
    std::env::join_paths(paths).unwrap_or_default()
}

pub fn dotnet_root() -> Option<PathBuf> {
    if let Some(home) = user_home_dir() {
        let cf = home.join(".codeforge").join("toolchains").join("dotnet");
        if cf.is_dir() {
            return Some(cf);
        }
        let ud = home.join(".dotnet");
        if ud.is_dir() {
            return Some(ud);
        }
    }
    std::env::var_os("DOTNET_ROOT").map(PathBuf::from)
}

fn is_usable_binary(candidate: &Path) -> bool {
    let Ok(meta) = std::fs::metadata(candidate) else {
        return false;
    };
    if !meta.is_file() {
        return false;
    }
    #[cfg(windows)]
    {
        let lower = candidate.to_string_lossy().to_lowercase();
        if meta.len() == 0 && lower.contains("\\windowsapps\\") {
            return false;
        }
    }
    true
}

pub fn find_executable(binary_name: &str) -> Option<PathBuf> {
    #[cfg(windows)]
    let exts = [".exe", ".cmd", ".bat", ""];
    #[cfg(not(windows))]
    let exts = [""];

    for dir in extra_toolchain_bin_dirs() {
        for ext in exts {
            let candidate = dir.join(format!("{}{}", binary_name, ext));
            if is_usable_binary(&candidate) {
                return Some(candidate);
            }
        }
    }

    let path_env = augmented_path();
    if let Ok(all) = which::which_in_all(binary_name, Some(path_env), ".") {
        for candidate in all {
            if is_usable_binary(&candidate) {
                return Some(candidate);
            }
        }
    }
    None
}

fn probe_version(executable: &Path, binary_name: &str) -> Option<String> {
    let args: Vec<&str> = match binary_name {
        "java" | "javac" | "kotlinc" => vec!["-version"],
        "go" | "zig" => vec!["version"],
        _ => vec!["--version"],
    };

    let mut cmd = Command::new(executable);
    cmd.args(&args).env("PATH", augmented_path());
    if let Some(root) = dotnet_root() {
        cmd.env("DOTNET_ROOT", root);
    }

    let output = cmd.output().ok()?;
    let combined = format!(
        "{}\n{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
    combined
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .map(|s| s.chars().take(120).collect())
}
