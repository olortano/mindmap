# Changelog

Versions follow [Semantic Versioning](https://semver.org).

## 1.0.0

The first release: a study app that works without an internet connection, in Polish and English, with
a light and a dark theme. It has installers for macOS, Windows, and Linux.

### Mind map and reviews

- The topics of a subject are drawn as a mind map with zoom, pan, search, and an outline.
- **Cover** hides the labels, so you recall each point before you look.
- FSRS-6 plans when each card comes back. The app also estimates how well you know each topic.
- Two starter subjects are included: microeconomics and statistics.
- All study data is in a local SQLite database. You can export it to one JSON file and import it on
  another computer.
  ([#1](https://github.com/olortano/mindmap/pull/1),
  [#2](https://github.com/olortano/mindmap/pull/2),
  [#3](https://github.com/olortano/mindmap/pull/3))

### Exercises and organizer

- Numeric exercises draw new numbers, give hints step by step, and show the full solution. A wrong
  answer becomes a card for review.
  ([#4](https://github.com/olortano/mindmap/pull/4))
- The organizer reads a deadline from one typed line, such as "stats exam Fri 14:30". It has a plan
  for today, risk bars, and a calendar.
  ([#5](https://github.com/olortano/mindmap/pull/5))

### AI Tutor and the Professor

- The Tutor is optional. It works with Ollama and LM Studio on your computer, with your own API key
  for OpenAI, xAI, Anthropic, Gemini, or OpenRouter, and with any OpenAI-compatible server.
- API keys are stored in the system keychain only.
- The Tutor explains a topic in simpler words, with an example, or with an analogy, and it can quiz
  you. The Professor is a pixel portrait that changes with the conversation.
  ([#6](https://github.com/olortano/mindmap/pull/6),
  [#7](https://github.com/olortano/mindmap/pull/7))

### Material studio and Q&A flashcards

- The material studio (Studio Materiałów) turns a PDF, PPTX, MD, or TXT file, or a pasted transcript,
  into a mind map, a glossary, exercises, and Q&A flashcards (Fiszki Q&A). You can also write a set
  by hand without AI.
- Files are read on your computer. An AI provider gets only their text, and only after you select
  **Prepare notes**.
- Four checks run on every change: fields and copied passages, formulas, personal data, and plain
  text.
- You can study a set at once or export it as a JSON file for a friend.
  ([#9](https://github.com/olortano/mindmap/pull/9),
  [#10](https://github.com/olortano/mindmap/pull/10))

### Contributions without Git

- The material studio can send a set to [mindmap-kb](https://github.com/olortano/mindmap-kb) as a
  pull request. You sign in with a code on github.com and never use Git. Q&A flashcards stay on your
  computer.
- Sending works only in builds that have a GitHub client ID. The JSON export works in every build.
  ([#8](https://github.com/olortano/mindmap/pull/8),
  [#10](https://github.com/olortano/mindmap/pull/10))

### Known limits

- The installers are not signed with an Apple or Microsoft certificate, so the system warns you the
  first time. The [README](README.md#install) shows how to open the app.
- There is no installer for Macs with an Intel processor.
- The app does not update itself.
