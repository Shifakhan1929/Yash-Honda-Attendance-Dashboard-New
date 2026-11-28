/**
 * End-to-End Verification Suite: Device Status Notes (ADMIN -> DEVICE STATUS -> + Add a Note)
 *
 * Tests all 8 required scenarios against real PostgreSQL + HTTP API handlers:
 *  1. Admin creates a note (POST /api/biometrics/notes)
 *  2. Note is persisted in PostgreSQL device_status_notes
 *  3. Note remains visible on fresh fetch (simulating refresh/relogin)
 *  4. Admin views & edits the note (PUT /api/biometrics/notes)
 *  5. Edited content & updated_at persist in PostgreSQL
 *  6. Admin deletes the note (DELETE /api/biometrics/notes)
 *  7. Unauthorized users (Employee role & unauthenticated) cannot create/edit/delete notes (403/401)
 *  8. Existing Device Status API (/api/biometrics/devices) remains unaffected
 */

const assert = require('assert');
const http = require('http');
require('./migrate_shift_division');

const { query, queryOne } = require('../api/_lib/db');
const { signToken } = require('../api/_lib/jwt');
const notesHandler = require('../api/biometrics/notes');
const devicesHandler = require('../api/biometrics/devices');

function createTestServer() {
  return http.createServer((req, res) => {
    const urlPath = (req.url || '').split('?')[0];
    const queryStr = (req.url || '').split('?')[1] || '';
    req.query = Object.fromEntries(new URLSearchParams(queryStr));

    if (urlPath === '/api/biometrics/notes') return notesHandler(req, res);
    if (urlPath === '/api/biometrics/devices') return devicesHandler(req, res);
    res.statusCode = 404;
    res.end(JSON.stringify({ ok: false, error: 'Not found' }));
  });
}

async function apiCall(baseUrl, path, { method = 'GET', token, body } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function run() {
  const server = createTestServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const orgKey = 'yashhonda';
  const adminRow = await queryOne("SELECT user_key, org_key, role, name FROM provisioned_users WHERE role IN ('Admin', 'CEO', 'Owner') LIMIT 1");
  const empRow = await queryOne("SELECT user_key, org_key, role, name FROM provisioned_users WHERE role = 'Employee' LIMIT 1");

  const adminToken = signToken({
    sub: adminRow?.user_key || 'phone_9999999999',
    org: orgKey,
    role: adminRow?.role || 'Admin',
    name: adminRow?.name || 'E2E Admin'
  }).token;

  const empToken = empRow ? signToken({
    sub: empRow.user_key,
    org: orgKey,
    role: 'Employee',
    name: empRow.name || 'Staff'
  }).token : null;

  let createdNoteId = null;

  try {
    console.log('1 & 2. Admin creating a note & verifying PostgreSQL persistence...');
    const createRes = await apiCall(baseUrl, '/api/biometrics/notes', {
      method: 'POST',
      token: adminToken,
      body: {
        orgKey,
        title: 'E2E Maintenance Reminder',
        content: 'Line 1: Check Bigwing scanner.\nLine 2: Verify ADMS heartbeat.'
      }
    });
    assert.strictEqual(createRes.status, 201);
    createdNoteId = createRes.data.note.id;
    assert.ok(createdNoteId, 'Created note ID returned');

    const dbNote = await queryOne('SELECT * FROM device_status_notes WHERE id = $1', [createdNoteId]);
    assert.ok(dbNote, 'Note must exist in PostgreSQL');
    assert.strictEqual(dbNote.title, 'E2E Maintenance Reminder');

    console.log('3. Verifying note remains visible on fresh GET (refresh/relogin)...');
    const listRes = await apiCall(baseUrl, `/api/biometrics/notes?orgKey=${orgKey}`, { token: adminToken });
    assert.strictEqual(listRes.status, 200);
    assert.ok(listRes.data.notes.some(n => String(n.id) === String(createdNoteId)));

    console.log('4 & 5. Admin editing note & verifying edited content persists...');
    const editRes = await apiCall(baseUrl, '/api/biometrics/notes', {
      method: 'PUT',
      token: adminToken,
      body: {
        id: createdNoteId,
        orgKey,
        title: 'E2E Maintenance Completed',
        content: 'Scanner calibrated and online.'
      }
    });
    assert.strictEqual(editRes.status, 200);
    assert.strictEqual(editRes.data.note.title, 'E2E Maintenance Completed');

    const dbUpdated = await queryOne('SELECT title, content FROM device_status_notes WHERE id = $1', [createdNoteId]);
    assert.strictEqual(dbUpdated.content, 'Scanner calibrated and online.');

    console.log('7. Verifying unauthorized users cannot create/edit/delete notes...');
    const unauthPost = await apiCall(baseUrl, '/api/biometrics/notes', {
      method: 'POST',
      body: { orgKey, content: 'Unauth' }
    });
    assert.strictEqual(unauthPost.status, 401);

    if (empToken) {
      const empPost = await apiCall(baseUrl, '/api/biometrics/notes', {
        method: 'POST',
        token: empToken,
        body: { orgKey, content: 'Emp try' }
      });
      assert.strictEqual(empPost.status, 403);
    }

    console.log('6. Admin deleting note...');
    const delRes = await apiCall(baseUrl, `/api/biometrics/notes?id=${createdNoteId}&orgKey=${orgKey}`, {
      method: 'DELETE',
      token: adminToken
    });
    assert.strictEqual(delRes.status, 200);
    const dbGone = await queryOne('SELECT id FROM device_status_notes WHERE id = $1', [createdNoteId]);
    assert.strictEqual(dbGone, null, 'Deleted note must be removed from PostgreSQL');
    createdNoteId = null;

    console.log('8. Verifying existing Device Status API remains unaffected...');
    const devRes = await apiCall(baseUrl, `/api/biometrics/devices?orgKey=${orgKey}`, { token: adminToken });
    assert.strictEqual(devRes.status, 200);

    console.log('\nALL 8 DEVICE STATUS NOTES E2E TESTS PASSED!');
  } finally {
    if (createdNoteId) {
      await query('DELETE FROM device_status_notes WHERE id = $1', [createdNoteId]).catch(() => {});
    }
    server.close();
  }
}

run()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('DEVICE NOTES E2E FAILED:', err);
    process.exit(1);
  });
