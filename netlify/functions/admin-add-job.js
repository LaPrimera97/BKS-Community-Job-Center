const { supabase } = require('./lib/supabaseClient');
const { requireAdmin } = require('./lib/adminAuth');
const { JOB_STATUSES, isAllowedStatus } = require('./lib/statuses');
const { isValidDateOnly, isJobCurrentlyOpen } = require('./lib/jobDates');

exports.handler = async function (event) {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  if (!requireAdmin(event)) {
    return respond(401, { success: false, message: 'Admin authentication required.' });
  }

  try {
    const jobData = JSON.parse(event.body || '{}');

    if (!jobData.title) {
      return respond(400, { success: false, message: 'Job title is required.' });
    }

    const id = (jobData.id || '').toString().trim() || 'JOB' + Date.now();
    const status = jobData.status || 'Open';
    if (!isAllowedStatus(status, JOB_STATUSES)) {
      return respond(400, { success: false, message: 'Job status must be Open or Closed.' });
    }
    if (!jobData.description || !jobData.closing) {
      return respond(400, { success: false, message: 'Job description and closing date are required.' });
    }
    if (!isValidDateOnly(jobData.closing)) {
      return respond(400, { success: false, message: 'Closing date must be a valid calendar date.' });
    }
    if (status === 'Open' && !isJobCurrentlyOpen({ status, closing: jobData.closing })) {
      return respond(400, { success: false, message: 'An open job must have a closing date today or later.' });
    }
    if (id.length > 60) {
      return respond(400, { success: false, message: 'Job ID is too long.' });
    }

    const { error } = await supabase.from('jobs').insert({
      id,
      title: jobData.title.toString().trim(),
      description: jobData.description || '',
      requirements: jobData.requirements || '',
      closing: jobData.closing || '',
      status
    });

    if (error) {
      if (error.code === '23505') {
        return respond(409, { success: false, message: 'A job with this ID already exists.' });
      }
      throw error;
    }

    return respond(200, { success: true });

  } catch (err) {
    console.error('admin-add-job error:', err);
    return respond(500, { success: false, message: err.message || 'Failed to add job.' });
  }
};

function respond(statusCode, body) {
  return { statusCode, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}
