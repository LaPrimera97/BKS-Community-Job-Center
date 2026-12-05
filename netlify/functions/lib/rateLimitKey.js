const crypto = require('crypto');

function storageKey(key) {
  const secret = process.env.TOKEN_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error('TOKEN_SECRET must be set to a random string of at least 32 characters.');
  }
  return 'v1:' + crypto.createHmac('sha256', secret).update(String(key)).digest('hex');
}

module.exports = { storageKey };
