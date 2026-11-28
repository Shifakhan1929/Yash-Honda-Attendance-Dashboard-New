// Saved Notes & Add/Edit/View Note Modals for ADMIN -> DEVICE STATUS

import React, { useState, useEffect, useCallback } from 'react';
import { useOrgStore } from '../../context/OrgStoreContext';
import { useAuth } from '../../context/AuthContext';
import { useModal } from '../../context/ModalContext';
import { fetchDeviceNotes, createDeviceNote, updateDeviceNote, deleteDeviceNote } from '../../api/apiClient';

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

  const [notes, setNotes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');

  // Modal state: { mode: 'create' | 'edit' | 'view', note?: object } | null
  const [modalState, setModalState] = useState(null);
  const [titleInput, setTitleInput] = useState('');
  const [contentInput, setContentInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [modalError, setModalError] = useState('');

  const loadNotes = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await fetchDeviceNotes(currentOrgKey);
      if (res && res.ok && Array.isArray(res.notes)) {
        setNotes(res.notes);
      } else {
        setErrorMsg(res?.error || 'Failed to load notes.');
      }
    } catch (err) {
      setErrorMsg(err?.message || 'Failed to load notes.');
    } finally {
      setLoading(false);
    }
  }, [currentOrgKey]);

  useEffect(() => {
    loadNotes();
  }, [loadNotes]);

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

  const openViewModal = (note) => {
    setModalState({ mode: 'view', note });
  };

  const handleSaveNote = async (e) => {
    e.preventDefault();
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
              <div className="space-y-1.5 min-w-0">
                <div className="flex items-start justify-between gap-2">
                  <h4 className="text-xs font-extrabold text-slate-900 dark:text-white truncate">
                    {note.title || 'Untitled Note'}
                  </h4>
                  <span className="text-[10px] font-mono text-slate-400 shrink-0">
                    #{note.id}
                  </span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 whitespace-pre-wrap break-words line-clamp-4 leading-relaxed">
                  {note.content}
                </p>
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
                  <button
                    type="button"
                    onClick={() => openViewModal(note)}
                    className="p-1.5 rounded-lg transition cursor-pointer"
                    style={{ background: '#FFFFFF', color: '#475569', border: '1px solid #E2E8F0' }}
                    title="View Note"
                  >
                    <i className="fa-regular fa-eye text-xs"></i>
                  </button>
                  {canManageNotes && (
                    <>
                      <button
                        type="button"
                        onClick={() => openEditModal(note)}
                        className="p-1.5 rounded-lg transition cursor-pointer"
                        style={{ background: '#FEF2F2', color: '#B91C1C', border: '1px solid #FECACA' }}
                        title="Edit Note"
                      >
                        <i className="fa-solid fa-pen-to-square text-xs"></i>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteNote(note)}
                        className="p-1.5 rounded-lg transition cursor-pointer"
                        style={{ background: '#FEE2E2', color: '#DC2626', border: '1px solid #FCA5A5' }}
                        title="Delete Note"
                      >
                        <i className="fa-solid fa-trash-can text-xs"></i>
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Create / Edit / View Note Modal */}
      {modalState && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs animate-fadeIn">
          <div className="relative w-full max-w-lg bg-white dark:bg-slate-900 rounded-2xl border border-red-200 dark:border-white/10 border-t-4 border-t-red-600 shadow-2xl overflow-hidden">
            <div className="p-4 border-b border-red-100 dark:border-white/10 flex items-center justify-between bg-red-50/40 dark:bg-slate-900">
              <h3 className="font-display font-bold text-base text-slate-900 dark:text-white flex items-center gap-2">
                <i className="fa-solid fa-note-sticky text-red-600"></i>
                <span>
                  {modalState.mode === 'create'
                    ? 'Add a Note'
                    : modalState.mode === 'edit'
                    ? 'Edit Note'
                    : (modalState.note?.title || 'View Note')}
                </span>
              </h3>
              <button
                type="button"
                onClick={closeNoteModal}
                className="text-slate-400 hover:text-red-600 p-1 rounded-lg cursor-pointer"
              >
                <i className="fa-solid fa-xmark text-sm"></i>
              </button>
            </div>

            {modalState.mode === 'view' ? (
              <div className="p-5 space-y-4">
                <div className="p-3.5 rounded-xl bg-red-50/30 dark:bg-slate-800/50 border border-red-100 dark:border-white/10 text-xs text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words max-h-72 overflow-y-auto leading-relaxed">
                  {modalState.note?.content}
                </div>
                <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                  <span>Created by <strong>{modalState.note?.created_by_name}</strong></span>
                  <span className="font-mono">{formatNoteTimestamp(modalState.note?.created_at)}</span>
                </div>
                <div className="flex justify-end gap-2 pt-1">
                  {canManageNotes && (
                    <button
                      type="button"
                      onClick={() => openEditModal(modalState.note)}
                      className="px-4 py-2 rounded-xl text-xs font-bold cursor-pointer"
                      style={{ background: '#FEF2F2', color: '#B91C1C', border: '1px solid #FECACA' }}
                    >
                      Edit Note
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={closeNoteModal}
                    className="px-4 py-2 rounded-xl text-xs font-bold cursor-pointer"
                    style={{ background: '#FFFFFF', color: '#475569', border: '1px solid #CBD5E1' }}
                  >
                    Close
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSaveNote} className="p-5 space-y-4">
                {modalError && (
                  <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 text-xs font-semibold text-rose-700 dark:text-rose-300">
                    {modalError}
                  </div>
                )}

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Note Title <span className="text-slate-400 font-normal">(Optional)</span>
                  </label>
                  <input
                    type="text"
                    maxLength={150}
                    value={titleInput}
                    onChange={(e) => setTitleInput(e.target.value)}
                    placeholder="e.g. Bigwing Terminal Maintenance Reminder"
                    disabled={submitting}
                    className="w-full px-3.5 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-red-200/80 dark:border-white/10 rounded-xl focus:outline-none focus:ring-2 focus:ring-red-500/20 text-slate-900 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Note Description / Content <span className="text-red-600">*</span>
                  </label>
                  <textarea
                    required
                    rows={5}
                    value={contentInput}
                    onChange={(e) => setContentInput(e.target.value)}
                    placeholder="Write instructions, observations, or reminders..."
                    disabled={submitting}
                    className="w-full px-3.5 py-2.5 text-xs bg-slate-50 dark:bg-slate-800 border border-red-200/80 dark:border-white/10 rounded-xl focus:outline-none focus:ring-2 focus:ring-red-500/20 text-slate-900 dark:text-white resize-y"
                  />
                </div>

                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={closeNoteModal}
                    disabled={submitting}
                    className="px-4 py-2 text-xs font-semibold rounded-xl transition cursor-pointer"
                    style={{ background: '#FFFFFF', color: '#475569', border: '1px solid #CBD5E1' }}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="px-5 py-2 text-xs font-bold rounded-xl transition disabled:opacity-50 cursor-pointer flex items-center gap-1.5"
                    style={{ background: 'linear-gradient(135deg, #DC2626, #B91C1C)', color: '#FFFFFF', border: '1px solid #B91C1C' }}
                  >
                    {submitting && <i className="fa-solid fa-spinner fa-spin text-xs"></i>}
                    <span>{submitting ? 'Saving...' : 'Save Note'}</span>
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
