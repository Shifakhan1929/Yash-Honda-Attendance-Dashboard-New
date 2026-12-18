import { resolveDurationThresholdsMin, resolveConfiguredSinglePunchStatus } from './attendanceCalculations.js';

/**
 * Resolve the effective status displayed on the Employee Screen for a given day,
 * staying consistent with Admin screen statuses (including MP / A / P / HD for
 * Single Punch days from either rules or manual overrides).
 */
export function resolveEssDayStatus({
  bio = {},
  rawCode = '',
  emp = null,
  rules = {},
  scheduledSpanMinutes = 540
} = {}) {
  const cleanRaw = String(rawCode || '').trim().toUpperCase();
  const bioSt = String(bio?.status || '').trim().toUpperCase();
  const hasIn = Boolean(bio?.inTime);
  const hasOut = Boolean(bio?.outTime);

  if ((hasIn && !hasOut) || (!hasIn && hasOut)) {
    const explicitStatus = (cleanRaw && cleanRaw !== '-')
      ? cleanRaw
      : ((bioSt && bioSt !== '-') ? bioSt : '');
    if (explicitStatus) {
      return explicitStatus;
    }
    return resolveConfiguredSinglePunchStatus(emp, bio, rules);
  }

  if (hasIn && hasOut) {
    const effectiveRaw = (bioSt && bioSt !== '-' && bioSt !== 'MP') ? bioSt : cleanRaw;
    if (effectiveRaw === 'HD' || effectiveRaw === 'HALF') return 'HD';
    if (effectiveRaw === 'A' || effectiveRaw === 'LOP' || effectiveRaw === 'ABSENT') return 'A';
    if (effectiveRaw === 'WO' || effectiveRaw === 'SWO' || effectiveRaw === 'H') return effectiveRaw;
    if (/^(PL|CL|SL|EL|L|HDL)\b/.test(effectiveRaw)) return effectiveRaw;
    // Honor the authoritative reconciled status (P, LT-*, EG-*) instead of recomputing
    // against a fallback shift span that can disagree with shiftHourThresholds / Muster.
    if (effectiveRaw === 'P' || effectiveRaw === 'PRESENT') return 'P';
    if (effectiveRaw.startsWith('LT') || effectiveRaw.startsWith('EG')) return 'P';

    let mins = Number(bio?.durationMin || 0);
    if (mins <= 0 && bio?.duration && String(bio.duration).includes(':')) {
      const dp = String(bio.duration).split(':').map(Number);
      if (!isNaN(dp[0]) && !isNaN(dp[1])) mins = dp[0] * 60 + dp[1];
    }
    if (mins > 0) {
      const { absentCeilingMin, fullDayMin } = resolveDurationThresholdsMin(rules, bio?.requiredMinutes || scheduledSpanMinutes);
      if (mins >= fullDayMin) return 'P';
      if (mins >= absentCeilingMin) return 'HD';
      return 'A';
    }
    return 'P';
  }

  if (bioSt.startsWith('LT') || bioSt.startsWith('EG')) return 'P';
  if (cleanRaw.startsWith('LT') || cleanRaw.startsWith('EG')) return 'P';
  return bio?.status || cleanRaw || '-';
}

export function formatMinutesReadable(totalMinutes) {
  const m = Math.max(0, Math.round(Number(totalMinutes) || 0));
  const hrs = Math.floor(m / 60);
  const mins = m % 60;
  if (hrs > 0 && mins > 0) return `${hrs} hr${hrs !== 1 ? 's' : ''} ${mins} min${mins !== 1 ? 's' : ''}`;
  if (hrs > 0) return `${hrs} hr${hrs !== 1 ? 's' : ''}`;
  return `${mins} min${mins !== 1 ? 's' : ''}`;
}

function getLeaveDisplayName(statusCode) {
  const c = String(statusCode || '').trim().toUpperCase();
  if (/^PL\b/.test(c)) return 'Paid Leave (PL)';
  if (/^CL\b/.test(c)) return 'Casual Leave (CL)';
  if (/^SL\b/.test(c)) return 'Sick Leave (SL)';
  if (/^EL\b/.test(c)) return 'Earned Leave (EL)';
  return 'Approved Leave';
}

