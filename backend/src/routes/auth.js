import { Hono } from 'hono';
import { validate } from '../middleware/validate.js';
import { verifyUser } from '../middleware/auth.js';
import { registerSchema, loginSchema, googleAuthSchema, sendOtpSchema, verifyOtpSchema, resetPasswordWithOtpSchema, updateProfileSchema, changePasswordSchema, deleteAccountSchema, verifyRegisterOtpSchema, resendRegisterOtpSchema } from '../validators/auth.js';
import { hashPassword, comparePassword, signJWT, passwordVersion, createOtpToken, verifyOtpToken, verifyOtpTokenBinding, createResetToken, verifyResetToken, verifyJWTRaw, verifyJWT, generateSecureOtp } from '../utils/crypto.js';
import { sendOtpEmail, sendNewUserAdminAlert, sendRegistrationPendingEmail, sendRegistrationOtpEmail, sendUnregisteredLoginAdminAlert } from '../utils/email.js';
import { newId, now } from '../utils/id.js';
import logger, { auditLog } from '../utils/logger.js';
import { checkRateLimit, getClientIP, recordRateLimitAttempt, clearRateLimit, revokeToken } from '../utils/rateLimit.js';
import { cookieHeader, clearCookieHeader, extractToken } from '../utils/cookies.js';
import { verifyGoogleIdToken, consumeGoogleCredential } from '../utils/googleAuth.js';
import { safeWait } from '../utils/worker.js';

const auth = new Hono();

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const DUMMY_BCRYPT_HASH = '$2b$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy';

async function checkEmailAndIpRateLimit(c, emailKey, ipPrefix, { windowMs, emailMax, ipMax }) {
  const ip = getClientIP(c);
  const checks = [checkRateLimit(c.env.DB, emailKey, { windowMs, max: emailMax })];
  if (ip !== 'unknown-ip') {
    checks.push(checkRateLimit(c.env.DB, `${ipPrefix}:${ip}`, { windowMs, max: ipMax }));
  }
  const [rlEmail, rlIp] = await Promise.all(checks);
  if (!rlEmail.allowed || (rlIp && !rlIp.allowed)) {
    const retryAfterSecs = !rlEmail.allowed ? rlEmail.retryAfterSecs : rlIp.retryAfterSecs;
    c.header('Retry-After', String(retryAfterSecs));
    return { allowed: false, retryAfterSecs };
  }
  return { allowed: true, retryAfterSecs: 0 };
}

const safeUserObj = (u) => ({
  id: u.id, name: u.name, email: u.email,
  dob: u.dob || null, phone: u.phone || '', clinicName: u.clinicName || '', address: u.address || '',
  dciNumber: u.dciNumber || '',
  createdAt: u.createdAt,
});

const verifyRecaptcha = async (secret, token, env) => {
  if (!secret) {
    // ponytail: Fail closed in production so missing RECAPTCHA_SECRET_KEY never disables bot protection
    if (env?.NODE_ENV === 'production') return { success: false, code: 'RECAPTCHA_CONFIG_ERROR' };
    return { success: true };
  }
  if (!token) return { success: false, code: 'RECAPTCHA_REQUIRED' };
  try {
    const resp = await fetch('https://www.google.com/recaptcha/api/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret, response: token }),
    });
    const data = await resp.json();
    if (!data.success || (typeof data.score === 'number' && data.score < 0.5)) {
      logger.warn('reCAPTCHA failed', { score: data?.score, errors: data?.['error-codes'] });
      return { success: false, code: 'RECAPTCHA_FAILED' };
    }
    return { success: true };
  } catch (err) {
    logger.error('reCAPTCHA verify error', { error: err.message });
    return { success: false, code: 'RECAPTCHA_FAILED' };
  }
};



