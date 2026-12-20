//! API keys live in the OS keychain only, under one service name, so the webview can never
//! address another application's credentials.

use keyring::{Entry, Error};
use tauri::{
    AppHandle, Runtime,
    plugin::{Builder, TauriPlugin},
};

pub fn plugin<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("keychain")
        .invoke_handler(tauri::generate_handler![
            read_api_key,
            save_api_key,
            delete_api_key
        ])
        .build()
}

#[tauri::command]
async fn read_api_key<R: Runtime>(
    app: AppHandle<R>,
    provider: String,
) -> Result<Option<String>, String> {
    with_entry(app, provider, read).await
}

#[tauri::command]
async fn save_api_key<R: Runtime>(
    app: AppHandle<R>,
    provider: String,
    api_key: String,
) -> Result<(), String> {
    with_entry(app, provider, move |entry| entry.set_password(&api_key)).await
}

#[tauri::command]
async fn delete_api_key<R: Runtime>(app: AppHandle<R>, provider: String) -> Result<(), String> {
    with_entry(app, provider, delete).await
}

/// Keychain calls can block on an OS permission prompt, so they stay off the async workers.
async fn with_entry<R: Runtime, T: Send + 'static>(
    app: AppHandle<R>,
    provider: String,
    action: impl FnOnce(&Entry) -> keyring::Result<T> + Send + 'static,
) -> Result<T, String> {
    let service = app.config().identifier.clone();
    tauri::async_runtime::spawn_blocking(move || action(&Entry::new(&service, &provider)?))
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| error.to_string())
}

fn read(entry: &Entry) -> keyring::Result<Option<String>> {
    match entry.get_password() {
        Ok(api_key) => Ok(Some(api_key)),
        Err(Error::NoEntry) => Ok(None),
        Err(error) => Err(error),
    }
}

fn delete(entry: &Entry) -> keyring::Result<()> {
    match entry.delete_credential() {
        Err(Error::NoEntry) => Ok(()),
        result => result,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use keyring_core::api::CredentialStoreApi;

    fn mock_entry() -> Entry {
        let store = keyring_core::mock::Store::new().unwrap();
        Entry {
            inner: store.build("mindmap-test", "provider", None).unwrap(),
        }
    }

    #[test]
    fn missing_key_reads_as_none() {
        assert_eq!(read(&mock_entry()).unwrap(), None);
    }

    #[test]
    fn saved_key_reads_back_until_deleted() {
        let entry = mock_entry();
        entry.set_password("sk-test").unwrap();
        assert_eq!(read(&entry).unwrap().as_deref(), Some("sk-test"));
        delete(&entry).unwrap();
        assert_eq!(read(&entry).unwrap(), None);
    }

    #[test]
    fn deleting_a_missing_key_succeeds() {
        delete(&mock_entry()).unwrap();
    }
}
