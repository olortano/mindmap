---
name: verify-mindmap
description: Drive the real mindmap desktop app with the network cut off and confirm that studying, SQLite storage, export and import, the Tutor, the material studio and open-ended tests with a mock model, a pull request to a mock GitHub, the pl/en and light/dark choices and the layout of every screen work. Use after changing UI, storage, i18n, the starter knowledge base, the Tauri config or Rust code, and before opening a pull request.
---

# Verify mindmap

Needs macOS 14 or newer with a logged-in desktop session, and `cargo` on PATH
(`export PATH="$HOME/.cargo/bin:$PATH"`). It does not change the machine's network connection, ask
for permissions or touch the real app's data. The app window opens 27 times and takes focus, so
do not type or click until the script ends. The Tutor runs save a made-up API key in the login
keychain under `io.github.olortano.mindmap.verify`, borrow the clipboard to paste it and put the
clipboard's text back, and delete the key at the end. The studio run does the same with a made-up
GitHub token and copies the sign-in code. It opens no browser. If macOS asks for keychain access, stop the
run and do not click the dialog.

1. Run `pnpm check`. Fix failures first.
2. Run `pnpm verify:offline`. Do not run it at the same time as `pnpm check`; both write `dist/`.
3. Exit code 0 and only `PASS` lines mean the app is good.
4. Open a few images in `artifacts/offline-boot/` and look at them. The script measures layout, but
   it cannot tell whether a screen looks right. Names are `<view>-<size>-<theme>-<locale>.png`, and
   `walkthrough-<step>-<name>.png` for the study loop, the Tutor, the studio and the topics.
5. Report the `PASS`/`FAIL` lines and attach a screenshot.

## What it checks

1. **First start** with no data: the starter subjects are listed and stored, each language and theme
   choice changes the page and is saved. Cover hides every label, Space uncovers, the digits rate, and
   the ratings reach `card_progress` and change the glyph, words and color of the points on the map. One
   card is rated in a review session. Then an exercise: H shows hints but is only text in the answer
   field, a wrong answer stores the attempt with its flashcard and lowers the topic, the solution ends
   with the result, and an answer within the tolerance raises the topic. The script works out the result
   and the mastery itself. Last the assessments, which the app opens on, and the calendar: lines typed in
   Polish and English are read while they are typed and saved, a line that cannot be read gets an alert,
   the risk bars and the badge match what the script works out from SQLite before and after a topic is
   rated, each subject is one row of the table with its projects in the second column, and the calendar
   follows the keys. Nothing in the UI ticks a task of a day any more, so the
   script puts two ticks into SQLite itself to see them through the restart, the export and the import.
2. **Restart**: choices and the state of every point are still there, and SQLite is unchanged. The
   exercise still shows that its flashcard waits, and deadlines and ticks are kept. Then an empty
   install: a click on the Master opens the Tutor, which is off with a calm card, also on its page,
   and the views without deadlines and the Tutor without a provider pass the layout checks. The same
   install then gets entries in the calendar. A click with the real mouse on a day opens the form with
   its date, F, Z and 3 are only text in the title, Escape closes only the form, and saving leads the
   focus back to the day. The same entry a day later, without Polish letters, gets `▲ Duplikat` and is
   saved only by a second press. A .txt file is chosen, and later dropped: the preview shows each date,
   subject, type, title and duplicate as the script expects them, duplicates and past dates are
   unchecked, unread lines have a reason, and SQLite changes only after the button. The same file again
   is all duplicates. An empty file, one over 512 KB and one that is not .txt are refused.
3. **Import** into an empty install: the exported file holds every row, a broken file is rejected,
   the preview writes nothing, and after confirming SQLite and a second export equal the originals.
4. **Restart after import**, with the flashcard of the exercise moved a month back: it comes up for
   review with its solution and is rated. The same states again, cancelling the save dialog is harmless, the
   shortcuts work and stay out of the search field, and the wheel pans and zooms the map. Then the shell:
   the sidebar with its badges, `esc ×` and Back, the outline drawer, the full-screen map, the settings with
   the System theme, the chat over every screen and its edges, the order of Escape, and one check for each
   note of the design critique. Two more starts have a light and a dark system.
