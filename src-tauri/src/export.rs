use crate::{
    assets::ImageCache,
    image_io, pack,
    project::{Node, Output, Project},
};
use anyhow::{bail, Context, Result};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::Write;
use std::path::{Component, Path, PathBuf};

struct Job<'a> {
    output: &'a Output,
    destinations: Vec<PathBuf>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Plan {
    pub existing: Vec<String>,
    pub overwrites_source: bool,
}

#[derive(Serialize)]
pub struct Report {
    pub path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

fn valid_name(name: &str) -> bool {
    if name.is_empty()
        || name.trim() != name
        || name.ends_with('.')
        || name
            .chars()
            .any(|c| c.is_control() || r#"<>:"/\|?*"#.contains(c))
    {
        return false;
    }
    let head = name.split('.').next().unwrap_or("").to_ascii_uppercase();
    !(matches!(
        head.as_str(),
        "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
    ) || ((head.starts_with("COM") || head.starts_with("LPT"))
        && matches!(
            &head[3..],
            "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
        )))
}

fn folder(value: &str) -> Result<PathBuf> {
    let path = Path::new(value.trim());
    if !path.is_absolute() {
        bail!("Choose an absolute export folder: {value}");
    }
    let mut normalized = PathBuf::new();
    for component in path.components() {
        match component {
            Component::ParentDir => {
                normalized.pop();
            }
            Component::CurDir => {}
            _ => normalized.push(component.as_os_str()),
        }
    }
    for ancestor in normalized.ancestors() {
        if let Ok(canonical) = dunce::canonicalize(ancestor) {
            if !canonical.is_dir() {
                bail!("Not a folder: {}", canonical.display());
            }
            let suffix = normalized.strip_prefix(ancestor)?;
            return Ok(canonical.join(suffix));
        }
    }
    Ok(normalized)
}

fn key(path: &Path) -> String {
    let path = path.to_string_lossy().replace('\\', "/");
    if cfg!(windows) {
        path.to_lowercase()
    } else {
        path
    }
}

fn jobs<'a>(project: &'a Project, ids: &[String]) -> Result<Vec<Job<'a>>> {
    if ids.is_empty() {
        bail!("Select an Output node to export");
    }
    project.ordered_nodes()?;
    let mut jobs = Vec::new();
    let mut destinations = HashSet::new();
    for id in ids {
        let output = project
            .outputs
            .iter()
            .find(|node| node.id == *id)
            .context("Unknown output")?;
        if !valid_name(&output.name) {
            bail!("Invalid Windows file name: {}", output.name);
        }
        let name = format!("{}.{}", output.name, output.export.format.extension());
        let target = folder(&output.export.save_dir)
            .with_context(|| format!("{} · Save to", output.name))?
            .join(&name);
        let mut paths = vec![target];
        if output.export.also_copy {
            paths.push(
                folder(&output.export.copy_dir)
                    .with_context(|| format!("{} · Also save a copy to", output.name))?
                    .join(&name),
            );
        }
        for path in &paths {
            if !destinations.insert(key(path)) {
                bail!("Multiple destinations refer to {}", path.display());
            }
            if path.is_dir() {
                bail!("Export destination is a folder: {}", path.display());
            }
        }
        jobs.push(Job {
            output,
            destinations: paths,
        });
    }
    Ok(jobs)
}

pub fn plan(project: &Project, ids: &[String]) -> Result<Plan> {
    let mut existing = Vec::new();
    let mut destinations = HashSet::new();
    let mut filenames = HashSet::new();
    for job in jobs(project, ids)? {
        for destination in &job.destinations {
            if destination.try_exists()? {
                existing.push(destination.to_string_lossy().into_owned());
                destinations.insert(key(destination));
                if let Some(name) = destination.file_name() {
                    filenames.insert(key(Path::new(name)));
                }
            }
        }
    }
    // Even when routine replacements are automatic, ask before overwriting an
    // imported texture. Avoid opening unrelated files on removable or network drives.
    let overwrites_source = !existing.is_empty()
        && project
            .nodes
            .iter()
            .filter_map(|node| match node {
                Node::Image { path, .. } => Some(path),
                _ => None,
            })
            .chain(project.library.iter())
            .any(|path| {
                let path = Path::new(path);
                path.file_name()
                    .is_some_and(|name| filenames.contains(&key(Path::new(name))))
                    && (destinations.contains(&key(path))
                        || dunce::canonicalize(path)
                            .is_ok_and(|resolved| destinations.contains(&key(&resolved))))
            });
    Ok(Plan {
        existing,
        overwrites_source,
    })
}

fn write(destination: &Path, bytes: &[u8], overwrite: bool) -> Result<()> {
    let parent = destination.parent().context("Destination has no folder")?;
    fs::create_dir_all(parent)?;
    let mut file = tempfile::NamedTempFile::new_in(parent)?;
    file.write_all(bytes)?;
    file.as_file().sync_all()?;
    if overwrite {
        file.persist(destination)?;
    } else {
        file.persist_noclobber(destination).with_context(|| {
            format!(
                "Destination appeared during export: {}",
                destination.display()
            )
        })?;
    }
    Ok(())
}

pub fn run(
    cache: &ImageCache,
    project: &Project,
    ids: &[String],
    approved: &[String],
) -> Result<Vec<Report>> {
    let jobs = jobs(project, ids)?;
    let approved: HashSet<_> = approved.iter().map(|path| key(Path::new(path))).collect();
    let order = project.ordered_nodes()?;
    let sources: HashSet<_> = jobs
        .iter()
        .flat_map(|job| pack::source_paths(&order, job.output))
        .collect();
    // Batch outputs can overwrite a connected source, so snapshot each input before the first write.
    let sources: HashMap<_, _> = sources
        .into_iter()
        .map(|path| (path, cache.get(path).map_err(|err| format!("{err:#}"))))
        .collect();
    let mut reports = Vec::new();
    for job in jobs {
        let output = job.output;
        let settings = &output.export;
        let bytes = pack::pack(project, output, |path| {
            sources
                .get(path)
                .context("Source was not prepared")?
                .as_ref()
                .cloned()
                .map_err(|err| anyhow::anyhow!("{err}"))
        })
        .and_then(|packed| {
            image_io::encode(
                settings.format,
                settings.bit_depth,
                settings.jpg_quality,
                !settings.straight_alpha,
                packed.extent,
                &packed.pixels,
            )
        });
        let bytes = match bytes {
            Ok(bytes) => bytes,
            Err(err) => {
                reports.push(Report {
                    path: job.destinations[0].to_string_lossy().into_owned(),
                    error: Some(format!("{err:#}")),
                });
                continue;
            }
        };
        for destination in job.destinations {
            let overwrite = approved.contains(&key(&destination));
            let result = write(&destination, &bytes, overwrite);
            let error = result.err().map(|err| format!("{err:#}"));
            let failed = error.is_some();
            reports.push(Report {
                path: destination.to_string_lossy().into_owned(),
                error,
            });
            if failed {
                break;
            }
        }
    }
    Ok(reports)
}
