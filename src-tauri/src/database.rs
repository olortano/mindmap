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
        Migration {
            version: 7,
            description: "keep knowledge base drafts",
            sql: include_str!("../migrations/0007_kb_drafts.sql"),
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
    use std::collections::BTreeMap;

    use super::*;
    use sqlx::{
        AssertSqlSafe, Connection, SqlSafeStr, SqliteConnection,
        migrate::{MigrateError, Migration as SqlxMigration, Migrator},
        query_scalar, raw_sql,
    };
    use tauri::async_runtime::block_on;

    struct Upgrade {
        version: i64,
        /// In alphabetical order.
        adds: &'static [&'static str],
        /// The last table that the migration creates.
        last: &'static str,
    }

    const UPGRADES: [Upgrade; 2] = [
        Upgrade {
            version: 6,
            adds: &[
                "tutor_messages",
                "tutor_provider",
                "tutor_quiz_questions",
                "tutor_threads",
            ],
            last: "tutor_quiz_questions",
        },
        Upgrade {
            version: 7,
            adds: &["kb_drafts"],
            last: "kb_drafts",
        },
    ];

    /// One row in every table that a version has added, version 5 with all before it. The values are
    /// ones that a careless copy would change.
    const ROWS: [(i64, &str); 3] = [
        (
            5,
            r#"
            INSERT INTO settings VALUES ('language', 'żółć ''"');
            INSERT INTO subjects VALUES ('physics', '{"name": "Fizyka",  "topics": []}');
            INSERT INTO card_progress
                VALUES ('physics', 'topic:waves', 0.1, 3, 1.8138734630502207, 5.3, 1760000000000);
            INSERT INTO exercise_attempts VALUES
                ('physics', 'speed', 1760000000001, 2, -0.30000000000000004, 'm/s', 'wrong-value', 1, 'topic:waves');
            INSERT INTO organizer_entries VALUES
                ('exam-1', NULL, 'exam', '', '2026-02-28', '09:30', 100, 0, 1760000000002);
            INSERT INTO study_checks VALUES ('2026-02-28', 'review:physics');
            "#,
        ),
        (
            6,
            r#"
            INSERT INTO tutor_provider VALUES (1, 'ollama', 'llama3.2:3b', 'http://localhost:11434/v1');
            INSERT INTO tutor_threads VALUES ('thread-1', 'physics', 1760000000003, NULL, NULL);
            INSERT INTO tutor_messages
                VALUES ('thread-1', 1760000000004, 'student', 'question', 'Czym jest "fala"? 🤔');
            INSERT INTO tutor_quiz_questions
                VALUES ('thread-1', 1760000000005, 0, 'wave', '["wave",  "path"]', NULL);
            "#,
        ),
        (
            7,
            r#"
            INSERT INTO kb_drafts
                VALUES ('draft-1', 'physics', 'term', '{"kind":  "term"}', 1760000000006);
            "#,
        ),
    ];

    /// Builds the migrator the way tauri-plugin-sql 2.7.0 does.
    fn migrator() -> Migrator {
        let migrations = migrations()
            .into_iter()
            .map(|migration| {
                SqlxMigration::new(
                    migration.version,
                    migration.description.into(),
                    migration.kind.into(),
                    migration.sql.into_sql_str(),
                    false,
                )
            })
            .collect();
        Migrator::with_migrations(migrations)
    }

    async fn database_of_version(version: i64) -> SqliteConnection {
        let mut database = SqliteConnection::connect("sqlite::memory:").await.unwrap();
        for (filled, rows) in ROWS.into_iter().filter(|(filled, _)| *filled <= version) {
            migrator().run_to(filled, &mut database).await.unwrap();
            raw_sql(rows).execute(&mut database).await.unwrap();
        }
        assert_eq!(applied_version(&mut database).await, version);
        for (name, lines) in contents(&mut database).await {
            let is_table = lines[0].starts_with("CREATE TABLE");
            assert!(!is_table || lines.len() > 1, "{name} has no row");
        }
        database
    }

    async fn texts(database: &mut SqliteConnection, sql: String) -> Vec<String> {
        query_scalar(AssertSqlSafe(sql))
            .fetch_all(database)
            .await
            .unwrap()
    }

    /// The SQL of every table, view and trigger, followed by the rows of a table as SQL literals,
    /// which keep the type and every digit.
    async fn contents(database: &mut SqliteConnection) -> BTreeMap<String, Vec<String>> {
        let mut contents = BTreeMap::new();
        let objects = "SELECT name FROM sqlite_schema WHERE sql IS NOT NULL".to_owned();
        for name in texts(database, objects).await {
            let definition = format!("SELECT sql FROM sqlite_schema WHERE name = '{name}'");
            let mut lines = texts(database, definition).await;
            let literals = format!(
                "SELECT group_concat('quote(' || name || ')', ' || '', '' || ')
                 FROM pragma_table_info('{name}') HAVING count(*) > 0"
            );
            for row in texts(database, literals).await {
                let rows = format!("SELECT {row} FROM {name} ORDER BY 1");
                lines.extend(texts(database, rows).await);
            }
            contents.insert(name, lines);
        }
        contents
    }

    async fn applied_version(database: &mut SqliteConnection) -> i64 {
        query_scalar("SELECT max(version) FROM _sqlx_migrations")
            .fetch_one(database)
            .await
            .unwrap()
    }

    async fn assert_empty_strict_tables(database: &mut SqliteConnection, tables: &[&str]) {
        let strict = "SELECT name FROM pragma_table_list WHERE strict ORDER BY name";
        let strict = texts(database, strict.to_owned()).await;
        for table in tables {
            assert!(strict.iter().any(|name| name == table), "{table}");
            let count = format!("SELECT CAST(count(*) AS TEXT) FROM {table}");
            assert_eq!(texts(database, count).await, ["0"], "{table}");
        }
    }

    #[test]
    fn each_upgrade_adds_its_empty_tables_and_keeps_every_row() {
        block_on(async {
            for Upgrade { version, adds, .. } in UPGRADES {
                let mut database = database_of_version(version - 1).await;
                let mut before = contents(&mut database).await;

                migrator().run_to(version, &mut database).await.unwrap();

                assert_eq!(applied_version(&mut database).await, version);
                assert_empty_strict_tables(&mut database, adds).await;
                let mut after = contents(&mut database).await;
                after.retain(|name, _| !adds.contains(&name.as_str()));
                let applied_before = before.remove("_sqlx_migrations").unwrap();
                let applied_after = after.remove("_sqlx_migrations").unwrap();
                assert_eq!(after, before);
                assert_eq!(applied_after[..applied_before.len()], applied_before);
            }
        });
    }

    #[test]
    fn a_failed_upgrade_leaves_the_version_before_it_untouched_and_can_be_retried() {
        block_on(async {
            for Upgrade {
                version,
                adds,
                last,
            } in UPGRADES
            {
                let mut database = database_of_version(version - 1).await;
                let untouched = contents(&mut database).await;
                let plant = format!("CREATE TABLE {last} (planted TEXT)");
                raw_sql(AssertSqlSafe(plant))
                    .execute(&mut database)
                    .await
                    .unwrap();
                let before = contents(&mut database).await;

                let error = migrator().run(&mut database).await.unwrap_err();

                assert!(
                    matches!(error, MigrateError::ExecuteMigration(_, failed) if failed == version)
                );
                assert!(error.to_string().contains(last));
                assert_eq!(applied_version(&mut database).await, version - 1);
                assert_eq!(contents(&mut database).await, before);

                raw_sql(AssertSqlSafe(format!("DROP TABLE {last}")))
                    .execute(&mut database)
                    .await
                    .unwrap();
                assert_eq!(contents(&mut database).await, untouched);
                migrator().run_to(version, &mut database).await.unwrap();
                assert_eq!(applied_version(&mut database).await, version);
                assert_empty_strict_tables(&mut database, adds).await;
            }
        });
    }

    #[test]
    fn migrating_again_changes_nothing() {
        block_on(async {
            let newest = migrations().last().unwrap().version;
            let mut database = database_of_version(newest).await;
            let before = contents(&mut database).await;
            migrator().run(&mut database).await.unwrap();
            assert_eq!(contents(&mut database).await, before);
        });
    }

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
