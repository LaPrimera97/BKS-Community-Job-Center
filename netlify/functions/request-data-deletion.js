const { supabase } = require('./lib/supabaseClient');
const { requireUser } = require('./lib/tokens');
const { verifyPassword, MAX_PASSWORD_LENGTH } = require('./lib/password');
const { checkAndRecordHit, ONE_HOUR } = require('./lib/rateLimit');

exports.handler = createHandler();
exports.createHandler = createHandler;

function createHandler(dependencies = {}) {
  const db = dependencies.supabase || supabase;
  const getUser = dependencies.requireUser || requireUser;
  const checkRateLimit = dependencies.checkAndRecordHit || checkAndRecordHit;
  const checkPassword = dependencies.verifyPassword || verifyPassword;

  return async function (event) {
    if (event.httpMethod !== 'POST') {
      return respond(405, { success: false, message: 'Method not allowed' });
    }

    const email = getUser(event);
    if (!email) return respond(401, { success: false, message: 'Please sign in again.' });

    try {
      const body = JSON.parse(event.body || '{}');
      const action = body.action || 'submit';
      if (typeof body.password !== 'string' || !body.password ||
          Buffer.byteLength(body.password, 'utf8') > MAX_PASSWORD_LENGTH ||
          !['submit', 'cancel'].includes(action)) {
        return respond(400, { success: false, message: 'Enter your current password to confirm this request.' });
      }
      if (await checkRateLimit('deletion-request:' + email, 5, ONE_HOUR)) {
        return respond(429, { success: false, message: 'Too many requests. Please try again later.' });
      }

      const { data: user, error: userError } = await db
        .from('users')
        .select('password_hash')
        .eq('email', email)
        .maybeSingle();
      if (userError) throw userError;
      if (!user) return respond(401, { success: false, message: 'This account is no longer available.' });

      const passwordResult = await checkPassword(body.password, user.password_hash);
      if (!passwordResult.valid) {
        return respond(401, { success: false, message: 'The password was not correct.' });
      }

      if (action === 'cancel') {
        const requestId = Number(body.id);
        if (!Number.isSafeInteger(requestId) || requestId <= 0) {
          return respond(400, { success: false, message: 'A valid request ID is required.' });
        }
        const { data: cancelled, error: cancelError } = await db
          .from('data_deletion_requests')
          .update({ status: 'cancelled', reviewed_at: new Date().toISOString() })
          .eq('id', requestId)
          .eq('user_email', email)
          .in('status', ['pending', 'in_review'])
          .select('id,status,created_at,admin_note')
          .maybeSingle();
        if (cancelError) throw cancelError;
        if (!cancelled) {
          return respond(409, { success: false, message: 'This request can no longer be cancelled.' });
        }
        return respond(200, { success: true, request: cancelled });
      }

      const { data: existing, error: existingError } = await db
        .from('data_deletion_requests')
        .select('id,status,created_at,admin_note')
        .eq('user_email', email)
        .in('status', ['pending', 'in_review', 'processing'])
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (existingError) throw existingError;
      if (existing) return respond(200, { success: true, request: existing });

      const { data: request, error: insertError } = await db
        .from('data_deletion_requests')
        .insert({ user_email: email })
        .select('id,status,created_at,admin_note')
        .single();
      if (insertError) {
        if (insertError.code === '23505') {
          const { data: racedRequest, error: racedError } = await db
            .from('data_deletion_requests')
            .select('id,status,created_at,admin_note')
            .eq('user_email', email)
            .in('status', ['pending', 'in_review', 'processing'])
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle();
          if (racedError) throw racedError;
          if (racedRequest) return respond(200, { success: true, request: racedRequest });
          throw insertError;
        }
        throw insertError;
      }

      return respond(201, {
        success: true,
        request,
        message: 'Your request was submitted for review.'
      });
    } catch (err) {
      console.error('request-data-deletion error:', err);
      return respond(500, { success: false, message: 'Could not submit your deletion request.' });
    }
  };
}

function respond(statusCode, body) {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    body: JSON.stringify(body)
  };
}
