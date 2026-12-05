const { supabase } = require('./lib/supabaseClient');

const BATCH_SIZE = 100;
const UPLOAD_EXPIRY_HOURS = 24;

exports.config = { schedule: '15 * * * *' };

exports.handler = async function (event) {
  let scheduleEvent;
  try {
    scheduleEvent = JSON.parse((event && event.body) || '{}');
  } catch (err) {
    scheduleEvent = null;
  }
  if (!scheduleEvent || typeof scheduleEvent.next_run !== 'string') {
    return { statusCode: 404, body: '' };
  }

  const applicationCutoff = yearsAgo(3);
  const contactCutoff = yearsAgo(1);
  const requestCutoff = yearsAgo(3);
  const uploadCutoff = new Date(Date.now() - UPLOAD_EXPIRY_HOURS * 60 * 60 * 1000).toISOString();
  const securityCutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

  const deletedApplications = await deleteExpiredApplications(applicationCutoff);
  const { error: eventError } = await supabase
    .from('application_events')
    .delete()
    .lt('created_at', applicationCutoff);
  if (eventError) throw eventError;

  const { error: contactError } = await supabase
    .from('contact_messages')
    .delete()
    .lt('replied_at', contactCutoff);
  if (contactError) throw contactError;

  const { error: requestError } = await supabase
    .from('data_deletion_requests')
    .delete()
    .in('status', ['fulfilled', 'declined', 'cancelled'])
    .lt('reviewed_at', requestCutoff);
  if (requestError) throw requestError;

  const deletedTickets = await deleteExpiredUploadTickets(uploadCutoff);
  const { error: rateLimitError } = await supabase
    .from('rate_limits')
    .delete()
    .lt('created_at', securityCutoff);
  if (rateLimitError) throw rateLimitError;

  console.log('Retention cleanup complete', { deletedApplications, deletedTickets });
  return { statusCode: 200, body: JSON.stringify({ deletedApplications, deletedTickets }) };
};

async function deleteExpiredApplications(cutoff) {
  let total = 0;
  while (true) {
    const { data: apps, error } = await supabase
      .from('applications')
      .select('id,cv_url,id_url,residence_url')
      .lt('submitted_at', cutoff)
      .order('submitted_at', { ascending: true })
      .limit(BATCH_SIZE);
    if (error) throw error;
    if (!apps || apps.length === 0) return total;

    const paths = apps.flatMap(app => [app.cv_url, app.id_url, app.residence_url].filter(Boolean));
    if (paths.length) {
      const { error: storageError } = await supabase.storage.from('applications').remove(paths);
      if (storageError) throw storageError;
    }

    const ids = apps.map(app => app.id);
    const { error: deleteError } = await supabase.from('applications').delete().in('id', ids);
    if (deleteError) throw deleteError;
    total += apps.length;
  }
}

async function deleteExpiredUploadTickets(cutoff) {
  let total = 0;
  while (true) {
    const { data: tickets, error } = await supabase
      .from('upload_tickets')
      .select('nonce,cv_path,id_path,residence_path,consumed_at')
      .lt('created_at', cutoff)
      .order('created_at', { ascending: true })
      .limit(BATCH_SIZE);
    if (error) throw error;
    if (!tickets || tickets.length === 0) return total;

    const paths = tickets
      .filter(ticket => !ticket.consumed_at)
      .flatMap(ticket => [ticket.cv_path, ticket.id_path, ticket.residence_path].filter(Boolean));
    if (paths.length) {
      const { error: storageError } = await supabase.storage.from('applications').remove(paths);
      if (storageError) throw storageError;
    }

    const nonces = tickets.map(ticket => ticket.nonce);
    const { error: deleteError } = await supabase.from('upload_tickets').delete().in('nonce', nonces);
    if (deleteError) throw deleteError;
    total += tickets.length;
  }
}

function yearsAgo(years) {
  const cutoff = new Date();
  cutoff.setUTCFullYear(cutoff.getUTCFullYear() - years);
  return cutoff.toISOString();
}
