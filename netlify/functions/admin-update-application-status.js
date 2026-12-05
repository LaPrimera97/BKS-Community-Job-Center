const { supabase } = require('./lib/supabaseClient');
const { requireAdmin } = require('./lib/adminAuth');
const { APPLICATION_STATUSES, isAllowedStatus } = require('./lib/statuses');

exports.handler = async function (event) {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  if (!requireAdmin(event)) {
    return respond(401, { success: false, message: 'Admin authentication required.' });
  }

  try {
    const { applicationId, status } = JSON.parse(event.body || '{}');

    if (!applicationId || !status) {
      return respond(400, { success: false, message: 'Application ID and status are required.' });
    }
    if (!isAllowedStatus(status, APPLICATION_STATUSES)) {
      return respond(400, { success: false, message: 'Invalid application status.' });
    }

    const { data: updated, error: updateErr } = await supabase.rpc('change_application_status', {
      p_application_id: applicationId,
      p_status: status
    });
    if (updateErr) throw updateErr;
    if (updated !== true) return respond(404, { success: false, message: 'Application not found.' });

    return respond(200, { success: true });

  } catch (err) {
    console.error('admin-update-application-status error:', err);
    return respond(500, { success: false, message: err.message || 'Failed to update application status.' });
  }
};

function respond(statusCode, body) {
  return { statusCode, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}
