// ponytail: bcryptjs works on Workers with nodejs_compat. No custom PBKDF2 needed.
import bcrypt from 'bcryptjs';
import { SignJWT, jwtVerify } from 'jose';

// ── Secure random OTP ───────────────────────────────────────────────────────
// ponytail: rejection sampling, no modulo bias for 6-digit range
export function generateSecureOtp(length = 6) {
  const min = 10 ** (length - 1);
  const max = 10 ** length - 1;
  const range = max - min + 1;
  const arr = new Uint32Array(1);
  let val;
  do {
    crypto.getRandomValues(arr);
    val = arr[0] >>> 0;
  } while (val >= Math.floor(0x100000000 / range) * range);
  return String(min + (val % range));
}

// ── Password hashing ────────────────────────────────────────────────────────
export const hashPassword = (plain) => bcrypt.hash(plain, 10);
export const comparePassword = (plain, hash) => bcrypt.compare(plain, hash);
export const passwordVersion = (hash) => (typeof hash === 'string' && hash.length >= 10 ? hash.slice(-10) : '');

function timingSafeEqualStr(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ── JWT ──────────────────────────────────────────────────────────────────────
const enc = new TextEncoder();

export const signJWT = (payload, secret, expiresIn = '7d') =>
  new SignJWT({ jti: crypto.randomUUID(), ...payload })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(expiresIn)
    .sign(enc.encode(secret));

export const verifyJWT = async (token, secret) => {
  const { payload } = await jwtVerify(token, enc.encode(secret), { algorithms: ['HS256'] });
  return payload;
};

export const verifyJWTRaw = async (token, secret) => {
  const { payload } = await jwtVerify(token, enc.encode(secret), { algorithms: ['HS256'] });
  return payload;
};

// ── CAPTCHA HMAC (Web Crypto) ────────────────────────────────────────────────
async function hmacSHA256(secret, message) {
  const key = await crypto.subtle.importKey(
    'raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, '0')).join('');
}

async function consumeOneTimeToken(db, hmac, expiresAtMs, label) {
  if (!db) return { valid: true };
  const usedKey = `used_token:${hmac}`;
  const alreadyUsed = await db.prepare('SELECT key FROM rate_limits WHERE key = ? LIMIT 1')
    .bind(usedKey).first();
  if (alreadyUsed) {
    return { valid: false, message: `${label} already used. Please request a new one.` };
  }
  await db.prepare('INSERT INTO rate_limits (key, ts) VALUES (?, ?)').bind(usedKey, expiresAtMs).run();
  return { valid: true };
}

export const createCaptchaToken = async (text, secret) => {
  const expiresAt = Date.now() + 5 * 60 * 1000;
  const nonce = crypto.randomUUID().slice(0, 8);
  const codeCommit = await hmacSHA256(secret, `cap:${text.trim().toUpperCase()}:${expiresAt}:${nonce}`);
  const sig = await hmacSHA256(secret, `ctok:${nonce}:${expiresAt}:${codeCommit}`);
  return `${nonce}:${expiresAt}:${codeCommit}:${sig}`;
};

export const verifyCaptchaToken = async (token, userInput, secret, db = null) => {
  if (!token || !userInput)
    return { valid: false, message: 'CAPTCHA code is required.' };

  const parts = token.split(':');
  if (parts.length !== 4)
    return { valid: false, message: 'Invalid CAPTCHA. Please refresh and try again.' };

  const [nonce, expiresAtStr, codeCommit, sig] = parts;
  const expiresAtMs = parseInt(expiresAtStr, 10);
  if (!Number.isFinite(expiresAtMs) || Date.now() > expiresAtMs)
    return { valid: false, message: 'CAPTCHA expired. Please refresh and try again.' };

  const expectedSig = await hmacSHA256(secret, `ctok:${nonce}:${expiresAtMs}:${codeCommit}`);
  if (!timingSafeEqualStr(sig, expectedSig))
    return { valid: false, message: 'CAPTCHA security check failed. Please refresh.' };

  const expectedCommit = await hmacSHA256(secret, `cap:${userInput.trim().toUpperCase()}:${expiresAtMs}:${nonce}`);
  if (!timingSafeEqualStr(codeCommit, expectedCommit))
    return { valid: false, message: 'Incorrect CAPTCHA code. Please try again.' };

  return consumeOneTimeToken(db, sig, expiresAtMs, 'CAPTCHA');
};

const formatOtpSubject = (email, scope = '') => {
  const normalized = email.toLowerCase().trim();
  return scope ? `${String(scope).replace(/:/g, '_')}|${normalized}` : normalized;
};

// ── Email OTP Token (HMAC-SHA256, 5 min expiry) ─────────────────────────────
export const createOtpToken = async (email, otp, secret, scope = '') => {
  const expiresAt = Date.now() + 5 * 60 * 1000;
  const nonce = crypto.randomUUID().slice(0, 8);
  const subject = formatOtpSubject(email, scope);
  const otpCommit = await hmacSHA256(secret, `otp:${subject}:${String(otp).trim()}:${expiresAt}:${nonce}`);
  const sig = await hmacSHA256(secret, `tok:${subject}:${nonce}:${expiresAt}:${otpCommit}`);
  return `${subject}:${nonce}:${expiresAt}:${otpCommit}:${sig}`;
};

async function parseAndVerifyOtpBinding(token, userEmail, secret, scope = '') {
  if (!token || !userEmail)
    return { valid: false, message: 'Email and OTP token are required.' };

  const parts = token.split(':');
  if (parts.length !== 5)
    return { valid: false, message: 'Invalid or malformed OTP token. Please request a new code.' };

  const [storedSubject, nonce, expiresAtStr, otpCommit, sig] = parts;
  const expiresAtMs = parseInt(expiresAtStr, 10);

  if (storedSubject !== formatOtpSubject(userEmail, scope))
    return { valid: false, message: 'Email does not match OTP request. Please request a new code.' };

  if (!Number.isFinite(expiresAtMs) || Date.now() > expiresAtMs)
    return { valid: false, message: 'Verification code has expired. Please request a new one.' };

  const expectedSig = await hmacSHA256(secret, `tok:${storedSubject}:${nonce}:${expiresAtMs}:${otpCommit}`);
  if (!timingSafeEqualStr(sig, expectedSig))
    return { valid: false, message: 'Security check failed. Please request a new code.' };

  return { valid: true, storedSubject, nonce, expiresAtMs, otpCommit, sig };
}

export const verifyOtpTokenBinding = async (token, userEmail, secret, scope = '') => {
  const res = await parseAndVerifyOtpBinding(token, userEmail, secret, scope);
  return res.valid ? { valid: true } : { valid: false, message: res.message };
};

export const verifyOtpToken = async (token, userEmail, userOtp, secret, db = null, scope = '') => {
  if (!token || !userEmail || !userOtp)
    return { valid: false, message: 'Email and 6-digit OTP code are required.' };

  const binding = await parseAndVerifyOtpBinding(token, userEmail, secret, scope);
  if (!binding.valid) return { valid: false, message: binding.message };

  const { storedSubject, nonce, expiresAtMs, otpCommit, sig } = binding;
  const expectedOtpCommit = await hmacSHA256(secret, `otp:${storedSubject}:${String(userOtp).trim()}:${expiresAtMs}:${nonce}`);
  if (!timingSafeEqualStr(otpCommit, expectedOtpCommit))
    return { valid: false, message: 'Invalid verification code. Please check your email and try again.' };

  return consumeOneTimeToken(db, sig, expiresAtMs, 'Verification code');
};

// ── Password Reset JWT Token (15 min expiry) ────────────────────────────────
export const createResetToken = (email, pwSuffix, secret) =>
  signJWT({ email: email.toLowerCase().trim(), purpose: 'password-reset', ps: pwSuffix }, secret, '15m');

export const verifyResetToken = async (token, secret) => {
  try {
    const payload = await verifyJWT(token, secret);
    if (payload.purpose !== 'password-reset' || !payload.email) {
      return { valid: false, message: 'Invalid reset session.' };
    }
    return { valid: true, email: payload.email };
  } catch {
    return { valid: false, message: 'Reset session expired. Please start over.' };
  }
};
