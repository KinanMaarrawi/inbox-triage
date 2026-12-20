/**
 * Static safety checks over the deployed source (src/). These make the
 * "it can never send, forward or delete" claim testable: if someone adds a
 * send/delete/forward call, a new Gmail write, a new Telegram method or a
 * new outbound URL, the test suite fails.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SRC = path.join(__dirname, '..', 'src');
const files = fs.readdirSync(SRC).filter((f) => f.endsWith('.js'));
const strip = (code) => code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1'); // drop comments
const sources = Object.fromEntries(files.map((f) => [f, strip(fs.readFileSync(path.join(SRC, f), 'utf8'))]));

const FORBIDDEN = [
  /\bMailApp\b/,
  /\.sendEmail\s*\(/,
  /\.reply(All)?\s*\(/,
  /\.forward\s*\(/,
  /\.createDraft\s*\(/,
  /\.createDraftReplyAll\s*\(/,
  /\.send\s*\(/, // e.g. GmailDraft.send(): drafts are saved, never sent
  /\.update\s*\(/, // GmailDraft.update() could retarget a draft
  /moveTo(Trash|Spam)\s*\(/,
  /move(Message|Thread)s?ToTrash\s*\(/,
  /\.markSpam\s*\(/,
  /\.deleteLabel\s*\(/,
  /\.getAttachments\s*\(/,
  /\.getBody\s*\(/, // HTML body (where links live); only getPlainBody is used
  /\beval\s*\(/,
  /new\s+Function\s*\(/,
];

test('no file calls a forbidden Gmail/mail operation', () => {
  for (const [file, code] of Object.entries(sources)) {
    for (const re of FORBIDDEN) assert.ok(!re.test(code), file + ' matches forbidden pattern ' + re);
  }
});

test('advanced Gmail API: only Labels.create, read-only Messages.get (metadata) and SendAs.list', () => {
  for (const [file, code] of Object.entries(sources)) {
    const calls = code.match(/Gmail\.Users\.[A-Za-z]+(\.[A-Za-z]+)+/g) || [];
    calls.forEach((call) => assert.ok(['Gmail.Users.Labels.create', 'Gmail.Users.Messages.get', 'Gmail.Users.Settings.SendAs.list'].includes(call), file + ': ' + call));
    (code.match(/Gmail\.Users\.Messages\.get\([^)]*\)/g) || []).forEach((call) =>
      assert.match(call, /format: 'metadata'/, file + ': Messages.get must be metadata-only'));
  }
});

test('Gmail writes: automatic sorting can only label/read/archive', () => {
  const writes = /\.(addLabel|removeLabel|markRead|markUnread|moveToArchive|moveToInbox|createDraftReply)\s*\(/g;
  for (const [file, code] of Object.entries(sources)) {
    const found = code.match(writes) || [];
    if (!['gmail.js', 'main.js'].includes(file)) assert.equal(found.length, 0, file + ' writes to Gmail directly');
    if (file === 'main.js') found.forEach((m) => assert.match(m, /addLabel|markRead|moveToArchive/, 'main.js: ' + m));
  }
});

test('Gmail writes triggered by your Telegram taps live in three small functions', () => {
  const g = sources['gmail.js'];
  const fnBody = (name) => {
    const i = g.indexOf('function ' + name + '(');
    assert.ok(i >= 0, name + ' missing');
    return g.slice(i, g.indexOf('\n}\n', i));
  };
  assert.match(fnBody('botArchive_'), /removeLabel\(getOrCreateLabel_\(TO_REPLY\)\)/);
  assert.equal((g.match(/\.removeLabel\s*\(/g) || []).length, 1, 'removeLabel only for To Reply in botArchive_');
  assert.equal((g.match(/\.createDraftReply\s*\(/g) || []).length, 1, 'one draft call');
  assert.ok(fnBody('botSaveDraft_').includes('createDraftReply'), 'drafts only from botSaveDraft_');
  assert.ok(!/\.(moveToInbox|markUnread)\s*\(/.test(g.replace(fnBody('botUndo_'), '')), 'moveToInbox/markUnread only in botUndo_');
});

test('Telegram: fixed list of API methods, nothing that touches other chats', () => {
  const t = sources['telegram.js'];
  const m = /TELEGRAM_METHODS_ = \[([^\]]*)\]/.exec(t);
  assert.ok(m);
  assert.deepEqual(m[1].split(',').map((x) => x.trim().replace(/'/g, '')).sort(),
    ['answerCallbackQuery', 'editMessageText', 'getMe', 'getUpdates', 'getWebhookInfo', 'sendMessage', 'setMyCommands']);
  assert.match(t, /chat_id: c\.telegramChatId/);
  assert.ok(!/chat_id:\s*(?!c\.telegramChatId)[a-z]/i.test(t.replace(/chat_id: c\.telegramChatId/g, '')), 'messages only go to your chat');
});

test('calendar is read-only and only computed free windows leave it', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(SRC, 'appsscript.json'), 'utf8'));
  const cal = manifest.oauthScopes.filter((x) => /calendar/.test(x));
  assert.deepEqual(cal, ['https://www.googleapis.com/auth/calendar.readonly']);
  const all = Object.values(sources).join('\n');
  assert.ok(!/\.(createEvent|createAllDayEvent|createEventSeries|createEventFromDescription|deleteEvent|setTitle|setTime|addGuest|removeGuest|setMyStatus)\(/.test(all), 'no calendar writes');
  const c = sources['calendar.js'];
  assert.ok(!/getTitle|getDescription|getGuestList|getLocation/.test(c), 'event titles/guests/descriptions never read');
  const fn = c.slice(c.indexOf('function calendarFreeTimes_'), c.indexOf('function todayText_'));
  assert.match(fn, /return groupByDay\(\s*free,/, 'only free windows are returned');
  assert.ok(!/busy/.test(sources['bot.js']), 'busy times never reach the draft code');
});

test('typed text never triggers an email action (buttons only)', () => {
  const b = sources['bot.js'];
  const handleMessage = b.slice(b.indexOf('function handleMessage_'), b.indexOf('function performAction_'));
  assert.ok(handleMessage.length > 0);
  assert.ok(!/performAction_/.test(handleMessage), 'messages can only run status/digest/help');
});

test('bot only obeys your private chat', () => {
  const b = sources['bot.js'];
  assert.match(b, /function isOwnerChat_\(chat, from, cfg\)/);
  assert.match(b, /chat\.type === 'private'/);
  assert.match(b, /String\(chat\.id\) === String\(cfg\.telegramChatId\)/);
  assert.match(b, /if \(!msg \|\| !isOwnerChat_\(msg\.chat, q\.from, cfg\)\)/);
  assert.match(b, /if \(!isOwnerChat_\(m\.chat, m\.from, cfg\)\) return;/);
});

test('outbound HTTP only from gemini.js and telegram.js, to fixed base URLs', () => {
  for (const [file, code] of Object.entries(sources)) {
    const calls = code.match(/UrlFetchApp\.fetch\s*\(\s*[^,]+/g) || [];
    if (!['gemini.js', 'telegram.js'].includes(file)) {
      assert.equal(calls.length, 0, file + ' makes HTTP calls');
      continue;
    }
    calls.forEach((call) => assert.match(call, /fetch\s*\(\s*(url|TELEGRAM_BASE_\s*\+)/, file + ': ' + call));
  }
  assert.match(sources['gemini.js'], /const url = GEMINI_BASE_ \+/);
  assert.match(sources['gemini.js'], /GEMINI_BASE_ = 'https:\/\/generativelanguage\.googleapis\.com\/v1beta\/models\/'/);
  assert.match(sources['telegram.js'], /TELEGRAM_BASE_ = 'https:\/\/api\.telegram\.org\/bot'/);
});

test('manifest allow-lists exactly the two API hosts', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(SRC, 'appsscript.json'), 'utf8'));
  assert.deepEqual(manifest.urlFetchWhitelist.slice().sort(), [
    'https://api.telegram.org/',
    'https://generativelanguage.googleapis.com/v1beta/models/',
  ]);
  assert.equal(manifest.runtimeVersion, 'V8');
  assert.match(manifest.timeZone, /^[A-Za-z_]+\/[A-Za-z_\/+-]+$|^UTC$/, 'timeZone must be an IANA name');
});

test('no secrets committed in src/', () => {
  for (const [file, code] of Object.entries(sources)) {
    assert.ok(!/AIza[0-9A-Za-z_-]{30,}/.test(code), file + ' contains what looks like a Google API key');
    assert.ok(!/\b\d{8,10}:[A-Za-z0-9_-]{30,}\b/.test(code), file + ' contains what looks like a Telegram bot token');
  }
});
