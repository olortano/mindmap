mod database;
mod documents;
mod files;
mod keychain;
#[cfg(test)]
mod testing;
#[cfg(all(feature = "verify", target_os = "macos"))]
mod verify;

pub fn run() -> Result<(), tauri::Error> {
    let builder = tauri::Builder::default()
        .plugin(database::plugin())
        .plugin(keychain::plugin())
        .plugin(files::plugin())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_opener::init());
    #[cfg(all(feature = "verify", target_os = "macos"))]
    let builder = builder.plugin(verify::plugin());
    builder.run(tauri::generate_context!())
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};
    use tauri::{
        WebviewWindow,
        ipc::{CallbackFn, InvokeBody},
        test::{INVOKE_KEY, MockRuntime, get_ipc_response},
        webview::InvokeRequest,
    };

    use crate::testing::{call, window_with};

    /// Prepares a request and builds its TLS client, but sends nothing.
    fn prepare_request(window: &WebviewWindow<MockRuntime>, url: &str) -> Result<Value, Value> {
        let config = json!({ "method": "GET", "url": url, "headers": [], "maxRedirections": 0 });
        let request = InvokeRequest {
            cmd: "plugin:http|fetch".to_owned(),
            callback: CallbackFn(0),
            error: CallbackFn(1),
            url: window.url().unwrap(),
            body: InvokeBody::Raw(Vec::new()),
            headers: [(
                "client-config".parse().unwrap(),
                config.to_string().parse().unwrap(),
            )]
            .into_iter()
            .collect(),
            invoke_key: INVOKE_KEY.to_owned(),
        };
        get_ipc_response(window, request).map(|body| body.deserialize().unwrap())
    }

    #[test]
    fn requests_through_rust_reach_only_github() {
        let window = window_with(tauri_plugin_http::init());
        for url in [
            "https://github.com/login/device/code",
            "https://github.com/login/oauth/access_token",
            "https://api.github.com/user",
            "https://api.github.com/repos/olortano/mindmap-kb/git/trees/main?recursive=1",
        ] {
            let response = prepare_request(&window, url);
            assert!(
                response.as_ref().is_ok_and(Value::is_number),
                "{response:?}"
            );
        }
        for url in [
            "http://api.github.com/user",
            "https://github.com/",
            "https://github.com/login/device",
            "https://github.com/login/device/code/more",
            "https://github.com/olortano/mindmap-kb",
            "https://gist.github.com/",
            "https://api.github.com.example.com/user",
            "https://api.github.com:8443/user",
            "https://example.com/https://api.github.com/user",
            "http://localhost:1420/",
            "http://127.0.0.1/",
        ] {
            let refusal = prepare_request(&window, url).unwrap_err().to_string();
            assert!(
                refusal.contains("not allowed on the configured scope"),
                "{refusal}"
            );
        }
    }

    /// An address inside the scope would open a real browser, so only refusals are tested.
    #[test]
    fn other_pages_and_files_do_not_open_outside_the_app() {
        let window = window_with(tauri_plugin_opener::init());
        for url in [
            "http://github.com/login/device",
            "https://github.com/login/device/code",
            "https://github.com/olortano/mindmap-kb",
            "https://github.com/olortano/mindmap/pull/1",
            "https://github.com.example.com/login/device",
            "https://example.com/https://github.com/login/device",
            "file:///etc/hosts",
        ] {
            let reply = call(&window, "plugin:opener|open_url", json!({ "url": url }));
            let refusal = reply.recv().unwrap().unwrap_err().to_string();
            assert!(refusal.contains("Not allowed to open url"), "{refusal}");
        }
        for (command, arguments) in [
            ("open_path", json!({ "path": "/etc/hosts" })),
            ("reveal_item_in_dir", json!({ "paths": ["/etc/hosts"] })),
        ] {
            let reply = call(&window, &format!("plugin:opener|{command}"), arguments);
            let refusal = reply.recv().unwrap().unwrap_err().to_string();
            assert!(refusal.contains("not allowed"), "{refusal}");
        }
    }
}
