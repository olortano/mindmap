# Feature map

Where each feature lives and what proves it works. Allowed imports between layers are defined in
`.dependency-cruiser.mjs`.

| Feature                                          | Code                                                                                      | Status                                      | Check                                                                                  |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------- | ------------------------------------------- | -------------------------------------------------------------------------------------- |
| App shell: one screen per task                   | `src/app/`, `src/main.tsx`                                                                | In the UI                                   | `pnpm verify:offline`                                                                  |
| Warm Paper theme, light and dark                 | `src/app/tokens.css`, `src/app/app.css`                                                   | In the UI                                   | `pnpm check:theme`, `pnpm verify:offline`                                              |
| Keyboard shortcuts                               | `src/app/shortcuts.ts`, `src/app/sections.ts`                                             | In the UI                                   | `src/app/shortcuts.test.ts`, `pnpm verify:offline`                                     |
| Polish and English texts                         | `src/i18n/`                                                                               | In the UI                                   | `pnpm check:i18n`, `pnpm verify:offline`                                               |
| Starter knowledge base                           | `src/kb/starter/` (copied by `scripts/sync-starter-kb.ts`), `src/kb/starter-subjects.ts`  | In the UI                                   | `src/kb/`, `pnpm verify:offline`                                                       |
| Local database: settings, subjects, progress     | `src/storage/`, `src-tauri/src/database.rs`, `src-tauri/migrations/`                      | In the UI                                   | `src/storage/`, `pnpm verify:offline`                                                  |
| Study data export and import                     | `src/domain/snapshot/`, `src/storage/snapshot.ts`, `src/files/`, `src-tauri/src/files.rs` | In the UI                                   | `src/domain/snapshot/`, `src/testing/backup-round-trip.test.ts`, `pnpm verify:offline` |
| Review timing (FSRS-6 from `ts-fsrs`)            | `src/domain/fsrs/`                                                                        | In the UI                                   | `src/domain/fsrs/`                                                                     |
| Mind map layout (`elkjs`)                        | `src/layout/`, drawn by `src/app/MindMap.tsx`                                             | In the UI                                   | `src/testing/mind-map-layout.test.ts`, `pnpm verify:offline`                           |
| Map zoom, pan and selection                      | `src/app/camera.ts`, `src/app/viewport.ts`                                                | In the UI                                   | `src/app/viewport.test.ts`, `pnpm verify:offline`                                      |
| Outline, branch focus and Cover                  | `src/domain/knowledge/outline.ts`, `src/app/map-state.ts`, `src/app/MapScreen.tsx`        | In the UI                                   | `src/app/map-state.test.ts`, `pnpm verify:offline`                                     |
| Search in one subject                            | `src/domain/knowledge/search.ts`, `src/app/SearchHits.tsx`                                | In the UI                                   | `src/domain/knowledge/search.test.ts`                                                  |
| Cards and review sessions                        | `src/domain/cards/`, `src/app/ReviewScreen.tsx`                                           | In the UI                                   | `src/domain/cards/`, `pnpm verify:offline`                                             |
| Knowledge states (Bayesian Knowledge Tracing)    | `src/domain/mastery/`, `src/domain/progress/`                                             | In the UI                                   | `src/domain/progress/`, `src/domain/cards/`                                            |
| API keys in the OS keychain                      | `src/secrets/`, `src-tauri/src/keychain.rs`                                               | No UI yet                                   | `src/secrets/`, `src/testing/api-key-leak.test.ts`, `cargo test`                       |
| Subject files in `$APPDATA/kb/`                  | `src/kb/`                                                                                 | No UI yet                                   | `src/kb/`                                                                              |
| AI requests to eight providers                   | `src/ai/`, hosts in `csp` of `src-tauri/tauri.conf.json`                                  | No UI yet                                   | `src/ai/ask-model.test.ts`                                                             |
| Tutor engine: topics, quizzes, prompts, terms    | `src/domain/tutor/`                                                                       | No UI yet                                   | `src/domain/tutor/`                                                                    |
| Tutor conversations and provider settings        | `src/storage/tutor.ts`, `src-tauri/migrations/0006_tutor.sql`                             | No UI yet; in exports                       | `src/storage/tutor.test.ts`, `src-tauri/src/database.rs`                               |
| Numeric exercises                                | `src/domain/exercises/`, `src/app/ExerciseScreen.tsx`, `src/app/exercise-state.ts`        | In the UI                                   | `src/domain/exercises/`, `src/kb/starter-exercises.test.ts`, `pnpm verify:offline`     |
| Exercise answers and their flashcards            | `src/storage/attempts.ts`, `src-tauri/migrations/0004_exercise_attempts.sql`              | In the UI                                   | `src/storage/attempts.test.ts`, `pnpm verify:offline`                                  |
| Organizer: quick add, Today, risk bars, calendar | `src/domain/organizer/`, `src/app/OrganizerScreen.tsx`, `src/app/organizer-state.ts`      | In the UI                                   | `src/domain/organizer/`, `src/app/organizer-state.test.ts`, `pnpm verify:offline`      |
| Deadlines, completion and ticked tasks           | `src/storage/organizer.ts`, `src-tauri/migrations/0005_organizer.sql`                     | In the UI                                   | `src/storage/organizer.test.ts`, `pnpm verify:offline`                                 |
| Calendar days without a time zone                | `src/domain/calendar/`                                                                    | In the UI                                   | `src/domain/calendar/`, `src/testing/civil-date.test.ts`                               |
| Multiple-choice exercises                        | `src/domain/exercises/`                                                                   | No UI yet                                   | `multiple-choice.test.ts`                                                              |

## Guardrails

| Guardrail                                                                 | Defined in                           |
| ------------------------------------------------------------------------- | ------------------------------------ |
| Imports between layers and from packages                                  | `.dependency-cruiser.mjs`            |
| Forbidden browser APIs, `eval`, time and randomness                       | `biome.json`, `biome-plugins/`       |
| No browser or Node types in study math                                    | `src/domain/tsconfig.json`           |
| Colors come from `--osa-*` tokens and meet WCAG 2.1 AA                    | `scripts/check-theme.ts`             |
| What the UI may ask the Rust shell to do                                  | `src-tauri/capabilities/main.json`   |
| What the page may load or connect to                                      | `csp` in `src-tauri/tauri.conf.json` |
| Proof that the import, API, text and theme rules still fail on violations | `scripts/check-guards.ts`            |
