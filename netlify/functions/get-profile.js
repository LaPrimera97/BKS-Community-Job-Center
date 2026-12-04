const { supabase } = require('./lib/supabaseClient');
const { requireUser } = require('./lib/tokens');

exports.handler = async function (event) {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  const email = requireUser(event);
  if (!email) {
    return respond(401, { success: false, message: 'Please sign in again.' });
  }

  try {
    const { data: user, error } = await supabase
      .from('users')
      .select('full_name, phone, id_number')
      .eq('email', email)
      .maybeSingle();

    if (error) throw error;
    if (!user) return respond(404, { success: false, message: 'Account not found.' });

    return respond(200, {
      success: true,
      fullName: user.full_name || '',
      phone: user.phone || '',
      idNumber: user.id_number || ''
    });
  } catch (err) {
    console.error('get-profile error:', err);
    return respond(500, { success: false, message: 'Could not load your details.' });
  }
};

function respond(statusCode, body) {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    body: JSON.stringify(body)
  };
}
