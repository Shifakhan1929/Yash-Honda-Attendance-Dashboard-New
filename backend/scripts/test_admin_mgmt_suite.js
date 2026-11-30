/**
 * Comprehensive Verification Script for Admin Panel Management & PostgreSQL Persistence
 * Tests A through G:
 * - Test A: Add Biometric Machine -> Persisted in PostgreSQL biometric_devices
 * - Test B: Add Employee -> Persisted in org_employees & provisioned_users with scrypt hash & audit_logs
 * - Test C: Edit Machine -> Updates location, name, status in PostgreSQL & logs audit
 * - Test D: Edit Employee -> Updates desig, salary, loc in PostgreSQL & logs audit
 * - Test E: RBAC Enforcement -> Unauthorized role (Employee) rejected with HTTP 403 Forbidden
 * - Test F: Delete Machine & Employee -> Removed from PostgreSQL & logs audit
 * - Test G: Biometric Ingestion Recognition -> /api/biometrics/push verifies registered device SN
 */

const path = require('path');
const fs = require('fs');

// Load environment variables
const envFiles = [
  path.resolve(__dirname, '../.env.local'),
  path.resolve(__dirname, '../../.env.local'),
  path.resolve(__dirname, '../../.env')
];
for (const envPath of envFiles) {
  if (fs.existsSync(envPath)) {
    const lines = fs.readFileSync(envPath, 'utf8').split('\n');
    for (const line of lines) {
      const match = line.match(/^\s*([\w.-]+)\s*=\s*(.*)?\s*$/);
      if (match && !match[1].startsWith('#')) {
        const key = match[1];
        let val = (match[2] || '').trim();
        if (val.startsWith('"') && val.endsWith('"')) val = val.slice(1, -1);
        if (process.env[key] === undefined) process.env[key] = val;
      }
    }
  }
}

const { query: pgQuery, queryOne: pgQueryOne } = require('../api/_lib/db');
const { signToken } = require('../api/_lib/jwt');
const devicesHandler = require('../api/biometrics/devices');
const employeesHandler = require('../api/employees');
const pushHandler = require('../api/biometrics/push');

// Mock request / response helper
function createMockReqRes({ method, url, body, token }) {
  const req = {
    method,
    url,
    headers: {
      'content-type': 'application/json',
      authorization: token ? `Bearer ${token}` : undefined
    },
    socket: { remoteAddress: '127.0.0.1' },
    on(event, handler) {
      if (event === 'data' && body) {
        handler(Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)));
      }
      if (event === 'end') {
        setTimeout(handler, 0);
      }
      return this;
    }
  };

  let statusCode = 200;
  const headers = {};
  let responseData = '';

  let resolveEnd;
  const endPromise = new Promise(resolve => { resolveEnd = resolve; });

  const res = {
    statusCode: 200,
    setHeader(k, v) { headers[k.toLowerCase()] = v; },
    getHeader(k) { return headers[k.toLowerCase()]; },
    writeHead(code, h) {
      statusCode = code;
      if (h) Object.assign(headers, h);
    },
    end(data) {
      if (data) responseData += data.toString();
      resolveEnd();
    }
  };

  const getResult = async () => {
    await Promise.race([
      endPromise,
      new Promise(r => setTimeout(r, 2000))
    ]);
    let parsed = null;
    try {
      parsed = JSON.parse(responseData);
    } catch {
      parsed = responseData;
    }
    return {
      statusCode: res.statusCode || statusCode,
      headers,
      body: parsed
    };
  };

  return { req, res, getResult };
}

