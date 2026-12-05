const EMAIL_PATTERN = /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/;

function normalizedName(value) {
  if (typeof value !== 'string') return null;
  const name = value.trim();
  return name && name.length <= 100 && !/[<>]/.test(name) ? name : null;
}

function normalizedPhone(value) {
  if (typeof value !== 'string') return null;
  const phone = value.replace(/\D/g, '');
  return phone.length === 10 ? phone : null;
}

function normalizedEmail(value) {
  if (value == null || value === '') return '';
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  if (!email) return '';
  return email.length <= 254 && EMAIL_PATTERN.test(email) ? email : null;
}

module.exports = { normalizedName, normalizedPhone, normalizedEmail };
