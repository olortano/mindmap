# mindmap

An open-source desktop app for studying at university. It works without an internet connection and has
no account, no ads, and no telemetry.

- **Mind maps** of your subjects, with a mode that hides the labels so you can test yourself.
- **Reviews** timed by FSRS, a spaced-repetition algorithm.
- **Numeric exercises** with new numbers each time, hints, and full solutions.
- **An organizer** for exams and deadlines.
- **A material studio** that turns a lecture file or transcript into a study set.
- **An optional AI Tutor**, on your own computer or with your own API key.

The app is in Polish and English. [CHANGELOG.md](CHANGELOG.md) lists what is in each version.

## Install

Download the file for your system from the
[releases page](https://github.com/olortano/mindmap/releases). If the page is empty, no version is
published yet, and you can [build the app yourself](CONTRIBUTING.md#build-installers).

| System                 | File                                                    |
| ---------------------- | ------------------------------------------------------- |
| macOS on Apple silicon | `mindmap_…_aarch64.dmg`                                 |
| Windows x64            | `mindmap_…_x64-setup.exe`, or `mindmap_…_x64_en-US.msi` |
| Debian and Ubuntu x64  | `mindmap_…_amd64.deb`                                   |
| Other Linux x64        | `mindmap_…_amd64.AppImage`                              |

The files are not signed with an Apple or Microsoft certificate, so macOS and Windows warn you the
first time. Download them only from the releases page, and
[check the download](#check-the-download) before you continue past the warning.

### macOS

1. Open the `.dmg`, drag mindmap to **Applications**, and open it. macOS says that it could not verify
   the app. Select **Done**.
2. Open **System Settings → Privacy & Security**, scroll to **Security**, and select **Open Anyway**
   next to mindmap.

### Windows

1. Run the installer. SmartScreen shows "Windows protected your PC".
2. Select **More info**, then **Run anyway**.

The app needs Microsoft WebView2, which is part of Windows 11. If it is missing, the installer
downloads it, so that one step needs an internet connection.

### Linux

- Debian and Ubuntu: `sudo apt install ./mindmap_*_amd64.deb`
- AppImage: `chmod +x mindmap_*_amd64.AppImage`, then run the file.

The files are built on Ubuntu 24.04 and may not start on older systems. API keys need a keychain that
supports the Secret Service API, such as GNOME Keyring or KWallet.

### Check the download

Each release has a `SHA256SUMS.txt`. Put it next to the downloaded file and run the command for your
system:

- macOS: `shasum -a 256 --ignore-missing -c SHA256SUMS.txt`
- Linux: `sha256sum --ignore-missing -c SHA256SUMS.txt`
- Windows (PowerShell): `Get-FileHash .\mindmap_*`, then compare the result with the line in
  `SHA256SUMS.txt`

## What works offline

Everything except a cloud AI provider and sending a study set to GitHub. Maps, reviews, exercises, the
organizer, the material studio by hand, and export and import need no connection. An AI model writes
the questions of open-ended tests. With Ollama or LM Studio, those tests and the Tutor work offline too. `pnpm verify:offline` starts the real app with the network cut off
and fails if the app sends a request.

## Set up the AI Tutor

The Tutor is off until you choose a provider. Open **Settings** at the bottom of the
sidebar, then **Provider settings**. The Master in the corner of every screen opens the chat. A
double-click on the Master, or the ⤢ button in the chat, opens the same conversation on a page of
its own.

### Ollama, on your computer

1. Install [Ollama](https://ollama.com/download) and download a model with `ollama pull <model>`. The
   [model library](https://ollama.com/library) lists the names.
2. In **Provider settings**, choose Ollama, type the same model name, and select **Save settings**.
3. Select **Test connection**.

LM Studio works the same way, with its local server turned on. Neither needs an API key.

### Your own API key

1. Choose OpenAI, xAI, Anthropic, Gemini, or OpenRouter, type the model name, and select **Save
   settings**.
2. Paste your API key and select **Save key**.
3. Select **Test connection**.

The provider bills you for the requests. **Custom URL** connects any other OpenAI-compatible server.

## Privacy

- The app has no telemetry, analytics, or crash reports, and no server of its own.
- Your data is in a SQLite database on your computer. **Settings** saves a copy as a JSON file.
- API keys and the GitHub token are only in the system keychain. They are never in the database or in
  an export.
- The app connects to the internet in two cases: when you use a cloud AI provider, and when you send a
  study set to GitHub.
- A cloud provider gets your question, the recent messages of that conversation, and the related topics
  of the subject. In the material studio it gets the text of your material. Its own privacy policy
  applies. Files are read on your computer and never uploaded.

## Material studio

**Add material** in the sidebar turns a lecture into a study set: a mind map, Q&A flashcards, a
glossary, and optional numeric exercises. Drop a PDF, PPTX, MD, or TXT file on the window, paste a
transcript, or write everything by hand. The file is read on this device. Only its cleaned text goes
to the AI provider chosen in the Tutor, and only after **Prepare notes**.

A set that passes the four gates can be studied at once, exported as JSON for a friend, or sent as a
pull request to [mindmap-kb](https://github.com/olortano/mindmap-kb). A friend loads the JSON file on
the **Settings** screen. The flashcards are never part of a pull request.

### Turn on sending to GitHub

Sending needs a build with a GitHub client ID. Without it, everything else works.

1. In GitHub, open **Settings → Developer settings → OAuth Apps** and create an app. The device flow
   does not use the callback URL, so any address will do.
2. Tick **Enable Device Flow**. Do not create a client secret: the app never needs one.
3. Copy `.env.example` to `.env`, paste the client ID, and build the app again. For the Release
   workflow, save it as the repository variable `VITE_GITHUB_OAUTH_CLIENT_ID`.

The student signs in with a code on github.com. The token has the scope `public_repo` and stays in the
system keychain. **Disconnect GitHub** deletes it there. To revoke it as well, the student removes the
app under **Settings → Applications** on GitHub.

## Contribute

[CONTRIBUTING.md](CONTRIBUTING.md) explains how to add learning content without Git and how to change
the app. [docs/feature-map.md](docs/feature-map.md) shows where each feature lives.

## License

The app is under the [MIT license](LICENSE). The starter subjects come from
[mindmap-kb](https://github.com/olortano/mindmap-kb) under
[CC-BY-SA-4.0](https://creativecommons.org/licenses/by-sa/4.0/).
