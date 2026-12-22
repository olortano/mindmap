//! Test-only remote control for `scripts/verify-offline-boot.ts`: one JSON command per line on
//! stdin, one JSON reply per line on stdout. The app quits when stdin closes.

use std::{
    io,
    path::PathBuf,
    sync::{Mutex, MutexGuard, Once, PoisonError},
};

use block2::RcBlock;
use objc2_app_kit::{
    NSApplication, NSBitmapImageFileType, NSBitmapImageRep, NSEvent, NSEventModifierFlags,
    NSEventType, NSImage,
};
use objc2_foundation::{MainThreadMarker, NSDictionary, NSError, NSPoint, NSString};
use objc2_web_kit::WKWebView;
use serde::Deserialize;
use serde_json::{Value, json};
use tauri::{
    AppHandle, LogicalSize, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Wry,
    plugin::{Builder, TauriPlugin},
    webview::PageLoadEvent,
};

#[cfg(not(debug_assertions))]
compile_error!(
    "The `verify` feature runs arbitrary JavaScript and must never ship. Fix: build release binaries without `--features verify`."
);

/// Records everything the page reports as an error, starting before any app code runs.
const RECORD_PAGE_ERRORS: &str = r"
window.__pageErrors = [];
for (const level of ['error', 'warn']) {
  const original = console[level];
  console[level] = (...args) => {
    window.__pageErrors.push(`console.${level}: ${args.map(String).join(' ')}`);
    original.apply(console, args);
  };
}
addEventListener('error', (event) => {
  window.__pageErrors.push(`error: ${event.message || event.target?.src || event.target?.href}`);
}, true);
addEventListener('unhandledrejection', (event) => {
  window.__pageErrors.push(`unhandled rejection: ${event.reason}`);
});
addEventListener('securitypolicyviolation', (event) => {
  // WebKit styles the inside of every <select> it creates, and its own policy check reports that.
  if (event.target?.localName === 'select' && event.effectiveDirective === 'style-src-attr') return;
  window.__pageErrors.push(`CSP blocked ${event.blockedURI} (${event.violatedDirective})`);
});
";

#[derive(Deserialize)]
#[serde(tag = "command", rename_all = "lowercase")]
enum Command {
    /// Replies with the JSON value of a JavaScript expression in the main window.
    Eval { script: String },
    /// Makes the main window's page exactly this large, in logical pixels.
    Resize { width: f64, height: f64 },
    /// Presses and releases the mouse button at a point of the page, through AppKit.
    Click { x: f64, y: f64 },
    /// Presses a key, alone or with Command, through AppKit. `code` is the macOS virtual key code.
    Key {
        text: String,
        code: u16,
        #[serde(default, rename = "mod")]
        with_command: bool,
    },
    /// Decides which file the user "picks" in the next open dialog. Without a path they cancel it.
    Choose { path: Option<PathBuf> },
    /// Hands over a file as if it were dropped on the main window. Replies whether the page waited
    /// for one.
    Drop { path: PathBuf },
    /// Saves the main window's page as a PNG.
    Snapshot { path: PathBuf },
    /// Opens a hidden window on `url` with the main window's network settings.
    Open { url: Url },
}

/// Set by `choose` and used up by the next open dialog.
static CHOSEN_DOCUMENT: Mutex<Option<PathBuf>> = Mutex::new(None);

/// Nobody can click a native file dialog during a check, so the script decides up front what the
/// user "chooses". Without the variable the user cancels.
pub fn chosen_save_path() -> Option<PathBuf> {
    std::env::var_os("MINDMAP_VERIFY_SAVE_PATH").map(PathBuf::from)
}

pub fn chosen_document_path() -> Option<PathBuf> {
    chosen_document().take()
}

fn chosen_document() -> MutexGuard<'static, Option<PathBuf>> {
    CHOSEN_DOCUMENT
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
}

pub fn plugin() -> TauriPlugin<Wry> {
    Builder::new("verify")
        .js_init_script(RECORD_PAGE_ERRORS)
        // wry drops the reply of a script sent before the page has loaded, so commands wait in the
        // stdin pipe until then.
        .on_page_load(|webview, page| {
            static LISTENING: Once = Once::new();
            if webview.label() == "main" && page.event() == PageLoadEvent::Finished {
                let app = webview.app_handle().clone();
                LISTENING.call_once(|| {
                    std::thread::spawn(move || listen(&app));
                });
            }
        })
        .build()
}

fn listen(app: &AppHandle) {
    for line in io::stdin().lines().map_while(Result::ok) {
        if let Err(error) = run(app, &line) {
            reply(json!({ "error": error.to_string() }));
        }
    }
    app.exit(0);
}

fn reply(message: Value) {
    println!("{message}");
}

