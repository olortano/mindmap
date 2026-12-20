# mindmap

Offline-first desktop study app: Tauri v2, React, TypeScript, Vite.

## Commands

- `pnpm install` also downloads the pinned Node. Rust comes from `rustup` via `rust-toolchain.toml`.
- `pnpm dev` starts the desktop app.
- `pnpm check` is the single gate and is exactly what CI runs. `pnpm fix` formats.
- `pnpm verify:offline` boots the real app with the network cut off (macOS). Use the
  `verify-mindmap` skill after changing UI, storage, i18n or the Rust shell.

## Layout

`docs/feature-map.md` maps each feature to its code and its check. `src/app/` is the only layer that
combines the others.

## Working rules

- A failing boundary check names its fix. Follow it; do not suppress the rule or widen its config.
- When you add or change a rule, add its violation to `scripts/check-guards.ts`.
- Tests get their clock, random source and database from `src/testing/`.
- A schema change is a new file in `src-tauri/migrations/`; never edit one that has shipped.
- Open a pull request against `main`. Agents do not merge or deploy.
