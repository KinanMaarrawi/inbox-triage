# Setup guide

This takes about 20 minutes and costs nothing. Nothing in your Gmail changes until you switch off dry-run at the end.

**Contents:** [1. Apps Script project](#1-the-apps-script-project) · [2. Gemini key](#2-gemini-api-key) · [3. Telegram bot](#3-telegram-bot) · [4. Settings](#4-settings-script-properties) · [5. Install](#5-install) · [6. Check it works](#6-check-that-it-works) · [7. Go live](#7-go-live) · [Troubleshooting](#troubleshooting) · [Updating & uninstalling](#updating-and-uninstalling)

> **Running a function in the Apps Script editor:** this guide often says "run `something`". In the editor toolbar, pick the function's name in the dropdown next to **▶ Run** / **Debug**, click **▶ Run**, and read the **Execution log** panel that opens at the bottom. You don't need to select any code.

## 1. The Apps Script project

You need [Node.js 18+](https://nodejs.org) and a Google account.

```bash
npm install -g @google/clasp
clasp login                       # opens your browser; sign in with the Gmail account to sort
```

Turn on **Google Apps Script API** at <https://script.google.com/home/usersettings>. clasp needs it.

```bash
git clone https://github.com/KinanMaarrawi/inbox-triage.git
cd inbox-triage
cp examples/rules.local.js src/rules.local.js
clasp create-script --type standalone --title "inbox-triage" --rootDir src
git checkout -- src/appsscript.json   # create-script may replace the manifest; restore ours
clasp push --force
clasp open-script                     # opens the project in your browser
```

- `src/rules.local.js` is **your private rules file**. It's git-ignored, so your senders never end up on GitHub, but `clasp push` uploads it. Edit it any time (see [Rules](#rules)).
- `clasp create-script` writes `.clasp.json` (your script ID), which is also git-ignored.
- **Time zone:** the digest and dates use `timeZone` in `src/appsscript.json`. Change it to yours (an [IANA name](https://en.wikipedia.org/wiki/List_of_tz_database_time_zones) like `Europe/London`) and push again.

## 2. Gemini API key

1. Open <https://aistudio.google.com/apikey> and click **Create API key**.
2. Copy it. You'll paste it into Script Properties in step 4. Never commit it.
3. The default model is `gemini-3.5-flash-lite`. Check the [models page](https://aistudio.google.com/docs/models) for the current Flash-Lite name, and your free limits at <https://aistudio.google.com/rate-limit>. To switch models, change the `GEMINI_MODEL` property; no code changes are needed.

## 3. Telegram bot

1. In Telegram, search for **@BotFather** (the one with the blue tick) and send `/newbot`.
2. Pick a display name (e.g. `Inbox Triage`), then a username ending in `bot` (e.g. `my_inbox_triage_bot`).
3. BotFather replies with a **token** like `123456789:AAE…`. Treat it like a password. If it ever leaks, send `/revoke` to BotFather to get a new one.
4. Tap the link to your new bot, press **Start**, and send it `hi`.
5. Add the token as `TELEGRAM_BOT_TOKEN` (step 4 below), then run **`printChatId`**. The log shows `Chat ID: 123456789`. Add that number as `TELEGRAM_CHAT_ID`.
6. Run **`sendTestTelegram`**. You should get a ✅ message.

> Do this before `install()`. Once the bot is running, it reads your new messages itself, and `printChatId` will find nothing.

## 4. Settings (Script Properties)

In the editor: **⚙️ Project Settings → Script Properties → Add script property**.

| Property | Value | |
|---|---|---|
| `GEMINI_API_KEY` | your AI Studio key | **required** |
| `TELEGRAM_BOT_TOKEN` | from BotFather | **required** |
| `TELEGRAM_CHAT_ID` | from `printChatId` | **required** |
| `DRY_RUN` | `true` to start | set by `install()` |
| `GEMINI_MODEL` | e.g. `gemini-3.5-flash-lite` | set by `install()` |
| `OWNER_NAME` | your name for signing drafts; by default it's your Gmail display name | optional |
| `GEMINI_DRAFT_MODEL` | default `gemini-3.8-flash`: stronger model used only for drafts (falls back to `GEMINI_MODEL`) | optional |
| `DRAFT_STYLE` | one line on how you write, e.g. `casual, short, no exclamation marks` | optional |
| `DRAFT_USE_CALENDAR` | `true` (default) / `false`: let drafts check your free/busy times | optional |
| `WORK_HOURS` | default `09:00-18:00`: when drafts may propose meetings | optional |
| `WORK_DAYS` | default `Mon-Fri`, e.g. `Sun-Thu` | optional |
| `DIGEST_HOUR` | 0–23, default `8` | optional |
| `AI_DAILY_CAP` | max Gemini requests per day, default `200` | optional |
| `MAX_THREADS_PER_RUN` | default `20` | optional |
| `TELEGRAM_POLL_MINUTES` | `1` (default), `5` or `10`: how quickly button taps are picked up | optional |

The script also stores its own state here (`INSTALL_EPOCH`, `LOG_SHEET_ID`, `LEARNED_RULES`, `seen:*`, `tg:*`, …). Leave those alone.

## 5. Install

Run **`install`**. Google asks for permissions. Because this is your own script and not a published app, you'll see *"Google hasn't verified this app"*: click **Advanced → Go to inbox-triage (unsafe)**. Read [why these permissions](security.md#permissions) if you want to know what each one is for.

`install()`:

- creates the 8 bucket labels (if missing) and a hidden `Bot/Processed` label
- records the install time, so only mail that arrives **after** it is sorted (run `processBacklog` to sort older unread mail, 20 threads per run)
- creates three triggers: `sortInbox` (every 5 min), `pollTelegram` (every minute) and `dailyDigest` (daily at `DIGEST_HOUR`)
- creates the **inbox-triage log** Google Sheet and prints its link

Then run **`testGemini`**. It classifies a fake promo email that contains a prompt injection. Expect `"bucket":"Newsletters"`.

## 6. Check that it works

**Within 5 minutes:**
- [ ] Send `/status` to your bot. It should list 3 triggers and *"Last sort run: N min ago"*.
- [ ] In the editor, **⏰ Triggers** shows three triggers. **☰ Executions** shows `sortInbox` every 5 min and `pollTelegram` every minute, all *Completed*. A red one has failed; click it to read the error.

**Sorting (dry run):**
- [ ] From another address, email yourself a personal question ("are you free Tuesday?"). Within ~5 min you get a `[DRY RUN]` alert, and the log sheet has a row with `ai`, `To Reply`, `true`.
- [ ] A newsletter from a sender in your rules gets a log row with `rule` and the right bucket, and its planned actions say "mark read | archive". Nothing actually changes during the dry run.

**Buttons (these act for real even in dry-run):**
- [ ] Tap **Archive** on the test alert: within a minute the email leaves your inbox. Tap **Undo**: it's back.
- [ ] Tap **Draft reply**: you see "Writing a reply…", then a preview, and **Gmail → Drafts** has it, signed with your name. Check it is **not** in Sent.
- [ ] Run `printAvailability` in the editor: it lists exactly the free windows drafts can see (nothing else from your calendar).
- [ ] From a different Telegram account, send your bot `/status`. It should not answer.

**Each day of the dry run:** skim the log sheet's *Bucket* and *Why* columns. Senders that show up often belong in `src/rules.local.js`.

## 7. Go live

Set `DRY_RUN` to `false`. Nothing needs to be redeployed. Then:

- [ ] Newsletters and notifications leave the inbox within ~5 min (search `label:newsletters` to see them).
- [ ] The digest arrives the next morning.

## Rules

`src/rules.local.js` is checked before the AI is asked about anything. The most specific match wins.

```js
{ bucket: 'Notifications', address: 'noreply@service.com' }                       // exact address
{ bucket: 'Notifications', domain: 'github.com' }                                  // domain + subdomains
{ bucket: 'Money', domain: 'paypal.com', subjectAny: ['receipt', 'payment'] }      // only these subjects
{ bucket: 'Newsletters', domain: 'linkedin.com', subjectNone: ['message'] }        // all but these subjects
{ bucket: 'Newsletters', domainLabel: 'shopname' }                                 // shopname.com, e.shopname.ae, …
```

Rules only apply to senders Gmail has verified (DMARC/DKIM). Unverified mail goes to the AI. After editing, run `npm test` and then `clasp push`.

Senders you mark **🔕 Not important** in Telegram are stored separately. Run `printLearnedRules` to list them, and edit and run `forgetLearnedSender` to remove one.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `…has not been whitelisted in the script manifest` | `src/appsscript.json` wasn't pushed. Run `git checkout -- src/appsscript.json && clasp push --force`. |
| `printChatId` finds nothing | Send your bot a message first. If `install()` already ran, the bot has read it; run `uninstall`, message the bot, run `printChatId`, then `install` again. |
| ⚠️ *Gemini returned HTTP 400/403/404* | Wrong `GEMINI_API_KEY` or `GEMINI_MODEL`. AI pauses for an hour, and emails wait in the inbox in the meantime. |
| `/status` says "AI paused" | It hit a rate limit (429) and resumes on its own. Lower `AI_DAILY_CAP` if it keeps happening. |
| Bot doesn't answer, or buttons do nothing | Run **`diagnose`**: it checks the token, chat ID, triggers and webhook, and says what to fix. Alerts older than 30 days stop responding. |
| *Service using too much computer time for one day* | Free accounts get 90 min/day of trigger time. Set `TELEGRAM_POLL_MINUTES=5` and re-run `install`. |
| An email seems missing | Nothing is ever deleted. Search Gmail for `label:bot-processed` plus a word from it, or check the log sheet. |
| A sender keeps getting misfiled | Add a rule for it in `src/rules.local.js`. |

## Updating and uninstalling

- **Update:** `git pull && npm test && clasp push --force`. Your `rules.local.js` is untouched.
- **Pause:** run `uninstall` to remove the triggers. Labels, settings and the log are kept.
- **Remove completely:** run `uninstall`, delete the Apps Script project at <https://script.google.com>, and delete the log sheet. Remove the app's access at <https://myaccount.google.com/permissions>.
