// Official Bank-Grade Payslip Engine matching dashboard-v1.html verbatim

import { MONTHS, CURRENT_YEAR } from './constants.js';
import { getEmployeeDayBiometric } from './attendanceCalculations.js';
import { getCalendarDaysInfo } from './dateHelpers.js';

export function calculateEmployeePayslip(emp, targetMonthIdx = 9, rules = {}) {
  if (!emp) return null;

  const curMonth = MONTHS[targetMonthIdx] || { name: 'October', year: CURRENT_YEAR, days: 31 };
  const totalDays = curMonth.days || 31;
  const monthYear = `${(curMonth.name || 'October').toUpperCase()} ${curMonth.year || CURRENT_YEAR}`;
  const docRef = `YH/PAY/${curMonth.year || CURRENT_YEAR}${String(targetMonthIdx + 1).padStart(2, '0')}/${String(emp.punc || '101').padStart(4, '0')}`;
  const { sundays } = getCalendarDaysInfo(targetMonthIdx, curMonth.year || CURRENT_YEAR);

  let pCount = 0;
  let woCount = 0;
  let aCount = 0;
  let lateCount = 0;
  let otHours = 0;

  for (let d = 1; d <= totalDays; d++) {
    const isSun = sundays.includes(d);
    const bio = getEmployeeDayBiometric(emp, d, rules, isSun);
    const uSt = String(bio.status || (emp.days && emp.days[String(d)]) || (isSun ? 'WO' : 'P')).toUpperCase();
    if (/\b(P|PRESENT|LT|EG|NJ|FLEX)\b/i.test(uSt)) pCount++;
    if (/\b(WO|SWO|SUN)\b/i.test(uSt)) woCount++;
    if (/\b(A|ABSENT|LOP)\b/i.test(uSt)) aCount++;
    if (bio.lateMin > 0) lateCount++;
    if (bio.otMin > 0) otHours += (bio.otMin / 60);
  }

  let latCut = 0;
  if (rules.enableLateDeduction !== false) {
    if (lateCount >= (rules.tier2LateCount || 6)) latCut = (rules.tier2DeductionDays || 1.0);
    else if (lateCount >= (rules.tier1LateCount || 3)) latCut = (rules.tier1DeductionDays || 0.5);
  }
  const netPaidDays = Math.max(0, pCount + woCount - latCut);

  // Designation-based Benchmark Salary
  let baseGross = Number(emp.salary) || 24000;
  if (!emp.salary || emp.salary === 0) {
    const desigLower = (emp.desig || '').toLowerCase();
    if (/manager|incharge|lead/i.test(desigLower)) baseGross = 38000;
    else if (/advisor|consultant|executive|accountant/i.test(desigLower)) baseGross = 26000;
    else if (/technician|electrician|mechanic/i.test(desigLower)) baseGross = 22000;
    else if (/helper|peon|washer/i.test(desigLower)) baseGross = 16000;
    else baseGross = 24000;
  }

  const perDaySalary = baseGross / totalDays;
  const perHourSalary = perDaySalary / 8;

  // Earnings Components
  const basic = Math.round(baseGross * 0.50);
  const hra = Math.round(baseGross * 0.25);
  const conveyance = Math.round(baseGross * 0.15);
  const specialAllow = Math.round(baseGross * 0.10);
  const otPay = Math.round(otHours * perHourSalary * 1.5);
  const grossEarn = basic + hra + conveyance + specialAllow + otPay;

  // Deductions Components
  const pf = Math.round(basic * 0.12);
  const pt = 200; // Maharashtra standard
  const esic = Math.round(grossEarn * 0.0075);
  const latePenaltyCut = Math.round(latCut * perDaySalary);
  const lopCut = Math.round(aCount * perDaySalary);
  const totalDeductions = pf + pt + esic + latePenaltyCut + lopCut;

  const netTakeHome = Math.max(0, grossEarn - totalDeductions);

  return {
    monthYear,
    docRef,
    totalDays,
    pCount,
    woCount,
    aCount,
    lateCount,
    otHours: otHours.toFixed(1),
    latCut,
    netPaidDays: netPaidDays.toFixed(1),
    baseGross,
    perDaySalary,
    earnings: {
      basic,
      hra,
      conveyance,
      specialAllow,
      otPay,
      grossEarn
    },
    deductions: {
      pf,
      pt,
      esic,
      latePenaltyCut,
      lopCut,
      totalDeductions
    },
    netTakeHome
  };
}
