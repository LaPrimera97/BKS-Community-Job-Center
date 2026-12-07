const { supabase } = require('./lib/supabaseClient');
const { requireAdmin } = require('./lib/adminAuth');
const { sendMail, mailConfigured } = require('./lib/mailer');

exports.handler = async function (event) {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  if (!requireAdmin(event)) {
    return respond(401, { success: false, message: 'Admin authentication required.' });
  }

  try {
    const input = JSON.parse(event.body || '{}');
    const body = (input.body == null ? '' : String(input.body)).trim();
    const subjectInput = (input.subject == null ? '' : String(input.subject)).trim().slice(0, 200);

    if (input.id == null || input.id === '' || !body) {
      return respond(400, { success: false, message: 'Write a reply before sending.' });
    }
    if (body.length > 5000) {
      return respond(400, { success: false, message: 'Replies can be up to 5000 characters.' });
    }
    if (!mailConfigured()) {
      return respond(503, { success: false, code: 'not_configured', message: 'Email delivery is not set up yet. Add RESEND_API_KEY and MAIL_FROM in Netlify.' });
    }

    const { data: msg, error: msgErr } = await supabase
      .from('contact_messages')
      .select('id, name, email, enquiry, message, status')
      .eq('id', input.id)
      .maybeSingle();
    if (msgErr) throw msgErr;
    if (!msg) {
      return respond(404, { success: false, message: 'Message not found.' });
    }

    const subject = subjectInput || ('Re: ' + (msg.enquiry || 'your enquiry') + ' \u2014 BKS Community Job Center');
    const quoted = String(msg.message || '').slice(0, 1000).split('\n').map(l => '> ' + l).join('\n');
    const text = body + '\n\n---\nYour message to us:\n' + quoted + '\n';

    const sent = await sendMail({ to: msg.email, subject, text });
    if (!sent.ok) {
      return respond(502, { success: false, message: sent.error });
    }

    const now = new Date().toISOString();
    const { data: reply, error: insErr } = await supabase
      .from('contact_replies')
      .insert({ message_id: msg.id, subject, body, sent_by: 'Admin', provider_id: sent.id || null })
      .select()
      .single();
    if (insErr) console.error('admin-reply-message: reply sent but not saved:', insErr);

    const status = msg.status === 'archived' ? 'archived' : 'replied';
    const { error: updErr } = await supabase
      .from('contact_messages')
      .update({ status, replied_at: now })
      .eq('id', msg.id);
    if (updErr) console.error('admin-reply-message: status not updated:', updErr);

    return respond(200, {
      success: true,
      status,
      reply: { id: reply ? reply.id : null, subject, body, sentBy: 'Admin', createdAt: now }
    });
  } catch (err) {
    console.error('admin-reply-message error:', err);
    return respond(500, { success: false, message: 'Could not send the reply.' });
  }
};

function respond(statusCode, body) {
  return { statusCode, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}
