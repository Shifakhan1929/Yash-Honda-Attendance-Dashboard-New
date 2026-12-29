// Official Bank-Grade Payslip Engine matching dashboard-v1.html verbatim

import { MONTHS, CURRENT_YEAR } from './constants.js';
import { getEmployeeDayBiometric } from './attendanceCalculations.js';
import {
  getCalendarDaysInfo,
  isPreJoiningDate,
  isEmployeeInactive,
  isPostExitDate,
  isEmployeeHiddenInMonth
} from './dateHelpers.js';

export function calculateEmployeePayslip(emp, targetMonthIdx = 9, rules = {}) {
  if (!emp) return null;

  const curMonth = MONTHS[targetMonthIdx] || { name: 'October', year: CURRENT_YEAR, days: 31 };
  const targetYear = Number(emp._year || curMonth.year || CURRENT_YEAR);
  const { sundays, totalDays: calDays } = getCalendarDaysInfo(targetMonthIdx, targetYear);
  const totalDays = calDays || curMonth.days || 31;
  const monthYear = `${(curMonth.name || 'October').toUpperCase()} ${targetYear}`;
  const docRef = `YH/ATT/${targetYear}${String(targetMonthIdx + 1).padStart(2, '0')}/${String(emp.punc || '101').padStart(4, '0')}`;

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

  if (isEmployeeHiddenInMonth(emp, targetYear, targetMonthIdx)) {
    return {
      monthYear,
      docRef,
      totalDays,
      pCount: 0,
      woCount: 0,
      aCount: 0,
      lateCount: 0,
      otHours: '0.0',
      latCut: 0,
      netPaidDays: '0.0',
      baseGross,
      perDaySalary,
      inactiveForMonth: true,
      earnings: { basic: 0, hra: 0, conveyance: 0, specialAllow: 0, otPay: 0, grossEarn: 0 },
      deductions: { pf: 0, pt: 0, esic: 0, latePenaltyCut: 0, lopCut: 0, totalDeductions: 0 },
      netTakeHome: 0
    };
  }

  const inactiveEmp = isEmployeeInactive(emp);
  let activeWindowDays = 0;
  let pCount = 0;
  let woCount = 0;
  let aCount = 0;
  let lateCount = 0;
  let combinedPenaltyDays = 0;
  let otHours = 0;

  for (let d = 1; d <= totalDays; d++) {
    if (inactiveEmp) {
      if (isPreJoiningDate(emp.doj, targetYear, targetMonthIdx, d)) continue;
      if (isPostExitDate(emp, targetYear, targetMonthIdx, d)) continue;
    }
    activeWindowDays++;
    const isSun = sundays.includes(d);
    const bio = getEmployeeDayBiometric(emp, d, rules, isSun);
    const rawDetail = (emp.dayDetails && emp.dayDetails[String(d)]) || null;
    const uSt = String(bio.status || (emp.days && emp.days[String(d)]) || (isSun ? 'WO' : 'P')).toUpperCase();
    if (/\bLEFT\b/i.test(uSt)) continue;
    if (/\b(P|PRESENT|LT|EG|MP|MISS|LA|NJ|FLEX)\b/i.test(uSt)) pCount++;
    if (/^HWO\b/i.test(uSt)) { woCount += 0.5; pCount += 0.5; }
    else if (/\b(WO|SWO|SUN)\b/i.test(uSt)) woCount += 1;
    const isAbsentDay = /\b(A|ABSENT|LOP)\b/i.test(uSt);
    if (isAbsentDay) aCount++;
    if (bio.lateMin > 0) lateCount++;
    if (bio.otMin > 0) otHours += (bio.otMin / 60);

    const isProtectedDay = Boolean(rawDetail && (rawDetail.is_manual || rawDetail.approved_cr)) ||
      /^(WO|SWO|H|HMS|PL|CL|SL|EL|L|LEAVE|HDL|FILD|FLEX)$/.test(uSt);
    const isSinglePunchDay = Boolean(
      /MP|MISS/i.test(uSt) ||
      (rawDetail && !isProtectedDay && !isAbsentDay && (rawDetail.singlePunch || (rawDetail.inTime && !rawDetail.outTime)))
    );
    if (bio.lateMin > 0) combinedPenaltyDays++;
    if (bio.earlyMin > 0) combinedPenaltyDays++;
    if (isSinglePunchDay) combinedPenaltyDays++;
  }

  let latCut = 0;
  if (rules.enableLateDeduction !== false) {
    const t1 = Number(rules.tier1LateCount) || 3;
    const t1d = Number(rules.tier1DeductionDays) || 0.5;
    const t2 = Number(rules.tier2LateCount) || 6;
    const t2d = Number(rules.tier2DeductionDays) || 1.0;
    const multStep = Math.max(0, parseInt(rules.lateMultiplierStep, 10) || 0);
    const multDays = Number(rules.lateMultiplierDeductionDays ?? 0.5);
    if (combinedPenaltyDays >= t2) {
      const extraSteps = multStep > 0 ? Math.floor((combinedPenaltyDays - t2) / multStep) : 0;
      latCut = t2d + extraSteps * multDays;
    } else if (combinedPenaltyDays >= t1) {
      latCut = t1d;
    }
  }
  const woCap = rules.woCapMode === 'matchSundays'
    ? sundays.length
    : Math.max(0, Number(rules.absentToWoCount ?? 4));
  const sundayExtra = rules.enableAbsentToWo
    ? Math.max(0, Math.round((woCap - woCount) * 10) / 10)
    : 0;
  const netPaidDays = Math.max(0, Math.round((pCount + woCount + sundayExtra - latCut) * 10) / 10);

  // For full-month active staff keep exact benchmark gross; for mid-month exits pro-rate cleanly.
  const effectiveGrossBase = (inactiveEmp && activeWindowDays < totalDays)
    ? Math.round(baseGross * (activeWindowDays / totalDays))
    : baseGross;

  // Earnings Components
  const basic = Math.round(effectiveGrossBase * 0.50);
  const hra = Math.round(effectiveGrossBase * 0.25);
  const conveyance = Math.round(effectiveGrossBase * 0.15);
  const specialAllow = Math.round(effectiveGrossBase * 0.10);
  const otPay = Math.round(otHours * perHourSalary * 1.5);
  const grossEarn = basic + hra + conveyance + specialAllow + otPay;

  // Deductions Components
  const pf = Math.round(basic * 0.12);
  const pt = grossEarn > 0 ? 200 : 0; // Maharashtra standard when wages earned
  const esic = Math.round(grossEarn * 0.0075);
  const latePenaltyCut = Math.round(latCut * perDaySalary);
  const lopCut = Math.round(aCount * perDaySalary);
  const totalDeductions = Math.min(grossEarn, pf + pt + esic + latePenaltyCut + lopCut);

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
