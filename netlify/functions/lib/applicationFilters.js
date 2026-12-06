const { APPLICATION_STATUSES } = require('./statuses');

function applyApplicationFilters(query, params) {
  const p = params || {};
  if (p.status && APPLICATION_STATUSES.includes(p.status)) {
    query = query.eq('status', p.status);
  }
  if (p.job) {
    query = query.eq('job_id', String(p.job).slice(0, 60));
  }
  const term = String(p.q || '').replace(/[%,()*\\"'`]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (term) {
    query = query.or(['name', 'email', 'phone', 'job_id'].map(col => col + '.ilike.%' + term + '%').join(','));
  }
  return query;
}

function applyApplicationSort(query, sort) {
  if (sort === 'old') return query.order('submitted_at', { ascending: true }).order('id', { ascending: true });
  if (sort === 'name') return query.order('name', { ascending: true }).order('id', { ascending: true });
  return query.order('submitted_at', { ascending: false }).order('id', { ascending: false });
}

module.exports = { applyApplicationFilters, applyApplicationSort };
