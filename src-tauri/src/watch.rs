use crate::assets::ImageCache;
use anyhow::{anyhow, Result};
use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter};

struct Target {
    original: String,
    comparable: String,
}

fn comparable(path: &Path) -> String {
    let path = std::path::absolute(path).unwrap_or_else(|_| path.to_owned());
    let path = path.to_string_lossy().replace('\\', "/");
    if cfg!(windows) {
        path.to_lowercase()
    } else {
        path
    }
}

fn affects(path: &str, changed: &str) -> bool {
    path == changed
        || path
            .strip_prefix(changed)
            .is_some_and(|suffix| suffix.starts_with('/'))
}

struct Watches {
    watcher: RecommendedWatcher,
    dirs: HashMap<PathBuf, RecursiveMode>,
}

#[derive(Clone)]
pub struct SourceWatch {
    inner: Arc<Mutex<Watches>>,
    targets: Arc<Mutex<Vec<Target>>>,
}

impl SourceWatch {
    pub fn new(app: AppHandle, cache: ImageCache) -> Result<Self> {
        let targets = Arc::new(Mutex::new(Vec::<Target>::new()));
        let subscriptions = targets.clone();
        let watcher = notify::recommended_watcher(move |result: notify::Result<Event>| {
            let Ok(event) = result else { return };
            if matches!(event.kind, EventKind::Access(_)) {
                return;
            }
            let changed: Vec<_> = event.paths.iter().map(|path| comparable(path)).collect();
            let paths: Vec<_> = subscriptions
                .lock()
                .map(|items| {
                    items
                        .iter()
                        .filter(|target| {
                            changed
                                .iter()
                                .any(|change| affects(&target.comparable, change))
                        })
                        .map(|target| target.original.clone())
                        .collect()
                })
                .unwrap_or_default();
            for path in paths {
                cache.invalidate(Path::new(&path));
                let _ = app.emit("source-changed", path);
            }
        })?;
        Ok(Self {
            inner: Arc::new(Mutex::new(Watches {
                watcher,
                dirs: HashMap::new(),
            })),
            targets,
        })
    }

    pub fn replace(&self, paths: Vec<String>) -> Result<()> {
        let mut next = HashMap::new();
        let mut targets = Vec::new();
        for original in paths {
            let path = PathBuf::from(&original);
            let Some(parent) = path.parent() else {
                continue;
            };
            let Some(root) = parent.ancestors().find(|ancestor| ancestor.is_dir()) else {
                continue;
            };
            let mode = if root == parent {
                RecursiveMode::NonRecursive
            } else {
                RecursiveMode::Recursive
            };
            next.entry(root.to_owned())
                .and_modify(|previous| {
                    if mode == RecursiveMode::Recursive {
                        *previous = mode;
                    }
                })
                .or_insert(mode);
            targets.push(Target {
                comparable: comparable(&path),
                original,
            });
        }
        let mut inner = self
            .inner
            .lock()
            .map_err(|_| anyhow!("Source watcher is unavailable"))?;
        *self
            .targets
            .lock()
            .map_err(|_| anyhow!("Source watcher is unavailable"))? = targets;
        let old = std::mem::take(&mut inner.dirs);
        for (dir, mode) in &old {
            if next.get(dir) != Some(mode) {
                let _ = inner.watcher.unwatch(dir);
            }
        }
        for (dir, mode) in next {
            if old.get(&dir) != Some(&mode) {
                inner.watcher.watch(&dir, mode)?;
            }
            inner.dirs.insert(dir, mode);
        }
        Ok(())
    }
}
