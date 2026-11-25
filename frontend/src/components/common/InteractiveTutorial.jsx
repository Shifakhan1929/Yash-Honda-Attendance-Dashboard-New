// Guided Speed Guide Interactive Tour Modal matching dashboard-v1.html lines 22938-23045

import React, { useState } from 'react';
import { useModal } from '../../context/ModalContext';

export default function InteractiveTutorial() {
  const { activeModal, closeModal } = useModal();
  const [step, setStep] = useState(1);

  if (activeModal?.id !== 'interactiveTutorial') return null;

  const steps = [
    {
      title: 'Multi-Facility Roll Call Register',
      desc: 'The "Day wise" register tracks daily presence across Bigwing, Phursungi, Redwing, Wadki, Saswad, Urlikanchan, BT Gowde, and Sasangenagar facilities with 100% biometric synchronization.',
      badge: 'Step 1 of 4 • Facility Roster'
    },
    {
      title: 'Department Month Matrix Grid',
      desc: 'The "Muster" view displays all 31 days with instant cell-editing, status color tags, Sunday tracking, and one-click export to formatted Excel workbooks.',
      badge: 'Step 2 of 4 • Matrix Grid'
    },
    {
      title: '14-Day Auto-Lock Protection',
      desc: 'Historical attendance records older than 14 days are automatically protected by server-side cron against tampering, accidental overwrite, or deletion.',
      badge: 'Step 3 of 4 • Retention Lock'
    },
    {
      title: 'Employee Self-Service (ESS) PWA',
      desc: 'Staff can log in with their 10-digit mobile number, inspect live punch times, request punch regularizations, and generate bank-grade official salary payslips.',
      badge: 'Step 4 of 4 • Mobile Portal'
    }
  ];

  const currentStep = steps[step - 1];

  return (
    <div
      id="matrixTutorialHost"
      className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/70 backdrop-blur-md p-4 overflow-hidden"
    >
      <div className="relative w-[430px] max-w-[calc(100vw-32px)] backdrop-blur-2xl bg-white/95 dark:bg-[#141C2B]/95 border border-white/80 dark:border-white/10 rounded-2xl p-5 shadow-2xl transition-all duration-500 ease-spring">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-100 dark:border-white/[0.06] pb-3 mb-3">
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 ring-1 ring-indigo-500/20">
              {currentStep.badge}
            </span>
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
          </div>
          <button
            type="button"
            onClick={closeModal}
            className="w-7 h-7 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/10 flex items-center justify-center transition"
          >
            ✕
          </button>
        </div>

        {/* Body */}
        <div className="mb-4">
          <h3 className="text-base font-extrabold text-slate-900 dark:text-white tracking-tight mb-1.5">
            {currentStep.title}
          </h3>
          <p className="text-[12.5px] text-slate-600 dark:text-slate-300 leading-relaxed">
            {currentStep.desc}
          </p>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between pt-3 border-t border-slate-100 dark:border-white/[0.06]">
          {/* Dots */}
          <div className="flex items-center gap-1.5">
            {steps.map((_, i) => (
              <span
                key={i}
                className={`w-2 h-2 rounded-full transition-all ${
                  step === i + 1 ? 'bg-indigo-600 scale-125' : 'bg-slate-200 dark:bg-white/20'
                }`}
              />
            ))}
          </div>

          <div className="flex items-center gap-2">
            {step > 1 && (
              <button
                type="button"
                onClick={() => setStep(step - 1)}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/10 transition"
              >
                Previous
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (step < steps.length) setStep(step + 1);
                else closeModal();
              }}
              className="px-4 py-1.5 rounded-lg text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white shadow-soft transition active:scale-95 flex items-center gap-1.5"
            >
              <span>{step < steps.length ? 'Next' : 'Finish Tour'}</span>
              <i className="fa-solid fa-arrow-right text-[10px]"></i>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
