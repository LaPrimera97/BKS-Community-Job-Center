const { supabase } = require('./lib/supabaseClient');
const { requireAdmin } = require('./lib/adminAuth');

exports.handler = async function (event) {
  if (event.httpMethod !== 'GET') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  if (!requireAdmin(event)) {
    return respond(401, { success: false, message: 'Admin authentication required.' });
  }

  try {
    const id = event.queryStringParameters && event.queryStringParameters.id;
    if (!id) {
      return respond(400, { success: false, message: 'An application ID is required.' });
    }

    const { data: app, error: appErr } = await supabase
      .from('applications')
      .select('email, job_id')
      .eq('id', id)
      .maybeSingle();
    if (appErr) throw appErr;
    if (!app) return respond(404, { success: false, message: 'Application not found.' });

    const { data: events, error: evErr } = await supabase
      .from('application_events')
      .select('created_at, event_type, detail, triggered_by')
      .eq('applicant_email', (app.email || '').toLowerCase())
      .eq('job_id', app.job_id || '')
      .order('created_at', { ascending: true });
    if (evErr) throw evErr;

    return respond(200, {
      success: true,
      events: (events || []).map(e => ({
        timestamp: e.created_at,
        eventType: e.event_type,
        detail: e.detail,
        triggeredBy: e.triggered_by
      }))
    });
  } catch (err) {
    console.error('admin-application-events error:', err);
    return respond(500, { success: false, message: 'Could not load the timeline.' });
  }
};

function respond(statusCode, body) {
  return { statusCode, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body: JSON.stringify(body) };
}
