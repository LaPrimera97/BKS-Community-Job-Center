process.env.SUPABASE_URL = 'https://test-project.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
process.env.TOKEN_SECRET = 'test-secret-that-is-at-least-32-characters';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHandler: createRequestHandler } = require('../netlify/functions/request-data-deletion');
const { createHandler: createProcessHandler } = require('../netlify/functions/process-data-deletion-request');

function query(result, insertResult, updateResult) {
  let current = result;
  const builder = {
    select() { return this; },
    eq() { return this; },
    in() { return this; },
    order() { return this; },
    limit() { return this; },
    insert() { current = insertResult || current; return this; },
    update() { current = updateResult || current; return this; },
    maybeSingle() { return Promise.resolve(current); },
    single() { return Promise.resolve(current); },
    then(resolve, reject) { return Promise.resolve(current).then(resolve, reject); }
  };
  return builder;
}

function response(data, error = null) {
  return { data, error };
}

test('deletion requests require an authenticated user and password confirmation', async () => {
  let databaseCalls = 0;
  const db = { from() { databaseCalls++; return query(response(null)); } };
  const unauthenticated = createRequestHandler({
    supabase: db,
    requireUser: () => null
  });
  const unauthorizedResult = await unauthenticated({ httpMethod: 'POST', body: '{}' });
  assert.equal(unauthorizedResult.statusCode, 401);
  assert.equal(databaseCalls, 0);

  const wrongPassword = createRequestHandler({
    supabase: db,
    requireUser: () => 'applicant@example.com',
    verifyPassword: async () => ({ valid: false }),
    checkAndRecordHit: async () => false
  });
  const rejectedResult = await wrongPassword({
    httpMethod: 'POST',
    body: JSON.stringify({ password: 'wrong-password' })
  });
  assert.equal(rejectedResult.statusCode, 401);
  assert.equal(databaseCalls, 1);
});

test('valid reauthenticated user can submit a deletion request', async () => {
  const requests = [
    query(response(null)),
    query(response(null), response({
      id: 12,
      status: 'pending',
      created_at: '2026-12-05T00:00:00Z',
      admin_note: null
    }))
  ];
  const handler = createRequestHandler({
    supabase: {
      from(table) {
        if (table === 'users') return query(response({ password_hash: 'stored-hash' }));
        return requests.shift();
      }
    },
    requireUser: () => 'applicant@example.com',
    verifyPassword: async () => ({ valid: true }),
    checkAndRecordHit: async () => false
  });

  const result = await handler({
    httpMethod: 'POST',
    body: JSON.stringify({ password: 'correct-password' })
  });
  const body = JSON.parse(result.body);
  assert.equal(result.statusCode, 201);
  assert.equal(body.request.id, 12);
  assert.equal(body.request.status, 'pending');
});

test('user can cancel a pending deletion request after password confirmation', async () => {
  const handler = createRequestHandler({
    supabase: {
      from(table) {
        if (table === 'users') return query(response({ password_hash: 'stored-hash' }));
        return query(
          response(null),
          null,
          response({ id: 12, status: 'cancelled', created_at: '2026-12-05T00:00:00Z' })
        );
      }
    },
    requireUser: () => 'applicant@example.com',
    verifyPassword: async () => ({ valid: true }),
    checkAndRecordHit: async () => false
  });

  const result = await handler({
    httpMethod: 'POST',
    body: JSON.stringify({ action: 'cancel', id: 12, password: 'correct-password' })
  });
  assert.equal(result.statusCode, 200);
  assert.equal(JSON.parse(result.body).request.status, 'cancelled');
});

test('admin fulfillment removes linked documents before completing the database deletion', async () => {
  const calls = [];
  const db = {
    from(table) {
      if (table === 'applications') {
        return query(response([{ cv_url: 'private/cv.pdf', id_url: 'private/id.pdf', residence_url: null }]));
      }
      if (table === 'upload_tickets') {
        return query(response([{ cv_path: 'staged/cv.pdf', id_path: null, residence_path: null }]));
      }
      throw new Error('Unexpected table: ' + table);
    },
    storage: {
      from(bucket) {
        return {
          async remove(paths) {
            calls.push({ bucket, paths });
            return response([], null);
          }
        };
      }
    },
    async rpc(name, args) {
      calls.push({ name, args });
      if (name === 'begin_data_deletion_request') return response('applicant@example.com');
      if (name === 'complete_data_deletion_request') return response(true);
      throw new Error('Unexpected RPC: ' + name);
    }
  };
  const handler = createProcessHandler({ supabase: db, requireAdmin: () => true });
  const result = await handler({
    httpMethod: 'POST',
    body: JSON.stringify({ id: 12, action: 'fulfill' })
  });

  assert.equal(result.statusCode, 200);
  assert.deepEqual(calls[0], {
    name: 'begin_data_deletion_request',
    args: { p_request_id: 12 }
  });
  assert.deepEqual(calls[1], {
    bucket: 'applications',
    paths: ['private/cv.pdf', 'private/id.pdf', 'staged/cv.pdf']
  });
  assert.equal(calls[2].name, 'complete_data_deletion_request');
});

test('unauthorized admins cannot process deletion requests', async () => {
  const handler = createProcessHandler({
    supabase: { rpc() { throw new Error('RPC must not be called.'); } },
    requireAdmin: () => false
  });
  const result = await handler({
    httpMethod: 'POST',
    body: JSON.stringify({ id: 12, action: 'fulfill' })
  });
  assert.equal(result.statusCode, 401);
});

test('declining a deletion request requires a reason', async () => {
  let databaseCalls = 0;
  const handler = createProcessHandler({
    supabase: {
      from() {
        databaseCalls++;
        return query(response(null), null, response(null));
      },
      rpc() { throw new Error('RPC must not be called.'); }
    },
    requireAdmin: () => true
  });
  const result = await handler({
    httpMethod: 'POST',
    body: JSON.stringify({ id: 12, action: 'decline', note: ' ' })
  });
  assert.equal(result.statusCode, 400);
  assert.equal(databaseCalls, 0);
});

test('storage cleanup failure leaves the database deletion incomplete and releases the request', async () => {
  const rpcCalls = [];
  const db = {
    from(table) {
      return table === 'applications'
        ? query(response([{ cv_url: 'private/cv.pdf' }]))
        : query(response([]));
    },
    storage: {
      from() {
        return { async remove() { return response(null, new Error('storage unavailable')); } };
      }
    },
    async rpc(name) {
      rpcCalls.push(name);
      if (name === 'begin_data_deletion_request') return response('applicant@example.com');
      if (name === 'release_data_deletion_request') return response(true);
      throw new Error('Deletion must not complete after storage failure.');
    }
  };
  const handler = createProcessHandler({ supabase: db, requireAdmin: () => true });
  const originalError = console.error;
  console.error = () => {};
  let result;
  try {
    result = await handler({
      httpMethod: 'POST',
      body: JSON.stringify({ id: 12, action: 'fulfill' })
    });
  } finally {
    console.error = originalError;
  }

  assert.equal(result.statusCode, 500);
  assert.deepEqual(rpcCalls, ['begin_data_deletion_request', 'release_data_deletion_request']);
});
