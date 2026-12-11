import React, { useEffect } from 'react';
import ModalPortal from '../common/ModalPortal';

export default function HalfScreenNotepadDrawer({
  isOpen,
  title = 'Notepad',
  subtitle = '',
  showTitleInput = false,
  noteTitle = '',
  onChangeNoteTitle,
  content = '',
  onChangeContent,
  hasExistingNote = false,
  submitting = false,
  errorMsg = '',
  onSave,
  onDelete,
  onClose
}) {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && !submitting) {
        onClose?.();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, submitting, onClose]);

  if (!isOpen) return null;

  const charCount = (content || '').length;
  const lineCount = content ? content.split('\n').length : 0;

  return (
    <ModalPortal>
    <div
      style={{ zIndex: 9999 }}
      className="fixed inset-0 bg-slate-950/55 backdrop-blur-xs flex justify-end animate-fadeIn"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) {
          onClose?.();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        style={{
          borderTop: '4px solid #DC2626',
          boxShadow: '-16px 0 48px rgba(15, 23, 42, 0.22)'
        }}
        className="w-full md:w-1/2 h-full bg-white dark:bg-slate-900 border-l border-red-200/80 dark:border-white/10 flex flex-col overflow-hidden"
      >
        {/* Drawer Header */}
        <div
          style={{
            background: 'linear-gradient(135deg, #FFF5F5 0%, #FFFFFF 100%)',
            borderBottom: '1px solid #FEE2E2'
          }}
          className="px-6 py-4 flex items-center justify-between gap-3 shrink-0"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div
              style={{
                background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
                color: '#FFFFFF',
                boxShadow: '0 6px 16px -4px rgba(220, 38, 38, 0.35)'
              }}
              className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
            >
              <i className="fa-solid fa-book-open text-sm"></i>
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-extrabold text-slate-900 dark:text-white truncate">
                {title}
              </h3>
              {subtitle && (
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                  {subtitle}
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            style={{
              backgroundColor: '#FFF5F5',
              color: '#991B1B',
              border: '1px solid #FECACA'
            }}
            className="w-9 h-9 rounded-xl flex items-center justify-center hover:bg-red-100 transition cursor-pointer shrink-0"
            aria-label="Close notepad"
          >
            <i className="fa-solid fa-xmark text-sm"></i>
          </button>
        </div>

        {/* Notepad Body */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSave?.();
          }}
          className="flex-1 flex flex-col min-h-0 bg-slate-50/40 dark:bg-slate-950/30"
        >
          <div className="flex-1 flex flex-col min-h-0 p-5 md:p-6 gap-4">
            {errorMsg && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-700 shrink-0">
                {errorMsg}
              </div>
            )}

            {showTitleInput && (
              <div className="shrink-0">
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                  Note Title (Optional)
                </label>
                <input
                  type="text"
                  maxLength={150}
                  value={noteTitle}
                  onChange={(e) => onChangeNoteTitle?.(e.target.value)}
                  placeholder="e.g. Terminal Maintenance / Network Check"
                  disabled={submitting}
                  style={{
                    backgroundColor: '#FFFFFF',
                    border: '1.5px solid #E2E8F0',
                    color: '#0F172A'
                  }}
                  className="w-full px-3.5 py-2.5 text-sm font-semibold rounded-xl focus:outline-none focus:border-red-500 transition"
                />
              </div>
            )}

            {/* Ruled Notepad Paper Area */}
            <div
              style={{
                backgroundColor: '#FFFEFA',
                border: '1.5px solid #FECACA',
                boxShadow: 'inset 0 2px 6px rgba(15, 23, 42, 0.04)'
              }}
              className="flex-1 flex flex-col min-h-0 rounded-2xl overflow-hidden"
            >
              <div
                style={{
                  backgroundColor: '#FEF2F2',
                  borderBottom: '1px solid #FECACA'
                }}
                className="px-4 py-2 flex items-center justify-between text-[11px] font-bold text-red-800 shrink-0"
              >
                <span className="inline-flex items-center gap-1.5">
                  <i className="fa-solid fa-pen-nib text-[10px]"></i>
                  <span>Private Note Pad (Hidden on main screen)</span>
                </span>
                <span className="font-mono text-[10.5px] text-red-700/80">
                  {lineCount} {lineCount === 1 ? 'line' : 'lines'} &bull; {charCount} chars
                </span>
              </div>

              <textarea
                autoFocus
                value={content}
                onChange={(e) => onChangeContent?.(e.target.value)}
                placeholder="Write your private device notes, maintenance logs, or instructions here..."
                disabled={submitting}
                style={{
                  backgroundColor: 'transparent',
                  backgroundImage: 'repeating-linear-gradient(transparent, transparent 27px, #F1F5F9 28px)',
                  lineHeight: '28px',
                  fontSize: '14px',
                  color: '#0F172A',
                  padding: '14px 20px',
                  resize: 'none'
                }}
                className="flex-1 w-full h-full focus:outline-none custom-scrollbar"
              />
            </div>
          </div>

          {/* Drawer Footer */}
          <div
            style={{
              backgroundColor: '#FFFFFF',
              borderTop: '1px solid #FEE2E2'
            }}
            className="px-6 py-4 flex items-center justify-between gap-3 shrink-0"
          >
            <div>
              {hasExistingNote && onDelete && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={onDelete}
                  style={{
                    backgroundColor: '#FEF2F2',
                    color: '#DC2626',
                    border: '1px solid #FCA5A5'
                  }}
                  className="px-3.5 py-2 rounded-xl text-xs font-bold hover:bg-red-100 transition cursor-pointer inline-flex items-center gap-1.5"
                >
                  <i className="fa-solid fa-trash-can text-xs"></i>
                  <span>Delete Note</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                disabled={submitting}
                onClick={onClose}
                style={{
                  backgroundColor: '#FFFFFF',
                  color: '#475569',
                  border: '1px solid #CBD5E1'
                }}
                className="px-4 py-2 rounded-xl text-xs font-bold hover:bg-slate-50 transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                style={{
                  background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
                  color: '#FFFFFF',
                  boxShadow: '0 4px 12px rgba(220, 38, 38, 0.28)'
                }}
                className="px-5 py-2 rounded-xl text-xs font-extrabold hover:opacity-95 transition cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5"
              >
                {submitting && <i className="fa-solid fa-spinner fa-spin text-xs"></i>}
                <i className="fa-solid fa-floppy-disk text-xs"></i>
                <span>{submitting ? 'Saving...' : 'Save Note'}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
    </ModalPortal>
  );
}
