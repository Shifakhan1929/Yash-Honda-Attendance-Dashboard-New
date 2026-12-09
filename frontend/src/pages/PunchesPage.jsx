// Top-level Punches Page (Daily Punch IN / OUT & Raw Biometric Scan Logs)

import React from 'react';
import MasterAttendanceTab from '../components/admin/MasterAttendanceTab';

export default function PunchesPage() {
  return (
    <div
      id="module-punches"
      style={{ backgroundColor: '#FFFBFB' }}
      className="flex-1 min-h-0 flex flex-col overflow-hidden relative z-10 w-full h-full"
    >
      <MasterAttendanceTab />
    </div>
  );
}
