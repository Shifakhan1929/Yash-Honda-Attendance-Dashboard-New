// Date and Calendar helper utilities matching dashboard-v1.html logic verbatim

import { CURRENT_YEAR, MONTHS, CALENDAR_WEEKDAYS } from './constants.js';

export function getCalendarDaysInfo(monthIdx = 9, year = CURRENT_YEAR) {
  const m = MONTHS[monthIdx] || { year, days: 30 };
  const yr = year || m.year || CURRENT_YEAR;
  const firstDow = new Date(yr, monthIdx, 1).getDay(); // 0=Sun .. 6=Sat
  const daysOfWeek = [];
  for (let i = 0; i < 7; i++) {
    daysOfWeek.push(CALENDAR_WEEKDAYS[(firstDow + i) % 7]);
  }
  const sundays = [];
  const dim = (monthIdx === 1) ? ((yr % 4 === 0 && (yr % 100 !== 0 || yr % 400 === 0)) ? 29 : 28) : (m.days || 31);
  for (let d = 1; d <= dim; d++) {
    if (daysOfWeek[(d - 1) % 7] === 'Sun') sundays.push(d);
  }
  return { daysOfWeek, sundays, totalDays: dim };
}

export function formatMasterDate(raw) {
  if (!raw || raw === '-' || raw === '—') return '—';
  let str = String(raw).trim().replace(/[\sT]00:00:00(\.000Z)?$/, '');
  let m = str.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  if (m) {
    const mon = months[parseInt(m[2], 10) - 1] || m[2];
    return `${m[3]}-${mon}-${m[1]}`;
  }
  m = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (m) {
    const day = m[1].padStart(2, '0');
    const mon = months[parseInt(m[2], 10) - 1] || m[2];
    return `${day}-${mon}-${m[3]}`;
  }
  return str;
}

export function parseDateRobust(val) {
  if (!val) return null;
  if (val instanceof Date) return val;
  let s = String(val).trim();
  if (!s || s === '-' || s.toUpperCase() === 'DONE') return null;
  s = s.replace(/(\d+)(st|nd|rd|th)/i, '$1');
  s = s.replace(/-/g, ' ');
  const d = new Date(s);
  if (!isNaN(d.getTime())) return d;
  return null;
}

export function isEmployeeNewJoiner(emp, monthIdx = 9, rules = {}) {
  if (!emp) return false;
  const maxDays = (rules && rules.newJoinerDays) ? Number(rules.newJoinerDays) : 60;
  if (emp.doj) {
    const d = parseDateRobust(emp.doj);
    if (d) {
      const curMonth = MONTHS[monthIdx] || { year: CURRENT_YEAR, days: 30 };
      const refDate = new Date(curMonth.year, monthIdx, curMonth.days);
      const diffDays = (refDate.getTime() - d.getTime()) / (1000 * 60 * 60 * 24);
      return diffDays >= -5 && diffDays <= maxDays;
    }
  }
  return emp.newJoiner === true;
}

export function getIstCutoffUtcMs(lockDays = 14) {
  const istMs = Date.now() + (330 * 60 * 1000); // UTC+5:30
  const dt = new Date(istMs);
  const todayIstUtc = Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate());
  return todayIstUtc - (lockDays * 86400 * 1000);
}

export function isDatePastLockWindowClient(year, monthIdx, dayNum, lockDays = 14) {
  const y = Number(year || CURRENT_YEAR);
  const m = Number(monthIdx);
  const d = Number(dayNum);
  if (!Number.isInteger(m) || !Number.isInteger(d) || d < 1 || d > 31) return false;
  const targetUtc = Date.UTC(y, m, d);
  return targetUtc <= getIstCutoffUtcMs(lockDays);
}

export function isCellLockedForEdit(empObj, year, monthIdx, dayNum, lockDays = 14) {
  if (!isDatePastLockWindowClient(year, monthIdx, dayNum, lockDays)) return false;
  const mStr = String(monthIdx);
  const val = (empObj && empObj.monthlyDays && empObj.monthlyDays[mStr] && empObj.monthlyDays[mStr][dayNum])
    || (empObj && empObj.days && empObj.days[dayNum]);
  const hasVal = val !== undefined && val !== null && String(val).trim() !== '' && String(val).trim() !== '-';
  const lockedInMonth = Boolean(empObj && empObj.lockedMonths && empObj.lockedMonths[mStr]);
  return lockedInMonth || hasVal;
}

export function calculateGraceTime(timeStr, deltaMins) {
  if (!timeStr || !timeStr.includes(':')) return '';
  const parts = timeStr.split(':');
  let totalM = (parseInt(parts[0], 10) || 0) * 60 + (parseInt(parts[1], 10) || 0) + deltaMins;
  if (totalM < 0) totalM += 1440;
  totalM = totalM % 1440;
  const h = Math.floor(totalM / 60);
  const m = totalM % 60;
  const ampm = h >= 12 ? 'PM' : 'AM';
  const dispH = h % 12 === 0 ? 12 : h % 12;
  return `${String(dispH).padStart(2, '0')}:${String(m).padStart(2, '0')} ${ampm}`;
}

export function formatHoursToHoursMins(valInHours) {
  if (valInHours == null || isNaN(valInHours)) return '0 hours : 00 mins';
  const num = Number(valInHours);
  const isNegative = num < 0;
  const totalMins = Math.round(Math.abs(num) * 60);
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  const prefix = isNegative ? '-' : '';
  return `${prefix}${h} hours : ${String(m).padStart(2, '0')} mins`;
}

export function getEmployeeKey(emp) {
  if (!emp) return '';
  if (emp.empKey) return String(emp.empKey).trim();
  if (emp.punc != null && String(emp.punc).trim() !== '') {
    return 'punc_' + String(emp.punc).trim();
  }
  if (emp.sl != null && String(emp.sl).trim() !== '') {
    return 'sl_' + String(emp.sl).trim();
  }
  return 'name_' + String(emp.name || '').trim().toLowerCase();
}