5. **Layout** of every view at 960x640, 1280x800 and 1440x900, in both themes and languages: overflow,
   44x44 targets, gaps and cut text on the map, a calendar form in view with its buttons, 56px rating
   buttons, 8 countable segments in each risk bar, control borders, focus ring, bundled fonts. On the
   page of the Master only the conversation may scroll, and the portrait, the bar and the question
   field stay in view. In every view he is called `Mistrz` or `Master` in all texts and labels.
6. **Tutor with a mock model**, on an empty install. A local server on `127.0.0.1:47812` answers
   like an OpenAI-compatible model, the same answer for the same request. The provider is set up in
   the UI and saved in SQLite. A made-up key without a known prefix is pasted into the masked field,
   saved in the keychain, and no 8-character piece of it is in any file of the app data or any table.
   Test connection sends it as `Authorization`. Keys typed into the question and the key field are
   only text. An unmatched question offers 2 or 3 topic chips and a click pins one; a question the
   model links to a topic pins that one. Prościej, Na przykładzie and Analogia send their instructions
   from `build-prompt.ts`. A term in an answer opens its definition, and Escape closes it and returns
   the focus. The same question again starts a quiz without a request, a wrong answer is an Again
   review of the term's card, and the Master goes from neutral to explaining, quiz_challenging and
   encouraging. A pasted key, alone or in a sentence, is blocked: no request, no message, nothing in
   SQLite. Then the conversation moves from the floating chat to the page of the Master and back while
   the model still thinks: the messages, the subject, the draft and the provider form go along, and each
   answer arrives with one request. A double click on the Master over an open chat does not stop it
   either. The export holds the provider and the threads and no piece of the key.
7. **Tutor after a restart**: messages, the pinned topic, the quiz answers and the key status are
   kept. Then the Tutor's views pass the layout checks, with the Master drawn in whole pixels of
   the 64x64 sprite, on 8 pixels of `bg-subtle` without a border, in the corner and on his page. One click on the Master toggles the
   floating chat, and a double click or Enter on ⤢ opens the page. Back leads to the screen behind as it
   was, or to the map of the subject chosen on the page. Escape closes a definition, then the page with
   the chat. Last, Remove key deletes the keychain entry.
8. **Material studio without a model**, on an empty install. The drop zone opens it with a calm card, and so does a file dropped on
   another screen. A PDF
   is dropped and a PPTX, MD and TXT file are chosen in the open dialog, and a transcript is pasted.
   The page gets their text and names, but no path and no bytes. A set written by hand without
   exercises passes 4 of 4 gates. F, Z and Command+2 typed in an input, a textarea, a select and
   editable text do nothing. With a cloud provider the notice names it, and nothing is sent.
9. **Material studio with the mock model**. `scripts/intake-materials.ts` holds the material and the
   answers. A formula gives an exercise with a preview, a sentence copied three times blocks the set
   until it is rewritten, and a lecture in three parts shows its progress, is cancelled and goes on
   without asking for the finished part again. An email address and the word "slajd" raise alerts and
   block all three actions. The marked words, the bytes, the names and the folder of the material are
   nowhere in the app data. Only a copied sentence is, as part of the draft, until it is rewritten.
   Last, the calendar offers the unread lines of a .txt file to the model. Nothing is sent before the
   press on the button, one request after it, and the row that comes back is marked and not yet saved.
10. **The set after a restart**: the draft is back, Study locally fills the tables of migration 0008,
    the map shows the tree and a flashcard is reviewed as `flashcard:<id>`. Export JSON saves the set
    alone. Then a pull request to a mock GitHub on `127.0.0.1:47813`: the public note, the device code,
    the token in the keychain only, the files without flashcards, the link and Disconnect. Another
    restart keeps the subject and the rating, and an empty install imports the set of a friend. There the
    filter of the sidebar is tried on copies of the set with Polish letters in their titles: accents both
    ways, English titles, the Command digit of a filtered row, keys that are only text, the clear button,
    Escape and the hint without a match.
