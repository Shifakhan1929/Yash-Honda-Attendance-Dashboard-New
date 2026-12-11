// Company Profile, Operating Facilities, and Executive Leadership Modals matching dashboard-v1.html lines 3501-3849

import React, { useState, useEffect } from 'react';
import { useModal } from '../../context/ModalContext';
import { useOrgStore } from '../../context/OrgStoreContext';

export function EditCompanyProfileModal() {
  const { activeModal, closeModal, toast } = useModal();
  const { currentOrgConfig } = useOrgStore();
  const isOpen = activeModal?.id === 'editCompanyProfileModal';

  const [profile, setProfile] = useState({
    name: 'Yash Honda',
    tagline: 'Authorized Main Dealer & Service Hub',
    legalName: 'Yash Auto Ventures Pvt. Ltd.',
    code: 'HON-MH-PN-042',
    gstin: '27AABCY1234F1Z8',
    pan: 'AABCY1234F',
    cin: 'U50100PN2015PTC154321',
    email: 'contact@yashhonda.com',
    phone: '+91 20 6688 0000',
    website: 'https://yashhonda.com',
    regAddress: 'Plot 42, Old Pune-Mumbai Highway, Wakad, Pune, Maharashtra 411057',
    logoIcon: 'fa-motorcycle'
  });

  useEffect(() => {
    if (currentOrgConfig) {
      setProfile(prev => ({
        ...prev,
        name: currentOrgConfig.label || prev.name
      }));
    }
  }, [currentOrgConfig]);

  if (!isOpen) return null;

  const handleSubmit = (e) => {
    e.preventDefault();
    toast('Company Profile updated successfully!', 'success');
    closeModal();
  };

  return (
    <div id="modal-company-profile-edit" style={{ zIndex: 9999 }} className="fixed inset-0 flex items-center justify-center bg-slate-950/70 backdrop-blur-md p-4">
      <div style={{ maxHeight: '90dvh' }} className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-white/10 shadow-2xl w-full max-w-2xl overflow-hidden flex flex-col transform transition-all animate-popover">
        <div className="px-6 py-4 border-b border-slate-100 dark:border-white/10 flex items-center justify-between bg-slate-50 dark:bg-white/[0.02]">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 flex items-center justify-center text-lg font-bold shadow-2xs">
              <i className="fa-solid fa-building-shield"></i>
            </div>
            <div>
              <h3 className="text-base font-extrabold text-slate-900 dark:text-white">Edit Company &amp; Tax Profile</h3>
              <p className="text-[11px] text-slate-400">Update company name, logo, legal entity, GSTIN, PAN, and corporate credentials</p>
            </div>
          </div>
          <button
            type="button"
            onClick={closeModal}
            className="w-8 h-8 rounded-full hover:bg-slate-100 dark:hover:bg-white/10 text-slate-400 hover:text-slate-700 dark:hover:text-white flex items-center justify-center transition cursor-pointer"
          >
            <i className="fa-solid fa-xmark text-sm"></i>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 overflow-y-auto custom-scrollbar space-y-5 text-xs flex-1">
          {/* Brand Identity */}
          <div className="p-4 rounded-2xl bg-slate-50 dark:bg-white/[0.02] border border-slate-200/80 dark:border-white/10 space-y-4">
            <div className="font-extrabold uppercase tracking-wider text-[10px] text-slate-400 flex items-center gap-1.5">
              <i className="fa-solid fa-signature text-rose-500"></i>
              <span>Brand Identity &amp; Logo</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">Company / Brand Display Name *</label>
                <input
                  type="text"
                  required
                  value={profile.name}
                  onChange={(e) => setProfile(prev => ({ ...prev, name: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl bg-white dark:bg-black/30 border border-slate-200 dark:border-white/10 font-bold text-slate-900 dark:text-white focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">Tagline / Business Category</label>
                <input
                  type="text"
                  value={profile.tagline}
                  onChange={(e) => setProfile(prev => ({ ...prev, tagline: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl bg-white dark:bg-black/30 border border-slate-200 dark:border-white/10 text-slate-800 dark:text-slate-200 focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">Legal Registered Entity Name</label>
                <input
                  type="text"
                  value={profile.legalName}
                  onChange={(e) => setProfile(prev => ({ ...prev, legalName: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl bg-white dark:bg-black/30 border border-slate-200 dark:border-white/10 text-slate-800 dark:text-slate-200 focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">Dealership / Entity Code</label>
                <input
                  type="text"
                  value={profile.code}
                  onChange={(e) => setProfile(prev => ({ ...prev, code: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl bg-white dark:bg-black/30 border border-slate-200 dark:border-white/10 font-mono text-slate-800 dark:text-slate-200 focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* Taxation */}
          <div className="p-4 rounded-2xl bg-slate-50 dark:bg-white/[0.02] border border-slate-200/80 dark:border-white/10 space-y-3.5">
            <div className="font-extrabold uppercase tracking-wider text-[10px] text-slate-400 flex items-center gap-1.5">
              <i className="fa-solid fa-file-invoice-dollar text-emerald-500"></i>
              <span>Taxation &amp; Statutory Compliance</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">GSTIN (15 Digits) *</label>
                <input
                  type="text"
                  required
                  maxLength={15}
                  value={profile.gstin}
                  onChange={(e) => setProfile(prev => ({ ...prev, gstin: e.target.value.toUpperCase() }))}
                  className="w-full px-3 py-2 rounded-xl bg-white dark:bg-black/30 border border-slate-200 dark:border-white/10 font-mono font-bold text-slate-900 dark:text-white uppercase focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">Corporate PAN (10 Digits)</label>
                <input
                  type="text"
                  maxLength={10}
                  value={profile.pan}
                  onChange={(e) => setProfile(prev => ({ ...prev, pan: e.target.value.toUpperCase() }))}
                  className="w-full px-3 py-2 rounded-xl bg-white dark:bg-black/30 border border-slate-200 dark:border-white/10 font-mono font-bold text-slate-900 dark:text-white uppercase focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">CIN / Registration No.</label>
                <input
                  type="text"
                  value={profile.cin}
                  onChange={(e) => setProfile(prev => ({ ...prev, cin: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl bg-white dark:bg-black/30 border border-slate-200 dark:border-white/10 font-mono text-slate-800 dark:text-slate-200 focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* Communications */}
          <div className="p-4 rounded-2xl bg-slate-50 dark:bg-white/[0.02] border border-slate-200/80 dark:border-white/10 space-y-3.5">
            <div className="font-extrabold uppercase tracking-wider text-[10px] text-slate-400 flex items-center gap-1.5">
              <i className="fa-solid fa-address-book text-indigo-500"></i>
              <span>Corporate Communications &amp; Office</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">Official Support Email</label>
                <input
                  type="email"
                  value={profile.email}
                  onChange={(e) => setProfile(prev => ({ ...prev, email: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl bg-white dark:bg-black/30 border border-slate-200 dark:border-white/10 text-slate-800 dark:text-slate-200 focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">Phone Number</label>
                <input
                  type="text"
                  value={profile.phone}
                  onChange={(e) => setProfile(prev => ({ ...prev, phone: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl bg-white dark:bg-black/30 border border-slate-200 dark:border-white/10 text-slate-800 dark:text-slate-200 focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">Website URL</label>
                <input
                  type="text"
                  value={profile.website}
                  onChange={(e) => setProfile(prev => ({ ...prev, website: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl bg-white dark:bg-black/30 border border-slate-200 dark:border-white/10 text-slate-800 dark:text-slate-200 focus:outline-none"
                />
              </div>
            </div>
            <div>
              <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">Registered HQ Address</label>
              <textarea
                rows={2}
                value={profile.regAddress}
                onChange={(e) => setProfile(prev => ({ ...prev, regAddress: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl bg-white dark:bg-black/30 border border-slate-200 dark:border-white/10 text-slate-800 dark:text-slate-200 focus:outline-none"
              />
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 dark:border-white/10 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={closeModal}
              className="px-4 py-2 rounded-xl border border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/10 font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold shadow-md transition cursor-pointer"
            >
              Save Company Profile
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function FacilityModal() {
  const { activeModal, closeModal, toast } = useModal();
  const isOpen = activeModal?.id === 'facilityModal';
  const existingFac = activeModal?.payload?.facility;

  const [facData, setFacData] = useState({
    name: '',
    type: 'Sales & Service',
    addr: '',
    phone: '',
    hours: '09:00 AM – 08:00 PM',
    punches: '3 Biometric Units'
  });

  useEffect(() => {
    if (existingFac) {
      setFacData({
        name: existingFac.name || '',
        type: existingFac.type || '',
        addr: existingFac.addr || '',
        phone: existingFac.phone || '',
        hours: existingFac.hours || '09:00 AM – 08:00 PM',
        punches: existingFac.punches || '3 Biometric Units'
      });
    }
  }, [existingFac]);

  if (!isOpen) return null;

  const handleSubmit = (e) => {
    e.preventDefault();
    toast(`Facility "${facData.name}" saved!`, 'success');
    closeModal();
  };

  return (
    <div id="modal-facility-edit" style={{ zIndex: 9999 }} className="fixed inset-0 flex items-center justify-center bg-slate-950/70 backdrop-blur-md p-4">
      <div style={{ maxHeight: '90dvh' }} className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-white/10 shadow-2xl w-full max-w-lg overflow-hidden flex flex-col transform transition-all animate-popover">
        <div className="px-6 py-4 border-b border-slate-100 dark:border-white/10 flex items-center justify-between bg-slate-50 dark:bg-white/[0.02]">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center font-bold">
              <i className="fa-solid fa-location-dot"></i>
            </div>
            <div>
              <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                {existingFac ? 'Edit Operating Facility' : 'Add Operating Facility'}
              </h3>
              <p className="text-[11px] text-slate-400">Configure dealership branch, address, hours and biometric devices</p>
            </div>
          </div>
          <button
            type="button"
            onClick={closeModal}
            className="w-8 h-8 rounded-full hover:bg-slate-100 dark:hover:bg-white/10 text-slate-400 hover:text-slate-700 dark:hover:text-white flex items-center justify-center cursor-pointer"
          >
            <i className="fa-solid fa-xmark text-sm"></i>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4 text-xs">
          <div>
            <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">Facility / Branch Name *</label>
            <input
              type="text"
              required
              value={facData.name}
              onChange={(e) => setFacData(prev => ({ ...prev, name: e.target.value }))}
              placeholder="e.g. Bigwing, Phursungi, Redwing, Wadki..."
              className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 font-bold text-slate-900 dark:text-white focus:outline-none"
            />
          </div>
          <div>
            <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">Facility Type / Function</label>
            <input
              type="text"
              value={facData.type}
              onChange={(e) => setFacData(prev => ({ ...prev, type: e.target.value }))}
              placeholder="e.g. Sales, Finance &amp; Dealership HQ"
              className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 text-slate-800 dark:text-slate-200 focus:outline-none"
            />
          </div>
          <div>
            <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">Physical Address</label>
            <textarea
              rows={2}
              value={facData.addr}
              onChange={(e) => setFacData(prev => ({ ...prev, addr: e.target.value }))}
              placeholder="Full street address and landmark..."
              className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 text-slate-800 dark:text-slate-200 focus:outline-none"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">Hotline / Phone</label>
              <input
                type="text"
                value={facData.phone}
                onChange={(e) => setFacData(prev => ({ ...prev, phone: e.target.value }))}
                placeholder="e.g. +91 20 6688 0000"
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 font-mono text-slate-800 dark:text-slate-200 focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">Operating Hours</label>
              <input
                type="text"
                value={facData.hours}
                onChange={(e) => setFacData(prev => ({ ...prev, hours: e.target.value }))}
                placeholder="e.g. 09:00 AM – 08:00 PM"
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 text-slate-800 dark:text-slate-200 focus:outline-none"
              />
            </div>
          </div>
          <div>
            <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">Biometric Hardware / Punch Units</label>
            <input
              type="text"
              value={facData.punches}
              onChange={(e) => setFacData(prev => ({ ...prev, punches: e.target.value }))}
              placeholder="e.g. 3 Biometric Units"
              className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 text-slate-800 dark:text-slate-200 focus:outline-none"
            />
          </div>
          <div className="pt-3 border-t border-slate-100 dark:border-white/10 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={closeModal}
              className="px-4 py-2 rounded-xl border border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300 hover:bg-slate-100 font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold shadow-md transition cursor-pointer"
            >
              Save Facility
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function ExecutiveModal() {
  const { activeModal, closeModal, toast } = useModal();
  const isOpen = activeModal?.id === 'executiveModal';
  const existingExec = activeModal?.payload?.executive;

  const [execData, setExecData] = useState({
    name: '',
    role: '',
    badge: 'Executive',
    phone: '',
    email: ''
  });

  useEffect(() => {
    if (existingExec) {
      setExecData({
        name: existingExec.name || '',
        role: existingExec.role || '',
        badge: existingExec.badge || 'Executive',
        phone: existingExec.phone || '',
        email: existingExec.email || ''
      });
    }
  }, [existingExec]);

  if (!isOpen) return null;

  const handleSubmit = (e) => {
    e.preventDefault();
    toast(`Contact "${execData.name}" saved!`, 'success');
    closeModal();
  };

  return (
    <div id="modal-executive-edit" style={{ zIndex: 9999 }} className="fixed inset-0 flex items-center justify-center bg-slate-950/70 backdrop-blur-md p-4">
      <div style={{ maxHeight: '90dvh' }} className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-white/10 shadow-2xl w-full max-w-lg overflow-hidden flex flex-col transform transition-all animate-popover">
        <div className="px-6 py-4 border-b border-slate-100 dark:border-white/10 flex items-center justify-between bg-slate-50 dark:bg-white/[0.02]">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center font-bold">
              <i className="fa-solid fa-user-tie"></i>
            </div>
            <div>
              <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                {existingExec ? 'Edit Leadership Contact' : 'Add Leadership Contact'}
              </h3>
              <p className="text-[11px] text-slate-400">Add or update executive directors, GMs, and department heads</p>
            </div>
          </div>
          <button
            type="button"
            onClick={closeModal}
            className="w-8 h-8 rounded-full hover:bg-slate-100 dark:hover:bg-white/10 text-slate-400 hover:text-slate-700 dark:hover:text-white flex items-center justify-center cursor-pointer"
          >
            <i className="fa-solid fa-xmark text-sm"></i>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4 text-xs">
          <div>
            <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">Executive Full Name *</label>
            <input
              type="text"
              required
              value={execData.name}
              onChange={(e) => setExecData(prev => ({ ...prev, name: e.target.value }))}
              placeholder="e.g. Vikramaditya Patil"
              className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 font-bold text-slate-900 dark:text-white focus:outline-none"
            />
          </div>
          <div>
            <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">Designation &amp; Functional Role *</label>
            <input
              type="text"
              required
              value={execData.role}
              onChange={(e) => setExecData(prev => ({ ...prev, role: e.target.value }))}
              placeholder="e.g. Chief Executive Officer (CEO)"
              className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 text-slate-800 dark:text-slate-200 focus:outline-none"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">Role Persona / Badge</label>
              <select
                value={execData.badge}
                onChange={(e) => setExecData(prev => ({ ...prev, badge: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 font-bold text-slate-800 dark:text-slate-200 focus:outline-none"
              >
                <option value="Owner">Owner</option>
                <option value="CEO">CEO</option>
                <option value="Operations">Operations</option>
                <option value="HR Head">HR Head</option>
                <option value="Finance">Finance</option>
                <option value="Auditor">Auditor</option>
                <option value="Manager">Manager</option>
                <option value="Executive">Executive</option>
              </select>
            </div>
            <div>
              <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">Mobile / Phone</label>
              <input
                type="text"
                value={execData.phone}
                onChange={(e) => setExecData(prev => ({ ...prev, phone: e.target.value }))}
                placeholder="e.g. +91 98220 00002"
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 font-mono text-slate-800 dark:text-slate-200 focus:outline-none"
              />
            </div>
          </div>
          <div>
            <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">Official Email Address</label>
            <input
              type="email"
              value={execData.email}
              onChange={(e) => setExecData(prev => ({ ...prev, email: e.target.value }))}
              placeholder="e.g. vikram.patil@yashhonda.com"
              className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 text-slate-800 dark:text-slate-200 focus:outline-none"
            />
          </div>
          <div className="pt-3 border-t border-slate-100 dark:border-white/10 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={closeModal}
              className="px-4 py-2 rounded-xl border border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300 hover:bg-slate-100 font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold shadow-md transition cursor-pointer"
            >
              Save Contact
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