/**
 * Generates visual theme and clear, explanatory status copy for each screen
 * inside the Employee Self-Service portal (Present, Missing Punch, Half Day,
 * Absent, Weekly Off, Holiday, Leave, Half Day Leave, Field/Flexi/NJ).
 */
export function buildTodayStatusContent({
  todayStatus = '',
  todayRaw = '',
  todayBio = {},
  dayDetail = null,
  scheduledIn = '10:00',
  scheduledOut = '19:00',
  scheduledSpanMinutes = 540,
  rules = {}
}) {
  const uStatus = String(todayStatus || '').trim().toUpperCase();
  const uRaw = String(todayRaw || '').trim().toUpperCase();
  const inTime = todayBio?.inTime || '';
  const outTime = todayBio?.outTime || '';
  const durationStr = todayBio?.duration || '';
  const lateMin = Number(todayBio?.lateMin || 0);
  const earlyMin = Number(todayBio?.earlyMin || 0);
  const shiftWindow = `${scheduledIn} – ${scheduledOut}`;

  const reqMin = Number(todayBio?.requiredMinutes || scheduledSpanMinutes || 540);
  const { fullDayMin, halfDayMin, absentCeilingMin } = resolveDurationThresholdsMin(rules, reqMin);
  const effectiveAbsentMin = Math.max(halfDayMin, absentCeilingMin);
  const fullReqLabel = formatMinutesReadable(fullDayMin);
  const minHalfLabel = formatMinutesReadable(effectiveAbsentMin);

  // 0. Single Punch In (during the day / awaiting Punch Out): show Admin's configured Single Punch Policy status + crisp guidance
  if (inTime && !outTime && /^(?:MP|P|HD|A)\b/.test(uStatus) && !/^FILD\b|^FLEX\b|^NJ\b/.test(uStatus)) {
    const singleThemeByCode = {
      P: {
        style: { background: 'radial-gradient(ellipse at 30% 20%, #10b981 0%, #059669 45%, #065f46 100%)' },
        badgeColorHex: '#047857',
        statusText: 'PRESENT'
      },
      HD: {
        style: { background: 'radial-gradient(ellipse at 30% 20%, #f59e0b 0%, #d97706 45%, #b45309 100%)' },
        badgeColorHex: '#92400e',
        statusText: 'HALF DAY (HD)'
      },
      A: {
        style: { background: 'radial-gradient(ellipse at 30% 20%, #f43f5e 0%, #e11d48 45%, #9f1239 100%)' },
        badgeColorHex: '#9f1239',
        statusText: 'ABSENT'
      },
      MP: {
        style: { background: 'radial-gradient(ellipse at 30% 20%, #0284c7 0%, #0369a1 45%, #075985 100%)' },
        badgeColorHex: '#0369a1',
        statusText: 'MP (MISSING PUNCH)'
      }
    };
    const codeKey = uStatus.startsWith('HD') ? 'HD' : uStatus.startsWith('P') ? 'P' : uStatus.startsWith('A') ? 'A' : 'MP';
    const picked = singleThemeByCode[codeKey] || singleThemeByCode.MP;
    return {
      ...picked,
      titleText: 'Punched In — Awaiting Punch Out',
      subtitleText: `Punched In at ${inTime} (${shiftWindow} shift).`,
      statusNote: 'You have punched in for the day. Your final status will be calculated from your punch-out time and total worked duration.'
    };
  }

  // 1. Missing Punch (MP)
  if (/^MP\b|MISSING/.test(uStatus)) {
    let titleText = 'Single Biometric Punch Recorded';
    let subtitleText = `Only one punch scan was recorded for your ${shiftWindow} shift today.`;
    let statusNote = `Both Punch In and Punch Out scans are required to calculate completed hours (${fullReqLabel} needed for a full day). Please complete your second punch on the biometric device or ask HR/Admin to regularize today's attendance.`;

    if (inTime && !outTime) {
      titleText = 'Clocked In — Waiting for Punch Out';
      subtitleText = `Punch In recorded at ${inTime} for your ${shiftWindow} shift, but your Punch Out has not been synced yet.`;
      statusNote = `Today is temporarily held as Missing Punch (MP) until your Punch Out around ${scheduledOut} is captured. Once your exit punch syncs, total work hours will auto-update; if you already punched out on the machine, please notify HR/Admin for correction.`;
    } else if (!inTime && outTime) {
      titleText = 'Punch Out Recorded — Morning Punch In Missing';
      subtitleText = `Punch Out at ${outTime} is synced for your ${shiftWindow} shift, but no opening Punch In was captured.`;
      statusNote = `Without a starting Punch In scan, the system cannot verify total shift duration and flags today as Missing Punch (MP). Please ask HR/Admin or submit a regularization correction with your actual arrival time.`;
    }

    return {
      style: {
        background: 'radial-gradient(ellipse at 30% 20%, #0284c7 0%, #0369a1 45%, #075985 100%)'
      },
      badgeColorHex: '#0369a1',
      statusText: 'MP (MISSING PUNCH)',
      titleText,
      subtitleText,
      statusNote
    };
  }

  // 2. Present (including Late / Early / Field / Flexi / New Joiner)
  if (/^P\b|PRESENT|^NJ\b|^FILD\b|^FLEX\b/.test(uStatus)) {
    let statusText = 'PRESENT';
    if (/^NJ\b/.test(uStatus)) statusText = 'PRESENT (NEW JOINER)';
    else if (/^FILD\b/.test(uStatus)) statusText = 'PRESENT (FIELD DUTY)';
    else if (/^FLEX\b/.test(uStatus)) statusText = 'PRESENT (FLEXI)';

    let titleText = 'Present for Today — Shift Completed';
    let subtitleText = `Full-day attendance is verified for your ${shiftWindow} shift.`;
    let statusNote = `Your attendance for today has been verified and credited as a full 1.0 Present day in the monthly attendance muster.`;

    if (inTime && outTime) {
      if (lateMin > 0 && earlyMin > 0) {
        titleText = 'Present — Arrived Late & Left Early';
        subtitleText = `Punched In at ${inTime} (+${lateMin}m late) and Out at ${outTime} (${earlyMin}m early) • Total worked: ${durationStr || '—'}.`;
        statusNote = `Full Present credit is recorded against your ${shiftWindow} shift because worked hours met the requirement. However, +${lateMin}m late arrival and ${earlyMin}m early departure were logged under monthly punctuality tracking.`;
      } else if (lateMin > 0 || /LT|LATE/.test(uRaw)) {
        titleText = 'Present — Late Check-In Recorded';
        subtitleText = lateMin > 0
          ? `Punched In at ${inTime} (${lateMin} mins past shift start ${scheduledIn}) and Out at ${outTime} • Total: ${durationStr || '—'}.`
          : `Punched In at ${inTime} and Out at ${outTime} • Total worked: ${durationStr || '—'} (Marked Late against ${shiftWindow}).`;
        statusNote = `Your working hours qualified you for a Present day, so full day attendance is credited. Because check-in exceeded the allowed grace window${lateMin > 0 ? ` by ${lateMin} mins` : ''}, a Late (LT) mark is noted in your monthly tally.`;
      } else if (earlyMin > 0 || /EG|EARLY/.test(uRaw)) {
        titleText = 'Present — Early Check-Out Recorded';
        subtitleText = earlyMin > 0
          ? `Punched In at ${inTime} and Out at ${outTime} (${earlyMin} mins before shift end ${scheduledOut}) • Total: ${durationStr || '—'}.`
          : `Punched In at ${inTime} and Out at ${outTime} • Total worked: ${durationStr || '—'} (Marked Early Departure).`;
        statusNote = `You met the Present hours requirement for today's ${shiftWindow} shift. Because exit punch occurred ${earlyMin > 0 ? `${earlyMin} mins before ` : 'ahead of '}${scheduledOut}, an Early Goer (EG) mark is recorded in your monthly tally.`;
      } else {
        titleText = 'Present for Today — Shift Completed';
        subtitleText = `Punched In at ${inTime} and Punched Out at ${outTime}${durationStr ? ` • Total worked: ${durationStr}` : ''} (Shift: ${shiftWindow}).`;
        statusNote = `Both biometric punches are verified and your completed hours meet the full-day requirement (${fullReqLabel}). A full 1.0 Present day has been credited to your muster.`;
      }
    } else if (/^NJ\b/.test(uStatus)) {
      titleText = 'New Joiner Onboarding — Present Credited';
      subtitleText = `Marked under New Joiner (NJ) onboarding status for your ${shiftWindow} shift.`;
      statusNote = `Attendance is credited as Present while your biometric enrollment and onboarding setup are finalized.`;
    } else if (/^FILD\b/.test(uStatus)) {
      titleText = 'On Official Field Duty — Present';
      subtitleText = `Approved Field Duty attendance is active for today (${shiftWindow}).`;
      statusNote = `Field work outside the showroom/workshop is approved and counted as a full 1.0 Present day.`;
    } else if (/^FLEX\b/.test(uStatus)) {
      titleText = 'Flexible Duty Approved — Present';
      subtitleText = `Approved Flexi Duty attendance is recorded for today (${shiftWindow}).`;
      statusNote = `Your attendance for today is verified under Flexi Duty rules and credited as a full 1.0 Present day.`;
    }

    return {
      style: {
        background: 'radial-gradient(ellipse at 30% 20%, #10b981 0%, #059669 45%, #047857 100%)'
      },
      badgeColorHex: '#047857',
      statusText,
      titleText,
      subtitleText,
      statusNote
    };
  }

  // 3. Half Day (HD)
  if (/^HD\b|HALF/.test(uStatus)) {
    const titleText = inTime && outTime
      ? 'Half Day — Partial Shift Hours Logged'
      : 'Half Day Attendance Recorded';
    const subtitleText = inTime && outTime
      ? `Punched In at ${inTime} and Out at ${outTime} • Worked ${durationStr || 'partial hours'} out of your ${shiftWindow} shift.`
      : `Your attendance for today's ${shiftWindow} shift has been recorded as a Half Day (0.5 day credit).`;
    const statusNote = `Completed hours fell below the full-day threshold (${fullReqLabel}) while meeting the minimum ${minHalfLabel} required for Half Day credit (0.5 day). If you worked extra hours offline or have an approved permission, contact HR/Admin.`;

    return {
      style: {
        background: 'radial-gradient(ellipse at 30% 20%, #f59e0b 0%, #d97706 45%, #b45309 100%)'
      },
      badgeColorHex: '#92400e',
      statusText: 'HALF DAY (HD)',
      titleText,
      subtitleText,
      statusNote
    };
  }

  // 4. Weekly Off (WO / SWO)
  if (/^WO\b|SWO/.test(uStatus)) {
    const isSpecialWo = uStatus === 'SWO';
    return {
      style: {
        background: 'radial-gradient(ellipse at 30% 20%, #6366f1 0%, #4f46e5 45%, #312e81 100%)'
      },
      badgeColorHex: '#3730a3',
      statusText: isSpecialWo ? 'SPECIAL WEEKLY OFF' : 'WEEKLY OFF',
      titleText: isSpecialWo ? 'Special Weekly Off Granted' : 'Scheduled Rest Day / Weekly Off',
      subtitleText: isSpecialWo
        ? 'Today is credited as a Special Weekly Off (SWO) on your attendance muster.'
        : 'Today is your scheduled Weekly Off — no shift work or biometric check-in is required.',
      statusNote: 'Weekly rest days are automatically counted in your paid monthly muster. Enjoy your time off.'
    };
  }

  // 5. Public Holiday (H)
  if (/^H\b|HOLIDAY/.test(uStatus)) {
    return {
      style: {
        background: 'radial-gradient(ellipse at 30% 20%, #a855f7 0%, #7e22ce 45%, #581c87 100%)'
      },
      badgeColorHex: '#6b21a8',
      statusText: 'PUBLIC HOLIDAY',
      titleText: 'Official Dealership Holiday',
      subtitleText: 'Today is marked as a declared dealership holiday on the attendance calendar.',
      statusNote: 'No biometric Punch In or Punch Out is required today. Holiday credit is included automatically.'
    };
  }

  // 6. Half Day Leave (HDL) — keep check before general LEAVE
  if (/^HDL\b/.test(uStatus)) {
    return {
      style: {
        background: 'radial-gradient(ellipse at 30% 20%, #8b5cf6 0%, #6d28d9 45%, #4c1d95 100%)'
      },
      badgeColorHex: '#6b21a8',
      statusText: 'HALF DAY LEAVE',
      titleText: 'Approved Half-Day Leave + Working Half',
      subtitleText: inTime
        ? `Approved half-day leave paired with biometric activity (${inTime}${outTime ? ` – ${outTime}` : ''}) on ${shiftWindow}.`
        : `You have an approved half-day leave for today alongside one working half (${shiftWindow}).`,
      statusNote: 'Be sure to record both Punch In and Punch Out for the working half of your shift so total payable day credit combines smoothly.'
    };
  }

  // 7. Full Day Leave (PL / CL / SL / EL / L)
  if (/^PL\b|^CL\b|^SL\b|^EL\b|^L\b|LEAVE/.test(uStatus)) {
    const leaveLabel = getLeaveDisplayName(uStatus);
    return {
      style: {
        background: 'radial-gradient(ellipse at 30% 20%, #8b5cf6 0%, #7c3aed 45%, #5b21b6 100%)'
      },
      badgeColorHex: '#6b21a8',
      statusText: 'ON LEAVE',
      titleText: `${leaveLabel} Approved for Today`,
      subtitleText: `Your full-day ${leaveLabel.toLowerCase()} is approved and synced on the attendance muster.`,
      statusNote: 'No biometric punch is needed today. Your leave credit has already been applied to your monthly summary.'
    };
  }

  // 8. Absent / LOP / Shift Grace Missed / Short Hours
  const isAutoAbsentMissed = Boolean(dayDetail?.autoAbsentShiftMissed);
  const cutoffMins = Number(dayDetail?.cutoffMinutes || 60);
  const shiftStartShow = dayDetail?.shiftStart || scheduledIn;
  const isLop = uStatus === 'LOP' || uRaw === 'LOP';

  let absentStatusText = isLop ? 'LOP (LOSS OF PAY)' : 'ABSENT';
  let absentTitle = 'Marked Absent — No Biometric Punch Recorded';
  let absentSubtitle = `No Punch In or Punch Out has been recorded for your ${shiftWindow} shift today.`;
  let absentNote = `Since neither a biometric scan nor an approved leave/holiday is synced for today (${shiftWindow}), the status shows Absent. If you punched in recently on the machine, tap Refresh above or contact HR/Admin for assistance.`;

  if (isAutoAbsentMissed) {
    absentTitle = `Marked Absent — Missed ${cutoffMins}-Min Check-In Window`;
    absentSubtitle = `No Punch In was synced within ${cutoffMins} minutes of your ${shiftStartShow} shift start (${shiftWindow}).`;
    absentNote = `Attendance policy automatically marks Absent (A) when no check-in is received within ${cutoffMins} mins of shift start (${shiftStartShow}). If you are present on duty, punch on the biometric device and inform HR/Admin to update today's record.`;
  } else if (inTime && outTime) {
    absentTitle = 'Marked Absent — Minimum Shift Hours Not Met';
    absentSubtitle = `Punched In at ${inTime} and Out at ${outTime} (${durationStr || '00:00'} worked), which is below the ${minHalfLabel} Half-Day minimum.`;
    absentNote = `To receive Half Day credit (0.5 day), at least ${minHalfLabel} of work is required (${fullReqLabel} for Present). Because worked time fell short of that minimum, today was graded Absent. Contact HR/Admin if a scan is missing.`;
  } else if (isLop) {
    absentTitle = 'Loss of Pay (LOP) — Unpaid Absence';
    absentSubtitle = `Today is logged as Loss of Pay against your ${shiftWindow} shift.`;
    absentNote = `Loss of Pay (LOP) indicates an unexcused absence or leave beyond paid balance. Contact HR/Admin if leave adjustment is needed.`;
  }

  return {
    style: {
      background: 'radial-gradient(ellipse at 30% 20%, #f43f5e 0%, #e11d48 45%, #9f1239 100%)'
    },
    badgeColorHex: '#9f1239',
    statusText: absentStatusText,
    titleText: absentTitle,
    subtitleText: absentSubtitle,
    statusNote: absentNote
  };
}

