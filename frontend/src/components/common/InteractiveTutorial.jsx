// Muster-Only Interactive Spotlight Tour Guide (Red & White Honda Theme)

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useModal } from '../../context/ModalContext';
import { useOrgStore } from '../../context/OrgStoreContext';

const MUSTER_TOUR_STEPS = [
  {
    id: 'find',
    selector: '#btnFindEmployee',
    badge: 'STEP 1 OF 4 • INSTANT FINDER',
    title: 'Find Any Employee in 1 Second',
    desc: (
      <>
        Instead of scrolling through records, simply press{' '}
        <kbd className="px-1.5 py-0.5 rounded bg-slate-900 text-white font-mono text-[11px] font-bold">/</kbd>{' '}
        or{' '}
        <kbd className="px-1.5 py-0.5 rounded bg-slate-900 text-white font-mono text-[11px] font-bold">F</kbd>{' '}
        on your keyboard to instantly summon the employee spotlight search and land on Today&apos;s cell.
      </>
    ),
    keyHint: '/ or F',
    watchKeys: ['/', 'f', 'F'],
    nextLabel: 'Next: Exceptions Only'
  },
  {
    id: 'exceptions',
    selector: '#toggle-exceptions-only-btn',
    badge: 'STEP 2 OF 4 • EXCEPTIONS FILTER',
    title: 'Filter Attendance Exceptions',
    desc: 'Toggle Exceptions Only to instantly isolate staff with Late, Absent, Early Go, Missing Punch, or Half Day marks for the active day.',
    nextLabel: 'Next: Approvals'
  },
  {
    id: 'approvals',
    selector: '#btn-approvals-queue, button[title*="Approval"]',
    badge: 'STEP 3 OF 4 • APPROVAL QUEUE',
    title: 'Review Pending Regularizations',
    desc: 'Open the Approvals queue to inspect employee punch correction requests and approve or reject them in one click with live muster sync.',
    nextLabel: 'Next: Export Sheet'
  },
  {
    id: 'export',
    selector: '#btnExportDeptMatrix',
    badge: 'STEP 4 OF 4 • EXCEL EXPORT',
    title: 'One-Click Department Muster Export',
    desc: 'Download the full 31-day Department Muster Matrix as a formatted multi-sheet Excel (.xlsx) workbook ready for attendance review and audit.',
    nextLabel: 'Finish Tour'
  }
];

