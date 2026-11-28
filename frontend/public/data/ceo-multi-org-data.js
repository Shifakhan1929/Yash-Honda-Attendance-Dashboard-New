// CEO Dashboard Multi-Org Data Engine (Strictly Ingested Data Only — Zero Seed / Mock Data)
(function(window) {
  'use strict';

  const ORG_STORE_KEY = 'yashAttSuite.v5.orgs';

  function getYashLocId(emp, deptName) {
    const d = String(deptName || emp._deptName || emp.dept || '').toUpperCase();
    const l = String(emp.loc || '').toUpperCase().trim();
    if (l.includes('PHURSUNGI') || l.includes('FURSUNGI') || l === 'SM' || d.includes('PHURSUNGI')) return 'loc2';
    if (l.includes('REDWING') || l.includes('RED WING') || l === 'RW' || d.includes('RED WING') || d.includes('SALES RED')) return 'loc3';
    if (l.includes('WADKI') || l === 'WS' || l.includes('WORKSHOP') || d.includes('WORKSHOP')) return 'loc4';
    if (l.includes('SASWAD') || l === 'SDG' || l.includes('SANGVI')) return 'loc5';
    if (l.includes('URLIKANCHAN')) return 'loc6';
    if (l.includes('BT GOWDE')) return 'loc7';
    if (l.includes('SASANGENAGAR')) return 'loc8';
    if (l.includes('HAIRPORT') || l.includes('HAIRPOT') || l === 'HP') return 'loc9';
    if (l.includes('BIGWING') || l.includes('BIG WING') || l === 'BW' || d.includes('BIG WING')) return 'loc1';
    return 'loc1';
  }

  function getHairportLocId(emp) {
    const l = String(emp.loc || '').toUpperCase();
    if (l.includes('PHOENIX') || l.includes('MALL')) return 'loc2';
    if (l.includes('AUNDH')) return 'loc3';
    return 'loc1';
  }

  function loadStoredOrgs() {
    try {
      if (window.parent && window.parent !== window && window.parent.orgStore) {
        return window.parent.orgStore;
      }
    } catch (e) {}
    try {
      const raw = localStorage.getItem(ORG_STORE_KEY);
      if (raw) return JSON.parse(raw);
    } catch (e) {}
    return {};
  }

  function getBrandRoster(brandKey, monthIdx) {
    const store = loadStoredOrgs();
    const org = store && store[brandKey];
    const depts = (org && Array.isArray(org.departments)) ? org.departments : [];
    const emps = [];
    const mStr = monthIdx != null ? String(monthIdx) : null;

    depts.forEach(d => {
      (d.employees || []).forEach(e => {
        // Strictly resolve month-scoped data: if monthIdx is specified and emp.monthlyDays exists,
        // only use that month's data. If the month wasn't ingested, days/dayDetails are empty {}.
        let resolvedDays = {};
        let resolvedDetails = {};
        let resolvedStats = null;

        if (mStr !== null && e.monthlyDays) {
          if (e.monthlyDays[mStr] !== undefined || e.monthlyDays[monthIdx] !== undefined) {
            resolvedDays = e.monthlyDays[mStr] || e.monthlyDays[monthIdx] || {};
            resolvedDetails = (e.monthlyDayDetails && (e.monthlyDayDetails[mStr] || e.monthlyDayDetails[monthIdx])) || {};
            resolvedStats = (e.monthlyStats && (e.monthlyStats[mStr] || e.monthlyStats[monthIdx])) || null;
          }
        } else if (mStr === null) {
          resolvedDays = e.days || {};
          resolvedDetails = e.dayDetails || {};
        }

        const locId = brandKey === 'hairport' ? getHairportLocId(e) : getYashLocId(e, d.name);
        emps.push({
          ...e,
          _deptName: d.name,
          _locId: locId,
          days: resolvedDays,
          dayDetails: resolvedDetails,
          late: resolvedStats ? (resolvedStats.late || 0) : (Object.keys(resolvedDays).length ? (e.late || 0) : 0),
          lateMin: resolvedStats ? (resolvedStats.lateMin || 0) : (Object.keys(resolvedDays).length ? (e.lateMin || 0) : 0),
          early: resolvedStats ? (resolvedStats.early || 0) : (Object.keys(resolvedDays).length ? (e.early || 0) : 0),
          ab: resolvedStats ? (resolvedStats.ab || 0) : (Object.keys(resolvedDays).length ? (e.ab || 0) : 0),
          missing: resolvedStats ? (resolvedStats.missing || 0) : (Object.keys(resolvedDays).length ? (e.missing || 0) : 0),
          ot: resolvedStats ? (resolvedStats.ot || 0) : (Object.keys(resolvedDays).length ? (e.ot || 0) : 0),
          tot: resolvedStats ? (resolvedStats.tot || 0) : (Object.keys(resolvedDays).length ? (e.tot || 0) : 0)
        });
      });
    });
    return emps;
  }

  function getCeoTerminatedSet(year = 2026, monthIdx = 9) {
    try {
      const mKey = `${year}-${String(monthIdx + 1).padStart(2, '0')}`;
      const raw = localStorage.getItem(`yash_ceo_terminated_${mKey}`) || localStorage.getItem(`yash_terminated_staff_${mKey}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        return new Set(Array.isArray(parsed) ? parsed : Array.from(parsed));
      }
    } catch (e) {}
    return new Set();
  }

  function isEmpTerminated(emp, year = 2026, monthIdx = 9) {
    if (!emp) return false;
    const set = getCeoTerminatedSet(year, monthIdx);
    if (!set || set.size === 0) return false;
    const punc = emp.punc ? String(emp.punc).trim() : '';
    const name = emp.name ? String(emp.name).trim().toLowerCase() : '';
    return Boolean((punc && set.has(punc)) || (name && set.has(name)));
  }

  function hasDayAttendance(e, d) {
    const code = String((e.days || {})[String(d)] || (e.days || {})[d] || '').trim().toUpperCase();
    const detail = (e.dayDetails || {})[String(d)] || (e.dayDetails || {})[d] || null;
    if ((code && code !== '-') || (detail && (detail.inTime || detail.outTime))) {
      return { code, detail: detail || {} };
    }
    return null;
  }

  // Compute live statistics strictly from ingested data for date/month
  function computeStats(brandKey, targetDay = 1, isMtd = false, year = 2026, monthIdx = 9) {
    const emps = getBrandRoster(brandKey, monthIdx);
    const isHp = (brandKey === 'hairport');
    const locKeys = isHp ? ['loc1', 'loc2', 'loc3'] : ['loc1', 'loc2', 'loc3', 'loc4'];
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const mShort = monthNames[monthIdx] || 'Month';

    const initMetric = (suffix = '') => {
      const o = { sum: 0, pct: suffix ? '0 ' + suffix : '0%' };
      locKeys.forEach(k => o[k] = 0);
      return o;
    };

    const s = {
      workingDays: isMtd ? targetDay : 1,
      periodLabel: isMtd ? `1 - ${targetDay} ${mShort} ${year}` : `${targetDay} ${mShort} ${year}`,
      total: initMetric(),
      present: initMetric(),
      absents: initMetric(),
      lates: initMetric(),
      missing: initMetric(),
      early: initMetric(),
      newJoiner: initMetric(),
      ot: initMetric('hrs'),
      terminated: initMetric()
    };

    if (!emps.length) return s;

    emps.forEach(e => {
      const lid = e._locId || 'loc1';
      if (s.total[lid] !== undefined) s.total[lid]++;
      s.total.sum++;

      if (e.newJoiner) {
        if (s.newJoiner[lid] !== undefined) s.newJoiner[lid]++;
        s.newJoiner.sum++;
      }

      if (isEmpTerminated(e, year, monthIdx)) {
        if (s.terminated[lid] !== undefined) s.terminated[lid]++;
        s.terminated.sum++;
      }
    });

    if (!isMtd) {
      emps.forEach(e => {
        const lid = e._locId || 'loc1';
        if (isEmpTerminated(e, year, monthIdx)) return;

        const dt = new Date(year, monthIdx, targetDay);
        const isSun = dt.getDay() === 0;
        const entry = hasDayAttendance(e, targetDay);
        if (!entry) return; // Strictly no data -> do not count as Present

        const { code, detail } = entry;
        if (isSun || /^WO\b/.test(code) || code === 'SWO' || /^LEFT/.test(code) || /^H\b|^HMS/.test(code)) return;

        if (/^A\b|^\d{1,2}A\b|^DA\b|LOP/.test(code)) {
          if (s.absents[lid] !== undefined) s.absents[lid]++;
          s.absents.sum++;
        } else if (/MP|MISS/.test(code)) {
          if (s.missing[lid] !== undefined) s.missing[lid]++;
          s.missing.sum++;
        } else {
          if (s.present[lid] !== undefined) s.present[lid]++;
          s.present.sum++;

          if (code.includes('LT') || (detail && detail.lateMin > 0)) {
            if (s.lates[lid] !== undefined) s.lates[lid]++;
            s.lates.sum++;
          }
          if (code.includes('EG') || (detail && detail.earlyMin > 0)) {
            if (s.early[lid] !== undefined) s.early[lid]++;
            s.early.sum++;
          }
          if (detail && detail.otMin > 0) {
            const hrs = Math.max(1, Math.round(detail.otMin / 60));
            if (s.ot[lid] !== undefined) s.ot[lid] += hrs;
            s.ot.sum += hrs;
          }
        }
      });
    } else {
      emps.forEach(e => {
        const lid = e._locId || 'loc1';
        if (isEmpTerminated(e, year, monthIdx)) return;

        for (let d = 1; d <= targetDay; d++) {
          const dt = new Date(year, monthIdx, d);
          const isSun = dt.getDay() === 0;
          const entry = hasDayAttendance(e, d);
          if (!entry) continue;

          const { code, detail } = entry;
          if (isSun || /^WO\b/.test(code) || code === 'SWO' || /^LEFT/.test(code) || /^H\b|^HMS/.test(code)) continue;

          if (/^A\b|^\d{1,2}A\b|^DA\b|LOP/.test(code)) {
            if (s.absents[lid] !== undefined) s.absents[lid]++;
            s.absents.sum++;
          } else if (/MP|MISS/.test(code)) {
            if (s.missing[lid] !== undefined) s.missing[lid]++;
            s.missing.sum++;
          } else {
            if (s.present[lid] !== undefined) s.present[lid]++;
            s.present.sum++;

            if (code.includes('LT') || (detail && detail.lateMin > 0)) {
              if (s.lates[lid] !== undefined) s.lates[lid]++;
              s.lates.sum++;
            }
            if (code.includes('EG') || (detail && detail.earlyMin > 0)) {
              if (s.early[lid] !== undefined) s.early[lid]++;
              s.early.sum++;
            }
            if (detail && detail.otMin > 0) {
              const hrs = Math.max(1, Math.round(detail.otMin / 60));
              if (s.ot[lid] !== undefined) s.ot[lid] += hrs;
              s.ot.sum += hrs;
            }
          }
        }
      });
    }

    const tot = s.total.sum || 1;
    const divisor = isMtd ? (tot * (targetDay || 1)) : tot;
    s.total.pct = s.total.sum ? '100%' : '0%';
    s.present.pct = ((s.present.sum / divisor) * 100).toFixed(1) + '%';
    s.absents.pct = ((s.absents.sum / divisor) * 100).toFixed(1) + '%';
    s.lates.pct = ((s.lates.sum / (s.present.sum || 1)) * 100).toFixed(1) + '%';
    s.missing.pct = ((s.missing.sum / tot) * 100).toFixed(1) + '%';
    s.early.pct = ((s.early.sum / (s.present.sum || 1)) * 100).toFixed(1) + '%';
    s.newJoiner.pct = ((s.newJoiner.sum / tot) * 100).toFixed(1) + '%';
    s.ot.pct = s.ot.sum + ' hrs';
    s.terminated.pct = ((s.terminated.sum / tot) * 100).toFixed(1) + '%';

    return s;
  }

  function computeHotspots(brandKey, dateObj) {
    const yr = dateObj ? dateObj.getFullYear() : new Date().getFullYear();
    const mIdx = dateObj ? dateObj.getMonth() : new Date().getMonth();
    const emps = getBrandRoster(brandKey, mIdx);
    const locNames = (brandKey === 'hairport') ? {
      loc1: 'Salunke Vihar Studio',
      loc2: 'Mall Spa Lounge (Phoenix)',
      loc3: 'Express Salon (Aundh)'
    } : {
      loc1: 'Accounts & HO',
      loc2: 'Workshop & Bodyshop',
      loc3: 'Sales Showroom (RW)',
      loc4: 'BigWing & Phursungi'
    };

    const makeList = (filterFn, sortFn, metricField, limit = 6) => {
      return emps
        .filter(filterFn)
        .sort(sortFn)
        .slice(0, limit)
        .map(e => ({
          name: e.name,
          punc: e.punc,
          dept: e._deptName || e.dept || '',
          loc: locNames[e._locId] || e.loc || 'HQ',
          locId: e._locId || 'loc1',
          count: e[metricField] || 0,
          shift: e.shift || '—',
          phone: e.phone || '—',
          days: e.days,
          dayDetails: e.dayDetails
        }));
    };

    const latesList = makeList(e => (e.late || 0) > 0, (a, b) => (b.late || 0) - (a.late || 0), 'late');
    const absentsList = makeList(e => (e.ab || 0) > 0, (a, b) => (b.ab || 0) - (a.ab || 0), 'ab');
    const earlyList = makeList(e => (e.early || 0) > 0, (a, b) => (b.early || 0) - (a.early || 0), 'early');
    const missingList = makeList(e => (e.missing || 0) > 0, (a, b) => (b.missing || 0) - (a.missing || 0), 'missing');

    const countByLoc = (list) => {
      const counts = { sum: list.length };
      Object.keys(locNames).forEach(k => counts[k] = list.filter(x => x.locId === k).length);
      return counts;
    };

    return {
      lates: { label: 'TOP LATE COMERS MTD', counts: countByLoc(latesList), list: latesList },
      missing: { label: 'TOP MISSING PUNCHES', counts: countByLoc(missingList), list: missingList },
      absents: { label: 'TOP ABSENTS MTD', counts: countByLoc(absentsList), list: absentsList },
      early: { label: 'TOP EARLY GOERS MTD', counts: countByLoc(earlyList), list: earlyList }
    };
  }

  const YASH_HONDA = {
    key: 'yashhonda',
    name: 'Yash Honda',
    tagline: 'Automotive Dealership & Service Network',
    icon: 'fa-motorcycle',
    tone: 'rose',
    locations: [
      { id: 'loc1', code: 'Bigwing', name: 'Bigwing', short: 'Bigwing' },
      { id: 'loc2', code: 'Phursungi', name: 'Phursungi', short: 'Phursungi' },
      { id: 'loc3', code: 'Redwing', name: 'Redwing', short: 'Redwing' },
      { id: 'loc4', code: 'Wadki', name: 'Wadki', short: 'Wadki' },
      { id: 'loc5', code: 'Saswad', name: 'Saswad', short: 'Saswad' },
      { id: 'loc6', code: 'Urlikanchan', name: 'Urlikanchan', short: 'Urlikanchan' },
      { id: 'loc7', code: 'BT Gowde', name: 'BT Gowde', short: 'BT Gowde' },
      { id: 'loc8', code: 'Sasangenagar', name: 'Sasangenagar', short: 'Sasangenagar' },
      { id: 'loc9', code: 'Hairport', name: 'Hairport', short: 'Hairport' }
    ],
    get dailyStats() { const d = new Date(); return computeStats('yashhonda', d.getDate(), false, d.getFullYear(), d.getMonth()); },
    get mtdStats() { const d = new Date(); return computeStats('yashhonda', d.getDate(), true, d.getFullYear(), d.getMonth()); },
    get mtdHotspots() { return computeHotspots('yashhonda', new Date()); }
  };

  const HAIRPORT = {
    key: 'hairport',
    name: 'Hairport',
    tagline: 'Luxury Salon, Hair & Aesthetic Spas',
    icon: 'fa-scissors',
    tone: 'purple',
    locations: [
      { id: 'loc1', code: 'Salunke Vihar Studio', name: 'Salunke Vihar Studio', short: 'Salunke Vihar' },
      { id: 'loc2', code: 'Mall Spa Lounge (Phoenix)', name: 'Mall Spa Lounge (Phoenix)', short: 'Phoenix Mall' },
      { id: 'loc3', code: 'Express Salon (Aundh)', name: 'Express Salon (Aundh)', short: 'Aundh' }
    ],
    get dailyStats() { const d = new Date(); return computeStats('hairport', d.getDate(), false, d.getFullYear(), d.getMonth()); },
    get mtdStats() { const d = new Date(); return computeStats('hairport', d.getDate(), true, d.getFullYear(), d.getMonth()); },
    get mtdHotspots() { return computeHotspots('hairport', new Date()); }
  };

  function getCandidatesForBrandMetric(brandKey, metric, locId, dateObj, isMtd = false, targetCount = null) {
    const dtObj = dateObj || new Date();
    const yr = dtObj.getFullYear();
    const mIdx = dtObj.getMonth();
    const day = dtObj.getDate();
    const emps = getBrandRoster(brandKey, mIdx);
    const m = String(metric || '').toUpperCase();
    const isHp = (brandKey === 'hairport');
    const locNames = isHp ? {
      loc1: 'Salunke Vihar Studio',
      loc2: 'Mall Spa Lounge (Phoenix)',
      loc3: 'Express Salon (Aundh)'
    } : {
      loc1: 'Accounts & HO',
      loc2: 'Workshop & Bodyshop',
      loc3: 'Sales Showroom (RW)',
      loc4: 'BigWing & Phursungi'
    };

    let pool = emps;
    if (locId && locId !== 'all') {
      pool = pool.filter(e => e._locId === locId);
    }

    const matches = [];

    pool.forEach(emp => {
      const entry = hasDayAttendance(emp, day);
      const code = entry ? entry.code : '';
      const detail = entry ? entry.detail : {};
      const isTerm = isEmpTerminated(emp, yr, mIdx);
      const dt = new Date(yr, mIdx, day);
      const isSun = dt.getDay() === 0;

      let matched = false;
      let statusStr = 'Verified Biometric';

      if (m.includes('TERMINATED') || m.includes('LEFT')) {
        if (isTerm) {
          matched = true;
          statusStr = 'Left / Terminated';
        }
      } else if (isTerm) {
        return;
      } else if (m.includes('LATE')) {
        if (!isMtd) {
          if (entry && !isSun && (code.includes('LT') || (detail && detail.lateMin > 0))) {
            matched = true;
            statusStr = detail.lateMin ? `Late by ${detail.lateMin} mins (${detail.inTime || '—'})` : `Late (${code})`;
          }
        } else if ((emp.late || 0) > 0) {
          matched = true;
          statusStr = `${emp.late} Late Arrivals (${emp.lateMin || 0} mins total)`;
        }
      } else if (m.includes('ABSENT')) {
        if (!isMtd) {
          if (entry && !isSun && /^A\b|^\d{1,2}A\b|^DA\b|LOP/.test(code)) {
            matched = true;
            statusStr = 'Absent (Uninformed / Leave)';
          }
        } else if ((emp.ab || 0) > 0) {
          matched = true;
          statusStr = `${emp.ab} Absent Days MTD`;
        }
      } else if (m.includes('MISSING')) {
        if (!isMtd) {
          if (entry && !isSun && (/MP|MISS/.test(code) || (detail.inTime && !detail.outTime && detail.outTime !== '-'))) {
            matched = true;
            statusStr = 'Missing Punch';
          }
        } else if ((emp.missing || 0) > 0) {
          matched = true;
          statusStr = `${emp.missing} Missing Punches MTD`;
        }
      } else if (m.includes('EARLY')) {
        if (!isMtd) {
          if (entry && !isSun && (code.includes('EG') || (detail && detail.earlyMin > 0))) {
            matched = true;
            statusStr = `Early Out ${detail.earlyMin || 0}m (${detail.outTime || '—'})`;
          }
        } else if ((emp.early || 0) > 0) {
          matched = true;
          statusStr = `${emp.early} Early Departures MTD`;
        }
      } else if (m.includes('NEW')) {
        if (emp.newJoiner) {
          matched = true;
          statusStr = 'Joined This Month';
        }
      } else if (m.includes('OT') || m.includes('OVERTIME')) {
        if (!isMtd) {
          if (entry && detail && detail.otMin > 0) {
            matched = true;
            statusStr = `+${Math.round(detail.otMin / 60)} hrs Overtime`;
          }
        } else if ((emp.ot || 0) > 0) {
          matched = true;
          statusStr = `${emp.ot} Overtime Shifts MTD`;
        }
      } else if (m.includes('PRESENT')) {
        if (!isMtd) {
          if (entry && !isSun && !/^WO\b/.test(code) && code !== 'SWO' && !/^LEFT/.test(code) && !/^H\b|^HMS/.test(code) && !/^A\b|^\d{1,2}A\b|^DA\b|LOP|MP|MISS/.test(code)) {
            matched = true;
            statusStr = `Present · In: ${detail.inTime || '—'} | Out: ${detail.outTime || '—'}`;
          }
        } else if (Object.keys(emp.days || {}).length > 0) {
          matched = true;
          statusStr = 'Ingested Attendance';
        }
      } else if (m.includes('TOTAL')) {
        matched = true;
        statusStr = 'Active Roster Staff';
      }

      if (matched) {
        matches.push({
          name: emp.name,
          punc: emp.punc,
          dept: emp._deptName || emp.dept || '',
          loc: locNames[emp._locId] || emp.loc || 'HQ',
          locId: emp._locId || 'loc1',
          shift: emp.shift || '—',
          status: statusStr,
          phone: emp.phone || '—',
          days: emp.days,
          dayDetails: emp.dayDetails,
          late: emp.late || 0,
          ab: emp.ab || 0,
          missing: emp.missing || 0,
          early: emp.early || 0,
          ot: emp.ot || 0,
          tot: emp.tot || 0,
          newJoiner: !!emp.newJoiner
        });
      }
    });

    if (m.includes('LATE')) matches.sort((a, b) => (b.late || 0) - (a.late || 0));
    else if (m.includes('ABSENT')) matches.sort((a, b) => (b.ab || 0) - (a.ab || 0));
    else if (m.includes('EARLY')) matches.sort((a, b) => (b.early || 0) - (a.early || 0));

    if (targetCount && matches.length > targetCount) {
      return matches.slice(0, targetCount);
    }
    return matches;
  }

  function getRealEmployeeLedger(empOrName, year = new Date().getFullYear(), monthIdx = new Date().getMonth()) {
    let emp = null;
    if (empOrName && typeof empOrName === 'object') {
      emp = empOrName;
    } else {
      const nameStr = String(empOrName || '').trim().toLowerCase();
      const allEmps = getBrandRoster('yashhonda', monthIdx).concat(getBrandRoster('hairport', monthIdx));
      emp = allEmps.find(e => String(e.name || '').trim().toLowerCase() === nameStr || String(e.punc) === String(empOrName));
    }

    const days = [];
    const daysInMonth = new Date(year, monthIdx + 1, 0).getDate();
    const dows = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
    const fullDows = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

    for (let d = 1; d <= daysInMonth; d++) {
      const dt = new Date(year, monthIdx, d);
      const dowIdx = dt.getDay();
      const isSun = (dowIdx === 0);
      const rawCode = emp ? String((emp.days || {})[String(d)] || (emp.days || {})[d] || '').trim() : '';
      const detail = emp && emp.dayDetails ? ((emp.dayDetails[String(d)] || emp.dayDetails[d]) || {}) : {};
      const hasData = (rawCode && rawCode !== '-') || detail.inTime || detail.outTime;

      let inTime = detail.inTime || '—';
      let outTime = detail.outTime || '—';
      let lateMin = detail.lateMin || 0;
      let earlyMin = detail.earlyMin || 0;
      let otMin = detail.otMin || 0;
      let duration = detail.totDuration || detail.duration || '—';

      let code = '—';
      let statusColor = '#64748B';
      let tag = 'No Data';

      if (emp && isEmpTerminated(emp, year, monthIdx)) {
        code = 'T';
        tag = 'Left / Terminated';
        statusColor = '#DC2626';
      } else if (!hasData) {
        code = isSun ? 'WO' : '—';
        tag = isSun ? 'Weekly Off' : 'No Ingested Data';
        statusColor = '#64748B';
      } else if (isSun || /^WO\b/i.test(rawCode) || rawCode.toUpperCase() === 'SWO') {
        code = 'WO';
        tag = 'Weekly Off';
        statusColor = '#64748B';
      } else if (/^A\b|^\d{1,2}A\b|^DA\b|LOP/i.test(rawCode)) {
        code = 'A';
        tag = 'Absent';
        statusColor = '#DC2626';
      } else if (/MP|MISS/i.test(rawCode)) {
        code = 'MP';
        tag = 'Missing Punch';
        statusColor = '#0284C7';
      } else if (lateMin > 0 || rawCode.toUpperCase().includes('LT')) {
        code = rawCode.toUpperCase().includes('LT') ? rawCode : `LT-${lateMin}`;
        tag = `Late by ${lateMin || 0}m`;
        statusColor = '#D97706';
      } else if (earlyMin > 0 || rawCode.toUpperCase().includes('EG')) {
        code = rawCode.toUpperCase().includes('EG') ? rawCode : `EG-${earlyMin}`;
        tag = `Early Out ${earlyMin || 0}m`;
        statusColor = '#7C3AED';
      } else if (/^H\b/i.test(rawCode)) {
        code = 'H';
        tag = 'Holiday';
        statusColor = '#3B82F6';
      } else {
        code = rawCode || 'P';
        tag = 'Present';
        statusColor = '#059669';
      }

      days.push({
        day: d,
        dow: dows[dowIdx],
        dowName: fullDows[dowIdx],
        code: code,
        inTime: inTime,
        outTime: outTime,
        itTime: inTime,
        otTime: outTime,
        ltBy: lateMin ? `${lateMin} mins` : '0 mins',
        earlyOutBy: earlyMin ? `${earlyMin} mins` : '0 mins',
        totalTime: duration,
        grossTime: duration,
        ot: otMin ? `${Math.round(otMin / 60)} hrs` : '0 hrs',
        shift: emp ? (emp.shift || '—') : '—',
        tag: tag,
        statusColor: statusColor,
        gateIn: inTime !== '—' ? inTime : '—',
        gateOut: outTime !== '—' ? outTime : '—',
        auditNotes: emp && hasData ? `Biometric Log (Punch #${emp.punc || '—'})` : 'No ingested log for this date'
      });
    }
    return days;
  }

  const CEO_ORGS = {
    yashhonda: YASH_HONDA,
    hairport: HAIRPORT
  };

  window.CEO_ORGS = CEO_ORGS;
  window.getBrandRosterForCeo = getBrandRoster;
  window.getStatsForBrandAndDate = (brandKey, dateObj, isMtd) => {
    const d = dateObj || new Date();
    return computeStats(brandKey, d.getDate(), isMtd, d.getFullYear(), d.getMonth());
  };
  window.getDailyStatsForDate = (brandKey, dateObj) => {
    const d = dateObj || new Date();
    return computeStats(brandKey, d.getDate(), false, d.getFullYear(), d.getMonth());
  };
  window.getMtdStatsForDate = (brandKey, dateObj) => {
    const d = dateObj || new Date();
    return computeStats(brandKey, d.getDate(), true, d.getFullYear(), d.getMonth());
  };
  window.getHotspotsForBrand = (brandKey, dateObj) => computeHotspots(brandKey, dateObj || new Date());
  window.getCandidatesForBrandMetric = getCandidatesForBrandMetric;
  window.getRealEmployeeLedger = getRealEmployeeLedger;

})(typeof window !== 'undefined' ? window : this);
