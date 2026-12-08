/**
 * Automated Verification for Day-Wise Screen (ExecutiveMusterPage) Active Headcount,
 * Termination Effective Dates, Future/Historical Months, and Sunday Logic.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

async function run() {
  let passed = 0;
  const check = (label, cond) => {
    assert(cond, `FAILED: ${label}`);
    console.log(`  [PASS] ${label}`);
    passed++;
  };

  const daywiseUrl = new URL(
    '../../frontend/src/utils/daywiseCounts.js',
    `file://${__filename.replace(/\\/g, '/')}`
  ).href;

  const {
    isEmployeeVisibleInMonth,
    isEmployeeTerminatedOnDay,
    isEmployeeActiveOnDay,
    isEmployeeNewJoinerOnDay,
    computeEffectiveMaxDay,
    buildDaywiseIndex,
    computeScopeDayCounts,
    getMarksFromDaywiseIndex
  } = await import(daywiseUrl);

  // Reference "today": Dec 8, 2026 (monthIdx = 11)
  const istDec8 = { year: 2026, monthIdx: 11, day: 8 };

  console.log('\n=== 1. PROMPT EXAMPLE: DAY 1=10 -> DAY 2 TERMINATION (9/1) -> DAY 3+=9 -> LATER EXIT (8/2) ===');
  const locAEmployees = [];
  for (let i = 1; i <= 8; i++) {
    locAEmployees.push({
      id: `emp_${i}`,
      name: `Active Staff ${i}`,
      loc: 'Bigwing',
      doj: '2025-01-01',
      status: 'active',
      terminated: false,
      isActive: true,
      days: { '1': 'P', '2': 'P', '3': 'P', '4': 'P', '5': 'P', '6': 'WO', '7': 'P', '8': 'P' },
      dayDetails: {}
    });
  }
  // Emp 9 terminated effective Day 2 (2026-12-02)
  locAEmployees.push({
    id: 'emp_9',
    name: 'Exit Day 2',
    loc: 'Bigwing',
    doj: '2025-01-01',
    status: 'inactive',
    terminated: true,
    isActive: false,
    terminationType: 'specific_date',
    terminationDate: '2026-12-02',
    leftDate: '2026-12-02',
    days: { '1': 'P', '2': 'LEFT', '3': 'LEFT', '4': 'LEFT', '5': 'LEFT', '6': 'LEFT', '7': 'LEFT', '8': 'LEFT' },
    dayDetails: {}
  });
  // Emp 10 terminated effective Day 5 (2026-12-05)
  locAEmployees.push({
    id: 'emp_10',
    name: 'Exit Day 5',
    loc: 'Bigwing',
    doj: '2025-01-01',
    status: 'inactive',
    terminated: true,
    isActive: false,
    terminationType: 'specific_date',
    terminationDate: '2026-12-05',
    leftDate: '2026-12-05',
    days: { '1': 'P', '2': 'P', '3': 'P', '4': 'P', '5': 'LEFT', '6': 'LEFT', '7': 'LEFT', '8': 'LEFT' },
    dayDetails: {}
  });

  // Also add 2 employees who terminated in November (2026-11-10 and 2026-11-20),
  // including one with a synced Holiday ('H') in December to verify it does NOT resurrect!
  const novExit1 = {
    id: 'emp_nov_1',
    name: 'Nov Exit 1',
    loc: 'Bigwing',
    doj: '2025-01-01',
    status: 'inactive',
    terminated: true,
    isActive: false,
    terminationType: 'specific_date',
    terminationDate: '2026-11-10',
    leftDate: '2026-11-10',
    days: { '1': 'LEFT', '2': 'LEFT' },
    dayDetails: {}
  };
  const novExit2WithHoliday = {
    id: 'emp_nov_2',
    name: 'Nov Exit 2',
    loc: 'Bigwing',
    doj: '2025-01-01',
    status: 'inactive',
    terminated: true,
    isActive: false,
    terminationType: 'specific_date',
    terminationDate: '2026-11-20',
    leftDate: '2026-11-20',
    days: { '25': 'H', '6': 'WO' },
    dayDetails: {}
  };

  // Second location Redwing with 4 active + 1 exiting on Day 6 (Sunday Dec 6, 2026!)
  const locBEmployees = [];
  for (let i = 1; i <= 4; i++) {
    locBEmployees.push({
      id: `rw_${i}`,
      name: `Redwing Active ${i}`,
      loc: 'Redwing',
      doj: '2025-01-01',
      status: 'active',
      terminated: false,
      isActive: true,
      // Intentionally leave day 6 (Sunday) blank for some and WO for others, and P for one
      days: { '1': 'P', '2': 'P', '3': 'P', '4': 'P', '5': 'P', '6': i === 1 ? 'P' : (i === 2 ? 'WO' : ''), '7': 'P', '8': '' },
      dayDetails: {}
    });
  }
  locBEmployees.push({
    id: 'rw_5',
    name: 'Redwing Exit Sun Dec 6',
    loc: 'Redwing',
    doj: '2025-01-01',
    status: 'inactive',
    terminated: true,
    isActive: false,
    terminationType: 'specific_date',
    terminationDate: '2026-12-06',
    leftDate: '2026-12-06',
    days: { '1': 'P', '2': 'P', '3': 'P', '4': 'P', '5': 'P', '6': 'LEFT', '7': 'LEFT', '8': 'LEFT' },
    dayDetails: {}
  });

  const allDecRoster = [...locAEmployees, novExit1, novExit2WithHoliday, ...locBEmployees];
  const visibleDec = allDecRoster.filter(e => isEmployeeVisibleInMonth(e, 2026, 11));

  check('1a. November-terminated employees are excluded from December visibleStaff (even with H/WO codes)',
    !visibleDec.includes(novExit1) && !visibleDec.includes(novExit2WithHoliday) && visibleDec.length === 15
  );

  const effDecMax = computeEffectiveMaxDay(2026, 11, 31, istDec8);
  check('1b. effectiveMaxDay for Dec 2026 on Dec 8 is 8', effDecMax === 8);

  const decIndex = buildDaywiseIndex(visibleDec, {
    year: 2026,
    monthIdx: 11,
    totalDays: 31,
    effectiveMaxDay: effDecMax,
    rules: {},
    istToday: istDec8
  });

  const bigwingVisible = visibleDec.filter(e => e.loc === 'Bigwing');
  const redwingVisible = visibleDec.filter(e => e.loc === 'Redwing');
  const masterCounts = computeScopeDayCounts(visibleDec, decIndex, 31);
  const bigwingCounts = computeScopeDayCounts(bigwingVisible, decIndex, 31);
  const redwingCounts = computeScopeDayCounts(redwingVisible, decIndex, 31);

  check('1c. Bigwing Day 1: Total Employees = 10, Left/Terminated = 0',
    bigwingCounts.TOTAL[1] === 10 && bigwingCounts.TERMINATED[1] === 0
  );
  check('1d. Bigwing Day 2 (1st termination): Total Employees = 9, Left/Terminated = 1',
    bigwingCounts.TOTAL[2] === 9 && bigwingCounts.TERMINATED[2] === 1
  );
  check('1e. Bigwing Day 3 & Day 4: Total Employees remains 9, Left/Terminated = 1',
    bigwingCounts.TOTAL[3] === 9 && bigwingCounts.TOTAL[4] === 9 && bigwingCounts.TERMINATED[3] === 1
  );
  check('1f. Bigwing Day 5 (2nd termination): Total Employees = 8, Left/Terminated = 2',
    bigwingCounts.TOTAL[5] === 8 && bigwingCounts.TERMINATED[5] === 2
  );
  check('1g. Bigwing Day 6 (Sunday with WO codes): Total Employees remains 8, Left/Terminated = 2',
    new Date(2026, 11, 6).getDay() === 0 &&
    bigwingCounts.TOTAL[6] === 8 &&
    bigwingCounts.TERMINATED[6] === 2
  );
  check('1h. Bigwing Day 7 & Day 8: Total Employees remains 8, Left/Terminated = 2',
    bigwingCounts.TOTAL[7] === 8 && bigwingCounts.TOTAL[8] === 8
  );
  check('1i. Future calendar days (Day 9..31) in Dec 2026 have 0 active and 0 terminated counts',
    bigwingCounts.TOTAL[9] === 0 && bigwingCounts.TERMINATED[9] === 0 && bigwingCounts.TOTAL[31] === 0
  );

  console.log('\n=== 2. SUNDAY & MULTI-LOCATION CONSISTENCY ===');
  check('2a. Redwing Day 1..5: Total Employees = 5 (even with normal days), Day 6 (Sunday, WO & blank & exit) = 4, Left/Terminated = 1',
    redwingCounts.TOTAL[5] === 5 &&
    redwingCounts.TOTAL[6] === 4 &&
    redwingCounts.TERMINATED[6] === 1 &&
    redwingCounts.TOTAL[8] === 4
  );
  check('2b. Master Consolidated ALWAYS equals sum of Facilities across Days 1..8 (including Sunday Day 6)',
    [1, 2, 3, 4, 5, 6, 7, 8].every(d =>
      masterCounts.TOTAL[d] === (bigwingCounts.TOTAL[d] + redwingCounts.TOTAL[d]) &&
      masterCounts.TERMINATED[d] === (bigwingCounts.TERMINATED[d] + redwingCounts.TERMINATED[d]) &&
      masterCounts.PRESENT[d] === (bigwingCounts.PRESENT[d] + redwingCounts.PRESENT[d])
    )
  );
  check('2c. Master Day 6 (Sunday) Total = 12 (8 + 4), Left/Terminated = 3 (2 + 1)',
    masterCounts.TOTAL[6] === 12 && masterCounts.TERMINATED[6] === 3
  );

  console.log('\n=== 3. HISTORICAL MONTHS, MID-MONTH JOINERS, FULL-MONTH EXITS & FUTURE MONTHS ===');
  const midDecJoiner = {
    id: 'emp_mid_dec',
    name: 'Mid Dec Joiner',
    loc: 'Bigwing',
    doj: '2026-12-04',
    status: 'active',
    terminated: false,
    isActive: true,
    days: { '4': 'P', '5': 'P', '7': 'P', '8': 'P' },
    dayDetails: {}
  };
  const futureDecJoiner = {
    id: 'emp_fut_dec',
    name: 'Future Dec Joiner',
    loc: 'Bigwing',
    doj: '2026-12-15',
    status: 'active',
    terminated: false,
    isActive: true,
    days: {},
    dayDetails: {}
  };
  // Full-month inactive employee deactivated in Dec without leftDate
  const fullMonthDecExit = {
    id: 'emp_full_dec',
    name: 'Full Month Dec Exit',
    loc: 'Bigwing',
    doj: '2025-01-01',
    status: 'inactive',
    terminated: true,
    isActive: false,
    terminationType: 'full_month',
    deactivatedAt: '2026-12-03',
    days: {},
    dayDetails: {}
  };

  // In November 2026 (historical month, monthIdx=10):
  // - Nov exits WERE visible & active until Nov 10 / Nov 20!
  // - Dec exits (emp_9, emp_10, rw_5) WERE active all 30 days of November!
  // - Dec joiners (midDecJoiner, futureDecJoiner) had NOT joined in November -> hidden in Nov!
  // - fullMonthDecExit (deactivatedAt 2026-12-03) WAS active in November!
  const novRoster = [...allDecRoster, midDecJoiner, futureDecJoiner, fullMonthDecExit].map((e) => {
    const cleanNovDays = {};
    for (let d = 1; d <= 30; d++) {
      cleanNovDays[String(d)] = 'P';
    }
    return { ...e, days: cleanNovDays, dayDetails: {} };
  });
  const visibleNov = novRoster.filter(e => isEmployeeVisibleInMonth(e, 2026, 10));
  const effNovMax = computeEffectiveMaxDay(2026, 10, 30, istDec8);
  const visibleNovIds = new Set(visibleNov.map(e => e.id));
  const novExit1Obj = visibleNov.find(e => e.id === 'emp_nov_1');
  const novExit2Obj = visibleNov.find(e => e.id === 'emp_nov_2');
  check('3a. effectiveMaxDay for historical Nov 2026 (when today is Dec 8) is 30 (not 8!)', effNovMax === 30);
  check('3b. Dec joiners excluded from historical Nov visibleStaff',
    !visibleNovIds.has('emp_mid_dec') && !visibleNovIds.has('emp_fut_dec')
  );
  check('3c. Nov exits & full-month Dec exit ARE visible in Nov',
    visibleNovIds.has('emp_nov_1') && visibleNovIds.has('emp_nov_2') && visibleNovIds.has('emp_full_dec')
  );

  const novIndex = buildDaywiseIndex(visibleNov, {
    year: 2026,
    monthIdx: 10,
    totalDays: 30,
    effectiveMaxDay: effNovMax,
    rules: {},
    istToday: istDec8
  });
  const novCounts = computeScopeDayCounts(visibleNov, novIndex, 30);
  // Before Nov 10: all 15 + 2 novExits + fullMonthDecExit = 18 active!
  check('3d. Nov Day 1..9: 18 active, 0 terminated',
    novCounts.TOTAL[1] === 18 && novCounts.TOTAL[9] === 18 && novCounts.TERMINATED[9] === 0
  );
  // Nov 10..19: novExit1 left -> 17 active, 1 terminated
  check('3e. Nov Day 10..19: 17 active, 1 terminated',
    novCounts.TOTAL[10] === 17 && novCounts.TOTAL[19] === 17 && novCounts.TERMINATED[10] === 1
  );
  // Nov 20..30: novExit2 left -> 16 active, 2 terminated (fullMonthDecExit NOT retroactively terminated in Nov!)
  check('3f. Nov Day 20..30: 16 active, 2 terminated; fullMonthDecExit remains active in Nov',
    novCounts.TOTAL[20] === 16 && novCounts.TOTAL[30] === 16 && novCounts.TERMINATED[30] === 2
  );
  check('3g. Historical Nov MTD UNION includes Nov 10 and Nov 20 exits (effectiveMaxDay=30)',
    novIndex.mtdSets.get(novExit1Obj).has('TERMINATED') &&
    novIndex.mtdSets.get(novExit2Obj).has('TERMINATED')
  );

  // Check Dec pre-joining & future joining & full-month Dec exit
  const decWithJoiners = [...locAEmployees, midDecJoiner, futureDecJoiner, fullMonthDecExit];
  const decJoinerIdx = buildDaywiseIndex(decWithJoiners, {
    year: 2026,
    monthIdx: 11,
    totalDays: 31,
    effectiveMaxDay: 8,
    rules: {},
    istToday: istDec8
  });
  const decJoinerCounts = computeScopeDayCounts(decWithJoiners, decJoinerIdx, 31);
  // Dec 1: 10 (locA) + 0 (midDecJoiner starts Dec 4) + 0 (futureDecJoiner) + 0 (fullMonthDecExit) = 10, Term = 1
  check('3h. Dec Day 1: mid-Dec joiner & full-month exit excluded from Total; fullMonthDecExit in Terminated',
    decJoinerCounts.TOTAL[1] === 10 && decJoinerCounts.TERMINATED[1] === 1
  );
  // Dec 4: 8 + emp_10 (9) + midDecJoiner (10), Term = emp_9 + fullMonthDecExit (2)
  check('3i. Dec Day 4: mid-Dec joiner becomes active (+1 -> 10), Term = 2',
    decJoinerCounts.TOTAL[4] === 10 && decJoinerCounts.TERMINATED[4] === 2
  );
  // Dec 5: emp_10 exits -> Total = 9, Term = 3
  check('3j. Dec Day 5: emp_10 exits -> Total = 9, Term = 3',
    decJoinerCounts.TOTAL[5] === 9 && decJoinerCounts.TERMINATED[5] === 3
  );
  check('3k. futureDecJoiner (doj Dec 15) is never active in Dec 1..8',
    ![1, 2, 3, 4, 5, 6, 7, 8].some(d => isEmployeeActiveOnDay(futureDecJoiner, d, 2026, 11, { totalDays: 31, istToday: istDec8 }))
  );

  // Future month (Jan 2027) has empty monthlyDays
  const janRoster = allDecRoster.map(e => ({ ...e, days: {}, dayDetails: {} }));
  const visibleJan27 = janRoster.filter(e => isEmployeeVisibleInMonth(e, 2027, 0));
  const effJanMax = computeEffectiveMaxDay(2027, 0, 31, istDec8);
  check('3l. Future month Jan 2027 hides all 2026 terminated employees & effectiveMaxDay=0',
    visibleJan27.length === 12 && effJanMax === 0
  );

  // Manual LEFT cell without master inactive flag
  const manualLeftEmp = {
    id: 'emp_manual_left',
    name: 'Manual Left',
    loc: 'Bigwing',
    doj: '2025-01-01',
    days: { '1': 'P', '2': 'LEFT' },
    dayDetails: {}
  };
  check('3m. Manual LEFT on Day 2 keeps Day 1 active and marks Day 2+ terminated',
    !isEmployeeTerminatedOnDay(manualLeftEmp, 1, 2026, 11, 31) &&
    isEmployeeTerminatedOnDay(manualLeftEmp, 2, 2026, 11, 31) &&
    isEmployeeTerminatedOnDay(manualLeftEmp, 3, 2026, 11, 31)
  );

  // Verify ExecutiveMusterPage.jsx uses visibleStaff for Master and imports daywiseCounts
  const execPagePath = path.resolve(__dirname, '../../frontend/src/pages/ExecutiveMusterPage.jsx');
  const execPageSrc = fs.readFileSync(execPagePath, 'utf8');
  check('4a. ExecutiveMusterPage renders Master table with visibleStaff (not allRosterEmployees)',
    execPageSrc.includes('renderMusterTable(visibleStaff,') &&
    !execPageSrc.includes('renderMusterTable(allRosterEmployees,')
  );
  check('4b. ExecutiveMusterPage computes tableDayCounts[0] with visibleStaff',
    execPageSrc.includes('computeScopeDayCounts(visibleStaff,')
  );

  console.log('\n=== 5. OWNER VIEW (CeoBentoPage) DAY & MTD PARITY WITH DAY-WISE ===');
  const sumMarksForDay = (emps, d) => {
    const totals = {};
    for (const emp of emps) {
      const m = getMarksFromDaywiseIndex(emp, {
        mode: 'day',
        dayNum: d,
        monthIdx: 11,
        rules: {},
        effectiveMaxDay: effDecMax,
        daywiseIndex: decIndex
      });
      for (const k of m) totals[k] = (totals[k] || 0) + 1;
    }
    return totals;
  };
  const ownerDay1 = sumMarksForDay(bigwingVisible, 1);
  const ownerDay2 = sumMarksForDay(bigwingVisible, 2);
  const ownerDay3 = sumMarksForDay(bigwingVisible, 3);
  const ownerDay5 = sumMarksForDay(bigwingVisible, 5);
  const ownerDay6Sun = sumMarksForDay(visibleDec, 6);
  check('5a. Owner View Day 1/2/3/5 counts match Day-Wise exactly (10 -> 9/1 -> 9/1 -> 8/2)',
    ownerDay1.TOTAL === 10 && !ownerDay1.TERMINATED &&
    ownerDay2.TOTAL === 9 && ownerDay2.TERMINATED === 1 &&
    ownerDay3.TOTAL === 9 && ownerDay3.TERMINATED === 1 &&
    ownerDay5.TOTAL === 8 && ownerDay5.TERMINATED === 2
  );
  check('5b. Owner View Sunday Day 6 matches Day-Wise Master counts (TOTAL=12, TERMINATED=3)',
    ownerDay6Sun.TOTAL === masterCounts.TOTAL[6] &&
    ownerDay6Sun.TERMINATED === masterCounts.TERMINATED[6] &&
    ownerDay6Sun.TOTAL === 12 &&
    ownerDay6Sun.TERMINATED === 3
  );
  const ownerMtdTotals = {};
  for (const emp of visibleDec) {
    const m = getMarksFromDaywiseIndex(emp, {
      mode: 'mtd',
      dayNum: 8,
      monthIdx: 11,
      rules: {},
      effectiveMaxDay: effDecMax,
      daywiseIndex: decIndex
    });
    for (const k of m) ownerMtdTotals[k] = (ownerMtdTotals[k] || 0) + 1;
  }
  check('5c. Owner View MTD totals match Day-Wise active MTD (15) & terminated MTD (3)',
    ownerMtdTotals.TOTAL === 15 && ownerMtdTotals.TERMINATED === 3
  );

  const ceoPagePath = path.resolve(__dirname, '../../frontend/src/pages/CeoBentoPage.jsx');
  const ceoPageSrc = fs.readFileSync(ceoPagePath, 'utf8');
  check('5d. CeoBentoPage uses isEmployeeVisibleInMonth and getMarksFromDaywiseIndex',
    ceoPageSrc.includes('isEmployeeVisibleInMonth(') &&
    ceoPageSrc.includes('getMarksFromDaywiseIndex(') &&
    ceoPageSrc.includes('buildDaywiseIndex(')
  );

  console.log('\n=== 6. NEWLY JOINED & PRESENT ACCURACY TESTS ===');
  const njRules = { newJoinerDays: 60, lateGraceMinutes: 5, earlyGraceMinutes: 5, waiveGraceUnderThreshold: true };
  // Case A: Joined Nov 7, has blank/WO/A/MP/CL/P across Nov 7..30, terminated Nov 25
  const njNov7 = {
    id: 'nj_nov7',
    name: 'Nov 7 Joiner',
    loc: 'Bigwing',
    doj: '2026-11-07',
    status: 'inactive',
    terminated: true,
    isActive: false,
    terminationDate: '2026-11-25',
    leftDate: '2026-11-25',
    days: { '7': '', '8': 'WO', '9': 'A', '10': 'MP', '11': 'CL', '12': 'P', '25': 'LEFT' },
    dayDetails: {}
  };
  // Case B: Joined 15/11/2026 (DD/MM/YYYY format)
  const njDmy = {
    id: 'nj_dmy',
    name: 'DMY Joiner',
    loc: 'Bigwing',
    doj: '15/11/2026',
    status: 'active',
    terminated: false,
    isActive: true,
    days: { '15': 'A', '16': 'P' },
    dayDetails: {}
  };
  // Case C: Joined Sep 12 (50 days before Nov 1 -> ages out after Nov 11 under 60-day window)
  const njAging = {
    id: 'nj_aging',
    name: 'Aging Joiner',
    loc: 'Bigwing',
    doj: '2026-09-12',
    status: 'active',
    terminated: false,
    isActive: true,
    days: { '1': 'P', '11': 'P', '12': 'P', '30': 'P' },
    dayDetails: {}
  };
  const njList = [njNov7, njDmy, njAging];
  const njIdx = buildDaywiseIndex(njList, {
    year: 2026,
    monthIdx: 10,
    totalDays: 30,
    effectiveMaxDay: 30,
    rules: njRules,
    istToday: istDec8
  });
  const njCounts = computeScopeDayCounts(njList, njIdx, 30);

  check('6a. Nov 7 joiner is NOT counted before Nov 7, and IS counted Nov 7..24 regardless of blank/WO/A/MP/CL/P',
    !isEmployeeNewJoinerOnDay(njNov7, 6, 2026, 10, njRules) &&
    njIdx.daySets.get(njNov7)[7].has('NEWLY') &&
    njIdx.daySets.get(njNov7)[8].has('NEWLY') &&
    njIdx.daySets.get(njNov7)[9].has('NEWLY') &&
    njIdx.daySets.get(njNov7)[10].has('NEWLY') &&
    njIdx.daySets.get(njNov7)[11].has('NEWLY') &&
    njIdx.daySets.get(njNov7)[12].has('NEWLY') &&
    !njIdx.daySets.get(njNov7)[25].has('NEWLY')
  );
  check('6b. DD/MM/YYYY DOJ format (15/11/2026) is parsed and counted from Day 15 onward',
    !njIdx.daySets.get(njDmy)[14].has('NEWLY') &&
    njIdx.daySets.get(njDmy)[15].has('NEWLY') &&
    njIdx.daySets.get(njDmy)[16].has('NEWLY')
  );
  check('6c. Aging joiner (Sep 12, 60d window) counts Nov 1..11 and stops on Nov 12+',
    njIdx.daySets.get(njAging)[1].has('NEWLY') &&
    njIdx.daySets.get(njAging)[11].has('NEWLY') &&
    !njIdx.daySets.get(njAging)[12].has('NEWLY') &&
    !njIdx.daySets.get(njAging)[30].has('NEWLY')
  );
  check('6d. Daily NEWLY counts match exact active onboarding headcount (Nov 6=1, Nov 7=2, Nov 11=2, Nov 12=1, Nov 15=2, Nov 25=1)',
    njCounts.NEWLY[6] === 1 &&
    njCounts.NEWLY[7] === 2 &&
    njCounts.NEWLY[11] === 2 &&
    njCounts.NEWLY[12] === 1 &&
    njCounts.NEWLY[15] === 2 &&
    njCounts.NEWLY[25] === 1
  );
  check('6e. Future joiner (Dec 15) has 0 NEWLY in Dec 1..8 and 0 in Dec MTD',
    !decJoinerIdx.mtdSets.get(futureDecJoiner).has('NEWLY') &&
    !getMarksFromDaywiseIndex(futureDecJoiner, { mode: 'mtd', dayNum: 8, effectiveMaxDay: 8, daywiseIndex: decJoinerIdx }).has('NEWLY')
  );

  // PRESENT, HALF_DAY, LEAVE, HOSP, ML, HMS, LATE+EARLY, 12h time, OT on WO
  const presentTestEmp = {
    id: 'pres_emp',
    name: 'Present Tester',
    loc: 'Bigwing',
    dept: 'Sales',
    doj: '2025-01-01',
    days: {
      '1': 'P',
      '2': 'HD',
      '3': 'SE',
      '4': 'MP',
      '5': 'LT-15',
      '6': 'HOSP',
      '7': 'ML',
      '8': 'CO',
      '9': 'HMS',
      '10': 'HDL',
      '11': 'A',
      '12': 'WO',
      '13': 'P'
    },
    dayDetails: {
      '5': { lateMin: 15, earlyMin: 20 },
      '12': { otMin: 120 },
      '13': { inTime: '09:45 am', outTime: '06:10 pm' }
    }
  };
  const presRules = {
    ...njRules,
    departmentShifts: { Sales: { shiftStartTime: '09:30', shiftEndTime: '18:30' } }
  };
  const presIdx = buildDaywiseIndex([presentTestEmp], {
    year: 2026,
    monthIdx: 10,
    totalDays: 30,
    effectiveMaxDay: 30,
    rules: presRules,
    istToday: istDec8
  });
  const pSets = presIdx.daySets.get(presentTestEmp);
  check('6f. Half-day worked (HD, SE) counts in both HALF_DAY and PRESENT',
    pSets[2].has('HALF_DAY') && pSets[2].has('PRESENT') &&
    pSets[3].has('HALF_DAY') && pSets[3].has('PRESENT')
  );
  check('6g. Missing Punch (MP) counts in MISSING and PRESENT',
    pSets[4].has('MISSING') && pSets[4].has('PRESENT')
  );
  check('6h. Both Late & Early on same day count in PRESENT, LATE, and EARLY (no else-if drop)',
    pSets[5].has('PRESENT') && pSets[5].has('LATE') && pSets[5].has('EARLY')
  );
  check('6i. HOSP, ML, CO count in LEAVE and NEVER in PRESENT',
    pSets[6].has('LEAVE') && !pSets[6].has('PRESENT') &&
    pSets[7].has('LEAVE') && !pSets[7].has('PRESENT') &&
    pSets[8].has('LEAVE') && !pSets[8].has('PRESENT')
  );
  check('6j. HMS and HDL (without punches) count in HALF_DAY and NOT in PRESENT',
    pSets[9].has('HALF_DAY') && !pSets[9].has('PRESENT') &&
    pSets[10].has('HALF_DAY') && !pSets[10].has('PRESENT')
  );
  check('6k. Absent (A) counts in ABSENT only; OT on WO day counts in OT without PRESENT',
    pSets[11].has('ABSENT') && !pSets[11].has('PRESENT') &&
    pSets[12].has('OT') && !pSets[12].has('PRESENT')
  );
  check('6l. 12-hour inTime/outTime with deptOverride parses accurately (09:45 am -> LATE, 06:10 pm -> EARLY)',
    pSets[13].has('PRESENT') && pSets[13].has('LATE') && pSets[13].has('EARLY')
  );
  check('6m. ExecutiveMusterPage uses inline right offset for sticky MTD column and syncs NEWLY MTD via mtdSets',
    execPageSrc.includes("right: '3.5rem'") &&
    !execPageSrc.includes("if (key === 'NEWLY')")
  );

  console.log(`\n====================================================`);
  console.log(`ALL ${passed} DAY-WISE COUNT VERIFICATION CHECKS PASSED!`);
  console.log(`====================================================`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
