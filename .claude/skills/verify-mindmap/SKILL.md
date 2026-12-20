---

name: verify-mindmap
description: Boot the real mindmap desktop app with the network cut off and confirm that SQLite opens, the UI renders without errors and the pl/en toggle works. Use after changing UI, storage, i18n, the Tauri config or Rust code, and before opening a pull request.
---

# Verify mindmap

Needs macOS 14 or newer with a logged-in desktop session. It does not change the machine's network
connection, ask for permissions or touch the real app's data.

1. Run `pnpm check`. Fix failures first.
2. Run `pnpm verify:offline`. Do not run it at the same time as `pnpm check`; both write `dist/`.
3. Exit code 0 and only `PASS` lines mean the boot is good.
4. Open `artifacts/offline-boot/pl.png` and `en.png` and look at them. The script checks texts, not
   layout.
5. Report the `PASS`/`FAIL` lines and attach a screenshot.

## When it fails

| Failure                              | Look at                                                                                                 |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| `database opens`                     | `src-tauri/src/database.rs`, the newest migration, the `sql:` permissions                               |
| `... is shown after clicking ...`    | `src/app/App.tsx`, `src/i18n/`                                                                          |
| `no console errors`                  | The message in the output. `CSP blocked` means the page tried to load something remote or inline        |
| `no network requests`                | The offline build contacted a host. Find the call and remove it                                         |
| `trap sees WebKit traffic` times out | The proxy setting no longer reaches WebKit, so `no network requests` proves nothing until this is fixed |
| `EADDRINUSE`                         | Another run is still using port 47811                                                                   |

## Checking something new

`scripts/verify-offline-boot.ts` sends JSON commands to `src-tauri/src/verify.rs`, which exists only
in debug builds made with `--features verify`:

- `{"command":"eval","script":"..."}` returns the value of a JavaScript expression in the page.
- `{"command":"snapshot","path":"/abs/file.png"}` saves the page as an image.

Add a step to `checkBoot` for each feature that must work offline.
