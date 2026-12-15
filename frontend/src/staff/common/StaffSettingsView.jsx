'use client';

import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useStaffAuth } from '../StaffAuthContext';
import { useToast } from '../../context/ToastContext';
import { Icons as Ico } from '../../components/common/DashboardIcons';
import TwentyFirstNavCard from '../../components/ui/twentyfirst-nav-card';
import { DentzyCard, DentzyStatusPill } from '../../components/common/DentzyCard';
import SubViewHeader from '../../components/common/SubViewHeader';
import ChangePasswordCard from '../../components/common/ChangePasswordCard';
import { safeShowPicker } from '../../utils/appleCompat';
import '../StaffDashboard.css';

/**
 * StaffSettingsView — Unified Profile Details + nested Settings screen for all 8 non-executive staff roles.
 *
 * Landing (subView === null): Identity + Locked & Editable Contact Details + Settings card + Logout.
 * Sub-view 'settings': Security & Password form (zero self-deletion).
 */
export default function StaffSettingsView({ resetTick = 0 }) {
  const router = useRouter();
  const { staff, staffLogout, updateStaffState, authFetch, STAFF_API } = useStaffAuth();
  const { showToast } = useToast();

  const apiBase = STAFF_API || '/api/staff';

  // Sub-view navigation: null (Profile Details + Settings) | 'settings'
  const [subView, setSubView] = useState(null);
  useEffect(() => {
    setSubView(null);
  }, [resetTick]);

  // ── Profile State ─────────────────────────────────────────────────────────
  const [profileForm, setProfileForm] = useState({
    displayName: '',
    email: '',
    phone: '',
    dob: '',
  });
  const [profileSaving, setProfileSaving] = useState(false);
  const [emailOtpToken, setEmailOtpToken] = useState('');
  const [emailOtp, setEmailOtp] = useState('');
  const [sendingOtp, setSendingOtp] = useState(false);
  const [verifyingOtp, setVerifyingOtp] = useState(false);

  useEffect(() => {
    if (staff) {
      setProfileForm({
        displayName: staff.displayName || '',
        email: staff.email || '',
        phone: staff.phone || '',
        dob: staff.dob ? (staff.dob.length >= 10 ? staff.dob.slice(0, 10) : staff.dob) : '',
      });
      setEmailOtpToken('');
      setEmailOtp('');
    }
  }, [staff]);

  const currentEmail = (staff?.email || '').trim().toLowerCase();
  const pendingEmail = (profileForm.email || '').trim().toLowerCase();
  const emailChanged = pendingEmail !== currentEmail;

  // ── Password State ────────────────────────────────────────────────────────
  const [pwForm, setPwForm] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
  });
  const [pwSaving, setPwSaving] = useState(false);
  const [showPw, setShowPw] = useState({
    current: false,
    new: false,
    confirm: false,
  });

  // ── Logout State ──────────────────────────────────────────────────────────
  const [loggingOut, setLoggingOut] = useState(false);

  // ── Initials ──────────────────────────────────────────────────────────────
  const initials = ((staff?.displayName || staff?.username || 'S').match(/\b\w/g) || ['S'])
    .slice(0, 2)
    .join('')
    .toUpperCase();

  // ── Email OTP Verification Handlers ───────────────────────────────────────
  const handleSendEmailOtp = async () => {
    if (!pendingEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(pendingEmail)) {
      showToast('Please enter a valid email address first.', 'error');
      return;
    }
    setSendingOtp(true);
    try {
      const res = await authFetch(`${apiBase}/profile/email-otp`, {
        method: 'POST',
        body: JSON.stringify({ email: pendingEmail }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.otpToken) {
        setEmailOtpToken(data.otpToken);
        setEmailOtp('');
        showToast(data.message || `Verification code sent to ${pendingEmail}.`, 'success');
      } else {
        showToast(data.message || 'Failed to send verification code.', 'error');
      }
    } catch {
      showToast('Network error while sending verification code.', 'error');
    } finally {
      setSendingOtp(false);
    }
  };

  const handleVerifyEmail = async () => {
    const cleanOtp = emailOtp.trim();
    if (!/^\d{6}$/.test(cleanOtp)) {
      showToast('Please enter the 6-digit verification code.', 'error');
      return;
    }
    if (!emailOtpToken) {
      showToast('Verification session expired. Please request a new code.', 'error');
      return;
    }
    setVerifyingOtp(true);
    try {
      const res = await authFetch(`${apiBase}/profile/verify-email`, {
        method: 'POST',
        body: JSON.stringify({
          email: pendingEmail,
          otp: cleanOtp,
          otpToken: emailOtpToken,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setEmailOtpToken('');
        setEmailOtp('');
        if (data.staff) {
          updateStaffState?.(data.staff);
        }
        setProfileForm((p) => ({ ...p, email: data.staff?.email || pendingEmail }));
        showToast(data.message || 'Email verified and updated successfully.', 'success');
      } else {
        showToast(data.message || 'Failed to verify email code.', 'error');
      }
    } catch {
      showToast('Network error while verifying email.', 'error');
    } finally {
      setVerifyingOtp(false);
    }
  };

  const handleCancelEmailChange = () => {
    setProfileForm((p) => ({ ...p, email: staff?.email || '' }));
    setEmailOtpToken('');
    setEmailOtp('');
  };

  // ── Profile Save Handler ──────────────────────────────────────────────────
  const handleProfileSave = async (e) => {
    e.preventDefault();
    if (!profileForm.displayName.trim()) {
      showToast('Full Name is required.', 'error');
      return;
    }
    if (emailChanged) {
      showToast(
        pendingEmail
          ? 'Please verify your new email with a verification code first, or cancel to revert before saving.'
          : 'Please enter and verify a new email address, or keep your saved email before saving.',
        'error'
      );
      return;
    }

    setProfileSaving(true);
    try {
      const res = await authFetch(`${apiBase}/profile`, {
        method: 'PUT',
        body: JSON.stringify({
          displayName: profileForm.displayName.trim(),
          phone: profileForm.phone.trim(),
          dob: profileForm.dob || '',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        if (data.staff) {
          updateStaffState?.(data.staff);
        }
        showToast(data.message || 'Profile updated successfully.', 'success');
      } else {
        showToast(data.message || 'Failed to update profile.', 'error');
      }
    } catch {
      showToast('Network error while saving profile.', 'error');
    } finally {
      setProfileSaving(false);
    }
  };

  // ── Password Change Handler ───────────────────────────────────────────────
  const handlePasswordChange = async (submittedForm, e) => {
    e?.preventDefault?.();
    const targetForm =
      submittedForm && typeof submittedForm === 'object' && 'currentPassword' in submittedForm
        ? submittedForm
        : pwForm;

    if (!targetForm.currentPassword) {
      showToast('Current password is required.', 'error');
      return;
    }
    if (!targetForm.newPassword) {
      showToast('New password is required.', 'error');
      return;
    }
    if (targetForm.newPassword.length < 8) {
      showToast('New password must be at least 8 characters.', 'error');
      return;
    }
    if (targetForm.newPassword !== targetForm.confirmPassword) {
      showToast('New passwords do not match.', 'error');
      return;
    }

    setPwSaving(true);
    try {
      const res = await authFetch(`${apiBase}/change-password`, {
        method: 'PUT',
        body: JSON.stringify({
          currentPassword: targetForm.currentPassword,
          newPassword: targetForm.newPassword,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        showToast(data.message || 'Password updated successfully.', 'success');
        setPwForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
      } else {
        showToast(data.message || 'Failed to update password.', 'error');
      }
    } catch {
      showToast('Network error while updating password.', 'error');
    } finally {
      setPwSaving(false);
    }
  };

  // ── Logout Handler ────────────────────────────────────────────────────────
  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await staffLogout();
    } catch {
      // ignore
    } finally {
      router.push('/login?role=staff');
    }
  };

  return (
    <div className="sd-settings-wrapper" style={{ maxWidth: '680px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '16px', paddingBottom: '32px' }}>

      {/* ── LANDING: Staff Profile Details + Settings + Logout ───────────── */}
      {subView === null && (
        <>
          <h2 style={{ fontSize: '1.25rem', fontWeight: 800, color: '#1a3028', margin: 0 }}>My Profile</h2>
          <DentzyCard className="sd-settings-card">
        
        {/* Header with Avatar & Details */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '16px', paddingBottom: '20px', borderBottom: '1px solid #f0f5f2' }}>
          <div className="dz-avatar dz-avatar--lg">
            {initials}
          </div>
          <div style={{ minWidth: 0, flex: 1 }}>
            <h3 style={{ fontSize: '1.125rem', fontWeight: 700, color: '#1a3028', margin: 0, lineHeight: 1.3 }}>
              {staff?.displayName || staff?.username || 'Staff Member'}
            </h3>
            <p style={{ fontSize: '0.85rem', color: '#6b7280', margin: '2px 0 0 0' }}>
              {staff?.email || staff?.username ? `@${staff.username}` : 'Dentzy Staff Portal'}
            </p>
          </div>
        </div>

        {/* Read-only Locked Fields */}
        <div style={{ marginTop: '20px' }}>
          <div style={{ fontSize: '0.78rem', fontWeight: 700, color: '#4a7060', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '10px' }}>
            Administrative Identity (Locked)
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
              gap: '12px',
              background: '#f8faf9',
              padding: '14px 16px',
              borderRadius: '12px',
              border: '1px solid #e6f0eb',
            }}
          >
            {/* Employee ID */}
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '5px', fontSize: '0.75rem', fontWeight: 600, color: '#4a7060' }}>
                <span style={{ color: '#1e5038', display: 'inline-flex' }}>{Ico.lock(12)}</span>
                <span>Employee ID</span>
              </div>
              <div style={{ fontSize: '0.92rem', fontWeight: 700, color: '#1a3028', marginTop: '4px', letterSpacing: '0.04em' }}>
                #{staff?.employeeId || '—'}
              </div>
            </div>

            {/* Username */}
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '5px', fontSize: '0.75rem', fontWeight: 600, color: '#4a7060' }}>
                <span style={{ color: '#1e5038', display: 'inline-flex' }}>{Ico.lock(12)}</span>
                <span>Username</span>
              </div>
              <div style={{ fontSize: '0.92rem', fontWeight: 700, color: '#1a3028', marginTop: '4px' }}>
                @{staff?.username || '—'}
              </div>
            </div>

            {/* Designation */}
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '5px', fontSize: '0.75rem', fontWeight: 600, color: '#4a7060' }}>
                <span style={{ color: '#1e5038', display: 'inline-flex' }}>{Ico.lock(12)}</span>
                <span>Designation</span>
              </div>
              <div style={{ marginTop: '4px' }}>
                <DentzyStatusPill type="orders" label={staff?.designation || '—'} />
              </div>
            </div>
          </div>
        </div>

        {/* Editable Profile Form */}
        <form onSubmit={handleProfileSave} style={{ marginTop: '22px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div style={{ fontSize: '0.78rem', fontWeight: 700, color: '#4a7060', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
            Editable Contact & Personal Details
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '14px' }}>
            {/* Display Name */}
            <div className="sd-field" style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <label htmlFor="staff-profile-name" style={{ fontSize: '0.82rem', fontWeight: 600, color: '#1e2824' }}>Full Name</label>
              <input
                id="staff-profile-name"
                type="text"
                value={profileForm.displayName}
                onChange={(e) => setProfileForm((p) => ({ ...p, displayName: e.target.value }))}
                placeholder="Full Name"
                maxLength={80}
                required
                style={{
                  height: '44px',
                  minHeight: '44px',
                  borderRadius: '10px',
                  border: '1px solid #d2ded7',
                  padding: '0 12px',
                  fontSize: '1rem',
                  outline: 'none',
                  background: '#fff',
                }}
              />
            </div>

            {/* Email */}
            <div className="sd-field" style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <label htmlFor="staff-profile-email" style={{ fontSize: '0.82rem', fontWeight: 600, color: '#1e2824' }}>Email Address</label>
              <input
                id="staff-profile-email"
                type="email"
                value={profileForm.email}
                onChange={(e) => {
                  const nextEmail = e.target.value;
                  setProfileForm((p) => ({ ...p, email: nextEmail }));
                  if (emailOtpToken || emailOtp) {
                    setEmailOtpToken('');
                    setEmailOtp('');
                  }
                }}
                placeholder="staff@dentzy.in"
                style={{
                  height: '44px',
                  minHeight: '44px',
                  borderRadius: '10px',
                  border: '1px solid #d2ded7',
                  padding: '0 12px',
                  fontSize: '1rem',
                  outline: 'none',
                  background: '#fff',
                }}
              />
            </div>

            {/* Inline OTP Verification Panel when Email Changes */}
            {emailChanged && pendingEmail && (
              <div
                style={{
                  gridColumn: '1 / -1',
                  background: '#f0f7f3',
                  border: '1px solid #e2ece6',
                  borderRadius: '12px',
                  padding: '14px 16px',
                  boxShadow: '0 4px 20px -2px rgba(0, 0, 0, 0.05)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '12px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px' }}>
                  <span style={{ color: '#1e5038', display: 'inline-flex', marginTop: '2px', flexShrink: 0 }}>
                    {Ico.mail(16)}
                  </span>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontSize: '0.86rem', fontWeight: 700, color: '#1a3028' }}>
                      {emailOtpToken ? 'Enter Verification Code' : 'Verify New Email Address'}
                    </div>
                    <div style={{ fontSize: '0.8rem', color: '#4a7060', marginTop: '2px', overflowWrap: 'anywhere' }}>
                      {emailOtpToken
                        ? `Enter the 6-digit code sent to ${pendingEmail} to save your new email.`
                        : `We will send a 6-digit verification code to ${pendingEmail} before updating your email.`}
                    </div>
                  </div>
                </div>

                {!emailOtpToken ? (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
                    <button
                      type="button"
                      onClick={handleSendEmailOtp}
                      disabled={sendingOtp}
                      style={{
                        background: '#1e5038',
                        color: '#fff',
                        border: 'none',
                        borderRadius: '10px',
                        padding: '0 16px',
                        minHeight: '44px',
                        fontSize: '0.84rem',
                        fontWeight: 600,
                        cursor: sendingOtp ? 'not-allowed' : 'pointer',
                        opacity: sendingOtp ? 0.7 : 1,
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '6px',
                      }}
                    >
                      {Ico.shield(15)}
                      <span>{sendingOtp ? 'Sending Code...' : 'Send Verification Code'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleCancelEmailChange}
                      disabled={sendingOtp}
                      style={{
                        background: '#fff',
                        color: '#4a7060',
                        border: '1px solid #e2ece6',
                        borderRadius: '10px',
                        padding: '0 14px',
                        minHeight: '44px',
                        fontSize: '0.84rem',
                        fontWeight: 600,
                        cursor: sendingOtp ? 'not-allowed' : 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '6px',
                      }}
                    >
                      {Ico.x(14)}
                      <span>Cancel</span>
                    </button>
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
                    <label htmlFor="staff-profile-otp" className="sr-only">Email verification code</label>
                    <input
                      id="staff-profile-otp"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      value={emailOtp}
                      onChange={(e) => setEmailOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          if (!verifyingOtp && emailOtp.trim().length === 6) {
                            handleVerifyEmail();
                          }
                        }
                      }}
                      placeholder="6-digit code"
                      aria-label="Email verification code"
                      style={{
                        flex: '1 1 130px',
                        minWidth: '120px',
                        maxWidth: '200px',
                        minHeight: '44px',
                        height: '44px',
                        borderRadius: '10px',
                        border: '1px solid #d2ded7',
                        padding: '0 12px',
                        fontSize: '1rem',
                        fontWeight: 700,
                        letterSpacing: '0.16em',
                        color: '#1a3028',
                        background: '#fff',
                        outline: 'none',
                        boxSizing: 'border-box',
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    />
                    <button
                      type="button"
                      onClick={handleVerifyEmail}
                      disabled={verifyingOtp || sendingOtp}
                      style={{
                        background: '#1e5038',
                        color: '#fff',
                        border: 'none',
                        borderRadius: '10px',
                        padding: '0 16px',
                        minHeight: '44px',
                        fontSize: '0.84rem',
                        fontWeight: 600,
                        cursor: (verifyingOtp || sendingOtp) ? 'not-allowed' : 'pointer',
                        opacity: (verifyingOtp || sendingOtp) ? 0.7 : 1,
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '6px',
                      }}
                    >
                      {Ico.check(14)}
                      <span>{verifyingOtp ? 'Verifying...' : 'Verify & Save Email'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleSendEmailOtp}
                      disabled={sendingOtp || verifyingOtp}
                      style={{
                        background: '#e8f5ee',
                        color: '#1e5038',
                        border: '1px solid #e2ece6',
                        borderRadius: '10px',
                        padding: '0 14px',
                        minHeight: '44px',
                        fontSize: '0.84rem',
                        fontWeight: 600,
                        cursor: (sendingOtp || verifyingOtp) ? 'not-allowed' : 'pointer',
                        opacity: (sendingOtp || verifyingOtp) ? 0.7 : 1,
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '6px',
                      }}
                    >
                      {Ico.refresh(14)}
                      <span>{sendingOtp ? 'Sending...' : 'Resend'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleCancelEmailChange}
                      disabled={sendingOtp || verifyingOtp}
                      style={{
                        background: '#fff',
                        color: '#4a7060',
                        border: '1px solid #e2ece6',
                        borderRadius: '10px',
                        padding: '0 14px',
                        minHeight: '44px',
                        fontSize: '0.84rem',
                        fontWeight: 600,
                        cursor: (sendingOtp || verifyingOtp) ? 'not-allowed' : 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '6px',
                      }}
                    >
                      {Ico.x(14)}
                      <span>Cancel</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Phone */}
            <div className="sd-field" style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <label htmlFor="staff-profile-phone" style={{ fontSize: '0.82rem', fontWeight: 600, color: '#1e2824' }}>Phone Number</label>
              <input
                id="staff-profile-phone"
                type="tel"
                value={profileForm.phone}
                onChange={(e) => setProfileForm((p) => ({ ...p, phone: e.target.value }))}
                placeholder="+91 98765 43210"
                maxLength={20}
                style={{
                  height: '44px',
                  minHeight: '44px',
                  borderRadius: '10px',
                  border: '1px solid #d2ded7',
                  padding: '0 12px',
                  fontSize: '1rem',
                  outline: 'none',
                  background: '#fff',
                }}
              />
            </div>

            {/* DOB */}
            <div className="sd-field" style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <label htmlFor="staff-profile-dob" style={{ fontSize: '0.82rem', fontWeight: 600, color: '#1e2824' }}>Date of Birth</label>
              <input
                id="staff-profile-dob"
                type="date"
                value={profileForm.dob}
                onChange={(e) => setProfileForm((p) => ({ ...p, dob: e.target.value }))}
                max={new Date().toISOString().split('T')[0]}
                onClick={safeShowPicker}
                style={{
                  height: '44px',
                  minHeight: '44px',
                  borderRadius: '10px',
                  border: '1px solid #d2ded7',
                  padding: '0 12px',
                  fontSize: '1rem',
                  outline: 'none',
                  background: '#fff',
                  cursor: 'pointer',
                }}
              />
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '6px' }}>
            <button
              type="submit"
              disabled={profileSaving}
              style={{
                background: '#1e5038',
                color: '#fff',
                border: 'none',
                borderRadius: '10px',
                padding: '10px 22px',
                minHeight: '44px',
                fontSize: '0.88rem',
                fontWeight: 600,
                cursor: profileSaving ? 'not-allowed' : 'pointer',
                opacity: profileSaving ? 0.7 : 1,
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                transition: 'background 0.2s',
              }}
            >
              {profileSaving ? 'Saving Changes...' : 'Save Changes'}
            </button>
          </div>
        </form>
      </DentzyCard>

          <TwentyFirstNavCard
            label="Settings"
            desc="Change your staff portal password and account security"
            icon={Ico.settings(20)}
            onClick={() => setSubView('settings')}
          />

          <button
            type="button"
            onClick={handleLogout}
            disabled={loggingOut}
            style={{
              marginTop: '4px',
              background: '#fef2f2',
              color: '#dc2626',
              border: '1px solid #fecaca',
              borderRadius: '14px',
              padding: '12px 18px',
              fontSize: '0.88rem',
              fontWeight: 700,
              cursor: loggingOut ? 'not-allowed' : 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '8px',
              minHeight: '46px',
              width: '100%',
            }}
          >
            {Ico.logout(16)}
            <span>{loggingOut ? 'Logging out...' : 'Log Out of Staff Portal'}</span>
          </button>
        </>
      )}

      {/* ── SUB-VIEW 2: Settings (Security & Password) ───────────────────── */}
      {subView === 'settings' && (
        <>
          <SubViewHeader
            title="Settings"
            subtitle="My Profile / Security & Password"
            onBack={() => setSubView(null)}
            backLabel="Back to Profile"
            style={{ marginBottom: 0 }}
          />
          <ChangePasswordCard
            className="sd-settings-card"
            title="Security & Password"
            subtitle="Update your account password. Must be at least 8 characters with uppercase, lowercase, number, and symbol."
            pwForm={pwForm}
            onFormChange={(field, value) => setPwForm((p) => ({ ...p, [field]: value }))}
            showPwState={showPw}
            onToggleShowPw={(key) => setShowPw((p) => ({ ...p, [key]: !p[key] }))}
            onSubmit={handlePasswordChange}
            saving={pwSaving}
            submitLabel="Update Password"
            idPrefix="staff-pw"
          />
        </>
      )}

    </div>
  );
}
