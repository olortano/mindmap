# Contributing

You can improve the learning content without Git, or change the app with a pull request.

## Add learning content without Git

Learning content lives in a separate repository,
[mindmap-kb](https://github.com/olortano/mindmap-kb), under the
[CC-BY-SA-4.0](https://creativecommons.org/licenses/by-sa/4.0/) license. The material studio (Studio
Materiałów) in the app can write to it for you:

1. Open **Knowledge base** in the app (Command or Ctrl + 5).
2. Add a file, paste a transcript, or write a set by hand.
3. Correct the set until all four gates pass.
4. Select **Open PR on GitHub**. The app shows what becomes public before it sends anything.
5. Sign in on github.com with the code from the app.

Use your own words. Do not paste text from lectures or textbooks, and leave out personal data. If
your build has no connection to GitHub, select **Export JSON** instead and share the file.

If you prefer Git, follow the [mindmap-kb README](https://github.com/olortano/mindmap-kb#readme).

## Change the app

### Set up

You need [pnpm](https://pnpm.io/installation), [rustup](https://rustup.rs), and the
[Tauri system dependencies](https://v2.tauri.app/start/prerequisites/). pnpm downloads the right Node
version, and rustup the right Rust version.

```sh
pnpm install
pnpm dev             # start the desktop app
pnpm fix             # format the code
pnpm check           # everything CI runs
pnpm verify:offline  # boot the real app with the network cut off (macOS)
```

### Open a pull request

1. Create a branch from `main`.
2. Make the change. [docs/feature-map.md](docs/feature-map.md) shows where each feature lives and
   which check covers it. [AGENTS.md](AGENTS.md) has the working rules, for people as well.
3. Run `pnpm check`. When a check fails, fix the cause. Do not suppress the rule.
4. If you changed the UI, storage, translations, or Rust code, run `pnpm verify:offline` on macOS.
5. Open a pull request against `main`. Use a title such as `feat(app): add ...` or `fix(app): ...`.

Do not edit `src/kb/starter/`. It is a copy of mindmap-kb, so change it there.

Code that you contribute is published under the [MIT license](LICENSE).

## Build installers

`pnpm tauri build` builds the installers for the system you run it on, in
`src-tauri/target/release/bundle/`.

On macOS, `pnpm tauri build` controls Finder to arrange the `.dmg` window. If macOS blocks that, build the
app alone and package it with [uv](https://docs.astral.sh/uv/) and `dmgbuild`, which do not use Finder:

```sh
pnpm tauri build --bundles app
uvx --from dmgbuild==2.0.0 --with ds_store==1.3.4 --with mac_alias==2.2.4 \
  dmgbuild -s src-tauri/dmg/settings.py mindmap mindmap.dmg
```

Run both commands from the repository root. The window size, icon positions, and background come from
`bundle.macOS.dmg` in `src-tauri/tauri.conf.json`.

The [Release workflow](.github/workflows/release.yml) builds them for all systems. Started by hand, it
keeps the files and `SHA256SUMS.txt` as a workflow artifact. A pushed `v*` tag that matches the version
in `src-tauri/tauri.conf.json` also creates a draft release. A maintainer reviews and publishes the
draft by hand.
