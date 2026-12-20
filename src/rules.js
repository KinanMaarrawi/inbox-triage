/**
 * rules.js: known senders → bucket. A match here skips the AI entirely.
 *
 * Your real rules live in src/rules.local.js (git-ignored, still pushed to
 * Apps Script by clasp). If that file exists, it is used INSTEAD of the
 * EXAMPLE_RULES below, so the public repo never contains your senders.
 * To start: cp src/rules.example.local.js src/rules.local.js  (or copy EXAMPLE_RULES).
 *
 * Rule shapes (most specific match wins: address > longer domain > shorter domain > label):
 *   { bucket, address: 'someone@example.com' }   exact address
 *   { bucket, domain: 'example.com' }            domain and all its subdomains
 *   { bucket, domainLabel: 'shopname' }          any domain containing that part (shopname.ae, e.shopname.com)
 * Optional filters:
 *   subjectAny:  [...]  only match if the subject contains one of these (case-insensitive)
 *   subjectNone: [...]  don't match if the subject contains one of these
 * If a sender's rule doesn't match (e.g. subject filter fails), the email goes to the AI.
 *
 * Bucket names must be exactly one of the 8 in core.js. Rules with an unknown bucket are ignored.
 */

const EXAMPLE_RULES = [
  { bucket: 'Jobs/Alerts', domain: 'glassdoor.com' },
  { bucket: 'Jobs/Applications', domain: 'myworkday.com' },
  { bucket: 'Money', domain: 'paypal.com', subjectAny: ['receipt', 'payment', 'you sent', 'you received'] },
  { bucket: 'Accounts', domain: 'accounts.google.com' },
  { bucket: 'Travel', domain: 'booking.com', subjectAny: ['booking', 'confirmation', 'reservation', 'check-in'] },
  { bucket: 'Notifications', domain: 'github.com' },
  { bucket: 'Newsletters', domain: 'substack.com' },
  { bucket: 'Newsletters', domain: 'linkedin.com', subjectNone: ['message', 'invitation', 'job alert'] },
];

/** The rule set in use: rules.local.js if present, else the examples. */
function getRules_() {
  // In Apps Script all files share one global scope, so LOCAL_RULES is visible if rules.local.js was pushed.
  return typeof LOCAL_RULES !== 'undefined' ? LOCAL_RULES : EXAMPLE_RULES;
}

if (typeof module !== 'undefined' && module.exports) {
  let local = null;
  try {
    local = require('./rules.local.js').LOCAL_RULES;
  } catch (e) {
    local = null;
  }
  module.exports = { EXAMPLE_RULES, LOCAL_RULES: local, RULES: local || EXAMPLE_RULES };
}
