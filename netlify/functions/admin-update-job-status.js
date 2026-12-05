const { supabase } = require('./lib/supabaseClient');
const { requireAdmin } = require('./lib/adminAuth');
const { JOB_STATUSES, isAllowedStatus } = require('./lib/statuses');
const { isJobCurrentlyOpen } = require('./lib/jobDates');

exports.handler = async function (event) {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  if (!requireAdmin(event)) {
    return respond(401, { success: false, message: 'Admin authentication required.' });
  }

  try {
    const { jobId, status } = JSON.parse(event.body || '{}');

    if (!jobId || !status) {
      return respond(400, { success: false, message: 'Job ID and status are required.' });
    }
    if (!isAllowedStatus(status, JOB_STATUSES)) {
      return respond(400, { success: false, message: 'Job status must be Open or Closed.' });
    }
    if (status === 'Open') {
      const { data: job, error: jobError } = await supabase
        .from('jobs')
        .select('status,closing')
        .eq('id', jobId)
        .maybeSingle();
      if (jobError) throw jobError;
      if (!job) return respond(404, { success: false, message: 'Job not found.' });
      if (!isJobCurrentlyOpen({ status, closing: job.closing })) {
        return respond(400, { success: false, message: 'This job has expired and cannot be reopened.' });
      }
    }

    const { error } = await supabase.from('jobs').update({ status }).eq('id', jobId);
    if (error) throw error;

    return respond(200, { success: true });

  } catch (err) {
    console.error('admin-update-job-status error:', err);
    return respond(500, { success: false, message: err.message || 'Failed to update job status.' });
  }
};

function respond(statusCode, body) {
  return { statusCode, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}
