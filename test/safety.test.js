/**
 * Static safety checks over the deployed source (src/). These make the
 * "it can only label, mark read and archive" claim testable: if someone adds
 * a send/delete/forward call or a new outbound URL, the test suite fails.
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
  /\.createDraftReply(All)?\s*\(/,
  /moveTo(Trash|Spam)\s*\(/,
  /move(Message|Thread)s?ToTrash\s*\(/,
  /\.markSpam\s*\(/,
  /\.deleteLabel\s*\(/,
  /\.removeLabel\s*\(/,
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

test('advanced Gmail API: only Labels.create and read-only Messages.get (metadata)', () => {
  for (const [file, code] of Object.entries(sources)) {
    const calls = code.match(/Gmail\.Users\.[A-Za-z]+\.[A-Za-z]+/g) || [];
    calls.forEach((call) => assert.ok(['Gmail.Users.Labels.create', 'Gmail.Users.Messages.get'].includes(call), file + ': ' + call));
    (code.match(/Gmail\.Users\.Messages\.get\([^)]*\)/g) || []).forEach((call) =>
      assert.match(call, /format: 'metadata'/, file + ': Messages.get must be metadata-only'));
  }
});

test('Gmail writes only happen in gmail.js and main.js, and only label/read/archive', () => {
  const writes = /\.(addLabel|markRead|markUnread|moveToArchive|moveToInbox)\s*\(/g;
  for (const [file, code] of Object.entries(sources)) {
    const found = code.match(writes) || [];
    if (!['gmail.js', 'main.js'].includes(file)) assert.equal(found.length, 0, file + ' writes to Gmail');
    found.forEach((m) => assert.match(m, /addLabel|markRead|moveToArchive/, file + ': ' + m));
  }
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
  assert.equal(manifest.timeZone, 'Asia/Damascus');
});

test('no secrets committed in src/', () => {
  for (const [file, code] of Object.entries(sources)) {
    assert.ok(!/AIza[0-9A-Za-z_-]{30,}/.test(code), file + ' contains what looks like a Google API key');
    assert.ok(!/\b\d{8,10}:[A-Za-z0-9_-]{30,}\b/.test(code), file + ' contains what looks like a Telegram bot token');
  }
});
