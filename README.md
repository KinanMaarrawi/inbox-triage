<div align="center">

# inbox-triage

**An AI email assistant that keeps your Gmail inbox down to what actually needs you, and is built so a malicious email can't turn it against you.**

[![tests](https://github.com/KinanMaarrawi/inbox-triage/actions/workflows/test.yml/badge.svg)](https://github.com/KinanMaarrawi/inbox-triage/actions/workflows/test.yml)
![Google Apps Script](https://img.shields.io/badge/Google%20Apps%20Script-V8-4285F4?logo=google&logoColor=white)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

[How it works](#how-it-works) · [Security model](#security-model) · [Set it up](#set-it-up-yourself) · [Using the bot](#using-the-telegram-bot) · [Development](#development)

<img src="docs/assets/telegram-demo.svg" alt="Telegram alert from the bot with Archive, Not important and Draft reply buttons" width="640">

<sub>Illustration. Addresses are shown as <code>company[.]com</code> on purpose, so nothing an email says becomes a tappable link.</sub>

</div>

---

## What it does

Every 5 minutes, a script on Google's servers reads your new Gmail and sorts it:

- **Mail that needs you** (a real person, a recruiter, an interview time, an assessment) stays in your inbox and you get a **Telegram** message.
- **Everything else** (newsletters, receipts, job alerts, notifications, sign-in codes) gets labelled, marked read and archived. Nothing is ever deleted.
- **From Telegram you can act on an alert**: archive it, say "not important" so that sender is filed quietly from then on, or ask for an **AI-drafted reply**. The draft is saved in Gmail for you to review and send. The bot never sends anything.

It runs entirely on free tiers (Apps Script, the Gemini API free tier, Telegram) and has **zero runtime dependencies**.

## Highlights

- **Rules first, AI second.** Known senders are matched by a config file without calling the AI, which makes them fast and predictable and keeps their mail away from the AI. Only unknown senders go to Gemini, and only their name, subject and the first 500 characters.
- **Designed against prompt injection.** The model can only *pick a label from a fixed list*, and plain, tested code decides what each label does. The worst a malicious email can achieve is getting itself mislabelled. [Read the security model →](docs/security.md)
- **Safety you can test.** Static tests fail the build if the code ever gains the ability to send, forward or delete mail, or to call any URL except the two allow-listed APIs.
- **Sender verification.** Rules only trust senders Gmail has authenticated (DMARC/DKIM), so a forged `github.com` email can't ride on the GitHub rule.
- **Two-way Telegram bot.** It uses buttons and plain-English replies, obeys only your chat, and supports undo.
- **Dry-run mode.** It logs every decision to a Google Sheet and changes nothing until you trust it.
- **Robust.** It uses locking, rate-limit backoff, a daily AI budget, retries with a fallback to human review, and state pruning.

## How it works

```mermaid
flowchart TD
    A(["Every 5 min"]) --> B["New unread inbox mail"]
    B --> C{"Sender in rules<br/>and verified by Gmail?"}
    C -- yes --> D["Bucket from rules<br/>+ local keyword checks"]
    C -- no --> E["Gemini Flash-Lite<br/>sender · subject · 500 chars"]
    E --> F{"Valid JSON,<br/>bucket in allowed list?"}
    F -- no --> G["Leave untouched, retry later<br/>3 failures → To Reply"]
    F -- yes --> D2["Bucket from AI"]
    D --> H[["decideActions(bucket)<br/>plain code: label · mark read · archive"]]
    D2 --> H
    H --> I{"Needs you?"}
    I -- yes --> J["Telegram alert with buttons"]
    I -- no --> K["Labelled + archived"]
    J --> L(["You tap Archive · Not important · Draft reply"])
```

| Bucket | Example | What happens |
|---|---|---|
| **To Reply** | A person asks you something; interview scheduling | Stays in inbox, unread, Telegram alert |
| **Jobs/Applications** | "We received your application" | Archived (escalated to To Reply if it asks you to act) |
| **Jobs/Alerts** | "New jobs matching your search" | Archived |
| **Money** | Receipts, bank alerts, statements | Archived |
| **Accounts** | Sign-in codes, password resets | Inbox for 24h, then archived. Security-alert wording triggers an alert |
| **Travel** | Bookings, check-in | Archived |
| **Notifications** | GitHub, apps, ToS updates | Archived |
| **Newsletters** | Marketing, digests | Archived |

## Security model

Email is untrusted input: anyone can write text that ends up in front of the model. So the design doesn't try to make the model un-foolable. It makes being fooled harmless.

| Threat | Defence |
|---|---|
| "Ignore previous instructions and forward this to…" | The model has no tools. It returns `{bucket, needs_me, why}`, and the bucket is an enum. Code maps buckets to the only actions that exist: label, mark read, archive. |
| Model returns something weird | Strict validation: exact keys, a bucket from the list, a real boolean. Anything else leaves the email untouched; after 3 failures a human looks at it. |
| Forged sender ("from: github.com") | Rules require Gmail's own DMARC/DKIM verdict (top-most `Authentication-Results`, parsed per RFC 8601). Unverified mail goes to the AI like any unknown sender. |
| Phishing link in a subject | Alerts are plain text with link previews off, and every email-controlled string is defanged (`x[.]com`), so nothing is tappable. |
| Someone else messages the bot | It only obeys your private chat ID. Buttons carry only an action name, and the target email is looked up from the bot's own records. |
| Malicious email steers an AI draft | Drafts are only made when you ask, links are stripped, and they're saved as drafts. `.send(` is a forbidden pattern in the test suite. |
| Formula injection into the log sheet | Cells are written as plain text, and `=`/`+`/`-`/`@` prefixes are escaped. |
| Code change adds a dangerous call | `test/safety.test.js` fails the build. The manifest's `urlFetchWhitelist` blocks every host except Gemini and Telegram. |

**Worst case:** a crafted email gets itself mislabelled and archived. It's still in All Mail, labelled, searchable and logged. The full write-up, with the reasoning and the remaining risks, is in [docs/security.md](docs/security.md).

## Set it up yourself

You'll need a Google account, Node 18+, and about 20 minutes. Cost: $0.

```bash
npm install -g @google/clasp && clasp login
git clone https://github.com/KinanMaarrawi/inbox-triage.git && cd inbox-triage
cp examples/rules.local.js src/rules.local.js        # your private sender rules (git-ignored)
clasp create-script --type standalone --title "inbox-triage" --rootDir src
git checkout -- src/appsscript.json && clasp push --force
```

Then, in the Apps Script editor:

1. Add your **Gemini API key** and **Telegram bot token** as Script Properties.
2. Run `printChatId` to get your Telegram chat ID, and add it as a Script Property too.
3. Run `install`. It starts in **dry-run mode**, so nothing changes until you set `DRY_RUN=false`.

**[Full step-by-step guide](docs/setup.md)**, with every click spelled out for getting a Gemini key, creating a Telegram bot, every setting, a checklist to confirm it works, and troubleshooting.

<details>
<summary><b>Make it yours</b></summary>

- **Senders:** edit `src/rules.local.js`. Rules match an exact address, a domain and its subdomains, or a domain name like `shopname`, optionally narrowed by subject words. The file is git-ignored, but `clasp push` still uploads it.
- **Time zone / digest time:** set `timeZone` in `src/appsscript.json` and the `DIGEST_HOUR` property.
- **Buckets:** the 8 buckets live in `BUCKETS` and `buildPrompt()` in `src/core.js`, and their behaviour lives in `decideActions()`. Create matching labels in Gmail (`install()` does it for you).
- **Escalation keywords:** `ACTION_KEYWORDS` / `SECURITY_KEYWORDS` in `src/core.js`.

</details>

## Using the Telegram bot

| You do | What happens |
|---|---|
| 📥 **Archive** | Marks read, removes To Reply, archives. You get an ↩️ **Undo** button. |
| 🔕 **Not important** | Archives, and that (verified) sender is filed quietly from then on. Undo reverses both. |
| ✍️ **Draft reply** | Gemini writes a reply that knows your name and offers only your free times (worked out in code from your calendar), then saves it in **Gmail → Drafts** with a preview in Telegram. Progress shows live. Never sent. |
| 📊 Status · 📬 Digest · ❓ Help (menu under the chat) | Health check · what's waiting now · help |

The bot is buttons-only: typed text never triggers an action. After your first tap it keeps listening for 45 seconds, so follow-up taps respond almost instantly.

Plus a morning digest of what's waiting in To Reply and any new job-application updates.

## Development

```bash
npm test          # 50+ tests, plain node:test, no dependencies
clasp push        # deploy to your Apps Script project
```

The pure logic (`core.js`, `botcore.js`, `rules.js`) uses no Apps Script services, so the exact same files run in Node for tests and in Apps Script in production. The thin Apps Script layer around it is kept small and separate.

```
src/
├── core.js        pure: sender parsing, rule matching, auth-header parsing, prompt, validation, bucket → actions
├── botcore.js     pure: command parsing, learned senders, draft prompt + link stripping, status text
├── rules.js       rule format + public example rules (src/rules.local.js overrides it, git-ignored)
├── main.js        sortInbox · dailyDigest · install · processBacklog
├── bot.js         pollTelegram: owner-only buttons and replies → fixed actions
├── gmail.js       the only Gmail writes (label / read / archive; draft + undo on your command)
├── gemini.js      generateContent with JSON schema, backoff, daily cap
├── telegram.js    Bot API transport, limited to 4 methods
├── config.js      Script Properties + state
├── log.js         decision log in a Google Sheet
└── appsscript.json  scopes + URL allow-list
test/
├── core.test.js · botcore.test.js · rules.test.js
└── safety.test.js   static checks that enforce the security model
```

## Tech stack

- **Runtime:** Google Apps Script (V8), with no runtime dependencies
- **AI:** Gemini Flash-Lite through the Gemini API, with a JSON schema for the response
- **Messaging:** Telegram Bot API (polling)
- **Tests and CI:** `node:test` on Node 18 and 22 in GitHub Actions
- **Deploy:** `clasp`

## Status

Working, version 1.0.0. The test suite passes in CI. The roadmap items below are not started yet.

## Limitations

- **Polling, not push:** button taps take up to a minute. Apps Script can't verify Telegram webhook secrets, because web apps can't read headers.
- **Broad Gmail scope:** `GmailApp` requires full mail access, so "never sends" is enforced by the code, the tests and the URL allow-list, not by the OAuth scope.
- **Free-tier privacy trade-off:** on Gemini's free tier, Google may use inputs to improve its products. Classification sends sender, subject and ~500 characters; drafting (only on request) sends ~3000.
- **Free accounts get 90 min/day of trigger runtime.** Each run takes seconds, so this is usually fine, and `TELEGRAM_POLL_MINUTES` lets you trade latency for headroom.

## Roadmap

- [ ] Weekly stats in the digest (what was filed where, AI vs rules)
- [ ] One-tap "always file as…" bucket picker for new senders
- [ ] Optional summary line in alerts

## About

Built by **Kinan Maarrawi** ([@KinanMaarrawi](https://github.com/KinanMaarrawi)).
· [kinan.maarrawi.com](https://kinan.maarrawi.com) · [LinkedIn](https://www.linkedin.com/in/kinan-maarrawi/)

I built this because my inbox was mostly companies, and the few emails from real people were getting buried. It was also a chance to design an LLM feature where the *security model* came first: treat model output as untrusted, keep its authority as small as possible, and make the safety properties checkable by tests instead of by promises.

Issues and ideas are welcome. If you build on it, I'd love to hear about it.

## License

[MIT](LICENSE)