fn run(app: &AppHandle, line: &str) -> Result<(), Box<dyn std::error::Error>> {
    let window = app
        .get_webview_window("main")
        .ok_or("the main window is closed")?;
    match serde_json::from_str(line)? {
        Command::Eval { script } => window.eval_with_callback(script, |result| {
            reply(json!({ "ok": serde_json::from_str::<Value>(&result).unwrap_or(Value::Null) }));
        })?,
        Command::Resize { width, height } => {
            // macOS keeps a window with a title bar between the menu bar and the Dock, which can be
            // less than the page needs.
            window.set_decorations(false)?;
            window.set_size(LogicalSize::new(width, height))?;
            reply(json!({ "ok": null }));
        }
        Command::Click { x, y } => {
            send_input(&window, move |webview| click(webview, NSPoint::new(x, y)))?;
        }
        Command::Key {
            text,
            code,
            with_command,
        } => send_input(&window, move |webview| {
            press_key(webview, &text, code, with_command)
        })?,
        Command::Choose { path } => {
            *chosen_document() = path;
            reply(json!({ "ok": null }));
        }
        Command::Drop { path } => {
            reply(json!({ "ok": crate::files::receive_drop(app, &[path]) }));
        }
        Command::Snapshot { path } => window.with_webview(move |webview| {
            // SAFETY: on macOS `inner` is the live WKWebView, and this closure runs on the main thread.
            let webview: &WKWebView = unsafe { &*webview.inner().cast() };
            let done = RcBlock::new(move |image: *mut NSImage, error: *mut NSError| {
                // SAFETY: WebKit passes either null or an object that outlives this call.
                let (image, error) = unsafe { (image.as_ref(), error.as_ref()) };
                let saved = match (image.and_then(png), error) {
                    (Some(bytes), _) => std::fs::write(&path, bytes).map_err(|e| e.to_string()),
                    (None, Some(error)) => Err(error.to_string()),
                    (None, None) => Err("WebKit returned no image".into()),
                };
                reply(match saved {
                    Ok(()) => json!({ "ok": path }),
                    Err(error) => json!({ "error": error }),
                });
            });
            // SAFETY: called on the main thread with a block of the documented signature.
            unsafe { webview.takeSnapshotWithConfiguration_completionHandler(None, &done) };
        })?,
        Command::Open { url } => {
            let mut config = app.config().app.windows[0].clone();
            config.label = "canary".into();
            config.url = WebviewUrl::External(url);
            config.visible = false;
            WebviewWindowBuilder::from_config(app, &config)?.build()?;
            reply(json!({ "ok": null }));
        }
    }
    Ok(())
}

fn png(image: &NSImage) -> Option<Vec<u8>> {
    let bitmap = NSBitmapImageRep::imageRepWithData(&*image.TIFFRepresentation()?)?;
    // SAFETY: an empty properties dictionary is valid for every key and value type.
    let data = unsafe {
        bitmap.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new())
    }?;
    Some(data.to_vec())
}

/// Runs `input` on the main thread with the window focused, because the page ignores focus otherwise.
fn send_input(
    window: &WebviewWindow,
    input: impl FnOnce(&WKWebView) -> Option<()> + Send + 'static,
) -> tauri::Result<()> {
    window.set_focus()?;
    window.with_webview(move |webview| {
        // SAFETY: on macOS `inner` is the live WKWebView, and this closure runs on the main thread.
        let webview: &WKWebView = unsafe { &*webview.inner().cast() };
        reply(match input(webview) {
            Some(()) => json!({ "ok": null }),
            None => json!({ "error": "AppKit did not create the input event" }),
        });
    })
}

fn click(webview: &WKWebView, point: NSPoint) -> Option<()> {
    let window = webview.window()?;
    let location = webview.convertPoint_toView(point, None);
    for (kind, pressure) in [
        (NSEventType::LeftMouseDown, 1.0),
        (NSEventType::LeftMouseUp, 0.0),
    ] {
        let event = NSEvent::mouseEventWithType_location_modifierFlags_timestamp_windowNumber_context_eventNumber_clickCount_pressure(
            kind, location, NSEventModifierFlags::empty(), 0.0, window.windowNumber(), None, 0, 1, pressure,
        )?;
        window.sendEvent(&event);
    }
    Some(())
}

fn press_key(webview: &WKWebView, text: &str, code: u16, with_command: bool) -> Option<()> {
    let window = webview.window()?;
    window.makeFirstResponder(Some(webview));
    let text = NSString::from_str(text);
    let modifiers = if with_command {
        NSEventModifierFlags::Command
    } else {
        NSEventModifierFlags::empty()
    };
    let app = NSApplication::sharedApplication(MainThreadMarker::new()?);
    for kind in [NSEventType::KeyDown, NSEventType::KeyUp] {
        let event = NSEvent::keyEventWithType_location_modifierFlags_timestamp_windowNumber_context_characters_charactersIgnoringModifiers_isARepeat_keyCode(
            kind, NSPoint::ZERO, modifiers, 0.0, window.windowNumber(), None, &text, &text, false, code,
        )?;
        // Through the application, so that the menu gets its turn at a Command key first.
        app.sendEvent(&event);
    }
    Some(())
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::*;
    use crate::testing::{call, window_with};

    #[test]
    fn chosen_file_counts_for_one_dialog() {
        let window = window_with(crate::files::plugin());
        let picked = || {
            call(&window, "plugin:files|extract_document", json!({}))
                .recv()
                .unwrap()
        };
        let choose = |path: Value| {
            let line = json!({ "command": "choose", "path": path }).to_string();
            let Command::Choose { path } = serde_json::from_str(&line).unwrap() else {
                panic!("{line} is another command");
            };
            *chosen_document() = path;
        };
        let fixture = |name| format!("{}/tests/fixtures/{name}", env!("CARGO_MANIFEST_DIR"));
        assert_eq!(picked(), Ok(Value::Null));
        for name in ["first.txt", "second.txt"] {
            choose(json!(fixture(name)));
            assert_eq!(picked().unwrap()["name"], name);
            assert_eq!(picked(), Ok(Value::Null));
        }
        choose(json!(fixture("first.txt")));
        choose(Value::Null);
        assert_eq!(picked(), Ok(Value::Null));
    }
}
