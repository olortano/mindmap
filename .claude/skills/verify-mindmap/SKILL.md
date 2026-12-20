---
name: verify-mindmap
description: Drive the real mindmap desktop app with the network cut off and confirm that studying, SQLite storage, export and import, the pl/en and light/dark choices and the layout of every screen work. Use after changing UI, storage, i18n, the starter knowledge base, the Tauri config or Rust code, and before opening a pull request.
---

# Verify mindmap

Needs macOS 14 or newer with a logged-in desktop session, and `cargo` on PATH
(`export PATH="$HOME/.cargo/bin:$PATH"`). It does not change the machine's network connection, ask
for permissions or touch the real app's data. The app window opens three times and takes focus, so
do not type or click until the script ends.

1. Run `pnpm check`. Fix failures first.
2. Run `pnpm verify:offline`. Do not run it at the same time as `pnpm check`; both write `dist/`.
3. Exit code 0 and only `PASS` lines mean the app is good.
4. Open a few images in `artifacts/offline-boot/` and look at them. The script measures layout, but
   it cannot tell whether a screen looks right. Names are `<screen>-<size>-<theme>-<locale>.png`.
5. Report the `PASS`/`FAIL` lines and attach a screenshot.

## What it checks

1. **First start** with no data: the starter subjects are listed and stored, each language and theme
   choice changes the page and is saved, and ratings reach `topic_progress`.
2. **Import** into an empty install: the exported file holds every row, a broken file is rejected,
   the preview writes nothing, and after confirming SQLite and a second export equal the originals.
3. **Restart**: choices and progress are still there, cancelling the save dialog is harmless, and the
   shortcuts work with Command and do nothing without it.
4. **Layout** of every screen at 960x640, 1280x800 and 1440x900, in both themes and languages:
   overflow, 44x44 targets, control borders, focus ring, bundled fonts.

Every start also checks for console errors, Rust errors and a clean exit. The whole run must send
no network request.

## When it fails

| Failure                                                                                                | Look at                                                                                                                        |
| ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| `Timed out waiting for ... dataset.screen to be "subjects"`                                            | The app did not open its data: `src/app/session.ts`, `src-tauri/src/database.rs`, the newest migration, the `sql:` permissions |
| `starter subjects ...`                                                                                 | `src/kb/starter-subjects.ts`, `src/storage/subjects.ts`                                                                        |
| `choosing ... changes the page`, `... is saved in SQLite`                                              | `src/app/TopBar.tsx`, `src/i18n/`, `src/app/tokens.css`, `src/storage/settings.ts`                                             |
| `... on one topic is saved`, `untouched, weak and mastered ...`                                        | `src/domain/progress/`, `src/domain/fsrs/`, `src/storage/progress.ts`                                                          |
| `export holds every row`, or a timeout on `dataset.export`                                             | `src/storage/snapshot.ts`, `src-tauri/src/files.rs`, the `files:` permission                                                   |
| `a broken file ...`, `the preview ...`, `the import ...`, `exporting again ...`                        | `src/domain/snapshot/`, `src/storage/snapshot.ts`, `src/app/data-transfer.ts`                                                  |
| `nothing overflows ...`, `every control ...`, `no control ...`, `Tab reaches ...`, `a mouse click ...` | `src/app/app.css`. The output names the view and the element                                                                   |
| `Command+D ...`, `a digit alone ...`, `Command+3 ...`                                                  | `src/app/shortcuts.ts`, and the app menu, which sees Command keys first                                                        |
| `bundled fonts cover Polish letters`                                                                   | The `@fontsource` imports in `src/app/app.css`                                                                                 |
| `Timed out waiting for [innerWidth, innerHeight] ...`                                                  | `Resize` in `src-tauri/src/verify.rs`                                                                                          |
| `no console errors`                                                                                    | The message in the output. `CSP blocked` means the page tried to load something remote or inline                               |
| `no network requests`                                                                                  | The offline build contacted a host. Find the call and remove it                                                                |
| `trap sees WebKit traffic` times out                                                                   | The proxy setting no longer reaches WebKit, so `no network requests` proves nothing until this is fixed                        |
| `EADDRINUSE`                                                                                           | Another run is still using port 47811                                                                                          |

## Checking something new

`scripts/verify-offline-boot.ts` finds elements by `data-*` attributes, never by text or class. Add
the attribute to the UI first, then:

- **A feature**: write a `check...` function and call it inside the `runApp` block in `main` that has
  the data it needs. Use `app.click`, `app.waitForValue` and `readDatabase`.
- **A screen**: add it to `SCREENS`. It is then measured and photographed in every layout.
- **A layout rule**: add it to `INSTALL_AUDIT`. Break the rule once to see it fail.

The script sends JSON commands to `src-tauri/src/verify.rs`, which exists only in debug builds made
with `--features verify`:

- `{"command":"eval","script":"..."}` returns the value of a JavaScript expression in the page.
- `{"command":"resize","width":1280,"height":800}` sets the size of the page.
- `{"command":"click","x":10,"y":10}` and `{"command":"key","text":"3","code":20,"mod":true}` send real
  mouse and keyboard input. `code` is the macOS virtual key code and `mod` holds Command.
- `{"command":"snapshot","path":"/abs/file.png"}` saves the page as an image.

The save dialog cannot be clicked in a check. In these builds the path comes from
`MINDMAP_VERIFY_SAVE_PATH`, and without the variable the dialog counts as cancelled.
