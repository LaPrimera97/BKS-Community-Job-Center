(function () {
  'use strict';

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var esc = function (v) {
    return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  };

  var STATUSES = ['Pending', 'Reviewed', 'Shortlisted', 'Rejected'];
  var VIEWS = ['overview', 'applications', 'jobs', 'messages', 'requests'];
  var TITLES = { overview: 'Overview', applications: 'Applications', jobs: 'Jobs', messages: 'Messages', requests: 'Data requests' };
  var TEMPLATES = [
    ['Received', 'Thank you for contacting BKS Community Job Center. We have received your message and will respond within one business day.'],
    ['Need more detail', 'Thank you for your message. Could you tell us a little more about what you need? Once we know, we can point you in the right direction.'],
    ['Job seeker', 'Thank you for getting in touch. You can see current openings and apply at https://bkscommunityjobcenter.com/portal.html. Create an account there to follow the progress of your application.']
  ];

  var state = {
    jobs: [], recent: [], stats: {}, insights: null, apps: [], appsTotal: 0, pageSize: 25,
    msgs: [], mailConfigured: false, msgError: '', requests: [], reqError: '',
    view: 'overview', loadedData: false, loadedMsgs: false, loadedApps: false, loadedReqs: false,
    f: { q: '', status: '', job: '', sort: 'new', page: 1 },
    m: { q: '', tab: 'all', selected: null },
    drafts: {}, subjects: {}, drawerId: null, appsSeq: 0, declineId: null
  };

  function token() { return sessionStorage.getItem('adminToken') || ''; }
  function msgOf(r, fallback) { return (r && (r.message || r.error)) || fallback; }

  function api(path, opts) {
    opts = opts || {};
    var headers = { Authorization: 'Bearer ' + token() };
    var body;
    if (opts.json) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(opts.json); }
    return fetch(path, { method: opts.method || 'GET', headers: headers, body: body })
      .catch(function () { throw new Error('Network error. Check your connection and try again.'); })
      .then(function (res) {
        if (res.status === 401) { signOut('Your session has expired. Please sign in again.'); throw new Error('Session expired'); }
        return res.json().catch(function () { return {}; }).then(function (data) { data.__status = res.status; return data; });
      });
  }

  function toast(text, isErr) {
    var el = document.createElement('div');
    el.className = 'toast' + (isErr ? ' err' : '');
    el.textContent = text;
    $('#toasts').appendChild(el);
    setTimeout(function () { el.remove(); }, 4200);
  }

  function parseDate(v) { var d = new Date(v); return isNaN(d.getTime()) ? null : d; }
  function fmtDate(v) { var d = parseDate(v); return d ? d.toLocaleDateString('en-ZA', { day: 'numeric', month: 'short', year: 'numeric' }) : '\u2014'; }
  function fmtDateTime(v) {
    var d = parseDate(v);
    return d ? d.toLocaleDateString('en-ZA', { day: 'numeric', month: 'short', year: 'numeric' }) + ', ' + d.toLocaleTimeString('en-ZA', { hour: '2-digit', minute: '2-digit' }) : '\u2014';
  }
  function relTime(v) {
    var d = parseDate(v); if (!d) return '';
    var s = (Date.now() - d.getTime()) / 1000;
    if (s < 60) return 'now';
    if (s < 3600) return Math.floor(s / 60) + 'm';
    if (s < 86400) return Math.floor(s / 3600) + 'h';
    if (s < 604800) return d.toLocaleDateString('en-ZA', { weekday: 'short' });
    return d.toLocaleDateString('en-ZA', { day: 'numeric', month: 'short' });
  }
  function daysUntil(v) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v || ''));
    var d = m ? new Date(+m[1], +m[2] - 1, +m[3]) : parseDate(v);
    if (!d) return null;
    var t = new Date(); t.setHours(0, 0, 0, 0);
    return Math.round((d.getTime() - t.getTime()) / 86400000);
  }
  function jobState(j) {
    if (String(j.status) !== 'Open') return 'closed';
    var d = daysUntil(j.closing);
    return d !== null && d < 0 ? 'expired' : 'open';
  }
  function badgeClass(s) { return 'b-' + String(s || 'Pending').toLowerCase(); }
  function jobTitle(id) {
    var j = state.jobs.filter(function (x) { return String(x.id) === String(id); })[0];
    return j ? j.title : '';
  }
  function safeUrl(u) { return /^https?:\/\//i.test(u || '') ? u : ''; }
  function initial(name) { return (String(name || '?').trim().charAt(0) || '?').toUpperCase(); }
  function snippet(text, n) { var t = String(text || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '\u2026' : t; }

  function signOut(msg) {
    sessionStorage.removeItem('adminToken');
    sessionStorage.removeItem('adminLoggedIn');
    $('#app').hidden = true;
    $('#loginScreen').hidden = false;
    $('#password').value = '';
    $('#loginError').textContent = msg || '';
    closeDrawer();
  }

  $('#loginForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var btn = $('#loginBtn'), err = $('#loginError');
    err.textContent = ''; btn.disabled = true; btn.textContent = 'Signing in\u2026';
    fetch('/api/admin-login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: $('#password').value }) })
      .then(function (r) { return r.json().catch(function () { return {}; }); })
      .then(function (r) {
        if (r.success && r.token) { sessionStorage.setItem('adminToken', r.token); startApp(); }
        else { err.textContent = r.message || 'Sign in failed. Please try again.'; $('#password').value = ''; }
      })
      .catch(function () { err.textContent = 'Could not reach the server. Check your connection.'; })
      .then(function () { btn.disabled = false; btn.textContent = 'Sign in'; });
  });
  $('#logoutBtn').addEventListener('click', function () { signOut(''); });

  function startApp() {
    $('#loginScreen').hidden = true;
    $('#app').hidden = false;
    route();
    loadAll();
  }

  function loadSummary() {
    var a = api('/api/admin-dashboard-data').then(function (d) {
      if (d.__status >= 400) throw new Error(msgOf(d, 'Could not load admin data.'));
      state.jobs = d.jobs || []; state.recent = d.apps || []; state.stats = d.stats || {}; state.loadedData = true;
    }).catch(function (e) { if (e.message !== 'Session expired') toast(e.message, true); });
    var b = api('/api/admin-insights').then(function (d) { if (d.success) state.insights = d; }).catch(function () {});
    return Promise.all([a, b]);
  }

  function loadMessages() {
    return api('/api/admin-messages').then(function (d) {
      if (d.success) { state.msgs = d.messages || []; state.mailConfigured = !!d.mailConfigured; state.msgError = ''; }
      else { state.msgError = msgOf(d, 'Could not load messages.'); }
      state.loadedMsgs = true;
    }).catch(function (e) { if (e.message !== 'Session expired') state.msgError = e.message; state.loadedMsgs = true; });
  }

  function loadRequests() {
    return api('/api/get-data-deletion-requests').then(function (d) {
      if (d.__status >= 400) { state.reqError = msgOf(d, 'Could not load deletion requests.'); }
      else { state.requests = d.requests || []; state.reqError = ''; }
      state.loadedReqs = true;
    }).catch(function (e) { if (e.message !== 'Session expired') state.reqError = e.message; state.loadedReqs = true; });
  }

  function appsQuery(extra) {
    var f = state.f, p = [];
    if (f.q.trim()) p.push('q=' + encodeURIComponent(f.q.trim()));
    if (f.status) p.push('status=' + encodeURIComponent(f.status));
    if (f.job) p.push('job=' + encodeURIComponent(f.job));
    p.push('sort=' + encodeURIComponent(f.sort));
    return p.concat(extra || []).join('&');
  }

  function loadApps() {
    var seq = ++state.appsSeq;
    return api('/api/admin-dashboard-data?view=applications&page=' + state.f.page + '&' + appsQuery()).then(function (d) {
      if (seq !== state.appsSeq) return;
      if (d.__status >= 400) throw new Error(msgOf(d, 'Could not load applications.'));
      state.apps = d.apps || []; state.appsTotal = d.appsTotal || 0; state.pageSize = d.pageSize || 25;
      state.f.page = d.page || state.f.page; state.loadedApps = true;
      renderApps();
    }).catch(function (e) {
      if (seq !== state.appsSeq || e.message === 'Session expired') return;
      state.loadedApps = true; state.apps = []; state.appsTotal = 0;
      renderApps(); toast(e.message, true);
    });
  }

  function unreadCount() { return state.msgs.filter(function (m) { return m.status === 'new'; }).length; }

  function renderAll() {
    renderChrome(); renderOverview(); renderApps(); renderJobs(); renderInbox(); renderThread(); renderRequests();
  }

  function loadAll(announce) {
    var tasks = [loadSummary(), loadMessages(), loadRequests()];
    if (state.view === 'applications' || state.loadedApps) tasks.push(loadApps());
    return Promise.all(tasks).then(function () { renderAll(); if (announce) toast('Refreshed'); });
  }

  function route() {
    var v = (location.hash || '').replace('#', '');
    state.view = VIEWS.indexOf(v) >= 0 ? v : 'overview';
    VIEWS.forEach(function (name) { $('#view-' + name).hidden = name !== state.view; });
    $$('.nav').forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-view') === state.view); });
    $('#addJobBtn').hidden = state.view !== 'jobs';
    if (state.view === 'applications' && !state.loadedApps) loadApps();
    renderChrome();
  }
  window.addEventListener('hashchange', function () { if (!$('#app').hidden) route(); });
  $$('.nav').forEach(function (b) { b.addEventListener('click', function () { location.hash = b.getAttribute('data-view'); }); });
  document.addEventListener('click', function (e) {
    var go = e.target.closest && e.target.closest('[data-go]');
    if (go) { location.hash = go.getAttribute('data-go'); }
  });

  function renderChrome() {
    $('#viewTitle').textContent = TITLES[state.view];
    var sub = '';
    if (state.view === 'overview') sub = new Date().toLocaleDateString('en-ZA', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    if (state.view === 'applications') sub = (state.stats.totalApps != null ? state.stats.totalApps : state.appsTotal) + ' received in total';
    if (state.view === 'jobs') sub = state.jobs.filter(function (j) { return jobState(j) === 'open'; }).length + ' open, ' + state.jobs.length + ' in total';
    if (state.view === 'messages') sub = unreadCount() + ' unread, ' + state.msgs.length + ' in total';
    if (state.view === 'requests') sub = state.requests.length + ' awaiting action';
    $('#viewSub').textContent = sub;
    var n = unreadCount(), badge = $('#msgBadge');
    badge.hidden = n === 0; badge.textContent = n;
    var r = state.requests.length, rb = $('#reqBadge');
    rb.hidden = r === 0; rb.textContent = r;
    document.title = (n ? '(' + n + ') ' : '') + 'BKS Admin';
  }

  function renderOverview() {
    var st = state.stats, ins = state.insights, jobs = state.jobs;
    var open = jobs.filter(function (j) { return jobState(j) === 'open'; });
    var soon = open.filter(function (j) { var d = daysUntil(j.closing); return d !== null && d >= 0 && d <= 7; });
    var unread = unreadCount();
    var inbox = state.msgs.filter(function (m) { return m.status !== 'archived'; }).length;
    var num = function (v) { return v == null ? '\u2014' : v; };

    $('#tiles').innerHTML =
      '<button class="tile" data-go="applications"><div class="label">Applications</div><div class="value">' + num(st.totalApps) + '</div><div class="note">' + num(st.monthApps) + ' this month</div></button>' +
      '<button class="tile" data-go="applications"><div class="label">Pending review</div><div class="value">' + num(st.pendingApps) + '</div><div class="note">' + num(st.shortlistedApps) + ' shortlisted</div></button>' +
      '<button class="tile" data-go="jobs"><div class="label">Open jobs</div><div class="value">' + open.length + '</div><div class="note">' + soon.length + ' closing within 7 days</div></button>' +
      '<button class="tile" data-go="messages"><div class="label">Unread messages</div><div class="value">' + unread + '</div><div class="note">' + inbox + ' in the inbox</div></button>';

    var days = [], i;
    for (i = 13; i >= 0; i--) { var d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - i); days.push({ d: d, n: 0 }); }
    ((ins && ins.recent) || []).forEach(function (ts) {
      var t = parseDate(ts); if (!t) return;
      t.setHours(0, 0, 0, 0);
      days.forEach(function (x) { if (x.d.getTime() === t.getTime()) x.n++; });
    });
    var max = Math.max(4, Math.max.apply(null, days.map(function (x) { return x.n; })));
    var svg = '<svg viewBox="0 0 560 150" role="img" aria-label="Applications per day for the last 14 days"><line x1="0" y1="120.5" x2="560" y2="120.5" stroke="rgba(255,255,255,0.12)"/>';
    days.forEach(function (x, idx) {
      var h = Math.round((x.n / max) * 100), bx = idx * 40 + 6;
      svg += '<rect x="' + bx + '" y="' + (120 - h) + '" width="28" height="' + h + '" rx="2" fill="#1D9E75"/>';
      if (x.n) svg += '<text x="' + (bx + 14) + '" y="' + (114 - h) + '" text-anchor="middle">' + x.n + '</text>';
      if ((13 - idx) % 2 === 0) svg += '<text x="' + (bx + 14) + '" y="138" text-anchor="middle">' + x.d.getDate() + ' ' + x.d.toLocaleDateString('en-ZA', { month: 'short' }) + '</text>';
    });
    $('#chart').innerHTML = ins ? svg + '</svg>' : '<p class="empty">Loading\u2026</p>';

    var by = ins ? ins.byStatus : null, total = by ? STATUSES.reduce(function (a, s) { return a + (by[s] || 0); }, 0) : 0;
    $('#statusBars').innerHTML = by && total ? STATUSES.map(function (s) {
      var n = by[s] || 0;
      return '<div class="bar-row"><span>' + s + '</span><div class="bar-track"><div class="bar-fill" style="width:' + Math.round(n / total * 100) + '%"></div></div><span class="n">' + n + '</span></div>';
    }).join('') : '<p class="empty">' + (by ? 'No applications yet.' : 'Loading\u2026') + '</p>';

    var items = [];
    if (ins && ins.stalePending) items.push(['applications', ins.stalePending + (ins.stalePending === 1 ? ' application has' : ' applications have') + ' waited over 7 days', 'Pending']);
    if (unread) items.push(['messages', unread + (unread === 1 ? ' unread message' : ' unread messages'), 'Reply']);
    if (state.requests.length) items.push(['requests', state.requests.length + (state.requests.length === 1 ? ' data deletion request needs' : ' data deletion requests need') + ' action', 'Review']);
    if (soon.length) items.push(['jobs', soon.length + (soon.length === 1 ? ' job closes' : ' jobs close') + ' within 7 days', 'Review']);
    var empty = ins ? open.filter(function (j) { return !(ins.perJob && ins.perJob[j.id]); }).length : 0;
    if (empty) items.push(['jobs', empty + (empty === 1 ? ' open job has' : ' open jobs have') + ' no applications yet', 'Review']);
    $('#attention').innerHTML = items.length ? items.map(function (it) {
      return '<li><button class="row" data-go="' + it[0] + '"><span class="row-title">' + esc(it[1]) + '</span><span class="row-meta">' + it[2] + '</span></button></li>';
    }).join('') : '<li class="empty">Nothing needs attention right now.</li>';

    var latest = state.msgs.filter(function (m) { return m.status !== 'archived'; }).slice(0, 5);
    $('#latestMsgs').innerHTML = latest.length ? latest.map(function (m) {
      return '<li><button class="row" data-open-msg="' + esc(m.id) + '"><span class="dot' + (m.status === 'new' ? '' : ' off') + '"></span><span class="row-title">' + esc(m.name) + ' \u2014 ' + esc(snippet(m.message, 50)) + '</span><span class="row-meta">' + relTime(m.createdAt) + '</span></button></li>';
    }).join('') : '<li class="empty">' + (state.msgError ? esc(state.msgError) : 'No messages yet.') + '</li>';

    $('#recentApps').innerHTML = state.loadedData ? appsTable(state.recent, false, false) : '<p class="empty">Loading\u2026</p>';
  }

  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-open-msg]');
    if (b) { state.m.selected = b.getAttribute('data-open-msg'); state.m.tab = 'all'; location.hash = 'messages'; renderInbox(); selectMessage(state.m.selected); }
  });

  function docChips(a) {
    return '<span class="docs"><span class="doc' + (a.cvUrl ? '' : ' miss') + '">CV</span><span class="doc' + (a.idUrl ? '' : ' miss') + '">ID</span><span class="doc' + (a.residenceUrl ? '' : ' miss') + '">Res</span></span>';
  }

  function appsTable(list, withDocs, clickable) {
    if (!list.length) return '<p class="empty">No applications to show.</p>';
    var h = '<table><thead><tr><th>Applicant</th><th>Job</th><th>Applied</th><th>Status</th>' + (withDocs ? '<th>Documents</th>' : '') + '</tr></thead><tbody>';
    list.forEach(function (a) {
      var t = jobTitle(a.jobId);
      h += '<tr' + (clickable ? ' class="click" tabindex="0" data-app="' + esc(a.id) + '"' : '') + '><td><strong>' + esc(a.name) + '</strong><span class="sub">' + esc(a.email || a.phone || '') + '</span></td>' +
        '<td>' + esc(t || a.jobId) + (t ? '<span class="sub">' + esc(a.jobId) + '</span>' : '') + '</td>' +
        '<td>' + fmtDate(a.timestamp) + '</td><td><span class="badge ' + badgeClass(a.status) + '">' + esc(a.status || 'Pending') + '</span></td>' +
        (withDocs ? '<td>' + docChips(a) + '</td>' : '') + '</tr>';
    });
    return h + '</tbody></table>';
  }

  document.addEventListener('click', function (e) {
    var r = e.target.closest && e.target.closest('tr[data-app]');
    if (r) openDrawer(r.getAttribute('data-app'));
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { var r = e.target.closest && e.target.closest('tr[data-app]'); if (r) openDrawer(r.getAttribute('data-app')); }
  });

  function renderFilters() {
    var st = $('#appStatus');
    st.innerHTML = '<option value="">All statuses</option>' + STATUSES.map(function (s) { return '<option' + (state.f.status === s ? ' selected' : '') + '>' + s + '</option>'; }).join('');
    $('#appJob').innerHTML = '<option value="">All jobs</option>' + state.jobs.map(function (j) {
      return '<option value="' + esc(j.id) + '"' + (state.f.job === String(j.id) ? ' selected' : '') + '>' + esc(j.title) + '</option>';
    }).join('');
  }

  function renderApps() {
    renderFilters();
    var pages = Math.max(1, Math.ceil(state.appsTotal / state.pageSize));
    var start = (state.f.page - 1) * state.pageSize;
    $('#appsTable').innerHTML = state.loadedApps ? appsTable(state.apps, true, true) : '<p class="empty">Loading\u2026</p>';
    $('#appsPager').innerHTML = state.appsTotal > state.pageSize
      ? '<span>Showing ' + (start + 1) + '\u2013' + Math.min(start + state.pageSize, state.appsTotal) + ' of ' + state.appsTotal + '</span><div><button class="btn ghost small" id="pgPrev"' + (state.f.page <= 1 ? ' disabled' : '') + '>Previous</button><button class="btn ghost small" id="pgNext"' + (state.f.page >= pages ? ' disabled' : '') + '>Next</button></div>'
      : '<span>' + state.appsTotal + (state.appsTotal === 1 ? ' application' : ' applications') + '</span>';
    var p = $('#pgPrev'), n = $('#pgNext');
    if (p) p.addEventListener('click', function () { state.f.page--; loadApps(); });
    if (n) n.addEventListener('click', function () { state.f.page++; loadApps(); });
  }

  var searchTimer = null;
  $('#appSearch').addEventListener('input', function () {
    var v = this.value; clearTimeout(searchTimer);
    searchTimer = setTimeout(function () { state.f.q = v; state.f.page = 1; loadApps(); }, 300);
  });
  $('#appStatus').addEventListener('change', function () { state.f.status = this.value; state.f.page = 1; loadApps(); });
  $('#appJob').addEventListener('change', function () { state.f.job = this.value; state.f.page = 1; loadApps(); });
  $('#appSort').addEventListener('change', function () { state.f.sort = this.value; state.f.page = 1; loadApps(); });

  function csvCell(v) {
    var s = String(v == null ? '' : v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  }
  $('#exportBtn').addEventListener('click', function () {
    var btn = this; btn.disabled = true;
    api('/api/admin-export-applications?' + appsQuery()).then(function (d) {
      if (!d.success) throw new Error(msgOf(d, 'Could not export applications.'));
      if (!d.rows.length) { toast('Nothing to export for these filters.', true); return; }
      var rows = [['Applied', 'Name', 'Email', 'Phone', 'Gender', 'Job ID', 'Job title', 'Status']];
      d.rows.forEach(function (a) { rows.push([fmtDate(a.timestamp), a.name, a.email, a.phone, a.gender, a.jobId, jobTitle(a.jobId), a.status || 'Pending']); });
      var csv = '\ufeff' + rows.map(function (r) { return r.map(csvCell).join(','); }).join('\r\n');
      var url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      var a = document.createElement('a');
      a.href = url; a.download = 'bks-applications-' + new Date().toISOString().slice(0, 10) + '.csv';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      toast(d.truncated ? 'Exported the first ' + d.rows.length + ' of ' + d.total + ' applications. Narrow the filters for the rest.' : 'Exported ' + d.rows.length + ' applications. ID numbers are not included.');
    }).catch(function (e) { if (e.message !== 'Session expired') toast(e.message, true); }).then(function () { btn.disabled = false; });
  });

  function findApp(id) { return state.apps.filter(function (a) { return String(a.id) === String(id); })[0]; }

  function openDrawer(id) {
    var a = findApp(id); if (!a) return;
    state.drawerId = String(a.id);
    drawerHtml(a);
    api('/api/admin-application-events?id=' + encodeURIComponent(a.id)).then(function (d) {
      if (state.drawerId !== String(a.id)) return;
      var el = $('#timeline'); if (!el) return;
      var ev = d.events || [];
      el.innerHTML = ev.length ? ev.map(function (x) {
        return '<li><strong>' + esc(String(x.eventType || 'Event').replace(/([a-z])([A-Z])/g, '$1 $2')) + '</strong>' + (x.detail ? '<div>' + esc(x.detail) + '</div>' : '') + '<div class="when">' + fmtDateTime(x.timestamp) + (x.triggeredBy ? ' \u00b7 ' + esc(x.triggeredBy) : '') + '</div></li>';
      }).join('') : '<li class="empty">No events recorded.</li>';
    }).catch(function () { var el = $('#timeline'); if (el) el.innerHTML = '<li class="empty">Could not load the timeline.</li>'; });
  }

  function drawerHtml(a) {
    var links = [['CV', a.cvUrl], ['ID document', a.idUrl], ['Proof of residence', a.residenceUrl]].filter(function (x) { return safeUrl(x[1]); })
      .map(function (x) { return '<a href="' + esc(x[1]) + '" target="_blank" rel="noopener">' + x[0] + '</a>'; }).join('');
    $('#drawerRoot').innerHTML =
      '<div class="scrim" id="scrim"></div><aside class="drawer" role="dialog" aria-modal="true" aria-label="Application details">' +
      '<div class="drawer-head"><div><h2>' + esc(a.name) + '</h2><p>' + esc(jobTitle(a.jobId) || a.jobId) + ' \u00b7 applied ' + fmtDate(a.timestamp) + '</p></div><button class="icon-btn" id="drawerClose" aria-label="Close">&times;</button></div>' +
      '<div class="drawer-body">' +
      '<section><h4>Status</h4><div class="seg" id="statusSeg">' + STATUSES.map(function (s) { return '<button type="button" data-status="' + s + '" class="' + ((a.status || 'Pending') === s ? 'on' : '') + '">' + s + '</button>'; }).join('') + '</div></section>' +
      '<section><h4>Applicant</h4><dl class="kv"><dt>Email</dt><dd>' + (a.email ? '<a href="mailto:' + esc(a.email) + '">' + esc(a.email) + '</a>' : '\u2014') + '</dd>' +
      '<dt>Phone</dt><dd>' + (a.phone ? '<a href="tel:' + esc(a.phone) + '">' + esc(a.phone) + '</a>' : '\u2014') + '</dd>' +
      '<dt>Gender</dt><dd>' + esc(a.gender || '\u2014') + '</dd></dl></section>' +
      '<section><h4>Documents</h4>' + (links ? '<div class="doc-links">' + links + '</div><p class="hint">The ID number is in the ID document. Links expire after an hour; use Refresh for new ones.</p>' : '<p class="empty">No documents uploaded.</p>') + '</section>' +
      '<section><h4>Timeline</h4><ul class="timeline" id="timeline"><li class="empty">Loading\u2026</li></ul></section>' +
      '</div></aside>';
    $('#scrim').addEventListener('click', closeDrawer);
    $('#drawerClose').addEventListener('click', closeDrawer);
    $('#drawerClose').focus();
    $$('#statusSeg button').forEach(function (b) { b.addEventListener('click', function () { setStatus(a, b.getAttribute('data-status')); }); });
  }

  function closeDrawer() { state.drawerId = null; var r = $('#drawerRoot'); if (r) r.innerHTML = ''; }

  function setStatus(a, status) {
    if ((a.status || 'Pending') === status) return;
    $$('#statusSeg button').forEach(function (b) { b.disabled = true; });
    api('/api/admin-update-application-status', { method: 'POST', json: { applicationId: a.id, status: status } }).then(function (r) {
      if (!r.success) throw new Error(msgOf(r, 'Could not update the status.'));
      a.status = status;
      toast(a.name + ' is now ' + status);
      renderApps();
      if (state.drawerId === String(a.id)) openDrawer(a.id);
      loadSummary().then(function () { renderOverview(); renderChrome(); });
    }).catch(function (e) {
      if (e.message === 'Session expired') return;
      toast(e.message, true);
      $$('#statusSeg button').forEach(function (b) { b.disabled = false; });
    });
  }

  function renderJobs() {
    var jobs = state.jobs, per = state.insights && state.insights.perJob;
    if (!state.loadedData) { $('#jobsTable').innerHTML = '<p class="empty">Loading\u2026</p>'; return; }
    if (!jobs.length) { $('#jobsTable').innerHTML = '<p class="empty">No jobs yet. Use Add job to post the first one.</p>'; return; }
    var h = '<table><thead><tr><th>Job</th><th>Applications</th><th>Closing</th><th>Status</th><th></th></tr></thead><tbody>';
    jobs.forEach(function (j) {
      var js = jobState(j), d = daysUntil(j.closing);
      var n = per && per[j.id] != null ? per[j.id] : '\u2014';
      var tag = js === 'open' && d !== null && d <= 7 ? ' <span class="tag warn">' + (d === 0 ? 'closes today' : 'closes in ' + d + (d === 1 ? ' day' : ' days')) + '</span>' : '';
      var label = js === 'expired' ? 'Expired' : j.status;
      var toggle = js === 'closed'
        ? '<button class="btn ghost small" data-job-toggle="' + esc(j.id) + '"' + (d !== null && d < 0 ? ' disabled title="Past its closing date. Post a new job instead."' : '') + '>Reopen</button>'
        : '<button class="btn ghost small" data-job-toggle="' + esc(j.id) + '">Close</button>';
      h += '<tr><td><strong>' + esc(j.title) + '</strong><span class="sub">' + esc(j.id) + '</span></td><td>' + n + '</td><td>' + fmtDate(j.closing) + tag + '</td>' +
        '<td><span class="badge ' + (js === 'open' ? 'b-open' : 'b-closed') + '">' + esc(label) + '</span></td>' +
        '<td><div class="cell-actions">' + toggle + '<button class="btn danger small" data-job-delete="' + esc(j.id) + '">Delete</button></div></td></tr>';
    });
    $('#jobsTable').innerHTML = h + '</tbody></table>';
  }

  function findJob(id) { return state.jobs.filter(function (j) { return String(j.id) === String(id); })[0]; }

  document.addEventListener('click', function (e) {
    var t = e.target.closest && e.target.closest('[data-job-toggle]');
    var d = e.target.closest && e.target.closest('[data-job-delete]');
    if (t) {
      var j = findJob(t.getAttribute('data-job-toggle')); if (!j) return;
      var next = String(j.status) === 'Open' ? 'Closed' : 'Open';
      if (next === 'Closed' && !confirm('Close "' + j.title + '"? It will disappear from the portal.')) return;
      api('/api/admin-update-job-status', { method: 'POST', json: { jobId: j.id, status: next } }).then(function (r) {
        if (!r.success) throw new Error(msgOf(r, 'Could not update the job.'));
        j.status = next; toast(j.title + ' is now ' + next); renderJobs(); renderOverview(); renderChrome();
      }).catch(function (err) { if (err.message !== 'Session expired') toast(err.message, true); });
    }
    if (d) {
      var jb = findJob(d.getAttribute('data-job-delete')); if (!jb) return;
      var n = state.insights && state.insights.perJob ? state.insights.perJob[jb.id] : 0;
      if (!confirm('Permanently delete "' + jb.title + '"?' + (n ? '\n\nIts ' + n + ' applications are kept, but will show the job ID instead of the title.' : ''))) return;
      api('/api/admin-delete-job', { method: 'POST', json: { jobId: jb.id } }).then(function (r) {
        if (!r.success) throw new Error(msgOf(r, 'Could not delete the job.'));
        state.jobs = state.jobs.filter(function (x) { return x !== jb; }); toast('Job deleted'); renderJobs(); renderOverview(); renderChrome();
      }).catch(function (err) { if (err.message !== 'Session expired') toast(err.message, true); });
    }
  });

  function openJobModal() {
    var today = new Date(), mm = ('0' + (today.getMonth() + 1)).slice(-2), dd = ('0' + today.getDate()).slice(-2);
    $('#jobClosing').min = today.getFullYear() + '-' + mm + '-' + dd;
    $('#jobModal').hidden = false; $('#jobError').textContent = ''; $('#jobTitle').focus();
  }
  function closeJobModal() { $('#jobModal').hidden = true; $('#jobForm').reset(); }
  $('#addJobBtn').addEventListener('click', openJobModal);
  $('#jobCancel').addEventListener('click', closeJobModal);
  $('#jobModal').addEventListener('mousedown', function (e) { if (e.target === this) closeJobModal(); });
  $('#jobForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var title = $('#jobTitle').value.trim(), desc = $('#jobDesc').value.trim(), closing = $('#jobClosing').value;
    if (!title || !desc || !closing) { $('#jobError').textContent = 'Title, description and closing date are required.'; return; }
    var btn = $('#jobSave'); btn.disabled = true;
    var job = { id: $('#jobId').value.trim() || 'JOB' + Date.now(), title: title, description: desc, requirements: $('#jobReq').value.trim(), closing: closing, status: $('#jobStatus').value };
    api('/api/admin-add-job', { method: 'POST', json: job }).then(function (r) {
      if (!r.success) throw new Error(msgOf(r, 'Could not save the job.'));
      closeJobModal(); toast('Job added'); return loadAll();
    }).catch(function (err) { if (err.message !== 'Session expired') $('#jobError').textContent = err.message; }).then(function () { btn.disabled = false; });
  });

  function renderRequests() {
    var box = $('#requestsTable');
    if (!state.loadedReqs) { box.innerHTML = '<p class="empty">Loading\u2026</p>'; return; }
    if (state.reqError) { box.innerHTML = '<div class="notice err">' + esc(state.reqError) + '</div>'; return; }
    if (!state.requests.length) { box.innerHTML = '<p class="empty">No open deletion requests.</p>'; return; }
    var cls = { pending: 'b-pending', in_review: 'b-reviewed', processing: 'b-shortlisted' };
    var h = '<table><thead><tr><th>Requested</th><th>Account</th><th>Status</th><th>Note</th><th></th></tr></thead><tbody>';
    state.requests.forEach(function (r) {
      var id = esc(r.id), actions;
      if (r.status === 'processing') {
        actions = '<button class="btn small" data-req="' + id + '" data-act="fulfill">Retry deletion</button>';
      } else {
        actions = (r.status === 'pending' ? '<button class="btn ghost small" data-req="' + id + '" data-act="review">Start review</button>' : '') +
          '<button class="btn danger small" data-req="' + id + '" data-act="fulfill">Approve and delete</button>' +
          '<button class="btn ghost small" data-req="' + id + '" data-act="decline">Decline</button>';
      }
      h += '<tr><td>' + fmtDateTime(r.created_at) + '</td><td>' + esc(r.user_email || 'Account unavailable') + '</td>' +
        '<td><span class="badge ' + (cls[r.status] || 'b-pending') + '">' + esc(String(r.status).replace(/_/g, ' ')) + '</span></td>' +
        '<td>' + (r.admin_note ? esc(r.admin_note) : (r.status === 'processing' ? '<span class="sub">Processing. If it fails, retry becomes available after 15 minutes.</span>' : '\u2014')) + '</td>' +
        '<td><div class="cell-actions">' + actions + '</div></td></tr>';
    });
    box.innerHTML = h + '</tbody></table>';
  }

  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-req]');
    if (!b) return;
    var id = b.getAttribute('data-req'), act = b.getAttribute('data-act');
    if (act === 'decline') { state.declineId = id; $('#reasonText').value = ''; $('#reasonError').textContent = ''; $('#reasonModal').hidden = false; $('#reasonText').focus(); return; }
    if (act === 'fulfill' && !confirm('Permanently delete this account and its linked applications, documents and event history? This cannot be undone.')) return;
    processRequest(id, act, '', b);
  });

  function processRequest(id, action, note, btn) {
    if (btn) btn.disabled = true;
    return api('/api/process-data-deletion-request', { method: 'POST', json: { id: Number(id), action: action, note: note } }).then(function (r) {
      if (!r.success) throw new Error(msgOf(r, 'Could not process the request.'));
      toast(action === 'fulfill' ? 'Deletion completed' : action === 'decline' ? 'Request declined' : 'Review started');
      return loadRequests().then(function () { renderRequests(); renderChrome(); renderOverview(); });
    }).catch(function (e) {
      if (e.message !== 'Session expired') toast(e.message, true);
      if (btn) btn.disabled = false;
      throw e;
    });
  }

  function closeReasonModal() { $('#reasonModal').hidden = true; state.declineId = null; }
  $('#reasonCancel').addEventListener('click', closeReasonModal);
  $('#reasonModal').addEventListener('mousedown', function (e) { if (e.target === this) closeReasonModal(); });
  $('#reasonForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var note = $('#reasonText').value.trim();
    if (!note) { $('#reasonError').textContent = 'Enter a reason of 1\u2013500 characters.'; return; }
    var btn = $('#reasonSave'); btn.disabled = true;
    processRequest(state.declineId, 'decline', note).then(closeReasonModal).catch(function (err) { $('#reasonError').textContent = err.message; }).then(function () { btn.disabled = false; });
  });

  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    if (!$('#reasonModal').hidden) closeReasonModal();
    else if (!$('#jobModal').hidden) closeJobModal();
    else closeDrawer();
  });

  $('#refreshBtn').addEventListener('click', function () { loadAll(true); });

  function lastActivity(m) { return m.replies.length ? m.replies[m.replies.length - 1].createdAt : m.createdAt; }

  function visibleMessages() {
    var q = state.m.q.toLowerCase().trim(), tab = state.m.tab;
    return state.msgs.filter(function (m) {
      if (tab === 'all' && m.status === 'archived') return false;
      if (tab === 'unread' && m.status !== 'new') return false;
      if (tab === 'replied' && m.status !== 'replied') return false;
      if (tab === 'archived' && m.status !== 'archived') return false;
      if (!q) return true;
      return [m.name, m.email, m.organisation, m.enquiry, m.message, m.replies.map(function (r) { return r.body; }).join(' ')].join(' ').toLowerCase().indexOf(q) >= 0;
    }).sort(function (a, b) { return new Date(lastActivity(b)) - new Date(lastActivity(a)); });
  }

  function renderInbox() {
    var counts = {
      all: state.msgs.filter(function (m) { return m.status !== 'archived'; }).length,
      unread: unreadCount(),
      replied: state.msgs.filter(function (m) { return m.status === 'replied'; }).length,
      archived: state.msgs.filter(function (m) { return m.status === 'archived'; }).length
    };
    var labels = [['all', 'All'], ['unread', 'Unread'], ['replied', 'Replied'], ['archived', 'Archived']];
    $('#msgTabs').innerHTML = labels.map(function (l) { return '<button type="button" data-tab="' + l[0] + '" class="' + (state.m.tab === l[0] ? 'on' : '') + '">' + l[1] + ' ' + counts[l[0]] + '</button>'; }).join('');
    $$('#msgTabs button').forEach(function (b) { b.addEventListener('click', function () { state.m.tab = b.getAttribute('data-tab'); renderInbox(); }); });

    var list = visibleMessages(), box = $('#msgList');
    if (!state.loadedMsgs) { box.innerHTML = '<p class="empty" style="padding:18px">Loading\u2026</p>'; }
    else if (state.msgError) { box.innerHTML = '<div style="padding:16px"><div class="notice err">' + esc(state.msgError) + '</div></div>'; }
    else if (!list.length) { box.innerHTML = '<p class="empty" style="padding:18px">' + (state.msgs.length ? 'No messages match.' : 'No messages yet. Enquiries from the contact form on the home page appear here.') + '</p>'; }
    else {
      box.innerHTML = list.map(function (m) {
        var last = m.replies.length ? m.replies[m.replies.length - 1] : null;
        var sub = [m.enquiry, m.organisation].filter(Boolean).join(' \u00b7 ');
        return '<button type="button" class="mi' + (m.status === 'new' ? ' unread' : '') + (String(m.id) === String(state.m.selected) ? ' sel' : '') + '" data-id="' + esc(m.id) + '">' +
          '<span class="avatar">' + esc(initial(m.name)) + '</span><span class="mi-body"><span class="mi-top"><span class="mi-name">' + esc(m.name) + '</span><time>' + relTime(lastActivity(m)) + '</time></span>' +
          (sub ? '<span class="mi-sub">' + esc(sub) + '</span>' : '') +
          '<span class="mi-snip">' + (last ? 'You: ' + esc(snippet(last.body, 70)) : esc(snippet(m.message, 80))) + '</span></span>' +
          '<span class="dot' + (m.status === 'new' ? '' : ' off') + '"></span></button>';
      }).join('');
      $$('.mi', box).forEach(function (b) { b.addEventListener('click', function () { selectMessage(b.getAttribute('data-id')); }); });
    }
    renderChrome();
  }

  $('#msgSearch').addEventListener('input', function () { state.m.q = this.value; renderInbox(); });

  function findMsg(id) { return state.msgs.filter(function (m) { return String(m.id) === String(id); })[0]; }

  function selectMessage(id) {
    var m = findMsg(id); if (!m) return;
    state.m.selected = String(m.id);
    $('#inbox').classList.add('show-detail');
    if (m.status === 'new') {
      m.status = 'read';
      api('/api/admin-message-update', { method: 'POST', json: { id: m.id, action: 'read' } }).catch(function () {});
    }
    renderInbox(); renderThread();
  }

  function greeting(m) {
    var t = String(m.name || '').trim().split(/\s+/), who = t[0] || 'there';
    if (t.length > 1 && /^(dr|mr|mrs|ms|miss|prof|professor)\.?$/i.test(t[0])) who = t[0] + ' ' + t[t.length - 1];
    return 'Hi ' + who + ',\n\n\n\nKind regards,\nBKS Community Job Center';
  }
  function defaultSubject(m) { return 'Re: ' + (m.enquiry || 'your enquiry') + ' \u2014 BKS Community Job Center'; }

  function renderThread() {
    var box = $('#thread'), m = findMsg(state.m.selected);
    if (!m) {
      $('#inbox').classList.remove('show-detail');
      box.innerHTML = '<div class="thread-empty"><strong>Select a message</strong><p>Choose a conversation on the left to read it and reply.</p></div>';
      return;
    }
    var id = String(m.id);
    if (state.drafts[id] === undefined) state.drafts[id] = greeting(m);
    if (state.subjects[id] === undefined) state.subjects[id] = defaultSubject(m);
    var archived = m.status === 'archived';
    var statusLabel = { 'new': 'New', read: 'Read', replied: 'Replied', archived: 'Archived' }[m.status] || m.status;
    var meta = '<div class="meta-card"><span>Email <b>' + esc(m.email) + '</b></span>' + (m.phone ? '<span>Phone <b>' + esc(m.phone) + '</b></span>' : '') +
      (m.organisation ? '<span>Organisation <b>' + esc(m.organisation) + '</b></span>' : '') + (m.enquiry ? '<span>Enquiry <b>' + esc(m.enquiry) + '</b></span>' : '') + '<span>Received <b>' + fmtDateTime(m.createdAt) + '</b></span></div>';
    var convo = meta + '<div class="bubble"><span class="who">' + esc(m.name) + '</span>' + esc(m.message) + '<span class="when">' + fmtDateTime(m.createdAt) + '</span></div>' +
      m.replies.map(function (r) { return '<div class="bubble out"><span class="who">You \u00b7 emailed to ' + esc(m.email) + '</span>' + esc(r.body) + '<span class="when">' + fmtDateTime(r.createdAt) + '</span></div>'; }).join('');
    var mailto = 'mailto:' + encodeURIComponent(m.email) + '?subject=' + encodeURIComponent(state.subjects[id]) + '&body=' + encodeURIComponent(state.drafts[id]);

    box.innerHTML =
      '<div class="thread-head"><div><button class="btn ghost small back" id="backBtn" type="button">&larr; Inbox</button><h2>' + esc(m.name) + '</h2><p>' + esc(statusLabel) + (m.enquiry ? ' \u00b7 ' + esc(m.enquiry) : '') + '</p></div>' +
      '<div class="actions">' + (m.status !== 'replied' && !archived ? '<button class="btn ghost small" id="repliedBtn" type="button">Mark replied</button>' : '') + '<button class="btn ghost small" id="unreadBtn" type="button">Mark unread</button><button class="btn ghost small" id="archiveBtn" type="button">' + (archived ? 'Move to inbox' : 'Archive') + '</button></div></div>' +
      '<div class="convo" id="convo">' + convo + '</div>' +
      '<div class="composer">' +
      (state.mailConfigured ? '' : '<div class="notice">Email delivery is not set up yet, so replies cannot be sent from here. Add <b>RESEND_API_KEY</b> and <b>MAIL_FROM</b> in Netlify. Until then, <a id="mailtoLink" href="' + esc(mailto) + '">reply in your email app</a> and use Mark replied.</div>') +
      '<div class="notice err" id="sendError" hidden></div>' +
      '<div class="to"><span>To</span><div class="to-email">' + esc(m.email) + '</div><span>Subject</span><input type="text" id="subjectInput" value="' + esc(state.subjects[id]) + '" maxlength="200" aria-label="Subject"></div>' +
      '<textarea id="replyBox" maxlength="5000" aria-label="Reply">' + esc(state.drafts[id]) + '</textarea>' +
      '<div class="composer-bar"><select id="tplSelect" aria-label="Insert a quick reply"><option value="">Insert quick reply\u2026</option>' + TEMPLATES.map(function (t, i) { return '<option value="' + i + '">' + esc(t[0]) + '</option>'; }).join('') + '</select>' +
      '<div class="right"><span class="counter" id="counter"></span><button class="btn" id="sendBtn" type="button"' + (state.mailConfigured ? '' : ' disabled') + '>Send reply</button></div></div></div>';

    var convoEl = $('#convo'); convoEl.scrollTop = convoEl.scrollHeight;
    var ta = $('#replyBox'), sub = $('#subjectInput');
    function counter() { $('#counter').textContent = ta.value.length + ' / 5000'; }
    counter();
    ta.addEventListener('input', function () { state.drafts[id] = ta.value; counter(); var l = $('#mailtoLink'); if (l) l.href = 'mailto:' + encodeURIComponent(m.email) + '?subject=' + encodeURIComponent(sub.value) + '&body=' + encodeURIComponent(ta.value); });
    sub.addEventListener('input', function () { state.subjects[id] = sub.value; });
    ta.addEventListener('keydown', function (e) { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') send(); });
    var caret = null;
    ta.addEventListener('blur', function () { caret = [ta.selectionStart, ta.selectionEnd]; });
    $('#tplSelect').addEventListener('change', function () {
      if (this.value === '') return;
      var text = TEMPLATES[+this.value][1], start, end;
      if (caret) { start = caret[0]; end = caret[1]; }
      else { start = end = ta.value.indexOf('\n\n') >= 0 ? ta.value.indexOf('\n\n') + 2 : ta.value.length; }
      var after = ta.value.slice(end);
      var gap = after.indexOf('\n\n') === 0 ? '' : (after.charAt(0) === '\n' ? '\n' : '\n\n');
      ta.value = ta.value.slice(0, start) + text + gap + after;
      state.drafts[id] = ta.value; this.value = ''; ta.focus();
      ta.selectionStart = ta.selectionEnd = start + text.length; caret = null; counter();
    });
    $('#sendBtn').addEventListener('click', send);
    $('#backBtn').addEventListener('click', function () { $('#inbox').classList.remove('show-detail'); });
    var rb = $('#repliedBtn'); if (rb) rb.addEventListener('click', function () { act(m, 'replied', 'replied', 'Marked as replied'); });
    $('#unreadBtn').addEventListener('click', function () { act(m, 'unread', 'new', 'Marked as unread'); });
    $('#archiveBtn').addEventListener('click', function () { act(m, archived ? 'unarchive' : 'archive', null, archived ? 'Moved back to the inbox' : 'Archived'); });

    function send() {
      var body = ta.value.trim(), err = $('#sendError'), btn = $('#sendBtn');
      err.hidden = true;
      if (!state.mailConfigured) return;
      if (!body) { err.textContent = 'Write a reply before sending.'; err.hidden = false; return; }
      btn.disabled = true; btn.textContent = 'Sending\u2026';
      api('/api/admin-reply-message', { method: 'POST', json: { id: m.id, subject: sub.value, body: body } }).then(function (r) {
        if (!r.success) { if (r.code === 'not_configured') state.mailConfigured = false; throw new Error(msgOf(r, 'Could not send the reply.')); }
        m.replies.push(r.reply); m.status = r.status || 'replied'; m.repliedAt = r.reply.createdAt;
        delete state.drafts[id]; delete state.subjects[id];
        toast('Reply emailed to ' + m.email);
        renderInbox(); renderThread(); renderOverview();
      }).catch(function (e) {
        if (e.message === 'Session expired') return;
        var el = $('#sendError'); if (!el) { toast(e.message, true); return; }
        el.textContent = e.message; el.hidden = false;
        var b = $('#sendBtn'); if (b) { b.disabled = !state.mailConfigured; b.textContent = 'Send reply'; }
      });
    }
  }

  function act(m, action, newStatus, okText) {
    api('/api/admin-message-update', { method: 'POST', json: { id: m.id, action: action } }).then(function (r) {
      if (!r.success) throw new Error(msgOf(r, 'Could not update the message.'));
      m.status = r.status || newStatus || m.status;
      toast(okText);
      if (action === 'archive' && state.m.tab !== 'archived') { state.m.selected = null; }
      renderInbox(); renderThread(); renderOverview();
    }).catch(function (e) { if (e.message !== 'Session expired') toast(e.message, true); });
  }

  setInterval(function () {
    if ($('#app').hidden) return;
    var typing = document.activeElement && document.activeElement.id === 'replyBox';
    Promise.all([loadMessages(), loadRequests()]).then(function () {
      renderChrome(); renderOverview(); renderRequests();
      if (!typing) { renderInbox(); renderThread(); } else { renderInbox(); }
    });
  }, 60000);

  if (token()) startApp();
})();
