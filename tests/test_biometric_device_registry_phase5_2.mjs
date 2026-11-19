// Phase 5.2 Biometric Device Management & Terminal Registry Verification Suite
// Tests device registration, listing, updates, duplicate rejections, heartbeat telemetry, RBAC, and org isolation

import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load environment from backend/.env.local
const envFiles = [
  path.resolve(__dirname, '../backend/.env.local'),
  path.resolve(__dirname, '../.env.local'),
  path.resolve(__dirname, '../.env')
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

const db = await import('../backend/api/_lib/db.js');
const jwt = await import('../backend/api/_lib/jwt.js');

const baseUrl = 'http://localhost:3001';
const results = { passed: [], failed: [] };

function test(desc, cond, details = '') {
  if (cond) {
    results.passed.push(desc);
    console.log(`  [PASS] ${desc}`);
  } else {
    results.failed.push({ desc, details });
    console.error(`  [FAIL] ${desc} - ${details}`);
  }
}

async function runPhase52Tests() {
  console.log('\n================================================================');
  console.log('PHASE 5.2: BIOMETRIC DEVICE REGISTRY & MANAGEMENT TESTS');
  console.log('================================================================');

  // Sign tokens for various roles
  const adminToken = jwt.signToken({ sub: 'DEMO-ADMIN', org: 'yashhonda', role: 'Admin', name: 'Admin Director' }).token;
  const ceoToken = jwt.signToken({ sub: 'DEMO-CEO', org: 'yashhonda', role: 'CEO', name: 'Executive Owner' }).token;
  const hrToken = jwt.signToken({ sub: 'DEMO-HR', org: 'yashhonda', role: 'HR', name: 'HR Manager' }).token;
  const managerToken = jwt.signToken({ sub: 'DEMO-MANAGER', org: 'yashhonda', role: 'Manager', name: 'Facility Manager' }).token;
  const auditorToken = jwt.signToken({ sub: 'DEMO-AUDITOR', org: 'yashhonda', role: 'Auditor', name: 'Compliance Auditor' }).token;
  const empToken = jwt.signToken({ sub: 'DEMO-EMP', org: 'yashhonda', role: 'Employee', name: 'Staff Tester' }).token;

  // Clean test devices if existing from previous runs
  await db.query(`DELETE FROM biometric_devices WHERE device_id LIKE 'test-%' OR serial_number LIKE 'SN-TEST-%'`);

  // -------------------------------------------------------------
  // 1. ENDPOINT SECURITY & RBAC AUTHORIZATION
  // -------------------------------------------------------------
  console.log('\n--- 1. ENDPOINT SECURITY & RBAC AUTHORIZATION ---');

  // 1.1 Unauthenticated requests return HTTP 401
  const unauthGet = await fetch(`${baseUrl}/api/biometrics/devices`);
  test('Unauthenticated GET /api/biometrics/devices rejected with HTTP 401', unauthGet.status === 401);

  const unauthPost = await fetch(`${baseUrl}/api/biometrics/devices`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ deviceId: 'test-unauth-01', deviceName: 'Test', deviceType: 'essl', serialNumber: 'SN-TEST-000' })
  });
  test('Unauthenticated POST /api/biometrics/devices rejected with HTTP 401', unauthPost.status === 401);

  const unauthHeartbeat = await fetch(`${baseUrl}/api/biometrics/devices/heartbeat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ deviceId: 'test-unauth-01' })
  });
  test('Unauthenticated POST /api/biometrics/devices/heartbeat rejected with HTTP 401', unauthHeartbeat.status === 401);

  // 1.2 Employee role lacks masterBiometric -> rejected with HTTP 403
  const empGet = await fetch(`${baseUrl}/api/biometrics/devices`, {
    headers: { 'Authorization': `Bearer ${empToken}` }
  });
  test('Employee role (lacking masterBiometric) rejected with HTTP 403 on GET', empGet.status === 403);

  const empPost = await fetch(`${baseUrl}/api/biometrics/devices`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${empToken}` },
    body: JSON.stringify({ deviceId: 'test-emp-01', deviceName: 'Test', deviceType: 'essl', serialNumber: 'SN-TEST-001' })
  });
  test('Employee role rejected with HTTP 403 on POST', empPost.status === 403);

  // 1.3 Auditor & Manager have view access, but NOT registration/modification authority -> HTTP 403 on POST/PUT
  const auditorPost = await fetch(`${baseUrl}/api/biometrics/devices`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auditorToken}` },
    body: JSON.stringify({ deviceId: 'test-auditor-01', deviceName: 'Auditor Dev', deviceType: 'essl', serialNumber: 'SN-TEST-002' })
  });
  test('Auditor role (read-only) rejected with HTTP 403 on device registration POST', auditorPost.status === 403);

  const managerPost = await fetch(`${baseUrl}/api/biometrics/devices`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${managerToken}` },
    body: JSON.stringify({ deviceId: 'test-mgr-01', deviceName: 'Manager Dev', deviceType: 'essl', serialNumber: 'SN-TEST-003' })
  });
  test('Manager role rejected with HTTP 403 on device registration POST', managerPost.status === 403);

  // 1.4 Auditor & Manager CAN list devices (read access granted by masterBiometric)
  const auditorGet = await fetch(`${baseUrl}/api/biometrics/devices`, {
    headers: { 'Authorization': `Bearer ${auditorToken}` }
  });
  test('Auditor role permitted to list devices via GET', auditorGet.status === 200);

  // -------------------------------------------------------------
  // 2. DEVICE REGISTRATION & INPUT VALIDATION
  // -------------------------------------------------------------
  console.log('\n--- 2. DEVICE REGISTRATION & INPUT VALIDATION ---');

  // 2.1 Rejection of invalid device type
  const badTypeRes = await fetch(`${baseUrl}/api/biometrics/devices`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${hrToken}` },
    body: JSON.stringify({
      deviceId: 'test-bad-type',
      deviceName: 'Bad Type Dev',
      deviceType: 'unknown_hardware',
      serialNumber: 'SN-TEST-BAD-TYPE'
    })
  });
  test('Invalid deviceType rejected with HTTP 400', badTypeRes.status === 400);

  // 2.2 Rejection of invalid status
  const badStatusRes = await fetch(`${baseUrl}/api/biometrics/devices`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${hrToken}` },
    body: JSON.stringify({
      deviceId: 'test-bad-status',
      deviceName: 'Bad Status Dev',
      deviceType: 'essl',
      serialNumber: 'SN-TEST-BAD-STATUS',
      status: 'destroyed'
    })
  });
  test('Invalid status rejected with HTTP 400', badStatusRes.status === 400);

  // 2.3 Rejection of missing required fields
  const missingFieldRes = await fetch(`${baseUrl}/api/biometrics/devices`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${hrToken}` },
    body: JSON.stringify({
      deviceId: 'test-missing',
      // missing deviceName, deviceType, serialNumber
    })
  });
  test('Missing required fields rejected with HTTP 400', missingFieldRes.status === 400);

  // 2.4 Successful device registration by HR
  const reg1Res = await fetch(`${baseUrl}/api/biometrics/devices`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${hrToken}` },
    body: JSON.stringify({
      deviceId: 'test-pune-main-01',
      deviceName: 'Pune Main Entrance eSSL Terminal',
      deviceType: 'essl',
      serialNumber: 'SN-TEST-ESSL-001',
      ipAddress: '192.168.1.101',
      locationName: 'Pune Main',
      status: 'active',
      config: {
        port: 4370,
        commKey: 'SECRET_COMM_KEY_123', // sensitive - must be sanitized in responses
        timeoutSec: 10
      }
    })
  });
  const reg1Data = await reg1Res.json();
  test('HR successfully registers valid terminal with HTTP 201', reg1Res.status === 201 && reg1Data.ok);
  test('Returned device object contains correct metadata', reg1Data.device?.deviceId === 'test-pune-main-01' && reg1Data.device?.deviceType === 'essl');
  test('Zero Credential Leakage: sensitive config keys stripped from output', reg1Data.device?.config?.commKey === undefined && reg1Data.device?.config?.timeoutSec === 10);

  // 2.5 Duplicate deviceId rejection with HTTP 409
  const dupIdRes = await fetch(`${baseUrl}/api/biometrics/devices`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${hrToken}` },
    body: JSON.stringify({
      deviceId: 'test-pune-main-01', // duplicate ID
      deviceName: 'Duplicate Terminal ID',
      deviceType: 'biomax',
      serialNumber: 'SN-TEST-DIFF-001'
    })
  });
  test('Duplicate deviceId returns HTTP 409 Conflict', dupIdRes.status === 409);

  // 2.6 Duplicate serial number rejection with HTTP 409
  const dupSnRes = await fetch(`${baseUrl}/api/biometrics/devices`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${hrToken}` },
    body: JSON.stringify({
      deviceId: 'test-pune-diff-01',
      deviceName: 'Duplicate Serial Number Device',
      deviceType: 'essl',
      serialNumber: 'SN-TEST-ESSL-001' // duplicate serial number
    })
  });
  test('Duplicate serialNumber returns HTTP 409 Conflict', dupSnRes.status === 409);

  // -------------------------------------------------------------
  // 3. MULTIPLE DEVICES IN ONE ORGANIZATION & DEVICE LISTING
  // -------------------------------------------------------------
  console.log('\n--- 3. MULTIPLE DEVICES & DEVICE LISTING ---');

  // Register second device: Workshop BioMax
  const reg2Res = await fetch(`${baseUrl}/api/biometrics/devices`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${hrToken}` },
    body: JSON.stringify({
      deviceId: 'test-workshop-01',
      deviceName: 'Workshop Biometric Fingerprint Unit',
      deviceType: 'biomax',
      serialNumber: 'SN-TEST-BIOMAX-002',
      ipAddress: '192.168.1.102',
      locationName: 'Workshop',
      status: 'active'
    })
  });
  test('Successfully registers second terminal in organization', reg2Res.status === 201);

  // Register third device: Phursungi Simulator
  const reg3Res = await fetch(`${baseUrl}/api/biometrics/devices`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
    body: JSON.stringify({
      deviceId: 'test-phursungi-sim-01',
      deviceName: 'Phursungi Terminal Simulator',
      deviceType: 'simulator',
      serialNumber: 'SN-TEST-SIM-003',
      locationName: 'Phursungi',
      isSimulated: true,
      status: 'maintenance'
    })
  });
  test('Successfully registers third terminal (simulator) in organization', reg3Res.status === 201);

  // List all devices for yashhonda
  const listRes = await fetch(`${baseUrl}/api/biometrics/devices`, {
    headers: { 'Authorization': `Bearer ${hrToken}` }
  });
  const listData = await listRes.json();
  test('GET /api/biometrics/devices returns list of registered devices', listRes.status === 200 && listData.devices.length >= 3);
  test('All 3 registered test devices are present in listing',
    ['test-pune-main-01', 'test-workshop-01', 'test-phursungi-sim-01'].every(id => listData.devices.some(d => d.deviceId === id)));

  // Filter devices by deviceType=biomax
  const filterTypeRes = await fetch(`${baseUrl}/api/biometrics/devices?deviceType=biomax`, {
    headers: { 'Authorization': `Bearer ${hrToken}` }
  });
  const filterTypeData = await filterTypeRes.json();
  test('Filtering by deviceType=biomax returns matching terminals',
    filterTypeData.devices.every(d => d.deviceType === 'biomax'));

  // Filter devices by status=maintenance
  const filterStatusRes = await fetch(`${baseUrl}/api/biometrics/devices?status=maintenance`, {
    headers: { 'Authorization': `Bearer ${hrToken}` }
  });
  const filterStatusData = await filterStatusRes.json();
  test('Filtering by status=maintenance returns matching terminals',
    filterStatusData.devices.some(d => d.deviceId === 'test-phursungi-sim-01'));

  // -------------------------------------------------------------
  // 4. DEVICE UPDATES (PUT /api/biometrics/devices)
  // -------------------------------------------------------------
  console.log('\n--- 4. DEVICE UPDATES & IMMUTABILITY ---');

  // 4.1 Update device status and location
  const updateRes = await fetch(`${baseUrl}/api/biometrics/devices`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${hrToken}` },
    body: JSON.stringify({
      deviceId: 'test-pune-main-01',
      deviceName: 'Pune Main Entrance - Upgraded eSSL G3',
      locationName: 'Pune Main Showroom',
      status: 'maintenance'
    })
  });
  const updateData = await updateRes.json();
  test('PUT /api/biometrics/devices successfully updates device details', updateRes.status === 200 && updateData.ok);
  test('Updated attributes are reflected in database',
    updateData.device?.deviceName === 'Pune Main Entrance - Upgraded eSSL G3' &&
    updateData.device?.locationName === 'Pune Main Showroom' &&
    updateData.device?.status === 'maintenance');

  // 4.2 Prohibit device organization ownership modification
  const hijackRes = await fetch(`${baseUrl}/api/biometrics/devices`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${hrToken}` },
    body: JSON.stringify({
      deviceId: 'test-pune-main-01',
      orgKey: 'hairport' // attempting to transfer ownership
    })
  });
  test('Prohibit modifying device organization ownership with HTTP 403', hijackRes.status === 403);

  // 4.3 PUT on non-existent device returns HTTP 404
  const notFoundPut = await fetch(`${baseUrl}/api/biometrics/devices`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${hrToken}` },
    body: JSON.stringify({
      deviceId: 'test-non-existent-device-xyz',
      deviceName: 'Ghost'
    })
  });
  test('PUT on non-existent device returns HTTP 404', notFoundPut.status === 404);

  // -------------------------------------------------------------
  // 5. HEARTBEAT & SYNCHRONIZATION TELEMETRY
  // -------------------------------------------------------------
  console.log('\n--- 5. HEARTBEAT & SYNCHRONIZATION TELEMETRY ---');

  // 5.1 Regular heartbeat updates last_heartbeat_at but leaves last_sync_at untouched
  const hb1Res = await fetch(`${baseUrl}/api/biometrics/devices/heartbeat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
    body: JSON.stringify({
      deviceId: 'test-workshop-01',
      status: 'active',
      ipAddress: '192.168.1.199'
    })
  });
  const hb1Data = await hb1Res.json();
  test('POST /api/biometrics/devices/heartbeat returns HTTP 200', hb1Res.status === 200 && hb1Data.ok);
  test('Heartbeat populates lastHeartbeatAt timestamp', hb1Data.lastHeartbeatAt !== null);
  test('Regular heartbeat does NOT update lastSyncAt (remains null)', hb1Data.lastSyncAt === null);

  // 5.2 Heartbeat using serialNumber instead of deviceId
  const hbSnRes = await fetch(`${baseUrl}/api/biometrics/devices/heartbeat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${hrToken}` },
    body: JSON.stringify({
      serialNumber: 'SN-TEST-BIOMAX-002',
      status: 'active'
    })
  });
  const hbSnData = await hbSnRes.json();
  test('Heartbeat resolution via serialNumber succeeds with HTTP 200', hbSnRes.status === 200 && hbSnData.deviceId === 'test-workshop-01');

  // 5.3 Heartbeat with explicit sync confirmation updates last_sync_at
  const hbSyncRes = await fetch(`${baseUrl}/api/biometrics/devices/heartbeat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
    body: JSON.stringify({
      deviceId: 'test-workshop-01',
      syncSuccess: true
    })
  });
  const hbSyncData = await hbSyncRes.json();
  test('Confirmed sync telemetry updates lastSyncAt timestamp', hbSyncRes.status === 200 && hbSyncData.lastSyncAt !== null);

  // -------------------------------------------------------------
  // 6. MULTI-ORGANIZATION ISOLATION
  // -------------------------------------------------------------
  console.log('\n--- 6. MULTI-ORGANIZATION ISOLATION ---');

  // 6.1 Register device in another organization (Hairport) using Sovereign Admin
  const regHairport = await fetch(`${baseUrl}/api/biometrics/devices`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
    body: JSON.stringify({
      deviceId: 'test-hairport-01',
      orgKey: 'hairport',
      deviceName: 'Hairport Salon Biometric Scanner',
      deviceType: 'generic_adms',
      serialNumber: 'SN-TEST-HAIRPORT-001'
    })
  });
  test('Sovereign Admin can register terminal in cross-organization (hairport)', regHairport.status === 201);

  // 6.2 Scoped HR (yashhonda) attempting cross-org registration is blocked with HTTP 403
  const hrCrossOrg = await fetch(`${baseUrl}/api/biometrics/devices`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${hrToken}` },
    body: JSON.stringify({
      deviceId: 'test-hairport-illegal',
      orgKey: 'hairport',
      deviceName: 'Illegal Cross Org Device',
      deviceType: 'essl',
      serialNumber: 'SN-TEST-ILLEGAL-001'
    })
  });
  test('Scoped HR cross-organization registration rejected with HTTP 403', hrCrossOrg.status === 403);

  // 6.3 Scoped HR (yashhonda) listing hairport devices is blocked with HTTP 403
  const hrListCrossOrg = await fetch(`${baseUrl}/api/biometrics/devices?orgKey=hairport`, {
    headers: { 'Authorization': `Bearer ${hrToken}` }
  });
  test('Scoped HR cross-organization listing rejected with HTTP 403', hrListCrossOrg.status === 403);

  // 6.4 Sovereign CEO can view hairport devices
  const ceoListHairport = await fetch(`${baseUrl}/api/biometrics/devices?orgKey=hairport`, {
    headers: { 'Authorization': `Bearer ${ceoToken}` }
  });
  const ceoHairportData = await ceoListHairport.json();
  test('Sovereign CEO can view hairport devices', ceoListHairport.status === 200 && ceoHairportData.devices.some(d => d.deviceId === 'test-hairport-01'));

  // 6.5 Scoped HR cannot send heartbeat to a device belonging to another organization
  const hrCrossHb = await fetch(`${baseUrl}/api/biometrics/devices/heartbeat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${hrToken}` },
    body: JSON.stringify({
      deviceId: 'test-hairport-01'
    })
  });
  test('Scoped HR sending heartbeat to cross-org device rejected with HTTP 403', hrCrossHb.status === 403);

  // Clean up test records
  await db.query(`DELETE FROM biometric_devices WHERE device_id LIKE 'test-%' OR serial_number LIKE 'SN-TEST-%'`);

  // Summary
  console.log('\n================================================================');
  console.log(`PHASE 5.2 TEST EXECUTION SUMMARY: Passed: ${results.passed.length}, Failed: ${results.failed.length}`);
  console.log('================================================================\n');

  if (results.failed.length > 0) {
    process.exit(1);
  }
}

runPhase52Tests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('Test Suite Error:', err);
    process.exit(1);
  });
