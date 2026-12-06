const { supabase } = require('./lib/supabaseClient');
const { requireAdmin } = require('./lib/adminAuth');
const { isJobCurrentlyOpen } = require('./lib/jobDates');
const { applyApplicationFilters, applyApplicationSort } = require('./lib/applicationFilters');

const APPLICATION_PAGE_SIZE = 25;

exports.handler = async function (event) {
  if (event.httpMethod !== 'GET') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  if (!requireAdmin(event)) {
    return respond(401, { error: 'Admin authentication required.' });
  }

  try {
    const view = event.queryStringParameters && event.queryStringParameters.view;
    if (view === 'applications') {
      return await getApplicationsPage(event.queryStringParameters);
    }

    const { data: jobs, error: jobsErr } = await supabase
      .from('jobs')
      .select('id,title,description,requirements,closing,status,created_at')
      .order('created_at', { ascending: false });
    if (jobsErr) throw jobsErr;

    const now = new Date();
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
    const nextMonthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString();

    const [total, pending, shortlisted, month, recent] = await Promise.all([
      countApplications(),
      countApplications('Pending'),
      countApplications('Shortlisted'),
      supabase.from('applications').select('id', { count: 'exact', head: true })
        .gte('submitted_at', monthStart).lt('submitted_at', nextMonthStart),
      supabase.from('applications')
        .select('id,submitted_at,name,job_id,status')
        .order('submitted_at', { ascending: false })
        .limit(5)
    ]);

    if (month.error) throw month.error;
    if (recent.error) throw recent.error;

    return respond(200, {
      jobs: jobs || [],
      apps: (recent.data || []).map(app => ({
        timestamp: app.submitted_at,
        name: app.name,
        jobId: app.job_id,
        status: app.status
      })),
      stats: {
        openJobs: (jobs || []).filter(job => isJobCurrentlyOpen(job)).length,
        totalApps: total,
        pendingApps: pending,
        shortlistedApps: shortlisted,
        monthApps: month.count || 0
      }
    });
  } catch (err) {
    console.error('admin-dashboard-data error:', err);
    return respond(500, { jobs: [], apps: [], message: 'Could not load admin data.' });
  }
};

async function countApplications(status) {
  let query = supabase.from('applications').select('id', { count: 'exact', head: true });
  if (status) query = query.eq('status', status);
  const { count, error } = await query;
  if (error) throw error;
  return count || 0;
}

async function getApplicationsPage(params) {
  const requestedPage = Number.parseInt((params && params.page) || '1', 10);
  const page = Number.isInteger(requestedPage) && requestedPage > 0
    ? Math.min(requestedPage, 100000)
    : 1;
  const start = (page - 1) * APPLICATION_PAGE_SIZE;
  let query = supabase
    .from('applications')
    .select('id,submitted_at,name,phone,email,gender,job_id,status,cv_url,id_url,residence_url', { count: 'exact' });
  query = applyApplicationSort(applyApplicationFilters(query, params), params && params.sort);
  const { data: apps, count, error } = await query.range(start, start + APPLICATION_PAGE_SIZE - 1);
  if (error) throw error;

  const formattedApps = await Promise.all((apps || []).map(async app => ({
    id: app.id,
    timestamp: app.submitted_at,
    name: app.name,
    phone: app.phone,
    email: app.email,
    gender: app.gender,
    jobId: app.job_id,
    status: app.status,
    cvUrl: await signedUrl(app.cv_url, app.id),
    idUrl: await signedUrl(app.id_url, app.id),
    residenceUrl: await signedUrl(app.residence_url, app.id)
  })));

  return respond(200, {
    apps: formattedApps,
    appsTotal: count || 0,
    page,
    pageSize: APPLICATION_PAGE_SIZE
  });
}

async function signedUrl(path, applicationId) {
  if (!path) return '';
  const { data, error } = await supabase.storage
    .from('applications')
    .createSignedUrl(path, 3600);
  if (error) {
    console.error('Signed URL error for application', applicationId, error);
    return '';
  }
  return data ? data.signedUrl : '';
}

function respond(statusCode, body) {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    body: JSON.stringify(body)
  };
}
