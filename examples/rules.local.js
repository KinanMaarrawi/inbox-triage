/**
 * Starter for YOUR private rules. Copy it into src/:
 *
 *   cp examples/rules.local.js src/rules.local.js
 *
 * src/rules.local.js is git-ignored (your senders never reach GitHub) but is
 * pushed to Apps Script by clasp. When it exists it replaces the examples in
 * src/rules.js. The rule format is documented at the top of src/rules.js.
 *
 * Tip: run in DRY_RUN for a few days, look at the "From address" column of the
 * log sheet, and add the senders that show up often.
 */

const LOCAL_RULES = [
  // Exact address
  { bucket: 'Jobs/Alerts', address: 'jobalerts-noreply@linkedin.com' },

  // A domain and all its subdomains
  { bucket: 'Notifications', domain: 'github.com' },
  { bucket: 'Jobs/Applications', domain: 'myworkday.com' },

  // Only when the subject matches (everything else from that domain goes to the AI)
  { bucket: 'Money', domain: 'paypal.com', subjectAny: ['receipt', 'payment', 'you sent', 'you received'] },
  { bucket: 'Travel', domain: 'booking.com', subjectAny: ['booking', 'confirmation', 'reservation'] },

  // Everything from a domain EXCEPT subjects that look like real conversations
  { bucket: 'Newsletters', domain: 'linkedin.com', subjectNone: ['message', 'invitation', 'job alert'] },

  // Any domain named like this (shopname.com, e.shopname.ae, shopname.co.uk)
  { bucket: 'Newsletters', domainLabel: 'shopname' },
];

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { LOCAL_RULES };
}
