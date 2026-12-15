'use client';
/**
 * MobileForgotPassword — Fullscreen mobile password reset with Brevo OTP flow.
 */
import Link from 'next/link';
import Script from 'next/script';
import { useRouter } from 'next/navigation';
import React, { useState, useCallback } from 'react';
import { getAuthUrl } from '../../api/client';
const dentzyLogo = '/dentzy-logo-v2.png';
import TwentyFirstOtpBox from '../../components/ui/twentyfirst-otp-box';
import { Icons as Ico } from '../../components/common/DashboardIcons';
import './MobileLogin.css';
import PasswordStrength from '../../components/ui/password-strength';
import { EyeToggleIcon } from '../../components/ui/animated-state-icons';
import { EMAIL_REGEX, PASSWORD_RULES } from '../../utils/validation';
import { useCountdown } from '../../hooks/useCountdown';

const API_URL = getAuthUrl();

const MobileForgotPassword = () => {
  const router = useRouter();

  // ── Step State: 1 = Email, 2 = OTP, 3 = Password, 4 = Success ────────────
  const [step, setStep]           = useState(1);
  const [email, setEmail]         = useState('');
  const [otp, setOtp]             = useState(['', '', '', '', '', '']);
  const [otpToken, setOtpToken]   = useState('');
  const [resetToken, setResetToken] = useState('');
  const { seconds: resendCooldown, start: startResendCooldown } = useCountdown(0);

  const [password, setPassword]         = useState('');
  const [confirm, setConfirm]           = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm]   = useState(false);

  const [error, setError]     = useState('');
  const [infoMsg, setInfoMsg] = useState('');
  const [loading, setLoading] = useState(false);

  const siteKey = process.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY;

  const getRecaptchaToken = useCallback(async () => {
    if (!siteKey || typeof window === 'undefined' || !window.grecaptcha) return null;
    return new Promise((resolve) => {
      window.grecaptcha.ready(async () => {
        try {
          const token = await window.grecaptcha.execute(siteKey, { action: 'forgot_password' });
          resolve(token);
        } catch {
          resolve(null);
        }
      });
    });
  }, [siteKey]);

  // ── Step 1: Send OTP ──────────────────────────────────────────────────────
  const handleSendOtp = async (e) => {
    if (e) e.preventDefault();
    setError('');
    setInfoMsg('');

    const cleanEmail = email.trim().toLowerCase();
    if (!EMAIL_REGEX.test(cleanEmail)) {
      setError('Please enter a valid email address.');
      return;
    }

    setLoading(true);
    try {
      const recaptchaToken = await getRecaptchaToken();
      const res = await fetch(`${API_URL}/forgot-password/send-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanEmail, recaptchaToken }),
      });
      const data = await res.json();

      if (!res.ok) {
        setError(data.message || 'Failed to send verification code.');
      } else {
        if (data.otpToken) setOtpToken(data.otpToken);
        setStep(2);
        startResendCooldown(60);
        setInfoMsg(`Code sent to ${cleanEmail}`);
        setOtp(['', '', '', '', '', '']);
      }
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  // ── Step 2: Verify OTP ────────────────────────────────────────────────────
  const handleVerifyOtp = async (e) => {
    e.preventDefault();
    setError('');
    const fullOtp = otp.join('');

    if (fullOtp.length !== 6) {
      setError('Please enter all 6 digits.');
      return;
    }

    setLoading(true);
    try {
      const res = await fetch(`${API_URL}/forgot-password/verify-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email.trim().toLowerCase(),
          otp: fullOtp,
          otpToken,
        }),
      });
      const data = await res.json();

      if (!res.ok) {
        setError(data.message || 'Invalid or expired code.');
      } else {
        setResetToken(data.resetToken);
        setStep(3);
        setError('');
        setInfoMsg('');
      }
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  // ── Step 3: Reset Password ────────────────────────────────────────────────
  const handleResetPassword = async (e) => {
    e.preventDefault();
    setError('');

    if (!password) {
      setError('Please enter a new password.');
      return;
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (!/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/[0-9]/.test(password)) {
      setError('Password must include uppercase, lowercase, and a number.');
      return;
    }
    if (password !== confirm) {
      setError('Passwords do not match.');
      return;
    }

    setLoading(true);
    try {
      const res = await fetch(`${API_URL}/forgot-password/reset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          resetToken,
          password,
        }),
      });
      const data = await res.json();

      if (!res.ok) {
        setError(data.message || 'Failed to update password.');
      } else {
        setStep(4);
      }
    } catch {
      setError('Network error. Please check your connection.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="m-auth-page">
      {siteKey && (
        <Script
          src={`https://www.google.com/recaptcha/api.js?render=${siteKey}`}
          strategy="afterInteractive"
        />
      )}
      {/* Back Button */}
      <button
        type="button"
        className="m-auth-back-btn"
        onClick={() => router.push('/login')}
        aria-label="Back to sign in"
        title="Back to sign in"
      >
        {Ico.arrowLeft(20, 2.2)}
      </button>

      <Link href="/" className="m-auth-logo" aria-label="Go to Dentzy home page" title="Back to Home">
        <img src={dentzyLogo} alt="Dentzy" />
      </Link>

      <div className="m-auth-card">
        {/* Step 4: Success */}
        {step === 4 ? (
          <div style={{ textAlign: 'center', padding: '10px 0' }}>
            <div style={{ width: '56px', height: '56px', borderRadius: '50%', background: '#dcfce7', color: '#166534', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 16px' }}>
              {Ico.check(28, 2.5)}
            </div>
            <h1 className="m-auth-title">Password Updated!</h1>
            <p className="m-auth-subtitle" style={{ marginTop: '8px' }}>
              Your password has been changed successfully. You can sign in with your new password now.
            </p>
            <button type="button" className="m-auth-submit" style={{ marginTop: '20px' }} onClick={() => router.push('/login')}>
              Sign In Now
            </button>
          </div>
        ) : step === 1 ? (
          /* Step 1: Email */
          <>
            <h1 className="m-auth-title">Reset Password</h1>
            <p className="m-auth-subtitle">Enter your registered email to receive a 6-digit verification code</p>

            {error && <div className="m-auth-error" role="alert">{error}</div>}

            <form onSubmit={handleSendOtp} noValidate>
              <div className="m-auth-input-group">
                <label htmlFor="m-fp-email">Email Address</label>
                <input
                  id="m-fp-email"
                  type="email"
                  inputMode="email"
                  value={email}
                  onChange={(e) => { setEmail(e.target.value); setError(''); }}
                  placeholder="your@email.com"
                  autoComplete="email"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  autoFocus
                />
              </div>

              <button type="submit" className="m-auth-submit" disabled={loading}>
                {loading ? 'Sending Code…' : 'Send Verification Code'}
              </button>
            </form>

            <div className="m-auth-links" style={{ justifyContent: 'center', marginTop: '12px' }}>
              <Link href="/login" className="m-auth-link">Back to Sign In</Link>
            </div>
          </>
        ) : step === 2 ? (
          /* Step 2: OTP */
          <>
            <h1 className="m-auth-title">Enter Code</h1>
            <p className="m-auth-subtitle">
              We sent a 6-digit verification code to <strong>{email}</strong>
            </p>

            {infoMsg && (
              <div style={{ background: '#dcfce7', color: '#166534', padding: '10px 12px', borderRadius: '10px', fontSize: '0.875rem', fontWeight: 500, marginBottom: '14px', textAlign: 'center' }}>
                {infoMsg}
              </div>
            )}

            {error && <div className="m-auth-error" role="alert">{error}</div>}

            <form onSubmit={handleVerifyOtp}>
              <TwentyFirstOtpBox
                value={otp.join('')}
                onChange={(val) => {
                  setOtp(val.split('').concat(['', '', '', '', '', '']).slice(0, 6));
                  setError('');
                }}
                hasError={Boolean(error)}
                disabled={loading}
                className="my-4"
              />

              <button type="submit" className="m-auth-submit" disabled={loading || otp.join('').length !== 6}>
                {loading ? 'Verifying…' : 'Verify Code'}
              </button>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '12px' }}>
                <button
                  type="button"
                  className="m-auth-inline-back"
                  onClick={() => { setStep(1); setError(''); setInfoMsg(''); }}
                >
                  {Ico.arrowLeft(15, 2)}
                  Change email
                </button>

                <button
                  type="button"
                  className="m-auth-resend-btn"
                  disabled={resendCooldown > 0 || loading}
                  onClick={handleSendOtp}
                >
                  {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend Code'}
                </button>
              </div>
            </form>
          </>
        ) : (
          /* Step 3: Set Password */
          <>
            <h1 className="m-auth-title">Set New Password</h1>
            <p className="m-auth-subtitle">Create a new password for {email}</p>

            {error && <div className="m-auth-error" role="alert">{error}</div>}

            <form onSubmit={handleResetPassword} noValidate>
              <div className="m-auth-input-group">
                <label htmlFor="m-fp-password">New Password</label>
                <div className="m-auth-pw-wrap">
                  <input
                    id="m-fp-password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => { setPassword(e.target.value); setError(''); }}
                    placeholder="At least 8 characters"
                    autoComplete="new-password"
                    autoCapitalize="none"
                    spellCheck={false}
                    autoFocus
                  />
                  <button
                    type="button"
                    className="m-pw-toggle"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    aria-pressed={showPassword}
                  >
                    <EyeToggleIcon active={showPassword} size={18} color="currentColor" />
                  </button>
                </div>
                {password.length > 0 && (
                  <div className="mt-2 mb-3 p-3 rounded-xl border border-[#e2ece6] bg-[#f8faf9]">
                    <PasswordStrength value={password} rules={PASSWORD_RULES} />
                  </div>
                )}
              </div>

              <div className="m-auth-input-group">
                <label htmlFor="m-fp-confirm">Confirm Password</label>
                <div className="m-auth-pw-wrap">
                  <input
                    id="m-fp-confirm"
                    type={showConfirm ? 'text' : 'password'}
                    value={confirm}
                    onChange={(e) => { setConfirm(e.target.value); setError(''); }}
                    placeholder="Re-enter new password"
                    autoComplete="new-password"
                    autoCapitalize="none"
                    spellCheck={false}
                  />
                  <button
                    type="button"
                    className="m-pw-toggle"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setShowConfirm((v) => !v)}
                    aria-label={showConfirm ? 'Hide confirm password' : 'Show confirm password'}
                    aria-pressed={showConfirm}
                  >
                    <EyeToggleIcon active={showConfirm} size={18} color="currentColor" />
                  </button>
                </div>
              </div>

              <button type="submit" className="m-auth-submit" disabled={loading}>
                {loading ? 'Updating Password…' : 'Update Password'}
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
};

export default MobileForgotPassword;