11. **Topics of an own subject**, on an empty install. A subject is added from the sidebar, after a blank
    and a taken name are refused. Three topics get an optional number, one moves up, one is edited, and
    Escape closes a form or a question and gives the focus back. A PDF is dropped and a PPTX, MD and TXT
    file are chosen. Four broken files are refused in words and change nothing in SQLite. The map made on
    the device sends no request, opens on the canvas, and is covered, read and reviewed. No point is named
    after a slide, and the panel of a point shows its whole note and its slide. A restart keeps all of it,
    and an export brings it to an empty install. Below the topics a card counts the files of
    the subject. It starts folded. Return folds it out to every file with its type and its topic as in
    SQLite, and Space folds it in: without topics, without files, with files in one topic and in two, and
    after a topic is deleted. Seven more topics make their list as high as it gets, and no card may cover
    another at the top, in the middle and at the end of the page. Thirty more files, written to SQLite
    by hand, scroll in 40% of the window with Page Down. On the install that got the export, the assessments get a
    subject with an exam alone, one with a project alone, one with both, and two entries without a subject.
    Each cell is measured against the heading of its column, and an empty one stays in its place. There an
    assessment is also added with an hour and a weight, then edited: to the other column, to a subject and
    back to none, with the other rows of SQLite unchanged. A weight of 0 is refused, Escape in a field
    closes only the form, and a completed one stays completed. With a
    model, nothing is sent before the question is confirmed, Cancel keeps the old map, and the new map
    opens. Last, a removed file marks the map as older than the files, and a deleted topic takes its files
    and its map along.
12. **Open-ended tests**, on an empty install with the subject of step 11. Only a model writes the
    questions. Without a provider the tab `Test otwarty AI` has a message and the way to choose a model,
    in both languages, with no start and no scope, and sends and saves nothing. With a cloud provider the
    notice names it. Then the page is told that there is no internet: the notice says so, the button is
    dimmed, and a click on it does nothing. A test that an older version made on the device is written to
    SQLite by hand and opens from the history as it was. With the mock model a server that is down and a
    reply that is no JSON each leave a message, no question and nothing in SQLite. The only choice is the
    scope. A test of the whole starter subject asks about each topic and term in SQLite, one of the topic
    with files about every statement in its map and nothing else, and the next test starts with what was
    asked about least. Each saved question, with its answer and its terms, is one that the mock wrote. F, Z,
    the digits, Space and Escape in the answer field do nothing else, and a typed answer waits while the
    map or another subject shows. Escape closes the question about giving up, then leaves, and giving up
    saves nothing. The self-check shows the reference and the terms used and sends nothing, also without
    internet and with a cloud provider chosen in the middle of a test. A finished test is one row, with
    each answer as typed and judged. The history opens it after a restart too, and an export brings it to
    an empty install. A test of one topic takes one request for questions, and a test of the whole subject
    several, which together hold all of its texts while the screen counts them. Each press on a grade
    sends one. The questions, the score and the reasons are on the screen and in SQLite as the mock gave
    them. A cancelled grade and a reply that is no grade keep the answer. Last, the views of the tab pass
    the layout checks. Nothing in them ends up under the Master, and nothing on the assessments and the
    topics does either.

Every photograph of the run, before it is halved, is compared with the spritesheet: each pixel of the
Master is one square of one color, and each color of the sheet is one color of its own. The snapshot has
the color profile of the display, so the colors themselves are not compared. Every mood has to appear in
both themes.

Every start also checks for console errors, Rust errors and a clean exit. The offline runs must send
no network request, the loopback mock included. The runs of the Tutor, the studio, the topics and the open-ended tests
must send every request to the mocks and none to the trap.

