const { supabase } = require('./lib/supabaseClient');
const { requireAdmin } = require('./lib/adminAuth');

exports.handler = async function (event) {
  if (event.httpMethod !== 'POST') {
    return respond(405, { success: false, message: 'Method not allowed' });
  }
  if (!requireAdmin(event)) {
    return respond(401, { success: false, message: 'Admin authentication required.' });
  }

  try {
    const body = JSON.parse(event.body || '{}');
    const id = Number(body.id);
    if (!Number.isSafeInteger(id) || id <= 0) {
      return respond(400, { success: false, message: 'A valid enquiry ID is required.' });
    }

    const { data, error } = await supabase
      .from('contact_messages')
      .update({ replied_at: new Date().toISOString() })
      .eq('id', id)
      .is('replied_at', null)
      .select('id')
      .maybeSingle();
    if (error) throw error;
    if (!data) return respond(404, { success: false, message: 'Unreplied enquiry not found.' });
    return respond(200, { success: true });
  } catch (err) {
    console.error('mark-contact-replied error:', err);
    return respond(500, { success: false, message: 'Could not update the enquiry.' });
  }
};

function respond(statusCode, body) {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    body: JSON.stringify(body)
  };
}
