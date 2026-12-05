const { supabase } = require('./lib/supabaseClient');
const { requireUser } = require('./lib/tokens');

exports.handler = async function (event) {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  const email = requireUser(event);
  if (!email) {
    return respond(401, { apps: [], events: [], message: 'Please sign in again.' });
  }

  try {
    const { data: user, error: userError } = await supabase
      .from('users')
      .select('id')
      .eq('email', email)
      .maybeSingle();
    if (userError) throw userError;
    if (!user) return respond(401, { apps: [], events: [], message: 'This account is no longer available.' });

    const { data: apps, error: appsErr } = await supabase
      .from('applications')
      .select('submitted_at, name, job_id, status')
      .eq('user_email', email)
      .order('submitted_at', { ascending: false });

    if (appsErr) throw appsErr;

    const { data: events, error: eventsErr } = await supabase
      .from('application_events')
      .select('created_at, job_id, event_type, detail, triggered_by')
      .eq('user_email', email)
      .order('created_at', { ascending: true });

    if (eventsErr) throw eventsErr;

    const jobIds = Array.from(new Set((apps || []).map(a => a.job_id).filter(Boolean)));
    const titles = {};
    if (jobIds.length) {
      const { data: jobs, error: jobsErr } = await supabase.from('jobs').select('id, title').in('id', jobIds);
      if (jobsErr) throw jobsErr;
      (jobs || []).forEach(j => { titles[j.id] = j.title; });
    }

    const formattedApps = (apps || []).map(a => ({
      timestamp: a.submitted_at,
      name: a.name,
      jobId: a.job_id,
      jobTitle: titles[a.job_id] || '',
      status: a.status || 'Pending'
    }));

    const formattedEvents = (events || []).map(e => ({
      timestamp: e.created_at,
      jobId: e.job_id,
      eventType: e.event_type,
      detail: e.detail,
      triggeredBy: e.triggered_by
    }));

    return respond(200, { apps: formattedApps, events: formattedEvents });

  } catch (err) {
    console.error('get-my-applications error:', err);
    return respond(500, { apps: [], events: [] });
  }
};

function respond(statusCode, body) {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    body: JSON.stringify(body)
  };
}
