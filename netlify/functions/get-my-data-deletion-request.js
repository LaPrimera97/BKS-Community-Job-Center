const { supabase } = require('./lib/supabaseClient');
const { requireUser } = require('./lib/tokens');

exports.handler = createHandler();
exports.createHandler = createHandler;

function createHandler(dependencies = {}) {
  const db = dependencies.supabase || supabase;
  const getUser = dependencies.requireUser || requireUser;

  return async function (event) {
    if (event.httpMethod !== 'GET') {
      return respond(405, { error: 'Method not allowed' });
    }

    const email = getUser(event);
    if (!email) return respond(401, { error: 'Please sign in again.' });

    try {
      const { data: user, error: userError } = await db
        .from('users')
        .select('id')
        .eq('email', email)
        .maybeSingle();
      if (userError) throw userError;
      if (!user) return respond(401, { error: 'This account is no longer available.' });

      const { data: request, error } = await db
        .from('data_deletion_requests')
        .select('id,status,created_at,reviewed_at,admin_note')
        .eq('user_email', email)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      return respond(200, { request: request || null });
    } catch (err) {
      console.error('get-my-data-deletion-request error:', err);
      return respond(500, { error: 'Could not load your deletion request.' });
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
