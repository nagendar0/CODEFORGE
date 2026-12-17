use crate::sandbox::configure_command_isolation;
use std::collections::HashMap;
use std::path::Path;
use std::process::Stdio;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::process::Command;
use tokio::sync::{watch, Mutex};

const MAX_OUTPUT_BYTES: usize = 256 * 1024;

#[derive(Debug, Clone)]
pub struct SubprocessOutcome {
    pub stdout: String,
    pub stderr: String,
    pub exit_code: Option<i32>,
    pub timed_out: bool,
    pub terminated: bool,
    pub truncated: bool,
    pub duration_ms: u64,
}

#[derive(Default)]
pub struct JobRegistry {
    active: Mutex<HashMap<String, watch::Sender<bool>>>,
}

impl JobRegistry {
    pub async fn register(&self, job_id: &str) -> watch::Receiver<bool> {
        let (tx, rx) = watch::channel(false);
        self.active.lock().await.insert(job_id.to_string(), tx);
        rx
    }

    pub async fn unregister(&self, job_id: &str) {
        self.active.lock().await.remove(job_id);
    }

    pub async fn stop(&self, job_id: &str) -> bool {
        if let Some(tx) = self.active.lock().await.get(job_id) {
            let _ = tx.send(true);
            return true;
        }
        false
    }
}

async fn read_capped<R: tokio::io::AsyncRead + Unpin>(
    mut reader: R,
    cap: usize,
) -> (String, bool) {
    let mut buf = Vec::new();
    let mut chunk = [0u8; 4096];
    let mut truncated = false;
    loop {
        match reader.read(&mut chunk).await {
            Ok(0) => break,
            Ok(n) => {
                if buf.len() < cap {
                    let take = (cap - buf.len()).min(n);
                    buf.extend_from_slice(&chunk[..take]);
                    if take < n {
                        truncated = true;
                    }
                } else {
                    truncated = true;
                }
            }
            Err(_) => break,
        }
    }
    (String::from_utf8_lossy(&buf).to_string(), truncated)
}

pub async fn run_sandboxed_subprocess(
    registry: Arc<JobRegistry>,
    job_id: &str,
    program: &str,
    args: &[String],
    work_dir: &Path,
    stdin_data: &str,
    timeout_ms: u64,
) -> Result<SubprocessOutcome, String> {
    let started = Instant::now();
    let mut cmd = Command::new(program);
    cmd.args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    configure_command_isolation(&mut cmd, work_dir, timeout_ms);

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed to spawn '{}': {}", program, e))?;

    let pid = child.id();

    #[cfg(windows)]
    let job_guard = pid.and_then(|p| crate::sandbox::WindowsJobGuard::attach(p, 512 * 1024 * 1024));

    if let Some(mut stdin) = child.stdin.take() {
        if !stdin_data.is_empty() {
            let _ = stdin.write_all(stdin_data.as_bytes()).await;
        }
        let _ = stdin.shutdown().await;
    }

    let stdout_pipe = child.stdout.take().expect("stdout piped");
    let stderr_pipe = child.stderr.take().expect("stderr piped");
    let stdout_task = tokio::spawn(read_capped(stdout_pipe, MAX_OUTPUT_BYTES));
    let stderr_task = tokio::spawn(read_capped(stderr_pipe, MAX_OUTPUT_BYTES));

    let mut cancel_rx = registry.register(job_id).await;
    let mut timed_out = false;
    let mut terminated = false;

    let status = tokio::select! {
        res = child.wait() => res.map_err(|e| e.to_string())?,
        _ = tokio::time::sleep(Duration::from_millis(timeout_ms)) => {
            timed_out = true;
            kill_process_tree(pid, &mut child).await;
            #[cfg(windows)]
            if let Some(ref guard) = job_guard {
                guard.terminate();
            }
            child.wait().await.map_err(|e| e.to_string())?
        }
        _ = cancel_rx.changed() => {
            terminated = true;
            kill_process_tree(pid, &mut child).await;
            #[cfg(windows)]
            if let Some(ref guard) = job_guard {
                guard.terminate();
            }
            child.wait().await.map_err(|e| e.to_string())?
        }
    };

    registry.unregister(job_id).await;

    let (stdout, out_trunc) = stdout_task.await.unwrap_or_default();
    let (stderr, err_trunc) = stderr_task.await.unwrap_or_default();

    Ok(SubprocessOutcome {
        stdout,
        stderr,
        exit_code: status.code(),
        timed_out,
        terminated,
        truncated: out_trunc || err_trunc,
        duration_ms: started.elapsed().as_millis() as u64,
    })
}

async fn kill_process_tree(pid: Option<u32>, child: &mut tokio::process::Child) {
    #[cfg(unix)]
    if let Some(p) = pid {
        unsafe {
            libc::kill(-(p as i32), libc::SIGKILL);
        }
    }
    let _ = child.kill().await;
}
