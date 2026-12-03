import { Hono } from 'hono';
import { validate } from '../middleware/validate.js';
import { verifyStaff } from '../middleware/auth.js';
import {
  staffLoginSchema,
  staffGoogleAuthSchema,
  staffProfileSchema,
  staffEmailOtpSchema,
  staffVerifyEmailSchema,
  staffCreateOrderSchema,
  staffUpdateOrderSchema,
  staffPaymentUpdateSchema,
  staffDeliveryStatusSchema,
} from '../validators/staff.js';
import { changePasswordSchema } from '../validators/auth.js';
import {
  updateOrderStageSchema,
  paymentAmountSchema,
  batchPaymentSchema,
  inventoryCreateSchema,
  inventoryUpdateSchema,
} from '../validators/admin.js';
import { comparePassword, hashPassword, signJWT, verifyJWT, passwordVersion, createOtpToken, verifyOtpToken, generateSecureOtp } from '../utils/crypto.js';
import { newId, now } from '../utils/id.js';
import logger, { auditLog } from '../utils/logger.js';
import { checkRateLimit, getClientIP, recordRateLimitAttempt, clearRateLimit, revokeToken } from '../utils/rateLimit.js';
import { calculateOrderAmount } from '../utils/pricing.js';
import { normalizeDesignation, inferDepartment, isProductionRole, isExecutiveRole, PRODUCTION_ROLES, generateCaseId } from '../utils/roles.js';
import { cookieHeader, clearCookieHeader, extractToken } from '../utils/cookies.js';
import { safeWait } from '../utils/worker.js';
import { verifyGoogleIdToken, consumeGoogleCredential } from '../utils/googleAuth.js';
import { sendUnregisteredLoginAdminAlert, sendStaffEmailVerificationOtp, sendStaffEmailChangedNotice } from '../utils/email.js';

const staff = new Hono();

const formatStaffProfile = (row) => ({
  id: row.id,
  username: row.username,
  displayName: row.displayName,
  designation: row.designation,
  employeeId: row.employeeId || '',
  email: row.email || '',
  phone: row.phone || '',
  dob: row.dob || '',
  status: row.status,
  role: 'staff',
});

const requireStaffRoles = (allowedRoles) => async (c, next) => {
  const staffMember = c.get('staff');
  const role = normalizeDesignation(staffMember?.designation || staffMember?.staffRole);
  if (!staffMember || !allowedRoles.includes(role)) {
    return c.json({ message: 'Forbidden: Your staff designation does not have permission for this action.' }, 403);
  }
  await next();
};



// POST /api/staff/login
staff.post('/login', validate(staffLoginSchema), async (c) => {
  const { username, password } = c.get('body');

  const ip = getClientIP(c);
  const normalizedUser = (username || '').trim().toLowerCase();
  const rlKey = `staff-login:${ip}:${normalizedUser}`;
  const rl = await checkRateLimit(c.env.DB, rlKey, {
    windowMs: 15 * 60 * 1000, max: 5, recordOnCheck: false,
  });
  if (!rl.allowed) {
    c.header('Retry-After', String(rl.retryAfterSecs));
    return c.json({
      message: `Too many login attempts. Please try again in ${Math.ceil(rl.retryAfterSecs / 60)} minute(s).`,
      retryAfter: rl.retryAfterSecs,
    }, 429);
  }

  const row = await c.env.DB.prepare(
    'SELECT * FROM staff WHERE username = ? COLLATE NOCASE'
  ).bind(username).first();
  if (!row) {
    await recordRateLimitAttempt(c.env.DB, rlKey);
    return c.json({ message: 'Invalid staff credentials.' }, 401);
  }
  if (row.status !== 'active')
    return c.json({ message: 'Staff account is inactive.' }, 403);

  const valid = await comparePassword(password, row.password);
  if (!valid) {
    await recordRateLimitAttempt(c.env.DB, rlKey);
    return c.json({ message: 'Invalid staff credentials.' }, 401);
  }

  await clearRateLimit(c.env.DB, rlKey);

  const token = await signJWT(
    { id: row.id, role: 'staff', username: row.username, pv: passwordVersion(row.password) },
    c.env.STAFF_JWT_SECRET,
    '7d'
  );

  auditLog('STAFF_LOGIN', { username: row.username });
  c.header('Set-Cookie', cookieHeader('dentzy_staff_jwt', token, 7 * 24 * 60 * 60 * 1000, c.env));
  return c.json({ staff: formatStaffProfile(row) });
});

// POST /api/staff/google
staff.post('/google', validate(staffGoogleAuthSchema), async (c) => {
  if (!c.env.STAFF_JWT_SECRET) {
    logger.error('STAFF_JWT_SECRET is not configured');
    return c.json({ message: 'Staff authentication is not configured.' }, 500);
  }

  const { credential } = c.get('body');
  const ip = getClientIP(c);
  const userAgent = c.req.header('user-agent') || '';
  const windowMs = 15 * 60 * 1000;
  const ipRlKey = `staff-google-ip:${ip}`;

  try {
    const ipRl = await checkRateLimit(c.env.DB, ipRlKey, { windowMs, max: 10, recordOnCheck: false });
    if (!ipRl.allowed) {
      c.header('Retry-After', String(ipRl.retryAfterSecs));
      return c.json({
        message: `Too many sign-in attempts. Please try again in ${Math.ceil(ipRl.retryAfterSecs / 60)} minute(s).`,
        retryAfter: ipRl.retryAfterSecs,
      }, 429);
    }

    const verified = await verifyGoogleIdToken(credential, c.env, { requireSub: true });
    if (!verified.ok) {
      if (verified.status !== 500) {
        await recordRateLimitAttempt(c.env.DB, ipRlKey);
      }
      return c.json({ message: verified.message }, verified.status);
    }

    const googleUser = verified.user;
    const emailRlKey = `staff-google-email:${googleUser.email}`;
    const emailRl = await checkRateLimit(c.env.DB, emailRlKey, { windowMs, max: 5, recordOnCheck: false });
    if (!emailRl.allowed) {
      c.header('Retry-After', String(emailRl.retryAfterSecs));
      return c.json({
        message: `Too many sign-in attempts for this account. Please try again in ${Math.ceil(emailRl.retryAfterSecs / 60)} minute(s).`,
        retryAfter: emailRl.retryAfterSecs,
      }, 429);
    }

    const denyWithAlert = async ({ status, error, message, auditAction, auditMeta = {}, reason, extraNote = '' }) => {
      await Promise.all([
        recordRateLimitAttempt(c.env.DB, ipRlKey),
        recordRateLimitAttempt(c.env.DB, emailRlKey),
      ]);
      auditLog(auditAction, { email: googleUser.email, ip, ...auditMeta });
      safeWait(c, sendUnregisteredLoginAdminAlert({
        env: c.env,
        db: c.env.DB,
        portal: 'Staff Portal',
        email: googleUser.email,
        name: googleUser.name,
        ip,
        userAgent,
        reason,
        extraNote,
      }));
      return c.json({ error, message }, status);
    };

    const res = await c.env.DB.prepare(
      'SELECT * FROM staff WHERE LOWER(TRIM(email)) = ? LIMIT 2'
    ).bind(googleUser.email).all();
    const rows = res?.results || [];

    if (rows.length === 0) {
      const dentistRow = await c.env.DB.prepare(
        'SELECT id, status FROM users WHERE email = ?'
      ).bind(googleUser.email).first();
      return denyWithAlert({
        status: 403,
        error: 'STAFF_NOT_REGISTERED',
        message: 'Access denied. This Google account is not registered as Dentzy lab staff. Contact your administrator.',
        auditAction: 'STAFF_GOOGLE_LOGIN_UNREGISTERED',
        reason: 'Unregistered Google account attempted Staff Portal sign-in',
        extraNote: dentistRow
          ? `Note: Email matches a registered Dentist clinic account (status: ${dentistRow.status || 'unknown'}).`
          : '',
      });
    }

    if (rows.length > 1) {
      return denyWithAlert({
        status: 409,
        error: 'STAFF_EMAIL_CONFLICT',
        message: 'Account email configuration conflict. Please contact your administrator.',
        auditAction: 'STAFF_GOOGLE_LOGIN_AMBIGUOUS_EMAIL',
        auditMeta: { count: rows.length },
        reason: 'Duplicate staff email conflict blocked Google sign-in',
      });
    }

    const row = rows[0];

    if (isExecutiveRole(row.designation)) {
      return denyWithAlert({
        status: 403,
        error: 'EXECUTIVE_PASSWORD_ONLY',
        message: 'Executive accounts (CEO / CTO) must sign in using username and password.',
        auditAction: 'STAFF_GOOGLE_LOGIN_EXECUTIVE_BLOCKED',
        auditMeta: { staffId: row.id, username: row.username, designation: row.designation },
        reason: `Executive account (${row.designation}) attempted Staff Google Sign-In (password-only policy)`,
      });
    }

    if (row.status !== 'active') {
      return denyWithAlert({
        status: 403,
        error: 'STAFF_INACTIVE',
        message: 'Your staff account is inactive. Please contact your administrator.',
        auditAction: 'STAFF_GOOGLE_LOGIN_INACTIVE',
        auditMeta: { staffId: row.id, username: row.username },
        reason: `Inactive/archived staff (@${row.username}) attempted Staff Google Sign-In`,
      });
    }

    const subMismatchArgs = {
      status: 403,
      error: 'GOOGLE_ACCOUNT_MISMATCH',
      message: 'This email is linked to a different Google account. Contact your administrator.',
      auditAction: 'STAFF_GOOGLE_SUB_MISMATCH',
      auditMeta: { staffId: row.id },
      reason: 'Google account identity (sub) mismatch against pinned staff record',
    };

    const existingSub = (row.google_sub || '').trim();
    if (existingSub && existingSub !== googleUser.sub) {
      return denyWithAlert(subMismatchArgs);
    }

    if (!existingSub) {
      const { meta } = await c.env.DB.prepare(
        "UPDATE staff SET google_sub = ?, updatedAt = ? WHERE id = ? AND (google_sub = '' OR google_sub IS NULL)"
      ).bind(googleUser.sub, now(), row.id).run();
      if (!meta?.changes) {
        const refreshed = await c.env.DB.prepare(
          'SELECT google_sub FROM staff WHERE id = ?'
        ).bind(row.id).first();
        if ((refreshed?.google_sub || '').trim() !== googleUser.sub) {
          return denyWithAlert(subMismatchArgs);
        }
      }
    }

    const fresh = await consumeGoogleCredential(c.env.DB, googleUser.tokenHash, googleUser.expMs);
    if (!fresh) {
      return c.json({ message: 'Google login session already used. Please sign in again.' }, 401);
    }

    await Promise.all([
      clearRateLimit(c.env.DB, ipRlKey),
      clearRateLimit(c.env.DB, emailRlKey),
    ]);

    const token = await signJWT(
      { id: row.id, role: 'staff', username: row.username, pv: passwordVersion(row.password) },
      c.env.STAFF_JWT_SECRET,
      '7d'
    );

    c.header('Set-Cookie', cookieHeader('dentzy_staff_jwt', token, 7 * 24 * 60 * 60 * 1000, c.env));
    c.header('Set-Cookie', clearCookieHeader('dentzy_jwt', c.env), { append: true });
    c.header('Set-Cookie', clearCookieHeader('dentzy_admin_jwt', c.env), { append: true });

    auditLog('STAFF_LOGIN_GOOGLE', { staffId: row.id, username: row.username });
    return c.json({ staff: formatStaffProfile(row) });
  } catch (err) {
    logger.error('Staff Google login error', { error: err.message });
    return c.json({ message: 'Server error during sign-in. Please try again.' }, 500);
  }
});

