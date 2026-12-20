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

[docs/feature-map.md](docs/feature-map.md) shows where each feature lives.
