(function () {
'use strict';
var CFG = window.APP_CONFIG || {}, DEMO = !CFG.API_URL;
var $ = function (s) { return document.querySelector(s); };
var L = Logic;
var raw = null, S = null, COMP = [], K = null, MH = [], TODAY = '', lastLoad = 0, online = true, mapYear = null, mapProc = 'All', ovProc = 'All';
var mList = { q: '', proc: 'All', st: 'All' };

/* ---------- helpers ---------- */
function h(s) { return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function ls(k, v) { try { if (v === undefined) { var x = localStorage.getItem(k); return x === null ? null : JSON.parse(x); } if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch (e) { return null; } return null; }
function ss(k, v) { try { if (v === undefined) return sessionStorage.getItem(k); if (v === null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, v); } catch (e) {} return null; }
function localToday() { var d = new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
function nowISO() { var d = new Date(); return localToday() + 'T' + ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2) + ':' + ('0' + d.getSeconds()).slice(-2); }
var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function fd(iso) { return iso ? (+iso.slice(8, 10)) + ' ' + MON[+iso.slice(5, 7) - 1] + ' ' + iso.slice(0, 4) : '–'; }
function pct(r) { return r === null || r === undefined ? '–' : Math.round(r * 100) + '%'; }
function hitCls(r) { return r === null ? 'c-muted' : r >= 0.9 ? 'c-green' : r >= 0.7 ? 'c-amber' : 'c-red'; }
function num(n) { return Number(n).toLocaleString('en-US', { maximumFractionDigits: 1 }); }
function toast(msg, kind) { var t = $('#toast'); t.textContent = msg; t.className = 'toast ' + (kind || ''); t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(function () { t.hidden = true; }, kind === 'err' ? 5000 : 2600); }
function statusLine(m) {
  var u = m.UsageUnit || 'units', p = [];
  if (m.status === 'Overdue') {
    if (m.calStatus === 'Overdue') p.push(m.daysOverdue + ' day' + (m.daysOverdue === 1 ? '' : 's') + ' overdue');
    if (m.usageStatus === 'Overdue') p.push(num(m.usageOverBy) + ' ' + u + ' over');
  } else if (m.status === 'DueSoon') {
    if (m.calStatus === 'DueSoon') p.push(m.daysToDue <= 0 ? 'due today' : 'due in ' + m.daysToDue + ' day' + (m.daysToDue === 1 ? '' : 's'));
    if (m.usageStatus === 'DueSoon') p.push(num(m.usageRemaining) + ' ' + u + ' left');
  } else if (m.status === 'OK') {
    if (m.dueDate) p.push('next ' + fd(m.dueDate));
    if (m.usageStatus === 'OK') p.push(num(m.usageRemaining) + ' ' + u + ' left' + (m.etaDate ? ' (est. ' + fd(m.etaDate) + ')' : ''));
  } else p.push('no service or baseline yet');
  return p.join(' · ');
}
function pill(s) { return '<span class="pill p-' + s + '">' + ({ Overdue: 'Overdue', DueSoon: 'Due soon', OK: 'OK', NoData: 'No data' }[s]) + '</span>'; }
function machineCard(m, extra) {
  return '<a class="card item" href="#/machine/' + encodeURIComponent(m.AssetCode) + '"><div class="row"><div><div class="t">' + (m.AssetCode === m.Name ? h(m.Name) : h(m.AssetCode) + ' · ' + h(m.Name)) + '</div><div class="s">' + h(m.Process) + ' · ' + h(m.Type) + '</div></div>' + pill(m.status) + '</div><div class="s">' + h(statusLine(m)) + '</div>' + (extra || '') + '</a>';
}

/* ---------- data layer ---------- */
var team = ls('mt_team') || '';
function queue() { return ls('mt_queue') || []; }
async function api(method, body) {
  var r;
  if (method === 'GET') r = await fetch(CFG.API_URL + (CFG.API_URL.indexOf('?') < 0 ? '?' : '&') + 'team=' + encodeURIComponent(team), { cache: 'no-store' });
  else r = await fetch(CFG.API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(Object.assign({ team: team }, body)) });
  return r.json();
}
function recompute() {
  S = L.normalize(JSON.parse(JSON.stringify(raw)));
  TODAY = raw.today || localToday();
  queue().forEach(function (q) { // show not-yet-sent entries right away
    var r = q.body.action === 'addService' ? L.checkAddService(S, q.body, TODAY, q.at) : L.checkAddUsage(S, q.body, TODAY, q.at);
    if (r.ok && r.row) (q.body.action === 'addService' ? S.services : S.usage).push(r.row);
  });
  COMP = L.computeAll(S, TODAY); K = L.kpis(S, COMP, TODAY); MH = L.monthlyHit(S, COMP, TODAY, 12);
  if (!mapYear) mapYear = TODAY.slice(0, 4);
}
async function askTeam() { var c = prompt('Team code'); if (c === null) return false; team = c.trim(); ls('mt_team', team); return true; }
async function load(quiet) {
  if (DEMO) { raw = ls('mt_demo'); if (!raw) { raw = L.demoData(localToday()); ls('mt_demo', raw); } online = true; }
  else {
    try {
      var r = await api('GET');
      if (r.error === 'TEAM_CODE') { if (await askTeam()) return load(quiet); r = null; }
      if (r && r.ok) { raw = r; ls('mt_cache', r); online = true; } else if (r) throw new Error(r.error || 'Load failed');
    } catch (e) { online = false; raw = raw || ls('mt_cache'); if (!quiet) toast('Offline – showing the last saved data', 'err'); }
    if (!raw) { raw = { machines: [], services: [], usage: [], mechanics: [], settings: {}, backups: [] }; }
  }
  lastLoad = Date.now(); recompute(); chrome(); if (online && !DEMO) flush();
}
var flushing = false;
async function flush() {
  if (flushing || !queue().length) return; flushing = true;
  try {
    var q = queue(), keep = [];
    for (var i = 0; i < q.length; i++) {
      try { var r = await api('POST', q[i].body); if (!r.ok && r.error !== 'TEAM_CODE') toast('An offline entry was rejected: ' + r.error, 'err'); else if (!r.ok) keep.push(q[i]); }
      catch (e) { keep = keep.concat(q.slice(i)); break; }
    }
    ls('mt_queue', keep.length ? keep : null);
    if (keep.length < q.length) { var r2 = await api('GET'); if (r2 && r2.ok) { raw = r2; ls('mt_cache', r2); recompute(); } }
  } finally { flushing = false; chrome(); render(); }
}
// demo-mode backend (same rules as the real one)
function demoPost(b) {
  var st = S0(), now = nowISO(), r;
  function save() { ls('mt_demo', raw); }
  if (b.action === 'addService') { r = L.checkAddService(st, b, TODAY, now); if (!r.ok || r.duplicate) return r; r.row.ServiceID = L.uid('S'); raw.services.push(r.row); save(); return { ok: true }; }
  if (b.action === 'addUsage') { r = L.checkAddUsage(st, b, TODAY, now); if (!r.ok || r.duplicate) return r; r.row.UsageID = L.uid('U'); raw.usage.push(r.row); save(); return { ok: true }; }
  if (b.action === 'adminCheck') return b.pin === (ls('mt_demo_pin') || '1234') ? { ok: true } : { ok: false, error: 'Wrong PIN.' };
  if (b.pin !== (ls('mt_demo_pin') || '1234')) return { ok: false, error: 'Wrong PIN.' };
  if (b.action === 'adminSettings') return { ok: true, settings: raw.settings };
  if (b.action === 'saveSettings') { Object.assign(raw.settings, b.settings); save(); return { ok: true }; }
  if (b.action === 'saveMachine') { r = L.checkSaveMachine(st, b.machine, !!b.isNew); if (!r.ok) return r; if (b.isNew) raw.machines.push(r.row); else raw.machines = raw.machines.map(function (m) { return m.AssetCode === r.row.AssetCode ? r.row : m; }); save(); return { ok: true }; }
  if (b.action === 'saveMechanic') { var f = false; raw.mechanics.forEach(function (m) { if (m.Name === b.name) { m.EPF = b.epf; m.Active = b.active !== false; f = true; } }); if (!f) raw.mechanics.push({ Name: b.name, EPF: b.epf, Active: true }); save(); return { ok: true }; }
  if (b.action === 'deleteService') { raw.services = raw.services.filter(function (s) { return s.ServiceID !== b.id; }); save(); return { ok: true }; }
  if (b.action === 'deleteUsage') { raw.usage = raw.usage.filter(function (s) { return s.UsageID !== b.id; }); save(); return { ok: true }; }
  if (b.action === 'changePin') { ls('mt_demo_pin', b.newPin); return { ok: true }; }
  if (b.action === 'backupNow') { raw.backups = (raw.backups || []).concat([{ When: now, Type: 'Manual', Name: 'Demo backup', Link: '' }]); save(); return { ok: true }; }
  if (b.action === 'sendReportNow') return { ok: true, demo: true };
  return { ok: false, error: 'Unknown action' };
}
function S0() { return L.normalize(JSON.parse(JSON.stringify(raw))); }
async function send(body, needPin) {
  if (needPin) body.pin = ss('mt_pin') || '';
  if (DEMO) return demoPost(body);
  var queueable = body.action === 'addService' || body.action === 'addUsage';
  if (queueable) body.clientId = body.clientId || L.uid('c');
  try {
    var r = await api('POST', body);
    if (r.error === 'TEAM_CODE' && await askTeam()) r = await api('POST', body);
    return r;
  } catch (e) {
    if (queueable) { var q = queue(); q.push({ body: body, at: nowISO() }); ls('mt_queue', q); online = false; return { ok: true, queued: true }; }
    return { ok: false, error: 'No connection. Try again when you are online.' };
  }
}

/* ---------- chrome (header, badges) ---------- */
function chrome() {
  var title = (raw && raw.settings && raw.settings.AppTitle) || CFG.TITLE || 'Maintenance Tracker';
  $('#title').textContent = title; document.title = title;
  var q = queue().length;
  $('#status').innerHTML = DEMO ? '<span class="dot demo"></span>Demo mode' : online ? '<span class="dot"></span>Live' + (q ? ' · ' + q + ' pending' : '') : '<span class="dot off"></span>Offline' + (q ? ' · ' + q + ' pending' : '');
  var od = COMP.filter(function (m) { return m.status === 'Overdue'; }).length;
  $('#odBadge').textContent = od || '';
}

/* ---------- pages ---------- */
function pageHome() {
  var a = K.all, o = '<div class="grid4">' +
    '<div class="kpi"><div class="v ' + hitCls(a.hit.rate) + '">' + pct(a.hit.rate) + '</div><div class="l">Service hit rate (' + K.months + ' mo)</div></div>' +
    '<a class="kpi" href="#/overdue"><div class="v c-red">' + a.overdue + '</div><div class="l">Overdue</div></a>' +
    '<div class="kpi"><div class="v c-amber">' + a.dueSoon + '</div><div class="l">Due soon</div></div>' +
    '<div class="kpi"><div class="v c-cyan">' + a.machines + '</div><div class="l">Machines</div></div></div>';
  o += '<h2>Printing &amp; Finishing</h2>';
  Object.keys(K.byProcess).forEach(function (p) {
    var k = K.byProcess[p]; if (!k.machines) return;
    var t = k.machines || 1;
    o += '<details class="card"><summary><div class="row"><b>' + h(p) + '</b><span><span class="' + hitCls(k.hit.rate) + '"><b>' + pct(k.hit.rate) + '</b></span> <span class="muted small">hit rate</span></span></div>' +
      '<div class="bar"><span style="width:' + k.overdue / t * 100 + '%;background:var(--red)"></span><span style="width:' + k.dueSoon / t * 100 + '%;background:var(--amber)"></span><span style="width:' + k.ok / t * 100 + '%;background:var(--green)"></span><span style="width:' + k.noData / t * 100 + '%;background:var(--line)"></span></div>' +
      '<div class="small muted">' + k.machines + ' machines · <span class="c-red">' + k.overdue + ' overdue</span> · <span class="c-amber">' + k.dueSoon + ' due soon</span> · <span class="c-green">' + k.ok + ' ok</span> · tap for machine types</div></summary><div class="types">' +
      k.types.map(function (x) { return '<div class="row"><span>' + h(x.type) + ' <span class="muted small">(' + x.machines + ')</span></span><span class="small"><span class="c-red">' + x.overdue + '</span> / <span class="c-amber">' + x.dueSoon + '</span> / <b class="' + hitCls(x.hit.rate) + '">' + pct(x.hit.rate) + '</b></span></div>'; }).join('') +
      '<div class="small muted" style="margin-top:6px">overdue / due soon / hit rate</div></div></details>';
  });
  o += '<h2>Hit rate by month</h2>' + hitTable();
  var nx = COMP.filter(function (m) { return m.status === 'DueSoon' || (m.status === 'OK' && m.nextDate); }).sort(function (x, y) { return x.nextDate < y.nextDate ? -1 : 1; }).slice(0, 6);
  o += '<h2>Up next</h2>' + (nx.length ? nx.map(function (m) { return machineCard(m); }).join('') : '<div class="empty">Nothing scheduled yet.</div>');
  var rc = S.services.slice().sort(function (x, y) { return x.ServiceDate < y.ServiceDate ? 1 : x.ServiceDate > y.ServiceDate ? -1 : (x.EnteredAt < y.EnteredAt ? 1 : -1); }).slice(0, 6);
  var mm = {}; S.machines.forEach(function (m) { mm[m.AssetCode] = m; });
  o += '<h2>Recent services</h2>' + (rc.length ? rc.map(function (s) { var m = mm[s.AssetCode] || {}; return '<a class="card item" href="#/machine/' + encodeURIComponent(s.AssetCode) + '"><div class="row"><div class="t">' + h(s.AssetCode) + ' · ' + h(m.Name || '') + '</div><span class="pill ' + (s.OnTime ? 'p-OK' : 'p-Overdue') + '">' + (s.OnTime ? 'On time' : (s.DaysLate ? s.DaysLate + ' d late' : 'Late')) + '</span></div><div class="s">' + fd(s.ServiceDate) + ' · ' + h(s.Mechanic) + (s.Remarks ? ' · ' + h(s.Remarks) : '') + '</div></a>'; }).join('') : '<div class="empty">No services recorded yet.</div>');
  return o;
}
function hitCell(x) { if (!x || x.rate === null) return '<td class="hv muted">–</td>'; return '<td class="hv"><b class="' + hitCls(x.rate) + '">' + pct(x.rate) + '</b><div class="hb"><span class="' + (x.rate >= 0.9 ? 'bg-g' : x.rate >= 0.7 ? 'bg-a' : 'bg-r') + '" style="width:' + Math.round(x.rate * 100) + '%"></span></div><span class="small muted">' + x.onTime + '/' + (x.done + x.missed) + '</span></td>'; }
function hitTable() {
  var procs = L.PROCESSES.filter(function (p) { return K.byProcess[p] && K.byProcess[p].machines; });
  var o = '<div class="card" style="padding:6px 8px"><table class="hit"><thead><tr><th></th><th>All</th>' + procs.map(function (p) { return '<th>' + h(p) + '</th>'; }).join('') + '</tr></thead><tbody>';
  MH.slice().reverse().forEach(function (r) { o += '<tr><td class="hm">' + h(r.label) + '</td>' + hitCell(r.all) + procs.map(function (p) { return hitCell(r.byProcess[p]); }).join('') + '</tr>'; });
  return o + '</tbody></table><div class="small muted" style="padding:4px 6px">on time ÷ (services done + machines whose due date fell in that month and are still overdue)</div></div>';
}
function procChips(cur, act) { return '<div class="chips">' + ['All'].concat(L.PROCESSES).map(function (p) { return '<button class="chip' + (cur === p ? ' on' : '') + '" data-act="' + act + '" data-v="' + p + '">' + p + '</button>'; }).join('') + '</div>'; }
function pageOverdue() {
  var list = COMP.filter(function (m) { return m.status === 'Overdue' && (ovProc === 'All' || m.Process === ovProc); });
  return '<h2>Overdue machines (' + list.length + ')</h2>' + procChips(ovProc, 'ovproc') +
    (list.length ? list.map(function (m) { return machineCard(m, '<div class="row" style="margin-top:8px"><span class="small muted">Last service: ' + fd(m.lastServiceDate) + '</span><button class="btn sm" data-act="svc" data-code="' + h(m.AssetCode) + '">Service done</button></div>'); }).join('') : '<div class="empty">🎉 No overdue machines.</div>');
}
function pageMap() {
  var yrs = {}; yrs[TODAY.slice(0, 4)] = 1; S.services.forEach(function (s) { yrs[s.ServiceDate.slice(0, 4)] = 1; }); yrs[+TODAY.slice(0, 4) + 1] = 1;
  var comp = COMP.filter(function (m) { return mapProc === 'All' || m.Process === mapProc; }).slice().sort(function (a, b) { return L.cmpStr(a.Process, b.Process) || L.cmpStr(a.Type, b.Type) || L.cmpStr(a.AssetCode, b.AssetCode); });
  var rows = L.mapRows(comp, S.services, mapYear, TODAY), curM = mapYear === TODAY.slice(0, 4) ? +TODAY.slice(5, 7) - 1 : -1, last = '';
  var o = '<div class="row"><h2 style="margin:4px 0">Service map</h2><select id="mapYear" style="width:auto">' + Object.keys(yrs).sort().map(function (y) { return '<option' + (y === mapYear ? ' selected' : '') + '>' + y + '</option>'; }).join('') + '</select></div>' + procChips(mapProc, 'mapproc') +
    '<div class="legend"><span><span class="cell g">12</span> done on time</span><span><span class="cell r">12</span> done late</span><span><span class="cell pl">12</span> planned</span><span><span class="cell od">!</span> overdue</span></div>' +
    '<div class="mapwrap"><table class="map"><thead><tr><th class="m">Machine</th>' + MON.map(function (m, i) { return '<th' + (i === curM ? ' class="now"' : '') + '>' + m + '</th>'; }).join('') + '</tr></thead><tbody>';
  rows.forEach(function (r) {
    var g = r.machine.Process + ' · ' + r.machine.Type;
    if (g !== last) { o += '<tr class="grp"><td colspan="13"><span class="gl">' + h(g) + '</span></td></tr>'; last = g; }
    o += '<tr><td class="m" title="' + h(r.machine.Name) + '"><a href="#/machine/' + encodeURIComponent(r.machine.AssetCode) + '">' + h(r.machine.Name) + '</a></td>';
    r.months.forEach(function (c, i) {
      var inner = c.services.map(function (s) { return '<span class="cell ' + (s.onTime ? 'g' : 'r') + '">' + s.day + '</span>'; }).join('');
      if (c.planned) inner += c.planned.state === 'overdue' ? '<span class="cell od">!</span>' : '<span class="cell pl">' + (c.planned.est ? '~' : '') + +c.planned.date.slice(8) + '</span>';
      o += '<td class="c' + (i === curM ? ' now' : '') + '" data-act="mapcell" data-code="' + h(r.machine.AssetCode) + '" data-m="' + i + '">' + inner + '</td>';
    });
    o += '</tr>';
  });
  return o + '</tbody></table></div>' + (rows.length ? '' : '<div class="empty">No machines.</div>') + '<p class="small muted">Tap a month cell to record a service date for that machine. Green = on or before the due date, red = late.</p>';
}
function pageMachines() {
  var q = mList.q.toLowerCase();
  var list = COMP.filter(function (m) { return (mList.proc === 'All' || m.Process === mList.proc) && (mList.st === 'All' || m.status === mList.st) && (!q || (m.AssetCode + ' ' + m.Name + ' ' + m.Type).toLowerCase().indexOf(q) >= 0); });
  list = list.slice().sort(function (a, b) { return L.cmpStr(a.Process, b.Process) || L.cmpStr(a.Type, b.Type) || L.cmpStr(a.AssetCode, b.AssetCode); });
  var o = '<input class="search" id="mq" type="search" placeholder="Search code, name or type" value="' + h(mList.q) + '">' + procChips(mList.proc, 'mproc') +
    '<div class="chips">' + ['All', 'Overdue', 'DueSoon', 'OK'].map(function (s) { return '<button class="chip' + (mList.st === s ? ' on' : '') + '" data-act="mst" data-v="' + s + '">' + (s === 'DueSoon' ? 'Due soon' : s) + '</button>'; }).join('') + '</div>';
  var last = '';
  list.forEach(function (m) { var g = m.Process + ' · ' + m.Type; if (g !== last) { o += '<h2>' + h(g) + '</h2>'; last = g; } o += machineCard(m); });
  return o + (list.length ? '' : '<div class="empty">No machines match.</div>');
}
function pageMachine(code) {
  var m = COMP.filter(function (x) { return x.AssetCode === code; })[0];
  var raw0 = S.machines.filter(function (x) { return x.AssetCode === code; })[0];
  if (!raw0) return '<div class="empty">Machine not found.<br><a class="btn sec" style="display:inline-block;margin-top:10px" href="#/machines">Back</a></div>';
  if (!m) return '<div class="card"><b>' + h(raw0.AssetCode) + ' · ' + h(raw0.Name) + '</b><div class="muted">This machine is inactive.</div>' + adminBtn(raw0) + '</div>';
  var adm = !!ss('mt_pin'), u = m.UsageUnit || 'units';
  var svcs = S.services.filter(function (s) { return s.AssetCode === code; }).sort(function (a, b) { return a.ServiceDate < b.ServiceDate ? 1 : a.ServiceDate > b.ServiceDate ? -1 : 0; });
  var uses = S.usage.filter(function (s) { return s.AssetCode === code; }).sort(function (a, b) { return a.Date < b.Date ? 1 : -1; });
  var o = '<a class="small muted" href="#/machines">‹ Machines</a><div class="card" style="margin-top:8px"><div class="row"><div><div class="t" style="font-size:18px;font-weight:700">' + h(m.AssetCode) + '</div><div>' + h(m.Name) + '</div><div class="s small muted">' + h(m.Process) + ' · ' + h(m.Type) + (m.Location ? ' · ' + h(m.Location) : '') + '</div></div>' + pill(m.status) + '</div>' +
    '<div class="muted" style="margin-top:8px">' + h(statusLine(m)) + '</div>' +
    '<div class="row" style="margin-top:12px;justify-content:flex-start"><button class="btn" data-act="svc" data-code="' + h(code) + '">Service done</button>' + (m.Mode !== 'Calendar' ? '<button class="btn sec" data-act="usage" data-code="' + h(code) + '">Add usage</button>' : '') + '</div></div>';
  o += '<h2>Schedule</h2><div class="card kv"><span class="k">Rule</span><span>' + (m.Mode === 'Calendar' ? 'Every ' + calText(m) : m.Mode === 'Usage' ? 'Every ' + num(m.IntervalUsage) + ' ' + h(u) : 'Every ' + calText(m) + ' or ' + num(m.IntervalUsage) + ' ' + h(u)) + '</span>' +
    '<span class="k">Last service</span><span>' + fd(m.lastServiceDate) + '</span>' + (m.dueDate ? '<span class="k">Due date</span><span>' + fd(m.dueDate) + '</span>' : '') +
    (m.usageSince !== null ? '<span class="k">Used since service</span><span>' + num(m.usageSince) + ' ' + h(u) + '</span><span class="k">Latest reading</span><span>' + num(m.latestReading) + ' (' + fd(m.latestReadingDate) + ')</span>' : '') + (m.etaDate ? '<span class="k">Estimated due</span><span>' + fd(m.etaDate) + '</span>' : '') + '</div>';
  o += '<h2>Service history (' + svcs.length + ')</h2><div class="card">' + (svcs.length ? svcs.map(function (s) { return '<div class="hist"><div class="row"><b>' + fd(s.ServiceDate) + '</b><span class="pill ' + (s.OnTime ? 'p-OK' : 'p-Overdue') + '">' + (s.OnTime ? 'On time' : (s.DaysLate ? s.DaysLate + ' d late' : 'Late')) + '</span></div><div class="muted small">' + h(s.Mechanic) + (s.UsageReading !== null && s.UsageReading !== undefined ? ' · reading ' + num(s.UsageReading) : '') + (s.DelayReason ? ' · ' + h(s.DelayReason) : '') + '</div>' + (s.Remarks ? '<div class="small">' + h(s.Remarks) + '</div>' : '') + (adm && s.ServiceID ? '<button class="btn sm red" style="margin-top:6px" data-act="delsvc" data-id="' + h(s.ServiceID) + '">Delete</button>' : '') + '</div>'; }).join('') : '<div class="muted">No services yet.</div>') + '</div>';
  if (m.Mode !== 'Calendar') o += '<h2>Usage readings</h2><div class="card">' + (uses.length ? uses.slice(0, 10).map(function (s) { return '<div class="hist row"><span>' + fd(s.Date) + ' · <b>' + num(s.Reading) + '</b> ' + h(u) + '</span><span class="muted small">' + h(s.Mechanic) + (adm && s.UsageID ? ' <button class="btn sm red" data-act="deluse" data-id="' + h(s.UsageID) + '">✕</button>' : '') + '</span></div>'; }).join('') : '<div class="muted">No readings yet.</div>') + '</div>';
  return o + adminBtn(raw0);
}
function calText(m) { return m.IntervalMonths > 0 ? m.IntervalMonths + ' month' + (m.IntervalMonths === 1 ? '' : 's') : m.IntervalDays + ' days'; }
function adminBtn(m) { return ss('mt_pin') ? '<button class="btn sec full" data-act="editmachine" data-code="' + h(m.AssetCode) + '">Edit machine rules (admin)</button>' : ''; }
function pageMore() {
  var adm = !!ss('mt_pin'), q = queue().length;
  var o = '<h2>Share &amp; save</h2><div class="menu"><button class="mi" data-act="export"><span>Export to Excel</span><span>⬇</span></button>' + (navigator.canShare ? '<button class="mi" data-act="share"><span>Share Excel file</span><span>↗</span></button>' : '') + '</div>';
  o += '<h2>Backups</h2><div class="card">' + ((raw.backups || []).length ? raw.backups.slice().reverse().slice(0, 8).map(function (b) { return '<div class="hist row"><span>' + h(String(b.When).replace('T', ' ').slice(0, 16)) + ' <span class="muted small">' + h(b.Type) + '</span></span>' + (b.Link ? '<a class="c-cyan small" target="_blank" rel="noopener" href="' + h(b.Link) + '">open</a>' : '') + '</div>'; }).join('') : '<div class="muted">No backups yet. A backup is made automatically on the 1st of each month.</div>') + (adm ? '<button class="btn full" data-act="backupnow">Back up now</button>' : '') + '</div>';
  if (q) o += '<div class="card"><b>' + q + ' entr' + (q === 1 ? 'y' : 'ies') + ' waiting to send</b><div class="muted small">They will be sent automatically when you are online.</div><button class="btn sm" style="margin-top:8px" data-act="flush">Send now</button></div>';
  o += '<h2>Admin</h2>';
  if (!adm) o += '<div class="card"><div class="muted small">Only the admin can change machines, schedule rules and settings.</div><button class="btn full" data-act="unlock">Unlock admin</button></div>';
  else {
    o += '<div class="menu"><button class="mi" data-act="newmachine"><span>Add a machine</span><span>＋</span></button><button class="mi" data-act="mechanics"><span>Mechanics</span><span>›</span></button><button class="mi" data-act="settings"><span>Settings &amp; monthly e-mail</span><span>›</span></button><button class="mi" data-act="changepin"><span>Change admin PIN</span><span>›</span></button><button class="mi" data-act="lock"><span>Lock admin</span><span>🔒</span></button></div>';
  }
  o += '<h2>About</h2><div class="card small muted">' + (DEMO ? 'Demo mode: sample data stored only on this device. Set API_URL in config.js to connect your Google Sheet. Demo admin PIN: 1234.<br><button class="btn sm sec" style="margin-top:8px" data-act="resetdemo">Reset demo data</button>' : 'Connected to your Google Sheet.') + '<br>Install: in Chrome use ⋮ → <i>Add to Home screen</i>; on iPhone use Share → <i>Add to Home Screen</i>.</div>';
  return o;
}

/* ---------- routing / render ---------- */
function route() { var p = (location.hash || '#/home').slice(2).split('/'); return { name: p[0] || 'home', arg: decodeURIComponent(p.slice(1).join('/')) }; }
function render() {
  if (!S) return;
  var r = route(), v = $('#view'), x = window.scrollY;
  var pages = { home: pageHome, overdue: pageOverdue, map: pageMap, machines: pageMachines, more: pageMore };
  v.innerHTML = r.name === 'machine' ? pageMachine(r.arg) : (pages[r.name] || pageHome)();
  document.querySelectorAll('#tabs a').forEach(function (a) { a.classList.toggle('on', a.dataset.t === (r.name === 'machine' ? 'machines' : r.name)); });
  $('#fab').hidden = r.name === 'more';
  chrome();
  if (r.name === 'map') { var w = document.querySelector('.mapwrap'); if (w && mapYear === TODAY.slice(0, 4)) w.scrollLeft = Math.max(0, (+TODAY.slice(5, 7) - 3) * 44); }
  else window.scrollTo(0, x);
}

/* ---------- bottom sheet ---------- */
function openSheet(html) { $('#sheetBox').innerHTML = html; $('#sheet').hidden = false; }
function closeSheet() { $('#sheet').hidden = true; $('#sheetBox').innerHTML = ''; }
function machineOptions() { return COMP.map(function (m) { return '<option value="' + h(m.AssetCode + ' · ' + m.Name) + '">'; }).join(''); }
function mechOptions() { var cur = ls('mt_mech') || ''; return '<option value="">Select your name</option>' + S.mechanics.filter(function (m) { return m.Active; }).map(function (m) { return '<option' + (m.Name === cur ? ' selected' : '') + '>' + h(m.Name) + '</option>'; }).join(''); }
function codeFromInput(v) { v = String(v || '').trim(); var c = COMP.filter(function (m) { return m.AssetCode === v || (m.AssetCode + ' · ' + m.Name) === v || m.AssetCode.toLowerCase() === v.toLowerCase(); })[0]; return c || null; }
function openAdd(o) {
  o = o || {}; var kind = o.kind || 'svc', m = o.code ? COMP.filter(function (x) { return x.AssetCode === o.code; })[0] : null;
  openSheet('<h3>Record</h3><div class="seg"><button data-act="addkind" data-v="svc" class="' + (kind === 'svc' ? 'on' : '') + '">Service done</button><button data-act="addkind" data-v="usage" class="' + (kind === 'usage' ? 'on' : '') + '">Usage reading</button></div>' +
    '<label>Machine</label><input id="fMachine" list="mlist" placeholder="Type or pick a machine" value="' + (m ? h(m.AssetCode + ' · ' + m.Name) : '') + '" autocomplete="off"><datalist id="mlist">' + machineOptions() + '</datalist>' +
    '<div id="fInfo" class="small muted" style="margin-top:4px"></div>' +
    '<label>Date</label><input id="fDate" type="date" max="' + TODAY + '" value="' + (o.date || TODAY) + '">' +
    '<label>Mechanic</label><select id="fMech">' + mechOptions() + '</select>' +
    '<div id="fReadWrap"><label id="fReadLbl">Usage reading</label><input id="fRead" type="number" inputmode="decimal" min="0" step="any"></div>' +
    '<div id="fReasonWrap"><label>Reason for delay (optional)</label><select id="fReason"><option value="">–</option>' + L.DELAY_REASONS.map(function (r) { return '<option>' + h(r) + '</option>'; }).join('') + '</select></div>' +
    '<div id="fRemWrap"><label>Remarks (optional) – spare parts used, downtime, notes</label><textarea id="fRem" maxlength="500"></textarea></div>' +
    '<div id="fErr" class="err" hidden></div><button class="btn full" id="fSave" data-act="addsave" data-kind="' + kind + '">Save</button><button class="btn sec full" data-act="close">Cancel</button>');
  refreshAdd();
}
function refreshAdd() {
  var b = $('#fSave'); if (!b) return; var kind = b.dataset.kind, m = codeFromInput($('#fMachine').value), date = $('#fDate').value, info = '';
  var needRead = m && m.Mode !== 'Calendar'; var late = false;
  if (m) {
    info = statusLine(m) + (m.dueDate ? ' · due ' + fd(m.dueDate) : '');
    late = (m.dueDate && date > L.addDays(m.dueDate, L.cfg(S.settings).graceDays)) || m.usageStatus === 'Overdue';
    $('#fReadLbl').textContent = (kind === 'usage' ? 'Counter reading' : 'Usage reading now') + ' (' + (m.UsageUnit || 'units') + ')' + (m.latestReading !== null ? ' – last ' + num(m.latestReading) : '') + (kind === 'svc' ? ' – optional' : '');
  }
  $('#fInfo').textContent = info;
  $('#fReadWrap').hidden = kind === 'svc' ? !needRead : false;
  $('#fReasonWrap').hidden = !(kind === 'svc' && late); $('#fRemWrap').hidden = kind !== 'svc';
}
async function saveAdd() {
  var b = $('#fSave'), kind = b.dataset.kind, m = codeFromInput($('#fMachine').value), err = $('#fErr');
  function bad(t) { err.textContent = t; err.hidden = false; }
  if (!m) return bad('Pick a machine from the list.');
  var mech = $('#fMech').value; if (!mech) return bad('Select your name.');
  var body = kind === 'svc' ? { action: 'addService', assetCode: m.AssetCode, serviceDate: $('#fDate').value, mechanic: mech, usageReading: $('#fRead').value, delayReason: $('#fReasonWrap').hidden ? '' : $('#fReason').value, remarks: $('#fRem').value } : { action: 'addUsage', assetCode: m.AssetCode, date: $('#fDate').value, reading: $('#fRead').value, mechanic: mech };
  b.disabled = true; b.textContent = 'Saving…';
  var r = await send(body);
  if (!r.ok) { b.disabled = false; b.textContent = 'Save'; return bad(r.error || 'Could not save.'); }
  ls('mt_mech', mech); closeSheet();
  toast(r.queued ? 'Saved on this device – will send when online' : r.duplicate ? 'Already saved' : 'Saved ✓', 'ok');
  if (r.queued) { recompute(); chrome(); render(); } else { await load(true); render(); }
}

/* ---------- admin sheets ---------- */
function unlock() { openSheet('<h3>Admin PIN</h3><label>Enter the admin PIN</label><input id="aPin" type="password" inputmode="numeric" autocomplete="off"><div id="aErr" class="err" hidden></div><button class="btn full" data-act="unlocksave">Unlock</button><button class="btn sec full" data-act="close">Cancel</button>'); }
async function unlockSave() { var p = $('#aPin').value; ss('mt_pin', p); var r = await send({ action: 'adminCheck' }, true); if (r.ok) { closeSheet(); toast('Admin unlocked', 'ok'); render(); } else { ss('mt_pin', null); var e = $('#aErr'); e.textContent = r.error || 'Wrong PIN'; e.hidden = false; } }
function machineForm(code) {
  var m = code ? S.machines.filter(function (x) { return x.AssetCode === code; })[0] : { Process: 'Printing', Mode: 'Calendar', Active: true }, isNew = !code;
  var types = {}; S.machines.forEach(function (x) { types[x.Type] = 1; });
  function f(id, lbl, v, extra) { return '<label>' + lbl + '</label><input id="' + id + '" value="' + h(v === null || v === undefined ? '' : v) + '" ' + (extra || '') + '>'; }
  openSheet('<h3>' + (isNew ? 'Add machine' : 'Edit machine') + '</h3>' + f('mCode', 'Asset code', m.AssetCode, isNew ? '' : 'disabled') + f('mName', 'Name', m.Name) +
    f('mType', 'Machine type', m.Type, 'list="tlist"') + '<datalist id="tlist">' + Object.keys(types).map(function (t) { return '<option value="' + h(t) + '">'; }).join('') + '</datalist>' +
    '<label>Process</label><select id="mProc">' + L.PROCESSES.map(function (p) { return '<option' + (m.Process === p ? ' selected' : '') + '>' + p + '</option>'; }).join('') + '</select>' + f('mLoc', 'Location / line (optional)', m.Location) +
    '<label>Schedule depends on</label><select id="mMode">' + [['Calendar', 'Calendar (days since last service)'], ['Usage', 'Usage (production / counter)'], ['Both', 'Both – whichever comes first']].map(function (x) { return '<option value="' + x[0] + '"' + (m.Mode === x[0] ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') + '</select>' +
    '<div id="mDaysW">' + f('mMonths', 'Service every (months)', m.IntervalMonths, 'type="number" min="1"') + f('mDays', 'or every (days) – only if not in months', m.IntervalDays, 'type="number" min="1"') + '</div><div id="mUseW">' + f('mUse', 'Service every (usage units)', m.IntervalUsage, 'type="number" min="1"') + f('mUnit', 'Usage unit (hours, meters, pcs…)', m.UsageUnit) + f('mBaseU', 'Counter reading at start (optional)', m.BaselineUsage, 'type="number"') + '</div>' +
    f('mBase', 'Last service before using this app (optional)', m.BaselineDate, 'type="date"') + '<label>Notes (optional)</label><textarea id="mNotes">' + h(m.Notes || '') + '</textarea>' +
    (isNew ? '' : '<label><input type="checkbox" id="mActive" style="width:auto;margin-right:8px"' + (m.Active ? ' checked' : '') + '>Active</label>') +
    '<div id="fErr" class="err" hidden></div><button class="btn full" data-act="savemachine" data-new="' + (isNew ? 1 : 0) + '" data-code="' + h(code || '') + '">Save</button><button class="btn sec full" data-act="close">Cancel</button>');
  machineModeUi();
}
function machineModeUi() { var m = $('#mMode').value; $('#mDaysW').hidden = m === 'Usage'; $('#mUseW').hidden = m === 'Calendar'; }
async function saveMachine(btn) {
  var isNew = btn.dataset.new === '1', m = { AssetCode: isNew ? $('#mCode').value : btn.dataset.code, Name: $('#mName').value, Type: $('#mType').value, Process: $('#mProc').value, Location: $('#mLoc').value, Mode: $('#mMode').value, IntervalMonths: $('#mMonths').value, IntervalDays: $('#mDays').value, IntervalUsage: $('#mUse').value, UsageUnit: $('#mUnit').value, BaselineUsage: $('#mBaseU').value, BaselineDate: $('#mBase').value, Notes: $('#mNotes').value, Active: isNew ? true : $('#mActive').checked };
  var r = await send({ action: 'saveMachine', isNew: isNew, machine: m }, true);
  if (!r.ok) { var e = $('#fErr'); e.textContent = r.error; e.hidden = false; return; }
  closeSheet(); toast('Machine saved', 'ok'); await load(true); render();
}
function mechanicsSheet() {
  openSheet('<h3>Mechanics</h3>' + S.mechanics.map(function (m) { return '<div class="hist row"><span>' + h(m.Name) + ' <span class="muted small">EPF ' + h(m.EPF) + '</span></span><button class="btn sm sec" data-act="togmech" data-name="' + h(m.Name) + '" data-epf="' + h(m.EPF) + '" data-on="' + (m.Active ? 1 : 0) + '">' + (m.Active ? 'Active' : 'Inactive') + '</button></div>'; }).join('') +
    '<label>Add mechanic – name</label><input id="nName"><label>EPF no.</label><input id="nEpf"><div id="fErr" class="err" hidden></div><button class="btn full" data-act="addmech">Add mechanic</button><button class="btn sec full" data-act="close">Close</button>');
}
async function settingsSheet() {
  var r = await send({ action: 'adminSettings' }, true), s = r.settings || raw.settings || {};
  function f(id, lbl, v, t) { return '<label>' + lbl + '</label><input id="' + id + '" ' + (t || '') + ' value="' + h(v === undefined ? '' : v) + '">'; }
  openSheet('<h3>Settings</h3>' + f('sTitle', 'App title', s.AppTitle) + f('sSoon', '“Due soon” warning (days)', s.DueSoonDays, 'type="number"') + f('sGrace', 'Grace days after due date', s.GraceDays, 'type="number"') + f('sPct', 'Usage warning (% of interval left)', s.UsageWarnPct, 'type="number"') + f('sHit', 'Hit-rate period (months)', s.HitRateMonths, 'type="number"') + f('sMail', 'Supervisor e-mail (monthly report)', s.SupervisorEmail, 'type="email"') +
    '<div id="fErr" class="err" hidden></div><button class="btn full" data-act="savesettings">Save settings</button><button class="btn sec full" data-act="sendreport">Send last month’s report now</button><button class="btn sec full" data-act="close">Close</button>');
}
async function saveSettings() {
  var s = { AppTitle: $('#sTitle').value, DueSoonDays: $('#sSoon').value, GraceDays: $('#sGrace').value, UsageWarnPct: $('#sPct').value, HitRateMonths: $('#sHit').value, SupervisorEmail: $('#sMail').value };
  Object.keys(s).forEach(function (k) { if (s[k] === '') delete s[k]; });
  var r = await send({ action: 'saveSettings', settings: s }, true); if (!r.ok) { var e = $('#fErr'); e.textContent = r.error; e.hidden = false; return; }
  closeSheet(); toast('Settings saved', 'ok'); await load(true); render();
}

/* ---------- export ---------- */
function buildXlsx() {
  var u = function (m) { return m.UsageUnit || ''; };
  var status = [['Asset code', 'Name', 'Type', 'Process', 'Location', 'Schedule', 'Every (months)', 'Every (days)', 'Every (usage)', 'Unit', 'Status', 'Last service', 'Due date', 'Days overdue', 'Used since service', 'Latest reading', 'Estimated due']].concat(COMP.map(function (m) { return [m.AssetCode, m.Name, m.Type, m.Process, m.Location, m.Mode, m.IntervalMonths || '', m.IntervalDays || '', m.IntervalUsage || '', u(m), m.status, m.lastServiceDate, m.dueDate, m.daysOverdue || '', m.usageSince === null ? '' : m.usageSince, m.latestReading === null ? '' : m.latestReading, m.etaDate]; }));
  var od = [status[0]].concat(status.slice(1).filter(function (r) { return r[9] === 'Overdue'; }));
  var kp = [['Process', 'Machine type', 'Machines', 'Overdue', 'Due soon', 'OK', 'Hit rate %']];
  Object.keys(K.byProcess).forEach(function (p) { var k = K.byProcess[p]; kp.push([p, '(all types)', k.machines, k.overdue, k.dueSoon, k.ok, k.hit.rate === null ? '' : Math.round(k.hit.rate * 100)]); k.types.forEach(function (t) { kp.push([p, t.type, t.machines, t.overdue, t.dueSoon, t.ok, t.hit.rate === null ? '' : Math.round(t.hit.rate * 100)]); }); });
  var mm = {}; S.machines.forEach(function (m) { mm[m.AssetCode] = m; });
  var sv = [['Service date', 'Asset code', 'Machine', 'Type', 'Process', 'Due date', 'On time', 'Days late', 'Usage reading', 'Mechanic', 'EPF', 'Delay reason', 'Remarks']].concat(S.services.slice().sort(function (a, b) { return a.ServiceDate < b.ServiceDate ? 1 : -1; }).map(function (s) { var m = mm[s.AssetCode] || {}; return [s.ServiceDate, s.AssetCode, m.Name || '', m.Type || '', m.Process || '', s.DueDate, s.OnTime ? 'Yes' : 'No', s.DaysLate || 0, s.UsageReading === null || s.UsageReading === undefined ? '' : s.UsageReading, s.Mechanic, s.EPF, s.DelayReason, s.Remarks]; }));
  var us = [['Date', 'Asset code', 'Machine', 'Reading', 'Mechanic']].concat(S.usage.slice().sort(function (a, b) { return a.Date < b.Date ? 1 : -1; }).map(function (x) { return [x.Date, x.AssetCode, (mm[x.AssetCode] || {}).Name || '', x.Reading, x.Mechanic]; }));
  var hr = [['Month', 'All %', 'All on time', 'All total'].concat(Object.keys(K.byProcess).filter(function (p) { return K.byProcess[p].machines; }).reduce(function (a, p) { return a.concat([p + ' %', p + ' on time', p + ' total']); }, []))];
  MH.forEach(function (r) { var row = [r.label, r.all.rate === null ? '' : Math.round(r.all.rate * 100), r.all.onTime, r.all.done + r.all.missed]; Object.keys(K.byProcess).filter(function (p) { return K.byProcess[p].machines; }).forEach(function (p) { var x = r.byProcess[p]; row.push(x.rate === null ? '' : Math.round(x.rate * 100), x.onTime, x.done + x.missed); }); hr.push(row); });
  return XlsxLite.build([{ name: 'Machine status', rows: status }, { name: 'Overdue', rows: od }, { name: 'KPIs', rows: kp }, { name: 'Hit rate by month', rows: hr }, { name: 'Service history', rows: sv }, { name: 'Usage readings', rows: us }]);
}
function exportXlsx(share) {
  var blob = buildXlsx(), name = 'Maintenance_' + TODAY + '.xlsx';
  if (share && navigator.canShare) { var f = new File([blob], name, { type: blob.type }); if (navigator.canShare({ files: [f] })) { navigator.share({ files: [f], title: name }).catch(function () {}); return; } }
  var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1500); toast('Excel file saved', 'ok');
}
window.__test = { buildXlsx: function () { return buildXlsx(); } };

/* ---------- events ---------- */
document.addEventListener('click', async function (e) {
  if (e.target.classList.contains('sheet-bg')) return closeSheet();
  var t = e.target.closest('[data-act]'); if (!t) return;
  e.preventDefault();
  var a = t.dataset.act, d = t.dataset;
  var simple = { ovproc: function () { ovProc = d.v; render(); }, mapproc: function () { mapProc = d.v; render(); }, mproc: function () { mList.proc = d.v; render(); }, mst: function () { mList.st = d.v; render(); },
    svc: function () { openAdd({ code: d.code, kind: 'svc' }); }, usage: function () { openAdd({ code: d.code, kind: 'usage' }); },
    mapcell: function () { var mi = +d.m, y = +mapYear, dt; var curY = TODAY.slice(0, 4) === mapYear, curM = +TODAY.slice(5, 7) - 1; if (curY && mi === curM) dt = TODAY; else if (mapYear + '' < TODAY.slice(0, 4) || (curY && mi < curM)) dt = mapYear + '-' + ('0' + (mi + 1)).slice(-2) + '-' + ('0' + new Date(y, mi + 1, 0).getDate()).slice(-2); else dt = TODAY; openAdd({ code: d.code, kind: 'svc', date: dt }); },
    close: closeSheet, addkind: function () { var m = $('#fMachine').value, dt = $('#fDate').value, me = $('#fMech').value; openAdd({ kind: d.v, date: dt }); $('#fMachine').value = m; $('#fMech').value = me; refreshAdd(); },
    addsave: saveAdd, unlock: unlock, unlocksave: unlockSave, lock: function () { ss('mt_pin', null); render(); }, export: function () { exportXlsx(false); }, share: function () { exportXlsx(true); },
    newmachine: function () { machineForm(null); }, editmachine: function () { machineForm(d.code); }, savemachine: function () { saveMachine(t); }, mechanics: mechanicsSheet, settings: settingsSheet, savesettings: saveSettings,
    flush: function () { flush(); }, resetdemo: function () { if (confirm('Reset all demo data?')) { ls('mt_demo', null); load().then(render); } }
  };
  if (simple[a]) return simple[a]();
  if (a === 'togmech') { var r = await send({ action: 'saveMechanic', name: d.name, epf: d.epf, active: d.on !== '1' }, true); await load(true); mechanicsSheet(); return r.ok || toast(r.error, 'err'); }
  if (a === 'addmech') { var nm = $('#nName').value.trim(); if (!nm) return; var r2 = await send({ action: 'saveMechanic', name: nm, epf: $('#nEpf').value.trim() }, true); if (!r2.ok) { var e2 = $('#fErr'); e2.textContent = r2.error; e2.hidden = false; return; } await load(true); mechanicsSheet(); return; }
  if (a === 'delsvc' || a === 'deluse') { if (!confirm('Delete this entry?')) return; var r3 = await send(a === 'delsvc' ? { action: 'deleteService', id: d.id } : { action: 'deleteUsage', id: d.id }, true); if (r3.ok) { await load(true); render(); toast('Deleted', 'ok'); } else toast(r3.error, 'err'); return; }
  if (a === 'backupnow') { t.disabled = true; var r4 = await send({ action: 'backupNow' }, true); t.disabled = false; toast(r4.ok ? 'Backup saved' : r4.error, r4.ok ? 'ok' : 'err'); await load(true); render(); return; }
  if (a === 'sendreport') { t.disabled = true; var r5 = await send({ action: 'sendReportNow' }, true); t.disabled = false; toast(r5.ok ? (r5.demo ? 'Demo mode: no e-mail sent' : 'Report e-mailed') : r5.error, r5.ok ? 'ok' : 'err'); return; }
  if (a === 'changepin') { var np = prompt('New admin PIN (at least 4 characters)'); if (!np) return; var r6 = await send({ action: 'changePin', newPin: np }, true); if (r6.ok) { ss('mt_pin', np); toast('PIN changed', 'ok'); } else toast(r6.error, 'err'); return; }
});
document.addEventListener('input', function (e) {
  if (e.target.id === 'mq') { mList.q = e.target.value; var pos = e.target.selectionStart; render(); var q = $('#mq'); q.focus(); q.setSelectionRange(pos, pos); }
  if (e.target.id === 'fMachine' || e.target.id === 'fDate') refreshAdd();
  if (e.target.id === 'mMode') machineModeUi();
});
document.addEventListener('change', function (e) { if (e.target.id === 'mapYear') { mapYear = e.target.value; render(); } if (e.target.id === 'mMode') machineModeUi(); if (e.target.id === 'fMachine') refreshAdd(); });
$('#fab').addEventListener('click', function () { var r = route(); openAdd({ code: r.name === 'machine' ? r.arg : '' }); });
$('#status').addEventListener('click', function () { load().then(render); });
window.addEventListener('hashchange', function () { closeSheet(); render(); window.scrollTo(0, 0); });
window.addEventListener('online', function () { load(true).then(render); });
document.addEventListener('visibilitychange', function () { if (!document.hidden && Date.now() - lastLoad > 60000) load(true).then(render); });
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(function () {});
load().then(function () { render(); });
})();
