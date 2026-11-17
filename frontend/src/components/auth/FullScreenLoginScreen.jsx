// Full-Screen Login Screen matching dashboard-v1.html lines 1302-1370

import React, { useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useOrgStore } from '../../context/OrgStoreContext';
import { useModal } from '../../context/ModalContext';

export default function FullScreenLoginScreen() {
  const { isAuth, loginWithPhone } = useAuth();
  const { allRosterEmployees, switchView } = useOrgStore();
  const { toast } = useModal();

  const [phoneNumber, setPhoneNumber] = useState('');

  if (isAuth) return null;

  const handleLogin = (phoneToUse) => {
    const p = phoneToUse !== undefined ? phoneToUse : phoneNumber;
    const result = loginWithPhone(p, allRosterEmployees);
    if (!result.success) {
      toast(result.message, 'error');
    } else {
      toast(`Signed in successfully as ${result.user.name} (${result.user.role})`, 'success');
      if (result.user.role === 'Employee') {
        switchView('employee-portal');
      } else {
        switchView('executive-muster');
      }
    }
  };

  return (
    <div
      id="app-login-screen"
      style={{
        position: 'fixed',
        inset: 0,
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        width: '100vw',
        height: '100vh',
        zIndex: 9999999,
        backgroundColor: '#020617',
        display: 'flex'
      }}
      className="flex-col items-center justify-center p-4 overflow-y-auto select-none"
    >
      {/* Ambient Lighting Glows */}
      <div
        style={{
          position: 'absolute',
          top: '-8rem',
          left: '50%',
          transform: 'translateX(-50%)',
          width: '24rem',
          height: '24rem',
          background: 'radial-gradient(circle, rgba(99,102,241,0.25), transparent 70%)',
          filter: 'blur(60px)',
          pointerEvents: 'none'
        }}
      />
      <div
        style={{
          position: 'absolute',
          bottom: '-8rem',
          left: '50%',
          transform: 'translateX(-50%)',
          width: '24rem',
          height: '24rem',
          background: 'radial-gradient(circle, rgba(16,185,129,0.25), transparent 70%)',
          filter: 'blur(60px)',
          pointerEvents: 'none'
        }}
      />

      {/* Main Login Container Card */}
      <div
        style={{
          position: 'relative',
          width: '100%',
          maxWidth: '32rem',
          background: 'rgba(15,23,42,0.92)',
          backdropFilter: 'blur(24px)',
          WebkitBackdropFilter: 'blur(24px)',
          border: '1px solid rgba(255,255,255,0.12)',
          borderRadius: '1.5rem',
          boxShadow: '0 25px 50px -12px rgba(0,0,0,0.7)',
          padding: '1.75rem',
          color: '#ffffff',
          boxSizing: 'border-box'
        }}
      >
        {/* Brand Header */}
        <div style={{ textAlign: 'center', marginBottom: '1.25rem' }}>
          <div
            style={{
              width: '3.5rem',
              height: '3.5rem',
              borderRadius: '1rem',
              background: 'linear-gradient(135deg, #10b981 0%, #14b8a6 100%)',
              color: '#020617',
              fontWeight: 900,
              fontSize: '1.5rem',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto 0.75rem auto',
              border: '1px solid rgba(255,255,255,0.3)',
              boxShadow: '0 10px 25px -5px rgba(16,185,129,0.3)'
            }}
          >
            YH
          </div>
          <h1 style={{ fontSize: '1.35rem', fontWeight: 900, letterSpacing: '-0.02em', color: '#ffffff', margin: 0 }}>
            Yash Honda Attendance Suite
          </h1>
          <p style={{ fontSize: '0.75rem', color: '#94a3b8', margin: '0.25rem 0 0 0' }}>
            Enterprise Attendance Intelligence, Ingestion &amp; Muster Cockpit
          </p>
        </div>

        {/* Phone Number Input & Sign In Form */}
        <div style={{ marginBottom: '1.25rem' }}>
          <div style={{ marginBottom: '0.75rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
              <label style={{ fontSize: '0.75rem', fontWeight: 700, color: '#cbd5e1' }}>
                Mobile Phone Number
              </label>
              <span style={{ fontSize: '10.5px', fontFamily: 'monospace', color: '#34d399' }}>10 Digits</span>
            </div>
            <div style={{ position: 'relative' }}>
              <span
                style={{
                  position: 'absolute',
                  left: '1rem',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  color: '#94a3b8',
                  fontSize: '0.75rem',
                  fontFamily: 'monospace',
                  fontWeight: 700
                }}
              >
                +91
              </span>
              <input
                type="tel"
                id="screen-login-phone"
                maxLength={10}
                placeholder="e.g. 9822000001"
                value={phoneNumber}
                onChange={(e) => setPhoneNumber(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') handleLogin(); }}
                style={{
                  width: '100%',
                  padding: '0.75rem 1rem 0.75rem 3.25rem',
                  borderRadius: '1rem',
                  background: 'rgba(0,0,0,0.5)',
                  border: '1px solid rgba(255,255,255,0.15)',
                  fontFamily: 'monospace',
                  fontSize: '0.95rem',
                  color: '#ffffff',
                  boxSizing: 'border-box'
                }}
              />
            </div>
          </div>

          {/* Sign In Button */}
          <button
            type="button"
            onClick={() => handleLogin()}
            id="screen-login-btn"
            style={{
              width: '100%',
              padding: '0.85rem 1.25rem',
              borderRadius: '1rem',
              background: 'linear-gradient(135deg, #10b981 0%, #14b8a6 100%)',
              color: '#020617',
              fontWeight: 900,
              fontSize: '0.8rem',
              letterSpacing: '0.05em',
              textTransform: 'uppercase',
              border: 'none',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '0.5rem',
              boxShadow: '0 10px 20px -5px rgba(16,185,129,0.35)'
            }}
          >
            <span>Sign In to Dashboard</span>
            <i className="fa-solid fa-arrow-right" style={{ fontSize: '0.75rem' }}></i>
          </button>
        </div>

        {/* Demo Login Accounts Section (1-Tap Test Accounts) */}
        <div style={{ paddingTop: '0.75rem', borderTop: '1px solid rgba(255,255,255,0.1)' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
            <span
              style={{
                fontSize: '11px',
                fontWeight: 700,
                textTransform: 'uppercase',
                letterSpacing: '0.05em',
                color: '#94a3b8',
                display: 'flex',
                alignItems: 'center',
                gap: '0.35rem'
              }}
            >
              <i className="fa-solid fa-flask-vial" style={{ color: '#818cf8' }}></i>
              <span>One-Tap Demo Login IDs (Test Accounts)</span>
            </span>
            <span style={{ fontSize: '9.5px', fontFamily: 'monospace', color: '#64748b' }}>Tap to test role</span>
          </div>

          {/* Demo Grid */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '0.5rem' }}>
            {/* 1. Administrator */}
            <button
              type="button"
              onClick={() => handleLogin('9822000001')}
              style={{
                padding: '0.75rem',
                borderRadius: '0.75rem',
                background: 'rgba(255,255,255,0.04)',
                border: '1px solid rgba(255,255,255,0.1)',
                textAlign: 'left',
                cursor: 'pointer',
                color: '#ffffff',
                display: 'block',
                width: '100%',
                boxSizing: 'border-box'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span
                  style={{
                    fontSize: '10px',
                    fontWeight: 700,
                    fontFamily: 'monospace',
                    padding: '2px 6px',
                    borderRadius: '4px',
                    background: 'rgba(99,102,241,0.2)',
                    color: '#a5b4fc'
                  }}
                >
                  ADMIN
                </span>
                <i className="fa-solid fa-arrow-right" style={{ fontSize: '9px', color: '#94a3b8' }}></i>
              </div>
              <strong style={{ fontSize: '0.8rem', fontWeight: 700, color: '#f1f5f9', display: 'block', marginTop: '4px' }}>
                Sovereign Admin
              </strong>
              <span style={{ fontSize: '10px', color: '#94a3b8', fontFamily: 'monospace', display: 'block' }}>
                9822000001
              </span>
            </button>

            {/* 2. CEO / Director */}
            <button
              type="button"
              onClick={() => handleLogin('9822000002')}
              style={{
                padding: '0.75rem',
                borderRadius: '0.75rem',
                background: 'rgba(255,255,255,0.04)',
                border: '1px solid rgba(255,255,255,0.1)',
                textAlign: 'left',
                cursor: 'pointer',
                color: '#ffffff',
                display: 'block',
                width: '100%',
                boxSizing: 'border-box'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span
                  style={{
                    fontSize: '10px',
                    fontWeight: 700,
                    fontFamily: 'monospace',
                    padding: '2px 6px',
                    borderRadius: '4px',
                    background: 'rgba(245,158,11,0.2)',
                    color: '#fcd34d'
                  }}
                >
                  CEO / OWNER
                </span>
                <i className="fa-solid fa-arrow-right" style={{ fontSize: '9px', color: '#94a3b8' }}></i>
              </div>
              <strong style={{ fontSize: '0.8rem', fontWeight: 700, color: '#f1f5f9', display: 'block', marginTop: '4px' }}>
                Dealership CEO
              </strong>
              <span style={{ fontSize: '10px', color: '#94a3b8', fontFamily: 'monospace', display: 'block' }}>
                9822000002
              </span>
            </button>

            {/* 3. HR Operations */}
            <button
              type="button"
              onClick={() => handleLogin('9822000003')}
              style={{
                padding: '0.75rem',
                borderRadius: '0.75rem',
                background: 'rgba(255,255,255,0.04)',
                border: '1px solid rgba(255,255,255,0.1)',
                textAlign: 'left',
                cursor: 'pointer',
                color: '#ffffff',
                display: 'block',
                width: '100%',
                boxSizing: 'border-box'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span
                  style={{
                    fontSize: '10px',
                    fontWeight: 700,
                    fontFamily: 'monospace',
                    padding: '2px 6px',
                    borderRadius: '4px',
                    background: 'rgba(16,185,129,0.2)',
                    color: '#6ee7b7'
                  }}
                >
                  HR OPERATIONS
                </span>
                <i className="fa-solid fa-arrow-right" style={{ fontSize: '9px', color: '#94a3b8' }}></i>
              </div>
              <strong style={{ fontSize: '0.8rem', fontWeight: 700, color: '#f1f5f9', display: 'block', marginTop: '4px' }}>
                HR Lead
              </strong>
              <span style={{ fontSize: '10px', color: '#94a3b8', fontFamily: 'monospace', display: 'block' }}>
                9822000003
              </span>
            </button>

            {/* 4. Staff PWA */}
            <button
              type="button"
              onClick={() => handleLogin('9822000004')}
              style={{
                padding: '0.75rem',
                borderRadius: '0.75rem',
                background: 'rgba(255,255,255,0.04)',
                border: '1px solid rgba(255,255,255,0.1)',
                textAlign: 'left',
                cursor: 'pointer',
                color: '#ffffff',
                display: 'block',
                width: '100%',
                boxSizing: 'border-box'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span
                  style={{
                    fontSize: '10px',
                    fontWeight: 700,
                    fontFamily: 'monospace',
                    padding: '2px 6px',
                    borderRadius: '4px',
                    background: 'rgba(244,63,94,0.2)',
                    color: '#fda4af'
                  }}
                >
                  STAFF PWA
                </span>
                <i className="fa-solid fa-arrow-right" style={{ fontSize: '9px', color: '#94a3b8' }}></i>
              </div>
              <strong style={{ fontSize: '0.8rem', fontWeight: 700, color: '#f1f5f9', display: 'block', marginTop: '4px' }}>
                Master Technician
              </strong>
              <span style={{ fontSize: '10px', color: '#94a3b8', fontFamily: 'monospace', display: 'block' }}>
                9822000004
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
