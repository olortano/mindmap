//! Writes a file only where the user pointed the native save dialog, and reads the text of a
//! document only from the file the user picked in the native open dialog. The webview never sends or
//! receives a path or the bytes of a file, and holds no dialog or file permission of its own.

use std::{fs, io, path::PathBuf};

use tauri::{
    AppHandle, Runtime,
    plugin::{Builder, TauriPlugin},
};

use crate::documents::{self, Document, Failure};

pub fn plugin<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("files")
        .invoke_handler(tauri::generate_handler![save_text_file, extract_document])
        .build()
}

/// Resolves to `false` when the user cancels. The dialog blocks until then, so it stays off the
/// main thread and the async workers.
#[tauri::command]
async fn save_text_file<R: Runtime>(
    app: AppHandle<R>,
    suggested_name: String,
    content: String,
) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = choose_path(&app, suggested_name)?;
        write(path, &content).map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(not(all(feature = "verify", target_os = "macos")))]
fn choose_path<R: Runtime>(
    app: &AppHandle<R>,
    suggested_name: String,
) -> Result<Option<PathBuf>, String> {
    use tauri_plugin_dialog::DialogExt;

    app.dialog()
        .file()
        .add_filter("JSON", &["json"])
        .set_file_name(suggested_name)
        .blocking_save_file()
        .map(|path| path.into_path().map_err(|error| error.to_string()))
        .transpose()
}

#[cfg(all(feature = "verify", target_os = "macos"))]
fn choose_path<R: Runtime>(_: &AppHandle<R>, _: String) -> Result<Option<PathBuf>, String> {
    Ok(crate::verify::chosen_save_path())
}

/// Resolves to `None` when the user cancels. Off the main thread for the same reason as above.
#[tauri::command]
async fn extract_document<R: Runtime>(app: AppHandle<R>) -> Result<Option<Document>, Failure> {
    tauri::async_runtime::spawn_blocking(move || {
        choose_document(&app)?
            .map(|path| documents::read(&path))
            .transpose()
    })
    .await
    .map_err(|_| Failure::Unreadable)?
}

#[cfg(not(all(feature = "verify", target_os = "macos")))]
fn choose_document<R: Runtime>(app: &AppHandle<R>) -> Result<Option<PathBuf>, Failure> {
    use tauri_plugin_dialog::DialogExt;

    app.dialog()
        .file()
        .add_filter("PDF, PPTX, MD, TXT", &["pdf", "pptx", "md", "txt"])
        .blocking_pick_file()
        .map(|path| path.into_path().map_err(|_| Failure::Unreadable))
        .transpose()
}

#[cfg(all(feature = "verify", target_os = "macos"))]
fn choose_document<R: Runtime>(_: &AppHandle<R>) -> Result<Option<PathBuf>, Failure> {
    Ok(crate::verify::chosen_document_path())
}

fn write(path: Option<PathBuf>, content: &str) -> io::Result<bool> {
    match path {
        Some(path) => fs::write(path, content).map(|()| true),
        None => Ok(false),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cancelling_writes_nothing() {
        assert!(!write(None, "{}").unwrap());
    }

    #[test]
    fn chosen_file_holds_the_content() {
        let path = std::env::temp_dir().join(format!("mindmap-save-{}.json", std::process::id()));
        assert!(write(Some(path.clone()), "{\"text\":\"żółć\"}").unwrap());
        assert_eq!(fs::read_to_string(&path).unwrap(), "{\"text\":\"żółć\"}");
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn write_errors_are_returned() {
        let folder = std::env::temp_dir();
        assert!(write(Some(folder), "{}").is_err());
    }
}
