'use client';
/**
 * MobileRegister — Fullscreen mobile-native registration with 2-step email OTP verification.
 */
import Link from 'next/link';
import GoogleSignInButton from '../../components/ui/GoogleSignInButton';
import Script from 'next/script';
import { useRouter } from 'next/navigation';
import React, { useState, useMemo, useCallback } from 'react';
import { useAuth } from '../../context/AuthContext';
import PasswordStrength from '../../components/ui/password-strength';
import { EyeToggleIcon } from '../../components/ui/animated-state-icons';
import TwentyFirstOtpBox from '../../components/ui/twentyfirst-otp-box';
import { Icons as Ico } from '../../components/common/DashboardIcons';
import { EMAIL_REGEX, PASSWORD_RULES, validatePassword } from '../../utils/validation';
import { useCountdown } from '../../hooks/useCountdown';
const dentzyLogo = '/dentzy-logo-v2.png';
import './MobileLogin.css'; /* Shared mobile auth styles */

const MobileRegister = () => {
  const router = useRouter();
  const { sendRegisterOtp, resendRegisterOtp, register } = useAuth();

  // step: 1 = form, 2 = OTP, 3 = pending
  const [step, setStep] = useState(1);

  const [form, setForm]               = useState({ name: '', email: '', password: '' });
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError]             = useState('');
  const [errorAction, setErrorAction] = useState(null);
  const [loading, setLoading]         = useState(false);
  const [pwFocused, setPwFocused]     = useState(false);

  const [otp, setOtp]                       = useState(['', '', '', '', '', '']);
  const [otpToken, setOtpToken]             = useState('');
  const { seconds: resendCooldown, start: startResendCooldown } = useCountdown(0);
  const [pending, setPending]               = useState(null);

  const siteKey = process.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY;
  const hasGoogleClient = Boolean(process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID);

  const getRecaptchaToken = useCallback(async () => {
    if (!siteKey || typeof window === 'undefined' || !window.grecaptcha) return null;
    return new Promise((resolve) => {
      window.grecaptcha.ready(async () => {
        try {
          const token = await window.grecaptcha.execute(siteKey, { action: 'register' });
          resolve(token);
        } catch {
          resolve(null);
        }
      });
    });
  }, [siteKey]);

  const allRulesPassed = useMemo(
    () => validatePassword(form.password).isValid,
    [form.password]
  );

  const handleChange = (e) => {
    setForm({ ...form, [e.target.name]: e.target.value });
    setError('');
    setErrorAction(null);
  };

  // ── Step 1: Send OTP ────────────────────────────────────────────────
  const handleSendOtp = async (e) => {
    if (e) e.preventDefault();
    setError('');
    setErrorAction(null);

    if (!form.name.trim() || !form.email.trim() || !form.password) {
      setError('Please fill in all fields.');
      return;
    }
    if (!EMAIL_REGEX.test(form.email.trim())) {
      setError('Please enter a valid email address.');
      return;
    }
    if (!allRulesPassed) {
      setError('Password does not meet all requirements.');
      return;
    }
    setLoading(true);
    try {
      const recaptchaToken = await getRecaptchaToken();
      const result = await sendRegisterOtp(form.name.trim(), form.email.trim(), form.password, recaptchaToken);
      if (result?.otpToken) {
        setOtpToken(result.otpToken);
        setStep(2);
        startResendCooldown(60);
        setOtp(['', '', '', '', '', '']);
        setError('');
      }
    } catch (err) {
      setError(err.message);
      setErrorAction(err.action || null);
    } finally { setLoading(false); }
  };

  // ── Step 2: Verify OTP → Create Account ─────────────────────────────
  const handleVerifyOtp = async (e) => {
    e.preventDefault();
    setError('');
    const fullOtp = otp.join('');

    if (fullOtp.length !== 6) {
      setError('Please enter the full 6-digit code.');
      return;
    }

    setLoading(true);
    try {
      const result = await register(form.name.trim(), form.email.trim(), form.password, fullOtp, otpToken);
      if (result?.pending) {
        setStep(3);
      } else {
        router.push('/');
      }
    } catch (err) {
      setError(err.message);
      setErrorAction(err.action || null);
    } finally { setLoading(false); }
  };

  // ── Step 3: Pending ─────────────────────────────────────────────────
  if (step === 3 || pending) {
    return (
      <div className="m-auth-page">
        <Link href="/" className="m-auth-logo" aria-label="Go to Dentzy home page" title="Back to Home">
          <img src={dentzyLogo} alt="Dentzy" />
        </Link>
        <div className="m-auth-card" style={{ textAlign: 'center' }}>
          <div style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: '64px',
            height: '64px',
            borderRadius: '50%',
            background: '#eef6f2',
            margin: '0 auto 16px',
            color: '#1e5038'
          }}>
            {Ico.clock(32, 1.75)}
          </div>
          <h1 className="m-auth-title">Awaiting Approval</h1>
          <p className="m-auth-subtitle">
            Hi <strong>{pending?.name || form.name}</strong>, your registration is submitted!
          </p>
          <p style={{ color: '#4a7060', fontSize: '0.875rem', lineHeight: 1.45, margin: '12px 0 20px' }}>
            Our admin will review your account and approve it shortly. You&apos;ll be notified by email.
          </p>
          <div style={{ background: '#f0f7f3', borderRadius: '10px', padding: '10px', fontSize: '0.875rem', color: '#1e5038', fontWeight: 600, marginBottom: '20px' }}>
            {pending?.email || form.email}
          </div>
          <Link href="/login" className="m-auth-submit">
            Go to Login
          </Link>
        </div>
      </div>
    );
  }

  // ── Step 2: OTP Verification ────────────────────────────────────────
  if (step === 2) {
    return (
      <div className="m-auth-page">
        <button
          type="button"
          className="m-auth-back-btn"
          onClick={() => { setStep(1); setError(''); }}
          aria-label="Back to registration details"
          title="Back to details"
        >
          {Ico.arrowLeft(20, 2.2)}
        </button>

        <Link href="/" className="m-auth-logo" aria-label="Go to Dentzy home page" title="Back to Home">
          <img src={dentzyLogo} alt="Dentzy" />
        </Link>

        <div className="m-auth-card">
          <h1 className="m-auth-title">Verify Email</h1>
          <p className="m-auth-subtitle">
            We sent a 6-digit code to <strong>{form.email}</strong>
          </p>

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
              className="my-5"
            />

            <button type="submit" className="m-auth-submit" disabled={loading || otp.join('').length !== 6}>
              {loading ? 'Verifying…' : 'Verify & Create Account'}
            </button>

            <div style={{ display: 'flex', justifyContent: 'center', marginTop: '12px' }}>
              <button
                type="button"
                className="m-auth-resend-btn"
                disabled={resendCooldown > 0 || loading}
                onClick={async () => {
                  setError('');
                  setLoading(true);
                  try {
                    const result = await resendRegisterOtp(form.email.trim(), otpToken);
                    if (result?.otpToken) {
                      setOtpToken(result.otpToken);
                      startResendCooldown(60);
                      setOtp(['', '', '', '', '', '']);
                    }
                  } catch (err) {
                    setError(err.message || 'Failed to resend. Please go back and try again.');
                  } finally { setLoading(false); }
                }}
              >
                {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend Code'}
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  // ── Step 1: Registration Form ───────────────────────────────────────
  return (
    <div className="m-auth-page">
      {siteKey && (
        <Script
          src={`https://www.google.com/recaptcha/api.js?render=${siteKey}`}
          strategy="afterInteractive"
        />
      )}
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

      <Link href="/" className="m-auth-logo" aria-label="Go to Dentzy home page" title="Back to Home">
        <img src={dentzyLogo} alt="Dentzy" />
      </Link>

      <div className="m-auth-card">
        <h1 className="m-auth-title">Create Account</h1>
        <p className="m-auth-subtitle">Register to access the Dentzy lab portal</p>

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

        <form onSubmit={handleSendOtp} noValidate>
          <div className="m-auth-input-group">
            <label htmlFor="m-reg-name">Full Name</label>
            <input
              id="m-reg-name"
              type="text"
              name="name"
              value={form.name}
              onChange={handleChange}
              placeholder="Dr. John Doe"
              autoComplete="name"
            />
          </div>

          <div className="m-auth-input-group">
            <label htmlFor="m-reg-email">Email</label>
            <input
              id="m-reg-email"
              type="email"
              inputMode="email"
              name="email"
              value={form.email}
              onChange={handleChange}
              placeholder="your@email.com"
              autoComplete="email"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
            />
          </div>

          <div className="m-auth-input-group">
            <label htmlFor="m-reg-password">Password</label>
            <div className="m-auth-pw-wrap">
              <input
                id="m-reg-password"
                type={showPassword ? 'text' : 'password'}
                name="password"
                value={form.password}
                onChange={handleChange}
                onFocus={() => setPwFocused(true)}
                onBlur={() => setPwFocused(false)}
                placeholder="Create a strong password"
                autoComplete="new-password"
                autoCapitalize="none"
                spellCheck={false}
              />
              <button
                type="button"
                className="m-pw-toggle"
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => { e.preventDefault(); setShowPassword((v) => !v); }}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                aria-pressed={showPassword}
              >
                <EyeToggleIcon active={showPassword} size={18} color="currentColor" />
              </button>
            </div>

            {/* Password Strength Meter */}
            {(pwFocused || form.password) && form.password.length > 0 && (
              <div className="mt-2 p-3 rounded-xl border border-[#e2ece6] bg-[#f8faf9]">
                <PasswordStrength value={form.password} rules={PASSWORD_RULES} />
              </div>
            )}
          </div>

          <p style={{ fontSize: '0.8125rem', color: '#4a7060', lineHeight: 1.45, margin: '4px 0 12px', textAlign: 'center' }}>
            By verifying your email and signing up, you confirm that you are a licensed dental practitioner and consent to clinic onboarding.
          </p>

          <button id="register-submit" type="submit" className="m-auth-submit" disabled={loading}>
            {loading ? 'Sending Code…' : 'Verify Email & Sign Up'}
          </button>

          {hasGoogleClient && (
            <>
              <div className="m-auth-divider">
                <span>or</span>
              </div>

              <GoogleSignInButton
                mode="signup"
                onError={(msg) => setError(msg)}
                onPending={(p) => {
                  setPending(p);
                  setStep(3);
                }}
              />
            </>
          )}
        </form>

        <div className="m-auth-links" style={{ justifyContent: 'center' }}>
          <span style={{ fontSize: '0.875rem', color: '#4a7060' }}>
            Already have an account?{' '}
            <Link href="/login" className="m-auth-link">Sign In</Link>
          </span>
        </div>
      </div>
    </div>
  );
};

export default MobileRegister;
