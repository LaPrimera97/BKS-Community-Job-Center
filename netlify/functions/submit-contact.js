const { supabase } = require('./lib/supabaseClient');
const { clientIp, isLimited, recordHit, ONE_HOUR } = require('./lib/rateLimit');

const EMAIL_PATTERN = /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/;
const SENT = 'Your message has been sent. We will get back to you soon.';

function clean(value, max) {
  return (value == null ? '' : String(value)).trim().slice(0, max);
}

exports.handler = async function (event) {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  try {
    let body;
    try {
      body = JSON.parse(event.body || '{}');
    } catch (parseErr) {
      return respond(400, { success: false, message: 'Invalid request.' });
    }

    if (body.website) {
      return respond(200, { success: true, message: SENT });
    }

    const name = clean(body.name, 100);
    const organisation = clean(body.organisation, 150);
    const email = clean(body.email, 200).toLowerCase();
    const enquiry = clean(body.enquiry, 150);
    const message = clean(body.message, 3000);

    if (!name || !email || !message) {
      return respond(400, { success: false, message: 'Please fill in your name, email and message.' });
    }
    if (!EMAIL_PATTERN.test(email)) {
      return respond(400, { success: false, message: 'Please enter a valid email address.' });
    }

    const ipKey = 'contact-ip:' + clientIp(event);
    if (await isLimited(ipKey, 5, ONE_HOUR)) {
      return respond(429, { success: false, message: 'Too many messages. Please try again later.' });
    }
    await recordHit(ipKey);

    const { error } = await supabase.from('contact_messages').insert({
      name,
      organisation,
      email,
      enquiry,
      phone: '',
      message
    });

    if (error) throw error;

    return respond(200, { success: true, message: SENT });
  } catch (err) {
    console.error('submit-contact error:', err);
    return respond(500, { success: false, message: 'Failed to send your message due to a server error. Please try again.' });
  }
};

function respond(statusCode, body) {
  return { statusCode, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}
