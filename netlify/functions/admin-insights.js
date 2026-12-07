const { supabase } = require('./lib/supabaseClient');
const { requireAdmin } = require('./lib/adminAuth');
const { APPLICATION_STATUSES } = require('./lib/statuses');

const DAY = 86400000;

exports.handler = async function (event) {
  if (event.httpMethod !== 'GET') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  if (!requireAdmin(event)) {
    return respond(401, { success: false, message: 'Admin authentication required.' });
  }

  try {
    const since = new Date(Date.now() - 14 * DAY).toISOString();
    const staleBefore = new Date(Date.now() - 7 * DAY).toISOString();

    const { data: jobs, error: jobsErr } = await supabase.from('jobs').select('id').limit(100);
    if (jobsErr) throw jobsErr;

    const [statusCounts, recent, stale, jobCounts] = await Promise.all([
      Promise.all(APPLICATION_STATUSES.map(status => countWhere(q => q.eq('status', status)))),
      supabase.from('applications').select('submitted_at').gte('submitted_at', since).limit(5000),
      countWhere(q => q.eq('status', 'Pending').lt('submitted_at', staleBefore)),
      Promise.all((jobs || []).map(async job => [job.id, await countWhere(q => q.eq('job_id', job.id))]))
    ]);
    if (recent.error) throw recent.error;

    const byStatus = {};
    APPLICATION_STATUSES.forEach((status, i) => { byStatus[status] = statusCounts[i]; });
    const perJob = {};
    jobCounts.forEach(([id, n]) => { perJob[id] = n; });

    return respond(200, {
      success: true,
      byStatus,
      perJob,
      stalePending: stale,
      recent: (recent.data || []).map(row => row.submitted_at)
    });
  } catch (err) {
    console.error('admin-insights error:', err);
    return respond(500, { success: false, message: 'Could not load the overview figures.' });
  }
};

async function countWhere(apply) {
  const { count, error } = await apply(supabase.from('applications').select('id', { count: 'exact', head: true }));
  if (error) throw error;
  return count || 0;
}

function respond(statusCode, body) {
  return { statusCode, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body: JSON.stringify(body) };
}
