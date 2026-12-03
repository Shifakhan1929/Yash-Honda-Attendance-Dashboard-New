// Saved Notes & Add/Edit/View Note Modals for ADMIN -> DEVICE STATUS

import React, { useState, useEffect, useCallback } from 'react';
import { useOrgStore, useRealtimeTick } from '../../context/OrgStoreContext';
import { useAuth } from '../../context/AuthContext';
import { useModal } from '../../context/ModalContext';
import { fetchDeviceNotes, createDeviceNote, updateDeviceNote, deleteDeviceNote } from '../../api/apiClient';
import HalfScreenNotepadDrawer from './HalfScreenNotepadDrawer';

function formatNoteTimestamp(ts) {
  if (!ts) return '';
  try {
    return new Date(ts).toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true
    });
  } catch {
    return String(ts);
  }
}

export default function DeviceNotesSection({ isAddOpen, onCloseAdd }) {
  const { currentOrgKey } = useOrgStore();
  const { currentUser, isSovereign, hasRbacPermission } = useAuth();
  const { toast } = useModal();

  const canManageNotes = isSovereign || (hasRbacPermission
    ? (hasRbacPermission(currentUser?.role, 'masterBio_addEmployee') || hasRbacPermission(currentUser?.role, 'dataIngestion'))
    : false);

  const notesCacheKey = `yashhonda_device_notes_cache_${currentOrgKey || 'yashhonda'}`;
  const [notes, setNotes] = useState(() => {
    try {
      const raw = sessionStorage.getItem(`yashhonda_device_notes_cache_${currentOrgKey || 'yashhonda'}`);
      const parsed = raw ? JSON.parse(raw) : null;
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [loading, setLoading] = useState(() => {
    try {
      const raw = sessionStorage.getItem(`yashhonda_device_notes_cache_${currentOrgKey || 'yashhonda'}`);
      const parsed = raw ? JSON.parse(raw) : null;
      return !(Array.isArray(parsed) && parsed.length > 0);
    } catch {
      return true;
    }
  });
  const [errorMsg, setErrorMsg] = useState('');

  // Modal state: { mode: 'create' | 'edit' | 'view', note?: object } | null
  const [modalState, setModalState] = useState(null);
  const [titleInput, setTitleInput] = useState('');
  const [contentInput, setContentInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [modalError, setModalError] = useState('');

  const loadNotes = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    setErrorMsg('');
    try {
      const res = await fetchDeviceNotes(currentOrgKey);
      if (res && res.ok && Array.isArray(res.notes)) {
        setNotes(res.notes);
        try {
          sessionStorage.setItem(notesCacheKey, JSON.stringify(res.notes));
        } catch {}
      } else if (!silent) {
        setErrorMsg(res?.error || 'Failed to load notes.');
      }
    } catch (err) {
      if (!silent) {
        setErrorMsg(err?.message || 'Failed to load notes.');
      }
    } finally {
      setLoading(false);
    }
  }, [currentOrgKey, notesCacheKey]);

  useEffect(() => {
    let hasCached = false;
    try {
      const raw = sessionStorage.getItem(notesCacheKey);
      const parsed = raw ? JSON.parse(raw) : null;
      if (Array.isArray(parsed) && parsed.length > 0) {
        setNotes(parsed);
        setLoading(false);
        hasCached = true;
      }
    } catch {}
    loadNotes({ silent: hasCached });
  }, [loadNotes, notesCacheKey]);

  // Background refresh after any device-side change pushed by the server.
  const notesTick = useRealtimeTick(['device', 'all']);
  useEffect(() => {
    if (notesTick > 0) loadNotes({ silent: true });
  }, [notesTick, loadNotes]);

  useEffect(() => {
    if (isAddOpen) {
      setTitleInput('');
      setContentInput('');
      setModalError('');
      setModalState({ mode: 'create' });
    }
  }, [isAddOpen]);

  const closeNoteModal = () => {
    setModalState(null);
    if (isAddOpen && onCloseAdd) onCloseAdd();
  };

  const openEditModal = (note) => {
    setTitleInput(note.title || '');
    setContentInput(note.content || '');
    setModalError('');
    setModalState({ mode: 'edit', note });
  };

  const handleSaveNote = async () => {
    const cleanContent = contentInput.trim();
    if (!cleanContent) {
      setModalError('Note description / content is required.');
      return;
    }

    setSubmitting(true);
    setModalError('');
    try {
      const res = modalState?.mode === 'edit'
        ? await updateDeviceNote({
            id: modalState.note.id,
            orgKey: currentOrgKey,
            title: titleInput.trim(),
            content: cleanContent
          })
        : await createDeviceNote({
            orgKey: currentOrgKey,
            title: titleInput.trim(),
            content: cleanContent
          });

      if (res && res.ok) {
        toast(res.message || 'Note saved.', 'success');
        closeNoteModal();
        await loadNotes();
      } else {
        setModalError(res?.error || 'Failed to save note.');
      }
    } catch (err) {
      setModalError(err?.message || 'Error saving note.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteNote = async (note) => {
    if (!window.confirm(`Delete note "${note.title || 'Untitled Note'}"? This action cannot be undone.`)) {
      return;
    }
    try {
      const res = await deleteDeviceNote(note.id, currentOrgKey);
      if (res && res.ok) {
        toast(res.message || 'Note deleted.', 'success');
        await loadNotes();
      } else {
        toast(res?.error || 'Failed to delete note.', 'error');
      }
    } catch (err) {
      toast(err?.message || 'Error deleting note.', 'error');
    }
  };

  return (
    <div className="p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-white/10 shadow-sm space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200/80 dark:border-red-800/40 text-red-600 dark:text-red-400 flex items-center justify-center">
            <i className="fa-solid fa-note-sticky text-sm"></i>
          </div>
          <div>
            <h3 className="text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <span>Admin Notes &amp; Operational Reminders</span>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800/40">
                {notes.length}
              </span>
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Persistent reminders, device maintenance logs, and instructions saved to PostgreSQL
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={loadNotes}
          className="px-2.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-1.5"
          style={{ background: '#FEF2F2', color: '#DC2626', border: '1px solid #FECACA' }}
          title="Refresh Notes"
        >
          <i className={`fa-solid fa-rotate ${loading ? 'fa-spin' : ''}`}></i>
          <span>Refresh</span>
        </button>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 text-xs font-semibold text-rose-700 dark:text-rose-300">
          {errorMsg}
        </div>
      )}

      {loading ? (
        <div className="py-6 text-center text-xs text-slate-400">
          <i className="fa-solid fa-spinner fa-spin mr-2 text-red-600"></i>
          Loading saved notes...
        </div>
      ) : notes.length === 0 ? (
        <div className="py-6 text-center text-xs text-slate-400 border border-dashed border-slate-200 dark:border-white/10 rounded-2xl">
          No notes saved yet. Click <strong>+ Add a Note</strong> in the header to create one.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
          {notes.map((note) => (
            <div
              key={note.id}
              className="p-4 rounded-2xl bg-red-50/30 dark:bg-slate-800/50 border border-red-200/70 dark:border-white/10 flex flex-col justify-between gap-3 hover:border-red-300 transition"
            >
              <div className="space-y-2 min-w-0">
                <div className="flex items-start justify-between gap-2">
                  <h4 className="text-xs font-extrabold text-slate-900 dark:text-white truncate">
                    {note.title || 'Untitled Note'}
                  </h4>
                  <span className="text-[10px] font-mono text-slate-400 shrink-0">
                    #{note.id}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => openEditModal(note)}
                    style={{
                      backgroundColor: '#ECFDF5',
                      color: '#047857',
                      border: '1px solid #A7F3D0'
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold cursor-pointer hover:opacity-85 transition"
                    title="Open note in notepad"
                  >
                    <i className="fa-solid fa-note-sticky text-[10px]"></i>
                    <span>Has a Note</span>
                  </button>
                </div>
              </div>

              <div className="pt-2.5 border-t border-red-100 dark:border-white/10 flex items-center justify-between gap-2 text-[10.5px]">
                <div className="text-slate-500 dark:text-slate-400 min-w-0">
                  <div className="font-bold text-slate-700 dark:text-slate-300 truncate">
                    By {note.created_by_name}
                  </div>
                  <div className="font-mono text-[10px] text-slate-400">
                    {formatNoteTimestamp(note.created_at)}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {canManageNotes && (
                    <>
                      <button
                        type="button"
                        onClick={() => openEditModal(note)}
                        className="px-2.5 py-1 rounded-lg text-[10.5px] font-bold transition cursor-pointer inline-flex items-center gap-1"
                        style={{ background: '#FEF2F2', color: '#B91C1C', border: '1px solid #FECACA' }}
                        title="Edit Note"
                      >
                        <i className="fa-solid fa-pen-to-square text-[10px]"></i>
                        <span>Edit</span>
                      </button>
                      {['owner', 'ceo', 'super_admin'].includes(String(currentUser?.role || '').trim().toLowerCase()) && (
                        <button
                          type="button"
                          onClick={() => handleDeleteNote(note)}
                          className="px-2.5 py-1 rounded-lg text-[10.5px] font-bold transition cursor-pointer inline-flex items-center gap-1"
                          style={{ background: '#FEE2E2', color: '#DC2626', border: '1px solid #FCA5A5' }}
                          title="Delete Note"
                        >
                          <i className="fa-solid fa-trash-can text-[10px]"></i>
                          <span>Delete</span>
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Half-Screen Notepad Drawer */}
      <HalfScreenNotepadDrawer
        isOpen={Boolean(modalState)}
        title={modalState?.mode === 'edit' ? 'Edit Admin Note' : 'Add a Note'}
        subtitle={
          modalState?.mode === 'edit' && modalState?.note
            ? `By ${modalState.note.created_by_name} • ${formatNoteTimestamp(modalState.note.created_at)}`
            : 'Saved securely to PostgreSQL (hidden from outside view)'
        }
        showTitleInput
        noteTitle={titleInput}
        onChangeNoteTitle={setTitleInput}
        content={contentInput}
        onChangeContent={setContentInput}
        hasExistingNote={modalState?.mode === 'edit'}
        submitting={submitting}
        errorMsg={modalError}
        onSave={handleSaveNote}
        onDelete={
          modalState?.mode === 'edit' && modalState?.note
            ? async () => {
                await handleDeleteNote(modalState.note);
                closeNoteModal();
              }
            : undefined
        }
        onClose={closeNoteModal}
      />
    </div>
  );
}
