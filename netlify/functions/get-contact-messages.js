const { supabase } = require('./lib/supabaseClient');
const { requireAdmin } = require('./lib/adminAuth');

exports.handler = async function (event) {
  if (event.httpMethod !== 'GET') {
    return respond(405, { error: 'Method not allowed' });
  }
  if (!requireAdmin(event)) {
    return respond(401, { error: 'Admin authentication required.' });
  }

  try {
    const { data, error } = await supabase
      .from('contact_messages')
      .select('id,created_at,name,organisation,email,enquiry,message')
      .is('replied_at', null)
      .order('created_at', { ascending: false })
      .limit(50);
    if (error) throw error;
    return respond(200, { messages: data || [] });
  } catch (err) {
    console.error('get-contact-messages error:', err);
    return respond(500, { error: 'Could not load contact enquiries.' });
  }
};

function respond(statusCode, body) {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    body: JSON.stringify(body)
  };
}
