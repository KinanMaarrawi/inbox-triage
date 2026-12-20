const test = require('node:test');
const assert = require('node:assert/strict');
const c = require('../src/core.js');
const { RULES, EXAMPLE_RULES } = require('../src/rules.js');

const pick = (from, subject) => {
  const r = c.matchRule(c.parseSender(from), subject || '', RULES);
  return r ? r.bucket : null;
};

test('every rule is well-formed (examples and local)', () => {
  EXAMPLE_RULES.concat(RULES).forEach((r, i) => {
    assert.ok(c.BUCKETS.includes(r.bucket), 'rule ' + i + ' bad bucket ' + r.bucket);
    const kinds = ['address', 'domain', 'domainLabel'].filter((k) => r[k]);
    assert.equal(kinds.length, 1, 'rule ' + i + ' needs exactly one of address/domain/domainLabel');
    if (r.domain) assert.match(r.domain, /^[a-z0-9.-]+\.[a-z0-9-]+$/, 'rule ' + i);
    if (r.address) assert.match(r.address, /^[^@\s]+@[a-z0-9.-]+$/, 'rule ' + i);
  });
});

test('no duplicate rules', () => {
  const keys = RULES.map((r) => JSON.stringify([r.address, r.domain, r.domainLabel, r.subjectAny, r.subjectNone]));
  assert.equal(new Set(keys).size, keys.length);
});

test('example rules behave', () => {
  const ex = (from, subject) => {
    const r = c.matchRule(c.parseSender(from), subject || '', EXAMPLE_RULES);
    return r ? r.bucket : null;
  };
  assert.equal(ex('GitHub <notifications@github.com>', 'PR opened'), 'Notifications');
  assert.equal(ex('PayPal <service@paypal.com>', 'Receipt for your payment'), 'Money');
  assert.equal(ex('PayPal <service@paypal.com>', 'Holiday offers'), null);
  assert.equal(ex('LinkedIn <messages-noreply@linkedin.com>', 'You have a new message'), null);
  assert.equal(ex('Friend <friend@gmail.com>', 'hi'), null);
});

test('examples/rules.local.js (the starter users copy) is valid', () => {
  const { LOCAL_RULES } = require('../examples/rules.local.js');
  assert.ok(LOCAL_RULES.length > 0);
  LOCAL_RULES.forEach((r, i) => {
    assert.ok(c.BUCKETS.includes(r.bucket), 'example rule ' + i);
    assert.equal(['address', 'domain', 'domainLabel'].filter((k) => r[k]).length, 1, 'example rule ' + i);
  });
});
