# Dom, the desktop companion (Linux, macOS, Windows)

## Install (one line, then it is an app)

| System | Paste this |
|---|---|
| macOS (Terminal) | `curl -fsSL https://raw.githubusercontent.com/agarwalsoham993/dummy/mac/install.sh \| sh` ([step-by-step guide](README.md#dom-on-a-mac)) |
| Linux | `curl -fsSL https://raw.githubusercontent.com/agarwalsoham993/dummy/mac/install.sh \| sh` |
| Windows (PowerShell) | `irm https://raw.githubusercontent.com/agarwalsoham993/dummy/mac/install.ps1 \| iex` |

A Mac needs nothing first: the installer brings its own Node and Python into `~/.clawd/runtime`, checked against fixed checksums, and never uses Homebrew, git or
Apple's developer tools. Linux needs git, Node 22.12+ and Python 3.9+ (the installer tells you what is missing); Windows needs git, Node 20+ and Python 3.9+ (winget adds them).
It puts everything in `~/.clawd` (Windows: `%LOCALAPPDATA%\Dom`), builds the app there, and adds **Dom** to your apps: Applications on a Mac,
the Start menu on Windows, the app grid on Linux. Nothing is installed system-wide and nothing needs sudo, except one optional step on Ubuntu 24.04+
(the installer asks first). Run the same line again to update: the new version is built beside the one you have and swapped in at the end, so a failed update leaves the old one working.
Only what Dom itself uses is kept afterwards (Electron and the animation library; `electron/scripts/slim.mjs`). To remove it, see **Removing Dom** below.
Change the branch name in the address to `main` once this is merged.

## Removing Dom

Two steps, so nothing is deleted by surprise. Use the same address as the install line, with `sh -s -- <flag>`:

| Command | What goes | What stays |
|---|---|---|
| `... \| sh -s -- --uninstall` (Windows: `$env:CLAWD_UNINSTALL=1` before the line) | The app (`~/.clawd`, `~/Applications/Dom.app` or the Start menu entry), the launcher, the "start when I sign in" entry, and on Linux the four GNOME shortcuts Dom added (your own shortcuts stay) | Your settings, saved API keys, chats, feedback, voice model and caches |
| `... \| sh -s -- --purge` (Windows: `$env:CLAWD_PURGE=1`) | Everything above **and** all Dom saved: `~/.config/desktop-companion` (settings and encrypted keys; Mac: `~/Library/Application Support/desktop-companion`), `~/.local/share/claude-companion` (chats, feedback, voice model), `~/.cache/claude-companion` (usage, answer cache, notes copy, Dom's own agy/Claude/Codex sessions) | Your notes folder, anything in a `Confidential` folder, and the sign-ins of the `claude`, `codex` and `agy` programs themselves (they belong to those programs) |

Things the script cannot do alone:
- **Ubuntu 24.04+ sandbox rule.** If you allowed it during install, the uninstall offers to remove `/etc/apparmor.d/desktop-companion-*` (it needs your password; with no terminal it prints the exact command).
- **Linux keyring.** Delete the entry "desktop-companion Safe Storage" in *Passwords and Keys* if you want no trace. It no longer protects anything once the data is gone. (A Mac purge removes it from Keychain itself and resets Dom's Screen Recording, Microphone and Automation permissions; remove Dom from the Accessibility list by hand.)
- **Ollama and the free-tier accounts** are not Dom's: remove them with their own tools and delete any API key you created at the provider.
- Dom keeps nothing outside the folders above. To check after a purge: `ls ~/.clawd ~/.config/desktop-companion ~/.local/share/claude-companion ~/.cache/claude-companion` should find none of them.

**Using it like a background app.** Open Dom from your apps: a small panel shows with an On/Off switch (Off = only the tray or menu-bar icon runs, nothing else),
**Start when I sign in**, Settings and Quit. Starting at sign-in is off until you switch it on, and then it starts quietly with no panel.
To bring the panel back: click the tray icon (Windows), choose **Show the panel** in the menu-bar menu (macOS), or open Dom again (all three). On a Mac there is no Dock icon.

| | Linux | macOS | Windows |
|---|---|---|---|
| Chat with Gemini API keys, model order, usage dial | yes | yes | yes |
| agy, Claude Code and Codex brains (sandboxed: bwrap on Linux, `sandbox-exec` on a Mac) | yes | yes | no |
| Screenshot for the next question | yes | yes (asks for Screen Recording once) | yes |
| Form filling in Dom's own browser | yes | yes | yes |
| Control screen (mouse and keyboard on any app) | yes (GNOME portal) | yes (needs the Accessibility permission; one monitor) | no |
| Wake word ("Hey Claude") | yes (`arecord`) | yes (Dom's own microphone page; asks for Microphone) | no |
| Open apps by name | yes | yes | yes |
| Pause / next / what's playing | any MPRIS player | Spotify, Music | one play/pause key (it toggles), next, previous; no "what's playing" |
| Volume, mute | yes | yes | steps of 2% by key press; mute toggles |
| Dark / light mode | GNOME | yes | yes |
| Timers and reminders | work even if Dom is closed | shown while Dom runs; one that came due while it was closed is shown at the next start, with its time | same as Mac |
| Speak answers | speech-dispatcher | `say` | built-in Windows voice |
| Global keys | GNOME shortcuts: Super+Shift+C / V / S / X | Cmd+Option+C / V / S / X | Ctrl+Alt+C / V / S |

The Mac column is checked on a real Mac runner on every push (`.github/workflows/mac.yml`, see the macOS section for exactly what that proves and what it cannot). The Linux column is checked on Ubuntu on every push (`.github/workflows/linux.yml`: all test suites on a virtual screen, and the one-line install, a failed update, an update and the removal). The Windows install line, a failed update, an update while Dom runs, the removal, and the tests of My day, files, watching and the menu run on a real Windows machine (`.github/workflows/windows.yml`, first green in run 52896221843). The rest of the Windows column (volume, media keys, voice, dark mode) is only checked by tests that assert which command would run; nobody has used it on a PC yet. Feedback from there is welcome (use the Feedback button).


A small mascot that floats on the desktop and answers questions from your Obsidian vault.
The model reads a copy of the notes outside `Confidential/`, with the values from your details file replaced by placeholders.

## How it works

1. `pii/brain.py` copies every note outside `Confidential/` into a cache, replacing your personal details with `{{key}}` names.
2. For each question it picks the few notes that share the question's rarer words and puts them, plus a list of all note names, in the prompt.
3. The Antigravity CLI (`agy`) runs inside `bwrap` (on a Mac: `sandbox-exec`, see the macOS section) and stays running between questions. It sees no files of yours at all, only the prompt.
4. The reply comes back with `{{key}}` names; local code fills in the values for display. If the reply names a note it was not given, that note is sent and the question asked once more.

Speed: about 3-4 s per answer (8 s when the follow-up runs). The first question after start-up waits for `agy` to warm up (~10 s). A fresh `agy` session starts every 6 questions so prompts stay small.

## The mascot

If `electron/mascot/claude/claude-art.js` exists (a local GSAP version of Claude's pixel mascot, kept out of git because the character is Anthropic's), it replaces Sprout; otherwise the page logs one missing-file error and uses Sprout.

Sprout, an original character (`electron/mascot/art.js`, `art.css`). Open `electron/mascot/sheet.html` in a browser to see every mood.

- Idle: still. It blinks at uneven gaps, its eyes follow the cursor, and every 25-45 s it looks around, sways its leaf or hops.
- Listening (input open), thinking (leaf twirls), talking (mouth moves while the answer types out), a happy hop when the answer is done, sad on an error.
- Asleep after 3 minutes unused, woken by hovering over it.
- Endless motion only while thinking or talking: in a transparent window it cost ~35% CPU, idle is now ~4%.
- Pet it: double-click, or stroke it (move the pointer back and forth over it). Pixel hearts float up and it does a
  happy double-jump; three pets within 3 s make it annoyed (after malzinger/clawd-pet, MIT).
- While Dom itself works on your request it sits at its laptop and types. Claude Code: confetti when a turn
  finishes, waving while it waits for you.
- Drag Dom itself to move it (a click still opens the panel).
- While you use the laptop it plays (Normal: every 6-12 s): sports (dribble, jump rope, kick, push-ups, juggling)
  and time pass (sweep, conduct, read, stretch); it walks, often to a screen edge, and climbs the wall there. Asleep after 10 minutes without you; moving the mouse wakes it.
- `prefers-reduced-motion` turns all motion off.

## Set up

Needs Python 3, Node 22, and one of: a signed-in `agy`, Claude Code, or a Gemini API key. On Linux also `bwrap` and `xdg-dbus-proxy`; macOS uses its own `sandbox-exec`.

Put your details in `~/Obsidian/Main/Confidential/Severity1/details.json` (flat JSON, for example
`{"name.full": "…", "email.primary": "…", "phone.primary": "…", "dob": "YYYY-MM-DD"}`).

```bash
python3 pii/brain.py check        # private paths hidden, copy is clean
cd electron && npm install && npm run companion
```

On Ubuntu 24.04 and later, run this once first: `sudo sh electron/scripts/allow-sandbox.sh`.
It adds an AppArmor rule that lets Electron's sandbox run (Ubuntu blocks it by default), so the app keeps its sandbox on.

The first start opens **Setup**:
- **Brain.** Choose one:
  - `agy`: your Google sign-in, about 3-7 s per answer.
  - Claude Code: run `claude setup-token` and paste the token.
  - A Gemini API key: one direct request, about 1 s.

  Tokens and keys are encrypted with the system keyring (Electron `safeStorage`). They are never shown again and reach `brain.py` only over stdin.
- **Vault folder.** **Use my notes** turns personal answers on or off.
- **React to my Claude Code sessions.** Optional. It reads only tool names from Claude Code's local logs.

Bind a desktop keyboard shortcut to `electron/scripts/companion.sh --toggle-talk` to open the input.
`companion.sh --setup` opens Setup again.

## The panel

Click the mascot to open it; Esc or ✕ closes it. The window is always exactly as big as what is drawn, so the empty
corners never block clicks on the desktop. It grows away from the nearest screen edges (drag the mascot by the dots,
or the panel by its header) and remembers where you left it.

- Answers are shown as Markdown (headings, lists, code, links; https links open in your browser), built as page
  elements, never as HTML. Earlier questions and answers stay above while the panel is open; closing it or **+**
  clears them from the screen.
- Enter sends, Shift+Enter adds a line.
- **Previous chats**: the clock button in the panel's header lists them; click one to continue it, ★ to keep it
  forever, 🗑 (twice) to delete it.
- **Memory.** Chats are kept in `~/.local/share/claude-companion/chats/` (one file per chat, mode 600), in the
  redacted form the model saw: placeholders, not your details. Recent turns go with each question; when a chat gets
  long, its older part is summarised by the smallest model after the answer is shown (needs a Gemini key; with agy
  or Claude Code the session's own memory carries it). Opening the panel shows the current chat (or the newest one
  from the last 6 hours); **+** starts a new one.
- **Notes only when needed.** General questions go out with no notes and no vault map. Notes are added when the
  question is about you ("my…", "have I…", a note's name), or when the model answers `NEED_NOTES`. What you say in
  the chat comes first; notes are background.
- **Models.** With the Gemini API: Flash-Lite for everything (chat, summaries, voice, form and screen plans). Measured on an
  8-field form: Flash took 58-62 s per plan (past the 60 s limit, so filling failed), Flash-Lite 1.7 s. A model
  chosen in Setup is used for everything; `COMPANION_PLAN_MODEL` overrides the plan model.
- **Logs** (timings and counts only, never text): `~/.cache/claude-companion/logs/brain.log` (route, model, seconds,
  tokens) and `act.log` (page snapshot, screenshot, plan, each step, and how long the cards waited for you).

## In the input card

- **🎤 Speak**: click, talk, click Stop (at most a minute). The recording goes to Gemini to be written down
  (needs a Gemini key in Setup, whichever brain answers), then it is asked like a typed question.
- **📷 Screen**: GNOME's own picker (region, window or screen) through the desktop screenshot portal. The image goes
  with your next question only, and the file the portal saved is deleted right away. **A screenshot is sent as it is:
  personal details on screen are not hidden.** Works with the Gemini API and Claude Code brains; agy is text only.
- Under an answer: **Copy**, and **Read aloud** (local `spd-say`; the text goes over stdin, nothing leaves the laptop).

## Several providers at once

In Setup choose **Several providers at once** and connect any of: agy, Claude Code, Codex (all three on Linux and macOS, not Windows), Gemini API,
OpenRouter, Cohere and Ollama (a model on this computer). The list order is the priority. For each request Dom uses the first provider that can do the job:
enabled, has a key, can read a screenshot when one is attached (agy and Codex are text only; voice input is Gemini only).
If it fails (quota, overload, bad key, no answer in time) the next one answers, and the failed one goes to the back for a
while (2 minutes after a quota error, 10 after "no credit", an hour after a rejected key) so the next questions do not wait
on it again. A bad request (400) is not retried elsewhere. A provider that answers sees the chat history in the prompt, because
a different one may answer next time.

**Provider usage** (Setup, when this mode is on) shows per provider: requests, errors and tokens today and in total, how often it
answered as a backup, its average speed and whether it is paused. OpenRouter also shows its own spend and the credit left (read
from its key endpoint). Counts are kept on this computer in `usage.json` (no text). Keys for OpenRouter and Cohere are stored
encrypted with the system keyring and are never shown again.

**Dashboard.** Settings → **Open dashboard** opens a separate window (created on click, gone when closed; no background work).
It shows requests, success rate, tokens, typical and slow times, a per-day chart, each provider's state with on/off and order,
credits and spend (OpenRouter reports real spend and remaining balance; Gemini shows today's request count; subscriptions and
Cohere have no per-token balance to show, so there is a link to each billing page), models used, and error analysis with plain hints.
It is built from `events.jsonl` in the cache folder: one line per provider attempt with counts, timings and error text only,
never questions or answers; the file stays under 600 KB. **Export CSV** and **Clear history** are in the window.

**Chats and Storage tabs.** The same window has a **Chats** tab (search inside questions and answers, a 14-day chart, Export as
Markdown, Delete, Delete all) and a **Storage** tab (size of chats, feedback, voice model, notes copy, logs, request history, brain
sign-ins; open or clear what is safe to clear). Open them from the tray (Dashboard…), the home window, Settings, or by typing
`/dashboard`, `/chats`, `/storage` or `/settings` in the chat box. `details.json` is deliberately not shown or edited there.

**Pasting.** Ctrl+V of an image in the chat box attaches it like a screenshot. Pasted text of 500 characters or more stays out of
the box as a `[Pasted text #1 · N chars]` chip and the full text goes with the question (up to 20,000 characters).

## No subscription needed (free-first)

Setup opens with **No subscription needed**: links to get each free key, plain limits, and one button, **Use the free setup**, that turns on
Gemini, OpenRouter, Cohere and Ollama in that order and leaves Claude Code, Codex and agy off (add them in Setup only if you already have them).
New installs start this way. Order of use: the first provider in your list that can do the job; a failed one goes to the back for a while.

| Provider | What you need | Limit (from the provider's own docs, read 2026-12-15) |
|---|---|---|
| Gemini API | free key, aistudio.google.com/apikey | Google sets and changes it; **not verified here**, AI Studio shows yours |
| OpenRouter | free key; Dom asks for `openrouter/free` (its router over free models) | 50 requests a day without credit, 1,000 a day after buying credit |
| Cohere | trial key | 20 requests a minute, 1,000 a month; trial keys are for testing, not commercial use |
| Ollama | install from ollama.com, `ollama pull llama3.2` | none; slower; works offline and on a Mac |

**Ollama** (`pii/providers.py`): Dom finds it at `127.0.0.1:11434` (`COMPANION_OLLAMA_URL` changes it in tests), lists installed models (`/api/tags`) and
asks each whether it has `vision` (`/api/show`); a screenshot only goes to a model that does. It is **always the last fallback**, whatever the saved
order, so Dom still answers on a plane or when every free quota is used.

**Cost guard.** Only OpenRouter can charge, and only for a model without `:free`. Dom reads the cost each answer reports, adds it up per day and
per month, and skips OpenRouter once a cap is reached (default **$0.50 a day, $5 a month**; change in Setup > Providers; 0 means never spend). The next
provider answers. The dashboard shows spend against the cap and "PAUSED". One request can overshoot a cap by its own cost. Free models never count.
Clear cache keeps the spend record, so it cannot be used to lift a cap. A different model per task is already possible through the per-task order
(`routing`); not exposed in Setup.

## What data Dom uses and why

| Data | Where | Why | Leaves the computer? |
|---|---|---|---|
| Your question, recent turns | chat file `~/.local/share/claude-companion/chats/` (redacted, 0600) | so a follow-up makes sense | Yes, to the provider that answers: the last turns (6,000 characters; only the newest 2 answers in full, older ones cut to 300) or a summary |
| Chat summaries | in the chat file | cheaper than resending old turns | Made by the small Gemini model (needs a Gemini key) |
| Your notes | redacted copy in the cache folder | answer about you | Only when the question is about you, and then only the matching paragraphs: up to 4 notes, 1,800 characters each, 6,000 in all (before: up to 6,000 each, 10,000 in all) |
| Answer cache | `cache/answers.json` (0600) | the same prompt is answered once: 200 entries, 7 days; never with a screenshot, in Setup's Test, or for time-bound or "give me something new" questions | No. Cleared by **Clear cache** |
| Usage and spend | `usage.json`, `events.jsonl` | dashboard, caps | No (counts and timings, never text) |
| Screenshot | not kept | the Screen button and Control | Yes, as it is (not redacted), with that one question |
| Voice | not kept | Speak | Yes, to Gemini |
| Folder runs | files you choose; results and `.dom-batch.json` in the folder you choose | /batch | Yes: up to 24,000 characters of each file (redacted) to the provider that answers |
| Keys | system keyring (Electron safeStorage: Keychain on a Mac) | sign in to providers | Only to their own provider |
| Your details file | read by `pii/pii.py` only | hide and fill personal details | Never: only `{{placeholders}}` leave |
| `Confidential/` folders | never opened, listed or searched, by chat or folder runs | | No |

Free tiers can use what you send to improve their products (Google says so for its free Gemini tier; check each provider's terms: I did not verify OpenRouter's
or Cohere's data terms). With only Ollama nothing leaves the computer.

**Measured on synthetic data** (`npm run bench:ctx`, fake provider, tokens estimated as characters / 4, not a real tokenizer):
a question that needs 4 of 6 long notes and a 10-turn chat: prompt **15,375 -> 10,977 characters (-29%)**, about 3,843 -> 2,744 tokens.
40 questions drawn from 10 distinct ones: **40 -> 10 requests** with the cache (a real person's repeat rate will differ; not measured on real use).

## Finding out what Dom can do

Type `/` in the chat box for a menu of everything Dom does itself; keep typing to filter (`/tidy`, `/quiz`), arrows and Enter choose, Escape closes it. An entry with `…` goes into the box for you to finish.
`help` or `what can you do` lists it all. **`check yourself`** (or `/check`) goes through what Dom needs on this computer (Python, encrypted key storage, a provider, notifications, shortcuts,
the Mac permissions, the name recogniser, the document index) and says how to fix what is missing. It sends nothing and asks for no permission. Code: `electron/companion-check.ts`. A test (`scripts/menu-smoke.mjs`) checks that every command in that list is really understood.

## Updating Dom from the chat

- **`check for updates`** asks GitHub which version is newest and lists what changed. Dom never asks by itself.
- **`update yourself`** shows a card with both versions and what will run. After you approve, it runs the installer of exactly that version, closes, and opens again by itself; settings, keys and chats stay. If the
  installer fails, the version you have keeps running (log: `update.log` in the logs folder). Not on Windows, where you paste the install line again.
- Code: `electron/companion-update.ts`; tests: `node scripts/update-smoke.mjs`, and `scripts/update-e2e.mjs`, which really updates an installed Dom on the test machines.

## My day: deadlines, focus, flashcards

Three things that help you get through a day, all kept in one local file (`day.json`, mode 600, next to your chats). No AI and no network, except where noted.
Type them as they are; anything longer goes to the AI as before.

- **Deadlines.** `essay due friday 5pm`, `lab report is due on 12 jan`, `project demo due in 3 weeks`, `8/1` (day/month). Dom always answers with the full date, so
  a misread one is easy to spot. It reminds you the day before and two hours before (or at 9:00 the day before and that morning when you gave no time). `what's due` lists them,
  `done with essay` ticks one off; if two fit, it does not guess.
- **Focus.** `focus 25`, `focus 50 on thermodynamics` (1 to 180 minutes), `stop focus`. Dom sits down and works next to you: no strolling, no water reminders, minutes left on its badge.
  On GNOME notification banners are off until the end. The way back is set up before anything changes: a system timer turns them on again even if Dom is killed, and Quit, Sleep and
  *stop focus* do it at once. If you had them off already, Dom leaves them alone. A deadline that falls inside the session is named at the start.
- **Flashcards with spaced repetition.** Click **Cards** under an answer (or type `make cards from that`): the AI turns that answer into cards (one request, the same privacy rules as a question).
  Or type `card: question = answer`. `quiz me` shows a question; you check yourself: **Again** (1), **Got it** (2) or **Easy** (3), Escape stops. A card you know comes back after 1, 3, 7, 16, 35, 90 and
  180 days, a missed one the same round and again tomorrow. At most 15 new cards a day, so a big import does not bury you.
- **`my week`**: focus time next to the week before, cards, what you finished, what slipped and what is due in the next 7 days.
- **`export my deadlines`** saves `dom-deadlines.ics` in Downloads. Click the chip to add them to your calendar, or send the file to your phone. Each deadline keeps its own
  number, so calendars that follow the standard update it when you import a newer file. The reminders are in it too.
- **`import my calendar`** reads the newest `.ics` file in your Downloads (`import deadlines from moodle` picks one by name): export it from Moodle, Canvas, Google or Outlook first. A card lists what would be added
  before anything is. Importing a newer file updates what is already there. Entries that repeat are counted and left out. Nothing is sent anywhere.
- **`today`** (or `where was I`): what is due this week, cards waiting, focus minutes, your last chat and recent file names (from GNOME's own recent list; nothing under a `Confidential` folder).
- **It feeds itself.** A `/batch` run with **Flashcards** puts its cards in your deck, one with **Deadlines** adds the dates that are still ahead: point it at a course folder once and Dom has the term.

The dashboard's **My day** tab (`/day`) edits all of it. Limits: 500 deadlines, 3,000 cards; reminders come while Dom is running; quiet notifications are GNOME only.
Tests: `node scripts/day-smoke.mjs` (rules and engine, no window) and `npm run test:app` (the real app in a throwaway home folder on a virtual screen).

## Watch something for me (no AI)

- **A program**: `tell me when train.py finishes`, `tell me when blender is done`. Dom finds it among **your own running programs** by its exact name or the script it runs, and tells you when it ends and how long it ran.
  It can see that a program ended, not whether it worked. If nothing by that name is running, the sentence goes to the AI as usual.
- **A download**: `tell me when my download is done` (unfinished files of Chrome, Firefox and Safari in your Downloads folder).
- **A web page**: `watch https://uni.edu/grades for results` tells you when that word appears; without `for …` it tells you which lines are new (lines that are only numbers, dates or times do not count).
  https only, a look every 15 minutes, for 14 days at most, and it survives a restart. The site gets an ordinary visit from your address without your sign-in, so pages behind a login cannot be watched; pages drawn by a
  script have no text to compare, and Dom says so.
- `what are you watching`, `stop watching`, `stop watching blender`. Eight at most. A timer runs only while something is watched. Code: `electron/companion-watch.ts`, tests: `node scripts/watch-smoke.mjs`.

## Files: find one, tidy Downloads (no AI)

- **Find by what you remember**: `find the pdf about thermodynamics from last week`, `where is my resume document`, `find my latest screenshot`, `find photos from march`. Name a kind of file (pdf, document, slides,
  spreadsheet, photo, screenshot, video, zip, file, download) and a word from its name or a time. Dom looks at **names and dates only**, never inside a file, for at most 4 seconds, and shows up to 5 as chips:
  click to open, or drag one into another app. Hidden folders, code dependencies, links and `Confidential` folders are never entered, and files that run (scripts, installers) are never offered.
- **Find by what is written inside**: `find the pdf that mentions Lyapunov`, `search my documents for state space`, `find my slides that mention PID from last week`. Dom asks the index your computer
  already keeps for its own search (GNOME's LocalSearch, Spotlight on a Mac) and gets file names back; it reads no file, keeps no index and sends nothing. All the words must be in the file (for LocalSearch the name counts too).
  Only what the system has indexed can be found: on Ubuntu that is PDF, Word, PowerPoint and text, not LibreOffice files; scans have no text. `Confidential` folders are left out: on Linux already in the
  question, on a Mac from Spotlight's answer before anything is shown. Not on Windows. Code: `electron/companion-inside.ts`, tests: `node scripts/inside-smoke.mjs`.
- **`tidy my downloads`**: a card first shows what would move where (Documents, Slides, Spreadsheets, Images, Videos, Audio, Archives, Installers), in every permission mode. Exact copies (same size and same content) go to
  `Duplicates` for you to delete. Files from the last hour, unfinished downloads, folders and unknown kinds stay. A move can never replace a file, and nothing is ever deleted.
- **`undo tidy`** puts the last tidy back, also after a crash half way or days later. Files you moved or deleted since stay as you left them; one whose old name is in use again stays in its new folder.

Tests: `node scripts/files-smoke.mjs` and the real app in `npm run test:app`. Code: `electron/companion-files.ts`.

## Run on a folder (`/batch`)

Type `/batch` in the chat: pick the folder with the files, a folder for the results, and what to make: **Summaries**, **Flashcards** or **Deadlines**
(one combined `ALL-deadlines.md` too). It reads `.txt .md .rst .csv .tex .docx` and PDFs with text (needs `pdftotext`: `apt install poppler-utils` or `brew install poppler`;
scans need OCR first and are skipped with a reason). Results go to `<results>/<task>/` as new files; your originals are never touched, a results folder inside the source
is refused, and a file that is already there and not Dom's own is never replaced (it gets `-1`). `/batch stop` or the **Stop** button saves the place.
It is **resumable**: `.dom-batch.json` records each file; run `/batch` again with the same folders and only the missing or changed files are done (failed ones are retried).
Each file goes through the normal provider fail-over (and so the spend cap); a file is retried twice, and two files in a row failing for quota, credit or no provider
**pause** the run instead of hammering. Progress, failures and the final count show live in the work log. It is `pii/batch.py` run as its own process,
so the chat stays usable; tests: `python3 pii/batch.py selftest` (resume, failure, collision, quota pause, refusals) and `node electron/scripts/batch-smoke.mjs`
(whole path against a stand-in Ollama). Long files: only the first two thirds and the last third of 24,000 characters are read, and the result says so.

## macOS

**How the Mac side is tested without a Mac** (all in `.github/workflows/mac.yml`, on GitHub's real Macs): every push runs
the build, window checks, the helper's real CoreGraphics calls, the sandbox, the install/update/uninstall/purge cycle and the voice
rules on **both an Apple-silicon and an Intel Mac** (GitHub's Apple-silicon pool is often full; the Intel pool is separate, so a run can
still prove things when one is unavailable). `test:mac-events` posts a real click, typing, a shortcut and a scroll into a real window and
checks what arrived (Retina point mapping, scroll direction included). Three more things that used to need a person are tested by machine too:
**the real microphone** (`mac-mic-e2e.mjs`: a virtual audio cable is speaker and microphone, so sound that is played arrives at Dom's real microphone; the name is heard, and ignored when another program plays it),
**what VoiceOver reads** and **the microphone prompt** (`mac-person-check.mjs`: every control has a name; macOS shows its prompt with Dom's name and reason, the test presses *Don't Allow*, and Dom explains how to allow it; on macOS 15, because GitHub's macOS 26 machines show that prompt to no app at all).
What no hosted Mac can show: a person pressing *Allow*, a real sign-in of agy, Claude Code or Codex, hearing across a real room, and how VoiceOver sounds. `sh electron/scripts/mac-selftest.sh` runs
everything that can be checked on that Mac in one go and prints what to do by hand.

The same features as Linux are built for a Mac. The proof machine is GitHub's Mac runner (`.github/workflows/mac.yml`, jobs `mac` and `install`, on every push).
**Run 51686959685 is green in full**: every step of both jobs on Apple silicon (macOS 26) and Intel (macOS 15), with My day, Files, Watch and the `/` menu in it. GitHub's Macs are often all busy, and a job is then cancelled with
"job was not acquired" before it starts; `gh run rerun <id> --failed` asks again for just those jobs. **Run 51712482631** adds the whole app driven
like a person would (`npm run test:app`, all 19 checks, with Control asking first every time) on both Apple silicon and Intel; its Apple-silicon `install` job was still waiting for a machine.
**Run 51740064244** repeats the whole `mac` job for the Mac branch on both kinds. **Run 51756190847** is the first that installs Dom like a new MacBook owner (no developer tools, no
Homebrew, the one line from the README) and then opens the *installed* app and looks for its windows. Its first try (run 51754884111) found that the installed app had never been able
to start on a Mac: the older install checks named below only saw that a process was running, which an error box also satisfies. The last column lists what no hosted Mac can show.
**Run 53011506087** adds the real microphone, the names VoiceOver reads (113 controls, none without a name), the microphone prompt answered *Don't Allow* (macOS 15) and `update yourself`
(the new version in place, Dom closed and open again by itself, every setting kept) on Intel with macOS 15 and 26; its Apple-silicon jobs were still waiting for a machine. The names and the prompt also passed
on Apple silicon with macOS 15 in run 53007953772.

| Feature | How it works on a Mac | Green on the Mac runner (run id) | Not proven |
|---|---|---|---|
| agy, Claude Code, Codex | `pii/macbox.py` runs them under `sandbox-exec` with a generated profile: writes only in their private home under `~/.cache/claude-companion` and temp, your home folder unreadable (file names still visible), network open, clean environment. Keys stay in Electron safeStorage (Keychain); Claude's token goes in on stdin, never a file | step "CLI sandbox": a fake CLI writes inside its home and temp, is refused outside it, cannot write to or read your home, cannot see the parent's environment, reaches the network and answers on stdin: **run 49540867196** (and the same checks printed ok in run 49566146321). The later change that starts the CLI inside its home is not yet green | the real CLIs' sign-in; that each CLI still works with your home unreadable (Claude Code installed by npm/nvm lives under your home, which the sandbox cannot read: use its own installer); that the Keychain service name `gemini` is right |
| Control screen | `electron/scripts/remote_mac.py` (Python and ctypes, no packages) posts CGEvents with the same JSON-lines protocol as `remote.py` (one shared command loop). Positions use points, so Retina works. Screenshots come from Electron (main display). Needs **Accessibility** for Dom | **runs 50142554803 and 50120169410** (Apple silicon, macOS 26; the first also on Intel with the latest code) and **run 50115761068** (Intel, macOS 15): a real click landed where aimed, typing arrived as the typed text, Control+Tab arrived with Control held, a scroll "down" arrived with positive deltaY, the helper reports the display in points, and the screenshot is a real image | natural-scrolling users (a posted event is not the trackpad); you switching Accessibility on for Dom (needs a person). That this permission is the one that counts is shown: in **run 51756190847** the same Python was allowed when the shell started it and refused when an app without the permission started it, so macOS judges the helper by the app |
| Wake word | no `arecord`: a hidden page (`mascot/tap.html`, getUserMedia and an AudioWorklet) sends 16 kHz mono audio to `pii/listen.py` on fd 3 only while listening; Vosk runs locally as on Linux. The installer adds the recogniser | **runs 50115761068 and 50120169410**: the audio page and framing, and macOS `say` speaking the name into the real Vosk model, which heard it. That run also found that `vosk` 0.3.45 has no Intel-Mac build, so the installer now falls back to 0.3.44. **Run 53011506087** (Intel, macOS 15): the whole app with sound arriving at the real default microphone: the name is heard, ignored when another program plays it, heard again when nothing else plays, also on a device that is microphone and speaker in one, and no audio is lost on the way | hearing you across a room (a person is needed). The real input path was opened on a real Mac: macOS reported access granted and `getUserMedia` returned the real default input at 48 kHz (probe run 50126482879; the app resamples to 16 kHz in the audio worklet, tested with a fake microphone) |
| Shortcuts | `Cmd+Option+C` open, `V` speak, `S` screenshot, `X` Control screen, registered by Electron while Dom is awake | **run 50115761068** (all four register with macOS). **Run 51758109613** (macOS 26, Apple silicon and Intel): all four pressed as real key events with the installed app: C opens the chat, V and S reach the microphone and the screenshot, X only shows the approval card and Control stays off after Deny | |
| Start at login, menu bar, no Dock icon | Electron login item, tray template icon, `LSUIElement` | job `install`: bundle id, `LSUIElement`, microphone text, signature, starts and stays up, update over an existing install, uninstall and purge: **run 51686959685** (Apple silicon and Intel; it did not notice that the app showed only an error). **Run 51756190847** (Apple silicon on macOS 15, Intel on macOS 15 and 26): the one-line install on a bare Mac, first start opens Settings, reopening brings the panel back, no Dock icon, one copy only, a failed update leaves Dom working, an update keeps the signature, uninstall and purge . **Run 51758109613** (macOS 26, Apple silicon and Intel): the same whole install job, and *Start when I sign in* registers Dom with macOS and switches off again. **Run 51777948474** (Intel on macOS 26, Apple silicon on macOS 15; the shortcuts and the sign-in switch passed there too): a real click on the menu-bar icon opens its menu, and real clicks on *Show the panel* and *Quit* there do that. **Run 52896221841** (Intel, macOS 15): all 17 checks of the installed app, with the menu bar, the shortcuts and the sign-in switch in it. **Run 52898384673**: the same 17 on Apple silicon with macOS 15 and 26, menu-bar click included | Dom starting after a real sign-in |
| Search inside documents | Spotlight (`mdfind`) | the same question answered on a real Mac (Intel, macOS 15, run of 31 December 2026) once its index was built: found by its text, two words together too. The last step of job `mac` repeats it with a `Confidential` file next to it | how long a new Mac takes to build its index |
| Setup, chat, dashboard, home, Act suite | the same windows as Linux, with the CLI backends, wake word and Control screen shown on a Mac and the GNOME shortcuts hidden | **run 50115761068**: Setup, chat panel, dashboard, home, the whole Act suite (instant commands, orange pointer, form filling) and the voice rules, all on a real Mac | |

**Permissions you will see on a Mac:** *Screen Recording* (first screenshot), *Microphone* (first voice or wake word use), *Accessibility* (first Control screen; Dom opens
the pane and says so if it was refused) and the *Keychain* prompt of a CLI's own sign-in. macOS ties these to the app's signature. The app in `~/Applications` only points at
the code in `~/.clawd/app`, so an ordinary update leaves the signature alone and the permissions stay; when Electron itself is updated the signature changes, the installer says so, and macOS may ask again. Control screen needs one monitor, as on Linux.

`sandbox-exec` is marked deprecated by Apple but still ships and is what Chrome and Bazel use. It is weaker than `bwrap`: it hides file contents, not the process list or the Keychain service.
`install.sh` downloads the code as an archive (no git), builds the new version beside the installed one, signs `~/Applications/Dom.app` (menu bar, no Dock icon), closes a running Dom and
swaps the new version in, so a failed update leaves the old one working. It also adds the speech recogniser and a PDF reader. `--uninstall` also removes the login item. Update: run the install line again.
Programs from Homebrew and `~/.local/bin` (`claude`, `pdftotext`) are found when Dom is started from Finder too.

## Accessibility: names, keyboard, contrast, text size

Every control has a name (a test fails if one has none: Setup, chat panel, dashboard), Escape closes Setup and the dashboard as well as the chat, focus is visible everywhere,
`prefers-reduced-motion` and `prefers-contrast: more` are followed, and Windows high-contrast (`forced-colors`) keeps borders and focus. **Settings > Text size** (Normal, Large 120%, Larger 140%) scales the chat panel's text and width;
the window sizes itself from the page, so it grows instead of clipping and the conversation scrolls inside it (tested at 140%: no button or word cut off sideways). Reasoned, not run with a screen reader (VoiceOver, Orca): the roles and labels are there, how they sound is not checked.

## Control screen: fill forms and act on the screen

Turn it on with the panel's **Control** button, the tray or Super+Shift+X. GNOME asks once (turn on **Allow remote
interaction** and click **Share**); the session stays until you turn Control off or click "Stop sharing" in the top bar.
While it is on, whatever you type is done on your screen:

1. Dom takes a screenshot and plans **every field it can see** that it has a value for (unknown ones are skipped
   and listed), plus a scroll if the form continues below.
2. One card shows the whole plan with the exact values and, for each click, **a cut-out of your real screen with a ring on the
   spot**: **Approve all**, **Step by step** or **Cancel**.
3. It clicks and types, scrolls, looks again and plans the next part, up to 8 times. **Approve all** covers the screen you were
   shown: if the next look wants to click, it asks once more with new cut-outs (scrolling does not ask). A step that may submit, send or pay still asks: a form's submit button (checked in
   the page, so a button called "Continue" counts), a click whose label says so, **Return/Enter**, and typed text
   that contains a newline.
4. The bubble lists what was filled ("Email: …") and what was skipped.

**Opening apps and several steps.** A request can need more than one screen: "open Spotify and play Diljit Dosanjh".
Dom may plan a **launch** step: it names an app, `pii/brain.py` matches the name against your installed `.desktop`
files (one clear match, else the step is dropped) and the app is started with `gtk-launch` and that file's id only;
text from the model is never run as a command. A launch **always gets its own card**, in every permission mode. Because
the app's window is not there yet, the rest of that plan is dropped and Dom looks again (new screenshot), then searches,
presses Return (its own card: it may submit) and clicks Play, up to 8 looks in all. Each look is told what was already
done so it does not repeat it. It works through what is visible, so an app that needs a login or a dialog stops there.

**Instant commands (Control on, no AI).** A short, exact phrase runs at once: no screenshot, no model call, nothing leaves your
computer, usually under a second. Say **scroll down / up** (with a number, "a bit", "a lot"), **page down / up**, **half a page**,
**scroll to the top / bottom**, **next / previous tab**, **zoom in / out**, **go back**, **go forward**, **reload**, **new tab**,
**find**, **undo**, and **again** or **a little more** within 15 seconds of a scroll. Anything longer ("scroll down and click
Submit", "find the invoice for Anna") is not instant and goes to the AI as before. These keys go to whatever window is in front
(Dom hides first), so say them when the right window is. They never type text and never send or pay: in *Ask for each step* they
still show a card, in the other modes they do not. A shortcut is pressed as a chord (`{"chord": ["ctrl","Tab"]}` in the helper
protocol, only from this fixed list), so the AI cannot make Dom press arbitrary shortcuts. The scroll happens at the middle of the
screen (Dom cannot read where your pointer is on Wayland). On a Mac the shortcuts use Cmd.

**Orange pointer.** Just before Dom clicks or scrolls, an orange ring (white edge, so it shows on any picture) appears for about a third
of a second where it is about to act, with arrows for a scroll. It is a transparent window that the mouse and keyboard pass through, made
only while Control acts, hidden before each screenshot (so the AI never sees it) and destroyed a few seconds later. Turn it off or on in
**Settings > Mascot > Orange pointer**; off, Dom acts at once with nothing drawn. It follows reduced-motion (no pulse). Control works with one
monitor, so the ring is on the main display.

**Stops when nothing changed.** Before asking the AI for the next look, Dom compares the new screenshot with the last one (a tiny
grey copy, nothing stored). If it is the same picture, even after a second try 0.7 s later, Dom stops and says so instead of
spending another AI call on the same plan (a scroll at the bottom of a page, a click that did nothing).

**Permission mode** (the selector under the chat input):
- *Ask for each step*: a card per step.
- *Approve the plan* (default): one overview card, then Approve all or step by step. Opening an app still asks.
- *Auto*: no overview and no cards for scrolling, typing, opening apps, or filling and clicking in Dom's own browser. **Clicks on your
  screen ask once per look**, with the cut-outs. In Dom's browser only these ask: any button or link once your own details are in the page, and a submission:
  a submit button (checked in the page), a label such as Submit/Send/Pay/Confirm, a Return outside a search box, or typed text
  with a newline. Return in a field whose label says search/find just starts the search.
A request can run on over several pages or screens by itself ("fill the form and submit it"): each look plans what it can
and says whether more follows (up to 8 looks); the submit is planned last and is the one card you answer.

Put a full address in the request ("fill the form at https://…"; a bare "example.com" is not recognised) to use
**Dom's browser** instead: a window of its
own (separate logins, no file or camera access) where fields are filled directly, not by clicking.

- Values come from your details file through `{{key}}` placeholders, filled on this computer. Screenshots go to the
  model as they are: anything already on screen (including values typed earlier) is visible to it.
- Never typed, whatever the plan says: password fields, card numbers, CVV, bank details, PINs, one-time codes. On
  the screen this is checked on the label of the field Dom clicks ("Password", "One-time code", "OTP", "Card
  expiry"…): after such a click nothing is typed until a click on another field, even a literal like 123456 that
  carries no placeholder name.
- **Sleep** (or Quit) stops a running plan at once, even after Approve all, and ends control mode. It also stops a
  text that is being typed (the helper checks between keys), drops requests still waiting for the brain, and forgets a
  pending screenshot.
- Typing on the screen only goes into a field Dom itself just clicked, and Dom hides while it acts so the keys
  reach the app underneath. It assumes one monitor.
- How the screen is controlled: the xdg RemoteDesktop portal (`electron/scripts/remote.py`), which GNOME provides on
  Wayland: no root, no daemon, nothing installed.

Ideas from [Freefall](https://github.com/walidboulanouar/freefall) (MIT): the instant commands and the unchanged-screen check; see
`THIRD_PARTY.md`.

Tests: `npm run test:act` (form filling on a local test page, Approve all, permission modes, opening an app over three
looks, and a two-part screen run with stand-ins for GNOME's portals; no real details), `npm run test:setup` (the key
list and model order in the Setup page) and `npm run test:panel` (the permission selector and usage dial).

## Idle life and reminders

- When nobody is using it, every 20-40 s Dom either strolls along the bottom of the screen (the window slides at
  ~70 px/s; sometimes all the way to an edge, where it juggles a ball, stretches, celebrates or looks around) or
  fidgets in place (look around, sway, hop, juggle, stretch, wave). After 10 minutes without use it falls asleep:
  no walking, no eye-follow. Tray: **Walk around and play**.
- **Drink-water reminder**, hourly (tray toggle): Dom waves to call you and shows a card. **Done** → it drinks,
  then confetti; **In 10 min** snoozes.
- Opening the input stops a walk at once. While a walk is under way, Claude Code reactions wait for it to finish.
- The walk, wave, juggle, stretch and drink moves are in the local Dom art; the public Sprout art ignores them.

## Tray menu

Only what you use often; everything else is in **Settings…**.

- **Dom · backend · state**: which brain answers and whether it is ready, working or asleep.
- **Open Dom · New chat · Speak · Control screen**: the same as the shortcuts and the panel's buttons.
- **Listen for “name”**: the hands-free switch (below); only offered once the local listener is installed.
- **Sleep / Wake up**: Sleep closes the mascot, stops the brain and any running plan, and ends control mode; only
  the icon stays.
- **Settings…**: the Setup window (below). **Quit**.

## Quick commands (no AI, nothing leaves the computer)

Short, exact commands are done by Dom itself with a system tool, before any model is asked: **pause / play / next /
previous / what's playing** (any MPRIS player, e.g. Spotify, through D-Bus), **volume 30 / up / down / mute / unmute**
(`wpctl`, never above 100%), **dark mode / light mode** (`gsettings`), **timer 10 min** and **remind me in 20 minutes to
stretch** (a one-shot systemd user timer and a desktop notification: it fires even if Dom is closed), **open
https://… / open my downloads folder** (`gio open`, only web addresses and your own folders, never a program),
**battery / disk space / am I online**, and **summarize / explain / translate / proofread my clipboard** (the copied text
goes to the model like a question). Anything that is not exactly one of these goes to the model as before ("play some
Diljit" is for the model, "pause" is not). In "Ask for each step" mode they get a card too. A tool that is missing here
(for example no music player running) is reported or left to the model. The code is `electron/companion-local.ts`.

## Permissions: what asks and why

Each card says why it appears, and the reason is logged too. A step needs its own card when it **may submit or send**:
- **Web page:** a submit button asks, naming the method and host ("submits a form (POST to example.com)"). A **GET search form**
  (role=search or a search box, no password field, nothing from your details typed, not a Buy/Send/Pay label) is only
  navigation and does not ask. A submit that appears while the plan runs still gets caught.
- **On the screen:** **Return** asks unless there is local evidence that it searches or navigates: your own request says so
  (search, find, play, open, go to…), the field is not a message box (message, reply, comment, email, post…), nothing
  personal was typed, and the request does not name a chat or mail app (Slack, Discord, WhatsApp, Gmail…) or a sending verb.
  A new line in typed text presses Return, so it asks too.
- **Handing something over** asks in every mode, on pages and on the screen: a click named share, publish, upload, transfer, allow,
  accept, grant, pair, connect, install, remove, reset, join, "turn on" and the like (`clickRisk` in `companion-act.ts`).
- **Every click on the screen asks, in every mode**, because there the button's name is only the AI's own description. The card shows a
  cut-out of the real screenshot with a ring where the click would land (`cropAt` in `companion-image.ts`; shown on this computer only), so you
  decide on what is there, not on what the AI calls it. One card covers the clicks of one look, never of the next one. If no cut-out can
  be made the card says so. A name that says nothing ("the blue button", "OK", not in Latin letters) gets a second card of its own.
- **Once your own details are filled into a web page, every button or link on it asks**, also after "Approve all" and also "Next" and "Back": a page's script
  can send them from any button. Before that, "Next" and "Back" do not ask in Auto.
- Opening an app asks except in Auto.
- **The limit:** the cut-out is from the moment Dom looked. If a window pops up between your answer and the click, the click lands on that
  window. Check the ring, and use *Ask for each step* for anything that matters.
- A card opens with the keyboard on **Deny**, so an Enter meant for the chat box approves nothing.
- **Turning Control off ends the plan that is running**, at the next step, and nothing looks at the screen while Control is off.

## Logs and feedback

**One event log**: `~/.cache/claude-companion/logs/events.jsonl` (rotated at 2 MB, three files). One JSON line per event with a time,
the source (`main`, `brain`, `act`), the request id (`rid`, shared by everything one request did) and small facts: timings,
counts, model names and fallbacks, plan steps by kind, every approval card with its reason code and your decision, local
commands, power changes. Never a question, an answer, page text, a field label or a key.

**Feedback**: the *Feedback* button under the chat opens a short form (what it is about + a few words). Sending it saves
a record in `~/.local/share/claude-companion/feedback/` **first** (mode 0600), with your note (personal details hidden),
the last turns of the chat, the app's recent events, the settings (no keys) and the version; only then does the AI write
up what happened (summary, component, severity, evidence, suspected cause, suggested fix) into the same record. If the
model fails the record is kept anyway. Read them with `npm run feedback` (list) or `npm run feedback -- show ID`.

## Battery and AI use

- On battery power ("Be calmer on battery power" in Settings, on by default) activity drops a step, eye-following slows
  and the animation frame rate falls (checked once a minute from `/sys/class/power_supply`; Electron's own power events do not fire on Linux).
- Screenshots go to the model at most 1366 px wide as JPEG (about a third of the image tokens of a full-HD capture);
  clicks are on a 0-1000 scale so their accuracy does not depend on it. The installed-app list is sent only when the
  request could open something.
- Real footprint at rest is about 190 MB (PSS: shared memory counted once) and about 2.5% of one core; the long-lived
  Python brain stops after 10 idle minutes.

## Hands-free: call Dom by a name

Switch on **Listen for my name** (Settings → Hands-free, or the tray) and choose the name(s) Dom answers to (default
"claude"; letters only, up to five). Say the name, wait for the ear, then speak your request; Dom stops recording when
you stop talking and shows what it heard in the box. **Then it waits for your Enter key.** See the next section for why.

### A voice is not a person: what can and cannot control Dom

Software cannot tell your voice from a video, a call, a speaker phone or another phone saying the same words, and a
small on-computer recogniser cannot tell voices apart at all. So Dom does not try to trust a voice; it makes sure **a voice
alone can never do anything that matters**:

1. **The name is ignored while this computer is playing sound** (Linux: PulseAudio/PipeWire is playing; checked with
   `pactl`) **or when nobody has touched the keyboard or mouse for 5 minutes**, so a video that says the name, or a call
   that carries on while you are away, is not heard. Switch: Settings → Hands-free → *Ignore the name while…* (on by
   default). On macOS the audio system's sleep assertion is read with `pmset` (a real Mac played audio with `afplay` and it was noticed, then quiet again: runs 50119231777 and 50120169410; Dom's own listening does not count as playing, also on a headset that is microphone and speaker in one); on Windows only the "away" check applies (nothing cheap tells it whether sound is playing).
   If it never fires, pause the music or use the shortcut instead.
2. **What was heard only waits in the box.** Press **Enter** to run it, or clear it. A real key press or click is the human step
   that a recording cannot make. This applies to the name *and* to the Speak button.
3. **An action never starts from voice, whatever the settings say**: anything Control would do, a slash command (`/batch`…),
   or a web address. It waits for Enter even if "answer spoken questions" is on.
4. **A spoken question** (not an action) waits for Enter too, unless you turn on *Answer a spoken question without waiting for Enter*
   (off by default). Then it is asked after 3 seconds (Escape cancels) and nothing but text comes back.
5. An ignored name is logged as a count only (`wake-ignored`, with the reason); no audio or words are kept.

**Other things that need a person, by design:** turning Control on (**a card every time**, whether you used the
button, the tray, the shortcut or `--control`: it says that your whole screen is sent to your AI provider, and no answer in two minutes means no;
then GNOME's own "Allow remote interaction" dialog, or the Accessibility permission on macOS); every step that can send, submit, pay, share or give
access gets its own card even after "Approve all", and every click on your screen is shown to you as a cut-out first (see *Permissions*; a plain Return is the one kind you can choose to "Always allow", and Setup takes that back); passwords, card numbers and one-time codes are never typed; screenshots go to the AI only
when you click the screenshot button or Control looks (never from voice alone); `/batch` is a typed command with a folder you
choose; Dom opens no network port and never updates itself (an update is you running `install.sh`, or approving the card of `update yourself`). **Not covered:** a program
running as you on this computer can already do what you can, including pressing the shortcut: protect the account, not Dom.
Tests: `npm run test:voice` (a spoken question, action, slash command and address with the setting on and off) and
`scripts/voice-guard-smoke.mjs` and `voice-sound-smoke.mjs` (the sound and away checks, against a stand-in `pactl` on Linux and real afplay audio on a Mac; in `npm run test:act`).

- **Private by design.** The name is spotted by a small speech model (Vosk) running here: `pii/listen.py` reads the
  microphone with `arecord`, skips silence with a loudness check (a quiet room costs about 0.005% of one core;
  loud music keeps it busy, about 5%), and only the recogniser's "was the name said" ever leaves it. Nothing is
  recorded to disk, nothing the recogniser hears is logged, and no audio is sent anywhere until the name is heard and you
  speak a request (that recording goes to Gemini like the Speak button). The mascot shows an **ear mark** while the
  microphone is open for the name, and GNOME's microphone indicator stays on. It stops on Sleep, Quit or the switch.
- **Install once** (about 48 MB: the vosk package from pypi.org and the small English model from alphacephei.com,
  into `~/.local/share/claude-companion/listen`, nothing system-wide): the Mac installer does it; on Linux run `sh ~/.clawd/app/electron/scripts/install-listener.sh`.
- The name must be a word the model knows ("claude" is; "clawd" is not: Setup says so and offers other spellings;
  "claude, clawed" is a good pair). Short names mishear more. Needs a Gemini key for the spoken request itself.
- Tests: `npm run test:voice` (the whole flow with a fake microphone: the words wait for Enter, actions never run from voice),
  the listener selftest in `npm run test:act`.

## Accessibility

Reduced motion (`prefers-reduced-motion`) stops walking, climbing, confetti and the idle play; the panel and cards
have screen-reader roles and labels (answers are announced, an approval card is an alert dialog and takes focus when
its 0.6 s guard ends), icon-only buttons are labelled, focus is always visible, **Escape** closes the panel (or Denies
a waiting card), and the panel's text scales with the system font size.

## Privacy summary

Redacted before leaving: your details in prompts, notes and saved chats. Not redacted: a screenshot (Control and the
Screen button) and a voice recording. Stored: chats (redacted, 0600; choose how long, or **when Dom quits or sleeps**),
usage counts, timings. Logged: timings, counts and model names only. API errors shown to you carry Google's short
reason, never the raw reply. **Clear cache** also removes the usage counts.

## Settings (Setup window)

- **Brain**: agy, Claude Code or Gemini API keys; **Use my notes** (off = the vault is never read); vault folder.
- **Gemini keys**: add as many as you like, each with a **name**; rename, replace (Update key) or remove one at any time.
  A key is encrypted with the system keyring and never shown again: the page only gets the name and the last four
  characters. An older single key became "Default". **Load models** asks Google which chat models that key can use.
- **Model order**: the models to try, top first. When one is busy (503), out of quota (429), retired (404), slow or
  unreachable, the next one answers; a bad request (400) is not retried, and a rejected key (401/403) skips its other
  models. A model that just failed is skipped for 3 minutes, and one request spends at most 75 s across all of them.
  With no order set, Flash-Lite then Flash is used. Each answer's model is logged (timings only).
- **Usage dial** (under the chat input): requests today against a limit. Google offers no call that reports the
  remaining quota, so Dom **counts on this computer** per model and per day (midnight Pacific is when Gemini's daily
  quotas restart) and shows the limit Google named the last time it refused a request, else the "Requests per day" you set
  in Setup. Use of the same key elsewhere is not seen. Tokens are counted too. Only counts are stored
  (`~/.cache/claude-companion/usage.json`), never text.
- **Mascot**: walk, play and climb walls; liveliness Calm / Normal / Lively (about once a minute / every 6-12 s /
  every 3-6 s while you use the laptop); react to Claude Code (confetti when a turn ends, waving while Claude waits
  for you); hourly drink-water reminder; put Dom back in the corner.
- **Chats and data**: delete chats not opened for 7 / 30 / 90 / 365 days or never (starred chats are never deleted);
  open the chats or logs folder; delete all chats; clear the cache (redacted note copy and logs; sign-ins are kept).
- **System**: start at login; install the keyboard shortcuts in GNOME; free memory now; restart brain.

## Keyboard shortcuts

Wayland gives apps no global keys, so these are GNOME custom shortcuts that run `companion.sh` with a flag
(Settings › Keyboard › Custom Shortcuts shows and changes them):

| Keys | Does | Flag |
|---|---|---|
| Super+Shift+C | open / close Dom | `--toggle-talk` |
| Super+Shift+V | speak (again to stop) | `--speak` |
| Super+Shift+S | screenshot for the next question | `--screen` |
| Super+Shift+X | control screen mode on / off | `--control` |

In the panel: Enter sends, Shift+Enter adds a line, Esc closes.

## Data, cache and logs

| What | Where | Kept |
|---|---|---|
| Saved chats (redacted: placeholders, not your details) | `~/.local/share/claude-companion/chats/` | deleted after 30 days unused (Settings: 7/30/90/365/never); starred chats are kept |
| Redacted copy of your notes | `~/.cache/claude-companion/vault/` | rebuilt when a note changes |
| Logs (timings and counts, never text) | `~/.cache/claude-companion/logs/` | about 1 MB each, one old file kept |
| agy / Claude Code sign-in homes | `~/.cache/claude-companion/agy-home`, `claude-home` | until you delete them (that signs you out) |
| Settings, encrypted keys, Electron's own cache | `~/.config/desktop-companion/` | |


## Resource use

The model is not started at launch. The cursor is checked 8 times a second only while it moves, then less and less often (about once a second when still); the listener skips silence. It starts when you open the input, while you type, and stops after 10 idle minutes; `agy` alone holds about 250 MB.

Other measures:
- GPU off (software compositing).
- The GSAP ticker sleeps when nothing moves.
- The cursor is polled only while the mascot is visible and awake.
- Claude Code is watched with inotify, not polling.

Measured idle on one laptop:

| | Before | After | Switched off |
|---|---|---|---|
| CPU | ~9.5% | ~5.5% | ~0.1% |
| Wakeups/s | ~150 | ~57 | 0 |
| Memory | ~886 MB RSS, agy warm (RSS counts shared pages twice) | ~270 MB PSS, model stopped | |

`~/.cache/claude-companion/timings.log` records seconds per answer (no text) for diagnosing slow answers.

## Ideas for later, best first

1. **Answers checked for you**: type your answer in a review and let the model on this computer (Ollama) say what was missing. Needs a local model to stay free and private.
2. **Watch a program's result**: start it through Dom (`run train.py and tell me`), so success or failure is known, not only that it ended.

## Limits

- Answers never fill in a password, card or other secret key from your details file, and a link whose address holds
  a placeholder is shown as plain text (one click could otherwise carry the real value out).
- A malformed entry in the details file (a date not written YYYY-MM-DD, a phone number with no digits) is skipped
  instead of breaking every question. The notes folder must be an absolute folder that is not inside a
  `Confidential` folder, and a link into one is refused as well (the path is resolved first); otherwise the folder in use is kept.
- Redaction only catches what is in your details file, plus patterns for email, phone, Aadhaar, PAN, SSN, IBAN and
  card numbers (Luhn-checked).
- Note picking is word matching, not meaning: a question worded differently from the note can miss it.
- `agy` signs in through the system keyring. On Linux the sandbox may read that one entry only; `check` verifies others are refused. On a Mac the Keychain is reached through a system service that the sandbox cannot filter, so agy's sandbox can in principle ask for other Keychain items (macOS shows its own approval prompt for items another app owns).
- City, state and the GitHub handle are not replaced.
- The sandbox shares the network.
- Screenshots (📷 Screen and Control screen) and voice recordings go to the model as they are; they cannot be redacted.
- Control screen works with one monitor: with several it stops with a message, because the screenshot would show all
  of them while remote control targets one (clicks would land in the wrong place).
- Dom cannot check where a screen click landed before it types; the card says what it aims at, you approve it.
- Claude Code reactions cannot tell when Claude is waiting for your input; the logs do not show it reliably.
- Codex runs in the sandbox with its own copy of the sign-in file (`~/.codex/auth.json`), refreshed when the original changes.
