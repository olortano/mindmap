fn main() {
    let keychain = tauri_build::InlinedPlugin::new().commands(&[
        "read_api_key",
        "save_api_key",
        "delete_api_key",
    ]);
    tauri_build::try_build(tauri_build::Attributes::new().plugin("keychain", keychain))
        .expect("tauri-build failed");
}
