'use client';
/**
 * MobileLogin — Fullscreen mobile-native login experience.
 *
 * Touch-optimized card, large inputs, accessible role selector, single-tap submit.
 */
import Link from 'next/link';
import GoogleSignInButton from '../../components/ui/GoogleSignInButton';
import { useRouter, useSearchParams } from 'next/navigation';
import React, { useState, useCallback, useEffect, useRef } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useAdminAuth } from '../../admin/AdminAuthContext';
import { useStaffAuth } from '../../staff/StaffAuthContext';
import { useMaintenance } from '../../context/MaintenanceContext';
import { Ico } from '../../components/common/DashboardIcons';
import { EMAIL_REGEX } from '../../utils/validation';
import PortalMaintenanceBanner from '../../components/common/PortalMaintenanceBanner';
const dentzyLogo = '/dentzy-logo-v2.png';
import './MobileLogin.css';

const ROLE_TABS = [
  { id: 'dentist', label: 'Dentist', renderIcon: () => Ico.user(14, 2) },
  { id: 'admin', label: 'Admin', renderIcon: () => Ico.shield(14, 2) },
  { id: 'staff', label: 'Staff', renderIcon: () => Ico.labOrder(14, 2) },
];

const ROLE_META = {
  dentist: {
    title: 'Dentzy | Dentist Login',
    heading: 'Welcome Back',
    subtitle: 'Sign in to your dental lab portal',
  },
  admin: {
    title: 'Dentzy | Admin Access',
    heading: 'Admin Access',
    subtitle: 'Restricted — authorized personnel only',
  },
  staff: {
    title: 'Dentzy | Staff Portal',
    heading: 'Staff Portal',
    subtitle: 'Lab staff access — credentials from admin',
  },
};

const PasswordVisibilityToggle = ({ visible, onToggle }) => (
  <button
    type="button"
    className="m-pw-toggle"
    onMouseDown={(e) => e.preventDefault()}
    onClick={(e) => {
      e.preventDefault();
      onToggle();
    }}
    aria-label={visible ? 'Hide password' : 'Show password'}
    aria-pressed={visible}
  >
    {Ico.eye(18, visible)}
  </button>
);

