/* Maintenance Tracker - shared logic.
 * Used by the web app (browser), the Google Apps Script backend (Logic.gs is an exact copy of this file) and the node tests.
 * Pure functions only: no DOM and no Apps Script APIs in here. Dates are ISO strings 'YYYY-MM-DD'. */
var Logic = (function () {
  'use strict';

  var SEV = { NoData: 0, OK: 1, DueSoon: 2, Overdue: 3 };
  var PROCESSES = ['Printing', 'Finishing'];
  var MODES = ['Calendar', 'Usage', 'Both'];
  var DELAY_REASONS = ['Waiting for spare parts', 'Production priority', 'No mechanic available', 'Machine not available', 'Other'];

  /* ---------- small helpers ---------- */
  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function isISO(s) { return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s); }
  function toDays(iso) { var p = iso.split('-'); return Math.round(Date.UTC(+p[0], +p[1] - 1, +p[2]) / 86400000); }
  function fromDays(n) { var d = new Date(n * 86400000); return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()); }
  function addDays(iso, n) { return fromDays(toDays(iso) + n); }
  function diffDays(a, b) { return toDays(a) - toDays(b); }
  function addMonths(iso, n) {
    var p = iso.split('-'), y = +p[0], m = +p[1] - 1 + n, d = +p[2];
    y += Math.floor(m / 12); m = ((m % 12) + 12) % 12;
    var last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    return y + '-' + pad(m + 1) + '-' + pad(Math.min(d, last));
  }
  function hasNum(v) { return v !== null && v !== undefined && v !== '' && !isNaN(Number(v)); }
  function num(v, d) { return hasNum(v) ? Number(v) : d; }
  function str(v) { return v === null || v === undefined ? '' : String(v).trim(); }
  function isoOrEmpty(v) { v = str(v); return isISO(v.slice(0, 10)) ? v.slice(0, 10) : ''; }
  function isActive(v) { return !(v === false || v === 0 || /^(false|n|no|0)$/i.test(String(v === null || v === undefined ? '' : v).trim())); }
  function toBool(v) { return v === true || v === 1 || /^(true|y|yes|1)$/i.test(String(v === null || v === undefined ? '' : v).trim()); }
  function uid(prefix) { return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function groupBy(arr, key) { var o = {}; arr.forEach(function (x) { (o[x[key]] = o[x[key]] || []).push(x); }); return o; }
  function cmpStr(a, b) { return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' }); }

  function cfg(s) {
    s = s || {};
    return {
      dueSoonDays: num(s.DueSoonDays, 7),
      graceDays: num(s.GraceDays, 0),
      usageWarnPct: num(s.UsageWarnPct, 10),
      hitRateMonths: num(s.HitRateMonths, 12)
    };
  }

  /* ---------- normalising raw rows (from Sheet / JSON) ---------- */
  function normalize(raw) {
    raw = raw || {};
    var machines = (raw.machines || []).map(function (r) {
      var mode = str(r.Mode); if (MODES.indexOf(mode) < 0) mode = 'Calendar';
      return {
        AssetCode: str(r.AssetCode), Name: str(r.Name), Type: str(r.Type), Process: str(r.Process), Location: str(r.Location),
        Active: isActive(r.Active), Mode: mode,
        IntervalDays: num(r.IntervalDays, 0), IntervalMonths: num(r.IntervalMonths, 0), IntervalUsage: num(r.IntervalUsage, 0), UsageUnit: str(r.UsageUnit),
        BaselineDate: isoOrEmpty(r.BaselineDate), BaselineUsage: hasNum(r.BaselineUsage) ? Number(r.BaselineUsage) : null,
        QRSerial: str(r.QRSerial), Notes: str(r.Notes)
      };
    }).filter(function (m) { return m.AssetCode; });
    var services = (raw.services || []).map(function (r) {
      return {
        ServiceID: str(r.ServiceID), AssetCode: str(r.AssetCode), ServiceDate: isoOrEmpty(r.ServiceDate), DueDate: isoOrEmpty(r.DueDate),
        OnTime: toBool(r.OnTime), DaysLate: num(r.DaysLate, 0), UsageReading: hasNum(r.UsageReading) ? Number(r.UsageReading) : null,
        Mechanic: str(r.Mechanic), EPF: str(r.EPF), Remarks: str(r.Remarks), DelayReason: str(r.DelayReason),
        EnteredAt: str(r.EnteredAt), ClientId: str(r.ClientId), _pending: !!r._pending
      };
    }).filter(function (s) { return s.AssetCode && s.ServiceDate; });
    var usage = (raw.usage || []).map(function (r) {
      return {
        UsageID: str(r.UsageID), AssetCode: str(r.AssetCode), Date: isoOrEmpty(r.Date), Reading: hasNum(r.Reading) ? Number(r.Reading) : null,
        Mechanic: str(r.Mechanic), EPF: str(r.EPF), EnteredAt: str(r.EnteredAt), ClientId: str(r.ClientId), _pending: !!r._pending
      };
    }).filter(function (u) { return u.AssetCode && u.Date && u.Reading !== null; });
    var mechanics = (raw.mechanics || []).map(function (r) {
      return { Name: str(r.Name), EPF: str(r.EPF), Active: isActive(r.Active) };
    }).filter(function (m) { return m.Name; });
    return { machines: machines, services: services, usage: usage, mechanics: mechanics, settings: raw.settings || {}, backups: raw.backups || [] };
  }

  /* ---------- readings (usage counter) ---------- */
  function allReadings(svcs, uses) {
    var r = [];
    (uses || []).forEach(function (u) { if (u.Reading !== null) r.push({ d: u.Date, v: u.Reading }); });
    (svcs || []).forEach(function (s) { if (s.UsageReading !== null && s.UsageReading !== undefined) r.push({ d: s.ServiceDate, v: s.UsageReading }); });
    r.sort(function (a, b) { return a.d < b.d ? -1 : a.d > b.d ? 1 : a.v - b.v; });
    return r;
  }
  function readingOnOrBefore(readings, iso) {
    var best = null;
    readings.forEach(function (x) { if (x.d <= iso) best = x; });
    return best;
  }
  function baseReading(m, lastSvc, readings) {
    if (lastSvc) {
      if (lastSvc.UsageReading !== null && lastSvc.UsageReading !== undefined) return lastSvc.UsageReading;
      var x = readingOnOrBefore(readings, lastSvc.ServiceDate);
      if (x) return x.v;
      return hasNum(m.BaselineUsage) ? Number(m.BaselineUsage) : null;
    }
    if (hasNum(m.BaselineUsage)) return Number(m.BaselineUsage);
    return readings.length ? readings[0].v : null;
  }
  function sortSvcs(a) { return a.slice().sort(function (x, y) { return x.ServiceDate < y.ServiceDate ? -1 : x.ServiceDate > y.ServiceDate ? 1 : (x.EnteredAt < y.EnteredAt ? -1 : x.EnteredAt > y.EnteredAt ? 1 : 0); }); }

  /* ---------- status of one machine ---------- */
  function hasCal(m) { return (m.IntervalMonths > 0) || (m.IntervalDays > 0); }
  function dueFrom(m, base) { return m.IntervalMonths > 0 ? addMonths(base, m.IntervalMonths) : addDays(base, m.IntervalDays); }
  function computeMachine(m, svcsIn, usesIn, c, today) {
    var svcs = sortSvcs(svcsIn || []);
    var uses = usesIn || [];
    var mode = m.Mode || 'Calendar';
    var useCal = mode === 'Calendar' || mode === 'Both';
    var useUsage = mode === 'Usage' || mode === 'Both';
    var last = svcs.length ? svcs[svcs.length - 1] : null;
    var baseDate = last ? last.ServiceDate : (m.BaselineDate || '');
    var out = {
      AssetCode: m.AssetCode, Name: m.Name, Type: m.Type, Process: m.Process, Location: m.Location, Mode: mode,
      UsageUnit: m.UsageUnit || '', IntervalDays: m.IntervalDays, IntervalMonths: m.IntervalMonths, IntervalUsage: m.IntervalUsage,
      lastService: last, lastServiceDate: last ? last.ServiceDate : '', baseDate: baseDate,
      dueDate: '', daysToDue: null, daysOverdue: 0, calStatus: 'NoData',
      usageStatus: 'NoData', usageSince: null, usageRemaining: null, usageOverBy: 0, latestReading: null, latestReadingDate: '', etaDate: '',
      status: 'NoData', nextDate: '', sortKey: 0
    };
    if (useCal && hasCal(m) && baseDate) {
      out.dueDate = dueFrom(m, baseDate);
      out.daysToDue = diffDays(out.dueDate, today);
      if (today > addDays(out.dueDate, c.graceDays)) { out.calStatus = 'Overdue'; out.daysOverdue = diffDays(today, out.dueDate); }
      else if (out.daysToDue <= c.dueSoonDays) out.calStatus = 'DueSoon';
      else out.calStatus = 'OK';
    }
    if (useUsage && m.IntervalUsage > 0) {
      var readings = allReadings(svcs, uses);
      var latest = readings.length ? readings[readings.length - 1] : null;
      var base = baseReading(m, last, readings);
      if (latest) { out.latestReading = latest.v; out.latestReadingDate = latest.d; }
      if (base !== null && latest) {
        out.usageSince = Math.max(0, latest.v - base);
        out.usageRemaining = m.IntervalUsage - out.usageSince;
        if (out.usageSince >= m.IntervalUsage) { out.usageStatus = 'Overdue'; out.usageOverBy = out.usageSince - m.IntervalUsage; }
        else if (out.usageSince >= m.IntervalUsage * (1 - c.usageWarnPct / 100)) out.usageStatus = 'DueSoon';
        else out.usageStatus = 'OK';
        // estimated date: average use per day over the last 30 days
        var from = addDays(today, -30), ref = readingOnOrBefore(readings, from);
        if (!ref) { for (var i = 0; i < readings.length; i++) { if (readings[i].d >= from) { ref = readings[i]; break; } } }
        if (ref && latest.d > ref.d && out.usageRemaining > 0) {
          var rate = (latest.v - ref.v) / diffDays(latest.d, ref.d);
          if (rate > 0) out.etaDate = addDays(latest.d, Math.ceil(out.usageRemaining / rate));
        }
      }
    }
    var s = SEV[out.calStatus] >= SEV[out.usageStatus] ? out.calStatus : out.usageStatus;
    out.status = s;
    var dates = [out.dueDate, out.etaDate].filter(Boolean).sort();
    out.nextDate = dates.length ? dates[0] : '';
    out.sortKey = s === 'Overdue' ? -(out.daysOverdue * 1000 + out.usageOverBy / 1000 + 1) : (out.nextDate ? toDays(out.nextDate) : 99999999);
    return out;
  }

  function computeAll(state, today) {
    var c = cfg(state.settings);
    var svcBy = groupBy(state.services, 'AssetCode'), useBy = groupBy(state.usage, 'AssetCode');
    return state.machines.filter(function (m) { return m.Active; }).map(function (m) {
      return computeMachine(m, svcBy[m.AssetCode], useBy[m.AssetCode], c, today);
    }).sort(function (a, b) { return a.sortKey - b.sortKey || cmpStr(a.AssetCode, b.AssetCode); });
  }

  /* ---------- hit rate and KPIs ---------- */
  function hitRate(computed, services, from, to) {
    var codes = {}; computed.forEach(function (m) { codes[m.AssetCode] = 1; });
    // a service can only be judged on time / late when its due date (or a usage reading) is known
    var done = services.filter(function (s) { return codes[s.AssetCode] && s.ServiceDate >= from && s.ServiceDate <= to && (s.DueDate || (s.UsageReading !== null && s.UsageReading !== undefined)); });
    var onTime = done.filter(function (s) { return s.OnTime; }).length;
    var missed = computed.filter(function (m) { return m.status === 'Overdue' && (!m.dueDate || (m.dueDate >= from && m.dueDate <= to)); }).length;
    var denom = done.length + missed;
    return { done: done.length, onTime: onTime, missed: missed, rate: denom ? onTime / denom : null };
  }
  function countStatuses(list) {
    var o = { machines: list.length, overdue: 0, dueSoon: 0, ok: 0, noData: 0 };
    list.forEach(function (m) { if (m.status === 'Overdue') o.overdue++; else if (m.status === 'DueSoon') o.dueSoon++; else if (m.status === 'OK') o.ok++; else o.noData++; });
    return o;
  }
  function kpis(state, computed, today) {
    var c = cfg(state.settings);
    var to = today, from = addDays(addMonths(today, -c.hitRateMonths), 1);
    var all = countStatuses(computed); all.hit = hitRate(computed, state.services, from, to);
    var byProcess = {};
    var procs = PROCESSES.slice();
    computed.forEach(function (m) { if (m.Process && procs.indexOf(m.Process) < 0) procs.push(m.Process); });
    procs.forEach(function (p) {
      var list = computed.filter(function (m) { return m.Process === p; });
      var k = countStatuses(list); k.hit = hitRate(list, state.services, from, to); k.types = [];
      var tb = groupBy(list, 'Type');
      Object.keys(tb).sort(cmpStr).forEach(function (t) {
        var tk = countStatuses(tb[t]); tk.type = t || '(no type)'; tk.hit = hitRate(tb[t], state.services, from, to); k.types.push(tk);
      });
      byProcess[p] = k;
    });
    return { all: all, byProcess: byProcess, from: from, to: to, months: c.hitRateMonths };
  }

  // hit rate for each of the last n months (including this one), for all machines and for each process
  function monthlyHit(state, computed, today, n) {
    var out = [], y = +today.slice(0, 4), mo = +today.slice(5, 7);
    var procs = PROCESSES.slice();
    computed.forEach(function (m) { if (m.Process && procs.indexOf(m.Process) < 0) procs.push(m.Process); });
    for (var i = n - 1; i >= 0; i--) {
      var t = y * 12 + (mo - 1) - i, yy = Math.floor(t / 12), mm = t % 12 + 1;
      var ym = yy + '-' + pad(mm), from = ym + '-01', last = fromDays(toDays(ym + '-01') + 40).slice(0, 8) + '01';
      var to = addDays(last, -1); if (to > today) to = today;
      var row = { ym: ym, label: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][mm - 1] + ' ' + String(yy).slice(2), all: hitRate(computed, state.services, from, to), byProcess: {} };
      procs.forEach(function (p) { row.byProcess[p] = hitRate(computed.filter(function (m) { return m.Process === p; }), state.services, from, to); });
      out.push(row);
    }
    return out;
  }

  /* ---------- service map (machines x months) ---------- */
  function mapRows(computed, services, year, today) {
    year = String(year);
    var by = groupBy(services, 'AssetCode');
    var thisYear = today.slice(0, 4), thisMonth = +today.slice(5, 7) - 1;
    return computed.map(function (m) {
      var months = []; for (var i = 0; i < 12; i++) months.push({ services: [], planned: null });
      (by[m.AssetCode] || []).forEach(function (s) {
        if (s.ServiceDate.slice(0, 4) === year) months[+s.ServiceDate.slice(5, 7) - 1].services.push({ date: s.ServiceDate, day: +s.ServiceDate.slice(8), onTime: s.OnTime, daysLate: s.DaysLate });
      });
      months.forEach(function (mo) { mo.services.sort(function (a, b) { return a.day - b.day; }); });
      if (m.dueDate) {
        if (m.dueDate.slice(0, 4) === year) months[+m.dueDate.slice(5, 7) - 1].planned = { date: m.dueDate, state: m.calStatus === 'Overdue' ? 'overdue' : 'planned' };
        else if (m.calStatus === 'Overdue' && m.dueDate.slice(0, 4) < year && year === thisYear) months[thisMonth].planned = { date: m.dueDate, state: 'overdue' };
      }
      if (m.usageStatus === 'Overdue' && year === thisYear && !(months[thisMonth].planned)) months[thisMonth].planned = { date: today, state: 'overdue', usage: true };
      else if (m.etaDate && m.etaDate.slice(0, 4) === year) {
        var mi = +m.etaDate.slice(5, 7) - 1;
        if (!months[mi].planned) months[mi].planned = { date: m.etaDate, state: 'planned', est: true };
      }
      return { machine: m, months: months };
    });
  }

  /* ---------- validation of incoming entries (used by backend and demo mode) ---------- */
  function fail(msg) { return { ok: false, error: msg }; }
  function findMechanic(list, name) {
    name = str(name).toLowerCase();
    for (var i = 0; i < list.length; i++) if (list[i].Active && list[i].Name.toLowerCase() === name) return list[i];
    return null;
  }
  function checkAddService(state, p, today, nowISO) {
    var c = cfg(state.settings);
    var m = null; state.machines.forEach(function (x) { if (x.AssetCode === str(p.assetCode) && x.Active) m = x; });
    if (!m) return fail('Machine not found, or it is not active.');
    if (!isISO(str(p.serviceDate))) return fail('Please enter a valid service date.');
    if (p.serviceDate > addDays(today, 1)) return fail('The service date is in the future.');
    var mech = findMechanic(state.mechanics, p.mechanic);
    if (!mech) return fail('Please pick your name from the mechanic list.');
    if (p.clientId && state.services.some(function (s) { return s.ClientId === p.clientId; })) return { ok: true, duplicate: true };
    var mode = m.Mode, useCal = mode === 'Calendar' || mode === 'Both', useUsage = mode === 'Usage' || mode === 'Both';
    var svcs = sortSvcs(state.services.filter(function (s) { return s.AssetCode === m.AssetCode; }));
    var prior = svcs.filter(function (s) { return s.ServiceDate < p.serviceDate; });
    var lastPrior = prior.length ? prior[prior.length - 1] : null;
    var uses = state.usage.filter(function (u) { return u.AssetCode === m.AssetCode; });
    var readings = allReadings(svcs, uses);
    var reading = null;
    if (hasNum(p.usageReading)) {
      reading = Number(p.usageReading);
      if (reading < 0) return fail('The usage reading must be zero or more.');
      var before = readingOnOrBefore(readings, p.serviceDate);
      if (before && reading < before.v) return fail('The reading (' + reading + ') is lower than the previous reading (' + before.v + ').');
    }
    var baseDate = lastPrior ? lastPrior.ServiceDate : m.BaselineDate;
    var due = (useCal && hasCal(m) && baseDate) ? dueFrom(m, baseDate) : '';
    var usageOk = true;
    if (useUsage && m.IntervalUsage > 0) {
      var priorReadings = allReadings(prior, uses.filter(function (u) { return u.Date <= p.serviceDate; }));
      var base = baseReading(m, lastPrior, priorReadings);
      var rd = reading !== null ? reading : (readingOnOrBefore(readings, p.serviceDate) || {}).v;
      if (base !== null && base !== undefined && rd !== null && rd !== undefined) usageOk = (rd - base) <= m.IntervalUsage;
    }
    var dateOk = !due || p.serviceDate <= addDays(due, c.graceDays);
    var onTime = dateOk && usageOk;
    return {
      ok: true,
      row: {
        ServiceID: '', AssetCode: m.AssetCode, ServiceDate: p.serviceDate, DueDate: due, OnTime: onTime,
        DaysLate: due ? Math.max(0, diffDays(p.serviceDate, due)) : 0, UsageReading: reading === null ? '' : reading,
        Mechanic: mech.Name, EPF: mech.EPF, Remarks: str(p.remarks).slice(0, 500), DelayReason: str(p.delayReason).slice(0, 100),
        EnteredAt: nowISO || '', ClientId: str(p.clientId)
      }
    };
  }
  function checkAddUsage(state, p, today, nowISO) {
    var m = null; state.machines.forEach(function (x) { if (x.AssetCode === str(p.assetCode) && x.Active) m = x; });
    if (!m) return fail('Machine not found, or it is not active.');
    if (!isISO(str(p.date))) return fail('Please enter a valid date.');
    if (p.date > addDays(today, 1)) return fail('The date is in the future.');
    if (!hasNum(p.reading) || Number(p.reading) < 0) return fail('Please enter the usage reading as a number.');
    var mech = findMechanic(state.mechanics, p.mechanic);
    if (!mech) return fail('Please pick your name from the mechanic list.');
    if (p.clientId && state.usage.some(function (u) { return u.ClientId === p.clientId; })) return { ok: true, duplicate: true };
    var svcs = state.services.filter(function (s) { return s.AssetCode === m.AssetCode; });
    var uses = state.usage.filter(function (u) { return u.AssetCode === m.AssetCode; });
    var before = readingOnOrBefore(allReadings(svcs, uses), p.date);
    if (before && Number(p.reading) < before.v) return fail('The reading (' + Number(p.reading) + ') is lower than the previous reading (' + before.v + ') on ' + before.d + '. Ask the admin if the counter was reset.');
    return { ok: true, row: { UsageID: '', AssetCode: m.AssetCode, Date: p.date, Reading: Number(p.reading), Mechanic: mech.Name, EPF: mech.EPF, EnteredAt: nowISO || '', ClientId: str(p.clientId) } };
  }
  function checkSaveMachine(state, p, isNew) {
    var code = str(p.AssetCode).replace(/\s+/g, ' ');
    if (!code) return fail('Asset code is required.');
    if (/[\/\\#?&]/.test(code)) return fail('Asset code cannot contain / \\ # ? or &.');
    var exists = state.machines.some(function (m) { return m.AssetCode.toLowerCase() === code.toLowerCase(); });
    if (isNew && exists) return fail('A machine with this asset code already exists.');
    if (!str(p.Name)) return fail('Machine name is required.');
    if (!str(p.Type)) return fail('Machine type is required.');
    var proc = str(p.Process); if (PROCESSES.indexOf(proc) < 0) return fail('Process must be Printing or Finishing.');
    var mode = str(p.Mode) || 'Calendar'; if (MODES.indexOf(mode) < 0) return fail('Schedule mode must be Calendar, Usage or Both.');
    var days = num(p.IntervalDays, 0), months = num(p.IntervalMonths, 0), use = num(p.IntervalUsage, 0);
    if ((mode === 'Calendar' || mode === 'Both') && !(days > 0 || months > 0)) return fail('Enter the service interval in months (or days).');
    if ((mode === 'Usage' || mode === 'Both') && !(use > 0)) return fail('Enter the service interval in usage units.');
    var bd = str(p.BaselineDate); if (bd && !isISO(bd)) return fail('Baseline date is not valid.');
    return {
      ok: true,
      row: {
        AssetCode: code, Name: str(p.Name), Type: str(p.Type), Process: proc, Location: str(p.Location), Active: p.Active === false ? false : true, Mode: mode,
        IntervalDays: days || '', IntervalMonths: months || '', IntervalUsage: use || '', UsageUnit: str(p.UsageUnit), BaselineDate: bd, BaselineUsage: hasNum(p.BaselineUsage) ? Number(p.BaselineUsage) : '',
        QRSerial: str(p.QRSerial), Notes: str(p.Notes)
      }
    };
  }

  /* ---------- monthly report data ---------- */
  function monthlySummary(state, ym, today) {
    var c = cfg(state.settings);
    var computed = computeAll(state, today);
    var from = ym + '-01', to = addDays(addMonths(from, 1), -1);
    var codes = {}; computed.forEach(function (m) { codes[m.AssetCode] = m; });
    var done = state.services.filter(function (s) { return s.ServiceDate >= from && s.ServiceDate <= to && codes[s.AssetCode]; });
    var late = done.filter(function (s) { return !s.OnTime; });
    var k = kpis(state, computed, today);
    var perProcess = {};
    Object.keys(k.byProcess).forEach(function (p) {
      var d = done.filter(function (s) { return codes[s.AssetCode].Process === p; });
      perProcess[p] = { done: d.length, onTime: d.filter(function (s) { return s.OnTime; }).length, machines: k.byProcess[p].machines, overdue: k.byProcess[p].overdue, dueSoon: k.byProcess[p].dueSoon, hit12: k.byProcess[p].hit.rate };
    });
    var soonLimit = addDays(today, 14);
    return {
      month: ym, from: from, to: to, done: done.length, onTime: done.length - late.length,
      monthRate: done.length ? (done.length - late.length) / done.length : null, hitRate: k.all.hit.rate, hitMonths: c.hitRateMonths,
      machines: k.all.machines, overdueCount: k.all.overdue, dueSoonCount: k.all.dueSoon, noData: k.all.noData, perProcess: perProcess,
      lateServices: late.map(function (s) { return { code: s.AssetCode, name: codes[s.AssetCode].Name, date: s.ServiceDate, daysLate: s.DaysLate, mechanic: s.Mechanic, reason: s.DelayReason }; }),
      series: monthlyHit(state, computed, today, 6),
      overdue: computed.filter(function (m) { return m.status === 'Overdue'; }),
      dueSoon: computed.filter(function (m) { return m.status !== 'Overdue' && m.nextDate && m.nextDate <= soonLimit; })
    };
  }

  /* ---------- sample data (demo mode and the setupWithDemoData() script) ---------- */
  function demoData(today) {
    var seed = 1234567;
    function rnd() { seed |= 0; seed = seed + 0x6D2B79F5 | 0; var t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }
    function ri(a, b) { return a + Math.floor(rnd() * (b - a + 1)); }
    var mechanics = [
      { Name: 'Mechanic A', EPF: '1001', Active: true }, { Name: 'Mechanic B', EPF: '1002', Active: true }, { Name: 'Mechanic C', EPF: '1003', Active: true },
      { Name: 'Mechanic D', EPF: '1004', Active: true }, { Name: 'Mechanic E', EPF: '1005', Active: true }, { Name: 'Mechanic F', EPF: '1006', Active: true }
    ];
    var defs = [];
    function cal(prefix, n, name, type, proc, loc, days) { for (var i = 1; i <= n; i++) defs.push({ AssetCode: prefix + '-' + pad(i), Name: name + ' ' + i, Type: type, Process: proc, Location: loc, Mode: 'Calendar', IntervalDays: days }); }
    cal('PR-MHM4', 4, 'MHM 4000 carousel', 'MHM 4000', 'Printing', 'Factory 1', 90);
    cal('PR-MHM5', 1, 'MHM 5000 carousel', 'MHM 5000', 'Printing', 'Factory 1', 90);
    cal('PR-FLK', 2, 'Flock tower', 'Flock tower', 'Printing', 'Factory 2', 30);
    defs.push({ AssetCode: 'PR-DRY-01', Name: 'Dryer 1', Type: 'Dryer', Process: 'Printing', Location: 'Factory 2', Mode: 'Both', IntervalDays: 60, IntervalUsage: 400, UsageUnit: 'run hours' });
    defs.push({ AssetCode: 'PR-HP-01', Name: 'Heat press 1', Type: 'Heat press', Process: 'Printing', Location: 'Factory 1', Mode: 'Usage', IntervalUsage: 20000, UsageUnit: 'pressings' });
    defs.push({ AssetCode: 'PR-HP-02', Name: 'Heat press 2', Type: 'Heat press', Process: 'Printing', Location: 'Factory 1', Mode: 'Usage', IntervalUsage: 20000, UsageUnit: 'pressings' });
    defs.push({ AssetCode: 'PR-AUT-01', Name: 'Automated printing 1', Type: 'Automated printing', Process: 'Printing', Location: 'Factory 2', Mode: 'Usage', IntervalUsage: 100000, UsageUnit: 'prints' });
    cal('FN-FL', 3, 'Flat lock', 'Flat lock', 'Finishing', 'Finishing', 60);
    cal('FN-OL', 2, 'Over lock', 'Over lock', 'Finishing', 'Finishing', 60);
    cal('FN-SN', 2, 'Single needle', 'Single needle', 'Finishing', 'Finishing', 90);
    cal('FN-ZZ', 1, 'Zig zag', 'Zig zag', 'Finishing', 'Finishing', 90);
    cal('FN-BT', 1, 'Bartack', 'Bartack', 'Finishing', 'Finishing', 90);
    defs.push({ AssetCode: 'FN-UC-01', Name: 'Ultrasonic cutter 1', Type: 'Ultrasonic cutter', Process: 'Finishing', Location: 'Finishing', Mode: 'Usage', IntervalUsage: 500, UsageUnit: 'run hours' });
    defs.push({ AssetCode: 'AA-PR-01', Name: 'AA pad printer 1', Type: 'Pad print', Process: 'Printing', Location: 'Advanced Assembly', Mode: 'Calendar', IntervalDays: 45 });
    defs.push({ AssetCode: 'AA-FN-01', Name: 'AA snap button 1', Type: 'Snap button', Process: 'Finishing', Location: 'Advanced Assembly', Mode: 'Calendar', IntervalDays: 45 });
    var machines = defs.map(function (d) {
      return { AssetCode: d.AssetCode, Name: d.Name, Type: d.Type, Process: d.Process, Location: d.Location, Active: true, Mode: d.Mode, IntervalDays: d.IntervalDays || 0, IntervalUsage: d.IntervalUsage || 0, UsageUnit: d.UsageUnit || '', BaselineDate: '', BaselineUsage: null, QRSerial: '', Notes: '' };
    });
    var services = [], usage = [], n = 0;
    function mech() { return mechanics[ri(0, mechanics.length - 1)]; }
    machines.forEach(function (m) {
      var I = m.IntervalDays || 90, prior = ri(3, 4);
      var lastAge = m.Mode === 'Usage' ? ri(20, 100) : Math.round(I * (0.15 + rnd() * 1.15));
      var dates = [addDays(today, -lastAge)];
      for (var k = 0; k < prior; k++) dates.unshift(addDays(dates[0], -(I + ri(-9, 6))));
      var reading = ri(5, 20) * 1000, prevDate = null;
      dates.forEach(function (dt, idx) {
        var due = prevDate && m.Mode !== 'Usage' ? addDays(prevDate, I) : '';
        var onTime = !due || dt <= due, mc = mech();
        var rd = '';
        if (m.Mode !== 'Calendar') { reading += Math.round(m.IntervalUsage * (0.85 + rnd() * 0.3)); rd = reading; }
        n++;
        services.push({ ServiceID: 'S' + n, AssetCode: m.AssetCode, ServiceDate: dt, DueDate: due, OnTime: onTime, DaysLate: due ? Math.max(0, diffDays(dt, due)) : 0, UsageReading: rd, Mechanic: mc.Name, EPF: mc.EPF, Remarks: idx === dates.length - 1 && rnd() > 0.6 ? 'Replaced belt, greased guides' : '', DelayReason: onTime ? '' : (rnd() > 0.5 ? DELAY_REASONS[ri(0, 3)] : ''), EnteredAt: dt + 'T08:00:00', ClientId: '' });
        prevDate = dt;
      });
      if (m.Mode !== 'Calendar') {
        var lastDt = dates[dates.length - 1], r = reading, frac = [0.35, 0.8, 1.05][ri(0, 2)];
        var span = diffDays(today, lastDt), steps = Math.max(1, Math.floor(span / 5));
        for (var s2 = 1; s2 <= steps; s2++) {
          var d2 = addDays(lastDt, Math.min(span, s2 * 5));
          var mc2 = mech(); n++;
          usage.push({ UsageID: 'U' + n, AssetCode: m.AssetCode, Date: d2, Reading: Math.round(r + m.IntervalUsage * frac * (s2 / steps)), Mechanic: mc2.Name, EPF: mc2.EPF, EnteredAt: d2 + 'T08:00:00', ClientId: '' });
        }
      }
    });
    return { machines: machines, services: services, usage: usage, mechanics: mechanics, settings: { DueSoonDays: 7, GraceDays: 0, UsageWarnPct: 10, HitRateMonths: 12, AppTitle: 'Maintenance Service Tracker' }, backups: [] };
  }

  var api = {
    PROCESSES: PROCESSES, MODES: MODES, DELAY_REASONS: DELAY_REASONS,
    isISO: isISO, addDays: addDays, diffDays: diffDays, addMonths: addMonths, toDays: toDays, fromDays: fromDays,
    uid: uid, cfg: cfg, normalize: normalize, computeMachine: computeMachine, computeAll: computeAll, monthlyHit: monthlyHit,
    hitRate: hitRate, kpis: kpis, mapRows: mapRows, checkAddService: checkAddService, checkAddUsage: checkAddUsage,
    checkSaveMachine: checkSaveMachine, monthlySummary: monthlySummary, demoData: demoData, findMechanic: findMechanic,
    allReadings: allReadings, groupBy: groupBy, cmpStr: cmpStr, str: str, hasNum: hasNum, num: num
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  return api;
})();