// POST /api/staff/logout
staff.post('/logout', async (c) => {
  const token = extractToken(c, 'dentzy_staff_jwt');
  if (token && c.env.STAFF_JWT_SECRET) {
    try {
      const payload = await verifyJWT(token, c.env.STAFF_JWT_SECRET);
      await revokeToken(c.env.DB, payload.jti, 7 * 24 * 60 * 60 * 1000);
    } catch {}
  }
  c.header('Set-Cookie', clearCookieHeader('dentzy_staff_jwt', c.env));
  return c.json({ message: 'Staff logged out successfully.' });
});

// GET /api/staff/me
staff.get('/me', verifyStaff(), async (c) => {
  const staffMember = c.get('staff');
  const row = await c.env.DB.prepare(
    'SELECT id, username, displayName, designation, employeeId, email, phone, dob, status FROM staff WHERE id = ?'
  ).bind(staffMember.id).first();
  if (!row) return c.json({ message: 'Staff not found.' }, 404);

  // Sliding Session: Issue a fresh 7-day token on every /me fetch
  const pv = c.get('staffPv');
  const token = await signJWT(
    { id: row.id, role: 'staff', username: row.username, ...(pv ? { pv } : {}) },
    c.env.STAFF_JWT_SECRET,
    '7d'
  );
  c.header('Set-Cookie', cookieHeader('dentzy_staff_jwt', token, 7 * 24 * 60 * 60 * 1000, c.env));

  return c.json({ staff: { ...row, role: 'staff' } });
});

// GET /api/staff/notice — fetch broadcast notice for authenticated staff
export const DEFAULT_STAFF_NOTICE_MESSAGES = [
  'Welcome to Dentzy Lab Operations Portal',
  'Ensure all case scans & QC checklists are logged before dispatch',
  'Priority cases marked Urgent must be completed within 24 hours',
  'Standard daily shift handover meeting at 6:00 PM',
  'Lab Support & Rush Desk hotline: +91 9503668112',
];

function checkStaffBirthdayIST(dob) {
  if (!dob || typeof dob !== 'string') return { isBirthday: false, todayIST: null };
  const parts = dob.trim().slice(0, 10).split('-');
  if (parts.length < 3) return { isBirthday: false, todayIST: null };
  const dobMonth = parseInt(parts[1], 10);
  const dobDay = parseInt(parts[2], 10);
  if (!dobMonth || !dobDay) return { isBirthday: false, todayIST: null };

  const todayIST = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const [, istMonth, istDay] = todayIST.split('-').map(Number);
  return { isBirthday: dobMonth === istMonth && dobDay === istDay, todayIST };
}

// GET /api/staff/notice — fetch broadcast notice + private IST birthday greeting for authenticated staff
staff.get('/notice', verifyStaff(), async (c) => {
  const staffMember = c.get('staff');
  const { isBirthday, todayIST } = checkStaffBirthdayIST(staffMember?.dob);
  const staffName = (staffMember?.displayName || staffMember?.username || 'Team Member').trim();
  const birthdayMsg = `🎂 Happy Birthday, ${staffName}! Wishing you a wonderful year ahead from the Dentzy team!`;

  try {
    const row = await c.env.DB.prepare(
      'SELECT value, updated_at FROM app_settings WHERE key = ?'
    ).bind('staff_notice_bar').first();

    let enabled = true;
    let baseMessages = [...DEFAULT_STAFF_NOTICE_MESSAGES];
    let updatedAt = undefined;

    if (row?.value) {
      const notice = JSON.parse(row.value);
      enabled = notice.enabled !== false;
      baseMessages = Array.isArray(notice.messages) && notice.messages.length > 0
        ? notice.messages
        : (notice.message ? [notice.message] : DEFAULT_STAFF_NOTICE_MESSAGES);
      updatedAt = row.updated_at;
    }

    const finalMessages = isBirthday ? [birthdayMsg, ...baseMessages] : baseMessages;
    return c.json({
      enabled: isBirthday ? true : enabled,
      isBirthday,
      birthdayDate: todayIST,
      messages: finalMessages,
      message: finalMessages[0] || '',
      updatedAt,
    });
  } catch {
    const fallbackMessages = isBirthday ? [birthdayMsg, ...DEFAULT_STAFF_NOTICE_MESSAGES] : DEFAULT_STAFF_NOTICE_MESSAGES;
    return c.json({
      enabled: true,
      isBirthday,
      birthdayDate: todayIST,
      messages: fallbackMessages,
      message: fallbackMessages[0],
    });
  }
});

// PUT /api/staff/profile
staff.put('/profile', verifyStaff(), validate(staffProfileSchema), async (c) => {
  try {
    const staffId = c.get('staff').id;
    const { displayName, email, phone, dob } = c.get('body');

    const currentRow = await c.env.DB.prepare(
      'SELECT email FROM staff WHERE id = ?'
    ).bind(staffId).first();
    if (!currentRow) return c.json({ message: 'Staff not found.' }, 404);

    if (email !== undefined) {
      const incomingEmail = email.trim().toLowerCase();
      const currentEmail = (currentRow.email || '').trim().toLowerCase();
      if (incomingEmail !== currentEmail) {
        return c.json({
          code: 'EMAIL_CHANGE_REQUIRES_OTP',
          message: 'Please verify your new email address with a verification code before saving.',
        }, 400);
      }
    }

    const ts = now();
    const { meta } = await c.env.DB.prepare(
      'UPDATE staff SET displayName = ?, phone = ?, dob = ?, updatedAt = ? WHERE id = ?'
    ).bind(displayName || '', phone || '', dob || '', ts, staffId).run();

    if (!meta.changes) return c.json({ message: 'Staff not found.' }, 404);

    const updated = await c.env.DB.prepare(
      'SELECT id, username, displayName, designation, employeeId, email, phone, dob, status FROM staff WHERE id = ?'
    ).bind(staffId).first();
    auditLog('STAFF_PROFILE_UPDATED', { staffId });

    return c.json({ message: 'Profile updated.', staff: formatStaffProfile(updated) });
  } catch (err) {
    logger.error('Staff profile update error', { error: err.message });
    return c.json({ message: 'Failed to update profile.' }, 500);
  }
});

