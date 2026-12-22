fn main() {
    let keychain = tauri_build::InlinedPlugin::new().commands(&[
        "get_api_key",
        "set_api_key",
        "delete_api_key",
    ]);
    let files = tauri_build::InlinedPlugin::new().commands(&[
        "save_text_file",
        "extract_document",
        "extract_dropped_document",
    ]);
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .plugin("keychain", keychain)
            .plugin("files", files),
    )
    .expect("tauri-build failed");
}
