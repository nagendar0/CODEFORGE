use crate::adapters::find_adapter;
use crate::runtime_detection::{find_executable, RuntimeDetector};
use crate::types::{RuntimeAvailability, RuntimeInstallResult};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::process::Command;

async fn run_cmd(cmd: &str, args: &[&str]) -> (Option<i32>, String) {
    let output = Command::new(cmd)
        .args(args)
        .env("DEBIAN_FRONTEND", "noninteractive")
        .output()
        .await;

    match output {
        Ok(out) => {
            let text = format!(
                "{}\n{}",
                String::from_utf8_lossy(&out.stdout),
                String::from_utf8_lossy(&out.stderr)
            )
            .trim()
            .to_string();
            (out.status.code(), text)
        }
        Err(e) => (Some(1), e.to_string()),
    }
}

pub async fn install_runtime_native(
    language_id: &str,
    detector: Arc<RuntimeDetector>,
    custom_paths: &HashMap<String, String>,
) -> Result<RuntimeInstallResult, String> {
    let adapter = find_adapter(language_id)
        .ok_or_else(|| format!("Unsupported language identifier: {}", language_id))?;

    let current = detector.detect_one(adapter, custom_paths, true);
    if current.status == RuntimeAvailability::Ready || current.status == RuntimeAvailability::Installed {
        return Ok(RuntimeInstallResult {
            language_id: language_id.to_string(),
            success: true,
            already_installed: true,
            method: "already-installed".to_string(),
            logs: format!(
                "{} is already installed ({}).",
                adapter.name,
                current
                    .version
                    .clone()
                    .or_else(|| current.resolved_path.clone())
                    .unwrap_or_default()
            ),
            error_message: None,
            runtime: current,
        });
    }

    let mut logs = Vec::new();
    let (method, err_msg) = install_via_os_package_manager(language_id, &mut logs).await;
    let refreshed = detector.detect_one(adapter, custom_paths, true);
    let verified = refreshed.status == RuntimeAvailability::Ready
        || refreshed.status == RuntimeAvailability::Installed;
    let combined_logs = logs.into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join("\n");

    if err_msg.is_none() && verified {
        return Ok(RuntimeInstallResult {
            language_id: language_id.to_string(),
            success: true,
            already_installed: false,
            method,
            logs: if combined_logs.is_empty() {
                format!("Installed {}", adapter.name)
            } else {
                combined_logs
            },
            error_message: None,
            runtime: refreshed,
        });
    }

    Ok(RuntimeInstallResult {
        language_id: language_id.to_string(),
        success: false,
        already_installed: false,
        method,
        logs: combined_logs,
        error_message: err_msg.or(refreshed.missing_dependency.clone()).or_else(|| {
            Some(format!("Installer finished, but {} binary was not detected.", adapter.name))
        }),
        runtime: refreshed,
    })
}

