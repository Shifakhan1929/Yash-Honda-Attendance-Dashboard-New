// Official Bank-Grade Salary Payslip Modal matching dashboard-v1.html lines 4028-4190

import React from 'react';
import { useModal } from '../../context/ModalContext';
import { useRules } from '../../context/RulesContext';
import { calculateEmployeePayslip } from '../../utils/payslipEngine';

export default function BankGradePayslipModal() {
  const { activeModal, closeModal } = useModal();
  const { rules } = useRules();

  if (activeModal?.id !== 'payslipModal') return null;

  const emp = activeModal.payload?.employee;
  const monthIdx = activeModal.payload?.monthIdx !== undefined ? activeModal.payload.monthIdx : 9;
  const payslip = calculateEmployeePayslip(emp, monthIdx, rules);

  if (!payslip || !emp) return null;

  return (
    <div
      id="modal-employee-payslip"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4 overflow-y-auto"
    >
      <div className="relative w-full max-w-3xl my-auto bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col">
        {/* Modal Top Bar */}
        <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-lg bg-emerald-500 text-slate-950 flex items-center justify-center font-bold text-xs">
              <i className="fa-solid fa-file-invoice"></i>
            </div>
            <div>
              <strong className="text-xs font-bold block">{payslip.monthYear}</strong>
              <span className="text-[10px] text-slate-400 font-mono">Ref: {payslip.docRef}</span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="px-3 py-1 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold transition flex items-center gap-1.5 cursor-pointer"
            >
              <i className="fa-solid fa-print text-[10px]"></i>
              <span>Print Statement</span>
            </button>
            <button
              type="button"
              onClick={closeModal}
              className="w-7 h-7 rounded-xl hover:bg-white/20 flex items-center justify-center text-slate-300 hover:text-white transition"
            >
              ✕
            </button>
          </div>
        </div>

        {/* Printable Payslip Card */}
        <div id="payslip-printable-card" className="p-6 md:p-8 space-y-6 bg-white text-slate-900 select-text text-xs">
          {/* Header */}
          <div className="flex justify-between items-start border-b border-slate-200 pb-4">
            <div>
              <div className="text-lg font-black tracking-tight text-slate-950">YASH HONDA DEALERSHIP</div>
              <div className="text-[11px] text-slate-500">Yash Two Wheeler Pvt. Ltd. &bull; Hadapsar HQ, Pune</div>
              <div className="text-[10px] text-slate-400 font-mono mt-0.5">GSTIN: 27AABCY1234F1Z8</div>
            </div>
            <div className="text-right font-mono">
              <div className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200 text-[11px] font-bold inline-block">
                OFFICIAL SALARY SLIP
              </div>
              <div className="text-[10.5px] text-slate-500 mt-1">{payslip.monthYear}</div>
            </div>
          </div>

          {/* Employee Metadata Grid */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 p-3.5 bg-slate-50 rounded-2xl border border-slate-200/80 text-[11.5px]">
            <div>
              <span className="text-[10px] text-slate-400 font-mono uppercase block">Employee Name</span>
              <strong className="text-slate-900 block">{emp.name}</strong>
            </div>
            <div>
              <span className="text-[10px] text-slate-400 font-mono uppercase block">Biometric Punch #</span>
              <strong className="font-mono text-slate-900 block">{emp.punc || '—'}</strong>
            </div>
            <div>
              <span className="text-[10px] text-slate-400 font-mono uppercase block">Department</span>
              <strong className="text-slate-900 block">{emp._deptName || emp.dept || 'General'}</strong>
            </div>
            <div>
              <span className="text-[10px] text-slate-400 font-mono uppercase block">Designation</span>
              <strong className="text-slate-900 block">{emp.desig || 'Staff'}</strong>
            </div>
          </div>

          {/* Attendance Summary Strip */}
          <div className="grid grid-cols-4 gap-2 text-center p-3 rounded-xl border border-slate-200 font-mono text-xs">
            <div>
              <span className="text-[10px] text-slate-400 uppercase block">Present Days</span>
              <strong className="text-emerald-700 font-black">{payslip.pCount}</strong>
            </div>
            <div>
              <span className="text-[10px] text-slate-400 uppercase block">Weekly Off</span>
              <strong className="text-indigo-700 font-black">{payslip.woCount}</strong>
            </div>
            <div>
              <span className="text-[10px] text-slate-400 uppercase block">Late Penalty Cut</span>
              <strong className="text-rose-700 font-black">-{payslip.latCut}d</strong>
            </div>
            <div className="bg-emerald-50 rounded-lg py-1">
              <span className="text-[10px] text-emerald-800 uppercase block font-bold">Net Paid Days</span>
              <strong className="text-emerald-800 font-black">{payslip.netPaidDays} / {payslip.totalDays}</strong>
            </div>
          </div>

          {/* Earnings vs Deductions Table */}
          <div className="border border-slate-200 rounded-2xl overflow-hidden">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-100 border-b border-slate-200 font-bold uppercase text-[10px] text-slate-600">
                <tr>
                  <th className="px-4 py-2">Earnings Component</th>
                  <th className="px-4 py-2 text-right border-r border-slate-200">Amount (INR)</th>
                  <th className="px-4 py-2">Deductions</th>
                  <th className="px-4 py-2 text-right">Amount (INR)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono text-[11px]">
                <tr>
                  <td className="px-4 py-2">Basic Salary (50%)</td>
                  <td className="px-4 py-2 text-right border-r border-slate-200">₹{payslip.earnings.basic.toLocaleString('en-IN')}</td>
                  <td className="px-4 py-2">Provident Fund (PF 12%)</td>
                  <td className="px-4 py-2 text-right text-rose-600">₹{payslip.deductions.pf.toLocaleString('en-IN')}</td>
                </tr>
                <tr>
                  <td className="px-4 py-2">House Rent Allowance (HRA 25%)</td>
                  <td className="px-4 py-2 text-right border-r border-slate-200">₹{payslip.earnings.hra.toLocaleString('en-IN')}</td>
                  <td className="px-4 py-2">Professional Tax (PT)</td>
                  <td className="px-4 py-2 text-right text-rose-600">₹{payslip.deductions.pt.toLocaleString('en-IN')}</td>
                </tr>
                <tr>
                  <td className="px-4 py-2">Conveyance Allowance (15%)</td>
                  <td className="px-4 py-2 text-right border-r border-slate-200">₹{payslip.earnings.conveyance.toLocaleString('en-IN')}</td>
                  <td className="px-4 py-2">ESIC (0.75%)</td>
                  <td className="px-4 py-2 text-right text-rose-600">₹{payslip.deductions.esic.toLocaleString('en-IN')}</td>
                </tr>
                <tr>
                  <td className="px-4 py-2">Special Allowance (10%)</td>
                  <td className="px-4 py-2 text-right border-r border-slate-200">₹{payslip.earnings.specialAllow.toLocaleString('en-IN')}</td>
                  <td className="px-4 py-2">Late Penalty Deduction</td>
                  <td className="px-4 py-2 text-right text-rose-600">₹{payslip.deductions.latePenaltyCut.toLocaleString('en-IN')}</td>
                </tr>
                <tr>
                  <td className="px-4 py-2">Overtime Incentive ({payslip.otHours}h)</td>
                  <td className="px-4 py-2 text-right border-r border-slate-200">₹{payslip.earnings.otPay.toLocaleString('en-IN')}</td>
                  <td className="px-4 py-2">Loss of Pay (LOP {payslip.aCount}d)</td>
                  <td className="px-4 py-2 text-right text-rose-600">₹{payslip.deductions.lopCut.toLocaleString('en-IN')}</td>
                </tr>
              </tbody>
              <tfoot className="bg-slate-50 border-t border-slate-200 font-bold">
                <tr>
                  <td className="px-4 py-2.5">Total Gross Earnings</td>
                  <td className="px-4 py-2.5 text-right font-mono text-emerald-700 border-r border-slate-200">
                    ₹{payslip.earnings.grossEarn.toLocaleString('en-IN')}
                  </td>
                  <td className="px-4 py-2.5">Total Deductions</td>
                  <td className="px-4 py-2.5 text-right font-mono text-rose-700">
                    ₹{payslip.deductions.totalDeductions.toLocaleString('en-IN')}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          {/* Net Take-Home Highlight Card */}
          <div className="p-4 rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-700 text-white flex items-center justify-between shadow-lg">
            <div>
              <span className="text-[10.5px] uppercase font-mono tracking-widest text-emerald-100 font-bold block">
                Net Take-Home Salary (Disbursed)
              </span>
              <strong className="text-2xl md:text-3xl font-mono font-black tracking-tight block">
                ₹{payslip.netTakeHome.toLocaleString('en-IN')}.00
              </strong>
            </div>
            <div className="text-right text-[10px] text-emerald-100 font-mono">
              <div>Bank Transfer Mode</div>
              <div>State Bank of India</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
