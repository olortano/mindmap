# mindmap

Open-source, offline-first university study app (Tauri v2 + React + TS + Vite)

## Development

You need [pnpm](https://pnpm.io/installation), [rustup](https://rustup.rs) and the
[Tauri system dependencies](https://v2.tauri.app/start/prerequisites/). pnpm downloads the right Node
version, and rustup the right Rust version.

```sh
pnpm install
pnpm dev             # start the desktop app
pnpm check           # everything CI runs
pnpm verify:offline  # boot the real app with the network cut off (macOS)
```

### Additions as files

Without a GitHub account, additions are written to `kb/contributions/<name>/` in the app data folder,
in the layout of [mindmap-kb](https://github.com/olortano/mindmap-kb). `subject.json` and
`glossary.json` are whole files based on the subject in the app. If mindmap-kb has changed since,
merge these two by hand instead of copying them over. Sending to GitHub always builds on the current
files.

### Sending additions to GitHub

The app can propose additions to [mindmap-kb](https://github.com/olortano/mindmap-kb) as a pull
request. This is optional: without the setup below, everything else works, also offline.

1. In GitHub, open Settings → Developer settings → OAuth Apps and create an app. The device flow does
   not use the callback URL, so any address will do.
2. Tick **Enable Device Flow**. Do not create a client secret: the app never needs one.
3. Copy `.env.example` to `.env`, paste the client ID and build the app again.

The student signs in with a code on github.com. The token has the scope `public_repo` and stays in the
OS keychain. Signing out deletes it there; to revoke it as well, the student removes the app under
Settings → Applications on GitHub.

[docs/feature-map.md](docs/feature-map.md) shows where each feature lives.
