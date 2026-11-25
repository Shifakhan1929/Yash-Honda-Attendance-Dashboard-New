// Full-Screen Login Screen with Real RFC 7519 JWT Backend Authentication
// Integrates with POST /api/auth/login and PostgreSQL Scrypt Security

import React, { useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useOrgStore } from '../../context/OrgStoreContext';
import { useModal } from '../../context/ModalContext';

export default function FullScreenLoginScreen() {
  const { isAuth, login } = useAuth();
  const { switchView } = useOrgStore();
  const { toast } = useModal();

  const [phoneNumber, setPhoneNumber] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  if (isAuth) return null;

  const handleLogin = async (phoneToUse, passwordToUse) => {
    const p = phoneToUse !== undefined ? phoneToUse : phoneNumber;
    const pass = passwordToUse !== undefined ? passwordToUse : password;

    const cleanPhone = String(p || '').trim().replace(/[^0-9]/g, '');
    const cleanPass = String(pass || '');

    if (!cleanPhone || !cleanPass) {
      setErrorMessage('Please enter both mobile number and password.');
      toast('Please enter both mobile number and password.', 'error');
      return;
    }

    setErrorMessage('');
    setIsLoading(true);

    try {
      const result = await login(cleanPhone, cleanPass);

      if (!result.success) {
        setErrorMessage(result.message || 'Authentication failed. Please check credentials.');
        toast(result.message || 'Authentication failed.', 'error');
      } else {
        toast(`Signed in successfully as ${result.user.name} (${result.user.role})`, 'success');
        if (result.user.role === 'Employee') {
          switchView('employee-portal');
        } else {
          switchView('executive-muster');
        }
      }
    } catch (err) {
      setErrorMessage(err.message || 'Network error occurred. Please try again.');
      toast('Network error during login.', 'error');
    } finally {
      setIsLoading(false);
    }
  };

  const handleDemoLogin = (phone, defaultPassword) => {
    setPhoneNumber(phone);
    setPassword(defaultPassword);
    handleLogin(phone, defaultPassword);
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
              width: '4.5rem',
              height: '4.5rem',
              borderRadius: '1rem',
              background: '#ffffff',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto 0.75rem auto',
              border: '1px solid rgba(255,255,255,0.3)',
              boxShadow: '0 10px 25px -5px rgba(225,29,72,0.3)',
              padding: '0.4rem'
            }}
          >
            <img src="/honda-logo.png" alt="Honda Logo" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
          </div>
          <h1 style={{ fontSize: '1.35rem', fontWeight: 900, letterSpacing: '-0.02em', color: '#ffffff', margin: 0 }}>
            Yash Honda Attendance Suite
          </h1>
          <p style={{ fontSize: '0.75rem', color: '#94a3b8', margin: '0.25rem 0 0 0' }}>
            Enterprise Attendance Intelligence, Ingestion &amp; Muster Cockpit
          </p>
        </div>

        {/* Error Alert Box */}
        {errorMessage && (
          <div
            style={{
              padding: '0.65rem 0.85rem',
              borderRadius: '0.75rem',
              background: 'rgba(239, 68, 68, 0.15)',
              border: '1px solid rgba(239, 68, 68, 0.35)',
              color: '#fca5a5',
              fontSize: '0.75rem',
              display: 'flex',
              alignItems: 'center',
              gap: '0.5rem',
              marginBottom: '1rem'
            }}
          >
            <i className="fa-solid fa-circle-exclamation text-rose-400"></i>
            <span>{errorMessage}</span>
          </div>
        )}

        {/* Phone & Password Credentials Form */}
        <div style={{ marginBottom: '1.25rem' }}>
          {/* Phone Number Input */}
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
                disabled={isLoading}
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

          {/* Password Input */}
          <div style={{ marginBottom: '1rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
              <label style={{ fontSize: '0.75rem', fontWeight: 700, color: '#cbd5e1' }}>
                Account Password
              </label>
              <span style={{ fontSize: '10.5px', fontFamily: 'monospace', color: '#94a3b8' }}>Secure Scrypt</span>
            </div>
            <div style={{ position: 'relative' }}>
              <span
                style={{
                  position: 'absolute',
                  left: '1rem',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  color: '#94a3b8',
                  fontSize: '0.85rem'
                }}
              >
                <i className="fa-solid fa-lock"></i>
              </span>
              <input
                type={showPassword ? 'text' : 'password'}
                id="screen-login-password"
                placeholder="Enter your account password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') handleLogin(); }}
                disabled={isLoading}
                style={{
                  width: '100%',
                  padding: '0.75rem 2.75rem 0.75rem 2.75rem',
                  borderRadius: '1rem',
                  background: 'rgba(0,0,0,0.5)',
                  border: '1px solid rgba(255,255,255,0.15)',
                  fontFamily: 'monospace',
                  fontSize: '0.95rem',
                  color: '#ffffff',
                  boxSizing: 'border-box'
                }}
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                style={{
                  position: 'absolute',
                  right: '1rem',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  background: 'none',
                  border: 'none',
                  color: '#94a3b8',
                  cursor: 'pointer',
                  padding: 0
                }}
                title={showPassword ? 'Hide password' : 'Show password'}
              >
                <i className={`fa-solid fa-eye${showPassword ? '-slash' : ''}`}></i>
              </button>
            </div>
          </div>

          {/* Sign In Button */}
          <button
            type="button"
            onClick={() => handleLogin()}
            disabled={isLoading}
            id="screen-login-btn"
            style={{
              width: '100%',
              padding: '0.85rem 1.25rem',
              borderRadius: '1rem',
              background: isLoading
                ? 'rgba(16,185,129,0.5)'
                : 'linear-gradient(135deg, #10b981 0%, #14b8a6 100%)',
              color: '#020617',
              fontWeight: 900,
              fontSize: '0.8rem',
              letterSpacing: '0.05em',
              textTransform: 'uppercase',
              border: 'none',
              cursor: isLoading ? 'not-allowed' : 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '0.5rem',
              boxShadow: '0 10px 20px -5px rgba(16,185,129,0.35)',
              transition: 'opacity 0.2s ease'
            }}
          >
            {isLoading ? (
              <>
                <i className="fa-solid fa-spinner fa-spin text-sm"></i>
                <span>Verifying Credentials…</span>
              </>
            ) : (
              <>
                <span>Sign In to Dashboard</span>
                <i className="fa-solid fa-arrow-right" style={{ fontSize: '0.75rem' }}></i>
              </>
            )}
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
            <span style={{ fontSize: '9.5px', fontFamily: 'monospace', color: '#64748b' }}>1-Tap Fast Fill</span>
          </div>

          {/* Demo Grid */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '0.5rem' }}>
            {/* 1. Administrator */}
            <button
              type="button"
              id="demo-login-admin"
              disabled={isLoading}
              onClick={() => handleDemoLogin('9822000001', 'AdminTest@2026')}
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
                9822000001 &bull; AdminTest@2026
              </span>
            </button>

            {/* 2. CEO / Director */}
            <button
              type="button"
              disabled={isLoading}
              onClick={() => handleDemoLogin('9822000002', 'Password@1')}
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
              disabled={isLoading}
              onClick={() => handleDemoLogin('9822000003', 'Password@1')}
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
              id="demo-login-staff"
              disabled={isLoading}
              onClick={() => handleDemoLogin('9822000004', 'EmployeeTest@2026')}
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
                9822000004 &bull; EmployeeTest@2026
              </span>
            </button>
          </div>

          {/* 5. First-Time Setup / Reset Required Demo Card */}
          <div style={{ marginTop: '0.5rem' }}>
            <button
              type="button"
              disabled={isLoading}
              onClick={() => handleDemoLogin('9822000005', 'TempPassword@1')}
              style={{
                padding: '0.65rem 0.75rem',
                borderRadius: '0.75rem',
                background: 'rgba(245, 158, 11, 0.08)',
                border: '1px dashed rgba(245, 158, 11, 0.35)',
                textAlign: 'left',
                cursor: 'pointer',
                color: '#ffffff',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                width: '100%',
                boxSizing: 'border-box'
              }}
            >
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                  <span
                    style={{
                      fontSize: '9.5px',
                      fontWeight: 700,
                      fontFamily: 'monospace',
                      padding: '1px 5px',
                      borderRadius: '4px',
                      background: 'rgba(245, 158, 11, 0.25)',
                      color: '#fbbf24'
                    }}
                  >
                    MANDATORY RESET
                  </span>
                  <strong style={{ fontSize: '0.75rem', fontWeight: 700, color: '#fef3c7' }}>
                    Priya Verma (First-Time Login)
                  </strong>
                </div>
                <span style={{ fontSize: '9.5px', color: '#cbd5e1', fontFamily: 'monospace' }}>
                  9822000005 &bull; TempPassword@1
                </span>
              </div>
              <span style={{ fontSize: '10px', color: '#fbbf24', fontWeight: 700 }}>
                Test Flow <i className="fa-solid fa-arrow-right" style={{ fontSize: '8px' }}></i>
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
