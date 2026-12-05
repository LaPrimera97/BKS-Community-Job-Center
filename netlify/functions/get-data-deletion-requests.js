const { supabase } = require('./lib/supabaseClient');
const { requireAdmin } = require('./lib/adminAuth');

exports.handler = createHandler();
exports.createHandler = createHandler;

function createHandler(dependencies = {}) {
  const db = dependencies.supabase || supabase;
  const isAdmin = dependencies.requireAdmin || requireAdmin;

  return async function (event) {
    if (event.httpMethod !== 'GET') {
      return respond(405, { error: 'Method not allowed' });
    }
    if (!isAdmin(event)) return respond(401, { error: 'Admin authentication required.' });

    try {
      const { data, error } = await db
        .from('data_deletion_requests')
        .select('id,user_email,status,admin_note,created_at,reviewed_at,processing_started_at')
        .in('status', ['pending', 'in_review', 'processing'])
        .order('created_at', { ascending: true })
        .limit(100);
      if (error) throw error;
      return respond(200, { requests: data || [] });
    } catch (err) {
      console.error('get-data-deletion-requests error:', err);
      return respond(500, { error: 'Could not load deletion requests.' });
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
