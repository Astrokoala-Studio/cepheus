//! A bounded worker for applications that call the runtime from an async host.
use super::{ModelError, ModelResult, ModelRuntime};
use serde_json::Value;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, mpsc};
use std::thread;
use std::time::{Duration, Instant};
use tokio::sync::oneshot;

const MAX_PENDING: usize = 16;
const IDLE: Duration = Duration::from_secs(60);

struct Request {
    root: PathBuf,
    project: String,
    method: String,
    input: Value,
    reply: oneshot::Sender<ModelResult<Value>>,
}

pub struct ModelWorker {
    sender: Option<mpsc::Sender<Request>>,
    closed: Arc<AtomicBool>,
    pending: Arc<AtomicUsize>,
    thread: Option<thread::JoinHandle<()>>,
}

fn unavailable() -> ModelError {
    ModelError::new("MODEL_UNAVAILABLE", "Worker is closed.")
}

impl ModelWorker {
    pub fn new() -> std::io::Result<Self> {
        let (sender, receiver) = mpsc::channel();
        let closed = Arc::new(AtomicBool::new(false));
        let pending = Arc::new(AtomicUsize::new(0));
        let worker_closed = Arc::clone(&closed);
        let worker_pending = Arc::clone(&pending);
        let thread = thread::Builder::new()
            .name("cepheus-model".into())
            .spawn(move || {
                serve(receiver, &worker_closed, &worker_pending);
            })?;
        Ok(Self {
            sender: Some(sender),
            closed,
            pending,
            thread: Some(thread),
        })
    }

    /// Submit from a Tokio runtime. Calls run serially on the worker thread.
    pub async fn call(
        &self,
        root: impl Into<PathBuf>,
        project: &str,
        method: &str,
        input: Value,
    ) -> ModelResult<Value> {
        let sender = self.sender.as_ref().ok_or_else(unavailable)?;
        self.pending
            .fetch_update(Ordering::AcqRel, Ordering::Acquire, |count| {
                (count < MAX_PENDING).then_some(count + 1)
            })
            .map_err(|_| ModelError::new("MODEL_BUSY", "Too many queued model requests."))?;
        let (reply, response) = oneshot::channel();
        let request = Request {
            root: root.into(),
            project: project.into(),
            method: method.into(),
            input,
            reply,
        };
        if sender.send(request).is_err() {
            self.pending.fetch_sub(1, Ordering::AcqRel);
            return Err(unavailable());
        }
        tokio::time::timeout(Duration::from_secs(30), response)
            .await
            .map_err(|_| ModelError::new("MODEL_TIMEOUT", "Worker request timed out."))?
            .map_err(|_| unavailable())?
    }

    pub fn close(&mut self) {
        self.closed.store(true, Ordering::Release);
        self.sender.take();
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

impl Drop for ModelWorker {
    fn drop(&mut self) {
        self.close();
    }
}

fn serve(receiver: mpsc::Receiver<Request>, closed: &AtomicBool, pending: &AtomicUsize) {
    let mut active: Option<((PathBuf, String), ModelRuntime)> = None;
    let mut last_call = Instant::now();
    loop {
        let request = if let Some((_, runtime)) = &mut active {
            match receiver.recv_timeout(Duration::from_millis(100)) {
                Ok(request) => request,
                Err(mpsc::RecvTimeoutError::Disconnected) => break,
                Err(mpsc::RecvTimeoutError::Timeout) => {
                    if last_call.elapsed() >= IDLE {
                        active = None;
                    } else {
                        runtime.poll_watcher();
                    }
                    continue;
                }
            }
        } else {
            match receiver.recv() {
                Ok(request) => request,
                Err(_) => break,
            }
        };
        let Request {
            root,
            project,
            method,
            input,
            reply,
        } = request;
        let result = if closed.load(Ordering::Acquire) || reply.is_closed() {
            Err(unavailable())
        } else {
            let key = (root, project);
            (|| {
                if active.as_ref().is_none_or(|(current, _)| current != &key) {
                    let mut runtime = ModelRuntime::with_prefix(key.0.clone(), key.1.clone());
                    runtime.start_watching()?;
                    active = Some((key, runtime));
                }
                active.as_mut().unwrap().1.run(&method, input)
            })()
        };
        last_call = Instant::now();
        pending.fetch_sub(1, Ordering::AcqRel);
        let _ = reply.send(result);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[tokio::test]
    async fn writes_to_the_project_with_namespaced_sources() {
        let root = tempfile::tempdir().unwrap();
        let source = root.path().join("facts.cep");
        std::fs::write(&source, "Thing A\n  value: 1\n").unwrap();
        let mut worker = ModelWorker::new().unwrap();
        let update = json!({"target":"A","set":{"value":2}});
        let mut preview = update.clone();
        preview["preview"] = json!(true);
        let planned = worker
            .call(root.path(), "workspace", "model_update", preview)
            .await
            .unwrap();
        assert_eq!(planned["source"], "workspace/facts.cep");
        let mut commit = update;
        commit["expectedSourceHash"] = planned["sourceHash"].clone();
        let result = worker
            .call(root.path(), "workspace", "model_update", commit)
            .await
            .unwrap();
        assert_eq!(result["changed"], true);
        assert_eq!(
            std::fs::read_to_string(source).unwrap(),
            "Thing A\n  value: 2\n"
        );
        worker.close();
        assert_eq!(
            worker
                .call(root.path(), "workspace", "model_status", json!({}))
                .await
                .unwrap_err()
                .code,
            "MODEL_UNAVAILABLE"
        );
    }
}
