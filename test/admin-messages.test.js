const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');

function loadHandler(file, db, state) {
  const original = Module._load;
  Module._load = function (request) {
    if (request.endsWith('lib/supabaseClient')) return { supabase: { from: table => query(db, table) } };
    if (request.endsWith('lib/adminAuth')) return { requireAdmin: () => state.admin !== false };
    return original.apply(this, arguments);
  };
  const full = path.resolve(__dirname, '..', 'netlify', 'functions', file);
  delete require.cache[full];
  try {
    return require(full).handler;
  } finally {
    Module._load = original;
  }
}

function query(db, table) {
  const filters = [];
  const st = { op: 'select', head: false };
  const api = {
    select(cols, opts) { st.sel = true; if (opts && opts.head) st.head = true; if (opts && opts.count) st.count = true; return api; },
    order() { return api; },
    limit() { return api; },
    eq(c, v) { filters.push(r => String(r[c]) === String(v)); return api; },
    in(c, vs) { filters.push(r => vs.map(String).includes(String(r[c]))); return api; },
    insert(row) { st.op = 'insert'; st.row = row; return api; },
    update(row) { st.op = 'update'; st.row = row; return api; },
    maybeSingle() { st.single = true; return api; },
    single() { st.single = true; return api; },
    then(resolve, reject) {
      try {
        const rows = db[table].filter(r => filters.every(f => f(r)));
        if (st.op === 'insert') {
          const row = { id: db[table].length + 1, created_at: new Date().toISOString(), ...st.row };
          db[table].push(row);
          return resolve({ data: st.single ? row : [row], error: null });
        }
        if (st.op === 'update') { rows.forEach(r => Object.assign(r, st.row)); return resolve({ data: rows, error: null }); }
        if (st.count && st.head) return resolve({ count: rows.length, error: null });
        return resolve({ data: st.single ? rows[0] || null : rows, error: null });
      } catch (err) { reject(err); }
    }
  };
  return api;
}

function freshDb() {
  return {
    contact_messages: [
      { id: 1, name: 'Ann', email: 'ann@example.com', enquiry: 'Partnership', message: 'Hello\nthere', status: 'new', created_at: '2026-12-01T10:00:00Z' },
      { id: 2, name: 'Bob', email: 'bob@example.com', enquiry: '', message: 'Hi', status: 'archived', created_at: '2026-12-02T10:00:00Z' }
    ],
    contact_replies: []
  };
}

const call = (handler, body, method = 'POST') => handler({ httpMethod: method, body: JSON.stringify(body || {}), queryStringParameters: {} })
  .then(r => ({ ...JSON.parse(r.body), http: r.statusCode }));

test('message list needs admin and includes replies', async () => {
  const db = freshDb();
  const state = { admin: false };
  const handler = loadHandler('admin-messages.js', db, state);
  assert.equal((await call(handler, null, 'GET')).http, 401);
  state.admin = true;
  const res = await call(handler, null, 'GET');
  assert.equal(res.http, 200);
  assert.equal(res.messages.length, 2);
  assert.deepEqual(res.messages[0].replies, []);
});

test('message update handles read, unread, archive, replied and bad input', async () => {
  const db = freshDb();
  const handler = loadHandler('admin-message-update.js', db, {});
  await call(handler, { id: 1, action: 'read' });
  assert.equal(db.contact_messages[0].status, 'read');
  await call(handler, { id: 2, action: 'read' });
  assert.equal(db.contact_messages[1].status, 'archived', 'reading must not un-archive');
  await call(handler, { id: 1, action: 'unread' });
  assert.equal(db.contact_messages[0].status, 'new');
  const replied = await call(handler, { id: 1, action: 'replied' });
  assert.equal(replied.status, 'replied');
  assert.ok(db.contact_messages[0].replied_at);
  assert.equal((await call(handler, { id: 1, action: 'archive' })).status, 'archived');
  assert.equal((await call(handler, { id: 1, action: 'unarchive' })).status, 'read');
  assert.equal((await call(handler, { id: 1, action: 'nope' })).http, 400);
});

