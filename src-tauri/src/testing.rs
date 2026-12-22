//! A window of the real configuration and capabilities on the mock runtime, and calls from its page.

use std::sync::mpsc::{Receiver, channel};

use serde_json::Value;
use tauri::{
    WebviewWindow, WebviewWindowBuilder,
    ipc::{CallbackFn, InvokeError, InvokeResponse},
    plugin::Plugin,
    test::{INVOKE_KEY, MockRuntime, mock_builder},
    webview::InvokeRequest,
};

pub fn window_with(plugin: impl Plugin<MockRuntime> + 'static) -> WebviewWindow<MockRuntime> {
    let app = mock_builder()
        .plugin(plugin)
        .build(tauri::generate_context!(test = true))
        .unwrap();
    WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .unwrap()
}

/// Calls `command` as the page does. The reply comes later, so a test can act while the call waits.
pub fn call(
    window: &WebviewWindow<MockRuntime>,
    command: &str,
    arguments: Value,
) -> Receiver<Result<Value, Value>> {
    let request = InvokeRequest {
        cmd: command.to_owned(),
        callback: CallbackFn(0),
        error: CallbackFn(1),
        url: window.url().unwrap(),
        body: arguments.into(),
        headers: Default::default(),
        invoke_key: INVOKE_KEY.to_owned(),
    };
    let (reply, replies) = channel();
    let respond = move |_, _, response, _, _| {
        let result = match response {
            InvokeResponse::Ok(body) => Ok(body.deserialize().unwrap()),
            InvokeResponse::Err(InvokeError(error)) => Err(error),
        };
        reply.send(result).unwrap();
    };
    AsRef::<tauri::Webview<MockRuntime>>::as_ref(window)
        .clone()
        .on_message(request, Box::new(respond));
    replies
}
