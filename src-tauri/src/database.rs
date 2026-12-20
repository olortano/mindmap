use tauri::{Runtime, plugin::TauriPlugin};
use tauri_plugin_sql::{Builder, Migration, MigrationKind};

const DATABASE_URL: &str = "sqlite:mindmap.db";

fn migrations() -> Vec<Migration> {
    vec![Migration {
        version: 1,
        description: "create settings",
        sql: include_str!("../migrations/0001_settings.sql"),
        kind: MigrationKind::Up,
    }]
}

pub fn plugin<R: Runtime>() -> TauriPlugin<R, Option<tauri_plugin_sql::PluginConfig>> {
    Builder::default()
        .add_migrations(DATABASE_URL, migrations())
        .build()
}
