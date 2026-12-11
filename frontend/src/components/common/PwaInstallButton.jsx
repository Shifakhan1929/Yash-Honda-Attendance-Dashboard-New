import React from 'react';
import { usePwaInstall } from '../../hooks/usePwaInstall';
import DualBrandLogos from './DualBrandLogos';

export default function PwaInstallButton({ variant = 'header', onAfterClick }) {
  const {
    isInstalled,
    canNativePrompt,
    isIos,
    showInstructions,
    setShowInstructions,
    promptInstall
  } = usePwaInstall();

  // Do not show install button if already running as installed PWA or Android TWA
  if (isInstalled) return null;

  const handleClick = async () => {
    await promptInstall();
    if (onAfterClick) onAfterClick();
  };

  let buttonEl = null;
  if (variant === 'login') {
    buttonEl = (
      <button
        id="pwa-install-btn-login"
        type="button"
        onClick={handleClick}
        style={{
          width: '100%',
          marginTop: '0.75rem',
          padding: '0.65rem 1rem',
          borderRadius: '0.85rem',
          background: '#FFF5F5',
          border: '1.5px solid #FECACA',
          color: '#B91C1C',
          fontSize: '0.76rem',
          fontWeight: 800,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '0.5rem',
          cursor: 'pointer'
        }}
      >
        <i className="fa-solid fa-mobile-screen-button"></i>
        <span>{canNativePrompt ? 'Install Attendance App' : 'Install App on Device'}</span>
      </button>
    );
  } else if (variant === 'drawer') {
    buttonEl = (
      <button
        id="pwa-install-btn-drawer"
        type="button"
        onClick={handleClick}
        className="w-full px-3 py-2.5 rounded-xl text-xs font-bold bg-red-50 text-red-700 border border-red-200 flex items-center gap-2.5 cursor-pointer"
      >
        <i className="fa-solid fa-download w-4 text-center"></i>
        <span>{canNativePrompt ? 'Install App' : 'Install App Guide'}</span>
      </button>
    );
  } else {
    buttonEl = (
      <button
        id="pwa-install-btn-header"
        type="button"
        onClick={handleClick}
        style={{
          backgroundColor: '#FEF2F2',
          color: '#B91C1C',
          border: '1px solid #FECACA'
        }}
        className="px-2.5 py-1 rounded-xl hover:bg-red-100/80 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer shadow-2xs active:scale-95"
        title="Install Yash Honda Hairport Attendance as an app"
      >
        <i className="fa-solid fa-download text-[10px]"></i>
        <span>Install App</span>
      </button>
    );
  }

  return (
    <>
      {buttonEl}

      {showInstructions && (
        <div
          className="fixed inset-0 z-[9999999] bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setShowInstructions(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Install Yash Honda Hairport Attendance"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-red-200 dark:border-white/10 border-t-4 border-t-red-600 rounded-2xl shadow-2xl p-5 space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="shrink-0">
                  <h3 className="text-sm font-black text-slate-900 dark:text-white">
                    Install Yash Honda Hairport Attendance
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Add to your home screen or desktop for standalone access
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <DualBrandLogos variant="compact" />
                <button
                  type="button"
                  onClick={() => setShowInstructions(false)}
                  className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-white/10 text-slate-500 flex items-center justify-center cursor-pointer"
                  aria-label="Close install guide"
                >
                  <i className="fa-solid fa-xmark"></i>
                </button>
              </div>
            </div>

            {isIos ? (
              <ol className="text-xs text-slate-700 dark:text-slate-300 space-y-2 list-decimal pl-5 leading-relaxed">
                <li>Tap the <strong>Share</strong> icon in Safari&apos;s toolbar.</li>
                <li>Scroll down and tap <strong>Add to Home Screen</strong>.</li>
                <li>Confirm <strong>Yash Honda Hairport Attendance</strong> and tap <strong>Add</strong>.</li>
              </ol>
            ) : (
              <ol className="text-xs text-slate-700 dark:text-slate-300 space-y-2 list-decimal pl-5 leading-relaxed">
                <li>Open your browser menu (<strong>⋮</strong> in Chrome/Edge on Android or Desktop).</li>
                <li>Select <strong>Install app</strong> or <strong>Add to Home screen</strong>.</li>
                <li>Confirm installation to launch Yash Honda Hairport Attendance in standalone mode.</li>
              </ol>
            )}

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => setShowInstructions(false)}
                className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer"
              >
                Got It
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
