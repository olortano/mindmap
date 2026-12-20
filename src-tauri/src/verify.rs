//! Test-only remote control for `scripts/verify-offline-boot.ts`: one JSON command per line on
//! stdin, one JSON reply per line on stdout. The app quits when stdin closes.

use std::{io, path::PathBuf, sync::Once};

use block2::RcBlock;
use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSImage};
use objc2_foundation::{NSDictionary, NSError};
use objc2_web_kit::WKWebView;
use serde::Deserialize;
use serde_json::{Value, json};
use tauri::{
    AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder, Wry,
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
  window.__pageErrors.push(`CSP blocked ${event.blockedURI} (${event.violatedDirective})`);
});
";

#[derive(Deserialize)]
#[serde(tag = "command", rename_all = "lowercase")]
enum Command {
    /// Replies with the JSON value of a JavaScript expression in the main window.
    Eval { script: String },
    /// Saves the main window's page as a PNG.
    Snapshot { path: PathBuf },
    /// Opens a hidden window on `url` with the main window's network settings.
    Open { url: Url },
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
