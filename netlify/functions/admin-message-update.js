const { supabase } = require('./lib/supabaseClient');
const { requireAdmin } = require('./lib/adminAuth');

const ACTIONS = ['read', 'unread', 'archive', 'unarchive', 'replied'];

exports.handler = async function (event) {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  if (!requireAdmin(event)) {
    return respond(401, { success: false, message: 'Admin authentication required.' });
  }

  try {
    const { id, action } = JSON.parse(event.body || '{}');
    if (id == null || id === '' || !ACTIONS.includes(action)) {
      return respond(400, { success: false, message: 'A message ID and a valid action are required.' });
    }

    let status;
    if (action === 'read') {
      const { error } = await supabase
        .from('contact_messages')
        .update({ status: 'read', read_at: new Date().toISOString() })
        .eq('id', id)
        .eq('status', 'new');
      if (error) throw error;
      return respond(200, { success: true });
    }

    if (action === 'replied') {
      const { error } = await supabase
        .from('contact_messages')
        .update({ status: 'replied', replied_at: new Date().toISOString() })
        .eq('id', id);
      if (error) throw error;
      return respond(200, { success: true, status: 'replied' });
    }

    if (action === 'unread') status = 'new';
    if (action === 'archive') status = 'archived';
    if (action === 'unarchive') {
      const { count, error: countErr } = await supabase
        .from('contact_replies')
        .select('id', { count: 'exact', head: true })
        .eq('message_id', id);
      if (countErr) throw countErr;
      status = count > 0 ? 'replied' : 'read';
    }

    const { error } = await supabase.from('contact_messages').update({ status }).eq('id', id);
    if (error) throw error;

    return respond(200, { success: true, status });
  } catch (err) {
    console.error('admin-message-update error:', err);
    return respond(500, { success: false, message: 'Could not update the message.' });
  }
};

function respond(statusCode, body) {
  return { statusCode, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}
