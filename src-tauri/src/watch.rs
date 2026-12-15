use crate::files;
use notify::{Event, RecommendedWatcher, RecursiveMode, Watcher};
use std::{
    path::PathBuf,
    sync::{mpsc, Mutex},
    time::Duration,
};
use tauri::{AppHandle, Emitter, State};

#[derive(Default)]
pub struct Watches {
    file: Mutex<Option<RecommendedWatcher>>,
    folder: Mutex<Option<RecommendedWatcher>>,
}

#[tauri::command]
pub fn watch(
    app: AppHandle,
    watches: State<'_, Watches>,
    path: Option<PathBuf>,
    folder: bool,
    large: bool,
) -> Result<bool, String> {
    let slot = if folder {
        &watches.folder
    } else {
        &watches.file
    };
    let mut current = slot.lock().map_err(|e| e.to_string())?;
    *current = None;
    let Some(path) = path else { return Ok(false) };
    let target = if folder {
        Some(path.as_path())
    } else {
        path.parent()
    };
    let Some(parent) = target else {
        return Ok(false);
    };
    let (sender, receiver) = mpsc::sync_channel(1);
    let watched = path.clone();
    // Observe the directory so that atomic file replacements keep triggering events.
    let mut watcher = notify::recommended_watcher(move |event: notify::Result<Event>| {
        let changed = match event {
            Ok(ev) => !ev.kind.is_access() && (folder || ev.paths.contains(&watched)),
            Err(_) => folder, // Recheck the root if the watcher lost access.
        };
        if changed {
            let _ = sender.try_send(());
        }
    })
    .map_err(|e| e.to_string())?;
    let mode = if folder && !large {
        RecursiveMode::Recursive
    } else {
        RecursiveMode::NonRecursive
    };
    watcher.watch(parent, mode).map_err(|e| e.to_string())?;
    *current = Some(watcher);
    std::thread::spawn(move || {
        let path = path.to_string_lossy();
        while receiver.recv().is_ok() {
            let delay = Duration::from_millis(if folder { 450 } else { 180 });
            loop {
                match receiver.recv_timeout(delay) {
                    Ok(()) => continue,
                    Err(mpsc::RecvTimeoutError::Timeout) => break,
                    Err(mpsc::RecvTimeoutError::Disconnected) => return,
                }
            }
            if folder {
                let mut result = files::read_folder_tree(&path);
                if result["ok"] == true {
                    result["shallow"] = result["isLargeWorkspace"].clone();
                } else {
                    result["folderPath"] = serde_json::Value::String(path.to_string());
                }
                let _ = app.emit_to("main", "folder-changed", result);
            } else {
                let result = files::read_file(&path);
                if result["ok"] == true {
                    let _ = app.emit_to("main", "file-changed", result);
                }
            }
        }
    });
    Ok(true)
}
