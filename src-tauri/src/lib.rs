mod database;
mod files;
mod keychain;
#[cfg(all(feature = "verify", target_os = "macos"))]
mod verify;

pub fn run() -> Result<(), tauri::Error> {
    let builder = tauri::Builder::default()
        .plugin(database::plugin())
        .plugin(keychain::plugin())
        .plugin(files::plugin())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init());
    #[cfg(all(feature = "verify", target_os = "macos"))]
    let builder = builder.plugin(verify::plugin());
    builder.run(tauri::generate_context!())
}
