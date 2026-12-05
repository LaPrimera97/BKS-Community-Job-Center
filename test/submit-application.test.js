process.env.SUPABASE_URL = 'https://test-project.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
process.env.TOKEN_SECRET = 'test-secret-that-is-at-least-32-characters';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHandler } = require('../netlify/functions/submit-application');
const { southAfricanToday } = require('../netlify/functions/lib/jobDates');

function validIdNumber() {
  const firstTwelve = '900101500908';
  for (let checkDigit = 0; checkDigit <= 9; checkDigit++) {
    const candidate = firstTwelve + checkDigit;
    if (require('../netlify/functions/lib/saId').isValidSouthAfricanId(candidate)) return candidate;
  }
  throw new Error('Could not generate test ID');
}

function makeHandler({ name = 'Test Applicant', jobStatus = 'Open', rpcError = null } = {}) {
  const idNumber = validIdNumber();
  const ticket = {
    nonce: 'one-time-ticket-nonce-value-1234567890',
    cvPath: '2026/December/JOB1/applicant/CV.pdf',
    idPath: '2026/December/JOB1/applicant/ID.pdf',
    residencePath: '2026/December/JOB1/applicant/RES.pdf',
    folder: '2026/December/JOB1/applicant',
    idNumber,
    jobId: 'JOB1',
    userEmail: null
  };
  const ticketRow = {
    nonce: ticket.nonce,
    cv_path: ticket.cvPath,
    id_path: ticket.idPath,
    residence_path: ticket.residencePath,
    folder_path: ticket.folder,
    id_number: ticket.idNumber,
    job_id: ticket.jobId,
    user_email: null,
    consumed_at: null
  };
  const calls = { rpc: [], removed: [] };
  const pdfBytes = Buffer.from([0x25, 0x50, 0x44, 0x46]);
  const db = {
    from(table) {
      const data = table === 'upload_tickets'
        ? ticketRow
        : { id: 'JOB1', status: jobStatus, closing: southAfricanToday() };
      return {
        select() { return this; },
        eq() { return this; },
        async maybeSingle() { return { data, error: null }; }
      };
    },
    storage: {
      from() {
        return {
          async download() {
            return {
              data: {
                arrayBuffer: async () => pdfBytes.buffer.slice(
                  pdfBytes.byteOffset,
                  pdfBytes.byteOffset + pdfBytes.byteLength
                )
              },
              error: null
            };
          },
          async remove(paths) {
            calls.removed.push(paths);
            return { error: null };
          }
        };
      }
    },
    async rpc(name, args) {
      calls.rpc.push({ name, args });
      return { data: 1, error: rpcError };
    }
  };
  const handler = createHandler({
    supabase: db,
    verifyUploadTicket: () => ticket
  });
  const formData = {
    name,
    idNumber,
    phone: '0821234567',
    email: 'Applicant@example.com',
    gender: 'Female',
    jobId: 'JOB1',
    consent: true
  };
  return { handler, calls, formData, ticket };
}

test('submission rejects whitespace-only names and cleans staged uploads', async () => {
  const { handler, calls, formData, ticket } = makeHandler({ name: '   ' });
  const result = await handler({
    httpMethod: 'POST',
    body: JSON.stringify({ formData, ticket: 'signed-ticket' })
  });

  assert.equal(result.statusCode, 400);
  assert.equal(JSON.parse(result.body).success, false);
  assert.equal(calls.rpc.length, 0);
  assert.equal(calls.removed.length, 1);
});

test('valid submission uses one transactional database RPC', async () => {
  const { handler, calls, formData } = makeHandler();
  const result = await handler({
    httpMethod: 'POST',
    body: JSON.stringify({ formData, ticket: 'signed-ticket' })
  });

  assert.equal(result.statusCode, 200);
  assert.equal(JSON.parse(result.body).success, true);
  assert.equal(calls.rpc.length, 1);
  assert.equal(calls.rpc[0].name, 'submit_application');
  assert.equal(calls.rpc[0].args.p_name, 'Test Applicant');
  assert.equal(calls.rpc[0].args.p_email, 'applicant@example.com');
  assert.equal(calls.removed.length, 0);
});

test('closed jobs are rejected before the submission transaction', async () => {
  const { handler, calls, formData } = makeHandler({ jobStatus: 'Closed' });
  const result = await handler({
    httpMethod: 'POST',
    body: JSON.stringify({ formData, ticket: 'signed-ticket' })
  });

  assert.equal(result.statusCode, 400);
  assert.equal(calls.rpc.length, 0);
});
