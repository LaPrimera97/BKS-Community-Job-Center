const { supabase } = require('./lib/supabaseClient');
const { verifyUploadTicket } = require('./lib/tokens');
const { isValidSouthAfricanId } = require('./lib/saId');
const { MAX_BYTES, extensionOf, matchesSignature } = require('./lib/uploads');
const { isJobCurrentlyOpen } = require('./lib/jobDates');
const { normalizedName, normalizedPhone, normalizedEmail } = require('./lib/applicationInput');

const PRIVACY_NOTICE_VERSION = '2026-12-04';

exports.handler = createHandler();
exports.createHandler = createHandler;

function createHandler(dependencies = {}) {
  const db = dependencies.supabase || supabase;
  const verifyTicket = dependencies.verifyUploadTicket || verifyUploadTicket;

  return async function (event) {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  let uploadedPaths = [];

  async function discardUploads() {
    if (!uploadedPaths.length) return;
    try {
      const { error } = await db.storage.from('applications').remove(uploadedPaths);
      if (error) console.error('cleanup of uploaded files failed:', error);
    } catch (err) {
      console.error('cleanup of uploaded files failed:', err);
    }
  }

  async function fail(statusCode, message) {
    await discardUploads();
    return respond(statusCode, { success: false, message });
  }

  try {
    const { formData, ticket: ticketToken } = JSON.parse(event.body || '{}');

    const ticket = verifyTicket(ticketToken);
    if (!ticket) {
      return respond(400, { success: false, message: 'Your upload session has expired. Please try submitting again.' });
    }
    uploadedPaths = [ticket.cvPath, ticket.idPath, ticket.residencePath].filter(Boolean);
    if (!ticket.residencePath) {
      return fail(400, 'Your upload session has expired. Please try submitting again.');
    }

    if (!formData || !formData.name || !formData.idNumber || !formData.phone || !formData.jobId) {
      return fail(400, 'Please fill in all required fields.');
    }
    if (formData.consent !== true) {
      return fail(400, 'Please accept the consent to submit your application.');
    }
    if (typeof ticket.nonce !== 'string' || ticket.nonce.length < 32) {
      return fail(400, 'Your upload session has expired. Please try submitting again.');
    }
    const { data: ticketRow, error: ticketError } = await db
      .from('upload_tickets')
      .select('nonce,cv_path,id_path,residence_path,folder_path,id_number,job_id,user_email,consumed_at')
      .eq('nonce', ticket.nonce)
      .maybeSingle();
    if (ticketError) throw ticketError;
    if (!ticketRow || ticketRow.consumed_at ||
        ticketRow.cv_path !== ticket.cvPath ||
        ticketRow.id_path !== ticket.idPath ||
        ticketRow.residence_path !== ticket.residencePath ||
        ticketRow.folder_path !== ticket.folder ||
        ticketRow.id_number !== ticket.idNumber ||
        ticketRow.job_id !== ticket.jobId ||
        (ticketRow.user_email || null) !== (ticket.userEmail || null)) {
      return fail(400, 'Your upload session has expired. Please try submitting again.');
    }
    if (!['Male', 'Female'].includes(formData.gender)) {
      return fail(400, 'Please select your gender.');
    }

    const nameStr = normalizedName(formData.name);
    if (!nameStr) {
      return fail(400, 'Please enter a valid name.');
    }

    const idStr = formData.idNumber.toString().replace(/\D/g, '');
    if (!isValidSouthAfricanId(idStr)) {
      return fail(400, 'Please enter a valid 13-digit South African ID number.');
    }

    const phoneStr = normalizedPhone(formData.phone);
    if (!phoneStr) {
      return fail(400, 'Please enter a valid 10-digit phone number.');
    }

    const jobIdStr = formData.jobId.toString().trim();
    if (idStr !== ticket.idNumber || jobIdStr !== ticket.jobId) {
      return fail(400, 'Your details do not match the uploaded documents. Please try submitting again.');
    }
    const { data: job, error: jobError } = await db
      .from('jobs')
      .select('id,status,closing')
      .eq('id', jobIdStr)
      .maybeSingle();
    if (jobError) throw jobError;
    if (!isJobCurrentlyOpen(job)) {
      return fail(400, 'This position is no longer open.');
    }

    for (const path of uploadedPaths) {
      const { data: blob, error: downloadErr } = await db.storage.from('applications').download(path);
      if (downloadErr || !blob) {
        return fail(400, 'One of your documents did not upload correctly. Please try again.');
      }
      const buffer = Buffer.from(await blob.arrayBuffer());
      if (buffer.length === 0 || buffer.length > MAX_BYTES) {
        return fail(400, 'One of your documents is empty or larger than 5MB.');
      }
      if (!matchesSignature(extensionOf(path), buffer)) {
        return fail(400, 'One of your documents is not a valid file of the type it claims to be. Please upload a PDF, Word document or image.');
      }
    }

    const email = normalizedEmail(formData.email);
    if (email === null) {
      return fail(400, 'Please enter a valid email address.');
    }

    const { error: submitError } = await db.rpc('submit_application', {
      p_nonce: ticket.nonce,
      p_name: nameStr,
      p_id_number: idStr,
      p_phone: phoneStr,
      p_email: email,
      p_gender: formData.gender,
      p_consent_version: PRIVACY_NOTICE_VERSION
    });

    if (submitError) {
      if (submitError.code === '23505') {
        return fail(409, 'You have already submitted an application for this position. Please check your application status.');
      }
      if (submitError.code === 'P0001') {
        return fail(400, 'Your upload session expired or the position is no longer open. Please try again.');
      }
      throw submitError;
    }
    uploadedPaths = [];

    return respond(200, {
      success: true,
      message: ticket.userEmail
        ? 'Application submitted successfully! You can follow its status under My Applications.'
        : 'Application submitted successfully! To follow your applications in future, sign in before you apply.'
    });

  } catch (err) {
    console.error('submit-application error:', err);
    await discardUploads();
    return respond(500, { success: false, message: 'Submission failed due to a server error. Please try again.' });
  }
  };
}

function respond(statusCode, body) {
  return { statusCode, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}
