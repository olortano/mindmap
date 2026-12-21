//! API keys and the GitHub token live in the OS keychain only, under one service name, so the webview
//! can never address another application's credentials.

use std::sync::Arc;

use keyring::{Entry, Error};
use serde::Serialize;
use tauri::{
    AppHandle, Manager, Runtime,
    plugin::{Builder, TauriPlugin},
};

const CLOUD_PROVIDERS: [&str; 5] = ["openai", "xai", "anthropic", "gemini", "openrouter"];

/// `ACCOUNT` in `src/secrets/github-token.ts`.
const GITHUB: &str = "github";

/// Windows Credential Manager holds 2560 bytes and stores text as UTF-16.
const MAX_KEY_LENGTH: usize = 1024;

type OpenEntry = dyn Fn(&str, &str) -> keyring::Result<Entry> + Send + Sync;

struct Keychain(Arc<OpenEntry>);

/// All that the webview learns about a failure. The text of a keyring error can hold the stored
/// bytes, so it is dropped here.
#[derive(Serialize)]
#[serde(rename_all = "kebab-case")]
enum KeychainError {
    InvalidAccount,
    InvalidKey,
    Locked,
    Unavailable,
    Failed,
}

impl From<Error> for KeychainError {
    fn from(error: Error) -> Self {
        match error {
            Error::NoStorageAccess(_) => Self::Locked,
            Error::NoDefaultStore => Self::Unavailable,
            _ => Self::Failed,
        }
    }
}

pub fn plugin<R: Runtime>() -> TauriPlugin<R> {
    plugin_with(Entry::new)
}

/// `open` runs on the first command, not at startup, so an app without a key never touches the
/// keychain.
fn plugin_with<R: Runtime>(
    open: impl Fn(&str, &str) -> keyring::Result<Entry> + Send + Sync + 'static,
) -> TauriPlugin<R> {
    Builder::new("keychain")
        .invoke_handler(tauri::generate_handler![
            get_api_key,
            set_api_key,
            delete_api_key
        ])
        .setup(|app, _| {
            app.manage(Keychain(Arc::new(open)));
            Ok(())
        })
        .build()
}

#[tauri::command]
async fn get_api_key<R: Runtime>(
    app: AppHandle<R>,
    account: String,
) -> Result<Option<String>, KeychainError> {
    with_entry(app, account, |entry| match entry.get_password() {
        Err(Error::NoEntry) => Ok(None),
        result => result.map(Some),
    })
    .await
}

#[tauri::command]
async fn set_api_key<R: Runtime>(
    app: AppHandle<R>,
    account: String,
    api_key: String,
) -> Result<(), KeychainError> {
    if !is_api_key(&api_key) {
        return Err(KeychainError::InvalidKey);
    }
    with_entry(app, account, move |entry| entry.set_password(&api_key)).await
}

#[tauri::command]
async fn delete_api_key<R: Runtime>(
    app: AppHandle<R>,
    account: String,
) -> Result<(), KeychainError> {
    with_entry(app, account, |entry| match entry.delete_credential() {
        Err(Error::NoEntry) => Ok(()),
        result => result,
    })
    .await
}

/// Keychain calls can block on an OS permission prompt, so they stay off the async workers.
async fn with_entry<R: Runtime, T: Send + 'static>(
    app: AppHandle<R>,
    account: String,
    action: impl FnOnce(&Entry) -> keyring::Result<T> + Send + 'static,
) -> Result<T, KeychainError> {
    if !is_account(&account) {
        return Err(KeychainError::InvalidAccount);
    }
    let service = app.config().identifier.clone();
    let open = app.state::<Keychain>().0.clone();
    tauri::async_runtime::spawn_blocking(move || action(&open(&service, &account)?))
        .await
        .map_err(|_| KeychainError::Failed)?
        .map_err(KeychainError::from)
}

fn is_api_key(text: &str) -> bool {
    (1..=MAX_KEY_LENGTH).contains(&text.len()) && text.bytes().all(|byte| byte.is_ascii_graphic())
}

