use crate::image_io::{self, Extent, ImageData};
use crate::project::Info;
use anyhow::{bail, Context, Result};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::SystemTime;

const CACHE_BYTES: usize = 512 * 1024 * 1024;

#[derive(Clone, Copy, PartialEq, Eq)]
struct Stamp {
    modified: Option<SystemTime>,
    length: u64,
}

fn stamp(path: &Path) -> Result<Stamp> {
    let meta = fs::metadata(path).with_context(|| format!("Cannot access {}", path.display()))?;
    if !meta.is_file() {
        bail!("Source is not a file: {}", path.display());
    }
    Ok(Stamp {
        modified: meta.modified().ok(),
        length: meta.len(),
    })
}

struct Entry {
    image: Arc<ImageData>,
    stamp: Stamp,
    touched: u64,
    bytes: usize,
}

#[derive(Default)]
struct Cache {
    entries: HashMap<PathBuf, Entry>,
    clock: u64,
}

#[derive(Default, Clone)]
pub struct ImageCache(Arc<Mutex<Cache>>);

impl ImageCache {
    pub fn get(&self, path: &str) -> Result<Arc<ImageData>> {
        let path = Path::new(path);
        let canonical =
            dunce::canonicalize(path).with_context(|| format!("Cannot open {}", path.display()))?;
        let mut cache = self
            .0
            .lock()
            .map_err(|_| anyhow::anyhow!("Image cache unavailable"))?;
        cache.clock += 1;
        let now = cache.clock;
        let mut before = stamp(path)?;
        if let Some(entry) = cache.entries.get_mut(&canonical) {
            if entry.stamp == before {
                entry.touched = now;
                return Ok(Arc::clone(&entry.image));
            }
        }
        let mut image = image_io::decode(path)?;
        let after = stamp(path)?;
        if before != after {
            before = after;
            image = image_io::decode(path)?;
            if before != stamp(path)? {
                bail!("Source is being modified: {}", path.display());
            }
        }
        let image = Arc::new(image);
        let bytes = image.planes.iter().map(|p| p.bytes()).sum();
        cache.entries.insert(
            canonical,
            Entry {
                image: Arc::clone(&image),
                stamp: before,
                touched: now,
                bytes,
            },
        );
        let mut total: usize = cache.entries.values().map(|item| item.bytes).sum();
        while total > CACHE_BYTES && cache.entries.len() > 1 {
            let oldest = cache
                .entries
                .iter()
                .min_by_key(|(_, entry)| entry.touched)
                .map(|(path, _)| path.clone())
                .unwrap();
            total -= cache.entries.remove(&oldest).unwrap().bytes;
        }
        Ok(image)
    }

    pub fn invalidate(&self, path: &Path) {
        if let Ok(mut cache) = self.0.lock() {
            if let Ok(canonical) = dunce::canonicalize(path) {
                cache.entries.remove(&canonical);
            }
            cache.entries.remove(path);
        }
    }

    pub fn proxy(&self, path: &str) -> Result<Vec<u8>> {
        let image = self.get(path)?;
        image_proxy_bytes(&image, Path::new(path))
    }
}

pub fn image_proxy_bytes(image: &ImageData, path: &Path) -> Result<Vec<u8>> {
    let preview = image_io::proxy(image, 1024, true)?;
    let thumbnail = image_io::proxy(image, 96, false)?;
    #[derive(Serialize)]
    struct Header<'a> {
        path: &'a Path,
        info: &'a Info,
        preview: Extent,
        thumbnail: Extent,
        range: [[f32; 2]; 4],
    }
    let header = serde_json::to_vec(&Header {
        path,
        info: &image.info,
        preview: preview.extent,
        thumbnail: thumbnail.extent,
        range: preview.range,
    })?;
    let mut bytes =
        Vec::with_capacity(4 + header.len() + preview.bytes.len() + thumbnail.bytes.len());
    bytes.extend(u32::try_from(header.len())?.to_le_bytes());
    bytes.extend(header);
    bytes.extend(preview.bytes);
    bytes.extend(thumbnail.bytes);
    Ok(bytes)
}

#[derive(Default, Serialize)]
pub struct Scan {
    pub paths: Vec<String>,
    pub errors: Vec<String>,
}

pub fn scan(paths: Vec<String>) -> Scan {
    let mut scan = Scan::default();
    let mut seen_files = HashSet::new();
    let mut seen_dirs = HashSet::new();
    for root in paths {
        let root = PathBuf::from(root);
        let mut stack = vec![(root, true)];
        while let Some((path, explicit)) = stack.pop() {
            let metadata = match fs::metadata(&path) {
                Ok(metadata) => metadata,
                Err(err) => {
                    scan.errors.push(format!("{}: {err}", path.display()));
                    continue;
                }
            };
            let canonical = match dunce::canonicalize(&path) {
                Ok(path) => path,
                Err(err) => {
                    scan.errors.push(format!("{}: {err}", path.display()));
                    continue;
                }
            };
            if metadata.is_file() {
                if image_io::supported(&canonical) {
                    if seen_files.insert(canonical.clone()) {
                        scan.paths.push(canonical.to_string_lossy().into_owned());
                    }
                } else if explicit {
                    scan.errors
                        .push(format!("Unsupported image format: {}", path.display()));
                }
            } else if metadata.is_dir() && seen_dirs.insert(canonical.clone()) {
                let read = match fs::read_dir(&canonical) {
                    Ok(read) => read,
                    Err(err) => {
                        scan.errors.push(format!("{}: {err}", path.display()));
                        continue;
                    }
                };
                let mut children = Vec::new();
                for child in read {
                    match child {
                        Ok(child) if child.file_type().is_ok_and(|kind| !kind.is_symlink()) => {
                            children.push(child.path())
                        }
                        Ok(_) => {}
                        Err(err) => scan.errors.push(format!("{}: {err}", path.display())),
                    }
                }
                children.sort();
                stack.extend(children.into_iter().rev().map(|child| (child, false)));
            }
        }
    }
    scan
}
