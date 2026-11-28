// Sub-tab 5: Profile & Account Settings
// Exact UI & interaction replication matching dashboard-v1.html verbatim
// Includes:
// - 3 Sub-Navigation Pills: My Profile, Company Profile, Change Password
// - Section 1 (Personal Profile): Avatar initials, 11 detailed credential fields, edit mode toggle, security badge
// - Section 2 (Company Profile): Corporate identity, GSTIN/PAN/CIN, operating dealership facilities (CRUD), executive contacts (CRUD)
// - Section 3 (Change Password): Password update form with show/hide toggle and live 4-point security checklist
// - Built-in Modals for Edit Company Profile, Add/Edit Facility, and Add/Edit Executive Leadership Contact

import React, { useState, useMemo, useEffect, useRef } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useModal } from '../../context/ModalContext';
import { useOrgStore } from '../../context/OrgStoreContext';
import { MONTHS } from '../../utils/constants';
import hondaLogoImg from '../../assets/honda-logo.png';

const COMPANY_PROFILES_KEY = 'yashAttSuite.companyProfiles_v1';

export const DEFAULT_COMPANY_PROFILES = {
  yashhonda: {
    name: "Yash Honda",
    legalName: "Yash Auto Ventures Pvt. Ltd.",
    tagline: "Authorized Main Dealer",
    dealershipCode: "HON-MH-PN-042",
    gstin: "27AABCY1234F1Z8",
    pan: "AABCY1234F",
    cin: "U50100PN2015PTC154321",
    email: "contact@yashhonda.com",
    phone: "+91 20 6688 0000",
    website: "https://yashhonda.com",
    regAddress: "Plot 14, Commercial Zone, Senapati Bapat Marg, Pune - 411016, Maharashtra",
    logoType: "icon",
    logoIcon: "fa-motorcycle",
    logoImg: "",
    brandColor: "#DC2626",
    facilities: [
      { id: "fac-1", name: "Bigwing Showroom & Experience Center", type: "Exclusive Honda BigWing Premium Dealership", addr: "Baner High Street, Pune - 411045", phone: "+91 20 6688 0001", punches: "2 Biometric Units", hours: "09:30 AM – 08:00 PM" },
      { id: "fac-2", name: "Phursungi Sales & Service Center", type: "Sales, Service & Spares Depot", addr: "Saswad Road, Phursungi, Pune - 412308", phone: "+91 20 6688 0002", punches: "2 Biometric Units", hours: "09:00 AM – 07:00 PM" },
      { id: "fac-3", name: "Redwing Sales & Service Hub", type: "Commuter 2-Wheeler Dealership & Workshop", addr: "Hadapsar Industrial Zone, Pune - 411028", phone: "+91 20 6688 0003", punches: "2 Biometric Units", hours: "09:00 AM – 07:30 PM" },
      { id: "fac-4", name: "Wadki Mega Workshop & Bodyshop", type: "Central Workshop, Accidental & Bodyshop", addr: "Saswad Road, Wadki, Pune - 412308", phone: "+91 20 6688 0004", punches: "3 Biometric Units", hours: "08:30 AM – 06:30 PM" },
      { id: "fac-5", name: "Saswad Branch & Workshop", type: "Rural Dealership & Rapid Service Hub", addr: "Pune-Saswad Highway, Saswad - 412301", phone: "+91 20 6688 0005", punches: "2 Biometric Units", hours: "09:00 AM – 06:30 PM" },
      { id: "fac-6", name: "Urlikanchan Sales & Service", type: "Solapur Highway Touchpoint & Service", addr: "Pune-Solapur Highway, Uruli Kanchan - 412202", phone: "+91 20 6688 0006", punches: "2 Biometric Units", hours: "09:00 AM – 06:30 PM" },
      { id: "fac-7", name: "BT Gowde Facility & Workshop", type: "Express Service & Delivery Station", addr: "BT Kawade Road, Ghorpadi, Pune - 411001", phone: "+91 20 6688 0007", punches: "2 Biometric Units", hours: "09:00 AM – 07:00 PM" },
      { id: "fac-8", name: "Sasangenagar Dealership & Service", type: "Suburban Sales & Quick Service Point", addr: "Sasane Nagar, Hadapsar, Pune - 411028", phone: "+91 20 6688 0008", punches: "2 Biometric Units", hours: "09:00 AM – 07:00 PM" },
      { id: "fac-9", name: "Hairport Facility & Service Hub", type: "Dealership Facility & Express Service Point", addr: "Koregaon Park, Pune - 411001", phone: "+91 20 6688 0009", punches: "2 Biometric Units", hours: "09:30 AM – 06:30 PM" }
    ],
    executives: [
      { id: "exec-1", name: "Rajesh Deshmukh", role: "Dealership Owner & Managing Director", phone: "+91 98220 00001", email: "rajesh.deshmukh@yashhonda.com", badge: "Owner" },
      { id: "exec-2", name: "Vikramaditya Patil", role: "Chief Executive Officer (CEO)", phone: "+91 98220 00002", email: "vikram.patil@yashhonda.com", badge: "CEO" },
      { id: "exec-3", name: "Sanjay Shinde", role: "General Manager - Service & Bodyshop", phone: "+91 98220 00003", email: "sanjay.shinde@yashhonda.com", badge: "Operations" },
      { id: "exec-4", name: "Sunita Joshi", role: "Chief HR Officer (CHRO)", phone: "+91 98220 00004", email: "sunita.joshi@yashhonda.com", badge: "HR Head" },
      { id: "exec-5", name: "Nitin Gaikwad", role: "Chief Financial Officer (CFO)", phone: "+91 98220 00005", email: "nitin.gaikwad@yashhonda.com", badge: "Finance" },
      { id: "exec-6", name: "Arvind Kulkarni", role: "Head of Quality, Internal Audit & Compliance", phone: "+91 98220 00006", email: "arvind.kulkarni@yashhonda.com", badge: "Auditor" }
    ]
  },
  hairport: {
    name: "Hairport",
    legalName: "Hairport Salon & Spa Ventures LLP",
    tagline: "Luxury Salon Chain",
    dealershipCode: "HP-PUN-001",
    gstin: "27AABCH5678K1Z2",
    pan: "AABCH5678K",
    cin: "AAA-1234",
    email: "info@hairportsalon.com",
    phone: "+91 20 6700 0000",
    website: "https://hairportsalon.com",
    regAddress: "Koregaon Park North Main Road, Pune - 411001, Maharashtra",
    logoType: "icon",
    logoIcon: "fa-scissors",
    logoImg: "",
    brandColor: "#9333EA",
    facilities: [
      { id: "fac-hp1", name: "Koregaon Park Flagship Salon", type: "Premium Hair & Spa Experience", addr: "North Main Road, Koregaon Park, Pune - 411001", phone: "+91 20 6700 0001", punches: "2 Biometric Units", hours: "10:00 AM – 09:00 PM" },
      { id: "fac-hp2", name: "Aundh Express Studio", type: "Styling & Grooming Lounge", addr: "ITIL Square, Aundh, Pune - 411007", phone: "+91 20 6700 0002", punches: "1 Biometric Unit", hours: "10:00 AM – 08:30 PM" }
    ],
    executives: [
      { id: "exec-hp1", name: "Kavita Mehra", role: "Managing Partner & Creative Director", phone: "+91 98220 11111", email: "kavita@hairportsalon.com", badge: "Owner" }
    ]
  }
};

