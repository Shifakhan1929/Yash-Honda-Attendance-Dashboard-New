// Employee Regularization Request Modal matching dashboard-v1.html lines 3087-3190

import React, { useState } from 'react';
import { useModal } from '../../context/ModalContext';
import { useOrgStore } from '../../context/OrgStoreContext';
import { getEmployeeKey } from '../../utils/dateHelpers';

export default function RegularizationModal() {
  const { activeModal, closeModal, toast } = useModal();
  const { currentActiveDay, selectedMonthIdx, selectedYear, submitRegularization } = useOrgStore();

  const emp = activeModal?.payload?.employee;

  const [dateNum, setDateNum] = useState(currentActiveDay);
  const [punchInTime, setPunchInTime] = useState('09:30');
  const [punchOutTime, setPunchOutTime] = useState('18:30');
  const [status, setStatus] = useState('P');
  const [reasonCategory, setReasonCategory] = useState('Forgot Punch-In (Clock-in missed)');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (activeModal?.id !== 'regularizationModal' || !emp) return null;

  const handleSubmit = async () => {
    if (!reason.trim()) {
      toast('Please enter the reason for punch regularization.', 'error');
      return;
    }

    setSubmitting(true);
    try {
      const empKey = emp.empKey || getEmployeeKey(emp);
      const res = await submitRegularization({
        empKey,
        employeeName: emp.name || 'Employee',
        punchCode: emp.punc || '',
        department: emp.dept || '',
        location: emp.loc || '',
        year: selectedYear,
        monthIdx: selectedMonthIdx,
        dayNum: Number(dateNum),
        requestedStatus: status,
        inTime: punchInTime,
        outTime: punchOutTime,
        reasonCategory,
        reason: reason.trim()
      });

      if (res && res.ok) {
        const reqId = res.regularization?.id || 'REQ';
        toast(`Regularization request #${reqId} submitted to management.`, 'success');
        setReason('');
        closeModal();
      } else {
        toast(res?.error || 'Failed to submit regularization request.', 'error');
      }
    } catch (err) {
      toast(err?.message || 'Failed to submit regularization request.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      id="modal-employee-regularization"
      style={{ zIndex: 99999 }}
      className="fixed inset-0 flex items-center justify-center bg-slate-950/65 backdrop-blur-sm p-4 overflow-y-auto"
    >
      <div
        style={{
          colorScheme: 'light',
          backgroundColor: '#FFFFFF',
          border: '1px solid #E2E8F0',
          borderTop: '4px solid #DC2626',
          boxShadow: '0 25px 60px -15px rgba(220, 38, 38, 0.22), 0 10px 30px -10px rgba(15, 23, 42, 0.15)',
          color: '#0F172A'
        }}
        className="relative w-full max-w-md rounded-3xl overflow-hidden"
      >
        {/* Honda Red & White Header */}
        <div
          style={{
            background: 'linear-gradient(135deg, #FEF2F2 0%, #FFF5F5 50%, #FFFFFF 100%)',
            borderBottom: '1px solid #FEE2E2'
          }}
          className="px-6 py-4 flex items-center justify-between"
        >
          <div className="flex items-center gap-3">
            <div
              style={{
                background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
                color: '#FFFFFF',
                boxShadow: '0 4px 12px rgba(220, 38, 38, 0.3)'
              }}
              className="w-10 h-10 rounded-xl flex items-center justify-center font-bold text-sm shrink-0"
            >
              <i className="fa-solid fa-clock-rotate-left"></i>
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 style={{ color: '#0F172A' }} className="text-sm font-extrabold">
                  Punch Regularization Request
                </h3>
                <span
                  style={{
                    backgroundColor: '#FEE2E2',
                    color: '#B91C1C',
                    border: '1px solid #FECACA'
                  }}
                  className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full"
                >
                  #{emp.punc || '—'}
                </span>
              </div>
              <p style={{ color: '#64748B' }} className="text-[11px] font-medium mt-0.5">
                {emp.name}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={closeModal}
            style={{
              backgroundColor: '#FEF2F2',
              color: '#DC2626',
              border: '1px solid #FEE2E2'
            }}
            className="w-8 h-8 rounded-full flex items-center justify-center transition cursor-pointer hover:opacity-80"
          >
            <i className="fa-solid fa-xmark text-sm"></i>
          </button>
        </div>

        <div style={{ backgroundColor: '#FFFFFF' }} className="p-6 space-y-3.5 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label style={{ color: '#334155' }} className="font-bold block mb-1">
                Day of Month
              </label>
              <input
                type="number"
                min="1"
                max="31"
                placeholder="1"
                value={dateNum === 0 || dateNum === '' || dateNum == null ? '' : dateNum}
                onChange={(e) => setDateNum(e.target.value === '' ? '' : Number(e.target.value))}
                style={{
                  backgroundColor: '#F8FAFC',
                  border: '1.5px solid #E2E8F0',
                  color: '#0F172A'
                }}
                className="w-full rounded-xl px-3 py-2 font-mono font-bold focus:outline-none"
              />
            </div>
            <div>
              <label style={{ color: '#334155' }} className="font-bold block mb-1">
                Target Status
              </label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                style={{
                  backgroundColor: '#F8FAFC',
                  border: '1.5px solid #E2E8F0',
                  color: '#0F172A'
                }}
                className="w-full rounded-xl px-3 py-2 font-bold font-mono focus:outline-none cursor-pointer"
              >
                <option value="P">P (Present)</option>
                <option value="HD">HD (Half Day)</option>
                <option value="FILD">FILD (Field Visit)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label style={{ color: '#334155' }} className="font-bold block mb-1">
                Actual In-Time
              </label>
              <input
                type="time"
                value={punchInTime}
                onChange={(e) => setPunchInTime(e.target.value)}
                style={{
                  backgroundColor: '#F8FAFC',
                  border: '1.5px solid #E2E8F0',
                  color: '#0F172A'
                }}
                className="w-full rounded-xl px-3 py-2 font-mono focus:outline-none"
              />
            </div>
            <div>
              <label style={{ color: '#334155' }} className="font-bold block mb-1">
                Actual Out-Time
              </label>
              <input
                type="time"
                value={punchOutTime}
                onChange={(e) => setPunchOutTime(e.target.value)}
                style={{
                  backgroundColor: '#F8FAFC',
                  border: '1.5px solid #E2E8F0',
                  color: '#0F172A'
                }}
                className="w-full rounded-xl px-3 py-2 font-mono focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label style={{ color: '#334155' }} className="font-bold block mb-1.5">
              Reason Category <span style={{ color: '#DC2626' }}>*</span>
            </label>
            <select
              value={reasonCategory}
              onChange={(e) => setReasonCategory(e.target.value)}
              style={{
                backgroundColor: '#F8FAFC',
                border: '1.5px solid #E2E8F0',
                color: '#0F172A'
              }}
              className="w-full rounded-xl px-3 py-2 text-xs font-semibold focus:outline-none cursor-pointer"
            >
              <option value="Forgot Punch-In (Clock-in missed)">Forgot Punch-In (Clock-in missed)</option>
              <option value="Forgot Punch-Out (Clock-out missed)">Forgot Punch-Out (Clock-out missed)</option>
              <option value="Forgot Both In & Out (Attended full shift)">Forgot Both In &amp; Out (Attended full shift)</option>
              <option value="Biometric Sensor / Machine Not Scanning">Biometric Sensor / Machine Not Scanning</option>
              <option value="On Field Duty / Workshop Outside Call">On Field Duty / Workshop Outside Call</option>
              <option value="Other Official Assignment">Other Official Assignment</option>
            </select>
          </div>

          <div>
            <label style={{ color: '#334155' }} className="font-bold block mb-1">
              Reason for Punch Exception <span style={{ color: '#DC2626' }}>*</span>
            </label>
            <textarea
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Biometric machine failed to detect thumbprint at service bay..."
              style={{
                backgroundColor: '#F8FAFC',
                border: '1.5px solid #E2E8F0',
                color: '#0F172A'
              }}
              className="w-full rounded-xl p-2.5 focus:outline-none"
            />
          </div>

          {/* Approval Routing Banner (Honda Red & White) */}
          <div
            style={{
              backgroundColor: '#FEF2F2',
              border: '1px solid #FECACA',
              color: '#7F1D1D'
            }}
            className="p-3.5 rounded-2xl flex items-start gap-2.5"
          >
            <i style={{ color: '#DC2626' }} className="fa-solid fa-shield-halved text-sm mt-0.5 shrink-0"></i>
            <p className="text-[11.5px] leading-relaxed">
              <strong style={{ color: '#991B1B' }} className="font-bold">Approval Routing:</strong> This request will be submitted to the{' '}
              <strong style={{ color: '#991B1B' }} className="font-bold">HR &amp; Executive Approval Queue</strong> for verification before attendance muster records are adjusted.
            </p>
          </div>
        </div>

        {/* Footer Actions */}
        <div
          style={{
            backgroundColor: '#F8FAFC',
            borderTop: '1px solid #F1F5F9'
          }}
          className="px-6 py-4 flex justify-end gap-2.5"
        >
          <button
            type="button"
            onClick={closeModal}
            style={{
              backgroundColor: '#FFFFFF',
              border: '1px solid #E2E8F0',
              color: '#475569'
            }}
            className="px-4 py-2.5 rounded-xl text-xs font-bold transition cursor-pointer hover:opacity-80"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={handleSubmit}
            style={{
              background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 50%, #B91C1C 100%)',
              color: '#FFFFFF',
              boxShadow: '0 8px 20px -4px rgba(220, 38, 38, 0.4)',
              opacity: submitting ? 0.65 : 1
            }}
            className="px-5 py-2.5 rounded-xl text-xs font-extrabold tracking-wide transition cursor-pointer active:scale-95 flex items-center gap-2 disabled:cursor-not-allowed"
          >
            <i className={`fa-solid ${submitting ? 'fa-spinner fa-spin' : 'fa-paper-plane'} text-[11px]`}></i>
            <span>{submitting ? 'Submitting...' : 'Submit for Approval'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
