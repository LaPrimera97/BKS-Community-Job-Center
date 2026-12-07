function mailConfig() {
  return {
    key: process.env.RESEND_API_KEY || '',
    from: process.env.MAIL_FROM || '',
    replyTo: process.env.MAIL_REPLY_TO || ''
  };
}

function mailConfigured() {
  const c = mailConfig();
  return Boolean(c.key && c.from);
}

async function sendMail({ to, subject, text }) {
  const c = mailConfig();
  if (!c.key || !c.from) {
    return { ok: false, notConfigured: true, error: 'Email delivery is not set up yet.' };
  }

  const payload = { from: c.from, to: [to], subject, text };
  if (c.replyTo) payload.reply_to = c.replyTo;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + c.key, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, error: data.message || 'The email provider rejected the message (' + res.status + ').' };
    }
    return { ok: true, id: data.id || '' };
  } catch (err) {
    return { ok: false, error: 'Could not reach the email provider. Please try again.' };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { mailConfigured, sendMail };