/// Accepts what `keyAccountOf` in `src/domain/tutor/provider.ts` returns and the account of the
/// GitHub token, and nothing else.
fn is_account(text: &str) -> bool {
    match text.strip_prefix("custom:") {
        Some(origin) => is_origin(origin),
        None => text == GITHUB || CLOUD_PROVIDERS.contains(&text),
    }
}

/// Plain HTTP stays on this computer.
fn is_origin(text: &str) -> bool {
    let Some((scheme, address)) = text.split_once("://") else {
        return false;
    };
    let (host, has_valid_port) = match address.split_once(':') {
        Some((host, port)) => (host, is_port(port)),
        None => (address, true),
    };
    has_valid_port
        && match scheme {
            "https" => host.split('.').all(is_host_label),
            "http" => matches!(host, "localhost" | "127.0.0.1"),
            _ => false,
        }
}

fn is_port(text: &str) -> bool {
    (1..=5).contains(&text.len()) && text.bytes().all(|byte| byte.is_ascii_digit())
}

fn is_host_label(text: &str) -> bool {
    !text.is_empty()
        && text
            .bytes()
            .all(|byte| matches!(byte, b'a'..=b'z' | b'0'..=b'9' | b'-'))
}

#[cfg(test)]
mod tests {
    use super::*;
    use keyring_core::{api::CredentialStoreApi, mock};
    use serde_json::{Value, json};
    use tauri::{
        App, WebviewWindow, WebviewWindowBuilder,
        ipc::CallbackFn,
        test::{INVOKE_KEY, MockRuntime, get_ipc_response, mock_builder},
        webview::InvokeRequest,
    };

    const SENTINEL: &str = "sk-sentinel-4f9a1c7e";

    /// The app with its real capabilities, and a keychain in memory instead of the one of the OS.
    struct TestApp {
        app: App<MockRuntime>,
        window: WebviewWindow<MockRuntime>,
        store: Arc<mock::Store>,
    }

    impl TestApp {
        fn new() -> Self {
            let store = mock::Store::new().unwrap();
            let opened = store.clone();
            let app = app_with(move |service, account| {
                let inner = opened.build(service, account, None)?;
                Ok(Entry { inner })
            });
            let window = window(&app, "main");
            Self { app, window, store }
        }

        fn get(&self, account: &str) -> Result<Value, Value> {
            invoke(&self.window, "get_api_key", json!({ "account": account }))
        }

        fn set(&self, account: &str, api_key: &str) -> Result<Value, Value> {
            let arguments = json!({ "account": account, "apiKey": api_key });
            invoke(&self.window, "set_api_key", arguments)
        }

        fn delete(&self, account: &str) -> Result<Value, Value> {
            invoke(
                &self.window,
                "delete_api_key",
                json!({ "account": account }),
            )
        }

        fn fail_next_call(&self, account: &str, error: Error) {
            let service = &self.app.config().identifier;
            let entry = self.store.build(service, account, None).unwrap();
            let credential: &mock::Cred = entry.as_any().downcast_ref().unwrap();
            credential.set_error(error);
        }

        fn opened_entries(&self) -> usize {
            self.store.search(&Default::default()).unwrap().len()
        }
    }

    fn app_with(
        open: impl Fn(&str, &str) -> keyring::Result<Entry> + Send + Sync + 'static,
    ) -> App<MockRuntime> {
        mock_builder()
            .plugin(plugin_with(open))
            .build(tauri::generate_context!(test = true))
            .unwrap()
    }

    fn window(app: &App<MockRuntime>, label: &str) -> WebviewWindow<MockRuntime> {
        WebviewWindowBuilder::new(app, label, Default::default())
            .build()
            .unwrap()
    }

