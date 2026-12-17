use std::collections::HashMap;
use std::path::Path;
use tokio::process::Command;

/// Allowlisted environment variables safe to forward to sandboxed compiler/runtime subprocesses.
const SAFE_ENV_KEYS: &[&str] = &[
    "PATH",
    "HOME",
    "USERPROFILE",
    "LANG",
    "LC_ALL",
    "TERM",
    "SystemRoot",
    "COMSPEC",
    "WINDIR",
    "PATHEXT",
];

pub fn build_sanitized_env(work_dir: &Path) -> HashMap<String, String> {
    let mut env = HashMap::new();
    for key in SAFE_ENV_KEYS {
        if let Ok(val) = std::env::var(key) {
            env.insert((*key).to_string(), val);
        }
    }
    let aug = crate::runtime_detection::augmented_path();
    env.insert("PATH".to_string(), aug.to_string_lossy().to_string());
    if let Some(root) = crate::runtime_detection::dotnet_root() {
        env.insert("DOTNET_ROOT".to_string(), root.to_string_lossy().to_string());
    }
    let work_str = work_dir.to_string_lossy().to_string();
    env.insert("TMPDIR".to_string(), work_str.clone());
    env.insert("TEMP".to_string(), work_str.clone());
    env.insert("TMP".to_string(), work_str);
    env
}

/// Applies platform-appropriate process isolation and resource limits before spawning.
///
/// - Unix (Linux/macOS): places child into its own process group (`setpgid(0, 0)`) so
///   the entire process tree can be killed cleanly on timeout/stop, and enforces soft/hard
///   CPU and file-size rlimits (`RLIMIT_CPU`, `RLIMIT_FSIZE`).
/// - Windows: creates the process and binds it to a Windows Job Object configured with
///   `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE` and memory/process caps after spawn.
pub fn configure_command_isolation(cmd: &mut Command, work_dir: &Path, timeout_ms: u64) {
    cmd.env_clear();
    cmd.envs(build_sanitized_env(work_dir));
    cmd.current_dir(work_dir);

    #[cfg(unix)]
    {
        let cpu_seconds = ((timeout_ms / 1000).max(2) + 2) as libc::rlim_t;
        let max_file_bytes: libc::rlim_t = 32 * 1024 * 1024; // 32 MB temp write limit
        unsafe {
            cmd.pre_exec(move || {
                // New process group for deterministic tree termination
                libc::setpgid(0, 0);

                let cpu_limit = libc::rlimit {
                    rlim_cur: cpu_seconds,
                    rlim_max: cpu_seconds,
                };
                libc::setrlimit(libc::RLIMIT_CPU, &cpu_limit);

                let fsize_limit = libc::rlimit {
                    rlim_cur: max_file_bytes,
                    rlim_max: max_file_bytes,
                };
                libc::setrlimit(libc::RLIMIT_FSIZE, &fsize_limit);
                Ok(())
            });
        }
    }

    #[cfg(windows)]
    {
        let _ = timeout_ms;
        // CREATE_NEW_PROCESS_GROUP | CREATE_NO_WINDOW
        cmd.creation_flags(0x0000_0200 | 0x0800_0000);
    }
}

#[cfg(windows)]
pub struct WindowsJobGuard {
    handle: windows_sys::Win32::Foundation::HANDLE,
}

#[cfg(windows)]
unsafe impl Send for WindowsJobGuard {}
#[cfg(windows)]
unsafe impl Sync for WindowsJobGuard {}

#[cfg(windows)]
impl WindowsJobGuard {
    pub fn attach(pid: u32, memory_limit_bytes: usize) -> Option<Self> {
        use std::mem::size_of;
        use windows_sys::Win32::Foundation::CloseHandle;
        use windows_sys::Win32::System::JobObjects::{
            AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
            SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
            JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, JOB_OBJECT_LIMIT_PROCESS_MEMORY,
        };
        use windows_sys::Win32::System::Threading::{
            OpenProcess, PROCESS_SET_QUOTA, PROCESS_TERMINATE,
        };

        unsafe {
            let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if job.is_null() {
                return None;
            }
            let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            info.BasicLimitInformation.LimitFlags =
                JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_PROCESS_MEMORY;
            info.ProcessMemoryLimit = memory_limit_bytes;

            let ok = SetInformationJobObject(
                job,
                JobObjectExtendedLimitInformation,
                &info as *const _ as *const _,
                size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            );
            if ok == 0 {
                CloseHandle(job);
                return None;
            }

            let proc_handle = OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, 0, pid);
            if proc_handle.is_null() {
                CloseHandle(job);
                return None;
            }
            let assigned = AssignProcessToJobObject(job, proc_handle);
            CloseHandle(proc_handle);
            if assigned == 0 {
                CloseHandle(job);
                return None;
            }
            Some(Self { handle: job })
        }
    }

    pub fn terminate(&self) {
        use windows_sys::Win32::System::JobObjects::TerminateJobObject;
        unsafe {
            TerminateJobObject(self.handle, 1);
        }
    }
}

#[cfg(windows)]
impl Drop for WindowsJobGuard {
    fn drop(&mut self) {
        use windows_sys::Win32::Foundation::CloseHandle;
        unsafe {
            CloseHandle(self.handle);
        }
    }
}
