//! Writes a file only where the user pointed the native save dialog, and reads the text of a
//! document only from the file the user picked in the native open dialog or dropped on the main window.
//! The webview never sends or receives a path or the bytes of a file, and holds no dialog, event or
//! file permission of its own.

use std::{
    fs, io,
    path::PathBuf,
    sync::{Mutex, PoisonError},
};

use tauri::{
    AppHandle, DragDropEvent, Manager, RunEvent, Runtime, WindowEvent,
    async_runtime::{Receiver, Sender, channel},
    ipc::Invoke,
    plugin::{Builder, TauriPlugin},
};

use crate::documents::{self, Document, Failure};

pub fn plugin<R: Runtime>() -> TauriPlugin<R> {
    let commands: fn(Invoke<R>) -> bool =
        tauri::generate_handler![save_text_file, extract_document];
    Builder::new("files")
        .setup(|app, _| {
            app.manage(WaitingCall::default());
            Ok(())
        })
        .invoke_handler(move |invoke| match invoke.message.command() {
            "extract_dropped_document" => extract_dropped_document(invoke),
            _ => commands(invoke),
        })
        .on_event(|app, event| {
            if let RunEvent::WindowEvent { label, event, .. } = event {
                on_window_event(app, label, event);
            }
        })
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

/// The `extract_dropped_document` call that waits for a file, if there is one.
#[derive(Default)]
struct WaitingCall(Mutex<Option<Sender<PathBuf>>>);

impl WaitingCall {
    /// Takes the place of an older call, whose receiver then gives `None`.
    fn wait(&self) -> Receiver<PathBuf> {
        let (sender, dropped) = channel(1);
        self.replace(Some(sender));
        dropped
    }

    fn replace(&self, call: Option<Sender<PathBuf>>) -> Option<Sender<PathBuf>> {
        std::mem::replace(
            &mut self.0.lock().unwrap_or_else(PoisonError::into_inner),
            call,
        )
    }
}

/// Resolves to `None` when a newer call takes its place. Not a `#[tauri::command]`, because the body
/// of an async one starts on any worker, and two quick calls could then swap places.
fn extract_dropped_document<R: Runtime>(invoke: Invoke<R>) -> bool {
    let mut dropped = invoke.message.webview_ref().state::<WaitingCall>().wait();
    invoke.resolver.respond_async(async move {
        let Some(path) = dropped.recv().await else {
            return Ok(None);
        };
        let document = tauri::async_runtime::spawn_blocking(move || documents::read(&path))
            .await
            .map_err(|_| Failure::Unreadable)??;
        Ok(Some(document))
    });
    true
}

/// The content of a `WebviewWindow` reports a drop as an event of its window, not of its webview.
fn on_window_event<R: Runtime>(app: &AppHandle<R>, label: &str, event: &WindowEvent) {
    if let ("main", WindowEvent::DragDrop(DragDropEvent::Drop { paths, .. })) = (label, event) {
        receive_drop(app, paths);
    }
}

/// Gives the first file to the waiting call. Returns `false` when there is nothing to give or no
/// call waits, and the drop is then forgotten.
pub fn receive_drop<R: Runtime>(app: &AppHandle<R>, paths: &[PathBuf]) -> bool {
    let Some(path) = paths.first() else {
        return false;
    };
    app.state::<WaitingCall>()
        .replace(None)
        .is_some_and(|call| call.try_send(path.clone()).is_ok())
}

fn write(path: Option<PathBuf>, content: &str) -> io::Result<bool> {
    match path {
        Some(path) => fs::write(path, content).map(|()| true),
        None => Ok(false),
    }
}

#[cfg(test)]
mod tests {
    use std::{path::Path, sync::mpsc::TryRecvError};

    use serde_json::{Value, json};
    use tauri::{PhysicalPosition, WebviewWindow, test::MockRuntime};

    use super::*;
    use crate::testing::{call, window_with};

    const EXTRACT_DROPPED: &str = "plugin:files|extract_dropped_document";

    fn drop_on(window: &WebviewWindow<MockRuntime>, label: &str, paths: &[&Path]) {
        let event = WindowEvent::DragDrop(DragDropEvent::Drop {
            paths: paths.iter().map(|path| path.to_path_buf()).collect(),
            position: PhysicalPosition::new(10.0, 10.0),
        });
        on_window_event(window.app_handle(), label, &event);
    }

    fn fixture(name: &str) -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures")
            .join(name)
    }

    fn document(name: &str) -> Result<Value, Value> {
        let page = json!({ "number": 1, "text": format!("Text of {name}") });
        Ok(json!({ "name": name, "format": "text", "pages": [page] }))
    }

    #[test]
    fn waiting_call_gets_the_first_dropped_file_without_its_path() {
        let window = window_with(plugin());
        let reply = call(&window, EXTRACT_DROPPED, json!({}));
        drop_on(
            &window,
            "main",
            &[&fixture("first.txt"), &fixture("second.txt")],
        );
        assert_eq!(reply.recv().unwrap(), document("first.txt"));
    }

    #[test]
    fn newer_call_takes_the_place_of_an_older_one() {
        let window = window_with(plugin());
        let older = call(&window, EXTRACT_DROPPED, json!({}));
        let newer = call(&window, EXTRACT_DROPPED, json!({}));
        assert_eq!(older.recv().unwrap(), Ok(Value::Null));
        drop_on(&window, "main", &[&fixture("second.txt")]);
        assert_eq!(newer.recv().unwrap(), document("second.txt"));
    }

    #[test]
    fn drop_without_a_waiting_call_is_forgotten() {
        let window = window_with(plugin());
        let path = fixture("first.txt");
        drop_on(&window, "main", &[&path]);
        let reply = call(&window, EXTRACT_DROPPED, json!({}));
        drop_on(&window, "main", &[]);
        drop_on(&window, "canary", &[&path]);
        assert_eq!(reply.try_recv(), Err(TryRecvError::Empty));
        drop_on(&window, "main", &[&fixture("second.txt")]);
        assert_eq!(reply.recv().unwrap(), document("second.txt"));
    }

    #[test]
    fn dropped_file_is_refused_with_the_reasons_of_a_picked_one() {
        let window = window_with(plugin());
        for (path, code) in [
            (fixture("../../Cargo.toml"), "unsupported-format"),
            (fixture(""), "unsupported-format"),
            (fixture("missing.pdf"), "unreadable"),
        ] {
            let reply = call(&window, EXTRACT_DROPPED, json!({}));
            drop_on(&window, "main", &[&path]);
            assert_eq!(
                reply.recv().unwrap(),
                Err(json!({ "code": code, "limit": null }))
            );
        }
    }

    #[test]
    fn page_learns_nothing_about_a_drop_from_tauri_itself() {
        let window = window_with(plugin());
        for event in [
            "tauri://drag-enter",
            "tauri://drag-over",
            "tauri://drag-drop",
        ] {
            for target in [
                json!({ "kind": "Any" }),
                json!({ "kind": "Webview", "label": "main" }),
            ] {
                let arguments = json!({ "event": event, "target": target, "handler": 0 });
                let reply = call(&window, "plugin:event|listen", arguments);
                let refusal = reply.recv().unwrap().unwrap_err().to_string();
                assert!(refusal.contains("event.listen not allowed"), "{refusal}");
            }
        }
        // Without this the fs plugin lets the page read and write every file that is dropped.
        let fs_plugin = &window.config().plugins.0["fs"];
        assert_eq!(fs_plugin["scopeDroppedPaths"], json!(false));
    }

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