    fn invoke(
        window: &WebviewWindow<MockRuntime>,
        command: &str,
        arguments: Value,
    ) -> Result<Value, Value> {
        let request = InvokeRequest {
            cmd: format!("plugin:keychain|{command}"),
            callback: CallbackFn(0),
            error: CallbackFn(1),
            url: window.url().unwrap(),
            body: arguments.into(),
            headers: Default::default(),
            invoke_key: INVOKE_KEY.to_owned(),
        };
        get_ipc_response(window, request).map(|body| body.deserialize().unwrap())
    }

    /// Every keyring error that can hold text or bytes holds the sentinel.
    fn keyring_errors() -> Vec<(Error, &'static str)> {
        let text = || SENTINEL.to_owned();
        let bytes = || SENTINEL.as_bytes().to_vec();
        let entry = mock::Store::new()
            .unwrap()
            .build(SENTINEL, SENTINEL, None)
            .unwrap();
        entry.set_password(SENTINEL).unwrap();
        vec![
            (Error::NoStorageAccess(text().into()), "locked"),
            (Error::NoDefaultStore, "unavailable"),
            (Error::PlatformFailure(text().into()), "failed"),
            (Error::BadEncoding(bytes()), "failed"),
            (Error::BadDataFormat(bytes(), text().into()), "failed"),
            (Error::BadStoreFormat(text()), "failed"),
            (Error::TooLong(text(), 1), "failed"),
            (Error::Invalid(text(), text()), "failed"),
            (Error::Ambiguous(vec![entry]), "failed"),
            (Error::NotSupportedByStore(text()), "failed"),
        ]
    }

    #[test]
    fn key_can_be_saved_replaced_and_deleted() {
        let app = TestApp::new();
        assert_eq!(app.get("openai"), Ok(Value::Null));
        assert_eq!(app.set("openai", SENTINEL), Ok(Value::Null));
        assert_eq!(app.get("openai"), Ok(json!(SENTINEL)));
        assert_eq!(app.set("openai", "sk-second"), Ok(Value::Null));
        assert_eq!(app.get("openai"), Ok(json!("sk-second")));
        assert_eq!(app.delete("openai"), Ok(Value::Null));
        assert_eq!(app.get("openai"), Ok(Value::Null));
        assert_eq!(app.delete("openai"), Ok(Value::Null));
    }

    #[test]
    fn every_account_has_its_own_key() {
        let accounts = [
            "openai",
            "xai",
            "anthropic",
            "gemini",
            "openrouter",
            "github",
            "custom:https://llm.example.com",
            "custom:https://llm.example.com:8443",
            "custom:https://localhost",
            "custom:http://localhost",
            "custom:http://localhost:8080",
            "custom:http://127.0.0.1:8080",
        ];
        let app = TestApp::new();
        for account in accounts {
            assert_eq!(app.get(account), Ok(Value::Null), "{account}");
            assert_eq!(
                app.set(account, &format!("key-of-{account}")),
                Ok(Value::Null)
            );
        }
        for account in accounts {
            assert_eq!(app.get(account), Ok(json!(format!("key-of-{account}"))));
        }
        for (index, account) in accounts.iter().enumerate() {
            assert_eq!(app.delete(account), Ok(Value::Null));
            assert_eq!(app.get(account), Ok(Value::Null), "{account}");
            for other in &accounts[index + 1..] {
                assert_eq!(app.get(other), Ok(json!(format!("key-of-{other}"))));
            }
        }
    }