export default function ProfileTab() {
  const { currentUser, changeUserPassword, setCurrentUser, provisionedUsers, setProvisionedUsers } = useAuth();
  const { toast } = useModal();
  const { currentOrgKey, allRosterEmployees, selectedMonthIdx } = useOrgStore();

  const userRole = currentUser?.role || 'Admin';
  const isSovereign = ['Admin', 'Owner', 'CEO'].includes(userRole);

  // Sub-navigation state ('personal' | 'company' | 'payslips' | 'password')
  const [activeSubSection, setActiveSubSection] = useState('personal');

  // -------------------------------------------------------------
  // SECTION 1: PERSONAL PROFILE STATE
  // -------------------------------------------------------------
  const [isEditingPersonal, setIsEditingPersonal] = useState(false);
  const [personalForm, setPersonalForm] = useState({
    name: currentUser?.name || 'Dealership Staff',
    phone: currentUser?.phone || '',
    email: `${(currentUser?.name || 'user').toLowerCase().replace(/\s+/g, '.')}@yashhonda.com`,
    punch: currentUser?.punch || '001',
    role: currentUser?.role || 'Admin',
    dept: currentUser?.dept || 'Administration',
    desig: currentUser?.desig || 'Executive',
    location: currentUser?.location || 'Pune Main Showroom',
    doj: currentUser?.doj || '2022-01-01',
    salary: currentUser?.salary || 25000,
    shift: '09:30 AM – 06:30 PM (9.0h Standard Shift)'
  });

  useEffect(() => {
    if (currentUser) {
      setPersonalForm({
        name: currentUser.name || 'Dealership Staff',
        phone: currentUser.phone || '',
        email: `${(currentUser.name || 'user').toLowerCase().replace(/\s+/g, '.')}@yashhonda.com`,
        punch: currentUser.punch || '001',
        role: currentUser.role || 'Admin',
        dept: currentUser.dept || 'Administration',
        desig: currentUser.desig || 'Executive',
        location: currentUser.location || 'Pune Main Showroom',
        doj: currentUser.doj || '2022-01-01',
        salary: currentUser.salary || 25000,
        shift: '09:30 AM – 06:30 PM (9.0h Standard Shift)'
      });
    }
  }, [currentUser]);

  const avatarInitials = useMemo(() => {
    const name = personalForm.name || 'YH';
    return name
      .split(' ')
      .map(p => p[0])
      .join('')
      .slice(0, 2)
      .toUpperCase();
  }, [personalForm.name]);

  const handleSavePersonalProfile = () => {
    if (!personalForm.name.trim()) {
      toast('Employee Name cannot be empty.', 'error');
      return;
    }

    const updatedUser = {
      ...currentUser,
      name: personalForm.name.trim(),
      dept: personalForm.dept,
      desig: personalForm.desig,
      location: personalForm.location,
      salary: Number(personalForm.salary) || 0
    };

    if (setCurrentUser) setCurrentUser(updatedUser);

    if (setProvisionedUsers) {
      setProvisionedUsers(prev => {
        return (prev || []).map(u => {
          if (u.phone === currentUser?.phone || u.id === currentUser?.id) {
            return { ...u, ...updatedUser };
          }
          return u;
        });
      });
    }

    setIsEditingPersonal(false);
    toast('Personal profile details updated successfully!', 'success');
  };

  const handleCancelPersonalEdit = () => {
    if (currentUser) {
      setPersonalForm(prev => ({
        ...prev,
        name: currentUser.name || 'Dealership Staff',
        dept: currentUser.dept || 'Administration',
        desig: currentUser.desig || 'Executive',
        location: currentUser.location || 'Pune Main Showroom',
        salary: currentUser.salary || 25000
      }));
    }
    setIsEditingPersonal(false);
  };

  // -------------------------------------------------------------
  // SECTION 2: COMPANY PROFILE & FACILITIES STATE
  // -------------------------------------------------------------
  const [companyProfiles, setCompanyProfiles] = useState(() => {
    try {
      const stored = localStorage.getItem(COMPANY_PROFILES_KEY);
      if (stored) {
        const parsed = JSON.parse(stored);
        const merged = { ...DEFAULT_COMPANY_PROFILES, ...parsed };
        return merged;
      }
    } catch (e) {
      console.warn('Failed to parse company profiles from localStorage', e);
    }
    return DEFAULT_COMPANY_PROFILES;
  });

  const activeOrgKey = currentOrgKey || 'yashhonda';
  const activeCompany = companyProfiles[activeOrgKey] || companyProfiles['yashhonda'] || DEFAULT_COMPANY_PROFILES['yashhonda'];

  const saveCompanyProfilesToStorage = (updatedProfiles) => {
    setCompanyProfiles(updatedProfiles);
    try {
      localStorage.setItem(COMPANY_PROFILES_KEY, JSON.stringify(updatedProfiles));
    } catch (e) {
      console.error('Failed to save company profiles', e);
    }
  };

  // Edit Company Profile Modal State
  const [isCompanyModalOpen, setIsCompanyModalOpen] = useState(false);
  const [compEditForm, setCompEditForm] = useState({ ...activeCompany });
  const fileInputRef = useRef(null);

  const openCompanyEditModal = () => {
    if (!isSovereign) {
      toast('Editing company profile is restricted to Dealership Leadership (Admin, CEO, Owner).', 'error');
      return;
    }
    setCompEditForm({ ...activeCompany });
    setIsCompanyModalOpen(true);
  };

  const handleLogoUpload = (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      toast('Logo file must be smaller than 2MB', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = (event) => {
      setCompEditForm(prev => ({ ...prev, logoImg: event.target.result, logoType: 'image' }));
      toast('Logo image loaded. Save changes to apply.', 'success');
    };
    reader.readAsDataURL(file);
  };

  const handleClearLogo = () => {
    setCompEditForm(prev => ({ ...prev, logoImg: '', logoType: 'icon' }));
    if (fileInputRef.current) fileInputRef.current.value = '';
    toast('Logo cleared. Reverted to brand icon.', 'info');
  };

  const handleSaveCompanyForm = (e) => {
    if (e) e.preventDefault();
    if (!compEditForm.name.trim()) {
      toast('Company Name is required.', 'error');
      return;
    }

    const updated = {
      ...companyProfiles,
      [activeOrgKey]: {
        ...activeCompany,
        ...compEditForm
      }
    };

    saveCompanyProfilesToStorage(updated);
    setIsCompanyModalOpen(false);
    toast('Company profile details saved successfully!', 'success');
  };

  // Facility Add/Edit Modal State
  const [isFacilityModalOpen, setIsFacilityModalOpen] = useState(false);
  const [facilityForm, setFacilityForm] = useState({
    id: '',
    name: '',
    type: '',
    addr: '',
    phone: '',
    hours: '09:00 AM – 08:00 PM',
    punches: '2 Biometric Units'
  });

  const openFacilityModal = (facId = null) => {
    if (!isSovereign) {
      toast('Managing facilities is restricted to Dealership Leadership.', 'error');
      return;
    }
    if (facId) {
      const existing = (activeCompany.facilities || []).find(f => f.id === facId);
      if (existing) setFacilityForm({ ...existing });
    } else {
      setFacilityForm({
        id: '',
        name: '',
        type: '',
        addr: '',
        phone: '',
        hours: '09:00 AM – 08:00 PM',
        punches: '2 Biometric Units'
      });
    }
    setIsFacilityModalOpen(true);
  };

  const handleSaveFacility = (e) => {
    if (e) e.preventDefault();
    if (!facilityForm.name.trim()) {
      toast('Facility Name is required.', 'error');
      return;
    }

    const existingList = [...(activeCompany.facilities || [])];
    if (facilityForm.id) {
      const idx = existingList.findIndex(f => f.id === facilityForm.id);
      if (idx !== -1) existingList[idx] = { ...facilityForm };
    } else {
      existingList.push({
        ...facilityForm,
        id: `fac-${Date.now()}`
      });
    }

    const updatedCompany = { ...activeCompany, facilities: existingList };
    const updatedProfiles = { ...companyProfiles, [activeOrgKey]: updatedCompany };
    saveCompanyProfilesToStorage(updatedProfiles);
    setIsFacilityModalOpen(false);
    toast('Facility saved successfully.', 'success');
  };

  const handleDeleteFacility = (facId, facName) => {
    if (!isSovereign) return;
    if (window.confirm(`Delete facility "${facName}"?`)) {
      const filtered = (activeCompany.facilities || []).filter(f => f.id !== facId);
      const updatedCompany = { ...activeCompany, facilities: filtered };
      const updatedProfiles = { ...companyProfiles, [activeOrgKey]: updatedCompany };
      saveCompanyProfilesToStorage(updatedProfiles);
      toast('Facility removed.', 'info');
    }
  };

  // Executive Add/Edit Modal State
  const [isExecutiveModalOpen, setIsExecutiveModalOpen] = useState(false);
  const [executiveForm, setExecutiveForm] = useState({
    id: '',
    name: '',
    role: '',
    badge: 'Executive',
    phone: '',
    email: ''
  });

  const openExecutiveModal = (execId = null) => {
    if (!isSovereign) {
      toast('Managing executive contacts is restricted to Dealership Leadership.', 'error');
      return;
    }
    if (execId) {
      const existing = (activeCompany.executives || []).find(e => e.id === execId);
      if (existing) setExecutiveForm({ ...existing });
    } else {
      setExecutiveForm({
        id: '',
        name: '',
        role: '',
        badge: 'Manager',
        phone: '',
        email: ''
      });
    }
    setIsExecutiveModalOpen(true);
  };

  const handleSaveExecutive = (e) => {
    if (e) e.preventDefault();
    if (!executiveForm.name.trim() || !executiveForm.role.trim()) {
      toast('Executive Name and Role are required.', 'error');
      return;
    }

    const existingList = [...(activeCompany.executives || [])];
    if (executiveForm.id) {
      const idx = existingList.findIndex(e => e.id === executiveForm.id);
      if (idx !== -1) existingList[idx] = { ...executiveForm };
    } else {
      existingList.push({
        ...executiveForm,
        id: `exec-${Date.now()}`
      });
    }

    const updatedCompany = { ...activeCompany, executives: existingList };
    const updatedProfiles = { ...companyProfiles, [activeOrgKey]: updatedCompany };
    saveCompanyProfilesToStorage(updatedProfiles);
    setIsExecutiveModalOpen(false);
    toast('Leadership contact saved successfully.', 'success');
  };

  const handleDeleteExecutive = (execId, execName) => {
    if (!isSovereign) return;
    if (window.confirm(`Delete leadership contact "${execName}"?`)) {
      const filtered = (activeCompany.executives || []).filter(e => e.id !== execId);
      const updatedCompany = { ...activeCompany, executives: filtered };
      const updatedProfiles = { ...companyProfiles, [activeOrgKey]: updatedCompany };
      saveCompanyProfilesToStorage(updatedProfiles);
      toast('Leadership contact removed.', 'info');
    }
  };

  // -------------------------------------------------------------
  // SECTION 4: CHANGE PASSWORD STATE
  // -------------------------------------------------------------
  const [currentPass, setCurrentPass] = useState('');
  const [newPass, setNewPass] = useState('');
  const [confirmPass, setConfirmPass] = useState('');
  const [showCurPass, setShowCurPass] = useState(false);
  const [showNewPass, setShowNewPass] = useState(false);
  const [showConfPass, setShowConfPass] = useState(false);

  // Live password validation checklist
  const passReqs = useMemo(() => {
    return {
      len: newPass.length >= 7,
      upper: /[A-Z]/.test(newPass),
      lower: /[a-z]/.test(newPass),
      num: /[0-9]/.test(newPass)
    };
  }, [newPass]);

  const handleUpdatePassword = async () => {
    if (!currentPass) {
      toast('Please enter your current active password.', 'error');
      return;
    }
    if (!passReqs.len || !passReqs.upper || !passReqs.lower || !passReqs.num) {
      toast('New password does not meet all security requirements.', 'error');
      return;
    }
    if (newPass !== confirmPass) {
      toast('New passwords do not match.', 'error');
      return;
    }

    try {
      const res = await changeUserPassword(currentPass, newPass);
      if (res && res.ok) {
        toast('Password updated successfully! Please sign in with your new password.', 'success');
        setCurrentPass('');
        setNewPass('');
        setConfirmPass('');
      } else {
        toast(res.error || 'Failed to update password.', 'error');
      }
    } catch (err) {
      toast('Network error during password update.', 'error');
    }
  };

  return (
    <div id="admin-pane-profile" style={{ backgroundColor: '#FFFBFB' }} className="flex-1 flex flex-col overflow-y-auto custom-scrollbar relative p-4 sm:p-6">
      <div className="max-w-5xl mx-auto w-full space-y-6">

        {/* PROFILE HEADER & SUB-NAVIGATION */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 pr-12 border-b border-slate-200/80 dark:border-white/10">
          <div className="space-y-1">
            <h2 className="text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white">
              Profile &amp; Account Settings
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              View personal credentials, inspect company facilities, or update your password.
            </p>
          </div>

          {/* Sub-Navigation Pills */}
          <div
            style={{ backgroundColor: '#FEF2F2', border: '1px solid #FECACA' }}
            className="inline-flex items-center p-1 rounded-xl self-start sm:self-auto gap-1"
          >
            <button
              type="button"
              id="prof-btn-personal"
              onClick={() => setActiveSubSection('personal')}
              style={activeSubSection === 'personal' ? {
                background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
                color: '#FFFFFF',
                boxShadow: '0 2px 8px rgba(220, 38, 38, 0.25)'
              } : {
                backgroundColor: 'transparent',
                color: '#475569'
              }}
              className="px-3.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer"
            >
              My Profile
            </button>

            {isSovereign && (
              <button
                type="button"
                id="prof-btn-company"
                onClick={() => setActiveSubSection('company')}
                style={activeSubSection === 'company' ? {
                  background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
                  color: '#FFFFFF',
                  boxShadow: '0 2px 8px rgba(220, 38, 38, 0.25)'
                } : {
                  backgroundColor: 'transparent',
                  color: '#475569'
                }}
                className="px-3.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer"
              >
                Company Profile
              </button>
            )}

            <button
              type="button"
              id="prof-btn-password"
              onClick={() => setActiveSubSection('password')}
              style={activeSubSection === 'password' ? {
                background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
                color: '#FFFFFF',
                boxShadow: '0 2px 8px rgba(220, 38, 38, 0.25)'
              } : {
                backgroundColor: 'transparent',
                color: '#475569'
              }}
              className="px-3.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer"
            >
              Change Password
            </button>
          </div>
        </div>

        {/* ------------------------------------------------------------- */}
        {/* SUBSECTION 1: PERSONAL PROFILE                                */}
        {/* ------------------------------------------------------------- */}
        {activeSubSection === 'personal' && (
          <div id="prof-sec-personal" className="space-y-6 animate-fade-in">
            <div
              style={{
                backgroundColor: '#FFFFFF',
                border: '1.5px solid #FECACA',
                borderTop: '4px solid #DC2626'
              }}
              className="rounded-2xl shadow-sm p-6 space-y-6"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 dark:border-white/[0.06] pb-5">
                <div className="flex items-center gap-4">
                  <div
                    id="profile-avatar-initials"
                    className="w-16 h-16 rounded-2xl bg-gradient-to-tr from-indigo-600 to-rose-600 text-white flex items-center justify-center text-2xl font-black shadow-md shrink-0"
                  >
                    {avatarInitials}
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 id="profile-display-name" className="text-lg font-black text-slate-900 dark:text-white">
                        {personalForm.name}
                      </h3>
                      <span
                        id="profile-badge-role"
                        className="px-2.5 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 text-[10px] font-bold font-mono uppercase"
                      >
                        {personalForm.role}
                      </span>
                    </div>
                    <p id="profile-display-dept" className="text-xs text-slate-400 font-medium mt-0.5">
                      {personalForm.dept} • {personalForm.location} • Punch #{personalForm.punch}
                    </p>
                  </div>
                </div>

                <div id="profile-edit-toggle-container">
                  {isSovereign ? (
                    !isEditingPersonal ? (
                      <button
                        type="button"
                        id="btn-toggle-profile-edit"
                        onClick={() => setIsEditingPersonal(true)}
                        className="px-3.5 py-1.5 rounded-xl border border-slate-200 hover:border-slate-300 bg-white dark:bg-white/10 dark:border-white/10 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 transition cursor-pointer flex items-center gap-1.5 shadow-2xs"
                      >
                        <i className="fa-solid fa-pen-to-square text-indigo-500"></i>
                        <span>Edit Details</span>
                      </button>
                    ) : null
                  ) : (
                    <span className="text-[11px] font-semibold text-slate-400 bg-slate-100 dark:bg-white/5 px-3 py-1.5 rounded-xl border border-slate-200/60 dark:border-white/10 flex items-center gap-1.5">
                      <i className="fa-solid fa-lock text-[10px] text-slate-400"></i>
                      <span>Official Record (HR Managed)</span>
                    </span>
                  )}
                </div>
              </div>

              {/* Profile Fields Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4 text-xs">
                <div className="space-y-1">
                  <label className="block text-[11px] font-bold text-slate-400">Full Name</label>
                  <input
                    type="text"
                    id="prof-input-name"
                    disabled={!isEditingPersonal}
                    value={personalForm.name}
                    onChange={(e) => setPersonalForm(prev => ({ ...prev, name: e.target.value }))}
                    className={`w-full px-3 py-2 rounded-xl border font-bold text-slate-800 dark:text-slate-100 transition ${isEditingPersonal
                      ? 'bg-white dark:bg-black/60 border-indigo-500 ring-2 ring-indigo-500/20'
                      : 'bg-slate-50 dark:bg-black/30 border-slate-200 dark:border-white/10 opacity-90'
                      }`}
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-[11px] font-bold text-slate-400">Mobile Number (Login ID)</label>
                  <input
                    type="text"
                    id="prof-input-mobile"
                    disabled
                    value={personalForm.phone}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 font-mono font-bold text-slate-800 dark:text-slate-100 opacity-90"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-[11px] font-bold text-slate-400">Official Email</label>
                  <input
                    type="text"
                    id="prof-input-email"
                    disabled
                    value={personalForm.email}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 font-medium text-slate-800 dark:text-slate-100 opacity-90"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-[11px] font-bold text-slate-400">Biometric Punch ID</label>
                  <input
                    type="text"
                    id="prof-input-punch"
                    disabled
                    value={personalForm.punch}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 font-mono font-bold text-slate-800 dark:text-slate-100 opacity-90"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-[11px] font-bold text-slate-400">Assigned Role</label>
                  <input
                    type="text"
                    id="prof-input-role"
                    disabled
                    value={personalForm.role}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 font-bold text-slate-800 dark:text-slate-100 opacity-90"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-[11px] font-bold text-slate-400">Primary Department</label>
                  <input
                    type="text"
                    id="prof-input-dept"
                    disabled={!isEditingPersonal}
                    value={personalForm.dept}
                    onChange={(e) => setPersonalForm(prev => ({ ...prev, dept: e.target.value }))}
                    className={`w-full px-3 py-2 rounded-xl border font-bold text-slate-800 dark:text-slate-100 transition ${isEditingPersonal
                      ? 'bg-white dark:bg-black/60 border-indigo-500 ring-2 ring-indigo-500/20'
                      : 'bg-slate-50 dark:bg-black/30 border-slate-200 dark:border-white/10 opacity-90'
                      }`}
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-[11px] font-bold text-slate-400">Designation</label>
                  <input
                    type="text"
                    id="prof-input-desig"
                    disabled={!isEditingPersonal}
                    value={personalForm.desig}
                    onChange={(e) => setPersonalForm(prev => ({ ...prev, desig: e.target.value }))}
                    className={`w-full px-3 py-2 rounded-xl border font-bold text-slate-800 dark:text-slate-100 transition ${isEditingPersonal
                      ? 'bg-white dark:bg-black/60 border-indigo-500 ring-2 ring-indigo-500/20'
                      : 'bg-slate-50 dark:bg-black/30 border-slate-200 dark:border-white/10 opacity-90'
                      }`}
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-[11px] font-bold text-slate-400">Primary Facility Location</label>
                  <input
                    type="text"
                    id="prof-input-loc"
                    disabled={!isEditingPersonal}
                    value={personalForm.location}
                    onChange={(e) => setPersonalForm(prev => ({ ...prev, location: e.target.value }))}
                    className={`w-full px-3 py-2 rounded-xl border font-bold text-slate-800 dark:text-slate-100 transition ${isEditingPersonal
                      ? 'bg-white dark:bg-black/60 border-indigo-500 ring-2 ring-indigo-500/20'
                      : 'bg-slate-50 dark:bg-black/30 border-slate-200 dark:border-white/10 opacity-90'
                      }`}
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-[11px] font-bold text-slate-400">Date of Joining</label>
                  <input
                    type="text"
                    id="prof-input-doj"
                    disabled
                    value={personalForm.doj}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 font-mono text-slate-800 dark:text-slate-100 opacity-90"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-[11px] font-bold text-slate-400">Base Monthly Wage / Salary</label>
                  <input
                    type="text"
                    id="prof-input-salary"
                    disabled={!isEditingPersonal}
                    value={typeof personalForm.salary === 'number' ? `₹${personalForm.salary.toLocaleString('en-IN')}` : personalForm.salary}
                    onChange={(e) => {
                      const num = parseInt(e.target.value.replace(/\D/g, ''), 10) || 0;
                      setPersonalForm(prev => ({ ...prev, salary: num }));
                    }}
                    className={`w-full px-3 py-2 rounded-xl border font-mono font-bold text-slate-800 dark:text-slate-100 transition ${isEditingPersonal
                      ? 'bg-white dark:bg-black/60 border-indigo-500 ring-2 ring-indigo-500/20'
                      : 'bg-slate-50 dark:bg-black/30 border-slate-200 dark:border-white/10 opacity-90'
                      }`}
                  />
                </div>

                <div className="space-y-1 sm:col-span-2">
                  <label className="block text-[11px] font-bold text-slate-400">Assigned Shift</label>
                  <input
                    type="text"
                    id="prof-input-shift"
                    disabled
                    value={personalForm.shift}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 font-bold text-slate-800 dark:text-slate-100 opacity-90"
                  />
                </div>
              </div>

              {/* Account Security Status */}
              <div className="space-y-1.5">
                <div className="text-xs font-bold text-slate-400">
                  Account Security Status
                </div>
                <div
                  id="prof-security-badge"
                  style={currentUser?.mustChangePassword ? {
                    backgroundColor: '#FEF9E7',
                    border: '1px solid #FDE68A',
                    color: '#92400E'
                  } : {
                    backgroundColor: '#ECFDF5',
                    border: '1px solid #A7F3D0',
                    color: '#065F46'
                  }}
                  className="px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2"
                >
                  {currentUser?.mustChangePassword ? (
                    <>
                      <i className="fa-solid fa-triangle-exclamation text-amber-600"></i>
                      <span>Default Password (Must Change)</span>
                    </>
                  ) : (
                    <>
                      <i className="fa-solid fa-circle-check text-emerald-600"></i>
                      <span>Custom Password Active &bull; Verified</span>
                    </>
                  )}
                </div>
              </div>

              {/* Edit Save / Cancel Bar */}
              {isEditingPersonal && (
                <div id="profile-edit-save-bar" className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100 dark:border-white/[0.06]">
                  <button
                    type="button"
                    onClick={handleCancelPersonalEdit}
                    className="px-4 py-2 rounded-xl border border-slate-200 hover:bg-slate-100 text-slate-600 dark:text-slate-400 text-xs font-bold transition cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleSavePersonalProfile}
                    className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-md transition cursor-pointer"
                  >
                    Save Changes
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ------------------------------------------------------------- */}
        {/* SUBSECTION 2: COMPANY PROFILE & FACILITIES                    */}
        {/* ------------------------------------------------------------- */}
        {activeSubSection === 'company' && isSovereign && (
          <div id="prof-sec-company" className="space-y-6 animate-fade-in">
            <div
              style={{
                backgroundColor: '#FFFFFF',
                border: '1.5px solid #FECACA',
                borderTop: '4px solid #DC2626'
              }}
              className="rounded-3xl shadow-sm p-6 space-y-6"
            >

              {/* Company Top Card & Header Action Bar */}
              <div
                style={{ gap: '1.25rem' }}
                className="flex flex-col lg:flex-row lg:items-center justify-between border-b border-red-100 pb-8 mb-2"
              >
                <div className="flex items-center gap-3.5">
                  <div id="company-avatar-container" className="w-11 h-11 rounded-xl overflow-hidden shrink-0 shadow flex items-center justify-center" style={{ background: '#FFFFFF', border: '2px solid #FECACA' }}>
                    {activeCompany.logoImg ? (
                      <img src={activeCompany.logoImg} alt="Brand Logo" className="w-full h-full object-cover" />
                    ) : (
                      <img src={hondaLogoImg} alt="Honda Logo" style={{ width: '100%', height: '100%', objectFit: 'contain', padding: '3px' }} />
                    )}
                  </div>
                  <div>
                    <h3 id="company-display-name" className="text-xl font-black text-slate-900 dark:text-white tracking-tight">
                      {activeCompany.name}
                    </h3>
                    <p id="company-display-meta" className="text-xs text-slate-500 dark:text-slate-400 mt-1.5">
                      {activeCompany.legalName} &bull; Code: {activeCompany.dealershipCode}
                    </p>
                  </div>
                </div>

                {/* Top Action Controls */}
                <div style={{ gap: '0.625rem', marginTop: '0.25rem' }} className="flex items-center flex-wrap">
                  <button
                    type="button"
                    onClick={openCompanyEditModal}
                    style={{
                      background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
                      color: '#FFFFFF',
                      boxShadow: '0 4px 12px rgba(220, 38, 38, 0.25)'
                    }}
                    className="px-3.5 py-2 rounded-xl text-xs font-extrabold transition-all flex items-center gap-1.5 cursor-pointer hover:opacity-95 active:scale-95"
                  >
                    <i className="fa-solid fa-pen-to-square text-[11px]"></i>
                    <span>Edit Profile &amp; GST</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openFacilityModal()}
                    style={{
                      backgroundColor: '#FFFFFF',
                      color: '#B91C1C',
                      border: '1px solid #FECACA'
                    }}
                    className="px-3.5 py-2 rounded-xl text-xs font-bold transition-all hover:bg-red-50 flex items-center gap-1.5 cursor-pointer active:scale-95"
                  >
                    <i className="fa-solid fa-plus text-[10px]"></i>
                    <span>Add Facility</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openExecutiveModal()}
                    style={{
                      backgroundColor: '#FEF2F2',
                      color: '#B91C1C',
                      border: '1px solid #FECACA'
                    }}
                    className="px-3.5 py-2 rounded-xl text-xs font-bold transition-all hover:opacity-90 flex items-center gap-1.5 cursor-pointer active:scale-95"
                  >
                    <i className="fa-solid fa-user-tie text-[10px]"></i>
                    <span>Add Executive</span>
                  </button>
                </div>
              </div>

              {/* Legal, Tax & Corporate Identity Card */}
              <div className="space-y-3 pt-2">
                <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
                  <i className="fa-solid fa-scale-balanced text-amber-500"></i>
                  <span>Legal, Tax &amp; Corporate Identity</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-white/[0.02] border border-slate-200/80 dark:border-white/10 space-y-1">
                    <span className="text-[10px] font-bold text-slate-400 block uppercase">Dealership Code</span>
                    <span className="font-mono font-bold text-slate-900 dark:text-white">{activeCompany.dealershipCode}</span>
                  </div>
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-white/[0.02] border border-slate-200/80 dark:border-white/10 space-y-1">
                    <span className="text-[10px] font-bold text-slate-400 block uppercase">GSTIN</span>
                    <span className="font-mono font-bold text-slate-900 dark:text-white">{activeCompany.gstin}</span>
                  </div>
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-white/[0.02] border border-slate-200/80 dark:border-white/10 space-y-1">
                    <span className="text-[10px] font-bold text-slate-400 block uppercase">Permanent Account Number (PAN)</span>
                    <span className="font-mono font-bold text-slate-900 dark:text-white">{activeCompany.pan}</span>
                  </div>
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-white/[0.02] border border-slate-200/80 dark:border-white/10 space-y-1">
                    <span className="text-[10px] font-bold text-slate-400 block uppercase">CIN</span>
                    <span className="font-mono font-bold text-slate-900 dark:text-white">{activeCompany.cin}</span>
                  </div>
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-white/[0.02] border border-slate-200/80 dark:border-white/10 space-y-1">
                    <span className="text-[10px] font-bold text-slate-400 block uppercase">Corporate Email</span>
                    <span className="font-semibold text-slate-900 dark:text-white truncate block">{activeCompany.email}</span>
                  </div>
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-white/[0.02] border border-slate-200/80 dark:border-white/10 space-y-1">
                    <span className="text-[10px] font-bold text-slate-400 block uppercase">Board Phone</span>
                    <span className="font-mono font-semibold text-slate-900 dark:text-white">{activeCompany.phone}</span>
                  </div>
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-white/[0.02] border border-slate-200/80 dark:border-white/10 space-y-1 sm:col-span-2">
                    <span className="text-[10px] font-bold text-slate-400 block uppercase">Website</span>
                    <a href={activeCompany.website} target="_blank" rel="noreferrer" className="text-indigo-600 dark:text-indigo-400 font-semibold truncate block hover:underline">
                      {activeCompany.website}
                    </a>
                  </div>
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-white/[0.02] border border-slate-200/80 dark:border-white/10 space-y-1 sm:col-span-4">
                    <span className="text-[10px] font-bold text-slate-400 block uppercase">Registered Corporate Address</span>
                    <span className="font-medium text-slate-800 dark:text-slate-200 leading-relaxed block">{activeCompany.regAddress}</span>
                  </div>
                </div>
              </div>

              {/* Operating Dealership Facilities Card */}
              <div className="space-y-3 pt-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2.5 text-base sm:text-lg font-extrabold tracking-tight text-slate-900 dark:text-white">
                    <i className="fa-solid fa-location-dot text-rose-500"></i>
                    <span>Operating Dealership Facilities ({(activeCompany.facilities || []).length})</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => openFacilityModal()}
                    className="text-[11px] font-bold text-indigo-600 hover:text-indigo-800 transition cursor-pointer"
                  >
                    + Add New Branch
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  {(activeCompany.facilities || []).map(fac => (
                    <div
                      key={fac.id}
                      className="p-4 rounded-2xl bg-slate-50 dark:bg-white/[0.02] border border-slate-200/80 dark:border-white/10 space-y-2 relative group hover:border-indigo-400 transition"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h4 className="font-bold text-xs text-slate-900 dark:text-white flex items-center gap-1.5">
                            <i className="fa-solid fa-building text-indigo-500 text-[11px]"></i>
                            <span>{fac.name}</span>
                          </h4>
                          <span className="text-[10px] font-semibold text-indigo-600 dark:text-indigo-400 block mt-0.5">
                            {fac.type}
                          </span>
                        </div>
                        <div className="flex items-center gap-1 opacity-80 group-hover:opacity-100 transition">
                          <button
                            type="button"
                            onClick={() => openFacilityModal(fac.id)}
                            className="w-7 h-7 rounded-lg bg-white dark:bg-white/10 text-slate-500 hover:text-indigo-600 flex items-center justify-center text-xs transition"
                            title="Edit facility"
                          >
                            <i className="fa-solid fa-pencil text-[10px]"></i>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteFacility(fac.id, fac.name)}
                            className="w-7 h-7 rounded-lg bg-white dark:bg-white/10 text-slate-500 hover:text-rose-600 flex items-center justify-center text-xs transition"
                            title="Delete facility"
                          >
                            <i className="fa-solid fa-trash-can text-[10px]"></i>
                          </button>
                        </div>
                      </div>

                      <p className="text-[11px] text-slate-500 leading-relaxed">{fac.addr}</p>

                      <div className="flex items-center justify-between text-[10px] font-mono text-slate-400 pt-1 border-t border-slate-200/60 dark:border-white/5">
                        <span><i className="fa-solid fa-phone mr-1"></i>{fac.phone}</span>
                        <span><i className="fa-solid fa-fingerprint mr-1"></i>{fac.punches}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Key Executive Leadership & Contacts Card */}
              <div className="space-y-3 pt-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2.5 text-base sm:text-lg font-extrabold tracking-tight text-slate-900 dark:text-white">
                    <i className="fa-solid fa-user-tie text-emerald-500"></i>
                    <span>Key Executive Leadership &amp; Contacts ({(activeCompany.executives || []).length})</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => openExecutiveModal()}
                    className="text-[11px] font-bold text-indigo-600 hover:text-indigo-800 transition cursor-pointer"
                  >
                    + Add Executive
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3.5">
                  {(activeCompany.executives || []).map(exec => (
                    <div
                      key={exec.id}
                      className="p-3.5 rounded-2xl bg-slate-50 dark:bg-white/[0.02] border border-slate-200/80 dark:border-white/10 space-y-2 relative group hover:border-emerald-400 transition text-xs"
                    >
                      <div className="flex items-start justify-between gap-1">
                        <div>
                          <h4 className="font-bold text-slate-900 dark:text-white text-xs">{exec.name}</h4>
                          <span className="text-[10px] text-slate-500 block">{exec.role}</span>
                        </div>
                        <span className="px-2 py-0.5 rounded text-[9px] font-extrabold uppercase bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 font-mono shrink-0">
                          {exec.badge}
                        </span>
                      </div>

                      <div className="space-y-1 text-[10.5px] text-slate-500 pt-1 border-t border-slate-200/60 dark:border-white/5">
                        <div className="flex items-center gap-1.5 truncate">
                          <i className="fa-solid fa-phone text-[9px] text-slate-400"></i>
                          <span className="font-mono">{exec.phone}</span>
                        </div>
                        <div className="flex items-center gap-1.5 truncate">
                          <i className="fa-solid fa-envelope text-[9px] text-slate-400"></i>
                          <span className="truncate">{exec.email}</span>
                        </div>
                      </div>

                      <div className="flex items-center justify-end gap-1 pt-1 opacity-80 group-hover:opacity-100 transition">
                        <button
                          type="button"
                          onClick={() => openExecutiveModal(exec.id)}
                          className="px-2 py-0.5 rounded text-[10px] text-slate-600 hover:text-indigo-600 font-semibold"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteExecutive(exec.id, exec.name)}
                          className="px-2 py-0.5 rounded text-[10px] text-slate-400 hover:text-rose-600 font-semibold"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

            </div>
          </div>
        )}

        {/* ------------------------------------------------------------- */}
        {/* SUBSECTION 3: CHANGE PASSWORD                                 */}
        {/* ------------------------------------------------------------- */}
        {activeSubSection === 'password' && (
          <div id="prof-sec-password" className="space-y-4 animate-fade-in">
            <div className="max-w-xl rounded-2xl bg-white dark:bg-honda-cardDark border border-slate-200/80 dark:border-white/10 shadow-sm p-6 space-y-5">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">Change Account Password</h3>
                <p className="text-[11px] text-slate-400">
                  Must be at least 7 characters long and contain a mix of uppercase letters, lowercase letters, and numbers.
                </p>
              </div>

              <div className="space-y-3.5">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Current Password
                  </label>
                  <div className="relative">
                    <input
                      type={showCurPass ? 'text' : 'password'}
                      id="cp-current"
                      value={currentPass}
                      onChange={(e) => setCurrentPass(e.target.value)}
                      placeholder="Enter your current active password"
                      className="w-full pl-3 pr-10 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                    />
                    <button
                      type="button"
                      onClick={() => setShowCurPass(!showCurPass)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                    >
                      <i className={`fa-solid ${showCurPass ? 'fa-eye-slash' : 'fa-eye'} text-xs`}></i>
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    New Password
                  </label>
                  <div className="relative">
                    <input
                      type={showNewPass ? 'text' : 'password'}
                      id="cp-new"
                      value={newPass}
                      onChange={(e) => setNewPass(e.target.value)}
                      placeholder="Enter new 7+ character password"
                      className="w-full pl-3 pr-10 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPass(!showNewPass)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                    >
                      <i className={`fa-solid ${showNewPass ? 'fa-eye-slash' : 'fa-eye'} text-xs`}></i>
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Confirm New Password
                  </label>
                  <div className="relative">
                    <input
                      type={showConfPass ? 'text' : 'password'}
                      id="cp-confirm"
                      value={confirmPass}
                      onChange={(e) => setConfirmPass(e.target.value)}
                      placeholder="Confirm your new password"
                      className="w-full pl-3 pr-10 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfPass(!showConfPass)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                    >
                      <i className={`fa-solid ${showConfPass ? 'fa-eye-slash' : 'fa-eye'} text-xs`}></i>
                    </button>
                  </div>
                </div>

                {/* Live Requirements Checklist */}
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/10 space-y-1.5 text-[11px]">
                  <div className="font-bold text-slate-500 mb-1 text-[10px] uppercase">Password Security Requirements:</div>
                  <div className={`flex items-center gap-1.5 transition ${passReqs.len ? 'text-emerald-600 font-bold' : 'text-slate-400'}`}>
                    <i className={`fa-solid ${passReqs.len ? 'fa-check' : 'fa-circle'} text-[${passReqs.len ? '9px' : '6px'}]`}></i>
                    <span>Minimum 7 characters</span>
                  </div>
                  <div className={`flex items-center gap-1.5 transition ${passReqs.upper ? 'text-emerald-600 font-bold' : 'text-slate-400'}`}>
                    <i className={`fa-solid ${passReqs.upper ? 'fa-check' : 'fa-circle'} text-[${passReqs.upper ? '9px' : '6px'}]`}></i>
                    <span>At least one uppercase letter (A-Z)</span>
                  </div>
                  <div className={`flex items-center gap-1.5 transition ${passReqs.lower ? 'text-emerald-600 font-bold' : 'text-slate-400'}`}>
                    <i className={`fa-solid ${passReqs.lower ? 'fa-check' : 'fa-circle'} text-[${passReqs.lower ? '9px' : '6px'}]`}></i>
                    <span>At least one lowercase letter (a-z)</span>
                  </div>
                  <div className={`flex items-center gap-1.5 transition ${passReqs.num ? 'text-emerald-600 font-bold' : 'text-slate-400'}`}>
                    <i className={`fa-solid ${passReqs.num ? 'fa-check' : 'fa-circle'} text-[${passReqs.num ? '9px' : '6px'}]`}></i>
                    <span>At least one number (0-9)</span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleUpdatePassword}
                  style={{
                    background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
                    color: '#FFFFFF',
                    boxShadow: '0 4px 12px rgba(220, 38, 38, 0.28)'
                  }}
                  className="w-full py-2.5 rounded-xl text-xs font-extrabold hover:opacity-95 transition cursor-pointer flex items-center justify-center gap-2"
                >
                  <i className="fa-solid fa-key text-[11px] text-white"></i>
                  <span>Update Password</span>
                </button>
              </div>
            </div>
          </div>
        )}

      </div>

      {/* ================= MODAL: EDIT COMPANY PROFILE & GST ================= */}
      {isCompanyModalOpen && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-md animate-fade-in">
          <div className="relative w-full max-w-2xl bg-white dark:bg-[#111827] rounded-3xl shadow-2xl border border-slate-200 dark:border-white/10 overflow-hidden flex flex-col max-h-[90vh]">
            <div className="p-5 border-b border-slate-100 dark:border-white/10 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <span className="w-8 h-8 rounded-xl bg-rose-500/10 text-rose-600 flex items-center justify-center text-sm">
                  <i className="fa-solid fa-building"></i>
                </span>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">Edit Company Profile &amp; GST Details</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsCompanyModalOpen(false)}
                className="w-7 h-7 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white flex items-center justify-center transition"
              >
                <i className="fa-solid fa-xmark text-sm"></i>
              </button>
            </div>

            <form onSubmit={handleSaveCompanyForm} className="p-6 space-y-4 overflow-y-auto custom-scrollbar text-xs">
              {/* Logo Selection Row */}
              <div className="flex items-center gap-4 p-3 rounded-2xl bg-slate-50 dark:bg-white/[0.02] border border-slate-200/80 dark:border-white/10">
                <div className="w-14 h-14 rounded-xl overflow-hidden shrink-0 shadow flex items-center justify-center" style={{ background: '#FFFFFF', border: '2px solid #FECACA' }}>
                  {compEditForm.logoImg ? (
                    <img src={compEditForm.logoImg} alt="Preview" className="w-full h-full object-cover" />
                  ) : (
                    <img src={hondaLogoImg} alt="Honda Logo" style={{ width: '100%', height: '100%', objectFit: 'contain', padding: '4px' }} />
                  )}
                </div>
                <div className="space-y-1.5 flex-1">
                  <div className="font-bold text-slate-800 dark:text-slate-200">Company Logo &amp; Brand Icon</div>
                  <div className="flex items-center gap-2">
                    <input
                      type="file"
                      ref={fileInputRef}
                      accept="image/*"
                      onChange={handleLogoUpload}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current && fileInputRef.current.click()}
                      className="px-3 py-1 bg-white dark:bg-white/10 border border-slate-200 dark:border-white/10 rounded-lg text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 transition"
                    >
                      Upload Image
                    </button>
                    {compEditForm.logoImg && (
                      <button
                        type="button"
                        onClick={handleClearLogo}
                        className="px-2.5 py-1 text-xs text-rose-600 hover:underline"
                      >
                        Clear Image
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">Company / Brand Name</label>
                  <input
                    type="text"
                    required
                    value={compEditForm.name}
                    onChange={(e) => setCompEditForm(prev => ({ ...prev, name: e.target.value }))}
                    className="w-full bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 text-xs font-bold text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">Tagline</label>
                  <input
                    type="text"
                    value={compEditForm.tagline}
                    onChange={(e) => setCompEditForm(prev => ({ ...prev, tagline: e.target.value }))}
                    className="w-full bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 text-xs font-semibold text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">Legal Registered Entity Name</label>
                  <input
                    type="text"
                    value={compEditForm.legalName}
                    onChange={(e) => setCompEditForm(prev => ({ ...prev, legalName: e.target.value }))}
                    className="w-full bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 text-xs font-semibold text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">Dealership Code</label>
                  <input
                    type="text"
                    value={compEditForm.dealershipCode}
                    onChange={(e) => setCompEditForm(prev => ({ ...prev, dealershipCode: e.target.value }))}
                    className="w-full bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 text-xs font-mono font-bold text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">GSTIN</label>
                  <input
                    type="text"
                    value={compEditForm.gstin}
                    onChange={(e) => setCompEditForm(prev => ({ ...prev, gstin: e.target.value }))}
                    className="w-full bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 text-xs font-mono font-bold text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">PAN</label>
                  <input
                    type="text"
                    value={compEditForm.pan}
                    onChange={(e) => setCompEditForm(prev => ({ ...prev, pan: e.target.value }))}
                    className="w-full bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 text-xs font-mono font-bold text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">CIN</label>
                  <input
                    type="text"
                    value={compEditForm.cin}
                    onChange={(e) => setCompEditForm(prev => ({ ...prev, cin: e.target.value }))}
                    className="w-full bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 text-xs font-mono font-bold text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">Board Phone</label>
                  <input
                    type="text"
                    value={compEditForm.phone}
                    onChange={(e) => setCompEditForm(prev => ({ ...prev, phone: e.target.value }))}
                    className="w-full bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">Corporate Email</label>
                  <input
                    type="email"
                    value={compEditForm.email}
                    onChange={(e) => setCompEditForm(prev => ({ ...prev, email: e.target.value }))}
                    className="w-full bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">Website URL</label>
                  <input
                    type="text"
                    value={compEditForm.website}
                    onChange={(e) => setCompEditForm(prev => ({ ...prev, website: e.target.value }))}
                    className="w-full bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">Registered Corporate Address</label>
                  <textarea
                    rows="2"
                    value={compEditForm.regAddress}
                    onChange={(e) => setCompEditForm(prev => ({ ...prev, regAddress: e.target.value }))}
                    className="w-full bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-100 dark:border-white/10">
                <button
                  type="button"
                  onClick={() => setIsCompanyModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-400 text-xs font-bold hover:bg-slate-50 transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-slate-950 dark:bg-white text-white dark:text-slate-950 text-xs font-bold shadow-md hover:opacity-90 transition cursor-pointer"
                >
                  Save Profile Details
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ================= MODAL: ADD / EDIT OPERATING FACILITY ================= */}
      {isFacilityModalOpen && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-md animate-fade-in">
          <div className="relative w-full max-w-lg bg-white dark:bg-[#111827] rounded-3xl shadow-2xl border border-slate-200 dark:border-white/10 overflow-hidden flex flex-col">
            <div className="p-5 border-b border-slate-100 dark:border-white/10 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <span className="w-8 h-8 rounded-xl bg-indigo-500/10 text-indigo-600 flex items-center justify-center text-sm">
                  <i className="fa-solid fa-location-dot"></i>
                </span>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  {facilityForm.id ? 'Edit Operating Facility' : 'Add Operating Facility'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsFacilityModalOpen(false)}
                className="w-7 h-7 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white flex items-center justify-center transition"
              >
                <i className="fa-solid fa-xmark text-sm"></i>
              </button>
            </div>

            <form onSubmit={handleSaveFacility} className="p-6 space-y-3.5 text-xs">
              <div>
                <label className="block text-[11px] font-bold text-slate-500 mb-1">Facility Name</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Wakad Service Hub"
                  value={facilityForm.name}
                  onChange={(e) => setFacilityForm(prev => ({ ...prev, name: e.target.value }))}
                  className="w-full bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 text-xs font-bold text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-500 mb-1">Facility Type</label>
                <input
                  type="text"
                  placeholder="e.g. Sales, Finance & Dealership HQ"
                  value={facilityForm.type}
                  onChange={(e) => setFacilityForm(prev => ({ ...prev, type: e.target.value }))}
                  className="w-full bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 text-xs font-semibold text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-500 mb-1">Address</label>
                <textarea
                  rows="2"
                  placeholder="Full physical postal address"
                  value={facilityForm.addr}
                  onChange={(e) => setFacilityForm(prev => ({ ...prev, addr: e.target.value }))}
                  className="w-full bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">Phone</label>
                  <input
                    type="text"
                    placeholder="+91 20 6688 0000"
                    value={facilityForm.phone}
                    onChange={(e) => setFacilityForm(prev => ({ ...prev, phone: e.target.value }))}
                    className="w-full bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">Hardware Biometric Units</label>
                  <input
                    type="text"
                    placeholder="e.g. 2 Biometric Units"
                    value={facilityForm.punches}
                    onChange={(e) => setFacilityForm(prev => ({ ...prev, punches: e.target.value }))}
                    className="w-full bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 text-xs font-medium text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-500 mb-1">Working Hours</label>
                <input
                  type="text"
                  placeholder="09:00 AM – 08:00 PM"
                  value={facilityForm.hours}
                  onChange={(e) => setFacilityForm(prev => ({ ...prev, hours: e.target.value }))}
                  className="w-full bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 text-xs font-semibold text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-100 dark:border-white/10">
                <button
                  type="button"
                  onClick={() => setIsFacilityModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-400 text-xs font-bold hover:bg-slate-50 transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-md transition cursor-pointer"
                >
                  {facilityForm.id ? 'Update Facility' : 'Save Facility'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ================= MODAL: ADD / EDIT EXECUTIVE CONTACT ================= */}
      {isExecutiveModalOpen && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-md animate-fade-in">
          <div className="relative w-full max-w-lg bg-white dark:bg-[#111827] rounded-3xl shadow-2xl border border-slate-200 dark:border-white/10 overflow-hidden flex flex-col">
            <div className="p-5 border-b border-slate-100 dark:border-white/10 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <span className="w-8 h-8 rounded-xl bg-emerald-500/10 text-emerald-600 flex items-center justify-center text-sm">
                  <i className="fa-solid fa-user-tie"></i>
                </span>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  {executiveForm.id ? 'Edit Leadership Contact' : 'Add Leadership Contact'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsExecutiveModalOpen(false)}
                className="w-7 h-7 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white flex items-center justify-center transition"
              >
                <i className="fa-solid fa-xmark text-sm"></i>
              </button>
            </div>

            <form onSubmit={handleSaveExecutive} className="p-6 space-y-3.5 text-xs">
              <div>
                <label className="block text-[11px] font-bold text-slate-500 mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Vikramaditya Patil"
                  value={executiveForm.name}
                  onChange={(e) => setExecutiveForm(prev => ({ ...prev, name: e.target.value }))}
                  className="w-full bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 text-xs font-bold text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-500 mb-1">Official Role / Title</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Chief Executive Officer (CEO)"
                  value={executiveForm.role}
                  onChange={(e) => setExecutiveForm(prev => ({ ...prev, role: e.target.value }))}
                  className="w-full bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 text-xs font-semibold text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-500 mb-1">Leadership Badge Label</label>
                <select
                  value={executiveForm.badge}
                  onChange={(e) => setExecutiveForm(prev => ({ ...prev, badge: e.target.value }))}
                  className="w-full bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 dark:text-slate-200 focus:outline-none focus:border-indigo-500"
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

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">Mobile Phone</label>
                  <input
                    type="text"
                    placeholder="+91 98220 00002"
                    value={executiveForm.phone}
                    onChange={(e) => setExecutiveForm(prev => ({ ...prev, phone: e.target.value }))}
                    className="w-full bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">Official Email</label>
                  <input
                    type="email"
                    placeholder="vikram.patil@yashhonda.com"
                    value={executiveForm.email}
                    onChange={(e) => setExecutiveForm(prev => ({ ...prev, email: e.target.value }))}
                    className="w-full bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-100 dark:border-white/10">
                <button
                  type="button"
                  onClick={() => setIsExecutiveModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-400 text-xs font-bold hover:bg-slate-50 transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-md transition cursor-pointer"
                >
                  {executiveForm.id ? 'Update Contact' : 'Save Contact'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
}
