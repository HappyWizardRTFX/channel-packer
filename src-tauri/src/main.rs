#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod assets;
mod clipboard;
mod export;
mod image_io;
mod pack;
mod project;
mod spatial;
mod watch;

#[cfg(test)]
mod tests;

use anyhow::Result;
use std::path::{Path, PathBuf};
use tauri::{ipc::Response, path::BaseDirectory, AppHandle, Manager, State};

fn error(err: anyhow::Error) -> String {
    format!("{err:#}")
}

async fn work<T: Send + 'static>(
    task: impl FnOnce() -> Result<T> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(task)
        .await
        .map_err(|err| err.to_string())?
        .map_err(error)
}

#[tauri::command]
async fn scan_images(paths: Vec<String>) -> Result<assets::Scan, String> {
    work(move || Ok(assets::scan(paths))).await
}

#[tauri::command]
async fn image_proxy(
    path: String,
    cache: State<'_, assets::ImageCache>,
) -> Result<Response, String> {
    let cache = cache.inner().clone();
    work(move || cache.proxy(&path).map(Response::new)).await
}

#[tauri::command]
async fn paste_image(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<Response, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("The clipboard did not provide image bytes.".into());
    };
    clipboard::check_size(bytes.len()).map_err(error)?;
    let extension = request.headers().get("x-image-extension")
        .and_then(|value| value.to_str().ok()).unwrap_or_default().to_owned();
    let bytes = bytes.clone();
    let folder = app.path().picture_dir().map_err(|err| err.to_string())?
        .join("Channel Packer").join("Clipboard");
    work(move || {
        let (path, image) = clipboard::store_image(&folder, &bytes, &extension)?;
        assets::image_proxy_bytes(&image, &path).map(Response::new)
    }).await
}

#[tauri::command]
async fn load_project(path: String) -> Result<project::Project, String> {
    work(move || project::load(Path::new(&path))).await
}

#[tauri::command]
async fn project_exists(path: String) -> Result<bool, String> {
    work(move || Ok(Path::new(&path).try_exists()?)).await
}

#[tauri::command]
async fn save_project(path: String, project: project::Project, overwrite: bool) -> Result<(), String> {
    work(move || project::save(Path::new(&path), project, overwrite)).await
}

#[tauri::command]
async fn copy_project(parent: String, name: String, project: project::Project) -> Result<String, String> {
    work(move || {
        project::save_copy(Path::new(&parent), &name, project)
            .map(|path| path.to_string_lossy().into_owned())
    }).await
}

#[tauri::command]
fn demo_project_path(app: AppHandle) -> Result<String, String> {
    let relative = "examples/Rock_01/Rock_01.cpk";
    let bundled = app
        .path()
        .resolve(relative, BaseDirectory::Resource)
        .map_err(|err| err.to_string())?;
    let project = if bundled.is_file() {
        bundled
    } else {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join(relative)
    };
    dunce::canonicalize(project)
        .map(|path| path.to_string_lossy().into_owned())
        .map_err(|err| err.to_string())
}

#[tauri::command]
async fn watch_sources(
    paths: Vec<String>,
    watch: State<'_, watch::SourceWatch>,
) -> Result<(), String> {
    let watch = watch.inner().clone();
    work(move || watch.replace(paths)).await
}

#[tauri::command]
async fn plan_exports(project: project::Project, ids: Vec<String>) -> Result<export::Plan, String> {
    work(move || export::plan(&project, &ids)).await
}

#[tauri::command]
async fn export_outputs(
    project: project::Project,
    ids: Vec<String>,
    approved: Vec<String>,
    force: bool,
    cache: State<'_, assets::ImageCache>,
) -> Result<Vec<export::Report>, String> {
    let cache = cache.inner().clone();
    work(move || export::run(&cache, &project, &ids, &approved, force)).await
}

#[tauri::command]
fn open_output_folder(path: String) -> Result<(), String> {
    let folder = Path::new(&path)
        .parent()
        .filter(|dir| dir.is_dir())
        .ok_or("Export folder is unavailable")?;
    std::process::Command::new("explorer.exe")
        .arg(folder)
        .spawn()
        .map_err(|err| err.to_string())?;
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .manage(assets::ImageCache::default())
        .setup(|app| {
            let cache = app.state::<assets::ImageCache>().inner().clone();
            app.manage(watch::SourceWatch::new(app.handle().clone(), cache)?);
            Ok(())
        })
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            scan_images,
            image_proxy,
            paste_image,
            load_project,
            project_exists,
            save_project,
            copy_project,
            demo_project_path,
            watch_sources,
            plan_exports,
            export_outputs,
            open_output_folder
        ])
        .run(tauri::generate_context!())
        .expect("could not start Channel Packer");
}
