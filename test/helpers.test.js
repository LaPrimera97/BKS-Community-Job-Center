const test = require('node:test');
const assert = require('node:assert/strict');

const { isValidSouthAfricanId } = require('../netlify/functions/lib/saId');
const { APPLICATION_STATUSES, JOB_STATUSES, isAllowedStatus } = require('../netlify/functions/lib/statuses');
const { checkDeclaredFile, matchesSignature, MAX_BYTES } = require('../netlify/functions/lib/uploads');
const { issueUserToken, verifyToken } = require('../netlify/functions/lib/tokens');
const { isValidDateOnly, isJobCurrentlyOpen } = require('../netlify/functions/lib/jobDates');
const { normalizedName, normalizedPhone, normalizedEmail } = require('../netlify/functions/lib/applicationInput');
const { storageKey } = require('../netlify/functions/lib/rateLimitKey');

test('South African ID validation rejects malformed values', () => {
  assert.equal(isValidSouthAfricanId('123'), false);
  assert.equal(isValidSouthAfricanId('abcdefghijklm'), false);
  assert.equal(isValidSouthAfricanId('9913329999999'), false);
});

test('status allowlists reject unknown values', () => {
  assert.equal(isAllowedStatus('Pending', APPLICATION_STATUSES), true);
  assert.equal(isAllowedStatus('Archived', APPLICATION_STATUSES), false);
  assert.equal(isAllowedStatus('Open', JOB_STATUSES), true);
  assert.equal(isAllowedStatus('Draft', JOB_STATUSES), false);
});

test('declared file checks enforce supported types and sizes', () => {
  assert.equal(checkDeclaredFile('cv', { name: 'resume.exe', size: 100 }).ok, false);
  assert.equal(checkDeclaredFile('cv', { name: 'resume.pdf', size: 0 }).ok, false);
  assert.equal(checkDeclaredFile('cv', { name: 'resume.pdf', size: MAX_BYTES }).ok, true);
  assert.equal(checkDeclaredFile('id', { name: 'id.png', size: 100 }).ok, true);
});

test('file signature checks identify supported document types', () => {
  assert.equal(matchesSignature('pdf', Buffer.from([0x25, 0x50, 0x44, 0x46, 0])), true);
  assert.equal(matchesSignature('png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true);
  assert.equal(matchesSignature('jpg', Buffer.from([0, 0, 0])), false);
});

test('user tokens require the configured secret and reject tampering', () => {
  process.env.TOKEN_SECRET = 'test-secret-that-is-at-least-32-characters';
  const token = issueUserToken('Applicant@Example.com');
  const payload = verifyToken(token, 'user');
  assert.equal(payload.email, 'applicant@example.com');
  assert.equal(verifyToken(token + 'tampered', 'user'), null);
});

test('job closing dates are strict calendar dates and expire in South African time', () => {
  const now = new Date('2026-12-05T12:00:00.000Z');
  assert.equal(isValidDateOnly('2024-02-29'), true);
  assert.equal(isValidDateOnly('2026-02-29'), false);
  assert.equal(isValidDateOnly('2026-2-05'), false);
  assert.equal(isJobCurrentlyOpen({ status: 'Open', closing: '2026-12-05' }, now), true);
  assert.equal(isJobCurrentlyOpen({ status: 'Open', closing: '2026-12-04' }, now), false);
  assert.equal(isJobCurrentlyOpen({ status: 'Closed', closing: '2026-12-31' }, now), false);
});

test('application inputs reject blank names and out-of-range values', () => {
  assert.equal(normalizedName('  '), null);
  assert.equal(normalizedName('A'.repeat(101)), null);
  assert.equal(normalizedName('  Applicant  '), 'Applicant');
  assert.equal(normalizedPhone('082 123 4567'), '0821234567');
  assert.equal(normalizedPhone('08212345678'), null);
  assert.equal(normalizedEmail('  '), '');
  assert.equal(normalizedEmail('Applicant@Example.com'), 'applicant@example.com');
  assert.equal(normalizedEmail('not-an-email'), null);
  assert.equal(normalizedEmail('a'.repeat(250) + '@x.co'), null);
});

test('rate-limit identifiers are deterministic HMACs rather than raw values', () => {
  process.env.TOKEN_SECRET = 'test-secret-that-is-at-least-32-characters';
  const raw = 'upload-id:9001015009087';
  const key = storageKey(raw);
  assert.equal(storageKey(raw), key);
  assert.equal(key.includes(raw), false);
  process.env.TOKEN_SECRET = 'different-test-secret-that-is-32-chars';
  assert.notEqual(storageKey(raw), key);
});