/**
 * Generates concise explanatory helper text for rows inside the Monthly Attendance Report table.
 */
export function getLedgerStatusExplanation(row = {}, rules = {}) {
  const code = String(row.status || '').trim().toUpperCase();
  const inT = row.inTime || '';
  const outT = row.outTime || '';
  const lateMin = Number(row.lateMin || 0);
  const earlyMin = Number(row.earlyMin || 0);

  if (/^MP\b|MISSING/.test(code)) {
    if (inT && !outT) return { shortLabel: 'Punch-out missing', detail: `Punched in at ${inT}, awaiting punch-out scan` };
    if (!inT && outT) return { shortLabel: 'Punch-in missing', detail: `Punched out at ${outT}, morning punch-in missing` };
    return { shortLabel: 'Single punch only', detail: 'Only one biometric scan synced' };
  }
  if (/^LT|LATE/.test(code)) {
    return { shortLabel: lateMin > 0 ? `Late by ${lateMin}m` : 'Late arrival', detail: 'Arrived past shift start grace period' };
  }
  if (/^EG|EARLY/.test(code)) {
    return { shortLabel: earlyMin > 0 ? `Early out ${earlyMin}m` : 'Early exit', detail: 'Exited before scheduled shift end' };
  }
  if (/^HD\b|HALF/.test(code)) {
    const reqMin = Number(rules?.halfDayMinHours || 4.5) * 60;
    return { shortLabel: 'Half Day (0.5d)', detail: `Partial shift completed (${formatMinutesReadable(reqMin)}+ required)` };
  }
  if (/^P\b|PRESENT|^NJ\b|^FILD\b|^FLEX\b/.test(code)) {
    if (lateMin > 0 && earlyMin > 0) return { shortLabel: `Present (+${lateMin}m LT / -${earlyMin}m EG)`, detail: 'Full day Present with late arrival and early exit noted' };
    if (lateMin > 0) return { shortLabel: `Present (+${lateMin}m Late)`, detail: 'Full day Present with late arrival noted' };
    if (earlyMin > 0) return { shortLabel: `Present (-${earlyMin}m Early)`, detail: 'Full day Present with early exit noted' };
    return { shortLabel: 'Present (1.0d)', detail: 'Full shift completed and verified' };
  }
  if (/^WO\b|SWO/.test(code)) {
    return { shortLabel: code === 'SWO' ? 'Special Weekly Off' : 'Weekly Off', detail: 'Scheduled rest day — no punch needed' };
  }
  if (/^H\b|HOLIDAY/.test(code)) {
    return { shortLabel: 'Public Holiday', detail: 'Official dealership holiday — paid' };
  }
  if (/^HDL\b/.test(code)) {
    return { shortLabel: 'Half-Day Leave', detail: 'Approved half-day leave + working half' };
  }
  if (/^PL\b|^CL\b|^SL\b|^EL\b|^L\b|LEAVE/.test(code)) {
    return { shortLabel: getLeaveDisplayName(code), detail: 'Approved leave — no punch required' };
  }
  if (/^A\b|ABSENT|LOP/.test(code)) {
    if (inT && outT) return { shortLabel: 'Short hours (< Half Day)', detail: 'Worked hours fell below minimum Half Day threshold' };
    return { shortLabel: code === 'LOP' ? 'Loss of Pay' : 'Absent (No punch)', detail: 'No biometric punch or approved leave recorded' };
  }
  if (code === 'LEFT') {
    return { shortLabel: 'Separated / Exit', detail: 'Date falls after employee exit date' };
  }
  return { shortLabel: '', detail: '' };
}