export default function InteractiveTutorial() {
  const { activeModal, closeModal } = useModal();
  const { currentSuiteView } = useOrgStore();
  const isMusterScreen = currentSuiteView === 'muster-matrix';
  const isOpen = activeModal?.id === 'interactiveTutorial' && isMusterScreen;

  const [stepIdx, setStepIdx] = useState(0);
  const [keyDetected, setKeyDetected] = useState(false);
  const [targetRect, setTargetRect] = useState(null);
  const [viewport, setViewport] = useState(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 1280,
    h: typeof window !== 'undefined' ? window.innerHeight : 800
  }));

  const currentStep = MUSTER_TOUR_STEPS[stepIdx] || MUSTER_TOUR_STEPS[0];

  const measureTarget = useCallback(() => {
    if (!isOpen) return;
    setViewport({ w: window.innerWidth, h: window.innerHeight });

    const step = MUSTER_TOUR_STEPS[stepIdx];
    if (!step?.selector) {
      setTargetRect(null);
      return;
    }

    const selectors = step.selector.split(',').map(s => s.trim());
    let rect = null;
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el && el.offsetParent !== null) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          rect = r;
          break;
        }
      }
    }

    if (rect) {
      const pad = 6;
      setTargetRect({
        top: Math.max(4, rect.top - pad),
        left: Math.max(4, rect.left - pad),
        width: rect.width + pad * 2,
        height: rect.height + pad * 2,
        bottom: rect.bottom + pad
      });
    } else {
      setTargetRect(null);
    }
  }, [isOpen, stepIdx]);

  useEffect(() => {
    if (isOpen) {
      setStepIdx(0);
      setKeyDetected(false);
    }
  }, [isOpen]);

  useEffect(() => {
    setKeyDetected(false);
  }, [stepIdx]);

  useEffect(() => {
    if (!isOpen) return;
    measureTarget();
    window.addEventListener('resize', measureTarget);
    window.addEventListener('scroll', measureTarget, true);
    return () => {
      window.removeEventListener('resize', measureTarget);
      window.removeEventListener('scroll', measureTarget, true);
    };
  }, [isOpen, stepIdx, measureTarget]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        closeModal();
        return;
      }
      if (currentStep.watchKeys && currentStep.watchKeys.includes(e.key)) {
        e.preventDefault();
        setKeyDetected(true);
        return;
      }
      if (e.key === 'ArrowRight' || e.key === 'Enter') {
        e.preventDefault();
        if (stepIdx < MUSTER_TOUR_STEPS.length - 1) setStepIdx(s => s + 1);
        else closeModal();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (stepIdx > 0) setStepIdx(s => s - 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, stepIdx, currentStep, closeModal]);

  const popoverStyle = useMemo(() => {
    const cardW = Math.min(440, viewport.w - 24);
    if (!targetRect) {
      return {
        position: 'fixed',
        top: '50%',
        left: '50%',
        transform: 'translate(-50%, -50%)',
        width: `${cardW}px`,
        zIndex: 10002
      };
    }

    const spaceBelow = viewport.h - targetRect.bottom;
    const placeBelow = spaceBelow >= 270 || targetRect.top < 250;
    const top = placeBelow
      ? Math.min(viewport.h - 270, targetRect.bottom + 18)
      : Math.max(12, targetRect.top - 270);

    const idealLeft = targetRect.left + targetRect.width / 2 - cardW / 2;
    const left = Math.max(12, Math.min(viewport.w - cardW - 12, idealLeft));

    return {
      position: 'fixed',
      top: `${Math.round(top)}px`,
      left: `${Math.round(left)}px`,
      width: `${cardW}px`,
      zIndex: 10002
    };
  }, [targetRect, viewport]);

  if (!isOpen) return null;

  return (
    <div id="matrixTutorialHost" style={{ position: 'fixed', inset: 0, zIndex: 10000 }}>
      {/* Backdrop or Spotlight Cutout */}
      {targetRect ? (
        <>
          <div
            style={{
              position: 'fixed',
              top: `${targetRect.top}px`,
              left: `${targetRect.left}px`,
              width: `${targetRect.width}px`,
              height: `${targetRect.height}px`,
              borderRadius: '14px',
              border: '2px solid #DC2626',
              boxShadow: '0 0 0 9999px rgba(15, 23, 42, 0.58), 0 0 22px rgba(220, 38, 38, 0.4)',
              pointerEvents: 'none',
              transition: 'all 0.25s ease',
              zIndex: 10001
            }}
          >
            {/* Target Crosshair Badge */}
            <div
              style={{
                position: 'absolute',
                top: '-10px',
                right: '-10px',
                width: '24px',
                height: '24px',
                borderRadius: '9999px',
                backgroundColor: '#DC2626',
                color: '#FFFFFF',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                boxShadow: '0 4px 10px rgba(220, 38, 38, 0.45)'
              }}
            >
              <i className="fa-solid fa-crosshairs text-[11px]"></i>
            </div>
          </div>

          {/* Clickable backdrop */}
          <div
            style={{ position: 'fixed', inset: 0, zIndex: 10000 }}
            onClick={closeModal}
          />
        </>
      ) : (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.6)',
            backdropFilter: 'blur(3px)',
            zIndex: 10001
          }}
          onClick={closeModal}
        />
      )}

      {/* Red & White Muster Tour Card */}
      <div
        role="dialog"
        aria-modal="true"
        aria-label={currentStep.title}
        style={{
          ...popoverStyle,
          backgroundColor: '#FFFFFF',
          border: '1px solid #FECACA',
          borderTop: '4px solid #DC2626',
          borderRadius: '20px',
          boxShadow: '0 24px 55px -12px rgba(15, 23, 42, 0.3)',
          overflow: 'hidden',
          transition: 'top 0.25s ease, left 0.25s ease'
        }}
      >
        <div className="p-5 space-y-3.5">
          {/* Header Pill & Close */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span
                style={{
                  backgroundColor: '#FEF2F2',
                  color: '#DC2626',
                  border: '1px solid #FECACA'
                }}
                className="inline-flex items-center px-3 py-1 rounded-full text-[10.5px] font-black uppercase tracking-wider"
              >
                {currentStep.badge}
              </span>
              <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block"></span>
            </div>

            <button
              type="button"
              onClick={closeModal}
              style={{
                backgroundColor: '#FFF5F5',
                color: '#991B1B',
                border: '1px solid #FECACA'
              }}
              className="w-7 h-7 rounded-lg flex items-center justify-center text-xs font-bold hover:bg-red-100 transition cursor-pointer"
              title="Close Tour"
              aria-label="Close Tour"
            >
              <i className="fa-solid fa-xmark"></i>
            </button>
          </div>

          {/* Title & Description */}
          <div className="space-y-1.5">
            <h3 className="text-base font-extrabold text-slate-900 leading-snug">
              {currentStep.title}
            </h3>
            <p className="text-[13px] text-slate-600 leading-relaxed">
              {currentStep.desc}
            </p>
          </div>

          {/* Interactive Keypress Box (when step has keyHint) */}
          {currentStep.keyHint && (
            <div
              style={{
                backgroundColor: keyDetected ? '#ECFDF5' : '#FFFBFB',
                border: `1px solid ${keyDetected ? '#A7F3D0' : '#FECACA'}`
              }}
              className="px-3.5 py-2.5 rounded-xl flex items-center justify-between gap-3"
            >
              <div className="flex items-center gap-2 text-xs text-slate-600 font-semibold">
                <span>Press key:</span>
                <kbd className="px-2.5 py-1 rounded-lg bg-slate-900 text-white font-mono text-xs font-bold shadow-xs">
                  {currentStep.keyHint}
                </kbd>
              </div>
              <span
                style={{ color: keyDetected ? '#059669' : '#DC2626' }}
                className="text-xs font-bold inline-flex items-center gap-1.5"
              >
                <i className={`fa-solid ${keyDetected ? 'fa-circle-check' : 'fa-keyboard'} text-xs`}></i>
                <span>{keyDetected ? 'Key detected!' : 'Waiting for keypress...'}</span>
              </span>
            </div>
          )}

          {/* Footer Dots + Next Button */}
          <div className="pt-2 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              {MUSTER_TOUR_STEPS.map((s, i) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setStepIdx(i)}
                  aria-label={`Step ${i + 1}`}
                  style={{
                    width: stepIdx === i ? '20px' : '7px',
                    height: '7px',
                    borderRadius: '9999px',
                    backgroundColor: stepIdx === i ? '#DC2626' : '#FECACA',
                    border: 'none',
                    padding: 0,
                    cursor: 'pointer',
                    transition: 'all 0.2s ease'
                  }}
                />
              ))}
            </div>

            <div className="flex items-center gap-2">
              {stepIdx > 0 && (
                <button
                  type="button"
                  onClick={() => setStepIdx(s => s - 1)}
                  style={{
                    backgroundColor: '#FFFFFF',
                    color: '#475569',
                    border: '1px solid #CBD5E1'
                  }}
                  className="px-3 py-1.5 rounded-xl text-xs font-bold hover:bg-slate-50 cursor-pointer transition"
                >
                  Back
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  if (stepIdx < MUSTER_TOUR_STEPS.length - 1) setStepIdx(s => s + 1);
                  else closeModal();
                }}
                style={{
                  background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
                  color: '#FFFFFF',
                  boxShadow: '0 4px 14px rgba(220, 38, 38, 0.3)'
                }}
                className="px-4 py-2 rounded-xl text-xs font-extrabold cursor-pointer hover:opacity-95 transition inline-flex items-center gap-1.5"
              >
                <span>{currentStep.nextLabel}</span>
                <i className={`fa-solid ${stepIdx < MUSTER_TOUR_STEPS.length - 1 ? 'fa-arrow-right' : 'fa-check'} text-[10px]`}></i>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
