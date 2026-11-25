// CEO Bento Glance iframe container matching dashboard-v1.html lines 4950-4960

import React, { useEffect, useRef } from 'react';
import { usePreferences } from '../context/PreferencesContext';

export default function CeoBentoPage() {
  const iframeRef = useRef(null);
  const { isDarkMode } = usePreferences();

  const syncThemeToIframe = () => {
    try {
      const doc = iframeRef.current?.contentDocument;
      if (doc?.documentElement) {
        if (isDarkMode) {
          doc.documentElement.classList.add('dark');
          doc.documentElement.classList.remove('light');
        } else {
          doc.documentElement.classList.remove('dark');
          doc.documentElement.classList.add('light');
        }
      }
      iframeRef.current?.contentWindow?.postMessage({ type: 'THEME_CHANGE', isDarkMode }, '*');
    } catch (e) {}
  };

  useEffect(() => {
    syncThemeToIframe();
  }, [isDarkMode]);

  return (
    <div id="module-ceo-bento" className="flex-1 w-full flex flex-col h-full overflow-hidden">
      <iframe
        ref={iframeRef}
        id="iframe-ceo-bento"
        src="/ceo-bento-glance.html"
        scrolling="yes"
        onLoad={syncThemeToIframe}
        className="w-full border-0 block flex-1"
        style={{ minHeight: 'calc(100vh - 120px)', height: '100%' }}
        title="CEO Bento Glance"
      />
    </div>
  );
}
