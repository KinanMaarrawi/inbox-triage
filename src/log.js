/**
 * log.js: decision log in a Google Sheet (created on first use, ID saved as
 * LOG_SHEET_ID). Every decision is logged in both dry-run and live mode;
 * in dry-run mode this sheet is the only output.
 */

const LOG_HEADERS_ = ['Time', 'Mode', 'From name', 'From address', 'Subject', 'Source', 'Bucket', 'needs_me', 'Why', 'Actions'];

function logSheet_() {
  const p = props_();
  let id = p.getProperty('LOG_SHEET_ID');
  let ss = null;
  if (id) {
    try {
      ss = SpreadsheetApp.openById(id);
    } catch (e) {
      ss = null;
    }
  }
  if (!ss) {
    ss = SpreadsheetApp.create('inbox-triage log');
    p.setProperty('LOG_SHEET_ID', ss.getId());
    const sh = ss.getSheets()[0];
    sh.setName('Decisions');
    sh.appendRow(LOG_HEADERS_);
    sh.setFrozenRows(1);
    console.log('Created log sheet: ' + ss.getUrl());
  }
  return ss.getSheets()[0];
}

/** rows: arrays matching LOG_HEADERS_. Written in one batch per run. */
function writeLogRows_(rows) {
  if (!rows.length) return;
  try {
    const sh = logSheet_();
    // Email text is attacker-controlled: write cells as plain text, never formulas.
    const safe = rows.map((r) => r.map((v, i) => (i === 0 ? v : sanitizeCell(typeof v === 'string' ? v : String(v)))));
    const range = sh.getRange(sh.getLastRow() + 1, 1, safe.length, LOG_HEADERS_.length);
    range.offset(0, 1, safe.length, LOG_HEADERS_.length - 1).setNumberFormat('@');
    range.setValues(safe);
  } catch (e) {
    console.warn('Could not write log sheet: ' + e);
    rows.forEach((r) => console.log(JSON.stringify(r)));
  }
}

function describeActions_(a) {
  if (!a) return '';
  const parts = ['label: ' + a.labels.join(', ')];
  parts.push(a.markRead ? 'mark read' : 'keep unread');
  parts.push(a.archive ? 'archive' : 'keep in inbox');
  if (a.notify) parts.push('telegram');
  return parts.join(' | ');
}

/** SETUP HELPER. Prints the log sheet URL. */
function printLogSheetUrl() {
  console.log(logSheet_().getParent().getUrl());
}
