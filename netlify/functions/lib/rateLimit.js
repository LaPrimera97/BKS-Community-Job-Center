const { supabase } = require('./supabaseClient');
const { storageKey } = require('./rateLimitKey');

const FIFTEEN_MINUTES = 15 * 60 * 1000;
const ONE_HOUR = 60 * 60 * 1000;

function clientIp(event) {
  const headers = (event && event.headers) || {};
  const forwarded = (headers['x-forwarded-for'] || '').split(',')[0].trim();
  return headers['x-nf-client-connection-ip'] || forwarded || headers['client-ip'] || 'unknown';
}

async function clearHits(key) {
  try {
    const { error } = await supabase.from('rate_limits').delete().eq('key', storageKey(key));
    if (error) throw error;
  } catch (err) {
    console.error('rate limit clear failed:', err.message || err);
  }
}

async function checkAndRecordHit(key, max, windowMs) {
  try {
    const windowSeconds = Math.ceil(windowMs / 1000);
    const { data, error } = await supabase.rpc('check_rate_limit', {
      p_key: storageKey(key),
      p_max: max,
      p_window_seconds: windowSeconds
    });
    if (error) throw error;
    return data === true;
  } catch (err) {
    console.error('atomic rate limit check failed:', err.message || err);
    return true;
  }
}

module.exports = {
  clientIp,
  clearHits,
  checkAndRecordHit,
  FIFTEEN_MINUTES,
  ONE_HOUR
};
