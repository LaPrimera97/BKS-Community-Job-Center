const { supabase } = require('./lib/supabaseClient');
const { requireAdmin } = require('./lib/adminAuth');
const { applyApplicationFilters, applyApplicationSort } = require('./lib/applicationFilters');

const EXPORT_LIMIT = 5000;

exports.handler = async function (event) {
  if (event.httpMethod !== 'GET') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  if (!requireAdmin(event)) {
    return respond(401, { success: false, message: 'Admin authentication required.' });
  }

  try {
    const params = event.queryStringParameters || {};
    let query = supabase
      .from('applications')
      .select('submitted_at,name,email,phone,gender,job_id,status', { count: 'exact' });
    query = applyApplicationSort(applyApplicationFilters(query, params), params.sort);

    const { data, count, error } = await query.range(0, EXPORT_LIMIT - 1);
    if (error) throw error;

    return respond(200, {
      success: true,
      total: count || 0,
      truncated: (count || 0) > EXPORT_LIMIT,
      rows: (data || []).map(a => ({
        timestamp: a.submitted_at,
        name: a.name,
        email: a.email,
        phone: a.phone,
        gender: a.gender,
        jobId: a.job_id,
        status: a.status
      }))
    });
  } catch (err) {
    console.error('admin-export-applications error:', err);
    return respond(500, { success: false, message: 'Could not export applications.' });
  }
};

function respond(statusCode, body) {
  return { statusCode, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body: JSON.stringify(body) };
}