The mock GitHub stands in front of the Rust HTTP plugin, so neither that plugin nor GitHub is covered.
The drag of a file and the native dialogs are not covered either. The double click on the Master is
made of page events, because the native click has no click count.

## When it fails

| Failure                                                                                                                              | Look at                                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `Timed out waiting for ... dataset.screen to be "assessments"`                                                                       | The app did not open its data: `src/app/session.ts`, `src-tauri/src/database.rs`, the newest migration, the `sql:` permissions           |
| `starter subjects ...`                                                                                                               | `src/kb/starter-subjects.ts`, `src/storage/subjects.ts`                                                                                  |
| `choosing ... changes the page`, `... is saved in SQLite`                                                                            | `src/app/DataScreen.tsx`, `src/app/theme.ts`, `src/i18n/`, `src/app/tokens.css`, `src/storage/settings.ts`                               |
| `Cover keeps ...`, `the ratings of ...`, `rated points ...`, `every point pairs ...`                                                 | `src/app/map-state.ts`, `src/domain/cards/`, `src/domain/progress/`, `src/storage/progress.ts`                                           |
| `a card rated in a review session ...`, `the state of every point ...`                                                               | `src/app/app-state.ts`, `src/domain/cards/`, `src/storage/progress.ts`                                                                   |
| `practice starts ...`, `H shows ...`, `the solution ends ...`, `the verdict ...`                                                     | `src/app/exercise-state.ts`, `src/app/ExerciseScreen.tsx`, `src/domain/exercises/task.ts`                                                |
| `a wrong answer ...`, `a correct answer ...`, `attempts and the flashcard ...`                                                       | `src/domain/exercises/attempt.ts`, `src/storage/attempts.ts`, migration 0004                                                             |
| `a due exercise ...`, `the flashcard of an exercise ...`                                                                             | `src/domain/cards/cards.ts`, `src/app/ReviewScreen.tsx`                                                                                  |
| `the typed line ...`, `a line that cannot be read ...`, `"..." is saved in SQLite`                                                   | `src/domain/organizer/quick-add.ts`, `src/app/QuickAdd.tsx`, `src/storage/organizer.ts`, migration 0005                                  |
| `every deadline shows its risk ...`, `rating a topic raises ...`                                                                     | `src/domain/organizer/risk.ts`, `src/app/organizer-view.ts`, `src/app/app-state.ts`                                                      |
| `the calendar ...`, `days with deadlines ...`, `the week view ...`                                                                   | `src/app/Calendar.tsx`, `src/domain/calendar/civil-date.ts`                                                                              |
| `a mouse click on a day ...`, `+ Dodaj zaliczenie ...`, `the form saves ...`, `an open form is in view ...`                          | `src/app/EntryForm.tsx`, `src/app/CalendarScreen.tsx`, `src/app/calendar-focus.ts`, `src/app/calendar-panel.ts`                          |
| `an entry a day later ...`, `another subject for a row ...`, `the same file dropped ...`                                             | `src/domain/organizer/duplicates.ts`, `checkRows` in `src/app/calendar-panel.ts`                                                         |
| `a .txt file from the open dialog ...`, `the preview lists ...`, `only the checked rows ...`                                         | `src/domain/organizer/dated-lines.ts`, `src/app/ImportPreview.tsx`, `importEntries` in `src/app/use-calendar-panel.ts`                   |
| `an empty file, one over 512 KB ...`                                                                                                 | `src/app/calendar-text.ts`, `src-tauri/src/documents/`                                                                                   |
| `unread lines go to the model ...`, `a line read by the model ...`                                                                   | `src/domain/organizer/ai-lines.ts`, `src/app/UnreadLines.tsx`, and `readLinesAsked` in the script                                        |
| `an assessment added on the assessments ...`, `an edit moves ...`, `a weight of 0 ...`                                               | `src/app/EntryForm.tsx`, `src/app/RiskList.tsx`, `src/app/organizer-state.ts`, `src/domain/organizer/entry.ts`                           |
| `risk bars show ...`                                                                                                                 | `src/app/RiskList.tsx`, the risk rules in `src/app/app.css`                                                                              |
| `each subject is one row ...`, `a lone exam and a lone project ...`                                                                  | `COLUMN_OF` and `assessmentRows` in `src/app/organizer-view.ts`, `src/app/RiskList.tsx`, `.subject-table` in `src/app/app.css`           |
| `export holds every row`, or a timeout on `dataset.export`                                                                           | `src/storage/snapshot.ts`, `src-tauri/src/files.rs`, the `files:` permission                                                             |
| `a broken file ...`, `the preview ...`, `the import ...`, `exporting again ...`                                                      | `src/domain/snapshot/`, `src/storage/snapshot.ts`, `src/app/data-transfer.ts`                                                            |
| `nothing overflows ...`, `every control ...`, `no control ...`, `Tab reaches ...`, `a mouse click ...`                               | `src/app/app.css`. The output names the view and the element                                                                             |
| `points on the map keep 8px ...`                                                                                                     | `src/layout/`, and the `.map-node` rules in `src/app/app.css`, which repeat its sizes                                                    |
| `Command+1 ...`, `Command+2 ...`, `the arrow keys ...`, `F shows ...`, `keys typed ...`, `... single-key shortcuts ...`              | `src/app/shortcuts.ts`, `src/app/sections.ts`, and the app menu, which sees Command keys first                                           |
| `typing into the filter ...`, `the filter ignores ...`, `a filtered row ...`, `a filter without a match ...`, `the clear button ...` | `subjectRows` in `src/app/sections.ts`, `src/app/Sidebar.tsx`                                                                            |
| `bundled fonts cover Polish letters`                                                                                                 | The `@fontsource` imports in `src/app/app.css`                                                                                           |
| `a mouse click on the Master ...`, `the thread, its topic ...`                                                                       | `src/app/ChatPanel.tsx`, `src/app/Conversation.tsx`, `src/app/tutor-state.ts`, `src/storage/tutor.ts`                                    |
| `one click on the Master ...`, `a double click on the Master ...`                                                                    | `src/app/AssistantCorner.tsx`                                                                                                            |
| `... page of the Master ...`, `Back leads from the page ...`, `a question asked before a switch ...`                                 | `src/app/ProfessorScreen.tsx`, `src/app/Chat.tsx`, `open-professor` in `src/app/app-state.ts`                                            |
| `the provider chosen ...`, `a key without a known prefix ...`, `Remove key ...`, `Test connection ...`                               | `src/app/ProviderView.tsx`, `src/app/use-tutor.ts`, `src-tauri/src/keychain.rs`. The mock's request log is in memory only                |
| `... topics ...`, `... pins that topic`, `Prościej ...`, `a term in an answer ...`                                                   | `src/domain/tutor/`, `src/app/tutor-session.ts`, and `mockAnswer` in the script, which reads the prompt of `build-prompt.ts`             |
| `... starts a quiz ...`, `a wrong quiz answer ...`, `a finished quiz ...`, `the Master changes ...`                                  | `src/domain/tutor/tutor-machine.ts`, `src/domain/tutor/quiz.ts`, `answerQuiz` in `src/app/tutor-session.ts`                              |
| `a pasted API key ...`                                                                                                               | `keyIn` in `src/app/tutor-session.ts`, `src/secrets/api-key-secret.ts`. Command+V needs the app's Edit menu                              |
| `the material studio ...`, `one click opens manual mode ...`, `the focus stays ...`                                                  | `src/app/IntakeScreen.tsx`, `src/app/IntakeSource.tsx`, `src/app/intake-focus.ts`, `src/domain/kb-intake/edit-intake.ts`                 |
| `the text of a .pdf file ...`, `no path and no bytes ...`                                                                            | `src-tauri/src/files.rs`, `src-tauri/src/documents/`, `src/files/extract-document.ts`                                                    |
| `no text, bytes, name or folder ...`                                                                                                 | The output names the trace and the table. `src/storage/intake-draft.ts`, `src/domain/kb-intake/build-study-set.ts`                       |
| `a cloud provider is named ...`, `the studio sent nothing ...`                                                                       | `src/app/IntakeSource.tsx`, `isOnDevice` in `src/domain/tutor/provider.ts`, `src/app/use-intake.ts`                                      |
| `progress is told ...`, `another try asks only ...`, `material with a formula ...`, `descriptive material ...`                       | `src/ai/distill.ts`, `src/app/intake-run.ts`, `scripts/intake-materials.ts`, and `NOTES_TASK` in the script                              |
| `a sentence that the model copies ...`, `an email address ...`, `studying, the export and the PR ...`                                | `src/domain/kb-intake/review-intake.ts`, `src/app/IntakeGates.tsx`, `src/app/IntakeSteps.tsx`                                            |
| `the study set in progress is back ...`                                                                                              | `src/storage/intake-draft.ts`, `src/app/intake-saves.ts`, migration 0009                                                                 |
| `Study locally ...`, `the applied ...`, `a flashcard asks ...`, `the rating of a flashcard ...`                                      | `src/app/intake-session.ts`, `src/app/app-state.ts`, `src/storage/study-sets.ts`, `src/domain/cards/cards.ts`                            |
| `Export JSON ...`, `the file brings the set ...`                                                                                     | `studySetFile` in `src/app/intake-session.ts`, `src/domain/snapshot/`                                                                    |
| `a new subject needs ...`, `a subject made in the app ...`                                                                           | `src/app/NewSubjectScreen.tsx`, `src/domain/course/new-subject.ts`, `saveNewSubject` in `src/storage/subjects.ts`                        |
| `topics have an optional number ...`, `a topic takes ...`, `a file that cannot be read ...`, `removing a file ...`                   | `src/app/use-topics.ts`, `src/app/TopicsScreen.tsx`, `src/storage/course-topics.ts`, migration 0010                                      |
| `below the topics, a folded card ...`, `a long list of files ...`                                                                    | `src/app/SubjectFiles.tsx`, `subjectFiles` in `src/domain/course/topic.ts`                                                               |
| `no card covers another ...`                                                                                                         | The sticky rules in `src/app/app.css`. The output names both cards and how far the page is scrolled                                      |
| `a map from the files of a topic ...`, `a point shows its whole note ...`, `the map of a model ...`, `topics send nothing ...`       | `docs/map-spec.md`, `src/app/topic-map.ts`, `src/ai/map-topic.ts`, `src/domain/course/`                                                  |
| `Back leads from the map to its topic ...`                                                                                           | `screenBehind` and `ownerOf` in `src/app/app-state.ts`                                                                                   |
| `a test of ... asks ...`, `the next test starts ...`, `the self-check shows ...`                                                     | `src/domain/open-test/`, `src/app/open-test-work.ts`, `src/app/open-test-scope.ts`                                                       |
| `an answer in progress ...`, `Escape closes the question about giving up ...`, `cancelling a grade ...`                              | `src/app/use-open-tests.ts`, `src/app/open-test-state.ts`, `src/app/open-test-focus.ts`                                                  |
| `a finished test is one row ...`, `the history opens ...`, `an export brings the finished tests ...`                                 | `src/storage/open-tests.ts`, `src/app/OpenTestReview.tsx`, migration 0011                                                                |
| `a model is asked for questions ...`, `an answer goes to the model ...`, `a reply that is no grade ...`                              | `src/domain/open-test/prompts.ts`, and `questionsAbout` and `gradeOf` in `scripts/intake-materials.ts`                                   |
| `a new test asks only for its scope ...`, `a test of ... asks about ...`, `a model is asked about a whole subject ...`               | `src/domain/open-test/`, `src/app/open-test-work.ts`, `src/app/OpenTestStart.tsx`, and `questionsAbout` in `scripts/intake-materials.ts` |
| `without a provider there is only a message ...`, `without internet a cloud model ...`                                               | `src/app/OpenTestStart.tsx`, `src/app/use-open-tests.ts`, `src/app/ModelAction.tsx`                                                      |
| `a failed reply and an unusable one ...`, `every question of the finished tests ...`                                                 | `questionsFromModel` in `src/app/open-test-work.ts`, and `questionsWritten` in the script                                                |
| `everything on the assessments, on the topics and in an open-ended test ...`                                                         | The rules for `.page`, `.course` and `.open-test` in `src/app/app.css`                                                                   |
| `before anything is sent ...`, `the approved sign-in ...`, `nothing that GitHub got ...`, `Disconnect ...`                           | `src/app/intake-delivery.ts`, `src/app/IntakeGithub.tsx`, `src/github/`, `src/testing/fake-github.ts`                                    |
| `the link to ... may open in the browser`                                                                                            | `opener:allow-open-url` in `src-tauri/capabilities/main.json`                                                                            |
| `MM-04: one Master is drawn 64x64 ...`                                                                                               | `src/app/Professor.tsx`, and the `.professor` and `.professor-header` rules in `src/app/app.css`                                         |
| `zero mixels: ...`                                                                                                                   | `src/app/mistrz/`, and the `img[data-professor]` rules and the `z-index` of `.corner` in `src/app/app.css`                               |
| `the Master is called ...`                                                                                                           | The `tutor.*` and `settings.provider*` texts in `src/i18n/`, and `NAMES` in the script                                                   |
| `... went to the loopback mock ...`, `no request reached the loopback mock while offline`                                            | The output names the method, host and path. Another process on port 47812 also breaks it                                                 |
| `Timed out waiting for [innerWidth, innerHeight] ...`                                                                                | `Resize` in `src-tauri/src/verify.rs`                                                                                                    |
| `no console errors`                                                                                                                  | The message in the output. `CSP blocked` means the page tried to load something remote or inline                                         |
| `no network requests`                                                                                                                | The offline build contacted a host. Find the call and remove it                                                                          |
| `trap sees WebKit traffic` times out                                                                                                 | The proxy setting no longer reaches WebKit, so `no network requests` proves nothing until this is fixed                                  |
| `EADDRINUSE`                                                                                                                         | Another run is still using port 47811 to 47813                                                                                           |