async fn install_via_os_package_manager(
    language_id: &str,
    logs: &mut Vec<String>,
) -> (String, Option<String>) {
    #[cfg(target_os = "linux")]
    {
        if find_executable("apt-get").is_some() {
            let pkgs: Option<&[&str]> = match language_id {
                "c" => Some(&["gcc"]),
                "cpp" => Some(&["g++"]),
                "rust" => Some(&["rustc", "cargo"]),
                "go" => Some(&["golang-go"]),
                "python" => Some(&["python3"]),
                "java" => Some(&["default-jdk"]),
                "php" => Some(&["php-cli"]),
                "ruby" => Some(&["ruby-full"]),
                _ => None,
            };
            if let Some(pkg_list) = pkgs {
                let mut args = vec!["install", "-y"];
                args.extend_from_slice(pkg_list);
                let (code, out) = run_cmd("apt-get", &args).await;
                logs.push(out);
                return (
                    format!("apt-get ({})", pkg_list.join(" ")),
                    if code == Some(0) {
                        None
                    } else {
                        Some(format!("apt-get install failed (exit {:?})", code))
                    },
                );
            }
        }
        if find_executable("dnf").is_some() {
            let pkgs: Option<&[&str]> = match language_id {
                "c" => Some(&["gcc"]),
                "cpp" => Some(&["gcc-c++"]),
                "rust" => Some(&["rust", "cargo"]),
                "go" => Some(&["golang"]),
                "zig" => Some(&["zig"]),
                "python" => Some(&["python3"]),
                "java" => Some(&["java-21-openjdk-devel"]),
                "php" => Some(&["php-cli"]),
                "ruby" => Some(&["ruby"]),
                _ => None,
            };
            if let Some(pkg_list) = pkgs {
                let mut args = vec!["install", "-y"];
                args.extend_from_slice(pkg_list);
                let (code, out) = run_cmd("dnf", &args).await;
                logs.push(out);
                return (
                    format!("dnf ({})", pkg_list.join(" ")),
                    if code == Some(0) {
                        None
                    } else {
                        Some(format!("dnf install failed (exit {:?})", code))
                    },
                );
            }
        }
        return (
            "linux-pkg".to_string(),
            Some("Automatic installation for this toolchain is handled via the local Node server or distro package manager.".to_string()),
        );
    }

    #[cfg(target_os = "macos")]
    {
        if find_executable("brew").is_none() {
            return (
                "homebrew".to_string(),
                Some("Homebrew (brew) is required for one-click installation on macOS.".to_string()),
            );
        }
        let args: Option<&[&str]> = match language_id {
            "c" | "cpp" => Some(&["install", "gcc"]),
            "rust" => Some(&["install", "rust"]),
            "go" => Some(&["install", "go"]),
            "zig" => Some(&["install", "zig"]),
            "python" => Some(&["install", "python"]),
            "java" => Some(&["install", "openjdk"]),
            "csharp" => Some(&["install", "--cask", "dotnet-sdk"]),
            "php" => Some(&["install", "php"]),
            "ruby" => Some(&["install", "ruby"]),
            "kotlin" => Some(&["install", "kotlin"]),
            "swift" => Some(&["install", "swift"]),
            "dart" => Some(&["install", "dart-lang/dart/dart"]),
            _ => None,
        };
        if let Some(brew_args) = args {
            let (code, out) = run_cmd("brew", brew_args).await;
            logs.push(out);
            return (
                format!("brew {}", brew_args.join(" ")),
                if code == Some(0) {
                    None
                } else {
                    Some(format!("Homebrew install failed (exit {:?})", code))
                },
            );
        }
        return ("homebrew".to_string(), Some("Unsupported language".to_string()));
    }

    #[cfg(target_os = "windows")]
    {
        if find_executable("winget").is_some() {
            let pkg_id = match language_id {
                "c" | "cpp" => Some("LLVM.LLVM"),
                "rust" => Some("Rustlang.Rustup"),
                "go" => Some("GoLang.Go"),
                "zig" => Some("zig.zig"),
                "python" => Some("Python.Python.3.12"),
                "java" => Some("EclipseAdoptium.Temurin.21.JDK"),
                "csharp" => Some("Microsoft.DotNet.SDK.8"),
                "php" => Some("PHP.PHP"),
                "ruby" => Some("RubyInstallerTeam.Ruby.3.3"),
                "kotlin" => Some("JetBrains.Kotlin"),
                "dart" => Some("Google.DartSDK"),
                "swift" => Some("Swift.Toolchain"),
                _ => None,
            };
            if let Some(id) = pkg_id {
                let (code, out) = run_cmd(
                    "winget",
                    &[
                        "install",
                        "--id",
                        id,
                        "-e",
                        "--accept-package-agreements",
                        "--accept-source-agreements",
                    ],
                )
                .await;
                logs.push(out);
                return (
                    format!("winget ({})", id),
                    if code == Some(0) {
                        None
                    } else {
                        Some(format!("winget install failed (exit {:?})", code))
                    },
                );
            }
        }
        return (
            "windows-pkg".to_string(),
            Some("No winget package manager detected on Windows.".to_string()),
        );
    }
}