// POST /api/staff/profile/email-otp
staff.post('/profile/email-otp', verifyStaff(), validate(staffEmailOtpSchema), async (c) => {
  if (!c.env.STAFF_JWT_SECRET) {
    logger.error('STAFF_JWT_SECRET is not configured');
    return c.json({ message: 'Staff authentication is not configured.' }, 500);
  }

  try {
    const staffId = c.get('staff').id;
    const { email } = c.get('body');
    const ip = getClientIP(c);
    const windowMs = 15 * 60 * 1000;

    const [rlStaff, rlIp] = await Promise.all([
      checkRateLimit(c.env.DB, `staff-email-otp:${staffId}`, { windowMs, max: 3 }),
      checkRateLimit(c.env.DB, `staff-email-otp-ip:${ip}`, { windowMs, max: 10 }),
    ]);
    if (!rlStaff.allowed || !rlIp.allowed) {
      const retryAfterSecs = !rlStaff.allowed ? rlStaff.retryAfterSecs : rlIp.retryAfterSecs;
      c.header('Retry-After', String(retryAfterSecs));
      return c.json({
        message: 'Too many verification code requests. Please wait before trying again.',
        retryAfter: retryAfterSecs,
      }, 429);
    }

    const row = await c.env.DB.prepare(
      'SELECT email, displayName, username FROM staff WHERE id = ?'
    ).bind(staffId).first();
    if (!row) return c.json({ message: 'Staff not found.' }, 404);

    const currentEmail = (row.email || '').trim().toLowerCase();
    if (email === currentEmail) {
      return c.json({ message: 'This email address is already saved on your account.' }, 400);
    }

    const duplicate = await c.env.DB.prepare(
      'SELECT id FROM staff WHERE LOWER(TRIM(email)) = ? AND id != ? LIMIT 1'
    ).bind(email, staffId).first();
    if (duplicate) {
      return c.json({ message: 'This email address is already assigned to another staff member.' }, 409);
    }

    const otp = generateSecureOtp(6);
    const otpToken = await createOtpToken(email, otp, c.env.STAFF_JWT_SECRET, `staff-email-${staffId}`);
    const emailRes = await sendStaffEmailVerificationOtp({
      env: c.env,
      to: email,
      displayName: row.displayName || row.username || 'Team Member',
      otp,
    });
    if (!emailRes?.success) {
      logger.error('Failed to send staff email verification OTP', { staffId, error: emailRes?.error });
      return c.json({ message: 'Failed to send verification code. Please try again later.' }, 500);
    }

    auditLog('STAFF_EMAIL_OTP_SENT', { staffId, email });
    return c.json({
      success: true,
      message: 'Verification code sent to your new email.',
      otpToken,
      expiresIn: 300,
    });
  } catch (err) {
    logger.error('Staff email OTP error', { error: err.message });
    return c.json({ message: 'Failed to send verification code.' }, 500);
  }
});

// POST /api/staff/profile/verify-email
staff.post('/profile/verify-email', verifyStaff(), validate(staffVerifyEmailSchema), async (c) => {
  if (!c.env.STAFF_JWT_SECRET) {
    logger.error('STAFF_JWT_SECRET is not configured');
    return c.json({ message: 'Staff authentication is not configured.' }, 500);
  }

  try {
    const staffId = c.get('staff').id;
    const { email, otp, otpToken } = c.get('body');
    const ip = getClientIP(c);
    const windowMs = 15 * 60 * 1000;

    const [rlStaff, rlIp] = await Promise.all([
      checkRateLimit(c.env.DB, `staff-email-verify:${staffId}`, { windowMs, max: 5 }),
      checkRateLimit(c.env.DB, `staff-email-verify-ip:${ip}`, { windowMs, max: 15 }),
    ]);
    if (!rlStaff.allowed || !rlIp.allowed) {
      const retryAfterSecs = !rlStaff.allowed ? rlStaff.retryAfterSecs : rlIp.retryAfterSecs;
      c.header('Retry-After', String(retryAfterSecs));
      return c.json({
        message: 'Too many verification attempts. Please request a new code.',
        retryAfter: retryAfterSecs,
      }, 429);
    }

    const otpResult = await verifyOtpToken(otpToken, email, otp, c.env.STAFF_JWT_SECRET, c.env.DB, `staff-email-${staffId}`);
    if (!otpResult.valid) {
      return c.json({ message: otpResult.message }, 400);
    }

    const duplicate = await c.env.DB.prepare(
      'SELECT id FROM staff WHERE LOWER(TRIM(email)) = ? AND id != ? LIMIT 1'
    ).bind(email, staffId).first();
    if (duplicate) {
      return c.json({ message: 'This email address is already assigned to another staff member.' }, 409);
    }

    const currentRow = await c.env.DB.prepare(
      'SELECT email, displayName, username FROM staff WHERE id = ?'
    ).bind(staffId).first();
    if (!currentRow) return c.json({ message: 'Staff not found.' }, 404);

    const oldEmail = (currentRow.email || '').trim();
    const ts = now();

    try {
      const { meta } = await c.env.DB.prepare(
        "UPDATE staff SET email = ?, google_sub = '', updatedAt = ? WHERE id = ?"
      ).bind(email, ts, staffId).run();
      if (!meta?.changes) return c.json({ message: 'Staff not found.' }, 404);
    } catch (err) {
      if (err.message?.includes('UNIQUE constraint')) {
        return c.json({ message: 'This email address is already assigned to another staff member.' }, 409);
      }
      throw err;
    }

    const updated = await c.env.DB.prepare(
      'SELECT id, username, displayName, designation, employeeId, email, phone, dob, status FROM staff WHERE id = ?'
    ).bind(staffId).first();

    safeWait(c, sendStaffEmailChangedNotice({
      env: c.env,
      oldEmail,
      newEmail: email,
      displayName: updated?.displayName || currentRow.displayName,
      username: updated?.username || currentRow.username,
    }));

    auditLog('STAFF_EMAIL_CHANGED', { staffId, oldEmail, newEmail: email });
    return c.json({
      message: 'Email verified and updated.',
      staff: formatStaffProfile(updated),
    });
  } catch (err) {
    logger.error('Staff verify email error', { error: err.message });
    return c.json({ message: 'Failed to verify and update email.' }, 500);
  }
});

// PUT /api/staff/change-password
staff.put('/change-password', verifyStaff(), validate(changePasswordSchema), async (c) => {
  try {
    const staffId = c.get('staff').id;
    const { currentPassword, newPassword } = c.get('body');
    const rlKey = `staff-pw-change:${staffId}`;

    const rl = await checkRateLimit(c.env.DB, rlKey, { windowMs: 15 * 60 * 1000, max: 5, recordOnCheck: false });
    if (!rl.allowed) {
      c.header('Retry-After', String(rl.retryAfterSecs));
      return c.json({ message: 'Too many password change attempts. Please try again later.', retryAfter: rl.retryAfterSecs }, 429);
    }

    const row = await c.env.DB.prepare('SELECT password FROM staff WHERE id = ?').bind(staffId).first();
    if (!row) return c.json({ message: 'Staff not found.' }, 404);

    const valid = await comparePassword(currentPassword, row.password);
    if (!valid) {
      await recordRateLimitAttempt(c.env.DB, rlKey);
      return c.json({ message: 'Incorrect current password.' }, 401);
    }
    if (currentPassword === newPassword) {
      return c.json({ message: 'New password must be different from your current password.' }, 400);
    }

    await clearRateLimit(c.env.DB, rlKey);
    const hashed = await hashPassword(newPassword);
    const ts = now();
    await c.env.DB.prepare('UPDATE staff SET password = ?, updatedAt = ? WHERE id = ?').bind(hashed, ts, staffId).run();

    auditLog('STAFF_PASSWORD_CHANGED', { staffId });
    return c.json({ message: 'Password updated successfully.' });
  } catch (err) {
    logger.error('Staff password change error', { error: err.message });
    return c.json({ message: 'Failed to update password.' }, 500);
  }
});

// ── Staff Orders ─────────────────────────────────────────────────────────────