const MobileLogin = () => {
  const router         = useRouter();
  const searchParams = useSearchParams();
  const { login }      = useAuth();
  const { adminLogin } = useAdminAuth();
  const { staffLogin, staffGoogleLogin } = useStaffAuth();
  const { maintenance, isDentistBlocked, isStaffBlocked, checkStatus, checking } = useMaintenance();

  const initialRole = searchParams?.get('role') || 'dentist';
  const [activeRole, setActiveRole] = useState(
    initialRole === 'admin' ? 'admin' : initialRole === 'staff' ? 'staff' : 'dentist'
  );

  const [dentistForm, setDentistForm] = useState({ email: '', password: '' });
  const [adminForm, setAdminForm]     = useState({ username: '', password: '' });
  const [staffForm, setStaffForm]     = useState({ username: '', password: '' });
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe]     = useState(false);
  const [error, setError]               = useState('');
  const [errorAction, setErrorAction]   = useState(null);
  const [loading, setLoading]           = useState(false);
  const tabRefs = useRef([]);

  const isDentist = activeRole === 'dentist';
  const isAdmin = activeRole === 'admin';
  const isStaff = activeRole === 'staff';
  const hasGoogleClient = Boolean(process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID);

  useEffect(() => {
    document.title = ROLE_META[activeRole].title;
  }, [activeRole]);

  const handleRoleSwitch = (role) => {
    if (role === activeRole) return;
    setActiveRole(role);
    setError('');
    setErrorAction(null);
    setShowPassword(false);
  };

  const handleRoleKeyDown = (e, idx) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const nextIdx = e.key === 'ArrowRight'
      ? (idx + 1) % ROLE_TABS.length
      : (idx - 1 + ROLE_TABS.length) % ROLE_TABS.length;
    handleRoleSwitch(ROLE_TABS[nextIdx].id);
    tabRefs.current[nextIdx]?.focus();
  };

  const handleStaffGoogleCredential = useCallback(async (credential) => {
    setError('');
    setErrorAction(null);
    await staffGoogleLogin(credential);
    localStorage.removeItem('dentzy_user');
    localStorage.removeItem('dentzy_admin_info');
    router.push('/staff/dashboard');
  }, [staffGoogleLogin, router]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setErrorAction(null);

    if (isDentist && isDentistBlocked) {
      setError('Dentzy Clinical Portal is undergoing scheduled maintenance. Your patient files and orders are completely safe.');
      return;
    }
    if (isStaff && isStaffBlocked) {
      setError('Dentzy Lab Operations Portal is undergoing scheduled maintenance.');
      return;
    }

    if (isDentist) {
      const cleanEmail = dentistForm.email.trim();
      if (!cleanEmail || !dentistForm.password) {
        setError('Please fill in all fields.');
        return;
      }
      if (!EMAIL_REGEX.test(cleanEmail)) {
        setError('Please enter a valid email address.');
        return;
      }
      setLoading(true);
      try {
        await login(cleanEmail, dentistForm.password, rememberMe);
        router.push('/dashboard');
      } catch (err) {
        setError(err.message);
        setErrorAction(err.action || null);
      } finally { setLoading(false); }
    } else if (isAdmin) {
      if (!adminForm.username.trim() || !adminForm.password) {
        setError('Please enter both username and password.');
        return;
      }
      setLoading(true);
      try {
        await adminLogin(adminForm.username, adminForm.password);
        localStorage.removeItem('dentzy_user');
        router.push('/admin/dashboard');
      } catch (err) {
        setError(err.message);
      } finally { setLoading(false); }
    } else if (isStaff) {
      if (!staffForm.username.trim() || !staffForm.password) {
        setError('Please enter both username and password.');
        return;
      }
      setLoading(true);
      try {
        await staffLogin(staffForm.username, staffForm.password);
        localStorage.removeItem('dentzy_user');
        localStorage.removeItem('dentzy_admin_info');
        router.push('/staff/dashboard');
      } catch (err) {
        setError(err.message);
      } finally { setLoading(false); }
    }
  };

  return (
    <div className="m-auth-page">
      {/* Back Arrow Button */}
      <button
        type="button"
        className="m-auth-back-btn"
        onClick={() => router.push('/')}
        aria-label="Back to home"
        title="Back"
      >
        {Ico.arrowLeft(20, 2.2)}
      </button>

      {/* Logo */}
      <Link
        href="/"
        className="m-auth-logo"
        aria-label="Go to Dentzy home page"
        title="Back to Home"
      >
        <img src={dentzyLogo} alt="Dentzy" />
      </Link>

      <div className="m-auth-card">
        {/* Role Switcher */}
        <div className="m-role-switcher" role="tablist" aria-label="Login role">
          {ROLE_TABS.map((tab, idx) => {
            const selected = activeRole === tab.id;
            return (
              <button
                key={tab.id}
                ref={(el) => { tabRefs.current[idx] = el; }}
                id={`m-role-tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-controls="m-login-tabpanel"
                tabIndex={selected ? 0 : -1}
                className={`m-role-tab ${selected ? 'm-role-tab--active' : ''}`}
                onClick={() => handleRoleSwitch(tab.id)}
                onKeyDown={(e) => handleRoleKeyDown(e, idx)}
              >
                {tab.renderIcon()}
                {' '}{tab.label}
              </button>
            );
          })}
        </div>

        <div
          id="m-login-tabpanel"
          role="tabpanel"
          aria-labelledby={`m-role-tab-${activeRole}`}
        >
          <h1 className="m-auth-title">{ROLE_META[activeRole].heading}</h1>
          <p className="m-auth-subtitle">{ROLE_META[activeRole].subtitle}</p>

          {isDentist && isDentistBlocked && (
            <PortalMaintenanceBanner
              title="Scheduled Clinical Portal Maintenance"
              message={maintenance.customMessage || 'We are upgrading our ceramic CAD/CAM milling server to serve your clinic faster.'}
              expectedBack={maintenance.estimatedTime || 'Expected back online: Today at 6:00 PM IST'}
              onRetry={checkStatus}
              checking={checking}
              showEmergencyContact={maintenance.showEmergencyContact !== false}
              variant="mobile"
            />
          )}

          {isStaff && isStaffBlocked && (
            <PortalMaintenanceBanner
              title="Lab Operations Portal Maintenance"
              message={maintenance.customMessage || 'Lab operations system is undergoing maintenance.'}
              expectedBack={maintenance.estimatedTime || 'Expected back online: Today at 6:00 PM IST'}
              onRetry={checkStatus}
              checking={checking}
              showEmergencyContact={false}
              variant="mobile"
            />
          )}

          {error && (
            <div className="m-auth-error" role="alert">
              {error}
              {errorAction && (
                <button
                  type="button"
                  className="m-auth-error-action"
                  onClick={() => {
                    if (errorAction.type === 'link') router.push(errorAction.to);
                  }}
                >
                  {errorAction.label}
                </button>
              )}
            </div>
          )}

          <form onSubmit={handleSubmit} noValidate>
            {isDentist ? (
              <>
                <div className="m-auth-input-group">
                  <label htmlFor="m-login-email">Email</label>
                  <input
                    id="m-login-email"
                    type="email"
                    inputMode="email"
                    value={dentistForm.email}
                    onChange={(e) => { setDentistForm({ ...dentistForm, email: e.target.value }); setError(''); }}
                    placeholder="your@email.com"
                    autoComplete="email"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                  />
                </div>
                <div className="m-auth-input-group">
                  <label htmlFor="m-login-password">Password</label>
                  <div className="m-auth-pw-wrap">
                    <input
                      id="m-login-password"
                      type={showPassword ? 'text' : 'password'}
                      value={dentistForm.password}
                      onChange={(e) => { setDentistForm({ ...dentistForm, password: e.target.value }); setError(''); }}
                      placeholder="Enter password"
                      autoComplete="current-password"
                      autoCapitalize="none"
                      spellCheck={false}
                    />
                    <PasswordVisibilityToggle visible={showPassword} onToggle={() => setShowPassword((v) => !v)} />
                  </div>
                </div>
              </>
            ) : isAdmin ? (
              <>
                <div className="m-auth-input-group">
                  <label htmlFor="m-login-admin-username">Username</label>
                  <input
                    id="m-login-admin-username"
                    type="text"
                    value={adminForm.username}
                    onChange={(e) => { setAdminForm({ ...adminForm, username: e.target.value }); setError(''); }}
                    placeholder="Admin username"
                    autoComplete="username"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                  />
                </div>
                <div className="m-auth-input-group">
                  <label htmlFor="m-login-admin-password">Password</label>
                  <div className="m-auth-pw-wrap">
                    <input
                      id="m-login-admin-password"
                      type={showPassword ? 'text' : 'password'}
                      value={adminForm.password}
                      onChange={(e) => { setAdminForm({ ...adminForm, password: e.target.value }); setError(''); }}
                      placeholder="Enter password"
                      autoComplete="current-password"
                      autoCapitalize="none"
                      spellCheck={false}
                    />
                    <PasswordVisibilityToggle visible={showPassword} onToggle={() => setShowPassword((v) => !v)} />
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="m-auth-input-group">
                  <label htmlFor="m-login-staff-username">Staff Username</label>
                  <input
                    id="m-login-staff-username"
                    type="text"
                    value={staffForm.username}
                    onChange={(e) => { setStaffForm({ ...staffForm, username: e.target.value }); setError(''); }}
                    placeholder="Staff username"
                    autoComplete="username"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                  />
                </div>
                <div className="m-auth-input-group">
                  <label htmlFor="m-login-staff-password">Password</label>
                  <div className="m-auth-pw-wrap">
                    <input
                      id="m-login-staff-password"
                      type={showPassword ? 'text' : 'password'}
                      value={staffForm.password}
                      onChange={(e) => { setStaffForm({ ...staffForm, password: e.target.value }); setError(''); }}
                      placeholder="Enter password"
                      autoComplete="current-password"
                      autoCapitalize="none"
                      spellCheck={false}
                    />
                    <PasswordVisibilityToggle visible={showPassword} onToggle={() => setShowPassword((v) => !v)} />
                  </div>
                </div>
              </>
            )}

            {isDentist && (
              <label className="m-auth-remember" htmlFor="m-login-remember">
                <input
                  type="checkbox"
                  id="m-login-remember"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                />
                Remember me
              </label>
            )}

            <button type="submit" className="m-auth-submit" disabled={loading}>
              {loading ? 'Signing in…' : 'Sign In'}
            </button>
          </form>

          {isDentist && hasGoogleClient && (
            <>
              <div className="m-auth-divider">
                <span>or</span>
              </div>
              <GoogleSignInButton
                key="dentist-google-signin"
                mode="signin"
                onError={(msg, err) => {
                  setError(msg);
                  if (err?.action === 'REGISTER' || err?.data?.error === 'ACCOUNT_NOT_REGISTERED') {
                    setErrorAction({ type: 'link', to: '/register', label: 'Register here' });
                  }
                }}
                onPending={() => setError('Your registration is submitted and awaiting admin approval.')}
              />
            </>
          )}

          {isStaff && !isStaffBlocked && hasGoogleClient && (
            <>
              <div className="m-auth-divider">
                <span>or</span>
              </div>
              <GoogleSignInButton
                key="staff-google-signin"
                mode="signin"
                onCredential={handleStaffGoogleCredential}
                onError={(msg) => {
                  setError(msg);
                  setErrorAction(null);
                }}
              />
            </>
          )}

          {isDentist && (
            <div className="m-auth-links">
              <Link href="/forgot-password" className="m-auth-link">Forgot password?</Link>
              <Link href="/register" className="m-auth-link">Create account</Link>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default MobileLogin;