// POST /api/auth/register/send-otp — Step 1: Validate form + send email verification OTP
auth.post('/register/send-otp', validate(registerSchema), async (c) => {
  const { name, email, recaptchaToken } = c.get('body');

  // ponytail: verify reCAPTCHA v3 (fail-closed in production)
  const recaptcha = await verifyRecaptcha(c.env.RECAPTCHA_SECRET_KEY, recaptchaToken, c.env);
  if (!recaptcha.success) {
    if (recaptcha.code === 'RECAPTCHA_REQUIRED') {
      return c.json({ message: 'Security check failed. Please refresh and try again.' }, 400);
    }
    return c.json({ message: 'Security verification failed. Please try again.' }, 403);
  }

  try {
    // Rate limit: 3 OTP sends per 10 min per email, 10 per 10 min per IP
    const rl = await checkEmailAndIpRateLimit(
      c,
      `reg-otp:${(email || '').trim().toLowerCase()}`,
      'reg-otp-ip',
      { windowMs: 10 * 60 * 1000, emailMax: 3, ipMax: 10 }
    );
    if (!rl.allowed) {
      return c.json({ message: 'Too many verification code requests. Please wait before trying again.', retryAfter: rl.retryAfterSecs }, 429);
    }

    const existing = await c.env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first();
    if (existing)
      return c.json({ message: 'This email is already registered. Please log in instead.', action: 'LOGIN' }, 409);

    // Generate 6-digit OTP and HMAC token (5 min expiry)
    const otp = generateSecureOtp();
    const otpToken = await createOtpToken(email, otp, c.env.JWT_SECRET);

    // Send verification email
    const emailRes = await sendRegistrationOtpEmail({
      env: c.env,
      to: email,
      name: name || 'Dentist',
      otp,
    });

    if (!emailRes.success) {
      logger.error('Failed to send registration OTP email', { error: emailRes.error, email });
      return c.json({ message: 'Failed to send verification code. Please try again later.' }, 500);
    }

    auditLog('REGISTER_OTP_SENT', { email });

    return c.json({
      success: true,
      message: 'Verification code sent to your email.',
      otpToken,
      expiresIn: 300,
    });
  } catch (error) {
    logger.error('Register send-otp error', { error: error.message });
    return c.json({ message: 'Server error. Please try again.' }, 500);
  }
});

// POST /api/auth/register/resend-otp — Resend OTP (no captcha, rate-limited by frontend cooldown)
auth.post('/register/resend-otp', validate(resendRegisterOtpSchema), async (c) => {
  const { email, otpToken: existingOtpToken } = c.get('body');

  const binding = await verifyOtpTokenBinding(existingOtpToken, email, c.env.JWT_SECRET);
  if (!binding.valid) {
    return c.json({ message: binding.message || 'Invalid OTP session. Please start registration again.' }, 400);
  }

  try {
    // Rate limit: shares email bucket + IP bucket
    const rl = await checkEmailAndIpRateLimit(
      c,
      `reg-otp:${(email || '').trim().toLowerCase()}`,
      'reg-otp-ip',
      { windowMs: 10 * 60 * 1000, emailMax: 3, ipMax: 10 }
    );
    if (!rl.allowed) {
      return c.json({ message: 'Too many verification code requests. Please wait before trying again.', retryAfter: rl.retryAfterSecs }, 429);
    }

    const existing = await c.env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first();
    if (existing)
      return c.json({ message: 'This email is already registered.', action: 'LOGIN' }, 409);

    const otp = generateSecureOtp();
    const otpToken = await createOtpToken(email, otp, c.env.JWT_SECRET);

    const emailRes = await sendRegistrationOtpEmail({
      env: c.env, to: email, name: 'Dentist', otp,
    });

    if (!emailRes.success) {
      logger.error('Failed to resend registration OTP', { error: emailRes.error, email });
      return c.json({ message: 'Failed to send verification code. Please try again.' }, 500);
    }

    auditLog('REGISTER_OTP_RESENT', { email });
    return c.json({ success: true, otpToken, expiresIn: 300 });
  } catch (error) {
    logger.error('Register resend-otp error', { error: error.message });
    return c.json({ message: 'Server error. Please try again.' }, 500);
  }
});

