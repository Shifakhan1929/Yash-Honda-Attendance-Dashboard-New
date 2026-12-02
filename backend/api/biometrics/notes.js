/**
 * Device Status Notes API (/api/biometrics/notes)
 *
 * Persistent PostgreSQL notes for ADMIN -> DEVICE STATUS.
 * - GET    /api/biometrics/notes  - List notes for organization
 * - POST   /api/biometrics/notes  - Create note (Admin/authorized only)
 * - PUT    /api/biometrics/notes  - Edit note (Admin/authorized only)
 * - DELETE /api/biometrics/notes  - Delete note (Admin/authorized only)
 */

const { sendJson, parseRequestBody } = require('../_lib/http');
const { query: pgQuery, queryOne: pgQueryOne, getDatabaseMode } = require('../_lib/db');
const { authenticateToken, checkPermission, enforceOrgAccess, hasPermission, SOVEREIGN_ROLES, requireOwnerForDelete } = require('../_lib/auth');

function isAuthorizedToManageNotes(authUser) {
  if (!authUser) return false;
  const roleLower = String(authUser.role || '').trim().toLowerCase();
  if (SOVEREIGN_ROLES.has(roleLower)) return true;
  return (
    hasPermission(authUser.role, 'masterBio_addEmployee') ||
    hasPermission(authUser.role, 'dataIngestion')
  );
}

module.exports = async function handler(req, res) {
  const authUser = await authenticateToken(req, res);
  if (!authUser) return;

  if (getDatabaseMode() === 'mock') {
    return sendJson(res, 200, { ok: true, mock: true, notes: [] });
  }

  if (req.method === 'GET') {
    const orgKey = String(req.query.orgKey || authUser.orgKey || 'yashhonda').toLowerCase().trim();
    if (!enforceOrgAccess(req, res, orgKey)) return;

    if (!isAuthorizedToManageNotes(authUser) && !checkPermission(req, res, 'masterBio_view')) {
      return;
    }

    try {
      const r = await pgQuery(
        `SELECT id, org_key, title, content, created_by_user_key, created_by_name, updated_by_name, created_at, updated_at
         FROM device_status_notes
         WHERE org_key = $1
         ORDER BY updated_at DESC, created_at DESC`,
        [orgKey]
      );
      return sendJson(res, 200, { ok: true, orgKey, notes: r.rows || [] });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: 'Failed to load notes: ' + err.message });
    }
  }

  // All mutations require authorized Admin/Manager privileges
  if (!isAuthorizedToManageNotes(authUser)) {
    return sendJson(res, 403, { ok: false, error: 'Forbidden: Only authorized admins can manage device status notes.' });
  }

  let body = {};
  try {
    body = await parseRequestBody(req);
  } catch {
    if (req.method !== 'DELETE') {
      return sendJson(res, 400, { ok: false, error: 'Invalid JSON payload.' });
    }
  }

  const orgKey = String(body.orgKey || req.query.orgKey || authUser.orgKey || 'yashhonda').toLowerCase().trim();
  if (!enforceOrgAccess(req, res, orgKey)) return;

  if (req.method === 'POST') {
    const title = String(body.title || '').trim().slice(0, 150);
    const content = String(body.content || '').trim();
    if (!content) {
      return sendJson(res, 400, { ok: false, error: 'Note description / content is required.' });
    }

    const actorName = String(authUser.name || authUser.phone || 'Admin').trim().slice(0, 150);
    try {
      const created = await pgQueryOne(
        `INSERT INTO device_status_notes (
           org_key, title, content, created_by_user_key, created_by_name, updated_by_name, created_at, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $5, NOW(), NOW())
         RETURNING *`,
        [orgKey, title, content, authUser.userKey, actorName]
      );

      await pgQuery(
        `INSERT INTO audit_logs (org_key, action, actor, target_key, details, created_at)
         VALUES ($1, 'DEVICE_NOTE_CREATED', $2, $3, $4::jsonb, NOW())`,
        [orgKey, actorName, String(created.id), JSON.stringify({ noteId: created.id, title })]
      ).catch(() => {});

      return sendJson(res, 201, { ok: true, message: 'Note saved successfully.', note: created });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: 'Failed to save note: ' + err.message });
    }
  }

  if (req.method === 'PUT') {
    const noteId = Number(body.id || body.noteId);
    const title = String(body.title || '').trim().slice(0, 150);
    const content = String(body.content || '').trim();
    if (!noteId || isNaN(noteId)) {
      return sendJson(res, 400, { ok: false, error: 'Valid note ID is required.' });
    }
    if (!content) {
      return sendJson(res, 400, { ok: false, error: 'Note description / content is required.' });
    }

    const actorName = String(authUser.name || authUser.phone || 'Admin').trim().slice(0, 150);
    try {
      const updated = await pgQueryOne(
        `UPDATE device_status_notes
         SET title = $1, content = $2, updated_by_name = $3, updated_at = NOW()
         WHERE id = $4 AND org_key = $5
         RETURNING *`,
        [title, content, actorName, noteId, orgKey]
      );
      if (!updated) {
        return sendJson(res, 404, { ok: false, error: 'Note not found.' });
      }

      await pgQuery(
        `INSERT INTO audit_logs (org_key, action, actor, target_key, details, created_at)
         VALUES ($1, 'DEVICE_NOTE_UPDATED', $2, $3, $4::jsonb, NOW())`,
        [orgKey, actorName, String(noteId), JSON.stringify({ noteId, title })]
      ).catch(() => {});

      return sendJson(res, 200, { ok: true, message: 'Note updated successfully.', note: updated });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: 'Failed to update note: ' + err.message });
    }
  }

  if (req.method === 'DELETE') {
    if (!requireOwnerForDelete(req, res, 'device notes')) return;
    const noteId = Number(body.id || body.noteId || req.query.id);
    if (!noteId || isNaN(noteId)) {
      return sendJson(res, 400, { ok: false, error: 'Valid note ID is required.' });
    }

    const actorName = String(authUser.name || authUser.phone || 'Admin').trim().slice(0, 150);
    try {
      const deleted = await pgQueryOne(
        `DELETE FROM device_status_notes WHERE id = $1 AND org_key = $2 RETURNING id, title`,
        [noteId, orgKey]
      );
      if (!deleted) {
        return sendJson(res, 404, { ok: false, error: 'Note not found.' });
      }

      await pgQuery(
        `INSERT INTO audit_logs (org_key, action, actor, target_key, details, created_at)
         VALUES ($1, 'DEVICE_NOTE_DELETED', $2, $3, $4::jsonb, NOW())`,
        [orgKey, actorName, String(noteId), JSON.stringify({ noteId, title: deleted.title })]
      ).catch(() => {});

      return sendJson(res, 200, { ok: true, message: 'Note deleted successfully.' });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: 'Failed to delete note: ' + err.message });
    }
  }

  res.setHeader('Allow', 'GET, POST, PUT, DELETE');
  return sendJson(res, 405, { ok: false, error: `Method ${req.method} not allowed.` });
};