    #[test]
    fn unknown_accounts_are_refused() {
        let app = TestApp::new();
        for account in [
            "",
            " openai",
            "OpenAI",
            "ollama",
            "lm-studio",
            "GitHub",
            "github ",
            "github.com",
            "github:olortano",
            "custom:github",
            "custom",
            "custom:",
            "custom:openai",
            "custom:https://",
            "custom:https://llm.example.com/",
            "custom:https://llm.example.com/v1",
            "custom:https://llm.example.com?key=1",
            "custom:https://llm.example.com#key",
            "custom:https://user@llm.example.com",
            "custom:https://user:password@llm.example.com",
            "custom:https://LLM.example.com",
            "custom:https://llm..example.com",
            "custom:https://llm.example.com\n",
            "custom:https://żółć.example.com",
            "custom:https://llm.example.com:",
            "custom:https://llm.example.com:+80",
            "custom:https://llm.example.com:123456",
            "custom:https://llm.example.com:80:80",
            "custom:http://llm.example.com",
            "custom:http://localhost.example.com",
            "custom:http://127.0.0.1.example.com",
            "custom:http://127.0.0.2",
            "custom:http://localhost@example.com",
            "custom:ftp://localhost",
            SENTINEL,
        ] {
            let refused = Err(json!("invalid-account"));
            assert_eq!(app.get(account), refused, "{account}");
            assert_eq!(app.set(account, SENTINEL), refused, "{account}");
            assert_eq!(app.delete(account), refused, "{account}");
        }
        assert_eq!(app.opened_entries(), 0);
    }

    #[test]
    fn malformed_keys_are_refused() {
        let app = TestApp::new();
        for api_key in [
            String::new(),
            " ".to_owned(),
            format!(" {SENTINEL}"),
            format!("{SENTINEL}\n"),
            format!("{SENTINEL}\r\nX-Header: 1"),
            format!("{SENTINEL} {SENTINEL}"),
            format!("{SENTINEL}\t"),
            format!("{SENTINEL}\0"),
            format!("{SENTINEL}\u{7f}"),
            format!("{SENTINEL}ż"),
            format!("{SENTINEL}\u{a0}"),
            "k".repeat(MAX_KEY_LENGTH + 1),
        ] {
            let refused = Err(json!("invalid-key"));
            assert_eq!(app.set("openai", &api_key), refused, "{api_key:?}");
        }
        assert_eq!(app.opened_entries(), 0);
    }

    #[test]
    fn longest_key_fits() {
        let app = TestApp::new();
        let longest = "~".repeat(MAX_KEY_LENGTH);
        assert_eq!(app.set("openai", &longest), Ok(Value::Null));
        assert_eq!(app.get("openai"), Ok(json!(longest)));
    }

    #[test]
    fn keyring_errors_cross_the_bridge_as_a_code_only() {
        let app = TestApp::new();
        for (error, code) in keyring_errors() {
            app.fail_next_call("openai", error);
            assert_eq!(app.get("openai"), Err(json!(code)));
        }
        for (error, code) in keyring_errors() {
            app.fail_next_call("openai", error);
            assert_eq!(app.set("openai", SENTINEL), Err(json!(code)));
        }
        for (error, code) in keyring_errors() {
            app.fail_next_call("openai", error);
            assert_eq!(app.delete("openai"), Err(json!(code)));
        }
        assert_eq!(app.get("openai"), Ok(Value::Null));
    }

    #[test]
    fn missing_or_crashing_keychain_is_reported_as_a_code() {
        let without_store = app_with(|_, _| Err(Error::NoDefaultStore));
        let crashing = app_with(|_, _| panic!("planted crash"));
        for (app, code) in [(without_store, "unavailable"), (crashing, "failed")] {
            let response = invoke(
                &window(&app, "main"),
                "get_api_key",
                json!({ "account": "openai" }),
            );
            assert_eq!(response, Err(json!(code)));
        }
    }

    #[test]
    fn keychain_stays_closed_until_a_key_is_needed() {
        let app = TestApp::new();
        assert_eq!(app.opened_entries(), 0);
        app.get("openai").unwrap();
        assert_eq!(app.opened_entries(), 1);
    }

    #[test]
    fn only_the_main_window_reaches_the_keychain() {
        let app = TestApp::new();
        app.set("openai", SENTINEL).unwrap();
        let other = window(&app.app, "other");
        let response = invoke(&other, "get_api_key", json!({ "account": "openai" }));
        let refusal = response.unwrap_err().to_string();
        assert!(refusal.contains("not allowed"), "{refusal}");
        assert!(!refusal.contains(SENTINEL));
    }
}