// GET /api/staff/orders — staff sees orders (department-scoped for production, read-only financial data)
staff.get('/orders', verifyStaff(), requireStaffRoles(['CEO', 'CTO', 'Receptionist', ...PRODUCTION_ROLES]), async (c) => {
  try {
    const staffMember = c.get('staff');
    const staffId = staffMember.id;
    const filter = c.req.query('filter'); // 'mine' = only assigned to me
    const taskView = c.req.query('taskView'); // 'pending' vs 'all'
    const limit = Math.min(Math.max(parseInt(c.req.query('limit') || '100', 10) || 100, 1), 200);

    let sql = `SELECT o.*, u.name as ownerName, u.clinicName as ownerClinicName,
               u.address as ownerAddress, u.phone as ownerPhone,
               COALESCE(p.amount, 0) as amount,
               COALESCE(p.amount, 0) as paymentAmount,
               COALESCE(p.status, 'Pending') as paymentStatus,
               COALESCE(p.paymentMode, '') as paymentMode,
               COALESCE(p.referenceNumber, '') as referenceNumber,
               COALESCE(p.batchId, '') as batchId,
               p.paidAt
               FROM lab_orders o
               LEFT JOIN users u ON o.ownerId = u.id
               LEFT JOIN payments p ON o.caseId = p.caseId AND o.ownerId = p.ownerId
               WHERE 1=1`;
    const params = [];

    if (staffMember?.designation && isProductionRole(staffMember.designation)) {
      sql += ' AND (o.assigned_department = ? OR o.assigned_staff_id = ?)';
      params.push(normalizeDesignation(staffMember.designation), staffId);
    }

    if (filter === 'mine') {
      sql += ' AND o.assigned_staff_id = ?';
      params.push(staffId);
    }

    if (taskView === 'pending') {
      sql += " AND o.stage IN ('received', 'design', 'production') AND o.status NOT IN ('Completed', 'Cancelled')";
    }

    sql += ' ORDER BY o.createdAt DESC LIMIT ?';
    params.push(limit);

    const { results } = await c.env.DB.prepare(sql).bind(...params).all();
    return c.json({
      orders: (results || []).map(r => {
        let effAmount = Number(r.paymentAmount) || Number(r.amount) || 0;
        if (effAmount <= 0) {
          const calc = calculateOrderAmount(r);
          effAmount = calc.amount;
          safeWait(c, c.env.DB.prepare('UPDATE payments SET amount = ?, updatedAt = ? WHERE caseId = ? AND ownerId = ? AND (amount IS NULL OR amount <= 0)')
            .bind(effAmount, now(), r.caseId, r.ownerId).run());
        }
        return {
          ...r,
          _id: r.id,
          amount: effAmount,
          paymentAmount: effAmount,
          paymentStatus: r.paymentStatus,
          paymentMode: r.paymentMode,
          referenceNumber: r.referenceNumber,
          batchId: r.batchId || '',
          paidAt: r.paidAt,
          owner: {
            name: r.ownerName,
            clinicName: r.ownerClinicName,
            address: r.ownerAddress || '',
            phone: r.ownerPhone || '',
          },
        };
      }),
    });
  } catch (err) {
    logger.error('Staff orders error', { error: err.message });
    return c.json({ message: 'Failed to load orders.' }, 500);
  }
});

