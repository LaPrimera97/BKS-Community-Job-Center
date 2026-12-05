const { supabase } = require('./lib/supabaseClient');
const { requireAdmin } = require('./lib/adminAuth');

exports.handler = async function (event) {
  if (event.httpMethod !== 'GET') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  if (!requireAdmin(event)) {
    return respond(401, { error: 'Admin authentication required.' });
  }

  try {
    const { data: jobs, error: jobsErr } = await supabase
      .from('jobs')
      .select('*')
      .order('created_at', { ascending: false });
    if (jobsErr) throw jobsErr;

    const { data: apps, error: appsErr } = await supabase
      .from('applications')
      .select('*')
      .order('submitted_at', { ascending: false });
    if (appsErr) throw appsErr;

    const formattedJobs = (jobs || []).map(j => ({
      id: j.id,
      title: j.title,
      description: j.description,
      requirements: j.requirements,
      closing: j.closing,
      status: j.status
    }));

    const formattedApps = await Promise.all((apps || []).map(async (a) => {
      let cvSignedUrl = '';
      let idSignedUrl = '';
      let residenceSignedUrl = '';
      try {
        if (a.cv_url) {
          const { data } = await supabase.storage.from('applications').createSignedUrl(a.cv_url, 3600);
          cvSignedUrl = data ? data.signedUrl : '';
        }
        if (a.id_url) {
          const { data } = await supabase.storage.from('applications').createSignedUrl(a.id_url, 3600);
          idSignedUrl = data ? data.signedUrl : '';
        }
        if (a.residence_url) {
          const { data } = await supabase.storage.from('applications').createSignedUrl(a.residence_url, 3600);
          residenceSignedUrl = data ? data.signedUrl : '';
        }
      } catch (signErr) {
        console.error('Signed URL error for application', a.id, signErr);
      }

      return {
        id: a.id, 
        timestamp: a.submitted_at,
        name: a.name,
        idNumber: a.id_number,
        phone: a.phone,
        email: a.email,
        gender: a.gender,
        jobId: a.job_id,
        cvUrl: cvSignedUrl,
        idUrl: idSignedUrl,
        residenceUrl: residenceSignedUrl,
        folderUrl: a.folder_url,
        status: a.status
      };
    }));

    return respond(200, { jobs: formattedJobs, apps: formattedApps });

  } catch (err) {
    console.error('admin-dashboard-data error:', err);
    return respond(500, { jobs: [], apps: [] });
  }
};

function respond(statusCode, body) {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    body: JSON.stringify(body)
  };
}
