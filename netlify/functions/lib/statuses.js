const APPLICATION_STATUSES = ['Pending', 'Reviewed', 'Shortlisted', 'Rejected'];
const JOB_STATUSES = ['Open', 'Closed'];

function isAllowedStatus(status, statuses) {
  return typeof status === 'string' && statuses.includes(status);
}

module.exports = { APPLICATION_STATUSES, JOB_STATUSES, isAllowedStatus };
