# Kent

Kent reads your Slack, turns the messages that genuinely ask **you** to do
something into Kanban cards, and throws away everything else.

Runs entirely on your machine. Uses your existing **Claude Code login** — no
`ANTHROPIC_API_KEY`, no other provider, no cloud service, no account to create.

---

## Download

Get the latest version from **[Releases](https://github.com/shymaple/kent/releases/latest)**:

| | File |
|---|---|
| **Mac with Apple silicon** (M1 and later) | `Kent-…-mac-arm64.dmg` |
| **Mac with Intel** | `Kent-…-mac-x64.dmg` |
| **Windows 10/11** | `Kent-…-windows-setup.exe` |
| **Linux** | `Kent-…-linux-….AppImage` |

You also need **[Claude Code](https://claude.com/claude-code)** installed and signed in
(run `claude` once in a terminal). Kent uses your existing Claude login to decide which
messages are tasks. It never asks for an API key. Kent tells you on first launch if it
can't find Claude Code.

### First launch: the one-time security prompt

Kent is free and open source, and the installers are not yet signed with a paid Apple
or Microsoft certificate. Your computer will warn you the first time you open it. This
happens only once.

**macOS**

1. Open the `.dmg` and drag **Kent** into **Applications**.
2. Open Kent. macOS says *"Kent" Not Opened* because it *"could not verify Kent is free
   of malware"*. Click **Done**, not Move to Trash.
3. Open **System Settings → Privacy & Security** and scroll down to **Security**. Next to
   *"Kent" was blocked to protect your Mac*, click **Open Anyway**, then confirm with your
   password or Touch ID. The button is only shown for about an hour after step 2, so if
   it's missing, open Kent once more and come back.

<p align="center"><img src="docs/install/macos-open-anyway.svg" width="760" alt="Illustration: click Done in the &quot;Kent Not Opened&quot; dialog, then Open Anyway in System Settings, Privacy and Security"></p>

From then on Kent opens normally, including after updates installed the same way.

<details>
<summary>Prefer the Terminal?</summary>

After dragging Kent into Applications, this removes the "downloaded from the internet"
flag that triggers the warning, for Kent only:

```sh
xattr -dr com.apple.quarantine /Applications/Kent.app
```
</details>

**Windows**

1. Download `Kent-…-windows-setup.exe`. If your browser says it *isn't commonly
   downloaded*, choose **Keep**.
2. Run it. If Windows shows *"Windows protected your PC"*, click **More info**, then
   **Run anyway**. *"Unknown publisher"* is expected for an unsigned installer.
3. Pick where to install, and Kent starts when the installer finishes.

<p align="center"><img src="docs/install/windows-run-anyway.svg" width="760" alt="Illustration: click More info in the Windows protected your PC screen, then Run anyway"></p>

**Linux**

Make the AppImage executable and run it:

```sh
chmod +x Kent-*-linux-*.AppImage
./Kent-*-linux-*.AppImage
```

AppImages need FUSE 2. If nothing happens on Ubuntu 22.04 or later, install it with
`sudo apt install libfuse2` (on 24.04 the package is `libfuse2t64`).

If you'd rather not run an unsigned app, run Kent from source instead. It's the same
code: see [SETUP.md](SETUP.md).

### After installing

Kent opens in its own window and keeps a **tray icon** (the menu bar on macOS).
Closing the window doesn't stop Kent, so it keeps catching messages in the background.
Use the tray icon to reopen it, turn on **Start Kent at login**, or quit.

Then connect Slack: **[SETUP.md → Create your Slack app](SETUP.md#2-create-your-slack-app-2-minutes)**
takes about two minutes, and you paste the token into Kent's Settings.

Your tasks and settings are stored in your user folder, not inside the app, so updating
or reinstalling never loses them:

- macOS: `~/Library/Application Support/Kent` (log: `~/Library/Logs/Kent`)
- Windows: `%APPDATA%\Kent`
- Linux: `~/.config/Kent`

### Run from source

Developers can run Kent straight from this repository. Follow
**[SETUP.md](SETUP.md)** for the 5-minute install.

---

## Why it exists

Being @mentioned is not the same as being given work. Most tools that watch Slack
hand you everything you were tagged in; you end up triaging a second inbox.

Kent's whole job is the opposite: **be strict about what earns your attention.**
A message becomes a task only if it asks you to produce, change, send, review, fix
or attend something. "What happened with the deploy?", "any update?", "tagging you
for context", "nice work" — all rejected, even though they mention you by name.

On a real workspace sync: **69 messages → 15 candidates → 14 rejected → 1 task.**

---

## What it does

- Watches the conversations you're in and catches a message only when it:
  - **@mentions you**, or
  - uses **your name** without an @-mention (configurable aliases), or
  - is an **`@channel` / `@here` broadcast** → captured as a low-priority card,
    tinted so you can see at a glance it was not addressed to you, or
  - comes from a **priority person** — anyone on that short list is read in full,
    mention or not, because people who matter often just say "this needs updating"
    without tagging anyone. Top-level channel posts only; an ask they aim at
    someone else is skipped, and an unaddressed message needs more certainty
    than one sent to you.

  DMs and threads meet the same bar: a line that neither tags you nor uses your
  name is never sent to the model, however busy the conversation.

- **Judges the words, not the sender.** The model is told how a message reached
  you (DM, mention, thread, everyone…) with you written as "@you", and nothing
  about who matters. The same ask gets the same verdict from the CEO or a new
  hire; a priority person only moves a card up one step in priority.
- **Your Slack replies land on the card.** Anything you write in the thread of a
  message that became a task is copied onto that task as a comment, tagged
  "said done" or "said on it". "Done" offers a one-click Mark done; it never
  closes the card by itself. "On it" never retires an ask from triage either -
  only a ✅ or a reply that says it's finished does.
- Fills in title, description, priority, deadline, category and every link —
  including files uploaded to Slack, stored as the **Slack permalink**, never the
  document itself.
- **A mention is captured before the model is involved.** Every message that
  matches you is written to disk the moment Slack hands it over, so Claude being
  asleep, signed out or rate limited can only delay a decision, never lose one.
  The queue is drained by whichever sync finds the model working again — and the
  Inbox says how many are waiting and why, rather than looking quiet.
- **Reads your email too** (optional, Gmail, read-only). Mail a person addressed
  to you is held to the same bar as a mention; newsletters, receipts and
  automated senders are dropped for free. A later email in a thread that already
  has a card is offered as a **subtask of that card**, so one conversation stays
  one card. See [SETUP.md](SETUP.md#5-connect-gmail-optional).
- **Being spoken to is not being given work.** "How are you?", "coming for
  lunch?", "joining the team dinner on Friday?" never become cards, however
  directly they're addressed to you. "Book the venue for the team dinner" does.
- **Subtasks.** A card can hold the steps inside it, and it **cannot be
  completed while one is still open** — Kent names what's left and offers to
  close them together. Reopening a step on a finished card moves it back out of
  Completed.
- **Add a task from a Slack link.** Paste a link to any message — one that never
  mentioned you, or from before Kent was installed — and Kent reads that one
  message and fills in the title, who asked, the channel, the deadline and its
  attachments. Or write a task by hand, with a formatted description and,
  optionally, the Slack link, sender and channel it came from.
- Puts everything in a **triage Inbox** first. You approve, edit, or dismiss.
- **Asks that expire aren't tasks.** "Can you join the call for 2 minutes?" is
  over before a card could exist, so it never becomes one. A meeting with a date
  and something to bring still does.
- **Skips what you already handled in Slack.** If you replied in the thread or
  ticked the message with ✅, it never asks you about it again — and a card
  already sitting in triage retires itself on the next sync. This is what makes
  the pile after a few days away readable: the half you dealt with on your phone
  drops out of it. Replies you wrote in Slack also land on the card, so the board
  stops claiming you ignored someone.
- **Sleeping is free.** Nothing is lost while the laptop is shut — each channel
  has its own cursor — and Kent notices it was away rather than waiting out an
  interval that expired hours ago. A long backlog is pulled in back-to-back
  passes instead of one chunk per interval.
- **Custom lists** — add, rename, reorder, delete. Deleting a list moves its tasks;
  it never deletes work.
- **Reply from the board.** Finish a task, generate a short reply in your own
  writing style, and post it straight into the original Slack thread — after you
  press Send, never before.
- **Finishing a task offers the reply.** Drag a card into Completed and Kent
  drafts a short update for whoever asked — you read it and press Send, or don't.
- **Snooze** a card until a date, and see at a glance which in-progress work has
  gone quiet.
- **⌘K** search, **⌘⇧N** new task, **Esc** closes anything.

Board columns start as **Open → In Progress → In Review → Completed**, drag and
drop, and are yours to change.

---

## The cost design

The model is the last step, not the first.

```
Slack fetch  →  string matching  →  [only if candidates exist]  →  one batched claude call
   (free)         (free, local)                                      per sync, not per message
```

A sync over a quiet workspace makes **zero** model calls — the status bar shows the
count for the last run, so you can watch it stay honest.

Rules that don't need judgement never reach the prompt: priority-people escalation,
broadcast demotion, link extraction and deadline sanity are all plain code in
`server/enrich.js` and `server/deadline.js`. `prompts/classify.md` is about twenty lines, and
`npm run triage-check` grades it against labelled fixtures so a "small tweak"
can't quietly wreck it.

---

## Layout

```
server/
  prefilter.js   deterministic candidate detection  ← the cost control
  classify.js    batched `claude -p` calls + JSON validation
  enrich.js      priority overrides, links, deadline sanity
  deadline.js    weekday/relative date parsing, as a fallback for the model
  render.js      Slack markup → readable text (<@U123> → @Name)
  slack.js       Slack Web API (fetch, no SDK)
  sync.js        the poll loop
  index.js       REST API + serves the UI
  secrets.js     Slack token in the macOS Keychain
  db.js          SQLite schema and migrations
client/          React board, inbox, settings, command bar
prompts/
  classify.md    is this a task? — runs on every batch, keep it short
  comment.md     drafting Slack replies
.claude/skills/kent/
  SKILL.md       lets Claude Code drive Kent in plain language
```

## Commands

```bash
npm start                          # server + UI on http://localhost:4317
npm run dev                        # server --watch + Vite dev server on :5317
npm test                           # 310 tests, no network and no model calls
npm run probe                      # verify the Slack token, list your conversations
npm run dry-run <#channel> [days]  # full pipeline over a real channel, writes nothing
npm run smoke                      # render every screen once, catch mount errors
npm run triage-check               # grade the prompt against labelled fixtures
npm run classify-once              # one real classification against fixtures/
npm run desktop                    # run the desktop app from source
npm run desktop:dist               # build installers for this OS into desktop/dist/
```

Releases are built by `.github/workflows/release.yml` on GitHub's machines when a
`v*` tag is pushed. Bump `version` in both `package.json` files first.

## Using it from Claude Code

`.claude/skills/kent/SKILL.md` teaches Claude Code how to drive Kent, so you can
just ask:

> "sync my Slack" · "what's due today?" · "why didn't Kent pick up Alex's message?"
> · "dry-run #team-marketing" · "draft a done reply for the pricing page task"

It knows never to poll the sync endpoint, and to ask before anything is posted to
Slack, approved or dismissed.

## Your data stays yours

Everything Kent learns about your Slack — messages, tasks, channels, colleagues,
your token — lives on your machine and is **gitignored**. Nothing in this
repository comes from a real workspace: the fixtures, tests and examples all use
invented names and IDs.

- **Slack token**: macOS Keychain (service `kent-slack`), or a `0600` file
  elsewhere. Never in the repo; the API returns only `xoxp-…1234`.
- **Everything else**: SQLite at `data/app.db`. `data/` and `*.db` are gitignored.
- **What reaches Claude**: only messages that already matched you. Everything else
  is discarded locally, before any model call. It goes the same way anything you
  paste into Claude Code does.
- **Slack permissions**: every scope is read-only except `chat:write`, used for one
  thing only — posting a reply you wrote and pressed Send on. Kent never posts
  automatically, and never edits or deletes anything in Slack. Leave that scope out
  and everything else still works.
- **The server** binds to `127.0.0.1`, checks the Host header and rejects
  cross-site requests, and has no login. Don't expose the port beyond loopback.

Full detail, including the trust model and how to report a vulnerability:
**[SECURITY.md](SECURITY.md)**.

## Contributing

Before opening a PR, run `npm test` (310 tests, no network and no model calls),
`npm run smoke` (renders every screen) and
`npm run triage-check`. If you touch `prompts/classify.md`, the triage score is the
thing to watch — it's what keeps Kent from becoming another noisy inbox.

## Licence

MIT — see [LICENSE](LICENSE).