// PATCH /api/staff/orders/:id/stage — production/reception/executive stage updates with department isolation
staff.patch('/orders/:id/stage', verifyStaff(), requireStaffRoles(['CEO', 'CTO', 'Receptionist', ...PRODUCTION_ROLES]), validate(updateOrderStageSchema), async (c) => {
  try {
    const orderId = c.req.param('id');
    const staffId = c.get('staff').id;
    const { stage } = c.get('body');

    const existingOrder = await c.env.DB.prepare(
      'SELECT stage, status, assigned_department, assigned_staff_id FROM lab_orders WHERE id = ?'
    ).bind(orderId).first();
    if (!existingOrder) return c.json({ message: 'Order not found.' }, 404);
    if (existingOrder.status === 'Cancelled') {
      return c.json({ message: 'Cannot update production stage of a cancelled order.' }, 400);
    }

    const callerRole = normalizeDesignation(c.get('staff')?.designation);
    if (isProductionRole(callerRole)) {
      // ponytail: block cross-department edits unless directly assigned to this technician
      const orderDept = existingOrder.assigned_department ? normalizeDesignation(existingOrder.assigned_department) : null;
      if (orderDept && orderDept !== callerRole && existingOrder.assigned_staff_id !== staffId) {
        return c.json({ message: 'Forbidden: This order is assigned to a different department.' }, 403);
      }
      if (['dispatched', 'completed'].includes(existingOrder.stage) || existingOrder.status === 'Completed') {
        return c.json({ message: 'Completed or dispatched orders cannot be modified by production staff.' }, 403);
      }
      if (!['received', 'design', 'production', 'qc'].includes(stage)) {
        return c.json({ message: 'Production staff can only advance stages up to QC.' }, 403);
      }
    }

    // ponytail: derive status from stage, same pattern as admin.js
    const status = stage === 'completed' ? 'Completed' : stage === 'received' ? 'Pending' : 'In Progress';
    const ts = now();

    const updates = ['stage = ?', 'status = ?', 'assigned_staff_id = ?', 'updatedAt = ?'];
    const binds = [stage, status, staffId, ts];

    if (stage === 'qc') {
      updates.push('qc_completed_at = ?');
      binds.push(ts);
    } else if (stage === 'dispatched') {
      updates.push('dispatched_at = ?');
      binds.push(ts);
    } else if (stage === 'completed') {
      updates.push('delivered_at = ?');
      binds.push(ts);
    }

    binds.push(orderId);
    const { meta } = await c.env.DB.prepare(
      `UPDATE lab_orders SET ${updates.join(', ')} WHERE id = ?`
    ).bind(...binds).run();
    if (!meta.changes) return c.json({ message: 'Order not found.' }, 404);

    if (stage === 'qc') {
      const order = await c.env.DB.prepare(
        `SELECT o.id, o.caseId, o.patientName, o.dueDate, o.notes, u.name as dentistName, u.clinicName, u.address, u.phone
         FROM lab_orders o
         JOIN users u ON o.ownerId = u.id
         WHERE o.id = ?`
      ).bind(orderId).first();

      if (order) {
        const existingTask = await c.env.DB.prepare(
          'SELECT id FROM delivery_tasks WHERE order_id = ?'
        ).bind(orderId).first();

        if (existingTask) {
          await c.env.DB.prepare(
            `UPDATE delivery_tasks 
             SET status = 'assigned', clinic_name = ?, address = ?, contact_phone = ?, patient_name = ?,
                 case_id = ?, dentist_name = ?, due_date = ?, updated_at = ?
             WHERE id = ?`
          ).bind(
            order.clinicName || 'Dentzy Clinic',
            order.address || '',
            order.phone || '',
            order.patientName || '',
            order.caseId,
            order.dentistName || '',
            order.dueDate || null,
            ts,
            existingTask.id
          ).run();
        } else {
          const taskId = newId();
          await c.env.DB.prepare(
            `INSERT INTO delivery_tasks (
               id, order_id, task_type, status, clinic_name, address, contact_phone,
               patient_name, case_id, notes, created_at, updated_at, dentist_name, due_date
             ) VALUES (?, ?, 'delivery', 'assigned', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            taskId,
            orderId,
            order.clinicName || 'Dentzy Clinic',
            order.address || '',
            order.phone || '',
            order.patientName || '',
            order.caseId,
            order.notes || '',
            ts,
            ts,
            order.dentistName || '',
            order.dueDate || null
          ).run();
        }
      }
    } else if (stage === 'dispatched') {
      try {
        await c.env.DB.prepare(
          "UPDATE delivery_tasks SET status = 'in_progress', updated_at = ? WHERE order_id = ?"
        ).bind(ts, orderId).run();
      } catch {}
    } else if (stage === 'completed') {
      try {
        await c.env.DB.prepare(
          "UPDATE delivery_tasks SET status = 'completed', completed_at = ?, updated_at = ? WHERE order_id = ?"
        ).bind(ts, ts, orderId).run();
      } catch {}
    }

    auditLog('STAFF_ORDER_STAGE_UPDATED', { orderId, newStage: stage, staffId });
    return c.json({ message: `Stage updated to "${stage}".`, stage, status });
  } catch (err) {
    logger.error('Staff stage update error', { error: err.message });
    return c.json({ message: 'Failed to update stage.' }, 500);
  }
});

// POST /api/staff/orders/recalculate-all — backfill missing payments and 0-amount records
staff.post('/orders/recalculate-all', verifyStaff(), requireStaffRoles(['CEO', 'CTO', 'Receptionist']), async (c) => {
  try {
    const sql = `SELECT o.id, o.ownerId, o.patientName, o.caseId, o.serviceType, o.dueDate, o.notes, 
                        o.teeth_data, o.restoration_type, o.service_category, o.createdAt,
                        p.id as paymentId, p.amount as paymentAmount
                 FROM lab_orders o
                 LEFT JOIN payments p ON o.caseId = p.caseId AND o.ownerId = p.ownerId
                 WHERE o.status != 'Cancelled'`;
    const { results } = await c.env.DB.prepare(sql).bind().all();
    const ts = now();
    let inserted = 0;
    let updated = 0;

    for (const order of results) {
      const { amount } = calculateOrderAmount(order);
      if (!order.paymentId) {
        const pid = newId();
        await c.env.DB.prepare(
          `INSERT INTO payments (id, ownerId, patientName, caseId, invoiceNumber, amount, currency, status, invoiceDate, dueDate, description, createdAt, updatedAt)
           VALUES (?, ?, ?, ?, ?, ?, 'INR', 'Pending', ?, ?, '', ?, ?)`
        ).bind(pid, order.ownerId, order.patientName, order.caseId, `INV-${order.caseId}`, amount, order.createdAt || ts, order.dueDate || null, order.createdAt || ts, ts).run();
        inserted++;
      } else if (order.paymentAmount === null || order.paymentAmount <= 0) {
        await c.env.DB.prepare('UPDATE payments SET amount = ?, updatedAt = ? WHERE id = ?').bind(amount, ts, order.paymentId).run();
        updated++;
      }
    }

    auditLog('STAFF_ORDERS_RECALCULATED_ALL', { totalScanned: results.length, inserted, updated, staff: c.get('staff')?.username });
    return c.json({
      message: `Scanned ${results.length} orders: backfilled ${inserted} missing payments and updated ${updated} amounts.`,
      totalScanned: results.length,
      insertedPayments: inserted,
      updatedPayments: updated,
    });
  } catch (error) {
    logger.error('Staff recalculate all orders error', { error: error.message });
    return c.json({ message: 'Failed to recalculate orders.' }, 500);
  }
});

// POST /api/staff/orders — staff (receptionist, admin roles) creates order for dentist
staff.post('/orders', verifyStaff(), requireStaffRoles(['CEO', 'CTO', 'Receptionist']), validate(staffCreateOrderSchema), async (c) => {
  try {
    const body = c.get('body');
    const { dentistId, patientName, serviceType, priority, dueDate, notes, amount } = body;

    const dentist = await c.env.DB.prepare("SELECT id, name, email, status FROM users WHERE id = ?").bind(dentistId).first();
    if (!dentist) return c.json({ message: 'Dentist not found.' }, 404);
    if (dentist.status !== 'approved') return c.json({ message: 'Dentist is not approved.' }, 400);

    // Credit limit check
    const debtRow = await c.env.DB.prepare(
      `SELECT COALESCE(SUM(amount),0) as totalDebt FROM payments WHERE ownerId=? AND status IN ('Pending','Overdue')`
    ).bind(dentistId).first();
    if ((debtRow?.totalDebt || 0) >= 200000) {
      return c.json({ message: 'Credit limit exceeded. Settle outstanding dues before placing new orders.', code: 'CREDIT_LIMIT_EXCEEDED', totalUnpaid: debtRow.totalDebt }, 403);
    }

    const rawTeeth = body.teeth_data ?? body.teeth ?? [];
    const teethJson = typeof rawTeeth === 'string' ? rawTeeth : JSON.stringify(rawTeeth);
    const { amount: autoAmount } = calculateOrderAmount({
      serviceType,
      restoration_type: body.restoration_type,
      service_category: body.service_category,
      productId: body.productId,
      teeth_data: teethJson,
    });
    const finalAmount = amount > 0 ? amount : autoAmount;

    const rawDept = body.assigned_department;
    const assignedDepartment = rawDept ? normalizeDesignation(rawDept) : inferDepartment(body.service_category, serviceType);
    let assignedStaffId = body.assigned_staff_id || null;

    if (assignedStaffId) {
      const targetStaff = await c.env.DB.prepare('SELECT id, status FROM staff WHERE id = ?').bind(assignedStaffId).first();
      if (!targetStaff || targetStaff.status !== 'active') {
        return c.json({ message: 'Assigned staff member not found or inactive.' }, 400);
      }
    } else {
      const activeStaff = await c.env.DB.prepare(
        "SELECT id FROM staff WHERE designation = ? AND status = 'active' ORDER BY updatedAt ASC LIMIT 1"
      ).bind(assignedDepartment).first();
      if (activeStaff?.id) {
        assignedStaffId = activeStaff.id;
      }
    }

    const caseId = generateCaseId();
    const id = newId();
    const ts = now();
    const staffUser = c.get('staff');

    await c.env.DB.prepare(
      `INSERT INTO lab_orders (
         id, ownerId, patientName, caseId, serviceType, status, stage, dueDate, notes,
         priority, createdBy, teeth_data, restoration_type, service_category, is_urgent,
         assigned_department, assigned_staff_id, createdAt, updatedAt
       ) VALUES (?, ?, ?, ?, ?, 'Pending', 'received', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      id, dentistId, patientName, caseId, serviceType,
      dueDate || null, notes || '', priority, staffUser.username || 'staff',
      teethJson, body.restoration_type || serviceType || 'Crown', body.service_category || 'Ceramic',
      priority === 'Urgent' || body.is_urgent ? 1 : 0,
      assignedDepartment, assignedStaffId, ts, ts
    ).run();

    const paymentId = newId();
    await c.env.DB.prepare(
      `INSERT INTO payments (id, ownerId, patientName, caseId, invoiceNumber, amount, currency, status, invoiceDate, dueDate, description, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, 'INR', 'Pending', ?, ?, '', ?, ?)`
    ).bind(paymentId, dentistId, patientName, caseId, `INV-${caseId}`, finalAmount, ts, dueDate || null, ts, ts).run();

    const postDebtRow = await c.env.DB.prepare(
      `SELECT COALESCE(SUM(amount),0) as totalDebt FROM payments WHERE ownerId=? AND status IN ('Pending','Overdue')`
    ).bind(dentistId).first();
    if ((postDebtRow?.totalDebt || 0) >= 200000) {
      await c.env.DB.prepare('DELETE FROM payments WHERE id = ?').bind(paymentId).run();
      await c.env.DB.prepare('DELETE FROM lab_orders WHERE id = ?').bind(id).run();
      return c.json({ message: 'Credit limit exceeded. Settle outstanding dues before placing new orders.', code: 'CREDIT_LIMIT_EXCEEDED', totalUnpaid: postDebtRow.totalDebt }, 403);
    }

    const order = await c.env.DB.prepare('SELECT * FROM lab_orders WHERE id = ?').bind(id).first();

    auditLog('STAFF_ORDER_CREATED', { orderId: id, caseId, dentistId, staffUsername: staffUser.username });

    return c.json({
      message: 'Order created successfully.',
      order: {
        ...order,
        _id: order.id,
        amount: finalAmount,
        paymentAmount: finalAmount,
        paymentStatus: 'Pending',
        owner: { _id: dentist.id, name: dentist.name, email: dentist.email },
      },
    }, 201);
  } catch (err) {
    logger.error('Staff create order error', { error: err.message });
    return c.json({ message: 'Failed to create order.' }, 500);
  }
});

// ── Staff Inventory ──────────────────────────────────────────────────────────

// GET /api/staff/inventory — list all inventory items
staff.get('/inventory', verifyStaff(), async (c) => {
  try {
    const { results } = await c.env.DB.prepare(
      'SELECT * FROM inventory ORDER BY item_name ASC'
    ).all();
    return c.json({ items: results || [] });
  } catch (err) {
    logger.error('Staff inventory list error', { error: err.message });
    return c.json({ message: 'Failed to load inventory.' }, 500);
  }
});

// POST /api/staff/inventory — add new inventory item
staff.post('/inventory', verifyStaff(), requireStaffRoles(['CEO', 'CTO', 'Receptionist']), validate(inventoryCreateSchema), async (c) => {
  try {
    const { item_name, quantity, unit, min_stock } = c.get('body');

    const id = newId();
    const ts = now();
    await c.env.DB.prepare(
      'INSERT INTO inventory (id, item_name, quantity, unit, min_stock, updated_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).bind(id, item_name, quantity, unit, min_stock, c.get('staff').username, ts, ts).run();

    auditLog('INVENTORY_ITEM_ADDED', { id, item_name, staffId: c.get('staff').id });
    return c.json({ message: 'Item added.', item: { id, item_name, quantity, unit, min_stock } }, 201);
  } catch (err) {
    if (err.message?.includes('UNIQUE')) return c.json({ message: 'Item already exists.' }, 409);
    logger.error('Staff inventory add error', { error: err.message });
    return c.json({ message: 'Failed to add item.' }, 500);
  }
});

// PATCH /api/staff/inventory/:id — update stock quantity (+/- adjustment)
staff.patch('/inventory/:id', verifyStaff(), requireStaffRoles(['CEO', 'CTO', 'Receptionist']), validate(inventoryUpdateSchema), async (c) => {
  try {
    const id = c.req.param('id');
    const { quantity, item_name, unit, min_stock } = c.get('body');
    const ts = now();

    const updates = ['updated_at = ?', 'updated_by = ?'];
    const binds = [ts, c.get('staff').username];

    if (quantity !== undefined) { updates.push('quantity = ?'); binds.push(quantity); }
    if (item_name !== undefined) { updates.push('item_name = ?'); binds.push(item_name.trim()); }
    if (unit !== undefined) { updates.push('unit = ?'); binds.push(unit.trim()); }
    if (min_stock !== undefined) { updates.push('min_stock = ?'); binds.push(min_stock); }

    binds.push(id);
    const { meta } = await c.env.DB.prepare(
      `UPDATE inventory SET ${updates.join(', ')} WHERE id = ?`
    ).bind(...binds).run();
    if (!meta.changes) return c.json({ message: 'Item not found.' }, 404);

    auditLog('INVENTORY_UPDATED', { id, staffId: c.get('staff').id });
    return c.json({ message: 'Inventory updated.' });
  } catch (err) {
    logger.error('Staff inventory update error', { error: err.message });
    return c.json({ message: 'Failed to update inventory.' }, 500);
  }
});

// DELETE /api/staff/inventory/:id — remove inventory item
staff.delete('/inventory/:id', verifyStaff(), requireStaffRoles(['CEO', 'CTO', 'Receptionist']), async (c) => {
  try {
    const id = c.req.param('id');
    const { meta } = await c.env.DB.prepare('DELETE FROM inventory WHERE id = ?').bind(id).run();
    if (!meta.changes) return c.json({ message: 'Item not found.' }, 404);
    auditLog('INVENTORY_DELETED', { id, staffId: c.get('staff').id });
    return c.json({ message: 'Item deleted.' });
  } catch (err) {
    logger.error('Staff inventory delete error', { error: err.message });
    return c.json({ message: 'Failed to delete item.' }, 500);
  }
});

// ── Staff Metrics (own stats) ────────────────────────────────────────────────

// GET /api/staff/metrics — staff sees their own stats
staff.get('/metrics', verifyStaff(), async (c) => {
  try {
    const staffId = c.get('staff').id;
    const monthStart = new Date();
    monthStart.setDate(1);
    monthStart.setHours(0, 0, 0, 0);
    const monthStr = monthStart.toISOString();

    // Cases processed this month by this staff
    // ponytail: batch metrics queries into single D1 round-trip
    const datePrefix = monthStart.toISOString().slice(0, 7); // YYYY-MM
    const [countRes, attendanceRes] = await c.env.DB.batch([
      c.env.DB.prepare(
        'SELECT COUNT(*) as count FROM lab_orders WHERE assigned_staff_id = ? AND updatedAt >= ? AND status != \'Cancelled\''
      ).bind(staffId, monthStr),
      c.env.DB.prepare(
        "SELECT COUNT(*) as present FROM staff_attendance WHERE staff_id = ? AND date LIKE ? AND status = 'Present'"
      ).bind(staffId, `${datePrefix}%`),
    ]);
    const myCount = countRes.results[0];
    const attendance = attendanceRes.results[0];

    const halfDays = await c.env.DB.prepare(
      "SELECT COUNT(*) as half FROM staff_attendance WHERE staff_id = ? AND date LIKE ? AND status = 'Half-day'"
    ).bind(staffId, `${datePrefix}%`).first();

    return c.json({
      casesThisMonth: myCount?.count || 0,
      presentDays: attendance?.present || 0,
      halfDays: halfDays?.half || 0,
    });
  } catch (err) {
    logger.error('Staff metrics error', { error: err.message });
    return c.json({ message: 'Failed to load metrics.' }, 500);
  }
});

// ── Staff Dentist Management ─────────────────────────────────────────────────

// GET /api/staff/users — staff sees all approved dentists
staff.get('/users', verifyStaff(), requireStaffRoles(['CEO', 'CTO', 'Receptionist']), async (c) => {
  try {
    const { results } = await c.env.DB.prepare(
      "SELECT id, name, email, phone, clinicName, address, createdAt FROM users WHERE status = 'approved' AND COALESCE(adminNote, '') NOT LIKE 'ACCOUNT_CLOSED%' AND COALESCE(adminNote, '') NOT LIKE 'ACCOUNT_ARCHIVED%' AND COALESCE(email, '') NOT LIKE '%@dentzy.invalid' ORDER BY name ASC"
    ).all();
    return c.json({ users: results.map(u => ({ ...u, _id: u.id })) });
  } catch (err) {
    logger.error('Staff users list error', { error: err.message });
    return c.json({ message: 'Failed to load dentists.' }, 500);
  }
});

// GET /api/staff/users/:id — staff sees a specific dentist with orders & payments
staff.get('/users/:id', verifyStaff(), requireStaffRoles(['CEO', 'CTO', 'Receptionist']), async (c) => {
  try {
    const id = c.req.param('id');
    const user = await c.env.DB.prepare(
      "SELECT id, name, email, phone, clinicName, address, createdAt FROM users WHERE id = ? AND status = 'approved'"
    ).bind(id).first();
    if (!user) return c.json({ message: 'Dentist not found.' }, 404);

    const { results: orders } = await c.env.DB.prepare(
      `SELECT o.*, COALESCE(p.amount, 0) as paymentAmount, COALESCE(p.status, 'Pending') as paymentStatus,
       COALESCE(p.paymentMode, '') as paymentMode, COALESCE(p.referenceNumber, '') as referenceNumber,
       COALESCE(p.batchId, '') as batchId, p.paidAt, p.id as paymentId
       FROM lab_orders o LEFT JOIN payments p ON o.caseId = p.caseId AND o.ownerId = p.ownerId
       WHERE o.ownerId = ? ORDER BY o.createdAt DESC`
    ).bind(id).all();

    return c.json({
      user: { ...user, _id: user.id },
      orders: orders.map(o => {
        let effAmount = Number(o.paymentAmount) || 0;
        if (effAmount <= 0) {
          const calc = calculateOrderAmount(o);
          effAmount = calc.amount;
          safeWait(c, c.env.DB.prepare('UPDATE payments SET amount = ?, updatedAt = ? WHERE caseId = ? AND ownerId = ? AND (amount IS NULL OR amount <= 0)')
            .bind(effAmount, now(), o.caseId, o.ownerId).run());
        }
        return {
          ...o,
          _id: o.id,
          amount: effAmount,
          paymentAmount: effAmount,
          paymentStatus: o.paymentStatus,
          paymentMode: o.paymentMode,
          referenceNumber: o.referenceNumber,
          batchId: o.batchId || '',
          paymentId: o.paymentId || '',
          paidAt: o.paidAt,
        };
      }),
    });
  } catch (err) {
    logger.error('Staff user detail error', { error: err.message });
    return c.json({ message: 'Failed to load dentist details.' }, 500);
  }
});

// PATCH /api/staff/orders/:id — staff can update order fields (status, dueDate, notes, priority)
staff.patch('/orders/:id', verifyStaff(), requireStaffRoles(['CEO', 'CTO', 'Receptionist']), validate(staffUpdateOrderSchema), async (c) => {
  try {
    const orderId = c.req.param('id');
    const existing = await c.env.DB.prepare('SELECT id, status FROM lab_orders WHERE id = ?').bind(orderId).first();
    if (!existing) return c.json({ message: 'Order not found.' }, 404);
    if (existing.status === 'Cancelled') {
      return c.json({ message: 'Cannot modify a cancelled order.' }, 400);
    }

    const { status, dueDate, notes, priority } = c.get('body');
    const ts = now();

    const updates = ['updatedAt = ?'];
    const binds = [ts];

    if (status !== undefined) { updates.push('status = ?'); binds.push(status); }
    if (dueDate !== undefined) { updates.push('dueDate = ?'); binds.push(dueDate); }
    if (notes !== undefined) { updates.push('notes = ?'); binds.push(notes); }
    if (priority !== undefined) { updates.push('priority = ?'); binds.push(priority); }

    binds.push(orderId);
    const { meta } = await c.env.DB.prepare(
      `UPDATE lab_orders SET ${updates.join(', ')} WHERE id = ?`
    ).bind(...binds).run();
    if (!meta.changes) return c.json({ message: 'Order not found.' }, 404);

    auditLog('STAFF_ORDER_UPDATED', { orderId, staffId: c.get('staff').id });
    return c.json({ message: 'Order updated.' });
  } catch (err) {
    logger.error('Staff order update error', { error: err.message });
    return c.json({ message: 'Failed to update order.' }, 500);
  }
});

// GET /api/staff/payments — staff sees all payments
staff.get('/payments', verifyStaff(), requireStaffRoles(['CEO', 'CTO', 'Receptionist']), async (c) => {
  try {
    const dentistId = c.req.query('dentistId');
    const month = c.req.query('month');
    const status = c.req.query('status');
    let sql = `SELECT p.*, u.name as ownerName, u.email as ownerEmail, u.clinicName as ownerClinicName,
               o.serviceType as orderServiceType
               FROM payments p
               LEFT JOIN users u ON p.ownerId = u.id
               LEFT JOIN lab_orders o ON p.caseId = o.caseId AND p.ownerId = o.ownerId
               WHERE 1=1`;
    const params = [];
    if (status && status !== 'all') {
      sql += ' AND p.status = ?';
      params.push(status);
    }
    if (dentistId) {
      sql += ' AND p.ownerId = ?';
      params.push(dentistId);
    }
    if (month && /^\d{4}-\d{2}$/.test(month)) {
      sql += ' AND p.createdAt LIKE ?';
      params.push(`${month}%`);
    }
    sql += ' ORDER BY p.createdAt DESC LIMIT 200';
    const { results } = await c.env.DB.prepare(sql).bind(...params).all();
    return c.json({
      payments: results.map(r => {
        let effAmount = Number(r.amount) || 0;
        if (effAmount <= 0) {
          const calc = calculateOrderAmount(r);
          effAmount = calc.amount;
        }
        return {
          ...r,
          _id: r.id,
          amount: effAmount,
          serviceType: r.orderServiceType || 'Other',
          paymentStatus: r.status || 'Pending',
          owner: { name: r.ownerName, email: r.ownerEmail, clinicName: r.ownerClinicName },
        };
      }),
    });
  } catch (err) {
    logger.error('Staff payments list error', { error: err.message });
    return c.json({ message: 'Failed to load payments.' }, 500);
  }
});

// PATCH /api/staff/payments/:id/amount — staff updates payment amount
staff.patch('/payments/:id/amount', verifyStaff(), requireStaffRoles(['CEO', 'CTO', 'Receptionist']), validate(paymentAmountSchema), async (c) => {
  try {
    const id = c.req.param('id');
    const { amount } = c.get('body');

    // Guard: check if payment or associated order is cancelled
    const existing = await c.env.DB.prepare('SELECT id, status FROM payments WHERE id = ? OR caseId = ?').bind(id, id).first();
    if (existing?.status === 'Cancelled') {
      return c.json({ message: 'Cannot update payment amount for a cancelled order.' }, 400);
    }
    if (!existing) {
      const orderCheck = await c.env.DB.prepare('SELECT id, caseId, status FROM lab_orders WHERE id = ?').bind(id).first();
      if (orderCheck?.status === 'Cancelled') {
        return c.json({ message: 'Cannot update payment amount for a cancelled order.' }, 400);
      }
    }

    const ts = now();
    let res = await c.env.DB.prepare('UPDATE payments SET amount = ?, updatedAt = ? WHERE id = ?').bind(amount, ts, id).run();
    if (!res.meta.changes) {
      res = await c.env.DB.prepare('UPDATE payments SET amount = ?, updatedAt = ? WHERE caseId = ?').bind(amount, ts, id).run();
    }
    if (!res.meta.changes) {
      const order = await c.env.DB.prepare('SELECT caseId FROM lab_orders WHERE id = ?').bind(id).first();
      if (order) {
        res = await c.env.DB.prepare('UPDATE payments SET amount = ?, updatedAt = ? WHERE caseId = ?').bind(amount, ts, order.caseId).run();
      }
    }
    if (!res.meta.changes) {
      return c.json({ message: 'Payment record not found.' }, 404);
    }

    auditLog('STAFF_PAYMENT_AMOUNT_UPDATED', { id, amount, staffUsername: c.get('staff').username });
    return c.json({ message: `Amount updated to ₹${amount.toLocaleString('en-IN')}.`, amount });
  } catch (error) {
    logger.error('Staff update payment amount error', { error: error.message });
    return c.json({ message: 'Failed to update payment amount.' }, 500);
  }
});

// PATCH /api/staff/payments/:id — staff updates payment status
staff.patch('/payments/:id', verifyStaff(), requireStaffRoles(['CEO', 'CTO', 'Receptionist']), validate(staffPaymentUpdateSchema), async (c) => {
  try {
    const id = c.req.param('id');
    const existingPayment = await c.env.DB.prepare('SELECT id, status FROM payments WHERE id = ?').bind(id).first();
    if (!existingPayment) return c.json({ message: 'Payment not found.' }, 404);
    if (existingPayment.status === 'Cancelled') {
      return c.json({ message: 'Cannot update payment status for a cancelled record.' }, 400);
    }

    const { status, paymentMode, referenceNumber } = c.get('body');
    const ts = now();

    const updates = ['status = ?', 'updatedAt = ?'];
    const binds = [status, ts];

    if (paymentMode !== undefined) { updates.push('paymentMode = ?'); binds.push(paymentMode); }
    if (referenceNumber !== undefined) { updates.push('referenceNumber = ?'); binds.push(referenceNumber); }
    if (status === 'Paid') { updates.push('paidAt = ?'); binds.push(ts); }
    else { updates.push('paidAt = ?'); binds.push(null); }

    binds.push(id);
    const { meta } = await c.env.DB.prepare(
      `UPDATE payments SET ${updates.join(', ')} WHERE id = ?`
    ).bind(...binds).run();
    if (!meta.changes) return c.json({ message: 'Payment not found.' }, 404);

    auditLog('STAFF_PAYMENT_UPDATED', { paymentId: id, status, staffId: c.get('staff').id });
    return c.json({ message: `Payment marked as ${status}.` });
  } catch (err) {
    logger.error('Staff payment update error', { error: err.message });
    return c.json({ message: 'Failed to update payment.' }, 500);
  }
});

// POST /api/staff/payments/batch — staff updates multiple orders' payments in one single payment details
staff.post('/payments/batch', verifyStaff(), requireStaffRoles(['CEO', 'CTO', 'Receptionist']), validate(batchPaymentSchema), async (c) => {
  try {
    const { orderIds, paymentIds, status, paymentMode, referenceNumber, notes } = c.get('body');
    const targetIds = Array.from(new Set([...orderIds, ...paymentIds])).filter(Boolean);

    if (targetIds.length === 0) {
      return c.json({ message: 'At least one order or payment ID is required.' }, 400);
    }

    // ponytail: single-tenant batch enforcement + cancelled check before DB write
    const resolvedOwners = new Set();
    for (const id of targetIds) {
      let p = await c.env.DB.prepare('SELECT ownerId, status FROM payments WHERE id = ?').bind(id).first();
      if (!p) {
        const o = await c.env.DB.prepare('SELECT ownerId, status FROM lab_orders WHERE id = ? OR caseId = ?').bind(id, id).first();
        if (o) p = o;
      }
      if (p?.status === 'Cancelled') {
        return c.json({ message: 'Batch payments cannot include cancelled orders or payments.' }, 400);
      }
      if (p?.ownerId) resolvedOwners.add(p.ownerId);
    }
    if (resolvedOwners.size > 1) {
      return c.json({ message: 'Batch payments cannot mix orders from different dentists.' }, 400);
    }

    const ts = now();
    const batchId = 'BATCH-' + Date.now().toString(36).toUpperCase() + '-' + Math.random().toString(36).slice(2, 6).toUpperCase();
    const modeVal = status === 'Pending' ? '' : (paymentMode || '');
    const refVal = status === 'Pending' ? '' : (referenceNumber || '');
    const paidAtVal = status === 'Paid' ? ts : null;
    const descVal = status === 'Pending' ? '' : (notes || '');

    let updatedCount = 0;

    for (const id of targetIds) {
      let payment = await c.env.DB.prepare('SELECT * FROM payments WHERE id = ?').bind(id).first();

      if (!payment) {
        const order = await c.env.DB.prepare('SELECT * FROM lab_orders WHERE id = ? OR caseId = ?').bind(id, id).first();
        if (order) {
          payment = await c.env.DB.prepare('SELECT * FROM payments WHERE caseId = ? AND ownerId = ?').bind(order.caseId, order.ownerId).first();
          if (!payment) {
            const pid = newId();
            await c.env.DB.prepare(
              `INSERT INTO payments (id, ownerId, patientName, caseId, invoiceNumber, amount, currency, status, invoiceDate, dueDate, description, paymentMode, referenceNumber, paidAt, batchId, createdAt, updatedAt)
               VALUES (?, ?, ?, ?, ?, ?, 'INR', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).bind(pid, order.ownerId, order.patientName, order.caseId, `INV-${order.caseId}`, order.amount || 0, status, ts, order.dueDate || null, descVal, modeVal, refVal, paidAtVal, batchId, ts, ts).run();
            updatedCount++;
            continue;
          }
        }
      }

      if (payment) {
        const updates = ['status = ?', 'paymentMode = ?', 'referenceNumber = ?', 'paidAt = ?', 'description = ?', 'batchId = ?', 'updatedAt = ?'];
        const binds = [status, modeVal, refVal, paidAtVal, descVal, batchId, ts, payment.id];
        await c.env.DB.prepare(`UPDATE payments SET ${updates.join(', ')} WHERE id = ?`).bind(...binds).run();
        updatedCount++;
      }
    }

    auditLog('STAFF_BATCH_PAYMENTS_UPDATED', {
      targetCount: targetIds.length,
      updatedCount,
      status,
      paymentMode: modeVal,
      referenceNumber: refVal,
      batchId,
      staffId: c.get('staff').id,
    });

    const modeLabel = modeVal ? ` via ${modeVal}` : '';
    const refLabel = refVal ? ` (Ref: ${refVal})` : '';
    return c.json({
      message: `Updated ${updatedCount} ${updatedCount === 1 ? 'order' : 'orders'} to ${status}${modeLabel}${refLabel}.`,
      updatedCount,
      batchId,
      status,
      paymentMode: modeVal,
      referenceNumber: refVal,
    });
  } catch (err) {
    logger.error('Staff batch payment update error', { error: err.message });
    return c.json({ message: 'Failed to update batch payments.' }, 500);
  }
});

// ── Staff Deliveries (Dispatch & Logistics Queue) ───────────────────────────

// GET /api/staff/deliveries — list post-QC, dispatched, and completed delivery tasks
staff.get('/deliveries', verifyStaff(), requireStaffRoles(['CEO', 'CTO', 'Receptionist', 'Delivery']), async (c) => {
  try {
    const sql = `SELECT o.*, u.name as dentistName, u.clinicName, 
           COALESCE(NULLIF(dt.address, ''), u.address) as deliveryAddress,
           COALESCE(NULLIF(dt.contact_phone, ''), u.phone) as contactPhone,
           dt.status as taskStatus, dt.notes as deliveryNotes, dt.rider_id, dt.completed_at
    FROM lab_orders o
    JOIN users u ON o.ownerId = u.id
    LEFT JOIN delivery_tasks dt ON dt.order_id = o.id
    WHERE o.stage IN ('qc', 'dispatched', 'completed') AND o.status != 'Cancelled'
    ORDER BY CASE WHEN o.stage = 'qc' THEN 0 WHEN o.stage = 'dispatched' THEN 1 ELSE 2 END, o.dueDate ASC, o.updatedAt DESC`;

    const { results } = await c.env.DB.prepare(sql).all();
    const deliveries = (results || []).map(r => {
      const deliveryStatus = r.stage === 'qc'
        ? 'Ready for Pickup (QC Passed)'
        : (r.stage === 'dispatched' ? 'Out for Delivery' : 'Delivered');

      return {
        ...r,
        _id: r.id,
        deliveryStatus,
        owner: {
          name: r.dentistName,
          clinicName: r.clinicName,
          address: r.deliveryAddress || '',
          phone: r.contactPhone || '',
        },
      };
    });

    return c.json({ deliveries, orders: deliveries });
  } catch (err) {
    logger.error('Staff deliveries error', { error: err.message });
    return c.json({ message: 'Failed to load deliveries.' }, 500);
  }
});

// PATCH /api/staff/deliveries/:orderId/status — update delivery dispatch and completion status
staff.patch('/deliveries/:orderId/status', verifyStaff(), requireStaffRoles(['CEO', 'CTO', 'Receptionist', 'Delivery']), validate(staffDeliveryStatusSchema), async (c) => {
  try {
    const orderId = c.req.param('orderId');
    const staffMember = c.get('staff');
    const staffId = staffMember.id;
    const { status, notes } = c.get('body');

    const order = await c.env.DB.prepare(
      `SELECT o.id, o.caseId, o.stage, o.status, o.patientName, o.dueDate, o.notes, u.name as dentistName, u.clinicName, u.address, u.phone
       FROM lab_orders o
       JOIN users u ON o.ownerId = u.id
       WHERE o.id = ? OR o.caseId = ?`
    ).bind(orderId, orderId).first();

    if (!order) {
      return c.json({ message: 'Order not found.' }, 404);
    }
    if (order.status === 'Cancelled') {
      return c.json({ message: 'Cannot update delivery status for a cancelled order.' }, 400);
    }
    if (!['qc', 'dispatched', 'completed'].includes(order.stage)) {
      return c.json({ message: 'Order has not passed QC and cannot be dispatched yet.' }, 400);
    }
    if (order.stage === 'completed' && status !== 'completed') {
      return c.json({ message: 'Completed deliveries cannot be reverted to dispatched.' }, 400);
    }

    const ts = now();
    const existingTask = await c.env.DB.prepare(
      'SELECT id FROM delivery_tasks WHERE order_id = ?'
    ).bind(order.id).first();

    if (status === 'in_progress' || status === 'dispatched') {
      await c.env.DB.prepare(
        "UPDATE lab_orders SET stage = 'dispatched', status = 'In Progress', dispatched_at = ?, updatedAt = ? WHERE id = ?"
      ).bind(ts, ts, order.id).run();

      if (existingTask) {
        const updateSql = notes !== undefined
          ? "UPDATE delivery_tasks SET status = 'in_progress', rider_id = ?, notes = ?, updated_at = ? WHERE id = ?"
          : "UPDATE delivery_tasks SET status = 'in_progress', rider_id = ?, updated_at = ? WHERE id = ?";
        const params = notes !== undefined
          ? [staffId, notes, ts, existingTask.id]
          : [staffId, ts, existingTask.id];
        await c.env.DB.prepare(updateSql).bind(...params).run();
      } else {
        const taskId = newId();
        await c.env.DB.prepare(
          `INSERT INTO delivery_tasks (
             id, order_id, task_type, rider_id, status, clinic_name, address, contact_phone,
             patient_name, case_id, notes, created_at, updated_at, dentist_name, due_date
           ) VALUES (?, ?, 'delivery', ?, 'in_progress', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          taskId, order.id, staffId,
          order.clinicName || 'Dentzy Clinic', order.address || '', order.phone || '',
          order.patientName || '', order.caseId, notes || order.notes || '',
          ts, ts, order.dentistName || '', order.dueDate || null
        ).run();
      }

      auditLog('STAFF_DELIVERY_DISPATCHED', { orderId: order.id, riderId: staffId });
      return c.json({
        message: 'Delivery marked as dispatched.',
        stage: 'dispatched',
        status: 'In Progress',
        deliveryStatus: 'Out for Delivery',
        taskStatus: 'in_progress',
      });
    }

    if (status === 'completed') {
      await c.env.DB.prepare(
        "UPDATE lab_orders SET stage = 'completed', status = 'Completed', delivered_at = ?, updatedAt = ? WHERE id = ?"
      ).bind(ts, ts, order.id).run();

      if (existingTask) {
        const updateSql = notes !== undefined
          ? "UPDATE delivery_tasks SET status = 'completed', completed_at = ?, rider_id = ?, notes = ?, updated_at = ? WHERE id = ?"
          : "UPDATE delivery_tasks SET status = 'completed', completed_at = ?, rider_id = ?, updated_at = ? WHERE id = ?";
        const params = notes !== undefined
          ? [ts, staffId, notes, ts, existingTask.id]
          : [ts, staffId, ts, existingTask.id];
        await c.env.DB.prepare(updateSql).bind(...params).run();
      } else {
        const taskId = newId();
        await c.env.DB.prepare(
          `INSERT INTO delivery_tasks (
             id, order_id, task_type, rider_id, status, clinic_name, address, contact_phone,
             patient_name, case_id, notes, completed_at, created_at, updated_at, dentist_name, due_date
           ) VALUES (?, ?, 'delivery', ?, 'completed', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          taskId, order.id, staffId,
          order.clinicName || 'Dentzy Clinic', order.address || '', order.phone || '',
          order.patientName || '', order.caseId, notes || order.notes || '',
          ts, ts, ts, order.dentistName || '', order.dueDate || null
        ).run();
      }

      auditLog('STAFF_DELIVERY_COMPLETED', { orderId: order.id, riderId: staffId });
      return c.json({
        message: 'Delivery marked as completed.',
        stage: 'completed',
        status: 'Completed',
        deliveryStatus: 'Delivered',
        taskStatus: 'completed',
      });
    }
  } catch (err) {
    logger.error('Staff update delivery status error', { error: err.message });
    return c.json({ message: 'Failed to update delivery status.' }, 500);
  }
});

export default staff;

