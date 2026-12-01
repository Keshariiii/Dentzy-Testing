'use client';
import React, { useState, useEffect } from 'react';
import { getStaffUrl } from '../api/client';
import { Icons as Ico } from '../components/common/DashboardIcons';
import { DentzyCard, DentzyStatusPill } from '../components/common/DentzyCard';
import { safeShowPicker } from '../utils/appleCompat';

export default function ExecutiveAccountView({
  admin,
  staff,
  authFetch,
  staffLogout,
  adminLogout,
  router,
  showToast,
  updateStaffState,
  setAdmin,
}) {
  const currentStaff = staff || admin;
  const [form, setForm] = useState({
    displayName: currentStaff?.displayName || currentStaff?.name || '',
    email: currentStaff?.email || '',
    phone: currentStaff?.phone || '',
    dob: currentStaff?.dob ? (currentStaff.dob.length >= 10 ? currentStaff.dob.slice(0, 10) : currentStaff.dob) : '',
  });
  const [saving, setSaving] = useState(false);
  const [savedSuccess, setSavedSuccess] = useState(false);
  const [emailOtpToken, setEmailOtpToken] = useState('');
  const [emailOtp, setEmailOtp] = useState('');
  const [sendingOtp, setSendingOtp] = useState(false);
  const [verifyingOtp, setVerifyingOtp] = useState(false);

  useEffect(() => {
    const s = staff || admin;
    if (s) {
      setForm({
        displayName: s.displayName || s.name || '',
        email: s.email || '',
        phone: s.phone || '',
        dob: s.dob ? (s.dob.length >= 10 ? s.dob.slice(0, 10) : s.dob) : '',
      });
      setEmailOtpToken('');
      setEmailOtp('');
    }
  }, [staff, admin]);

  const currentEmail = (currentStaff?.email || '').trim().toLowerCase();
  const pendingEmail = (form.email || '').trim().toLowerCase();
  const emailChanged = pendingEmail !== currentEmail;

  const handleSendEmailOtp = async () => {
    if (!pendingEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(pendingEmail)) {
      showToast?.('Please enter a valid email address first.', 'error');
      return;
    }
    setSendingOtp(true);
    setSavedSuccess(false);
    try {
      const res = await authFetch(`${getStaffUrl()}/profile/email-otp`, {
        method: 'POST',
        body: JSON.stringify({ email: pendingEmail }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.otpToken) {
        setEmailOtpToken(data.otpToken);
        setEmailOtp('');
        showToast?.(data.message || `Verification code sent to ${pendingEmail}.`, 'success');
      } else {
        showToast?.(data.message || 'Failed to send verification code.', 'error');
      }
    } catch {
      showToast?.('Network error while sending verification code.', 'error');
    } finally {
      setSendingOtp(false);
    }
  };

  const handleVerifyEmail = async () => {
    const cleanOtp = emailOtp.trim();
    if (!/^\d{6}$/.test(cleanOtp)) {
      showToast?.('Please enter the 6-digit verification code.', 'error');
      return;
    }
    if (!emailOtpToken) {
      showToast?.('Verification session expired. Please request a new code.', 'error');
      return;
    }
    setVerifyingOtp(true);
    try {
      const res = await authFetch(`${getStaffUrl()}/profile/verify-email`, {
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
        if (updateStaffState && data.staff) updateStaffState(data.staff);
        if (setAdmin && data.staff) {
          setAdmin(prev => ({
            ...prev,
            ...data.staff,
            displayName: data.staff.displayName,
            email: data.staff.email,
            phone: data.staff.phone,
            dob: data.staff.dob,
            isExecutiveStaff: true,
          }));
        }
        setForm(f => ({ ...f, email: data.staff?.email || pendingEmail }));
        showToast?.(data.message || 'Email verified and updated successfully!', 'success');
      } else {
        showToast?.(data.message || 'Failed to verify email code.', 'error');
      }
    } catch {
      showToast?.('Network error while verifying email.', 'error');
    } finally {
      setVerifyingOtp(false);
    }
  };

  const handleCancelEmailChange = () => {
    setForm(f => ({ ...f, email: currentStaff?.email || '' }));
    setEmailOtpToken('');
    setEmailOtp('');
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (form.displayName.trim().length < 2) {
      showToast?.('Display Name must be at least 2 characters.', 'error');
      return;
    }
    if (emailChanged) {
      showToast?.(
        pendingEmail
          ? 'Please verify your new email with a verification code first, or cancel to revert before saving.'
          : 'Please enter and verify a new email address, or keep your saved email before saving.',
        'error'
      );
      return;
    }
    setSaving(true);
    setSavedSuccess(false);
    try {
      const res = await authFetch(`${getStaffUrl()}/profile`, {
        method: 'PUT',
        body: JSON.stringify({
          displayName: form.displayName.trim(),
          phone: form.phone.trim(),
          dob: form.dob || '',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        if (updateStaffState && data.staff) updateStaffState(data.staff);
        if (setAdmin && data.staff) {
          setAdmin(prev => ({
            ...prev,
            ...data.staff,
            displayName: data.staff.displayName,
            email: data.staff.email,
            phone: data.staff.phone,
            dob: data.staff.dob,
            isExecutiveStaff: true,
          }));
        }
        showToast?.('Profile updated successfully!', 'success');
        setSavedSuccess(true);
      } else {
        showToast?.(data.message || 'Failed to update profile.', 'error');
      }
    } catch {
      showToast?.('Network error while updating profile.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleExecutiveLogout = async () => {
    try {
      if (staffLogout) await staffLogout();
    } catch {}
    try {
      if (adminLogout) await adminLogout();
    } catch {}
    router.push('/login?role=staff');
  };

  const employeeId = admin?.employeeId || staff?.employeeId || staff?.employee_id || '—';
  const username = admin?.username || staff?.username || 'admin';
  const designation = admin?.designation || staff?.designation || 'CEO';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', width: '100%' }}>
      {/* Profile Card */}
      <DentzyCard style={{ padding: '24px 20px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '20px', paddingBottom: '16px', borderBottom: '1px solid #eef3f0', flexWrap: 'wrap', gap: '10px' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <h3 style={{ margin: 0, fontWeight: 800, fontSize: '1.1rem', color: '#1a3028' }}>Executive Profile</h3>
              <DentzyStatusPill
                type="notice"
                label={designation}
                style={{ fontSize: '0.72rem', fontWeight: 800, padding: '2px 10px' }}
              />
            </div>
            <p style={{ margin: '4px 0 0', fontSize: '0.85rem', color: '#6b8a7a' }}>
              Staff member credentials and personal account details.
            </p>
          </div>
        </div>

        {/* Read-Only Locked Fields */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '14px', marginBottom: '20px' }}>
          <div style={{ background: '#f8faf9', border: '1px solid #e2ece6', borderRadius: '10px', padding: '12px 16px' }}>
            <span style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: '#6b8a7a', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              Employee ID (Locked)
            </span>
            <span style={{ display: 'block', marginTop: '4px', fontSize: '1rem', fontWeight: 700, color: '#1e5038', fontFamily: 'monospace' }}>
              #{employeeId}
            </span>
          </div>

          <div style={{ background: '#f8faf9', border: '1px solid #e2ece6', borderRadius: '10px', padding: '12px 16px' }}>
            <span style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: '#6b8a7a', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              Username (Locked)
            </span>
            <span style={{ display: 'block', marginTop: '4px', fontSize: '1rem', fontWeight: 700, color: '#1e5038', fontFamily: 'monospace' }}>
              @{username}
            </span>
          </div>
        </div>

        {/* Editable Fields Form */}
        <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '14px' }}>
            <div>
              <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, color: '#2d3748', marginBottom: '6px' }}>
                Display Name *
              </label>
              <input
                type="text"
                value={form.displayName}
                onChange={e => setForm(f => ({ ...f, displayName: e.target.value }))}
                placeholder="Your Full Name"
                required
                style={{
                  width: '100%',
                  minHeight: '44px',
                  padding: '9px 12px',
                  borderRadius: '8px',
                  border: '1px solid #c5ddd3',
                  fontSize: '0.88rem',
                  color: '#1a3028',
                  background: '#fff',
                  boxSizing: 'border-box',
                }}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, color: '#2d3748', marginBottom: '6px' }}>
                Email Address
              </label>
              <input
                type="email"
                value={form.email}
                onChange={e => {
                  const nextEmail = e.target.value;
                  setForm(f => ({ ...f, email: nextEmail }));
                  if (emailOtpToken || emailOtp) {
                    setEmailOtpToken('');
                    setEmailOtp('');
                  }
                }}
                placeholder="staff@dentzy.in"
                style={{
                  width: '100%',
                  minHeight: '44px',
                  padding: '9px 12px',
                  borderRadius: '8px',
                  border: '1px solid #c5ddd3',
                  fontSize: '0.88rem',
                  color: '#1a3028',
                  background: '#fff',
                  boxSizing: 'border-box',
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
                    <input
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      value={emailOtp}
                      onChange={e => setEmailOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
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
                        border: '1px solid #c5ddd3',
                        padding: '0 12px',
                        fontSize: '0.94rem',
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

            <div>
              <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, color: '#2d3748', marginBottom: '6px' }}>
                Phone Number
              </label>
              <input
                type="tel"
                value={form.phone}
                onChange={e => setForm(f => ({ ...f, phone: e.target.value }))}
                placeholder="Mobile number"
                style={{
                  width: '100%',
                  minHeight: '44px',
                  padding: '9px 12px',
                  borderRadius: '8px',
                  border: '1px solid #c5ddd3',
                  fontSize: '0.88rem',
                  color: '#1a3028',
                  background: '#fff',
                  boxSizing: 'border-box',
                }}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, color: '#2d3748', marginBottom: '6px' }}>
                Date of Birth
              </label>
              <input
                type="date"
                value={form.dob}
                onClick={safeShowPicker}
                onChange={e => setForm(f => ({ ...f, dob: e.target.value }))}
                max={new Date().toISOString().split('T')[0]}
                style={{
                  width: '100%',
                  minHeight: '44px',
                  padding: '9px 12px',
                  borderRadius: '8px',
                  border: '1px solid #c5ddd3',
                  fontSize: '0.88rem',
                  color: '#1a3028',
                  background: '#fff',
                  boxSizing: 'border-box',
                  cursor: 'pointer',
                }}
              />
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-start', marginTop: '6px', flexWrap: 'wrap', gap: '10px' }}>
            <button
              type="submit"
              disabled={saving}
              style={{
                background: '#1e5038',
                color: '#fff',
                border: 'none',
                borderRadius: '8px',
                padding: '10px 20px',
                minHeight: '44px',
                fontSize: '0.86rem',
                fontWeight: 600,
                cursor: saving ? 'not-allowed' : 'pointer',
                opacity: saving ? 0.7 : 1,
                boxShadow: '0 2px 6px rgba(30,80,56,0.2)',
                transition: 'all 0.15s ease',
              }}
            >
              {saving ? 'Saving Changes...' : 'Save Profile Changes'}
            </button>
            {savedSuccess && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '0.84rem', color: '#16a34a', fontWeight: 600 }}>
                {Ico.check(14)} Profile saved
              </span>
            )}
          </div>
        </form>
      </DentzyCard>

      {/* Account Session Card */}
      <DentzyCard style={{ padding: '24px 20px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '20px', flexWrap: 'wrap' }}>
        <div>
          <div style={{ fontWeight: 800, fontSize: '1.05rem', color: '#1a3028' }}>Account Session</div>
          <div style={{ fontSize: '0.85rem', color: '#6b8a7a', marginTop: '4px' }}>
            Active Executive Session: <strong style={{ color: '#1e5038' }}>{designation}</strong> (@{username})
          </div>
        </div>
        <button
          type="button"
          onClick={handleExecutiveLogout}
          style={{
            background: '#fff5f5',
            color: '#dc2626',
            border: '1px solid #fecaca',
            borderRadius: '10px',
            padding: '9px 18px',
            minHeight: '44px',
            cursor: 'pointer',
            fontWeight: 600,
            fontSize: '0.86rem',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '8px',
            whiteSpace: 'nowrap',
            flexShrink: 0,
            boxShadow: '0 1px 2px rgba(220, 38, 38, 0.05)',
            transition: 'all 0.15s ease',
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.background = '#fee2e2';
            e.currentTarget.style.borderColor = '#f87171';
            e.currentTarget.style.color = '#b91c1c';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.background = '#fff5f5';
            e.currentTarget.style.borderColor = '#fecaca';
            e.currentTarget.style.color = '#dc2626';
          }}
        >
          {Ico.logout(16)} Logout
        </button>
      </DentzyCard>
    </div>
  );
}
