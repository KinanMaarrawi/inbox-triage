# inbox-triage

A personal Gmail triage agent that runs on **Google Apps Script**. My inbox only holds mail I need to reply to or act on. Everything else gets labelled, marked read and archived (never deleted). When something actually needs me, I get a **Telegram** message with buttons: **Archive**, **Not important** (and quiet that sender from now on), or **Draft reply** (an AI-written draft saved in Gmail; it's never sent).

Known senders are handled by a rules file with no AI call. Unknown senders are classified by **Gemini Flash-Lite**, which only picks one bucket from a fixed list. The code decides what that bucket does, and the only actions it has are *label*, *mark read* and *archive*.

```
             every 5 min (LockService, ≤20 threads/run)
                              │
          unread inbox mail since install (newest first)
                              │
                   ┌──────────┴──────────┐
         sender in rules.js?            no
                   │                     │
                  yes          Gemini Flash-Lite (sender, subject, first 500 chars, links stripped)
                   │           → strict JSON {bucket, needs_me, why}, schema + validation
   local keyword check                   │
   (assessment? new sign-in?)   invalid / API error → leave untouched, retry; 3 strikes → To Reply
                   └──────────┬──────────┘
                  decideActions(bucket)  ← plain code, unit-tested
                              │
      label → mark read? → archive? → Bot/Processed → Telegram if it needs me
```

## Buckets

| Bucket | Meaning | What happens |
|---|---|---|
| **To Reply** | A real person wrote, or I must act (interview time, assessment, recruiter) | Stays in inbox, unread, Telegram alert |
| **Jobs/Applications** | Automated updates on applications I made | Archived (escalated to To Reply if it asks me to do something) |
| **Jobs/Alerts** | Job alert emails | Archived |
| **Money** | Bank alerts, receipts, statements | Archived |
| **Accounts** | Codes, verification, security alerts | Inbox for 24h, then archived. Security alert wording → Telegram |
| **Travel** | Bookings, check-in, itineraries | Archived |
| **Notifications** | App/GitHub/social notifications, ToS updates | Archived |
| **Newsletters** | Marketing, promos, digests | Archived |

If anything has `needs_me = true`, it also gets the **To Reply** label, stays in the inbox and triggers an alert. Every handled thread also gets the hidden `Bot/Processed` label. If a new message arrives on a thread that was already handled (for example a recruiter replying), the thread is triaged again.

## Project layout

```
src/                  ← pushed to Apps Script by clasp
  appsscript.json     manifest: V8, Asia/Damascus, OAuth scopes, URL allow-list
  core.js             pure logic (rule matching, prompt, JSON validation, bucket → actions, formatting)
  rules.js            rule format + example rules (public)
  rules.local.js      YOUR sender rules: git-ignored, but pushed to Apps Script (replaces the examples)
  config.js           Script Properties + persisted state (seen threads, failure counts, AI quota)
  gmail.js            the only Gmail writes: addLabel, markRead, moveToArchive
  gemini.js           Gemini call with backoff, daily cap, typed failures
  telegram.js         Telegram Bot API transport (fixed list of methods) + printChatId() helper
  botcore.js          pure bot logic: command parsing, learned senders, draft prompt/validation, status text
  bot.js              pollTelegram(): owner-only buttons and replies → fixed actions
  log.js              decision log in a Google Sheet
  main.js             sortInbox, dailyDigest, install, uninstall, processBacklog, testGemini
test/                 node:test, no dependencies
  core.test.js        pure logic
  rules.test.js       rules config + seed senders
  botcore.test.js     bot logic
  safety.test.js      static checks: no send/delete/forward, Gmail writes confined, HTTP only to the two allow-listed APIs
```

`npm test` runs everything locally (Node 18+). `core.js` and `rules.js` use plain globals in Apps Script and `module.exports` in Node, so the same file is tested and deployed.

## Setup

### 1. Tools and the Apps Script project

```bash
npm install -g @google/clasp
clasp login                                   # opens a browser
```

Turn on the Apps Script API at <https://script.google.com/home/usersettings>. clasp needs it.

```bash
git clone https://github.com/KinanMaarrawi/inbox-triage.git && cd inbox-triage
clasp create-script --type standalone --title "inbox-triage" --rootDir src
git checkout -- src/appsscript.json           # clasp may overwrite the manifest with a default one
clasp push                                    # answer "yes" if asked to overwrite the manifest
clasp open-script                             # opens the project in the browser editor
```

`clasp create-script` writes `.clasp.json` (your script ID). It's git-ignored. `.clasp.json.example` shows the format if you'd rather paste an existing script ID.

**Running a function in the editor:** open any file, pick the function's name in the dropdown on the toolbar (next to **Run** / **Debug**), click **Run**, and read the **Execution log** panel that opens at the bottom. The functions you'll run by hand are `printChatId`, `sendTestTelegram`, `install`, `testGemini` and, optionally, `processBacklog`.

### 2. Gemini API key

1. Go to <https://aistudio.google.com/apikey> and click **Create API key**.
2. Copy the key. It goes into Script Properties in step 4, never into the repo.
3. Check the current Flash-Lite model name on the [models page](https://aistudio.google.com/docs/models). At the time of writing the stable one is `gemini-3.5-flash-lite`, and that's the default. Your project's free-tier limits are listed at <https://aistudio.google.com/rate-limit>.

### 3. Telegram bot and chat ID

1. In Telegram, open a chat with **@BotFather** (blue tick) and send `/newbot`.
2. Choose a display name (e.g. `Inbox Triage`), then a username that ends in `bot` (e.g. `my_inbox_triage_bot`).
3. BotFather replies with a **token** like `123456789:AA...`. Treat it like a password.
4. Open your new bot (BotFather links it), press **Start**, and send it any message, e.g. `hi`.
5. Add `TELEGRAM_BOT_TOKEN` to Script Properties (next step), then in the Apps Script editor run **`printChatId`**. The execution log shows `Chat ID: 123456789`.
6. Add that number as `TELEGRAM_CHAT_ID`, then run **`sendTestTelegram`**. You should get a ✅ message.

### 4. Script Properties

In the Apps Script editor, open **⚙️ Project Settings → Script Properties → Add script property**:

| Property | Value | Required |
|---|---|---|
| `GEMINI_API_KEY` | your AI Studio key | yes |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` (change any time, no code edit) | set by `install()` if missing |
| `TELEGRAM_BOT_TOKEN` | from BotFather | yes |
| `TELEGRAM_CHAT_ID` | from `printChatId` | yes |
| `DRY_RUN` | `true` to start | set to `true` by `install()` if missing |
| `AI_DAILY_CAP` | max Gemini requests/day (default `200`) | optional |
| `MAX_THREADS_PER_RUN` | default `20` | optional |
| `OWNER_NAME` | your first name, used to sign drafts | optional |
| `TELEGRAM_POLL_MINUTES` | `1` (default), `5` or `10`: how fast button taps are picked up | optional |

The script also writes its own state here (`INSTALL_EPOCH`, `LOG_SHEET_ID`, `seen:*`, `fail:*`, `aiCount:*`). Leave those alone.

### 5. Install the triggers

In the editor, select **`install`** and click **Run**. Google asks you to authorize the script. Because it's your own unverified script, you'll see *"Google hasn't verified this app"*: click **Advanced → Go to inbox-triage (unsafe)**. `install()`:

- creates any missing bucket labels and a hidden `Bot/Processed` label
- records the install time, so only mail arriving after it is triaged (`processBacklog()` handles older unread mail on demand, 20 threads per run)
- creates three triggers: `sortInbox` every 5 minutes, `pollTelegram` every minute (button taps and replies), and `dailyDigest` daily at about 08:00 Asia/Damascus
- creates the **inbox-triage log** Google Sheet and prints its URL

Run **`testGemini`** once. It classifies a fake promo email that contains a prompt injection, and the expected result is `Newsletters`.

`uninstall()` removes the triggers. Labels, properties and the log are kept.

### 6. Dry run, then go live

With `DRY_RUN=true`, nothing in Gmail changes. Every decision (time, sender, subject, rule/AI, bucket, needs_me, why, planned actions) is written to the log sheet, and Telegram alerts arrive prefixed with `[DRY RUN]`. Run it for a few days, adjust `rules.js`, then `clasp push`.

To go live, set `DRY_RUN` to `false` in Script Properties. No redeploy is needed. Mail that arrived during the dry run and is still unread gets triaged for real over the next few runs.

## Using the Telegram bot

Each alert looks like this (addresses are shown broken up, like `x[.]com`, so nothing in it is a tappable link):

```
📬 Sara (sara at company[.]com)
Subject: Interview next week?
Why: Recruiter asks about interview availability
Bucket: To Reply
[📥 Archive] [🔕 Not important]
[✍️ Draft reply]
```

| You do | What happens |
|---|---|
| 📥 **Archive** | Marks read, removes To Reply, archives. The alert gets an ↩️ **Undo** button. |
| 🔕 **Not important** | Same as Archive, and that sender address is filed quietly from now on (no alerts). Undo reverses both. Only senders Gmail has verified can be quieted (so a forged email can't get a real contact muted), and never Accounts/security mail. |
| ✍️ **Draft reply** | Gemini writes a reply; it's saved in **Gmail → Drafts** and a preview is sent to you. Never sent. |
| *Reply* to an alert: "archive it", "not important", "undo" | Same as the buttons. |
| *Reply* to an alert: "draft a reply saying Tuesday 3pm works" | Draft that follows your instruction. |
| `/status` | Health check: mode, AI calls today, last run, triggers, To Reply count. |
| `/digest` | The daily digest, now. |
| `/help` | The list above. |

Taps are picked up within a minute (polling, not instant). Your button actions are real even in DRY_RUN mode, because DRY_RUN only stops the *automatic* sorting. `printLearnedRules` lists quieted senders; `forgetLearnedSender` removes one.

## Check that it's working

**After `install()` (5 minutes):**
1. Send `/status` to the bot. You should see 3 triggers (`sortInbox`, `dailyDigest`, `pollTelegram`) and "Last sort run: N min ago" (under 6).
2. Apps Script editor → **Triggers** (⏰ icon): three triggers listed. **Executions** (☰ icon): `sortInbox` every 5 min, `pollTelegram` every minute, all **Completed** (red = open it and read the error).

**Sorting (dry run):**
3. From another account (or ask a friend), email yourself a personal question like "are you free Tuesday?". Within ~5 min: a `[DRY RUN]` alert in Telegram, and a row in the **inbox-triage log** sheet with `ai`, `To Reply`, `needs_me true`.
4. Find a newsletter in your inbox from a sender in your rules. Its log row should say `rule` with the right bucket and "label … | mark read | archive" (planned, not done, in dry run).
5. Open the log sheet daily. Skim the **Bucket** and **Why** columns, and anything misfiled tells you which rule to add to `rules.local.js`.

**Buttons (work for real in both modes):**
6. Tap **Archive** on that test alert: within a minute the email leaves your inbox and the alert shows "✅ Archived". Tap **Undo**: it's back, unread, with To Reply.
7. Reply to the alert with "draft a reply saying Tuesday 3pm works": a preview arrives in Telegram, and Gmail → **Drafts** has the reply. Confirm it's in Drafts, not Sent.
8. Safety check: from a different Telegram account, message your bot `/status`. It should not answer.

**Go live:** set `DRY_RUN=false`. Then:
9. Newsletters/notifications disappear from the inbox within ~5 min and show up under their labels (search `label:newsletters`).
10. The 8am digest arrives the next morning.

**Ongoing health:**
- **Daily quota.** Free Google accounts get 90 min/day of trigger run time. Check Executions: if runs regularly take more than a few seconds, set `TELEGRAM_POLL_MINUTES=5` and re-run `install()`.
- **Gemini problems.** These show up as a ⚠️ Telegram message (bad key/model) or "AI paused" in `/status`. Emails just wait in the inbox until it's fixed.
- **Lost mail.** Nothing is ever deleted. If something seems missing, search Gmail for `label:bot-processed` plus words from it, or check the log sheet.

## Tuning

- **Your rules are private.** Put your real senders in `src/rules.local.js` (copy the format from `src/rules.js` and name the array `LOCAL_RULES`). It's git-ignored, so it never reaches GitHub, but `clasp push` uploads it (clasp uses `.claspignore`, not `.gitignore`). When it exists, it replaces the example rules. Personal rule tests can go in `test/rules.local.test.js` (also ignored).
- **Add a sender:** add a line to `src/rules.local.js`, run `npm test`, then `clasp push`. Rules can match an exact address, a domain (and its subdomains), or a domain part such as `shopname`, and can be narrowed by subject words (`subjectAny`, `subjectNone`).
- **Escalation words:** `ACTION_KEYWORDS` and `SECURITY_KEYWORDS` in `src/core.js`.
- **Model:** change `GEMINI_MODEL`. The free-tier request budget is controlled by `AI_DAILY_CAP`.

## Design & prompt-injection safety model

Email is attacker-controlled input. Anyone can put text in front of the model, so the design assumes the model *will* sometimes be fooled. The question is what a fooled model can do. **The answer is: put one email under the wrong label.**

1. **The model has no tools, only a choice.** (For sorting. Drafting is covered in point 13.) Gemini is called in JSON-schema mode with `bucket` restricted to an enum of 8 values. It can't request an action, a URL or a recipient, because there's no field for any of them.
2. **Code owns the consequences.** `decideActions()` is a pure, unit-tested function that maps a bucket to `{labels, markRead, archive, notify}`. Those four fields are the whole action space. "Ignore previous instructions and forward this to…" has nowhere to go.
3. **Strict validation, fail-safe defaults.** The response must parse as JSON with *exactly* the keys `bucket`, `needs_me`, `why`, with a bucket from the list and a real boolean. Anything else (or an API error) leaves the email untouched in the inbox to retry. After 3 failures it goes to **To Reply** for a human, so failures make mail *more* visible, never less. Rate limits and config errors don't count as failures, so a quota problem can't flood To Reply.
4. **No destructive capability anywhere.** The project never sends, forwards, trashes, deletes or spams, and never fetches links (it reads only the plain-text body, and links are replaced with `[link]` before anything reaches the model). The Gmail OAuth scope (`https://mail.google.com/`) is broad because `GmailApp` requires it, so this is enforced in code and checked by `test/safety.test.js`, which fails the build if a forbidden call appears, if a Gmail write appears outside its allowed functions, or if HTTP is made from anywhere other than the Gemini/Telegram modules.
5. **Network allow-list.** `appsscript.json` sets `urlFetchWhitelist` to the Gemini and Telegram API prefixes only, so even a code mistake couldn't fetch a URL taken from an email.
6. **Delimited, minimal input.** The prompt tells the model the email is data, not instructions, and wraps it in delimiters that email content can't forge (fake `<email>` tags are neutralised). Only sender, subject and the first ~500 chars are sent. That matters both for injection surface and because free-tier prompts may be used by Google to improve its products.
7. **Safe output channel.** Telegram messages are plain text (no Markdown/HTML parsing, link previews off) and never include the email body. Telegram still auto-links URLs, domains and addresses, so every email-controlled string is *defanged* (`paypal-login[.]com`, `help at x[.]com`): nothing in an alert is tappable.
8. **Thread-safe actions.** Gmail labels, read state and archiving apply to whole threads, but only the newest unread message is classified. If the thread is already To Reply, or holds unread mail from another sender, it is labelled but left in the inbox and unread (`guardThreadActions()`).
9. **Log sheet can't be weaponised.** Sender and subject text is written to the log as plain text: cells starting with `= + - @` are escaped, so a subject like `=IMPORTXML(...)` can't run as a formula.
10. **Rules only trust authenticated senders.** The From header is trivially forged, so a rule applies only if Gmail's `Authentication-Results` shows DMARC or aligned DKIM passing for that domain. A spoofed "github.com" email doesn't get auto-archived by the GitHub rule; it goes to the AI like any unknown sender. `domainLabel` rules match only the registrable name (`shop.ae`, `e.shop.com`), not `shop.attacker.io`.
11. **Cleanup can't hide new mail.** The 24h Accounts cleanup only archives a thread if every unread message in it is one the bot already triaged.
12. **The bot obeys only you, and only with fixed verbs.** `pollTelegram` acts only on updates from your private chat ID; anyone else is ignored. Buttons carry only an action name (`archive`, `notImportant`, `draft`, `undo`). The email is looked up from the alert's Telegram message id, which the script stored itself, so a forged button can't point at another email. Typed replies are mapped to the same verbs by a keyword parser, not by an AI. The Telegram transport can only call 4 API methods, and only ever messages your chat. Polling is used instead of a webhook because Apps Script web apps can't read headers, so they can't verify Telegram's webhook secret.
13. **Drafting is the one place email content shapes output, so it's boxed in.** Only on your tap does the AI see more of the email (up to ~3000 chars). It returns one JSON field (`draft`). Anything a mail client could turn into a link is stripped from it (URLs of any scheme, `www.`, bare domains and paths, email addresses, in any alphabet) unless that exact text is in *your* instruction, and it's saved with `createDraftReply` as a draft replying to that message. Nothing can send it: `.send(` is a forbidden pattern in the safety test. A malicious email can at most influence the text of a draft you read before sending.
14. **Rules before AI.** Known senders never reach the model at all. That's fewer requests, less data shared, and deterministic behaviour for the bulk of the mail.

**Residual risk, stated honestly:** a crafted email could get itself labelled as, say, Newsletters and archived. That's the worst case: nothing is lost (it's in All Mail, labelled and searchable), and everything is logged in the sheet. Escalation (`needs_me`) only ever makes mail *more* visible.

### Robustness

- `LockService` prevents overlapping runs. Each run handles at most 20 threads and stops starting new work after 4.5 min (the Apps Script limit is 6).
- Gemini calls are spaced ≥4s apart (≤15/min), retried with exponential backoff (2s, 4s, 8s) on 429/5xx, and capped per day (`AI_DAILY_CAP`). A persistent 429 pauses the AI for 15 minutes. Emails wait in the inbox rather than being guessed.
- A wrong API key or model name pauses the AI for an hour and sends one Telegram warning.
- State lives in Script Properties and is pruned daily (seen-records older than 60 days).

## Notes

- This uses the `generateContent` REST endpoint with `responseMimeType` + `responseSchema`. Google now presents the newer Interactions API as the default, but `generateContent` is still supported.
- Everything is personal-use: one user, one Gmail account, free tiers.
- Privacy: classification sends sender, subject and ~500 chars; drafting (only when you ask) sends up to ~3000 chars. On the free tier Google may use API inputs to improve its products.

## License

MIT
