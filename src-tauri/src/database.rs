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
        Migration {
            version: 8,
            description: "keep study sets from course material",
            sql: include_str!("../migrations/0008_study_sets.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 9,
            description: "keep the study set in progress",
            sql: include_str!("../migrations/0009_intake_draft.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 10,
            description: "keep topics with their files and maps",
            sql: include_str!("../migrations/0010_course_topics.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 11,
            description: "store finished open-ended tests",
            sql: include_str!("../migrations/0011_open_tests.sql"),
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
        adds: &'static [&'static str],
        /// The views and triggers that it adds.
        helpers: &'static [&'static str],
        last: &'static str,
    }

    const UPGRADES: [Upgrade; 6] = [
        Upgrade {
            version: 6,
            adds: &[
                "tutor_messages",
                "tutor_provider",
                "tutor_quiz_questions",
                "tutor_threads",
            ],
            helpers: &[],
            last: "tutor_quiz_questions",
        },
        Upgrade {
            version: 7,
            adds: &["kb_drafts"],
            helpers: &[],
            last: "kb_drafts",
        },
        Upgrade {
            version: 8,
            adds: &[
                "kb_exercises",
                "kb_flashcards",
                "kb_subjects",
                "kb_terms",
                "kb_topics",
            ],
            helpers: &["applied_study_sets", "apply_study_set"],
            last: "applied_study_sets",
        },
        Upgrade {
            version: 9,
            adds: &["intake_draft"],
            helpers: &[],
            last: "intake_draft",
        },
        Upgrade {
            version: 10,
            adds: &["course_topics", "topic_files", "topic_maps"],
            helpers: &[],
            last: "topic_maps",
        },
        Upgrade {
            version: 11,
            adds: &["open_test_answers", "open_tests"],
            helpers: &["finished_open_tests", "save_open_test"],
            last: "finished_open_tests",
        },
    ];

    /// One row in every table that a version has added, version 5 with all before it. The values are
    /// ones that a careless copy would change.
    const ROWS: [(i64, &str); 7] = [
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
        (
            8,
            r#"
            INSERT INTO applied_study_sets VALUES (
                '{"id": "optics", "topics": [{"id": "lens"}], "glossary": [{"id": "focus"}],
                  "exercises": [{"id": "power", "topicId": "lens"}]}',
                '[{"id": "c1", "topicId": "lens", "question": {"pl": "Czym jest ½ \"soczewki\"?", "en": "?"},
                   "answer": {"pl": "!", "en": "!"}, "sourceRef": {"type": "own-words"}}]',
                1760000000007
            );
            "#,
        ),
        (
            9,
            r#"
            INSERT INTO intake_draft VALUES
                (1, '{"subject":  {"title": {"pl": "Żółć ½", "en": ""}}}', '["raz  dwa"]', NULL, 1760000000008);
            "#,
        ),
        (
            10,
            r#"
            INSERT INTO course_topics
                VALUES ('topic-1', 'physics', 'Wykład 3', 'Ruch ½ "jednostajny"', 0, 1760000000009);
            INSERT INTO topic_files VALUES
                ('topic-1', 'żółć 1.pdf', 'pdf', '[{"number":  1, "text": "s = v · t"}]', 1760000000010);
            INSERT INTO topic_maps VALUES
                ('topic-1', 'device', '[{"name":  "żółć 1.pdf"}]', '{"id":  "topic-1"}', '[]', 1760000000011);
            "#,
        ),
        (
            11,
            r#"
            INSERT INTO finished_open_tests VALUES
                ('test-1', 'physics', 'pl', 'model', 1760000000012, 1760000000013, '[
                  {"question": {"about": "Ruch ½", "text": "Czym jest \"ruch\"?", "reference": "Zmianą położenia.",
                    "terms": ["położenie"]}, "text": "", "grade": {"by": "self", "verdict": "partial"}},
                  {"question": {"about": "Siła", "text": "Co robi siła?", "reference": "Zmienia ruch.", "terms": []},
                    "text": "Żółć 🤔", "grade": {"by": "model", "score": 72, "right": ["Ruch"], "missing": []}}]');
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
            for Upgrade {
                version,
                adds,
                helpers,
                ..
            } in UPGRADES
            {
                let mut database = database_of_version(version - 1).await;
                let mut before = contents(&mut database).await;

                migrator().run_to(version, &mut database).await.unwrap();

                assert_eq!(applied_version(&mut database).await, version);
                assert_empty_strict_tables(&mut database, adds).await;
                let mut after = contents(&mut database).await;
                for name in adds.iter().chain(helpers) {
                    assert!(after.remove(*name).is_some(), "{name}");
                }
                let applied_before = before.remove("_sqlx_migrations").unwrap();
                let applied_after = after.remove("_sqlx_migrations").unwrap();
                assert_eq!(after, before);
                // Sorted as text, so version 10 comes before version 2.
                let kept: Vec<_> = applied_after
                    .into_iter()
                    .filter(|line| applied_before.contains(line))
                    .collect();
                assert_eq!(kept, applied_before);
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
                ..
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

    /// Needs foreign keys, which the app's connections and this one have on by default.
    #[test]
    fn applying_a_study_set_again_replaces_all_of_it() {
        block_on(async {
            let mut database = database_of_version(8).await;
            let again = r#"INSERT INTO applied_study_sets VALUES
                ('{"id": "optics", "topics": [{"id": "mirror"}], "glossary": [], "exercises": []}', '[]', 9)"#;
            raw_sql(again).execute(&mut database).await.unwrap();
            let left = "SELECT 'topic ' || id FROM kb_topics
                UNION ALL SELECT 'term ' || id FROM kb_terms
                UNION ALL SELECT 'exercise ' || id FROM kb_exercises
                UNION ALL SELECT 'flashcard ' || id FROM kb_flashcards";
            assert_eq!(
                texts(&mut database, left.to_owned()).await,
                ["topic mirror"]
            );
        });
    }

    #[test]
    fn there_is_one_study_set_in_progress_at_most() {
        block_on(async {
            let mut database = database_of_version(9).await;
            for id in [1, 2] {
                let another =
                    format!("INSERT INTO intake_draft VALUES ({id}, '{{}}', '[]', NULL, 9)");
                let refused = raw_sql(AssertSqlSafe(another)).execute(&mut database).await;
                assert!(refused.is_err(), "{id}");
            }
        });
    }

    #[test]
    fn deleting_a_topic_deletes_its_files_and_its_map() {
        block_on(async {
            let mut database = database_of_version(10).await;
            raw_sql(
                "INSERT INTO course_topics VALUES ('topic-2', 'physics', '', 'Siła', 1, 9);
                 INSERT INTO topic_files SELECT 'topic-2', name, format, pages, added_at FROM topic_files;
                 INSERT INTO topic_maps
                     SELECT 'topic-2', made_by, sources, subject, flashcards, made_at FROM topic_maps;
                 DELETE FROM course_topics WHERE id = 'topic-1'",
            )
            .execute(&mut database)
            .await
            .unwrap();
            let left = "SELECT 'topic ' || id FROM course_topics
                UNION ALL SELECT 'file ' || topic_id FROM topic_files
                UNION ALL SELECT 'map ' || topic_id FROM topic_maps";
            assert_eq!(
                texts(&mut database, left.to_owned()).await,
                ["topic topic-2", "file topic-2", "map topic-2"]
            );
        });
    }

    #[test]
    fn a_file_or_a_map_without_a_topic_is_refused() {
        block_on(async {
            let mut database = database_of_version(10).await;
            for orphan in [
                "INSERT INTO topic_files VALUES ('other', 'a.pdf', 'pdf', '[1]', 9)",
                "INSERT INTO topic_maps VALUES ('other', 'device', '[]', '{}', '[]', 9)",
            ] {
                let refused = raw_sql(orphan).execute(&mut database).await.unwrap_err();
                let reason = refused.to_string();
                assert!(reason.contains("FOREIGN KEY constraint failed"), "{reason}");
            }
        });
    }

    #[test]
    fn deleting_an_open_test_deletes_its_answers() {
        block_on(async {
            let mut database = database_of_version(11).await;
            raw_sql(
                "INSERT INTO open_tests VALUES ('test-2', 'physics', 'en', 'device', 1, 2);
                 INSERT INTO open_test_answers
                     SELECT 'test-2', position, about, question, reference, terms, answer,
                         verdict, score, strengths, gaps FROM open_test_answers;
                 DELETE FROM open_tests WHERE id = 'test-1'",
            )
            .execute(&mut database)
            .await
            .unwrap();
            let left = "SELECT 'test ' || id FROM open_tests
                UNION ALL SELECT 'answer ' || test_id || ' ' || position FROM open_test_answers";
            assert_eq!(
                texts(&mut database, left.to_owned()).await,
                ["test test-2", "answer test-2 0", "answer test-2 1"]
            );
        });
    }

    #[test]
    fn an_answer_without_an_open_test_is_refused() {
        block_on(async {
            let mut database = database_of_version(11).await;
            let orphan = "INSERT INTO open_test_answers
                VALUES ('other', 0, 'a', 'b', 'c', '[]', '', 'correct', NULL, NULL, NULL)";
            let refused = raw_sql(orphan).execute(&mut database).await.unwrap_err();
            let reason = refused.to_string();
            assert!(reason.contains("FOREIGN KEY constraint failed"), "{reason}");
        });
    }

    #[test]
    fn an_open_test_is_saved_whole_or_not_at_all_and_only_once() {
        block_on(async {
            let mut database = database_of_version(11).await;
            let before = contents(&mut database).await;
            let good = r#"{"question": {"about": "a", "text": "b", "reference": "c", "terms": []},
                "text": "", "grade": {"by": "self", "verdict": "correct"}}"#;
            let broken = good.replace("correct", "perfect");
            let save = |id: &str, answers: String| {
                AssertSqlSafe(format!(
                    "INSERT INTO finished_open_tests VALUES ('{id}', 'physics', 'pl', 'device', 1, 2, '[{answers}]')"
                ))
            };

            let refused = raw_sql(save("test-2", format!("{good}, {broken}")))
                .execute(&mut database)
                .await;
            assert!(refused.is_err());
            assert_eq!(contents(&mut database).await, before);

            raw_sql(save("test-1", good.to_owned()))
                .execute(&mut database)
                .await
                .unwrap();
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
