# Feature map

Where each feature lives and what proves it works. Allowed imports between layers are defined in
`.dependency-cruiser.mjs`.

| Feature                                      | Code                                                                 | Status                                            | Check                                                 |
| -------------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------- | ----------------------------------------------------- |
| App window and language toggle               | `src/app/`, `src/main.tsx`                                           | In the UI                                         | `pnpm verify:offline`                                 |
| Polish and English texts                     | `src/i18n/`                                                          | In the UI                                         | `pnpm check:i18n`, `pnpm verify:offline`              |
| Local database and settings                  | `src/storage/`, `src-tauri/src/database.rs`, `src-tauri/migrations/` | In the UI                                         | `src/storage/settings.test.ts`, `pnpm verify:offline` |
| API keys in the OS keychain                  | `src/secrets/`, `src-tauri/src/keychain.rs`                          | No UI yet                                         | `src/secrets/api-key-secret.test.ts`, `cargo test`    |
| Knowledge base load and export               | `src/kb/`                                                            | No UI yet                                         | `src/kb/knowledge-base.test.ts`                       |
| AI requests                                  | `src/ai/`                                                            | No UI yet; the CSP blocks every remote host       | `src/ai/send-request.test.ts`                         |
| Concept mastery (Bayesian Knowledge Tracing) | `src/domain/mastery/`                                                | No UI yet                                         | `knowledge-tracing.test.ts`                           |
| Review timing (FSRS-6 forgetting curve)      | `src/domain/fsrs/`                                                   | No UI yet; card state updates are not implemented | `forgetting-curve.test.ts`                            |
| Multiple-choice exercises                    | `src/domain/exercises/`                                              | No UI yet                                         | `multiple-choice.test.ts`                             |

## Guardrails

| Guardrail                                                          | Defined in                           |
| ------------------------------------------------------------------ | ------------------------------------ |
| Imports between layers and from packages                           | `.dependency-cruiser.mjs`            |
| Forbidden browser APIs, `eval`, time and randomness                | `biome.json`, `biome-plugins/`       |
| No browser or Node types in study math                             | `src/domain/tsconfig.json`           |
| What the UI may ask the Rust shell to do                           | `src-tauri/capabilities/main.json`   |
| What the page may load or connect to                               | `csp` in `src-tauri/tauri.conf.json` |
| Proof that the import, API and text rules still fail on violations | `scripts/check-guards.ts`            |
