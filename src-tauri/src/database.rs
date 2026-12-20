use tauri::{Runtime, plugin::TauriPlugin};
use tauri_plugin_sql::{Builder, Migration, MigrationKind};

const DATABASE_URL: &str = "sqlite:mindmap.db";

fn migrations() -> Vec<Migration> {
    vec![
        Migration {
            version: 1,
            description: "create settings",
            sql: include_str!("../migrations/0001_settings.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 2,
            description: "create subjects and topic progress",
            sql: include_str!("../migrations/0002_study.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 3,
            description: "keep progress per card",
            sql: include_str!("../migrations/0003_card_progress.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 4,
            description: "keep answers to exercises",
            sql: include_str!("../migrations/0004_exercise_attempts.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 5,
            description: "keep the organizer",
            sql: include_str!("../migrations/0005_organizer.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 6,
            description: "keep tutor conversations",
            sql: include_str!("../migrations/0006_tutor.sql"),
            kind: MigrationKind::Up,
        },
    ]
}

pub fn plugin<R: Runtime>() -> TauriPlugin<R, Option<tauri_plugin_sql::PluginConfig>> {
    Builder::default()
        .add_migrations(DATABASE_URL, migrations())
        .build()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The TypeScript tests run every file in `migrations/`, so the app has to run the same ones.
    #[test]
    fn registers_every_migration_file_in_order() {
        let folder = concat!(env!("CARGO_MANIFEST_DIR"), "/migrations");
        let mut files: Vec<_> = std::fs::read_dir(folder)
            .unwrap()
            .map(|entry| entry.unwrap().path())
            .collect();
        files.sort();
        let on_disk: Vec<_> = (1..)
            .zip(&files)
            .map(|(version, path)| (version, std::fs::read_to_string(path).unwrap()))
            .collect();
        let registered: Vec<_> = migrations()
            .iter()
            .map(|migration| (migration.version, migration.sql.to_owned()))
            .collect();
        assert_eq!(registered, on_disk);
    }

    /// The SQL plugin parses bound values with serde_json, so study progress depends on this.
    #[test]
    fn numbers_from_the_ui_keep_every_digit() {
        let mastery = "1.8138734630502207";
        let value: serde_json::Value = serde_json::from_str(mastery).unwrap();
        assert_eq!(value.to_string(), mastery);
    }
}
