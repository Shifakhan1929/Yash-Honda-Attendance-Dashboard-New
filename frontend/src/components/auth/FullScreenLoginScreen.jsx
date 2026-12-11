// Full-Screen Login Screen with Real RFC 7519 JWT Backend Authentication
// Yash Honda Light Theme & Automotive Brand Identity (Honda Red & White)
// Integrates with POST /api/auth/login and PostgreSQL Scrypt Security

import React, { useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useOrgStore } from '../../context/OrgStoreContext';
import { useModal } from '../../context/ModalContext';
import PwaInstallButton from '../common/PwaInstallButton';
import DualBrandLogos from '../common/DualBrandLogos';

export default function FullScreenLoginScreen() {
  const { isAuth, login } = useAuth();
  const { switchView } = useOrgStore();
  const { toast } = useModal();

  const [phoneNumber, setPhoneNumber] = useState('');
  const [password, setPassword] = useState('');
  const [mfaCode, setMfaCode] = useState('');
  const [mfaRequired, setMfaRequired] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  if (isAuth) return null;

  const handleLogin = async (phoneToUse, passwordToUse) => {
    const p = phoneToUse !== undefined ? phoneToUse : phoneNumber;
    const pass = passwordToUse !== undefined ? passwordToUse : password;
    const codeToUse = phoneToUse !== undefined ? '' : mfaCode;

    const cleanPhone = String(p || '').trim().replace(/[^0-9]/g, '');
    const cleanPass = String(pass || '');

    if (!cleanPhone || !cleanPass) {
      setErrorMessage('Please enter both mobile number and password.');
      toast('Please enter both mobile number and password.', 'error');
      return;
    }

    if (mfaRequired && !String(codeToUse || '').trim()) {
      setErrorMessage('Please enter your 6-digit authenticator code.');
      toast('Authenticator code required.', 'error');
      return;
    }

    setErrorMessage('');
    setIsLoading(true);

    try {
      const result = await login(cleanPhone, cleanPass, codeToUse);

      if (!result.success) {
        if (result.mfaRequired) {
          setMfaRequired(true);
        }
        setErrorMessage(result.message || 'Authentication failed. Please check credentials.');
        toast(result.message || 'Authentication failed.', result.mfaRequired ? 'info' : 'error');
      } else {
        toast(`Signed in successfully as ${result.user.name} (${result.user.role})`, 'success');
        if (String(result.user.role || '').toLowerCase() === 'employee') {
          switchView('employee-portal');
        } else {
          const isMobileViewport = typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches;
          const roleUpper = String(result.user.role || '').trim().toUpperCase();
          const canLandOnCeo = ['ADMIN', 'OWNER', 'CEO', 'SUPER_ADMIN'].includes(roleUpper);
          switchView(isMobileViewport && canLandOnCeo ? 'ceo-bento' : 'executive-muster');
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
        width: '100%',
        height: '100dvh',
        zIndex: 9999999,
        backgroundColor: '#F8FAFC',
        backgroundImage: 'radial-gradient(120% 90% at 50% 0%, #FFFFFF 0%, #FFF1F2 35%, #F8FAFC 100%)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        padding: '1rem',
        overflowY: 'auto',
        overflowX: 'hidden',
        boxSizing: 'border-box'
      }}
      className="select-none"
    >
      {/* Subtle Honda Red Ambient Halo */}
      <div
        style={{
          position: 'absolute',
          top: '-10rem',
          left: '50%',
          transform: 'translateX(-50%)',
          width: 'min(32rem, 100vw)',
          height: '24rem',
          background: 'radial-gradient(circle, rgba(220,38,38,0.12), transparent 70%)',
          filter: 'blur(60px)',
          pointerEvents: 'none'
        }}
      />

      {/* Main Login Card - Light Theme Only with Honda Red Accent */}
      <div
        style={{
          position: 'relative',
          width: '100%',
          maxWidth: '30rem',
          margin: 'auto',
          background: '#FFFFFF',
          border: '1px solid #E2E8F0',
          borderTop: '4px solid #DC2626',
          borderRadius: '1.5rem',
          boxShadow: '0 25px 60px -15px rgba(220,38,38,0.12), 0 10px 30px -10px rgba(15,23,42,0.06)',
          padding: 'clamp(1.25rem, 3.5vw, 1.85rem) clamp(1.1rem, 4vw, 1.85rem)',
          color: '#0F172A',
          boxSizing: 'border-box'
        }}
      >
        {/* Top Bar: Portal Badge Left + Dual Brand Logos (Yash Honda + Hairport) Right */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.75rem',
            paddingBottom: '0.9rem',
            marginBottom: '1.15rem',
            borderBottom: '1px solid #F1F5F9'
          }}
        >
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.4rem',
              padding: '0.3rem 0.65rem',
              borderRadius: '9999px',
              backgroundColor: '#FEF2F2',
              border: '1px solid #FECACA',
              color: '#991B1B',
              fontSize: '0.65rem',
              fontWeight: 800,
              letterSpacing: '0.06em',
              textTransform: 'uppercase',
              whiteSpace: 'nowrap'
            }}
          >
            <span
              style={{
                width: '6px',
                height: '6px',
                borderRadius: '9999px',
                backgroundColor: '#DC2626'
              }}
            />
            Workforce Portal
          </span>

          <DualBrandLogos variant="login" style={{ marginLeft: 'auto' }} />
        </div>

        {/* Centered Title Block */}
        <div style={{ textAlign: 'center', marginBottom: '1.35rem' }}>
          <h1
            style={{
              fontSize: '1.26rem',
              fontWeight: 900,
              lineHeight: 1.28,
              letterSpacing: '-0.025em',
              color: '#0F172A',
              margin: '0 auto',
              maxWidth: '22rem'
            }}
          >
            Yash Honda and Hairport Attendance System
          </h1>
          <p
            style={{
              fontSize: '0.76rem',
              color: '#64748B',
              margin: '0.45rem auto 0 auto',
              fontWeight: 500,
              lineHeight: 1.4
            }}
          >
            Biometric Intelligence, Shift Management &amp; Workforce Portal
          </p>
        </div>

        {/* Error Alert Box */}
        {errorMessage && (
          <div
            style={{
              padding: '0.7rem 0.9rem',
              borderRadius: '0.85rem',
              background: '#FEF2F2',
              border: '1px solid #FECACA',
              color: '#B91C1C',
              fontSize: '0.75rem',
              fontWeight: 600,
              display: 'flex',
              alignItems: 'center',
              gap: '0.5rem',
              marginBottom: '1.25rem'
            }}
          >
            <i className="fa-solid fa-circle-exclamation" style={{ color: '#DC2626' }}></i>
            <span>{errorMessage}</span>
          </div>
        )}

        {/* Credentials Form */}
        <div style={{ marginBottom: import.meta.env.DEV ? '1.25rem' : 0 }}>
          {/* Mobile Phone Input */}
          <div style={{ marginBottom: '0.9rem' }}>
            <div style={{ marginBottom: '0.35rem' }}>
              <label style={{ fontSize: '0.75rem', fontWeight: 700, color: '#334155' }}>
                Mobile Phone Number
              </label>
            </div>
            <div style={{ position: 'relative' }}>
              <span
                style={{
                  position: 'absolute',
                  left: '0.9rem',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  color: '#64748B',
                  fontSize: '0.8rem',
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
                placeholder="Enter registered mobile number"
                value={phoneNumber}
                onChange={(e) => setPhoneNumber(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') handleLogin(); }}
                disabled={isLoading}
                style={{
                  width: '100%',
                  padding: '0.75rem 1rem 0.75rem 3.25rem',
                  borderRadius: '0.9rem',
                  background: '#F8FAFC',
                  border: '1.5px solid #E2E8F0',
                  fontFamily: 'monospace',
                  fontSize: '0.92rem',
                  fontWeight: 600,
                  color: '#0F172A',
                  boxSizing: 'border-box',
                  outline: 'none',
                  transition: 'all 0.2s ease'
                }}
                onFocus={(e) => {
                  e.target.style.background = '#FFFFFF';
                  e.target.style.borderColor = '#DC2626';
                  e.target.style.boxShadow = '0 0 0 3px rgba(220, 38, 38, 0.12)';
                }}
                onBlur={(e) => {
                  e.target.style.background = '#F8FAFC';
                  e.target.style.borderColor = '#E2E8F0';
                  e.target.style.boxShadow = 'none';
                }}
              />
            </div>
          </div>

          {/* Password Input */}
          <div style={{ marginBottom: '1.15rem' }}>
            <div style={{ marginBottom: '0.35rem' }}>
              <label style={{ fontSize: '0.75rem', fontWeight: 700, color: '#334155' }}>
                Account Password
              </label>
            </div>
            <div style={{ position: 'relative' }}>
              <span
                style={{
                  position: 'absolute',
                  left: '0.95rem',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  color: '#94A3B8',
                  fontSize: '0.82rem'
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
                  padding: '0.75rem 2.75rem 0.75rem 2.65rem',
                  borderRadius: '0.9rem',
                  background: '#F8FAFC',
                  border: '1.5px solid #E2E8F0',
                  fontFamily: 'monospace',
                  fontSize: '0.92rem',
                  fontWeight: 600,
                  color: '#0F172A',
                  boxSizing: 'border-box',
                  outline: 'none',
                  transition: 'all 0.2s ease'
                }}
                onFocus={(e) => {
                  e.target.style.background = '#FFFFFF';
                  e.target.style.borderColor = '#DC2626';
                  e.target.style.boxShadow = '0 0 0 3px rgba(220, 38, 38, 0.12)';
                }}
                onBlur={(e) => {
                  e.target.style.background = '#F8FAFC';
                  e.target.style.borderColor = '#E2E8F0';
                  e.target.style.boxShadow = 'none';
                }}
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                style={{
                  position: 'absolute',
                  right: '0.9rem',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  background: 'none',
                  border: 'none',
                  color: '#94A3B8',
                  cursor: 'pointer',
                  padding: '0.25rem',
                  fontSize: '0.85rem'
                }}
                title={showPassword ? 'Hide password' : 'Show password'}
              >
                <i className={`fa-solid fa-eye${showPassword ? '-slash' : ''}`}></i>
              </button>
            </div>
          </div>

          {mfaRequired && (
            <div style={{ marginBottom: '1.15rem' }}>
              <label
                style={{
                  display: 'block',
                  fontSize: '11px',
                  fontWeight: 800,
                  textTransform: 'uppercase',
                  letterSpacing: '0.06em',
                  color: '#475569',
                  marginBottom: '0.4rem'
                }}
              >
                Authenticator Code (MFA)
              </label>
              <div style={{ position: 'relative' }}>
                <span
                  style={{
                    position: 'absolute',
                    left: '0.95rem',
                    top: '50%',
                    transform: 'translateY(-50%)',
                    color: '#94A3B8',
                    fontSize: '0.82rem'
                  }}
                >
                  <i className="fa-solid fa-shield-halved"></i>
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  id="screen-login-mfa"
                  placeholder="Enter 6-digit TOTP code"
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value.replace(/[^0-9]/g, ''))}
                  onKeyDown={(e) => { if (e.key === 'Enter') handleLogin(); }}
                  disabled={isLoading}
                  style={{
                    width: '100%',
                    padding: '0.75rem 1rem 0.75rem 2.65rem',
                    borderRadius: '0.9rem',
                    background: '#F8FAFC',
                    border: '1.5px solid #E2E8F0',
                    fontFamily: 'monospace',
                    fontSize: '1rem',
                    fontWeight: 700,
                    letterSpacing: '0.25em',
                    color: '#0F172A',
                    boxSizing: 'border-box',
                    outline: 'none'
                  }}
                />
              </div>
            </div>
          )}

          {/* Honda Red Primary CTA Button */}
          <button
            type="button"
            onClick={() => handleLogin()}
            disabled={isLoading}
            id="screen-login-btn"
            style={{
              width: '100%',
              padding: '0.85rem 1.25rem',
              borderRadius: '0.9rem',
              background: isLoading
                ? 'rgba(220, 38, 38, 0.65)'
                : 'linear-gradient(135deg, #EA1828 0%, #DC2626 50%, #B91C1C 100%)',
              color: '#FFFFFF',
              fontWeight: 800,
              fontSize: '0.82rem',
              letterSpacing: '0.04em',
              textTransform: 'uppercase',
              border: 'none',
              cursor: isLoading ? 'not-allowed' : 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '0.5rem',
              boxShadow: '0 10px 25px -5px rgba(220, 38, 38, 0.4), 0 4px 6px -2px rgba(220, 38, 38, 0.15)',
              transition: 'all 0.2s ease'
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
          <PwaInstallButton variant="login" />
        </div>

        {/* Demo Fast Fill — DEV ONLY.
            Vite statically replaces `import.meta.env.DEV` with `false` in production builds,
            so this entire block (credentials included) is dropped from the shipped bundle. */}
        {import.meta.env.DEV && (
        <div style={{ paddingTop: '1rem', borderTop: '1px solid #F1F5F9' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.65rem' }}>
            <span
              style={{
                fontSize: '11px',
                fontWeight: 800,
                textTransform: 'uppercase',
                letterSpacing: '0.05em',
                color: '#64748B',
                display: 'flex',
                alignItems: 'center',
                gap: '0.35rem'
              }}
            >
              <i className="fa-solid fa-bolt" style={{ color: '#DC2626' }}></i>
              <span>One-Tap Demo Credentials</span>
            </span>
            <span
              style={{
                fontSize: '9.5px',
                fontWeight: 700,
                color: '#DC2626',
                background: '#FEF2F2',
                padding: '2px 7px',
                borderRadius: '6px',
                border: '1px solid #FEE2E2'
              }}
            >
              3 Roles
            </span>
          </div>

          {/* 3-Column Demo Grid: Admin, Manager, Employee Only */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '0.5rem' }}>
            {/* 1. Admin */}
            <button
              type="button"
              id="demo-login-admin"
              disabled={isLoading}
              onClick={() => handleDemoLogin('9822000001', 'AdminTest@2026')}
              style={{
                padding: '0.65rem 0.55rem',
                borderRadius: '0.85rem',
                background: '#FFFFFF',
                border: '1.5px solid #FEE2E2',
                textAlign: 'left',
                cursor: 'pointer',
                color: '#0F172A',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                boxSizing: 'border-box',
                transition: 'all 0.2s ease',
                boxShadow: '0 2px 4px rgba(0,0,0,0.02)'
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.borderColor = '#DC2626';
                e.currentTarget.style.background = '#FEF2F2';
                e.currentTarget.style.transform = 'translateY(-1px)';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.borderColor = '#FEE2E2';
                e.currentTarget.style.background = '#FFFFFF';
                e.currentTarget.style.transform = 'translateY(0)';
              }}
            >
              <div>
                <span
                  style={{
                    fontSize: '9.5px',
                    fontWeight: 800,
                    fontFamily: 'monospace',
                    padding: '2px 6px',
                    borderRadius: '4px',
                    background: '#DC2626',
                    color: '#FFFFFF',
                    display: 'inline-block'
                  }}
                >
                  ADMIN
                </span>
                <strong style={{ fontSize: '0.78rem', fontWeight: 800, color: '#0F172A', display: 'block', marginTop: '5px', lineHeight: 1.2 }}>
                  Director
                </strong>
              </div>
              <span style={{ fontSize: '9.5px', color: '#64748B', fontFamily: 'monospace', display: 'block', marginTop: '6px' }}>
                9822000001
              </span>
            </button>

            {/* 2. Yash Honda Owner (Demo) */}
            <button
              type="button"
              id="demo-login-owner"
              disabled={isLoading}
              onClick={() => handleDemoLogin('9822000002', 'Password@1')}
              style={{
                padding: '0.65rem 0.55rem',
                borderRadius: '0.85rem',
                background: '#FFFFFF',
                border: '1.5px solid #FDE68A',
                textAlign: 'left',
                cursor: 'pointer',
                color: '#0F172A',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                boxSizing: 'border-box',
                transition: 'all 0.2s ease',
                boxShadow: '0 2px 4px rgba(0,0,0,0.02)'
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.borderColor = '#DC2626';
                e.currentTarget.style.background = '#FEF2F2';
                e.currentTarget.style.transform = 'translateY(-1px)';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.borderColor = '#FDE68A';
                e.currentTarget.style.background = '#FFFFFF';
                e.currentTarget.style.transform = 'translateY(0)';
              }}
            >
              <div>
                <span
                  style={{
                    fontSize: '9.5px',
                    fontWeight: 800,
                    fontFamily: 'monospace',
                    padding: '2px 6px',
                    borderRadius: '4px',
                    background: '#D97706',
                    color: '#FFFFFF',
                    display: 'inline-block'
                  }}
                >
                  OWNER
                </span>
                <strong style={{ fontSize: '0.78rem', fontWeight: 800, color: '#0F172A', display: 'block', marginTop: '5px', lineHeight: 1.2 }}>
                  Yash Honda
                </strong>
              </div>
              <span style={{ fontSize: '9.5px', color: '#64748B', fontFamily: 'monospace', display: 'block', marginTop: '6px' }}>
                9822000002
              </span>
            </button>

            {/* 3. Employee */}
            <button
              type="button"
              id="demo-login-staff"
              disabled={isLoading}
              onClick={() => handleDemoLogin('9822000004', 'EmployeeTest@2026')}
              style={{
                padding: '0.65rem 0.55rem',
                borderRadius: '0.85rem',
                background: '#FFFFFF',
                border: '1.5px solid #E2E8F0',
                textAlign: 'left',
                cursor: 'pointer',
                color: '#0F172A',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                boxSizing: 'border-box',
                transition: 'all 0.2s ease',
                boxShadow: '0 2px 4px rgba(0,0,0,0.02)'
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.borderColor = '#DC2626';
                e.currentTarget.style.background = '#FEF2F2';
                e.currentTarget.style.transform = 'translateY(-1px)';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.borderColor = '#E2E8F0';
                e.currentTarget.style.background = '#FFFFFF';
                e.currentTarget.style.transform = 'translateY(0)';
              }}
            >
              <div>
                <span
                  style={{
                    fontSize: '9.5px',
                    fontWeight: 800,
                    fontFamily: 'monospace',
                    padding: '2px 6px',
                    borderRadius: '4px',
                    background: '#F1F5F9',
                    color: '#334155',
                    border: '1px solid #CBD5E1',
                    display: 'inline-block'
                  }}
                >
                  EMPLOYEE
                </span>
                <strong style={{ fontSize: '0.78rem', fontWeight: 800, color: '#0F172A', display: 'block', marginTop: '5px', lineHeight: 1.2 }}>
                  Staff / Tech
                </strong>
              </div>
              <span style={{ fontSize: '9.5px', color: '#64748B', fontFamily: 'monospace', display: 'block', marginTop: '6px' }}>
                9822000004
              </span>
            </button>
          </div>
        </div>
        )}

        {/* Footer Security Badge */}
        <div style={{ marginTop: '1.15rem', textAlign: 'center', borderTop: '1px solid #F1F5F9', paddingTop: '0.8rem' }}>
          <span style={{ fontSize: '10px', color: '#94A3B8', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
            <i className="fa-solid fa-shield-halved" style={{ color: '#DC2626' }}></i>
            <span>Encrypted Session &bull; Yash Honda and Hairport Attendance System &bull; 2026</span>
          </span>
        </div>
      </div>
    </div>
  );
}
