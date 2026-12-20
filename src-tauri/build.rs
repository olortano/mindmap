fn main() {
    let keychain = tauri_build::InlinedPlugin::new().commands(&[
        "read_api_key",
        "save_api_key",
        "delete_api_key",
    ]);
    let files = tauri_build::InlinedPlugin::new().commands(&["save_text_file"]);
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .plugin("keychain", keychain)
            .plugin("files", files),
    )
    .expect("tauri-build failed");
}
