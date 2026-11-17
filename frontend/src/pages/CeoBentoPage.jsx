// CEO Bento Glance iframe container matching dashboard-v1.html lines 4950-4960

import React from 'react';

export default function CeoBentoPage() {
  return (
    <div id="module-ceo-bento" className="flex-1 w-full flex flex-col h-full overflow-hidden">
      <iframe
        id="iframe-ceo-bento"
        src="/ceo-bento-glance.html"
        scrolling="yes"
        className="w-full border-0 block flex-1"
        style={{ minHeight: 'calc(100vh - 120px)', height: '100%' }}
        title="CEO Bento Glance"
      />
    </div>
  );
}