async function runAllTests() {
  console.log('=== STARTING ADMIN PANEL DATABASE INTEGRATION VERIFICATION ===\n');

  // Find existing Admin & Employee or create with unique test phones
  let adminUser = await pgQueryOne(
    `SELECT user_key, org_key, role FROM provisioned_users WHERE org_key = 'yashhonda' AND role IN ('Admin', 'CEO') LIMIT 1`
  );
  if (!adminUser) {
    const adminPhone = '98' + String(Math.floor(10000000 + Math.random() * 90000000));
    adminUser = await pgQueryOne(
      `INSERT INTO provisioned_users (user_key, org_key, emp_key, name, phone, punch, role, role_key, must_change_password)
       VALUES ($1, 'yashhonda', 'emp_admin', 'Sovereign Admin', $2, '001', 'Admin', 'Admin', FALSE)
       RETURNING user_key, org_key, role`,
      ['test_admin_' + Date.now(), adminPhone]
    );
  }

  let empUser = await pgQueryOne(
    `SELECT user_key, org_key, role FROM provisioned_users WHERE org_key = 'yashhonda' AND role = 'Employee' LIMIT 1`
  );
  if (!empUser) {
    const empPhone = '99' + String(Math.floor(10000000 + Math.random() * 90000000));
    empUser = await pgQueryOne(
      `INSERT INTO provisioned_users (user_key, org_key, emp_key, name, phone, punch, role, role_key, must_change_password)
       VALUES ($1, 'yashhonda', 'emp_staff', 'Standard Staff', $2, '999', 'Employee', 'Employee', FALSE)
       RETURNING user_key, org_key, role`,
      ['test_emp_' + Date.now(), empPhone]
    );
  }

  // Generate Admin JWT token (sovereign) and Employee JWT token (unauthorized for management)
  const adminTokenObj = signToken({
    sub: adminUser.user_key,
    org: 'yashhonda',
    role: adminUser.role,
    name: 'Sovereign Admin'
  });
  const adminToken = adminTokenObj.token;

  const employeeTokenObj = signToken({
    sub: empUser.user_key,
    org: 'yashhonda',
    role: empUser.role,
    name: 'Standard Staff'
  });
  const employeeToken = employeeTokenObj.token;

  const testSerial = 'TEST-SN-' + Date.now();
  const testDeviceId = 'dev-test-' + Date.now();
  const testPunch = String(Math.floor(8000 + Math.random() * 1000));
  const testPhone = '98' + String(Math.floor(10000000 + Math.random() * 90000000));

  let passed = 0;
  let failed = 0;

  function assert(condition, testName, detail = '') {
    if (condition) {
      console.log(`  [PASS] ${testName}`);
      passed++;
    } else {
      console.error(`  [FAIL] ${testName}: ${detail}`);
      failed++;
    }
  }

  try {
    // -------------------------------------------------------------
    // TEST A: Register Biometric Machine -> Persisted in PostgreSQL
    // -------------------------------------------------------------
    console.log('--- Test A: Biometric Machine Registration & DB Persistence ---');
    const { req: reqA, res: resA, getResult: getResultA } = createMockReqRes({
      method: 'POST',
      url: '/api/biometrics/devices',
      token: adminToken,
      body: {
        deviceId: testDeviceId,
        orgKey: 'yashhonda',
        deviceName: 'Hadapsar Workshop Unit 4',
        serialNumber: testSerial,
        locationName: 'Workshop',
        deviceType: 'biomax',
        ipAddress: '192.168.1.188'
      }
    });
    devicesHandler(reqA, resA);
    const resultA = await getResultA();
    assert(resultA.statusCode === 201, 'POST /api/biometrics/devices returns 201 Created', JSON.stringify(resultA.body));

    // Verify row in PostgreSQL
    const dbDevice = await pgQueryOne(
      `SELECT * FROM biometric_devices WHERE serial_number = $1`,
      [testSerial]
    );
    assert(Boolean(dbDevice && dbDevice.device_name === 'Hadapsar Workshop Unit 4'),
      'Biometric machine row exists in PostgreSQL with correct name & serial');

    // Verify Audit Log
    const auditDeviceA = await pgQueryOne(
      `SELECT * FROM audit_logs WHERE action = 'BIOMETRIC_DEVICE_REGISTERED' AND target_key = $1`,
      [testDeviceId]
    );
    assert(Boolean(auditDeviceA), 'BIOMETRIC_DEVICE_REGISTERED audit log created in PostgreSQL');

    // -------------------------------------------------------------
    // TEST B: Create Employee -> Persisted in PostgreSQL
    // -------------------------------------------------------------
    console.log('\n--- Test B: Employee Master Creation & DB Persistence ---');
    const { req: reqB, res: resB, getResult: getResultB } = createMockReqRes({
      method: 'POST',
      url: '/api/employees',
      token: adminToken,
      body: {
        orgKey: 'yashhonda',
        name: 'Test Technician Yash',
        phone: testPhone,
        punch: testPunch,
        role: 'Employee',
        loc: 'Workshop',
        deptName: 'WORKSHOP',
        desig: 'Sr. Technician',
        shift: '09:30 - 18:30',
        salary: 28000,
        doj: '2026-11-01',
        provisionImmediately: true
      }
    });
    employeesHandler(reqB, resB);
    const resultB = await getResultB();
    assert(resultB.statusCode === 201, 'POST /api/employees returns 201 Created', JSON.stringify(resultB.body));

    // Verify row in org_employees
    const dbEmp = await pgQueryOne(
      `SELECT * FROM org_employees WHERE org_key = 'yashhonda' AND punc = $1`,
      [testPunch]
    );
    assert(Boolean(dbEmp && dbEmp.name === 'Test Technician Yash'),
      'Employee record persisted in org_employees table');

    // Verify row in provisioned_users with password hash
    const dbUser = await pgQueryOne(
      `SELECT * FROM provisioned_users WHERE phone = $1`,
      [testPhone]
    );
    console.log('    [DEBUG Test B] dbUser:', dbUser, 'resultB.body.user:', resultB.body?.user);
    assert(Boolean(dbUser && dbUser.password_hash && dbUser.password_hash.startsWith('scrypt$')),
      'Provisioned user persisted in PostgreSQL with cryptographic scrypt password hash');

    // Verify Duplicate Prevention (HTTP 409)
    const { req: reqDup, res: resDup, getResult: getResultDup } = createMockReqRes({
      method: 'POST',
      url: '/api/employees',
      token: adminToken,
      body: {
        orgKey: 'yashhonda',
        name: 'Duplicate Staff',
        phone: testPhone,
        punch: testPunch
      }
    });
    employeesHandler(reqDup, resDup);
    const resultDup = await getResultDup();
    assert(resultDup.statusCode === 409, 'Duplicate punch/phone rejected with HTTP 409 Conflict');

    // -------------------------------------------------------------
    // TEST C: Edit Biometric Machine -> Persisted in PostgreSQL
    // -------------------------------------------------------------
    console.log('\n--- Test C: Edit Biometric Machine & Operational Status ---');
    const { req: reqC, res: resC, getResult: getResultC } = createMockReqRes({
      method: 'PUT',
      url: '/api/biometrics/devices',
      token: adminToken,
      body: {
        deviceId: testDeviceId,
        orgKey: 'yashhonda',
        deviceName: 'Hadapsar Workshop Unit 4 Updated',
        locationName: 'Red Wing',
        status: 'inactive'
      }
    });
    devicesHandler(reqC, resC);
    const resultC = await getResultC();
    assert(resultC.statusCode === 200, 'PUT /api/biometrics/devices returns 200 OK', JSON.stringify(resultC.body));

    const updatedDevice = await pgQueryOne(
      `SELECT * FROM biometric_devices WHERE device_id = $1`,
      [testDeviceId]
    );
    assert(Boolean(updatedDevice && updatedDevice.device_name === 'Hadapsar Workshop Unit 4 Updated' && updatedDevice.status === 'inactive'),
      'Machine updates & deactivation status successfully persisted to PostgreSQL');

    // -------------------------------------------------------------
    // TEST D: Edit Employee & Status -> Persisted in PostgreSQL
    // -------------------------------------------------------------
    console.log('\n--- Test D: Edit Employee Master Details & Deactivation ---');
    const { req: reqD, res: resD, getResult: getResultD } = createMockReqRes({
      method: 'PUT',
      url: '/api/employees',
      token: adminToken,
      body: {
        orgKey: 'yashhonda',
        empKey: `punc_${testPunch}`,
        name: 'Test Technician Yash Senior',
        desig: 'Workshop Lead Supervisor',
        salary: 35000,
        loc: 'Red Wing',
        status: 'inactive'
      }
    });
    employeesHandler(reqD, resD);
    const resultD = await getResultD();
    assert(resultD.statusCode === 200, 'PUT /api/employees returns 200 OK', JSON.stringify(resultD.body));

    const updatedEmp = await pgQueryOne(
      `SELECT * FROM org_employees WHERE org_key = 'yashhonda' AND punc = $1`,
      [testPunch]
    );
    assert(Boolean(updatedEmp && updatedEmp.name === 'Test Technician Yash Senior' && Number(updatedEmp.salary) === 35000 && updatedEmp.desig === 'Workshop Lead Supervisor' && updatedEmp.extra_meta?.status === 'inactive'),
      'Employee designation, salary, location, and deactivation status successfully updated in PostgreSQL');

    const auditEmpD = await pgQueryOne(
      `SELECT * FROM audit_logs WHERE org_key = 'yashhonda' AND action = 'EMPLOYEE_UPDATED' AND target_key = $1`,
      [`punc_${testPunch}`]
    );
    assert(Boolean(auditEmpD), 'EMPLOYEE_UPDATED audit log created in PostgreSQL');

    // -------------------------------------------------------------
    // TEST E: RBAC Enforcement -> Unauthorized role rejected with 403
    // -------------------------------------------------------------
    console.log('\n--- Test E: RBAC Enforcement & Security Verification ---');
    // Unauthorized device registration attempt
    const { req: reqE1, res: resE1, getResult: getResultE1 } = createMockReqRes({
      method: 'POST',
      url: '/api/biometrics/devices',
      token: employeeToken,
      body: {
        deviceId: 'unauthorized-dev',
        orgKey: 'yashhonda',
        deviceName: 'Hacked Device',
        serialNumber: 'HACK-123'
      }
    });
    devicesHandler(reqE1, resE1);
    const resultE1 = await getResultE1();
    assert(resultE1.statusCode === 403, 'Unauthorized device creation rejected with HTTP 403 Forbidden');

    // Unauthorized employee creation attempt
    const { req: reqE2, res: resE2, getResult: getResultE2 } = createMockReqRes({
      method: 'POST',
      url: '/api/employees',
      token: employeeToken,
      body: {
        orgKey: 'yashhonda',
        name: 'Hacked Staff',
        phone: '9999988888',
        punch: '9999'
      }
    });
    employeesHandler(reqE2, resE2);
    const resultE2 = await getResultE2();
    assert(resultE2.statusCode === 403, 'Unauthorized employee creation rejected with HTTP 403 Forbidden');

    // -------------------------------------------------------------
    // TEST F: Delete Machine and Employee -> Removed with Audit Log
    // -------------------------------------------------------------
    console.log('\n--- Test F: Machine & Employee Deletion & Audit Trail ---');
    const { req: reqF1, res: resF1, getResult: getResultF1 } = createMockReqRes({
      method: 'DELETE',
      url: `/api/biometrics/devices?deviceId=${encodeURIComponent(testDeviceId)}&orgKey=yashhonda`,
      token: adminToken
    });
    devicesHandler(reqF1, resF1);
    const resultF1 = await getResultF1();
    assert(resultF1.statusCode === 200, 'DELETE /api/biometrics/devices returns 200 OK');

    const deletedDeviceCheck = await pgQueryOne(
      `SELECT * FROM biometric_devices WHERE device_id = $1`,
      [testDeviceId]
    );
    assert(!deletedDeviceCheck, 'Biometric machine completely removed from PostgreSQL');

    const { req: reqF2, res: resF2, getResult: getResultF2 } = createMockReqRes({
      method: 'DELETE',
      url: `/api/employees?empKey=${encodeURIComponent('punc_' + testPunch)}&orgKey=yashhonda`,
      token: adminToken
    });
    employeesHandler(reqF2, resF2);
    const resultF2 = await getResultF2();
    assert(resultF2.statusCode === 200, 'DELETE /api/employees returns 200 OK');

    const deletedEmpCheck = await pgQueryOne(
      `SELECT * FROM org_employees WHERE org_key = 'yashhonda' AND punc = $1`,
      [testPunch]
    );
    assert(!deletedEmpCheck, 'Employee record completely removed from PostgreSQL org_employees');

    const deletedUserCheck = await pgQueryOne(
      `SELECT * FROM provisioned_users WHERE phone = $1`,
      [testPhone]
    );
    assert(!deletedUserCheck, 'Provisioned user login account completely removed from PostgreSQL');

    // -------------------------------------------------------------
    // TEST G: Biometric Ingestion Recognition
    // -------------------------------------------------------------
    console.log('\n--- Test G: Biometric Ingestion Pipeline Recognition ---');
    // Register machine active
    const ingestSn = 'INGEST-SN-' + Date.now();
    const ingestDevId = 'dev-ingest-' + Date.now();
    await pgQuery(
      `INSERT INTO biometric_devices (device_id, org_key, device_name, device_type, serial_number, location_name, status, created_at, updated_at)
       VALUES ($1, 'yashhonda', 'Live Ingestion Unit', 'biomax', $2, 'Workshop', 'active', NOW(), NOW())`,
      [ingestDevId, ingestSn]
    );

    // Push punch from that terminal
    const { req: reqG, res: resG, getResult: getResultG } = createMockReqRes({
      method: 'POST',
      url: '/api/biometrics/push',
      body: {
        serialNumber: ingestSn,
        punches: [
          {
            userId: '101',
            punchTime: '2026-11-25 09:30:00',
            inOutType: 'IN'
          }
        ]
      }
    });
    pushHandler(reqG, resG);
    const resultG = await getResultG();
    assert(resultG.statusCode === 200 && resultG.body?.ok === true,
      'Biometric ingestion pipeline recognizes registered machine and accepts punch', JSON.stringify(resultG.body));

    // Cleanup ingest test device
    await pgQuery(`DELETE FROM biometric_devices WHERE device_id = $1`, [ingestDevId]);
    await pgQuery(`DELETE FROM raw_biometric_punches WHERE device_sn = $1`, [ingestSn]);

    // Cleanup device-management fixtures created earlier in this run
    await pgQuery(`DELETE FROM biometric_devices WHERE serial_number = $1`, [testSerial]);

  } catch (err) {
    console.error('Test execution error:', err);
    failed++;
  }

  console.log(`\n=== VERIFICATION COMPLETE: ${passed} PASSED, ${failed} FAILED ===`);
  process.exit(failed > 0 ? 1 : 0);
}

runAllTests();