// POST /api/auth/register/verify-otp — Step 2: Verify OTP + create account
auth.post('/register/verify-otp', validate(verifyRegisterOtpSchema), async (c) => {
  const { name, email, password, otp, otpToken, dciNumber } = c.get('body');

  // Rate limit: 5 OTP attempts per 10 min per email, 15 per 10 min per IP
  const rl = await checkEmailAndIpRateLimit(
    c,
    `verify-otp:${(email || '').trim().toLowerCase()}`,
    'verify-otp-ip',
    { windowMs: 10 * 60 * 1000, emailMax: 5, ipMax: 15 }
  );
  if (!rl.allowed) {
    return c.json({ message: 'Too many incorrect attempts. Please request a new verification code.', retryAfter: rl.retryAfterSecs }, 429);
  }

  // Verify the OTP (single-use in D1)
  const otpResult = await verifyOtpToken(otpToken, email, otp, c.env.JWT_SECRET, c.env.DB);
  if (!otpResult.valid)
    return c.json({ message: otpResult.message }, 400);

  try {
    const existing = await c.env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first();
    if (existing)
      return c.json({ message: 'This email is already registered. Please log in instead.', action: 'LOGIN' }, 409);

    const id = newId();
    const ts = now();
    const hashed = await hashPassword(password);
    await c.env.DB.prepare(
      'INSERT INTO users (id, name, email, password, status, adminNote, dob, phone, clinicName, address, dciNumber, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).bind(id, name, email, hashed, 'pending', '', null, '', '', '', (dciNumber || '').trim(), ts, ts).run();

    auditLog('USER_REGISTERED', { userId: id, status: 'pending' });

    // ponytail: fire-and-forget emails via waitUntil, same pattern as contact.js
    if (c.env.GMAIL_APP_PASSWORD) {
      const userData = { name, email };
      const emailWork = Promise.allSettled([
        sendNewUserAdminAlert({ env: c.env, user: userData }),
        sendRegistrationPendingEmail({ env: c.env, user: userData }),
      ]);
      if (c.executionCtx?.waitUntil) c.executionCtx.waitUntil(emailWork);
      else await emailWork;
    }

    return c.json({
      pending: true,
      message: 'Your registration request has been submitted! Please wait for admin approval before logging in.',
      user: { id, name, email },
    }, 201);
  } catch (error) {
    logger.error('Register verify-otp error', { error: error.message });
    return c.json({ message: 'Server error during registration. Please try again.' }, 500);
  }
});


// POST /api/auth/login
auth.post('/login', validate(loginSchema), async (c) => {
  const { email, password } = c.get('body');
  const normalizedEmail = (email || '').toLowerCase().trim();
  const rlKey = `login:${normalizedEmail}`;

  try {
    // Rate limit: 5 failed logins per 15 min per email (recordOnCheck: false to prevent lockout on success)
    const rl = await checkRateLimit(c.env.DB, rlKey, { windowMs: 15 * 60 * 1000, max: 5, recordOnCheck: false });
    if (!rl.allowed) {
      c.header('Retry-After', String(rl.retryAfterSecs));
      return c.json({ message: `Too many login attempts. Please try again in ${Math.ceil(rl.retryAfterSecs / 60)} minute(s).`, retryAfter: rl.retryAfterSecs }, 429);
    }

    const user = await c.env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(normalizedEmail).first();
    if (!user) {
      await comparePassword(password, DUMMY_BCRYPT_HASH);
      await recordRateLimitAttempt(c.env.DB, rlKey);
      return c.json({ message: 'Invalid email or password.' }, 401);
    }

    const isMatch = await comparePassword(password, user.password);
    if (!isMatch) {
      await recordRateLimitAttempt(c.env.DB, rlKey);
      return c.json({ message: 'Invalid email or password.' }, 401);
    }

    if (user.status === 'pending')
      return c.json({ message: 'Your account is awaiting admin approval.', status: 'pending' }, 403);
    if (user.status === 'rejected')
      return c.json({ message: 'Your registration request was not approved. Please contact support.', status: 'rejected' }, 403);

    // Reset failed counter upon successful login
    await clearRateLimit(c.env.DB, rlKey);

    const token = await signJWT({ id: user.id, pv: passwordVersion(user.password) }, c.env.JWT_SECRET, '7d');

    auditLog('USER_LOGIN', { userId: user.id });

    c.header('Set-Cookie', cookieHeader('dentzy_jwt', token, SEVEN_DAYS_MS, c.env));
    return c.json({ user: safeUserObj(user) });
  } catch (error) {
    logger.error('Login error', { error: error.message });
    return c.json({ message: 'Server error during login. Please try again.' }, 500);
  }
});

// POST /api/auth/google — Verify Google ID token and log in or register user
auth.post('/google', validate(googleAuthSchema), async (c) => {
  const { credential, mode = 'login' } = c.get('body');
  const ip = getClientIP(c);
  const hasKnownIp = ip !== 'unknown-ip';
  const ipRlKey = `dentist-google-ip:${ip}`;

  try {
    if (c.env.DB && hasKnownIp) {
      const ipRl = await checkRateLimit(c.env.DB, ipRlKey, { windowMs: 15 * 60 * 1000, max: 10, recordOnCheck: false });
      if (!ipRl.allowed) {
        c.header('Retry-After', String(ipRl.retryAfterSecs));
        return c.json({
          message: `Too many Google sign-in attempts. Please try again in ${Math.ceil(ipRl.retryAfterSecs / 60)} minute(s).`,
          retryAfter: ipRl.retryAfterSecs,
        }, 429);
      }
    }

    const gRes = await verifyGoogleIdToken(credential, c.env);
    if (!gRes.ok) {
      if (gRes.status !== 500 && c.env.DB && hasKnownIp) {
        await recordRateLimitAttempt(c.env.DB, ipRlKey);
      }
      return c.json({ message: gRes.message }, gRes.status);
    }

    const normalizedEmail = gRes.user.email;
    const emailRlKey = `dentist-google-email:${normalizedEmail}`;
    if (c.env.DB) {
      const emailRl = await checkRateLimit(c.env.DB, emailRlKey, { windowMs: 15 * 60 * 1000, max: 5, recordOnCheck: false });
      if (!emailRl.allowed) {
        c.header('Retry-After', String(emailRl.retryAfterSecs));
        return c.json({
          message: `Too many Google sign-in attempts for this email. Please try again in ${Math.ceil(emailRl.retryAfterSecs / 60)} minute(s).`,
          retryAfter: emailRl.retryAfterSecs,
        }, 429);
      }
    }

    // Check if user already exists
    const user = await c.env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(normalizedEmail).first();

    if (user) {
      if (mode === 'register') {
        return c.json({ error: 'ACCOUNT_ALREADY_EXISTS', message: 'An account with this email already exists. Please log in instead.', action: 'LOGIN' }, 409);
      }
      if (user.status === 'pending') {
        return c.json({ message: 'Your account is awaiting admin approval.', status: 'pending' }, 403);
      }
      if (user.status === 'rejected') {
        return c.json({ message: 'Your registration request was not approved. Please contact support.', status: 'rejected' }, 403);
      }

      const fresh = await consumeGoogleCredential(c.env.DB, gRes.user.tokenHash, gRes.user.expMs);
      if (!fresh) {
        return c.json({ message: 'Google login session already used. Please sign in again.' }, 401);
      }

      await Promise.all([
        ...(hasKnownIp ? [clearRateLimit(c.env.DB, ipRlKey)] : []),
        clearRateLimit(c.env.DB, emailRlKey),
      ]);

      const token = await signJWT({ id: user.id, pv: passwordVersion(user.password) }, c.env.JWT_SECRET, '7d');
      auditLog('USER_LOGIN_GOOGLE', { userId: user.id, email: user.email });
      c.header('Set-Cookie', cookieHeader('dentzy_jwt', token, SEVEN_DAYS_MS, c.env));
      c.header('Set-Cookie', clearCookieHeader('dentzy_staff_jwt', c.env), { append: true });
      c.header('Set-Cookie', clearCookieHeader('dentzy_admin_jwt', c.env), { append: true });
      return c.json({ user: safeUserObj(user) });
    }

    if (mode === 'login') {
      await Promise.all([
        ...(hasKnownIp ? [recordRateLimitAttempt(c.env.DB, ipRlKey)] : []),
        recordRateLimitAttempt(c.env.DB, emailRlKey),
      ]);
      auditLog('USER_GOOGLE_LOGIN_UNREGISTERED', { email: normalizedEmail, ip });
      safeWait(c, sendUnregisteredLoginAdminAlert({
        env: c.env,
        db: c.env.DB,
        portal: 'Dentist Portal',
        email: normalizedEmail,
        name: gRes.user.name,
        ip,
        userAgent: c.req.header('user-agent') || '',
        reason: 'Unregistered Google account attempted Dentist Portal sign-in',
      }));
      return c.json({ error: 'ACCOUNT_NOT_REGISTERED', message: 'No Dentzy account is registered with this Google address. Please sign up on the Register page first.', action: 'REGISTER' }, 404);
    }

    const freshRegister = await consumeGoogleCredential(c.env.DB, gRes.user.tokenHash, gRes.user.expMs);
    if (!freshRegister) {
      return c.json({ message: 'Google login session already used. Please sign in again.' }, 401);
    }

    // New user auto-registration (mode === 'register')
    const id = newId();
    const ts = now();
    const randomPassword = Array.from(crypto.getRandomValues(new Uint8Array(24)), b => b.toString(16)).join('');
    const hashed = await hashPassword(randomPassword);
    const userName = gRes.user.name || 'Dentist';

    await c.env.DB.prepare(
      'INSERT INTO users (id, name, email, password, status, adminNote, dob, phone, clinicName, address, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).bind(id, userName, normalizedEmail, hashed, 'pending', '', null, '', '', '', ts, ts).run();

    auditLog('USER_REGISTERED_GOOGLE', { userId: id, status: 'pending', email: normalizedEmail });

    const backgroundTasks = async () => {
      try {
        const userData = { id, name: userName, email: normalizedEmail, clinicName: '' };
        await Promise.allSettled([
          sendNewUserAdminAlert({ env: c.env, user: userData }),
          sendRegistrationPendingEmail({ env: c.env, user: userData }),
        ]);
      } catch (err) {
        logger.error('Background alert error after Google register', { error: err.message });
      }
    };

    let executionCtx = null;
    try { executionCtx = c.executionCtx; } catch {}
    if (executionCtx?.waitUntil) {
      executionCtx.waitUntil(backgroundTasks());
    } else {
      backgroundTasks();
    }

    return c.json({
      message: 'Registration submitted! Your account is awaiting admin approval.',
      status: 'pending',
      pending: { name: userName, email: normalizedEmail },
    }, 201);
  } catch (err) {
    logger.error('Google auth server error', { error: err.message });
    return c.json({ message: 'Failed to authenticate with Google. Please try again.' }, 500);
  }
});

// GET /api/auth/me
auth.get('/me', verifyUser(), async (c) => {
  const user = c.get('user');
  const pv = c.get('userPv');

  // Sliding Session: Issue a fresh 7-day token on every /me fetch
  const token = await signJWT({ id: user.id, ...(pv ? { pv } : {}) }, c.env.JWT_SECRET, '7d');
  c.header('Set-Cookie', cookieHeader('dentzy_jwt', token, SEVEN_DAYS_MS, c.env));

  return c.json({ user });
});

// POST /api/auth/logout
auth.post('/logout', async (c) => {
  const token = extractToken(c, 'dentzy_jwt');
  if (token && c.env.JWT_SECRET) {
    try {
      const payload = await verifyJWT(token, c.env.JWT_SECRET);
      await revokeToken(c.env.DB, payload.jti, SEVEN_DAYS_MS);
    } catch {}
  }
  c.header('Set-Cookie', clearCookieHeader('dentzy_jwt', c.env));
  return c.json({ message: 'Logged out successfully.' });
});

// POST /api/auth/forgot-password/send-otp
auth.post('/forgot-password/send-otp', validate(sendOtpSchema), async (c) => {
  const { email, recaptchaToken } = c.get('body');

  const recaptcha = await verifyRecaptcha(c.env.RECAPTCHA_SECRET_KEY, recaptchaToken, c.env);
  if (!recaptcha.success) {
    if (recaptcha.code === 'RECAPTCHA_REQUIRED') {
      return c.json({ error: 'RECAPTCHA_REQUIRED', message: 'Please complete the Google reCAPTCHA verification.' }, 400);
    }
    if (recaptcha.code === 'RECAPTCHA_FAILED' || recaptcha.code === 'RECAPTCHA_CONFIG_ERROR') {
      return c.json({ error: 'RECAPTCHA_FAILED', message: 'Google reCAPTCHA verification failed. Please try again.' }, 403);
    }
  }

  try {
    // Rate limit: 3 OTP sends per 10 min per email, 10 per 10 min per IP
    const rl = await checkEmailAndIpRateLimit(
      c,
      `forgot-otp:${(email || '').trim().toLowerCase()}`,
      'forgot-otp-ip',
      { windowMs: 10 * 60 * 1000, emailMax: 3, ipMax: 10 }
    );
    if (!rl.allowed) {
      return c.json({ message: 'Too many verification code requests. Please wait before trying again.', retryAfter: rl.retryAfterSecs }, 429);
    }

    const user = await c.env.DB.prepare('SELECT id, name, email, status FROM users WHERE email = ?').bind(email).first();

    // ponytail: Return identical 200 shape + scoped dummy otpToken for missing/unapproved accounts to prevent enumeration
    const genericMsg = 'If an approved account exists with this email, a 6-digit verification code has been sent.';
    if (!user || user.status !== 'approved') {
      const dummyToken = await createOtpToken(email, generateSecureOtp(), c.env.JWT_SECRET, 'dummy-noop');
      return c.json({
        success: true,
        message: genericMsg,
        otpToken: dummyToken,
        expiresIn: 300,
      });
    }

    // Generate random 6-digit numeric OTP
    const otp = generateSecureOtp();
    const otpToken = await createOtpToken(user.email, otp, c.env.JWT_SECRET);

    // Send email (Gmail SMTP primary, Brevo fallback)
    const emailRes = await sendOtpEmail({
      env: c.env,
      to: user.email,
      name: user.name || 'Dentist',
      otp,
    });

    if (!emailRes.success) {
      logger.error('Failed to dispatch OTP email', { error: emailRes.error, status: emailRes.status, email: user.email });
      return c.json({ message: 'Failed to send verification code. Please try again later.' }, 500);
    }

    auditLog('OTP_SENT', { userId: user.id, email: user.email });

    return c.json({
      success: true,
      message: genericMsg,
      otpToken,
      expiresIn: 300,
    });
  } catch (error) {
    logger.error('Send OTP error', { error: error.message });
    return c.json({ message: 'Failed to send verification code. Please try again.' }, 500);
  }
});

// POST /api/auth/forgot-password/verify-otp
auth.post('/forgot-password/verify-otp', validate(verifyOtpSchema), async (c) => {
  const { email, otp, otpToken } = c.get('body');

  try {
    // Rate limit: 5 OTP attempts per 10 min per email, 15 per 10 min per IP
    const rl = await checkEmailAndIpRateLimit(
      c,
      `verify-otp:${(email || '').trim().toLowerCase()}`,
      'verify-otp-ip',
      { windowMs: 10 * 60 * 1000, emailMax: 5, ipMax: 15 }
    );
    if (!rl.allowed) {
      return c.json({ message: 'Too many incorrect attempts. Please request a new verification code.', retryAfter: rl.retryAfterSecs }, 429);
    }

    const check = await verifyOtpToken(otpToken, email, otp, c.env.JWT_SECRET, c.env.DB);
    if (!check.valid) {
      return c.json({ message: check.message }, 400);
    }

    const userForReset = await c.env.DB.prepare('SELECT password FROM users WHERE email = ?').bind(email.toLowerCase().trim()).first();
    if (!userForReset) return c.json({ message: 'No account found with this email.' }, 404);
    const resetToken = await createResetToken(email, userForReset.password.slice(-10), c.env.JWT_SECRET);

    return c.json({
      success: true,
      resetToken,
      message: 'Verification code confirmed. You can now set a new password.',
    });
  } catch (error) {
    logger.error('Verify OTP error', { error: error.message });
    return c.json({ message: 'Verification failed. Please try again.' }, 500);
  }
});

// POST /api/auth/forgot-password/reset
auth.post('/forgot-password/reset', validate(resetPasswordWithOtpSchema), async (c) => {
  const { resetToken, password } = c.get('body');

  try {
    const ip = getClientIP(c);
    if (ip !== 'unknown-ip') {
      const rl = await checkRateLimit(c.env.DB, `pw-reset-ip:${ip}`, { windowMs: 15 * 60 * 1000, max: 10 });
      if (!rl.allowed) {
        c.header('Retry-After', String(rl.retryAfterSecs));
        return c.json({ message: 'Too many password reset attempts. Please try again later.', retryAfter: rl.retryAfterSecs }, 429);
      }
    }

    let payload;
    try {
      payload = await verifyJWTRaw(resetToken, c.env.JWT_SECRET);
    } catch {
      return c.json({ message: 'Reset session expired. Please start over.' }, 400);
    }

    if (payload.purpose !== 'password-reset' || !payload.email) {
      return c.json({ message: 'Invalid reset session.' }, 400);
    }

    const user = await c.env.DB.prepare('SELECT id, status, password FROM users WHERE email = ?').bind(payload.email).first();
    if (!user) return c.json({ message: 'User not found.' }, 404);

    // If ps suffix in token, validate against current hash (prevents replay after reset)
    if (payload.ps && payload.ps !== user.password.slice(-10)) {
      return c.json({ message: 'Reset session has already been used. Please start over.' }, 400);
    }

    const hashed = await hashPassword(password);
    await c.env.DB.prepare('UPDATE users SET password = ?, updatedAt = ? WHERE id = ?').bind(hashed, now(), user.id).run();

    auditLog('PASSWORD_RESET_VIA_OTP', { userId: user.id, email: payload.email });

    return c.json({
      success: true,
      message: 'Password reset successfully. You can now log in with your new password.',
    });
  } catch (error) {
    logger.error('Reset password error', { error: error.message });
    return c.json({ message: 'Failed to reset password. Please try again.' }, 500);
  }
});

// PUT /api/auth/profile
auth.put('/profile', verifyUser(), validate(updateProfileSchema), async (c) => {
  const body = c.get('body');
  const user = c.get('user');

  const sets = [];
  const vals = [];

  if (body.name !== undefined && body.name.trim().length >= 2) { sets.push('name = ?'); vals.push(body.name.trim()); }

  if (body.dob !== undefined && body.dob !== null && body.dob !== '') {
    const parsed = new Date(body.dob);
    if (isNaN(parsed.getTime())) return c.json({ message: 'Please enter a valid date of birth.' }, 400);
    if (parsed > new Date()) return c.json({ message: 'Date of birth cannot be in the future.' }, 400);
    sets.push('dob = ?'); vals.push(parsed.toISOString());
  } else if (body.dob === null || body.dob === '') {
    sets.push('dob = ?'); vals.push(null);
  }

  if (body.phone !== undefined) {
    const trimmed = body.phone.trim();
    if (trimmed.length > 0 && trimmed.length < 7) return c.json({ message: 'Phone number is too short.' }, 400);
    sets.push('phone = ?'); vals.push(trimmed);
  }
  if (body.clinicName !== undefined) { sets.push('clinicName = ?'); vals.push(body.clinicName.trim()); }
  if (body.address !== undefined) { sets.push('address = ?'); vals.push(body.address.trim()); }
  if (body.dciNumber !== undefined) { sets.push('dciNumber = ?'); vals.push(body.dciNumber.trim()); }

  if (sets.length === 0) return c.json({ message: 'No changes provided.' }, 400);

  sets.push('updatedAt = ?'); vals.push(now());
  vals.push(user.id);

  try {
    await c.env.DB.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).bind(...vals).run();
    const updated = await c.env.DB.prepare(
      'SELECT id, name, email, dob, phone, clinicName, address, dciNumber, createdAt FROM users WHERE id = ?'
    ).bind(user.id).first();

    auditLog('PROFILE_UPDATED', { userId: user.id });
    return c.json({ message: 'Profile updated successfully.', user: safeUserObj(updated) });
  } catch (error) {
    logger.error('Profile update error', { error: error.message });
    return c.json({ message: 'Failed to update profile. Please try again.' }, 500);
  }
});

// PUT /api/auth/change-password
auth.put('/change-password', verifyUser(), validate(changePasswordSchema), async (c) => {
  const { currentPassword, newPassword } = c.get('body');
  const user = c.get('user');
  const rlKey = `pw-change:${user.id}`;

  try {
    const rl = await checkRateLimit(c.env.DB, rlKey, { windowMs: 15 * 60 * 1000, max: 5, recordOnCheck: false });
    if (!rl.allowed) {
      c.header('Retry-After', String(rl.retryAfterSecs));
      return c.json({ message: 'Too many password change attempts. Please try again later.', retryAfter: rl.retryAfterSecs }, 429);
    }

    const full = await c.env.DB.prepare('SELECT password FROM users WHERE id = ?').bind(user.id).first();
    if (!full) return c.json({ message: 'User not found.' }, 404);

    const isMatch = await comparePassword(currentPassword, full.password);
    if (!isMatch) {
      await recordRateLimitAttempt(c.env.DB, rlKey);
      return c.json({ message: 'Current password is incorrect.' }, 401);
    }
    if (currentPassword === newPassword) return c.json({ message: 'New password must be different from your current password.' }, 400);

    await clearRateLimit(c.env.DB, rlKey);
    const hashed = await hashPassword(newPassword);
    await c.env.DB.prepare('UPDATE users SET password = ?, updatedAt = ? WHERE id = ?').bind(hashed, now(), user.id).run();

    auditLog('PASSWORD_CHANGED', { userId: user.id });
    return c.json({ message: 'Password changed successfully.' });
  } catch (error) {
    logger.error('Change-password error', { error: error.message });
    return c.json({ message: 'Failed to change password. Please try again.' }, 500);
  }
});

// DELETE /api/auth/profile
auth.delete('/profile', verifyUser(), validate(deleteAccountSchema), async (c) => {
  const { password } = c.get('body');
  const user = c.get('user');
  const rlKey = `acct-del:${user.id}`;

  try {
    const rl = await checkRateLimit(c.env.DB, rlKey, { windowMs: 15 * 60 * 1000, max: 5, recordOnCheck: false });
    if (!rl.allowed) {
      c.header('Retry-After', String(rl.retryAfterSecs));
      return c.json({ message: 'Too many account deletion attempts. Please try again later.', retryAfter: rl.retryAfterSecs }, 429);
    }

    const full = await c.env.DB.prepare('SELECT password FROM users WHERE id = ?').bind(user.id).first();
    if (!full) return c.json({ message: 'User not found.' }, 404);

    const isMatch = await comparePassword(password, full.password);
    if (!isMatch) {
      await recordRateLimitAttempt(c.env.DB, rlKey);
      return c.json({ message: 'Incorrect password. Account deletion cancelled.' }, 401);
    }
    await clearRateLimit(c.env.DB, rlKey);

    // 1. Block deletion if outstanding unpaid balance exists
    const debtRow = await c.env.DB.prepare(
      "SELECT COALESCE(SUM(amount), 0) AS totalUnpaid FROM payments WHERE ownerId = ? AND status IN ('Pending', 'Overdue')"
    ).bind(user.id).first();
    const totalUnpaid = Number(debtRow?.totalUnpaid || 0);

    if (totalUnpaid > 0) {
      return c.json({
        message: `Cannot delete account with an outstanding balance of ₹${totalUnpaid.toLocaleString('en-IN')}. Please settle all pending dues before closing your account.`,
        code: 'UNPAID_DUES_EXIST',
      }, 400);
    }

    // 2. Block deletion if active in-progress orders exist (status check respects schema.sql CHECK constraint)
    const activeRow = await c.env.DB.prepare(
      "SELECT COUNT(*) AS cnt FROM lab_orders WHERE ownerId = ? AND status IN ('Pending', 'In Progress')"
    ).bind(user.id).first();
    if ((activeRow?.cnt || 0) > 0) {
      return c.json({
        message: `Cannot delete account while ${activeRow.cnt} order(s) are still active in production. Please wait for completion or contact lab support.`,
        code: 'ACTIVE_ORDERS_EXIST',
      }, 400);
    }

    // 3. 5-year soft-close login while preserving GST tax & CDSCO medical device records
    // Keeps name, phone, clinicName, address, and dciNumber intact for historical invoices & orders
    const ts = now();
    const closedEmail = `closed_${user.id}_${Date.now()}@dentzy.invalid`;
    const unusableHash = await hashPassword(crypto.randomUUID() + crypto.randomUUID());
    const closeNote = `ACCOUNT_CLOSED_BY_USER | email:${user.email} | closedAt:${ts}`;
    await c.env.DB.prepare(
      "UPDATE users SET status = 'rejected', adminNote = ?, email = ?, password = ?, updatedAt = ? WHERE id = ?"
    ).bind(closeNote, closedEmail, unusableHash, ts, user.id).run();

    auditLog('ACCOUNT_DELETED', { userId: user.id });
    c.header('Set-Cookie', clearCookieHeader('dentzy_jwt', c.env));
    return c.json({ message: 'Your account has been permanently closed.' });
  } catch (error) {
    logger.error('Delete-account error', { error: error.message });
    return c.json({ message: 'Failed to delete account. Please try again.' }, 500);
  }
});

export default auth;