## Checking something new

`scripts/verify-offline-boot.ts` finds elements by `data-*` attributes, never by text or class. Add
the attribute to the UI first, then:

- **A feature**: write a `check...` function and call it inside the `runApp` block in `main` that has
  the data it needs. Use `app.click`, `app.waitForValue` and `readDatabase`.
- **A screen or a state of one**: add it to `VIEWS`. It is then measured and photographed in every layout.
- **A layout rule**: add it to `INSTALL_AUDIT`. Break the rule once to see it fail.

The script sends JSON commands to `src-tauri/src/verify.rs`, which exists only in debug builds made
with `--features verify`:

- `{"command":"eval","script":"..."}` returns the value of a JavaScript expression in the page.
- `{"command":"resize","width":1280,"height":800}` sets the size of the page.
- `{"command":"click","x":10,"y":10}` and `{"command":"key","text":"3","code":20,"mod":true}` send real
  mouse and keyboard input. `code` is the macOS virtual key code and `mod` holds Command.
- `{"command":"choose","path":"/abs/lecture.pdf"}` decides what the next open dialog picks. It counts
  for one dialog, and without it, or with `null`, the dialog counts as cancelled.
- `{"command":"drop","path":"/abs/lecture.pdf"}` drops a file on the window and returns whether the
  page was waiting for one. The drag itself is not simulated.
- `{"command":"snapshot","path":"/abs/file.png"}` saves the page as an image.

The save dialog cannot be clicked in a check. In these builds the path comes from
`MINDMAP_VERIFY_SAVE_PATH`, and without the variable the dialog counts as cancelled.
