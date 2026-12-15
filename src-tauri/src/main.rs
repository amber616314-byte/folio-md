#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod assets;
mod commands;
mod export;
mod files;
mod searches;
mod watch;

use tauri::{Emitter, Manager};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

fn launch_path(args: impl Iterator<Item = String>, cwd: &str) -> Option<String> {
    args.skip(1)
        .filter(|arg| !arg.starts_with('-'))
        .map(|arg| std::path::Path::new(cwd).join(arg))
        .find(|path| path.exists())
        .map(|path| path.to_string_lossy().into_owned())
}

#[tauri::command]
fn initial_path() -> Option<String> {
    launch_path(
        std::env::args(),
        &std::env::current_dir().ok()?.to_string_lossy(),
    )
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
                if let Some(path) = launch_path(args.into_iter(), &cwd) {
                    let _ = window.emit("open-path", path);
                }
            }
        }))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(watch::Watches::default())
        .manage(searches::Searches::default())
        .register_asynchronous_uri_scheme_protocol("folio-file", |_, request, responder| {
            tauri::async_runtime::spawn_blocking(move || {
                responder.respond(commands::media(request.uri().query().unwrap_or_default()));
            });
        })
        .setup(|app| {
            assets::setup(app)?;
            if let Err(err) = app
                .global_shortcut()
                .on_shortcut("Alt+Shift+P", |app, _, event| {
                    if event.state() == ShortcutState::Pressed {
                        assets::toggle_pin(app);
                    }
                })
            {
                eprintln!("Alt+Shift+P: {err}");
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                window
                    .state::<searches::Searches>()
                    .cancel(window.label(), None);
                if window.label() == "main" {
                    if let Some(pin) = window.get_webview_window("pin") {
                        let _ = pin.destroy();
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            initial_path,
            commands::document,
            commands::open_attachment,
            watch::watch,
            export::export_document,
            assets::list_themes,
            assets::install_theme,
            assets::remove_theme,
            assets::save_image_asset,
            assets::pin_board,
        ])
        .run(tauri::generate_context!())
        .expect("Folio failed to start");
}