test('reply is refused until email delivery is configured', async () => {
  delete process.env.RESEND_API_KEY;
  delete process.env.MAIL_FROM;
  const handler = loadHandler('admin-reply-message.js', freshDb(), {});
  const res = await call(handler, { id: 1, body: 'Thanks' });
  assert.equal(res.http, 503);
  assert.equal(res.code, 'not_configured');
});

test('reply is emailed, stored, and marks the message replied', async () => {
  process.env.RESEND_API_KEY = 'test-key';
  process.env.MAIL_FROM = 'BKS <noreply@example.com>';
  process.env.MAIL_REPLY_TO = 'admin@example.com';
  const db = freshDb();
  const handler = loadHandler('admin-reply-message.js', db, {});
  const realFetch = global.fetch;
  let sent;
  global.fetch = async (url, opts) => { sent = { url, body: JSON.parse(opts.body), auth: opts.headers.Authorization }; return { ok: true, json: async () => ({ id: 'em_1' }) }; };
  try {
    const res = await call(handler, { id: 1, body: 'Thanks Ann' });
    assert.equal(res.http, 200);
    assert.equal(res.status, 'replied');
    assert.equal(sent.url, 'https://api.resend.com/emails');
    assert.equal(sent.auth, 'Bearer test-key');
    assert.deepEqual(sent.body.to, ['ann@example.com']);
    assert.equal(sent.body.reply_to, 'admin@example.com');
    assert.match(sent.body.text, /Thanks Ann[\s\S]*> Hello\n> there/);
    assert.equal(db.contact_replies.length, 1);
    assert.equal(db.contact_messages[0].status, 'replied');
    assert.ok(db.contact_messages[0].replied_at);

    const archivedReply = await call(handler, { id: 2, body: 'Reply to archived' });
    assert.equal(archivedReply.status, 'archived');

    assert.equal((await call(handler, { id: 1, body: '   ' })).http, 400);
    assert.equal((await call(handler, { id: 99, body: 'x' })).http, 404);
  } finally {
    global.fetch = realFetch;
  }
});

test('provider failures keep the draft and store nothing', async () => {
  process.env.RESEND_API_KEY = 'test-key';
  process.env.MAIL_FROM = 'BKS <noreply@example.com>';
  const db = freshDb();
  const handler = loadHandler('admin-reply-message.js', db, {});
  const realFetch = global.fetch;
  try {
    global.fetch = async () => ({ ok: false, status: 422, json: async () => ({ message: 'Invalid to address' }) });
    const rejected = await call(handler, { id: 1, body: 'Hello' });
    assert.equal(rejected.http, 502);
    assert.equal(rejected.message, 'Invalid to address');
    global.fetch = async () => { throw new Error('offline'); };
    assert.equal((await call(handler, { id: 1, body: 'Hello' })).http, 502);
    assert.equal(db.contact_replies.length, 0);
    assert.equal(db.contact_messages[0].status, 'new');
  } finally {
    global.fetch = realFetch;
  }
});

test('application filters ignore unknown statuses and neutralise search syntax', () => {
  const { applyApplicationFilters, applyApplicationSort } = require('../netlify/functions/lib/applicationFilters');
  const calls = [];
  const builder = new Proxy({}, { get: (_, name) => (...args) => { calls.push([name, ...args]); return builder; } });
  applyApplicationFilters(builder, { status: 'Hacked', job: 'JOB1', q: 'a,b)(c%*"\'' });
  assert.deepEqual(calls.map(c => c[0]), ['eq', 'or']);
  assert.deepEqual(calls[0], ['eq', 'job_id', 'JOB1']);
  assert.doesNotMatch(calls[1][1], /[()"'*]|,,/);
  calls.length = 0;
  applyApplicationSort(builder, 'name');
  assert.deepEqual(calls[0], ['order', 'name', { ascending: true }]);
});
