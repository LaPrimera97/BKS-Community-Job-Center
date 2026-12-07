const { supabase } = require('./lib/supabaseClient');
const { requireAdmin } = require('./lib/adminAuth');
const { mailConfigured } = require('./lib/mailer');

exports.handler = async function (event) {
  if (event.httpMethod !== 'GET') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  if (!requireAdmin(event)) {
    return respond(401, { success: false, message: 'Admin authentication required.' });
  }

  try {
    const { data: messages, error } = await supabase
      .from('contact_messages')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(500);
    if (error) throw error;

    const ids = (messages || []).map(m => m.id);
    let replies = [];
    if (ids.length) {
      const { data, error: repErr } = await supabase
        .from('contact_replies')
        .select('*')
        .in('message_id', ids)
        .order('created_at', { ascending: true });
      if (repErr) throw repErr;
      replies = data || [];
    }

    const byMessage = {};
    replies.forEach(r => {
      const key = String(r.message_id);
      (byMessage[key] = byMessage[key] || []).push({
        id: r.id,
        subject: r.subject || '',
        body: r.body,
        sentBy: r.sent_by || 'Admin',
        createdAt: r.created_at
      });
    });

    const formatted = (messages || []).map(m => ({
      id: m.id,
      name: m.name,
      email: m.email,
      phone: m.phone || '',
      organisation: m.organisation || '',
      enquiry: m.enquiry || '',
      message: m.message,
      status: m.status || 'new',
      createdAt: m.created_at,
      repliedAt: m.replied_at || null,
      replies: byMessage[String(m.id)] || []
    }));

    return respond(200, { success: true, mailConfigured: mailConfigured(), messages: formatted });
  } catch (err) {
    console.error('admin-messages error:', err);
    if (err && (err.code === '42703' || err.code === '42P01')) {
      return respond(500, { success: false, message: 'Messaging tables are not set up yet. Run supabase-migration-messages.sql in the Supabase SQL editor.' });
    }
    return respond(500, { success: false, message: 'Could not load messages.' });
  }
};

function respond(statusCode, body) {
  return { statusCode, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body: JSON.stringify(body) };
}
