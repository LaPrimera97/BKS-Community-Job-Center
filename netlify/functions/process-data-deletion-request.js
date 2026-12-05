const { supabase } = require('./lib/supabaseClient');
const { requireAdmin } = require('./lib/adminAuth');

exports.handler = createHandler();
exports.createHandler = createHandler;

function createHandler(dependencies = {}) {
  const db = dependencies.supabase || supabase;
  const isAdmin = dependencies.requireAdmin || requireAdmin;

  return async function (event) {
    if (event.httpMethod !== 'POST') {
      return respond(405, { success: false, message: 'Method not allowed' });
    }
    if (!isAdmin(event)) {
      return respond(401, { success: false, message: 'Admin authentication required.' });
    }

    let requestId;
    try {
      const body = JSON.parse(event.body || '{}');
      requestId = Number(body.id);
      const action = body.action;
      const note = typeof body.note === 'string' ? body.note.trim() : '';
      if (!Number.isSafeInteger(requestId) || requestId <= 0 ||
          !['review', 'decline', 'fulfill'].includes(action)) {
        return respond(400, { success: false, message: 'A valid request and action are required.' });
      }
      if (action === 'decline' && (!note || note.length > 500)) {
        return respond(400, { success: false, message: 'Enter a reason of 1–500 characters to decline the request.' });
      }

      if (action === 'review') {
        const { data, error } = await db
          .from('data_deletion_requests')
          .update({ status: 'in_review' })
          .eq('id', requestId)
          .in('status', ['pending', 'in_review'])
          .select('id')
          .maybeSingle();
        if (error) throw error;
        if (!data) return respond(409, { success: false, message: 'This request is no longer available for review.' });
        return respond(200, { success: true });
      }

      if (action === 'decline') {
        const { data, error } = await db
          .from('data_deletion_requests')
          .update({
            status: 'declined',
            admin_note: note,
            reviewed_at: new Date().toISOString(),
            processing_started_at: null
          })
          .eq('id', requestId)
          .in('status', ['pending', 'in_review'])
          .select('id')
          .maybeSingle();
        if (error) throw error;
        if (!data) return respond(409, { success: false, message: 'This request is no longer available for review.' });
        return respond(200, { success: true });
      }

      const { data: email, error: beginError } = await db.rpc(
        'begin_data_deletion_request',
        { p_request_id: requestId }
      );
      if (beginError) {
        if (beginError.code === 'P0001') {
          return respond(409, { success: false, message: 'This request is already being processed or is no longer active.' });
        }
        throw beginError;
      }
      if (typeof email !== 'string' || !email) {
        const { error: releaseError } = await db.rpc(
          'release_data_deletion_request',
          { p_request_id: requestId }
        );
        if (releaseError) console.error('Could not release invalid deletion request:', releaseError);
        return respond(409, { success: false, message: 'This request has no active account to delete.' });
      }

      try {
        const [applications, tickets] = await Promise.all([
          db.from('applications')
            .select('cv_url,id_url,residence_url')
            .eq('user_email', email),
          db.from('upload_tickets')
            .select('cv_path,id_path,residence_path')
            .eq('user_email', email)
        ]);
        if (applications.error) throw applications.error;
        if (tickets.error) throw tickets.error;

        const paths = Array.from(new Set([
          ...(applications.data || []).flatMap(app => [app.cv_url, app.id_url, app.residence_url]),
          ...(tickets.data || []).flatMap(ticket => [ticket.cv_path, ticket.id_path, ticket.residence_path])
        ].filter(Boolean)));
        if (paths.length) {
          const { error: storageError } = await db.storage.from('applications').remove(paths);
          if (storageError) throw storageError;
        }

        const { data: completed, error: completeError } = await db.rpc(
          'complete_data_deletion_request',
          { p_request_id: requestId }
        );
        if (completeError) throw completeError;
        if (completed !== true) throw new Error('Deletion request was not completed.');
      } catch (err) {
        const { error: releaseError } = await db.rpc(
          'release_data_deletion_request',
          { p_request_id: requestId }
        );
        if (releaseError) console.error('Could not release deletion request for retry:', releaseError);
        throw err;
      }

      return respond(200, { success: true });
    } catch (err) {
      console.error('process-data-deletion-request error:', err);
      return respond(500, { success: false, message: 'Could not process the deletion request.' });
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
