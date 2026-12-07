import { Hono } from 'hono';
import { validate } from '../middleware/validate.js';
import { verifyAdmin, adminPasswordVersion } from '../middleware/auth.js';
import {
  adminLoginSchema,
  rejectUserSchema,
  createOrderSchema,
  updateOrderStageSchema,
  updatePaymentStatusSchema,
  createStaffSchema,
  updateMaintenanceSchema,
  paymentAmountSchema,
  batchPaymentSchema,
  editStaffSchema,
  attendanceSchema,
  inventoryCreateSchema,
  inventoryUpdateSchema,
} from '../validators/admin.js';
import { signJWT, verifyJWT, hashPassword } from '../utils/crypto.js';
import { newId, now } from '../utils/id.js';
import logger, { auditLog } from '../utils/logger.js';
import { sendUserApprovedEmail, sendUserRejectedEmail, sendPaymentReminderEmail, sendStaffWelcomeEmail } from '../utils/email.js';
import { checkRateLimit, getClientIP, recordRateLimitAttempt, clearRateLimit, revokeToken } from '../utils/rateLimit.js';
import { calculateOrderAmount } from '../utils/pricing.js';
import { inferDepartment, isExecutiveRole, generateCaseId, escapeLike } from '../utils/roles.js';
import { cookieHeader, clearCookieHeader, extractToken } from '../utils/cookies.js';
import { safeWait } from '../utils/worker.js';

const admin = new Hono();

// -- Doctor Credit Limit Helper -----------------------------------------------
const CREDIT_LIMIT = 200000;

async function getDoctorDebt(db, dentistId) {
  const row = await db.prepare(
    `SELECT COALESCE(SUM(amount),0) as totalDebt FROM payments WHERE ownerId=? AND status IN ('Pending','Overdue')`
  ).bind(dentistId).first();
  return row?.totalDebt || 0;
}



// -- Timing-safe compare -------------------------------------------------------------------
// ponytail: SHA-256 digest comparison -- no length leak, Cloudflare Workers crypto.subtle
async function safeCompare(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const enc2 = new TextEncoder();
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc2.encode(a)),
    crypto.subtle.digest('SHA-256', enc2.encode(b)),
  ]);
  const va = new Uint8Array(ha), vb = new Uint8Array(hb);
  let diff = 0;
  for (let i = 0; i < 32; i++) diff |= va[i] ^ vb[i];
  return diff === 0;
}
// Stage → status sync helper
const stageToStatus = (stage) => {
  if (stage === 'completed') return 'Completed';
  if (stage === 'received') return 'Pending';
  return 'In Progress';
};

// Restore original dentist email from soft-archive adminNote
function extractOriginalEmail(email, adminNote) {
  if (adminNote && (adminNote.startsWith('ACCOUNT_ARCHIVED') || adminNote.startsWith('ACCOUNT_CLOSED'))) {
    const emailMatch = adminNote.match(/email:([^\s|]+)/);
    if (emailMatch?.[1]) return emailMatch[1];
  }
  return email;
}

// Format user row for Admin UI so @dentzy.invalid and raw ACCOUNT_ARCHIVED notes never leak
function formatUserForAdmin(u) {
  if (!u) return u;
  const isArchived =
    u.adminNote?.startsWith('ACCOUNT_ARCHIVED') ||
    u.adminNote?.startsWith('ACCOUNT_CLOSED') ||
    u.email?.includes('@dentzy.invalid');

  const displayEmail = extractOriginalEmail(u.email, u.adminNote);
  let archivedAt = null;
  let archiveReason = null;

  if (isArchived && u.adminNote) {
    const dateMatch = u.adminNote.match(/(?:archivedAt|closedAt):([^\s|]+)/);
    if (dateMatch?.[1]) archivedAt = dateMatch[1];
    archiveReason = u.adminNote.startsWith('ACCOUNT_CLOSED')
      ? 'Closed by Dentist'
      : 'Archived by Admin';
  } else if (isArchived) {
    archiveReason = u.email?.startsWith('closed_') ? 'Closed by Dentist' : 'Archived by Admin';
  }

  return {
    ...u,
    _id: u.id,
    email: displayEmail,
    status: isArchived ? 'archived' : u.status,
    isArchived: Boolean(isArchived),
    archivedAt: archivedAt || (isArchived ? u.updatedAt : null),
    archiveReason,
    adminNote: isArchived ? '' : (u.adminNote || ''),
  };
}

// POST /api/admin/login
admin.post('/login', validate(adminLoginSchema), async (c) => {
  const { username, password } = c.get('body');

  // Rate limit: 5 failed admin login attempts per 15 min per IP+username (and per IP when resolved)
  const ip = getClientIP(c);
  const rlUserKey = `admin-login:${ip}:${username.trim().toLowerCase()}`;
  const rlIpKey = ip !== 'unknown-ip' ? `admin-login-ip:${ip}` : null;
  const checks = [checkRateLimit(c.env.DB, rlUserKey, { windowMs: 15 * 60 * 1000, max: 5, recordOnCheck: false })];
  if (rlIpKey) {
    checks.push(checkRateLimit(c.env.DB, rlIpKey, { windowMs: 15 * 60 * 1000, max: 10, recordOnCheck: false }));
  }
  const rlResults = await Promise.all(checks);
  const blocked = rlResults.find(r => !r.allowed);
  if (blocked) {
    c.header('Retry-After', String(blocked.retryAfterSecs));
    return c.json({ message: `Too many login attempts. Please try again in ${Math.ceil(blocked.retryAfterSecs / 60)} minute(s).`, retryAfter: blocked.retryAfterSecs }, 429);
  }

  if (!c.env.ADMIN_USERNAME || !c.env.ADMIN_PASSWORD || !c.env.ADMIN_JWT_SECRET) {
    logger.error('Admin auth secrets are not configured');
    return c.json({ message: 'Admin authentication is not configured.' }, 500);
  }

  const isUserValid = await safeCompare(username, c.env.ADMIN_USERNAME);
  const isPassValid = await safeCompare(password, c.env.ADMIN_PASSWORD);

  if (!isUserValid || !isPassValid) {
    await recordRateLimitAttempt(c.env.DB, rlUserKey);
    if (rlIpKey) await recordRateLimitAttempt(c.env.DB, rlIpKey);
    return c.json({ message: 'Invalid admin credentials.' }, 401);
  }

  await clearRateLimit(c.env.DB, rlUserKey);
  if (rlIpKey) await clearRateLimit(c.env.DB, rlIpKey);

  const apv = await adminPasswordVersion(c.env.ADMIN_PASSWORD);
  const token = await signJWT({ role: 'admin', username, apv }, c.env.ADMIN_JWT_SECRET, '8h');

  auditLog('ADMIN_LOGIN', { username });
  c.header('Set-Cookie', cookieHeader('dentzy_admin_jwt', token, 8 * 60 * 60 * 1000, c.env));
  return c.json({ admin: { username, role: 'admin' } });
});

// POST /api/admin/logout
admin.post('/logout', async (c) => {
  const token = extractToken(c, 'dentzy_admin_jwt');
  if (token && c.env.ADMIN_JWT_SECRET) {
    try {
      const payload = await verifyJWT(token, c.env.ADMIN_JWT_SECRET);
      await revokeToken(c.env.DB, payload.jti, 8 * 60 * 60 * 1000);
    } catch {}
  }
  c.header('Set-Cookie', clearCookieHeader('dentzy_admin_jwt', c.env));
  return c.json({ message: 'Admin logged out successfully.' });
});

// GET /api/admin/me
admin.get('/me', verifyAdmin(), (c) => c.json({ admin: c.get('admin') }));

// GET /api/admin/stats
admin.get('/stats', verifyAdmin(), async (c) => {
  try {
    const row = await c.env.DB.prepare(`
      SELECT
        COUNT(CASE WHEN COALESCE(adminNote, '') NOT LIKE 'ACCOUNT_CLOSED%' AND COALESCE(adminNote, '') NOT LIKE 'ACCOUNT_ARCHIVED%' AND COALESCE(email, '') NOT LIKE '%@dentzy.invalid' THEN 1 END) as total,
        COALESCE(SUM(CASE WHEN status = 'pending' AND COALESCE(adminNote, '') NOT LIKE 'ACCOUNT_CLOSED%' AND COALESCE(adminNote, '') NOT LIKE 'ACCOUNT_ARCHIVED%' AND COALESCE(email, '') NOT LIKE '%@dentzy.invalid' THEN 1 ELSE 0 END), 0) as pending,
        COALESCE(SUM(CASE WHEN status = 'approved' AND COALESCE(adminNote, '') NOT LIKE 'ACCOUNT_CLOSED%' AND COALESCE(adminNote, '') NOT LIKE 'ACCOUNT_ARCHIVED%' AND COALESCE(email, '') NOT LIKE '%@dentzy.invalid' THEN 1 ELSE 0 END), 0) as approved,
        COALESCE(SUM(CASE WHEN status = 'rejected' AND COALESCE(adminNote, '') NOT LIKE 'ACCOUNT_CLOSED%' AND COALESCE(adminNote, '') NOT LIKE 'ACCOUNT_ARCHIVED%' AND COALESCE(email, '') NOT LIKE '%@dentzy.invalid' THEN 1 ELSE 0 END), 0) as rejected,
        COALESCE(SUM(CASE WHEN COALESCE(adminNote, '') LIKE 'ACCOUNT_CLOSED%' OR COALESCE(adminNote, '') LIKE 'ACCOUNT_ARCHIVED%' OR COALESCE(email, '') LIKE '%@dentzy.invalid' THEN 1 ELSE 0 END), 0) as archived
      FROM users
    `).first();
    return c.json(row);
  } catch (error) {
    logger.error('Admin stats error', { error: error.message });
    return c.json({ message: 'Failed to load stats.' }, 500);
  }
});

// GET /api/admin/users
admin.get('/users', verifyAdmin(), async (c) => {
  try {
    const status = c.req.query('status');
    const sortFields = ['createdAt', 'name', 'email', 'status', 'clinicName'];
    const sort = sortFields.includes(c.req.query('sort')) ? c.req.query('sort') : 'createdAt';
    const order = c.req.query('order') === 'asc' ? 'ASC' : 'DESC';

    let sql = 'SELECT id, name, email, status, adminNote, dob, phone, clinicName, address, createdAt, updatedAt FROM users';
    const params = [];
    if (status === 'archived') {
      sql += " WHERE (COALESCE(adminNote, '') LIKE 'ACCOUNT_CLOSED%' OR COALESCE(adminNote, '') LIKE 'ACCOUNT_ARCHIVED%' OR COALESCE(email, '') LIKE '%@dentzy.invalid')";
    } else if (status === 'rejected') {
      sql += " WHERE status = 'rejected' AND COALESCE(adminNote, '') NOT LIKE 'ACCOUNT_CLOSED%' AND COALESCE(adminNote, '') NOT LIKE 'ACCOUNT_ARCHIVED%' AND COALESCE(email, '') NOT LIKE '%@dentzy.invalid'";
    } else if (status && status !== 'all') {
      sql += " WHERE status = ? AND COALESCE(adminNote, '') NOT LIKE 'ACCOUNT_CLOSED%' AND COALESCE(adminNote, '') NOT LIKE 'ACCOUNT_ARCHIVED%' AND COALESCE(email, '') NOT LIKE '%@dentzy.invalid'";
      params.push(status);
    } else {
      // Default / 'all' tab: strictly exclude all deleted/archived users
      sql += " WHERE COALESCE(adminNote, '') NOT LIKE 'ACCOUNT_CLOSED%' AND COALESCE(adminNote, '') NOT LIKE 'ACCOUNT_ARCHIVED%' AND COALESCE(email, '') NOT LIKE '%@dentzy.invalid'";
    }
    sql += ` ORDER BY ${sort} ${order}`;

    const { results } = await c.env.DB.prepare(sql).bind(...params).all();
    return c.json({ users: results.map(formatUserForAdmin) });
  } catch (error) {
    logger.error('Admin users list error', { error: error.message });
    return c.json({ message: 'Failed to load users.' }, 500);
  }
});

// GET /api/admin/users/approved
admin.get('/users/approved', verifyAdmin(), async (c) => {
  try {
    const { results } = await c.env.DB.prepare(
      "SELECT id, name, email, clinicName FROM users WHERE status = 'approved' AND COALESCE(adminNote, '') NOT LIKE 'ACCOUNT_CLOSED%' AND COALESCE(adminNote, '') NOT LIKE 'ACCOUNT_ARCHIVED%' AND COALESCE(email, '') NOT LIKE '%@dentzy.invalid' ORDER BY name ASC"
    ).all();
    // ponytail: frontend expects `_id` field from MongoDB; map `id` → `_id` for compat
    return c.json({ users: results.map(u => ({ ...u, _id: u.id })) });
  } catch (error) {
    logger.error('Approved users list error', { error: error.message });
    return c.json({ message: 'Failed to load approved users.' }, 500);
  }
});

// GET /api/admin/users/:id
admin.get('/users/:id', verifyAdmin(), async (c) => {
  try {
    const id = c.req.param('id');
    const user = await c.env.DB.prepare(
      'SELECT id, name, email, status, adminNote, dob, phone, clinicName, address, createdAt, updatedAt FROM users WHERE id = ?'
    ).bind(id).first();
    if (!user) return c.json({ message: 'User not found.' }, 404);

    const { results: orders } = await c.env.DB.prepare(
      `SELECT o.*, COALESCE(p.amount, 0) as paymentAmount, COALESCE(p.status, 'Pending') as paymentStatus,
       COALESCE(p.paymentMode, '') as paymentMode, COALESCE(p.referenceNumber, '') as referenceNumber,
       COALESCE(p.batchId, '') as batchId, p.paidAt, p.id as paymentId
       FROM lab_orders o LEFT JOIN payments p ON o.caseId = p.caseId AND o.ownerId = p.ownerId
       WHERE o.ownerId = ? ORDER BY o.createdAt DESC`
    ).bind(id).all();

    return c.json({
      user: formatUserForAdmin(user),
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
  } catch (error) {
    logger.error('Admin getUserById error', { error: error.message });
    return c.json({ message: 'Failed to load user details.' }, 500);
  }
});

// PATCH /api/admin/users/:id/approve
admin.patch('/users/:id/approve', verifyAdmin(), async (c) => {
  try {
    const id = c.req.param('id');
    const existing = await c.env.DB.prepare('SELECT id, email, adminNote FROM users WHERE id = ?').bind(id).first();
    if (!existing) return c.json({ message: 'User not found.' }, 404);
    if (existing.adminNote?.startsWith('ACCOUNT_CLOSED') || existing.adminNote?.startsWith('ACCOUNT_ARCHIVED') || existing.email?.includes('@dentzy.invalid')) {
      return c.json({ message: 'This account has been permanently archived/closed and cannot be modified.' }, 400);
    }

    const ts = now();
    const { meta } = await c.env.DB.prepare(
      "UPDATE users SET status = 'approved', adminNote = '', updatedAt = ? WHERE id = ?"
    ).bind(ts, id).run();
    if (!meta.changes) return c.json({ message: 'User not found.' }, 404);

    const user = await c.env.DB.prepare(
      'SELECT id, name, email, status, adminNote, dob, phone, clinicName, address, createdAt, updatedAt FROM users WHERE id = ?'
    ).bind(id).first();

    auditLog('USER_APPROVED', { userId: id, adminUsername: c.get('admin').username });

    // ponytail: fire-and-forget approval email
    if (c.env.GMAIL_APP_PASSWORD) {
      const work = sendUserApprovedEmail({ env: c.env, user });
      if (c.executionCtx?.waitUntil) c.executionCtx.waitUntil(work);
      else await work;
    }

    return c.json({ message: 'User approved successfully.', user: { ...user, _id: user.id } });
  } catch (error) {
    logger.error('Approve user error', { error: error.message });
    return c.json({ message: 'Failed to approve user.' }, 500);
  }
});

// PATCH /api/admin/users/:id/reject
admin.patch('/users/:id/reject', verifyAdmin(), validate(rejectUserSchema), async (c) => {
  try {
    const id = c.req.param('id');
    const existing = await c.env.DB.prepare('SELECT id, email, adminNote FROM users WHERE id = ?').bind(id).first();
    if (!existing) return c.json({ message: 'User not found.' }, 404);
    if (existing.adminNote?.startsWith('ACCOUNT_CLOSED') || existing.adminNote?.startsWith('ACCOUNT_ARCHIVED') || existing.email?.includes('@dentzy.invalid')) {
      return c.json({ message: 'This account has been permanently archived/closed and cannot be modified.' }, 400);
    }

    const { note } = c.get('body');
    const ts = now();
    const { meta } = await c.env.DB.prepare(
      "UPDATE users SET status = 'rejected', adminNote = ?, updatedAt = ? WHERE id = ?"
    ).bind(note || '', ts, id).run();
    if (!meta.changes) return c.json({ message: 'User not found.' }, 404);

    const user = await c.env.DB.prepare(
      'SELECT id, name, email, status, adminNote, dob, phone, clinicName, address, createdAt, updatedAt FROM users WHERE id = ?'
    ).bind(id).first();

    auditLog('USER_REJECTED', { userId: id, adminUsername: c.get('admin').username });

    // ponytail: fire-and-forget rejection email
    if (c.env.GMAIL_APP_PASSWORD) {
      const work = sendUserRejectedEmail({ env: c.env, user, note: note || '' });
      if (c.executionCtx?.waitUntil) c.executionCtx.waitUntil(work);
      else await work;
    }

    return c.json({ message: 'User rejected.', user: { ...user, _id: user.id } });
  } catch (error) {
    logger.error('Reject user error', { error: error.message });
    return c.json({ message: 'Failed to reject user.' }, 500);
  }
});

// DELETE /api/admin/users/:id — 5-year soft-archive
admin.delete('/users/:id', verifyAdmin(), async (c) => {
  try {
    const id = c.req.param('id');
    const user = await c.env.DB.prepare('SELECT id, name, email, status, adminNote FROM users WHERE id = ?').bind(id).first();
    if (!user) return c.json({ message: 'User not found.' }, 404);
    if (user.adminNote?.startsWith('ACCOUNT_CLOSED') || user.adminNote?.startsWith('ACCOUNT_ARCHIVED') || user.email?.includes('@dentzy.invalid')) {
      return c.json({ message: 'This dentist account is already archived/closed.' }, 400);
    }

    const debtRow = await c.env.DB.prepare(
      "SELECT COALESCE(SUM(amount), 0) AS totalUnpaid FROM payments WHERE ownerId = ? AND status IN ('Pending', 'Overdue')"
    ).bind(id).first();
    const totalUnpaid = Number(debtRow?.totalUnpaid || 0);
    if (totalUnpaid > 0) {
      return c.json({
        message: `Cannot archive dentist account with an outstanding balance of ₹${totalUnpaid.toLocaleString('en-IN')}. Please settle or cancel pending dues first.`,
        code: 'UNPAID_DUES_EXIST',
      }, 400);
    }

    const activeRow = await c.env.DB.prepare(
      "SELECT COUNT(*) AS cnt FROM lab_orders WHERE ownerId = ? AND status IN ('Pending', 'In Progress')"
    ).bind(id).first();
    if ((activeRow?.cnt || 0) > 0) {
      return c.json({
        message: 'Cannot archive dentist account while active orders are in production. Please complete or cancel active orders first.',
        code: 'ACTIVE_ORDERS_EXIST',
      }, 400);
    }

    const ts = now();
    const archivedEmail = `archived_${user.id}_${Date.now()}@dentzy.invalid`;
    const unusableHash = await hashPassword(crypto.randomUUID() + crypto.randomUUID());
    const archiveNote = `ACCOUNT_ARCHIVED_BY_ADMIN | email:${user.email} | archivedAt:${ts}`;

    await c.env.DB.prepare(
      "UPDATE users SET status = 'rejected', adminNote = ?, email = ?, password = ?, updatedAt = ? WHERE id = ?"
    ).bind(archiveNote, archivedEmail, unusableHash, ts, id).run();

    auditLog('USER_DELETED_BY_ADMIN', { userId: id, name: user.name, email: user.email, adminUsername: c.get('admin').username });
    return c.json({ message: 'User deleted successfully.' });
  } catch (error) {
    logger.error('Delete user error', { error: error.message });
    return c.json({ message: 'Failed to delete user.' }, 500);
  }
});

// PATCH /api/admin/users/:id/restore — re-approve an archived/closed dentist account
admin.patch('/users/:id/restore', verifyAdmin(), async (c) => {
  try {
    const id = c.req.param('id');
    const user = await c.env.DB.prepare('SELECT id, name, email, status, adminNote FROM users WHERE id = ?').bind(id).first();
    if (!user) return c.json({ message: 'User not found.' }, 404);

    const isArchived =
      user.adminNote?.startsWith('ACCOUNT_ARCHIVED') ||
      user.adminNote?.startsWith('ACCOUNT_CLOSED') ||
      user.email?.includes('@dentzy.invalid');
    if (!isArchived) {
      return c.json({ message: 'This account is not archived. Use the approve endpoint instead.' }, 400);
    }

    // Extract original email from adminNote
    const originalEmail = extractOriginalEmail(user.email, user.adminNote);
    if (!originalEmail || originalEmail.includes('@dentzy.invalid')) {
      return c.json({ message: 'Cannot restore: original email could not be recovered from archive record.' }, 400);
    }

    // Check no other active account uses this email now
    const conflict = await c.env.DB.prepare(
      "SELECT id FROM users WHERE email = ? AND id != ?"
    ).bind(originalEmail, id).first();
    if (conflict) {
      return c.json({ message: `Cannot restore: another account already uses ${originalEmail}.` }, 409);
    }

    const ts = now();
    // Restore email, set approved, clear archive note; password stays scrambled — dentist must use "Forgot Password"
    await c.env.DB.prepare(
      "UPDATE users SET status = 'approved', email = ?, adminNote = ?, updatedAt = ? WHERE id = ?"
    ).bind(originalEmail, `RESTORED_BY_ADMIN | restoredAt:${ts}`, ts, id).run();

    const restored = await c.env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();

    auditLog('USER_RESTORED_BY_ADMIN', { userId: id, name: user.name, originalEmail, adminUsername: c.get('admin').username });

    // Fire-and-forget approval email so the dentist knows they're back
    try {
      const work = sendUserApprovedEmail({ env: c.env, user: { ...restored, email: originalEmail } });
      safeWait(c, work);
    } catch {}

    return c.json({ message: `Dentist "${user.name}" re-approved successfully. They must use "Forgot Password" to set a new password.`, user: formatUserForAdmin(restored) });
  } catch (error) {
    logger.error('Restore user error', { error: error.message });
    return c.json({ message: 'Failed to restore user.' }, 500);
  }
});

// GET /api/admin/orders
admin.get('/orders', verifyAdmin(), async (c) => {
  try {
    const status = c.req.query('status');
    const stage = c.req.query('stage');
    const search = c.req.query('search');
    const limit = Math.min(Math.max(parseInt(c.req.query('limit') || '100', 10) || 100, 1), 200);

    let sql = `SELECT o.*, u.name as ownerName, u.email as ownerEmail, u.adminNote as ownerAdminNote, u.clinicName as ownerClinicName,
               COALESCE(p.status, 'Pending') as paymentStatus,
               COALESCE(p.paymentMode, '') as paymentMode,
               COALESCE(p.referenceNumber, '') as referenceNumber,
               COALESCE(p.amount, 0) as paymentAmount,
               p.batchId,
               p.paidAt
               FROM lab_orders o LEFT JOIN users u ON o.ownerId = u.id
               LEFT JOIN payments p ON o.caseId = p.caseId AND o.ownerId = p.ownerId WHERE 1=1`;
    const params = [];

    if (status && status !== 'all') { sql += ' AND o.status = ?'; params.push(status); }
    if (stage && stage !== 'all') { sql += ' AND o.stage = ?'; params.push(stage); }
    if (search) {
      const escapedSearch = escapeLike(search);
      sql += " AND (o.patientName LIKE ? ESCAPE '\\' OR o.caseId LIKE ? ESCAPE '\\')";
      params.push(`%${escapedSearch}%`, `%${escapedSearch}%`);
    }
    sql += ' ORDER BY o.createdAt DESC LIMIT ?';
    params.push(limit);

    const { results } = await c.env.DB.prepare(sql).bind(...params).all();
    const orders = results.map(r => {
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
        ownerEmail: extractOriginalEmail(r.ownerEmail, r.ownerAdminNote),
        owner: { _id: r.ownerId, name: r.ownerName, email: extractOriginalEmail(r.ownerEmail, r.ownerAdminNote), clinicName: r.ownerClinicName },
      };
    });
    return c.json({ orders });
  } catch (error) {
    logger.error('Admin orders list error', { error: error.message });
    return c.json({ message: 'Failed to load orders.' }, 500);
  }
});

// POST /api/admin/orders/recalculate-all — backfill missing payments and 0-amount records
admin.post('/orders/recalculate-all', verifyAdmin(), async (c) => {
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

    auditLog('ORDERS_RECALCULATED_ALL', { totalScanned: results.length, inserted, updated, admin: c.get('admin')?.username });
    return c.json({
      message: `Scanned ${results.length} orders: backfilled ${inserted} missing payments and updated ${updated} amounts.`,
      totalScanned: results.length,
      insertedPayments: inserted,
      updatedPayments: updated,
    });
  } catch (error) {
    logger.error('Recalculate all orders error', { error: error.message });
    return c.json({ message: 'Failed to recalculate orders.' }, 500);
  }
});

// POST /api/admin/orders
admin.post('/orders', verifyAdmin(), validate(createOrderSchema), async (c) => {
  try {
    const body = c.get('body');
    const { dentistId, patientName, serviceType, priority, dueDate, notes, amount, creditOverride } = body;

    const dentist = await c.env.DB.prepare("SELECT id, name, email, status FROM users WHERE id = ?").bind(dentistId).first();
    if (!dentist) return c.json({ message: 'Dentist not found.' }, 404);
    if (dentist.status !== 'approved') return c.json({ message: 'Dentist is not approved.' }, 400);
    // Credit limit check — skip only if admin explicitly passes creditOverride: true
    if (!creditOverride) {
      const debt = await getDoctorDebt(c.env.DB, dentistId);
      if (debt >= CREDIT_LIMIT) {
        return c.json({ message: 'Credit limit exceeded. Settle outstanding dues before placing new orders.', code: 'CREDIT_LIMIT_EXCEEDED', totalUnpaid: debt }, 403);
      }
    }

    const rawTeeth = body.teeth_data ?? body.teeth ?? [];
    const teethJson = typeof rawTeeth === 'string' ? rawTeeth : JSON.stringify(rawTeeth);
    const { amount: autoAmount } = calculateOrderAmount({
      serviceType: body.serviceType,
      restoration_type: body.restoration_type,
      service_category: body.service_category,
      productId: body.productId,
      teeth_data: teethJson,
    });
    const finalAmount = (amount && amount > 0) ? amount : autoAmount;

    const caseId = generateCaseId();
    const id = newId();
    const ts = now();
    const safeService = serviceType || 'Other';

    // ponytail: auto-route order to first/least-loaded active staff in department
    const assignedDept = body.assigned_department || inferDepartment(body.service_category, safeService);
    const activeTech = await c.env.DB.prepare(
      "SELECT id FROM staff WHERE designation = ? AND status = 'active' ORDER BY updatedAt ASC LIMIT 1"
    ).bind(assignedDept).first();
    const assignedStaffId = activeTech?.id || null;

    await c.env.DB.prepare(
      `INSERT INTO lab_orders (id, ownerId, patientName, caseId, serviceType, status, stage, dueDate, notes, priority, createdBy, teeth_data, restoration_type, service_category, is_urgent, assigned_department, assigned_staff_id, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, 'Pending', 'received', ?, ?, ?, 'admin', ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      id, dentistId, patientName, caseId, safeService,
      dueDate || null, notes || '', priority || 'Normal',
      teethJson, body.restoration_type || serviceType || 'Crown', body.service_category || 'Ceramic',
      priority === 'Urgent' || body.is_urgent ? 1 : 0, assignedDept, assignedStaffId, ts, ts
    ).run();

    // Auto-create payment entry for this order with calculated/specified amount
    const paymentId = newId();
    await c.env.DB.prepare(
      `INSERT INTO payments (id, ownerId, patientName, caseId, invoiceNumber, amount, currency, status, invoiceDate, dueDate, description, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, 'INR', 'Pending', ?, ?, '', ?, ?)`
    ).bind(paymentId, dentistId, patientName, caseId, `INV-${caseId}`, finalAmount, ts, dueDate || null, ts, ts).run();

    if (!creditOverride) {
      const postDebt = await getDoctorDebt(c.env.DB, dentistId);
      if (postDebt >= CREDIT_LIMIT) {
        await c.env.DB.prepare('DELETE FROM payments WHERE id = ?').bind(paymentId).run();
        await c.env.DB.prepare('DELETE FROM lab_orders WHERE id = ?').bind(id).run();
        return c.json({ message: 'Credit limit exceeded. Settle outstanding dues before placing new orders.', code: 'CREDIT_LIMIT_EXCEEDED', totalUnpaid: postDebt }, 403);
      }
    }

    const order = await c.env.DB.prepare('SELECT * FROM lab_orders WHERE id = ?').bind(id).first();

    auditLog('ORDER_CREATED', { orderId: id, caseId, dentistId, adminUsername: c.get('admin').username });

    return c.json({
      message: 'Order created.',
      order: { ...order, _id: order.id, amount: finalAmount, paymentAmount: finalAmount, paymentStatus: 'Pending', owner: { _id: dentist.id, name: dentist.name, email: dentist.email } },
    }, 201);
  } catch (error) {
    logger.error('Admin create order error', { error: error.message });
    return c.json({ message: 'Failed to create order.' }, 500);
  }
});

// PATCH /api/admin/orders/:id/stage
admin.patch('/orders/:id/stage', verifyAdmin(), validate(updateOrderStageSchema), async (c) => {
  try {
    const orderId = c.req.param('id');
    const order = await c.env.DB.prepare(
      'SELECT o.*, u.name as ownerName, u.email as ownerEmail, u.clinicName as ownerClinicName, u.clinicName, u.name, u.address, u.phone FROM lab_orders o LEFT JOIN users u ON o.ownerId = u.id WHERE o.id = ?'
    ).bind(orderId).first();
    if (!order) return c.json({ message: 'Order not found.' }, 404);
    if (order.status === 'Cancelled') {
      return c.json({ message: 'Cannot update production stage of a cancelled order.' }, 400);
    }

    const { stage } = c.get('body');
    const status = stageToStatus(stage);
    const ts = now();

    let extraSet = '';
    const binds = [stage, status, ts];
    if (stage === 'qc') {
      extraSet = ', qc_completed_at = ?';
      binds.push(ts);
    } else if (stage === 'dispatched') {
      extraSet = ', dispatched_at = ?';
      binds.push(ts);
    } else if (stage === 'completed') {
      extraSet = ', delivered_at = ?';
      binds.push(ts);
    }
    binds.push(orderId);

    const { meta } = await c.env.DB.prepare(
      `UPDATE lab_orders SET stage = ?, status = ?, updatedAt = ?${extraSet} WHERE id = ?`
    ).bind(...binds).run();
    if (!meta.changes) return c.json({ message: 'Order not found.' }, 404);

    order.stage = stage;
    order.status = status;
    order.updatedAt = ts;

    // ponytail: auto-queue delivery task upon QC completion without duplicate rows
    if (stage === 'qc') {
      const existingTask = await c.env.DB.prepare(
        'SELECT id FROM delivery_tasks WHERE order_id = ?'
      ).bind(orderId).first();

      const clinicName = order.clinicName || order.ownerClinicName || 'Dentzy Clinic';
      const dentistName = order.name || order.ownerName || '';

      if (existingTask) {
        await c.env.DB.prepare(
          `UPDATE delivery_tasks
           SET status = 'assigned', clinic_name = ?, dentist_name = ?, address = ?,
               contact_phone = ?, patient_name = ?, case_id = ?, due_date = ?, updated_at = ?
           WHERE id = ?`
        ).bind(
          clinicName,
          dentistName,
          order.address || '',
          order.phone || '',
          order.patientName || '',
          order.caseId,
          order.dueDate || null,
          ts,
          existingTask.id
        ).run();
      } else {
        const taskId = newId();
        await c.env.DB.prepare(`
          INSERT INTO delivery_tasks (
            id, order_id, task_type, status, clinic_name, dentist_name,
            address, contact_phone, patient_name, case_id, due_date, created_at, updated_at
          ) VALUES (?, ?, 'delivery', 'assigned', ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).bind(
          taskId,
          orderId,
          clinicName,
          dentistName,
          order.address || '',
          order.phone || '',
          order.patientName || '',
          order.caseId,
          order.dueDate || null,
          ts,
          ts
        ).run();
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

    auditLog('ORDER_STAGE_UPDATED', { orderId, caseId: order.caseId, newStage: stage, adminUsername: c.get('admin').username });

    return c.json({
      message: `Stage updated to "${stage}".`,
      order: { ...order, _id: order.id, owner: { _id: order.ownerId, name: order.ownerName, email: order.ownerEmail, clinicName: order.ownerClinicName } },
    });
  } catch (error) {
    logger.error('Admin stage update error', { error: error.message });
    return c.json({ message: 'Failed to update stage.' }, 500);
  }
});

// DELETE /api/admin/orders/:id — 5-year soft-cancellation
admin.delete('/orders/:id', verifyAdmin(), async (c) => {
  try {
    const orderId = c.req.param('id');
    const order = await c.env.DB.prepare('SELECT caseId, ownerId, stage FROM lab_orders WHERE id = ?').bind(orderId).first();
    if (!order) return c.json({ message: 'Order not found.' }, 404);

    // Safeguard: block deletion if payment is already Paid
    const paidPayment = await c.env.DB.prepare(
      "SELECT id, status, amount, paymentMode FROM payments WHERE caseId = ? AND status = 'Paid'"
    ).bind(order.caseId).first();

    if (paidPayment) {
      return c.json({
        message: `Cannot delete order ${order.caseId} because payment has already been recorded as Paid. Please revert the payment to Pending or issue a refund before deleting.`,
        code: 'PAID_ORDER_DELETION_BLOCKED',
      }, 400);
    }

    const ts = now();
    const shouldUnassign = !['qc', 'dispatched', 'completed'].includes(order.stage);
    const orderUpdateQuery = shouldUnassign
      ? c.env.DB.prepare("UPDATE lab_orders SET status = 'Cancelled', assigned_staff_id = NULL, updatedAt = ? WHERE id = ?").bind(ts, orderId)
      : c.env.DB.prepare("UPDATE lab_orders SET status = 'Cancelled', updatedAt = ? WHERE id = ?").bind(ts, orderId);

    await c.env.DB.batch([
      orderUpdateQuery,
      c.env.DB.prepare("UPDATE payments SET status = 'Cancelled', updatedAt = ? WHERE caseId = ? AND ownerId = ?").bind(ts, order.caseId, order.ownerId),
      c.env.DB.prepare("UPDATE delivery_tasks SET status = 'failed', updated_at = ? WHERE order_id = ? AND status != 'completed'").bind(ts, orderId),
    ]);

    auditLog('ORDER_DELETED_BY_ADMIN', { orderId, caseId: order.caseId, adminUsername: c.get('admin').username });
    return c.json({ message: 'Order deleted successfully.' });
  } catch (error) {
    logger.error('Admin delete order error', { error: error.message });
    return c.json({ message: 'Failed to delete order.' }, 500);
  }
});

// DELETE /api/admin/payments/:id — 5-year soft-cancellation
admin.delete('/payments/:id', verifyAdmin(), async (c) => {
  try {
    const paymentId = c.req.param('id');

    // Safeguard: block deletion if payment is marked as Paid
    const payment = await c.env.DB.prepare(
      'SELECT id, caseId, status FROM payments WHERE id = ? OR caseId = ?'
    ).bind(paymentId, paymentId).first();

    if (payment && payment.status === 'Paid') {
      return c.json({
        message: 'Cannot delete a payment record that is marked as Paid. Please revert the status to Pending before deleting.',
        code: 'PAID_PAYMENT_DELETION_BLOCKED',
      }, 400);
    }

    const ts = now();
    let res = await c.env.DB.prepare("UPDATE payments SET status = 'Cancelled', updatedAt = ? WHERE id = ?").bind(ts, paymentId).run();
    if (!res.meta.changes) {
      res = await c.env.DB.prepare("UPDATE payments SET status = 'Cancelled', updatedAt = ? WHERE caseId = ?").bind(ts, paymentId).run();
    }
    if (!res.meta.changes) return c.json({ message: 'Payment record not found.' }, 404);

    auditLog('PAYMENT_DELETED_BY_ADMIN', { paymentId, adminUsername: c.get('admin').username });
    return c.json({ message: 'Payment record deleted successfully.' });
  } catch (error) {
    logger.error('Admin delete payment error', { error: error.message });
    return c.json({ message: 'Failed to delete payment.' }, 500);
  }
});

// PATCH /api/admin/payments/:id/amount — update payment amount
admin.patch('/payments/:id/amount', verifyAdmin(), validate(paymentAmountSchema), async (c) => {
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

    auditLog('PAYMENT_AMOUNT_UPDATED', { id, amount, adminUsername: c.get('admin').username });
    return c.json({ message: `Amount updated to ₹${amount.toLocaleString('en-IN')}.`, amount });
  } catch (error) {
    logger.error('Admin update payment amount error', { error: error.message });
    return c.json({ message: 'Failed to update payment amount.' }, 500);
  }
});

// GET /api/admin/payments — dedicated admin payments view with summary metrics
admin.get('/payments', verifyAdmin(), async (c) => {
  try {
    const status = c.req.query('status');
    const mode = c.req.query('mode');
    const search = c.req.query('search');
    const dentistId = c.req.query('dentistId');
    const month = c.req.query('month');
    const limit = Math.min(Math.max(parseInt(c.req.query('limit') || '100', 10) || 100, 1), 500);

    // Summary metrics — always computed across all records (unfiltered, excluding Cancelled)
    const summaryRow = await c.env.DB.prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN status != 'Cancelled' THEN amount ELSE 0 END), 0) as totalBilled,
        COALESCE(SUM(CASE WHEN status = 'Paid' THEN amount ELSE 0 END), 0) as totalCollected,
        COALESCE(SUM(CASE WHEN status IN ('Pending', 'Overdue') THEN amount ELSE 0 END), 0) as totalPending,
        COALESCE(SUM(CASE WHEN status = 'Paid' AND paymentMode = 'Cash' THEN amount ELSE 0 END), 0) as cashTotal,
        COALESCE(SUM(CASE WHEN status = 'Paid' AND paymentMode = 'Cheque' THEN amount ELSE 0 END), 0) as chequeTotal,
        COALESCE(SUM(CASE WHEN status = 'Paid' AND paymentMode = 'UPI' THEN amount ELSE 0 END), 0) as upiTotal
      FROM payments
    `).first();

    // Filtered list query
    let sql = `SELECT o.id, o.ownerId, o.patientName, o.caseId, o.serviceType, o.status as orderStatus, o.dueDate, o.createdAt,
       u.name as ownerName, u.email as ownerEmail, u.adminNote as ownerAdminNote, u.clinicName as ownerClinicName,
       COALESCE(p.status, 'Pending') as paymentStatus,
       COALESCE(p.paymentMode, '') as paymentMode,
       COALESCE(p.referenceNumber, '') as referenceNumber,
       COALESCE(p.amount, 0) as amount,
       COALESCE(p.batchId, '') as batchId,
       p.invoiceNumber, p.paidAt
       FROM lab_orders o LEFT JOIN users u ON o.ownerId = u.id
       LEFT JOIN payments p ON o.caseId = p.caseId AND o.ownerId = p.ownerId WHERE 1=1`;
    const params = [];

    if (status && status !== 'all') {
      sql += " AND COALESCE(p.status, 'Pending') = ?";
      params.push(status);
    }
    if (mode && mode !== 'all') {
      sql += " AND COALESCE(p.paymentMode, '') = ?";
      params.push(mode);
    }
    if (dentistId) {
      sql += ' AND o.ownerId = ?';
      params.push(dentistId);
    }
    if (month && /^\d{4}-\d{2}$/.test(month)) {
      sql += ' AND o.createdAt LIKE ?';
      params.push(`${month}%`);
    }
    if (search) {
      const escapedSearch = escapeLike(search);
      sql += " AND (o.patientName LIKE ? ESCAPE '\\' OR o.caseId LIKE ? ESCAPE '\\' OR u.name LIKE ? ESCAPE '\\' OR u.clinicName LIKE ? ESCAPE '\\')";
      params.push(`%${escapedSearch}%`, `%${escapedSearch}%`, `%${escapedSearch}%`, `%${escapedSearch}%`);
    }
    sql += ' ORDER BY o.createdAt DESC LIMIT ?';
    params.push(limit);

    const { results } = await c.env.DB.prepare(sql).bind(...params).all();

    return c.json({
      summary: {
        totalBilled: summaryRow.totalBilled,
        totalCollected: summaryRow.totalCollected,
        totalPending: summaryRow.totalPending,
        byMode: { Cash: summaryRow.cashTotal, Cheque: summaryRow.chequeTotal, UPI: summaryRow.upiTotal },
      },
      payments: results.map(r => {
        let effAmount = Number(r.amount) || 0;
        if (effAmount <= 0) {
          const calc = calculateOrderAmount(r);
          effAmount = calc.amount;
        }
        return {
          ...r,
          amount: effAmount,
          _id: r.id,
          ownerEmail: extractOriginalEmail(r.ownerEmail, r.ownerAdminNote),
          owner: { name: r.ownerName, email: extractOriginalEmail(r.ownerEmail, r.ownerAdminNote), clinicName: r.ownerClinicName },
        };
      }),
    });
  } catch (error) {
    logger.error('Admin payments list error', { error: error.message });
    return c.json({ message: 'Failed to load payments.' }, 500);
  }
});

// PATCH /api/admin/orders/:id/payment — record or revert payment with mode-specific details
admin.patch('/orders/:id/payment', verifyAdmin(), validate(updatePaymentStatusSchema), async (c) => {
  try {
    const orderId = c.req.param('id');
    const { status, paymentMode, referenceNumber, amount, notes } = c.get('body');
    const ts = now();

    const order = await c.env.DB.prepare('SELECT * FROM lab_orders WHERE id = ? OR caseId = ?').bind(orderId, orderId).first();
    if (!order) return c.json({ message: 'Order not found.' }, 404);
    if (order.status === 'Cancelled') {
      return c.json({ message: 'Cannot record or modify payment for a cancelled order.' }, 400);
    }

    const modeVal = status === 'Pending' ? '' : (paymentMode || '');
    const refVal = status === 'Pending' ? '' : (referenceNumber || '');
    const paidAtVal = status === 'Paid' ? ts : null;
    const descVal = status === 'Pending' ? '' : (notes || '');

    // Upsert payment record
    const existing = await c.env.DB.prepare('SELECT id FROM payments WHERE caseId = ? AND ownerId = ?').bind(order.caseId, order.ownerId).first();
    if (existing) {
      const updates = ['status = ?', 'paymentMode = ?', 'referenceNumber = ?', 'paidAt = ?', 'description = ?', 'updatedAt = ?'];
      const binds = [status, modeVal, refVal, paidAtVal, descVal, ts];
      if (amount !== undefined) { updates.push('amount = ?'); binds.push(amount); }
      binds.push(existing.id);
      await c.env.DB.prepare(`UPDATE payments SET ${updates.join(', ')} WHERE id = ?`).bind(...binds).run();
    } else {
      const pid = newId();
      await c.env.DB.prepare(
        `INSERT INTO payments (id, ownerId, patientName, caseId, invoiceNumber, amount, currency, status, invoiceDate, dueDate, description, paymentMode, referenceNumber, paidAt, createdAt, updatedAt)
         VALUES (?, ?, ?, ?, ?, ?, 'INR', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(pid, order.ownerId, order.patientName, order.caseId, `INV-${order.caseId}`, amount || 0, status, ts, order.dueDate || null, descVal, modeVal, refVal, paidAtVal, ts, ts).run();
    }

    auditLog('PAYMENT_STATUS_UPDATED', { orderId, caseId: order.caseId, newStatus: status, paymentMode: modeVal, referenceNumber: refVal, adminUsername: c.get('admin').username });

    const modeLabel = modeVal ? ` via ${modeVal}` : '';
    const refLabel = refVal ? ` (Ref: ${refVal})` : '';
    return c.json({
      message: `Payment marked as ${status}${modeLabel}${refLabel}.`,
      paymentStatus: status, paymentMode: modeVal, referenceNumber: refVal,
    });
  } catch (error) {
    logger.error('Admin payment update error', { error: error.message });
    return c.json({ message: 'Failed to update payment.' }, 500);
  }
});

// POST /api/admin/payments/batch — update multiple orders' payments in one single payment details
admin.post('/payments/batch', verifyAdmin(), validate(batchPaymentSchema), async (c) => {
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
      // 1. Check if ID matches an existing payment directly
      let payment = await c.env.DB.prepare('SELECT * FROM payments WHERE id = ?').bind(id).first();

      // 2. If not, lookup by lab_orders id or caseId
      if (!payment) {
        const order = await c.env.DB.prepare('SELECT * FROM lab_orders WHERE id = ? OR caseId = ?').bind(id, id).first();
        if (order) {
          payment = await c.env.DB.prepare('SELECT * FROM payments WHERE caseId = ? AND ownerId = ?').bind(order.caseId, order.ownerId).first();
          if (!payment) {
            // Insert new payment record for this order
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

    auditLog('BATCH_PAYMENTS_UPDATED', {
      targetCount: targetIds.length,
      updatedCount,
      status,
      paymentMode: modeVal,
      referenceNumber: refVal,
      batchId,
      adminUsername: c.get('admin').username,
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
  } catch (error) {
    logger.error('Admin batch payment update error', { error: error.message });
    return c.json({ message: 'Failed to update batch payments.' }, 500);
  }
});

// POST /api/admin/orders/:id/remind-payment — send payment reminder email
admin.post('/orders/:id/remind-payment', verifyAdmin(), async (c) => {
  try {
    const orderId = c.req.param('id');
    const order = await c.env.DB.prepare(
      'SELECT o.*, u.name as ownerName, u.email as ownerEmail FROM lab_orders o LEFT JOIN users u ON o.ownerId = u.id WHERE o.id = ?'
    ).bind(orderId).first();
    if (!order) return c.json({ message: 'Order not found.' }, 404);
    if (order.status === 'Cancelled') {
      return c.json({ message: 'Cannot send a payment reminder for a cancelled order.' }, 400);
    }
    if (!order.ownerEmail) return c.json({ message: 'Dentist email not found.' }, 400);

    const payment = await c.env.DB.prepare('SELECT * FROM payments WHERE caseId = ? AND ownerId = ?').bind(order.caseId, order.ownerId).first();

    await sendPaymentReminderEmail({
      env: c.env,
      dentist: { name: order.ownerName, email: order.ownerEmail },
      order,
      payment,
    });

    auditLog('PAYMENT_REMINDER_SENT', { orderId, caseId: order.caseId, dentistEmail: order.ownerEmail, adminUsername: c.get('admin').username });
    return c.json({ message: `Payment reminder sent to ${order.ownerEmail}.` });
  } catch (error) {
    logger.error('Admin payment reminder error', { error: error.message });
    return c.json({ message: 'Failed to send reminder.' }, 500);
  }
});

// ── Staff Management ────────────────────────────────────────────────────────

// GET /api/admin/staff -- list all staff
admin.get('/staff', verifyAdmin(), async (c) => {
  try {
    const rows = await c.env.DB.prepare(
      'SELECT id, username, displayName, email, designation, employeeId, status, createdAt, updatedAt FROM staff ORDER BY createdAt DESC'
    ).all();
    return c.json({ staff: rows.results || [] });
  } catch (err) {
    logger.error('Failed to fetch staff', { error: err.message });
    return c.json({ message: 'Failed to fetch staff.' }, 500);
  }
});

// POST /api/admin/staff -- create new staff account
admin.post('/staff', verifyAdmin(), validate(createStaffSchema), async (c) => {
  const { username, password, displayName, email, designation } = c.get('body');
  const callerIsExecutive = Boolean(c.get('admin')?.isExecutiveStaff);
  if (!callerIsExecutive && isExecutiveRole(designation)) {
    return c.json({
      message: 'Forbidden: Only CEO or CTO accounts can create executive (CEO / CTO) staff records.',
    }, 403);
  }

  const normalizedEmail = (email || '').trim().toLowerCase();
  if (normalizedEmail) {
    const existingEmail = await c.env.DB.prepare(
      'SELECT id FROM staff WHERE LOWER(TRIM(email)) = ? LIMIT 1'
    ).bind(normalizedEmail).first();
    if (existingEmail) {
      return c.json({ message: 'This email is already assigned to another staff member.' }, 409);
    }
  }

  const id = newId();
  const ts = now();
  const hashed = await hashPassword(password);

  // ponytail: auto-generate employeeId from max existing
  const maxRow = await c.env.DB.prepare(
    "SELECT MAX(CAST(employeeId AS INTEGER)) as maxId FROM staff WHERE employeeId != ''"
  ).first();
  const employeeId = String(((maxRow?.maxId) || 0) + 1);

  try {
    await c.env.DB.prepare(
      'INSERT INTO staff (id, username, password, displayName, email, designation, employeeId, status, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).bind(id, username, hashed, displayName, normalizedEmail, designation || 'Lab Assistant', employeeId, 'active', ts, ts).run();

    auditLog('STAFF_CREATED', { username, displayName, employeeId, designation });

    // ponytail: fire-and-forget welcome email if email is provided
    if (normalizedEmail && c.env.GMAIL_APP_PASSWORD) {
      const work = sendStaffWelcomeEmail({ env: c.env, staffMember: { displayName, username, email: normalizedEmail, designation, employeeId } });
      if (c.executionCtx?.waitUntil) c.executionCtx.waitUntil(work);
      else await work;
    }

    return c.json({
      message: 'Staff account created.',
      staff: { id, username, displayName, email: normalizedEmail, designation: designation || 'Lab Assistant', employeeId, status: 'active', createdAt: ts },
    }, 201);
  } catch (err) {
    if (err.message?.includes('UNIQUE constraint')) {
      const isEmailConflict = err.message.includes('idx_staff_unique_email') || err.message.toLowerCase().includes('email');
      return c.json({
        message: isEmailConflict
          ? 'This email is already assigned to another staff member.'
          : 'This username is already taken.',
      }, 409);
    }
    logger.error('Failed to create staff', { error: err.message });
    return c.json({ message: 'Failed to create staff account.' }, 500);
  }
});

// PATCH /api/admin/staff/:id -- edit staff details (displayName, email, designation) or reset password
admin.patch('/staff/:id', verifyAdmin(), validate(editStaffSchema), async (c) => {
  const { id } = c.req.param();
  const { displayName, email, designation, password } = c.get('body');
  const callerIsExecutive = Boolean(c.get('admin')?.isExecutiveStaff);

  const targetStmt = c.env.DB.prepare('SELECT id, email, designation FROM staff WHERE id = ?').bind(id);
  const hasTargetLookup = typeof targetStmt?.first === 'function';
  const targetRow = hasTargetLookup ? await targetStmt.first() : undefined;
  if (hasTargetLookup && !targetRow) {
    return c.json({ message: 'Staff not found.' }, 404);
  }

  if (
    !callerIsExecutive &&
    ((targetRow && isExecutiveRole(targetRow.designation)) ||
      (designation !== undefined && isExecutiveRole(designation)))
  ) {
    return c.json({
      message: 'Forbidden: Only CEO or CTO accounts can modify or assign executive (CEO / CTO) staff records.',
    }, 403);
  }

  const ts = now();
  const updates = ['updatedAt = ?'];
  const binds = [ts];

  if (displayName !== undefined) { updates.push('displayName = ?'); binds.push(displayName.trim()); }
  if (email !== undefined) {
    const normalizedEmail = email.trim().toLowerCase();
    if (normalizedEmail) {
      const duplicate = await c.env.DB.prepare(
        'SELECT id FROM staff WHERE LOWER(TRIM(email)) = ? AND id != ? LIMIT 1'
      ).bind(normalizedEmail, id).first();
      if (duplicate && (!duplicate.id || duplicate.id !== id)) {
        return c.json({ message: 'This email is already assigned to another staff member.' }, 409);
      }
    }
    updates.push('email = ?');
    binds.push(normalizedEmail);
    const currentEmail = (targetRow?.email || '').trim().toLowerCase();
    if (normalizedEmail !== currentEmail) {
      updates.push("google_sub = ''");
    }
  }
  if (designation !== undefined) { updates.push('designation = ?'); binds.push(designation); }
  if (password && password.trim().length > 0) {
    const hashed = await hashPassword(password.trim());
    updates.push('password = ?');
    binds.push(hashed);
  }

  binds.push(id);
  try {
    const { meta } = await c.env.DB.prepare(
      `UPDATE staff SET ${updates.join(', ')} WHERE id = ?`
    ).bind(...binds).run();
    if (!meta.changes) return c.json({ message: 'Staff not found.' }, 404);

    auditLog('STAFF_EDITED', { staffId: id, displayName, email, designation });
    return c.json({ message: 'Staff details updated.' });
  } catch (err) {
    if (err.message?.includes('UNIQUE constraint')) {
      return c.json({ message: 'This email is already assigned to another staff member.' }, 409);
    }
    logger.error('Staff edit error', { error: err.message });
    return c.json({ message: 'Failed to update staff.' }, 500);
  }
});

// PATCH /api/admin/staff/:id/status -- toggle active/inactive
admin.patch('/staff/:id/status', verifyAdmin(), async (c) => {
  const { id } = c.req.param();
  const callerIsExecutive = Boolean(c.get('admin')?.isExecutiveStaff);
  const row = await c.env.DB.prepare(
    'SELECT id, status, designation FROM staff WHERE id = ?'
  ).bind(id).first();
  if (!row) return c.json({ message: 'Staff not found.' }, 404);

  if (!callerIsExecutive && isExecutiveRole(row.designation)) {
    return c.json({
      message: 'Forbidden: Only CEO or CTO accounts can change status of executive (CEO / CTO) staff records.',
    }, 403);
  }

  const newStatus = row.status === 'active' ? 'inactive' : 'active';
  await c.env.DB.prepare(
    'UPDATE staff SET status = ?, updatedAt = ? WHERE id = ?'
  ).bind(newStatus, now(), id).run();
  auditLog('STAFF_STATUS_CHANGED', { staffId: id, newStatus });
  return c.json({
    message: `Staff ${newStatus === 'active' ? 'activated' : 'deactivated'}.`,
    status: newStatus,
  });
});

// DELETE /api/admin/staff/:id -- deactivate & archive staff account for 5-year regulatory compliance
admin.delete('/staff/:id', verifyAdmin(), async (c) => {
  try {
    const id = c.req.param('id');
    // ponytail: prevent executive or admin from deleting their own active session account
    if (c.get('admin')?.id === id) {
      return c.json({ message: 'You cannot delete your own active account.', code: 'CANNOT_DELETE_SELF' }, 400);
    }

    const row = await c.env.DB.prepare(
      'SELECT id, username, designation, employeeId, status FROM staff WHERE id = ?'
    ).bind(id).first();
    if (!row) return c.json({ message: 'Staff not found.' }, 404);

    const callerIsExecutive = Boolean(c.get('admin')?.isExecutiveStaff);
    if (!callerIsExecutive && isExecutiveRole(row.designation)) {
      return c.json({
        message: 'Forbidden: Only CEO or CTO accounts can deactivate executive (CEO / CTO) staff records.',
      }, 403);
    }

    const ts = now();
    const unusableHash = await hashPassword(crypto.randomUUID() + crypto.randomUUID());

    // 5-year compliance: preserve staff record, employeeId, and attendance history
    // Only unassign active in-progress orders; keep assigned_staff_id on completed/qc cases for DHR traceability
    await c.env.DB.batch([
      c.env.DB.prepare(`
        UPDATE lab_orders
        SET assigned_staff_id = NULL, updatedAt = ?
        WHERE assigned_staff_id = ?
          AND stage IN ('received', 'design', 'production')
          AND status NOT IN ('Completed', 'Cancelled')
      `).bind(ts, id),
      c.env.DB.prepare(`
        UPDATE staff
        SET status = 'inactive',
            password = ?,
            updatedAt = ?
        WHERE id = ?
      `).bind(unusableHash, ts, id),
    ]);

    auditLog('STAFF_ARCHIVED', { staffId: id, username: row.username, employeeId: row.employeeId });
    return c.json({
      message: 'Staff account deactivated and archived for 5-year compliance. Historical cases and attendance records preserved.',
      status: 'inactive',
    });
  } catch (err) {
    logger.error('Failed to deactivate staff', { error: err.message });
    return c.json({ message: 'Failed to deactivate staff account.' }, 500);
  }
});

// ── Staff Attendance (Admin marks manually) ─────────────────────────────────

// POST /api/admin/staff/:id/attendance — mark attendance for a date
admin.post('/staff/:id/attendance', verifyAdmin(), validate(attendanceSchema), async (c) => {
  try {
    const staffId = c.req.param('id');
    const { date, status } = c.get('body');

    // Verify staff exists
    const staff = await c.env.DB.prepare('SELECT id FROM staff WHERE id = ?').bind(staffId).first();
    if (!staff) return c.json({ message: 'Staff not found.' }, 404);

    const id = newId();
    const ts = now();

    // Upsert: if attendance for this date already exists, update it
    const existing = await c.env.DB.prepare(
      'SELECT id FROM staff_attendance WHERE staff_id = ? AND date = ?'
    ).bind(staffId, date).first();

    if (existing) {
      await c.env.DB.prepare(
        'UPDATE staff_attendance SET status = ?, logged_by_admin = ?, created_at = ? WHERE id = ?'
      ).bind(status, c.get('admin').username, ts, existing.id).run();
    } else {
      await c.env.DB.prepare(
        'INSERT INTO staff_attendance (id, staff_id, date, status, logged_by_admin, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      ).bind(id, staffId, date, status, c.get('admin').username, ts).run();
    }

    auditLog('STAFF_ATTENDANCE_MARKED', { staffId, date, status, admin: c.get('admin').username });
    return c.json({ message: `Attendance marked as ${status} for ${date}.` });
  } catch (err) {
    logger.error('Admin attendance error', { error: err.message });
    return c.json({ message: 'Failed to mark attendance.' }, 500);
  }
});

// GET /api/admin/staff/:id/attendance — get attendance history for a staff member
admin.get('/staff/:id/attendance', verifyAdmin(), async (c) => {
  try {
    const staffId = c.req.param('id');
    const month = c.req.query('month'); // optional YYYY-MM filter

    if (month && !/^\d{4}-\d{2}$/.test(month)) {
      return c.json({ message: 'Month must be in YYYY-MM format.' }, 400);
    }

    let sql = 'SELECT * FROM staff_attendance WHERE staff_id = ?';
    const params = [staffId];

    if (month) {
      sql += ' AND date LIKE ?';
      params.push(`${month}%`);
    }
    sql += ' ORDER BY date DESC';

    const { results } = await c.env.DB.prepare(sql).bind(...params).all();
    return c.json({ attendance: results || [] });
  } catch (err) {
    logger.error('Admin attendance history error', { error: err.message });
    return c.json({ message: 'Failed to load attendance.' }, 500);
  }
});

// ── Inventory Oversight (Admin) ─────────────────────────────────────────────

// GET /api/admin/staff/inventory — admin sees full inventory
admin.get('/staff/inventory', verifyAdmin(), async (c) => {
  try {
    const { results } = await c.env.DB.prepare(
      'SELECT * FROM inventory ORDER BY item_name ASC'
    ).all();
    return c.json({ items: results || [] });
  } catch (err) {
    logger.error('Admin inventory list error', { error: err.message });
    return c.json({ message: 'Failed to load inventory.' }, 500);
  }
});

// POST /api/admin/staff/inventory — admin adds inventory item
admin.post('/staff/inventory', verifyAdmin(), validate(inventoryCreateSchema), async (c) => {
  try {
    const { item_name, quantity, unit, min_stock } = c.get('body');

    const id = newId();
    const ts = now();
    await c.env.DB.prepare(
      'INSERT INTO inventory (id, item_name, quantity, unit, min_stock, updated_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).bind(id, item_name, quantity, unit, min_stock, c.get('admin').username, ts, ts).run();

    auditLog('ADMIN_INVENTORY_ADDED', { id, item_name });
    return c.json({ message: 'Item added.', item: { id, item_name, quantity, unit, min_stock, created_at: ts, updated_at: ts } }, 201);
  } catch (err) {
    if (err.message?.includes('UNIQUE')) return c.json({ message: 'Item already exists.' }, 409);
    logger.error('Admin inventory add error', { error: err.message });
    return c.json({ message: 'Failed to add item.' }, 500);
  }
});

// PATCH /api/admin/staff/inventory/:id — admin updates inventory
admin.patch('/staff/inventory/:id', verifyAdmin(), validate(inventoryUpdateSchema), async (c) => {
  try {
    const id = c.req.param('id');
    const { quantity, item_name, unit, min_stock } = c.get('body');
    const ts = now();

    const updates = ['updated_at = ?', 'updated_by = ?'];
    const binds = [ts, c.get('admin').username];

    if (quantity !== undefined) { updates.push('quantity = ?'); binds.push(quantity); }
    if (item_name !== undefined) { updates.push('item_name = ?'); binds.push(item_name.trim()); }
    if (unit !== undefined) { updates.push('unit = ?'); binds.push(unit.trim()); }
    if (min_stock !== undefined) { updates.push('min_stock = ?'); binds.push(min_stock); }

    binds.push(id);
    const { meta } = await c.env.DB.prepare(
      `UPDATE inventory SET ${updates.join(', ')} WHERE id = ?`
    ).bind(...binds).run();
    if (!meta.changes) return c.json({ message: 'Item not found.' }, 404);

    auditLog('ADMIN_INVENTORY_UPDATED', { id });
    return c.json({ message: 'Inventory updated.' });
  } catch (err) {
    logger.error('Admin inventory update error', { error: err.message });
    return c.json({ message: 'Failed to update inventory.' }, 500);
  }
});

// DELETE /api/admin/staff/inventory/:id — admin deletes inventory item
admin.delete('/staff/inventory/:id', verifyAdmin(), async (c) => {
  try {
    const id = c.req.param('id');
    const { meta } = await c.env.DB.prepare('DELETE FROM inventory WHERE id = ?').bind(id).run();
    if (!meta.changes) return c.json({ message: 'Item not found.' }, 404);
    auditLog('ADMIN_INVENTORY_DELETED', { id });
    return c.json({ message: 'Item deleted.' });
  } catch (err) {
    logger.error('Admin inventory delete error', { error: err.message });
    return c.json({ message: 'Failed to delete item.' }, 500);
  }
});

// ── Staff Metrics / Leaderboard (Admin) ─────────────────────────────────────

// GET /api/admin/staff/metrics — leaderboard: cases processed + attendance per staff
admin.get('/staff/metrics', verifyAdmin(), async (c) => {
  try {
    const month = c.req.query('month') || new Date().toISOString().slice(0, 7); // YYYY-MM
    if (!/^\d{4}-\d{2}$/.test(month)) {
      return c.json({ message: 'Month must be in YYYY-MM format.' }, 400);
    }

    // Cases processed per active staff this month (exclude archived/inactive staff)
    const { results: caseResults } = await c.env.DB.prepare(`
      SELECT s.id, s.displayName, s.username, s.status,
        COALESCE(counts.total, 0) as casesProcessed
      FROM staff s
      LEFT JOIN (
        SELECT assigned_staff_id, COUNT(*) as total
        FROM lab_orders
        WHERE updatedAt >= ? AND assigned_staff_id IS NOT NULL AND status != 'Cancelled'
        GROUP BY assigned_staff_id
      ) counts ON s.id = counts.assigned_staff_id
      WHERE s.status = 'active'
      ORDER BY casesProcessed DESC
    `).bind(`${month}-01T00:00:00.000Z`).all();

    // Attendance summary per staff this month
    const { results: attendanceResults } = await c.env.DB.prepare(`
      SELECT staff_id,
        SUM(CASE WHEN status = 'Present' THEN 1 ELSE 0 END) as presentDays,
        SUM(CASE WHEN status = 'Half-day' THEN 1 ELSE 0 END) as halfDays,
        SUM(CASE WHEN status = 'Absent' THEN 1 ELSE 0 END) as absentDays
      FROM staff_attendance
      WHERE date LIKE ?
      GROUP BY staff_id
    `).bind(`${month}%`).all();

    // Merge attendance into staff list
    const attendanceMap = {};
    (attendanceResults || []).forEach(a => {
      attendanceMap[a.staff_id] = { presentDays: a.presentDays, halfDays: a.halfDays, absentDays: a.absentDays };
    });

    const leaderboard = (caseResults || []).map(s => ({
      id: s.id,
      displayName: s.displayName,
      username: s.username,
      status: s.status,
      casesProcessed: s.casesProcessed,
      ...(attendanceMap[s.id] || { presentDays: 0, halfDays: 0, absentDays: 0 }),
    }));

    return c.json({ month, leaderboard });
  } catch (err) {
    logger.error('Admin staff metrics error', { error: err.message });
    return c.json({ message: 'Failed to load metrics.' }, 500);
  }
});

// ── Notice Bar Settings (Admin) ─────────────────────────────────────────────

const DEFAULT_NOTICE_MESSAGES = [
  'Welcome to Dentzy Clinical Lab Portal',
  'Standard turnaround: 5-7 working days  |  Rush: 2-3 working days',
  'New: Zirconia monolithic crowns with multi-shade gradients now available',
  'Submit STL files for faster digital impression processing',
  'Invoices are generated upon case dispatch — check the Payments tab',
  'All cases backed by the Dentzy 5-10 Years Quality Guarantee',
  'Lab support: Mon-Sat, 9 AM to 7 PM IST',
];

const DEFAULT_STAFF_NOTICE_MESSAGES = [
  'Welcome to Dentzy Lab Operations Portal',
  'Ensure all case scans & QC checklists are logged before dispatch',
  'Priority cases marked Urgent must be completed within 24 hours',
  'Standard daily shift handover meeting at 6:00 PM',
  'Lab Support & Rush Desk hotline: +91 9503668112',
];

// ── App Settings D1 Table Auto-Ensure Helper ─────────────────────────────────
export async function ensureAppSettingsTable(db) {
  try {
    await db.prepare(
      `CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        updated_by TEXT DEFAULT 'admin'
      )`
    ).run();
  } catch (err) {
    logger.warn('ensureAppSettingsTable check error', { error: err.message });
  }
}

function parseNotice(row, defaults) {
  if (row?.value) {
    try {
      const parsed = JSON.parse(row.value);
      const messages = Array.isArray(parsed.messages) && parsed.messages.length > 0
        ? parsed.messages
        : (parsed.message ? [parsed.message] : defaults);
      return {
        enabled: parsed.enabled !== false,
        messages,
        message: messages[0] || '',
        updated_at: row.updated_at || null,
        updatedAt: row.updated_at || null,
        updated_by: row.updated_by || null,
        updatedBy: row.updated_by || null,
      };
    } catch {}
  }
  return {
    enabled: true,
    messages: defaults,
    message: defaults[0] || '',
    updated_at: null,
    updatedAt: null,
    updated_by: null,
    updatedBy: null,
  };
}

function cleanNoticeMessages(messages, legacyMessage) {
  const list = Array.isArray(messages) ? messages : (legacyMessage ? [legacyMessage] : []);
  if (list.length === 0 || list.length > 25) {
    throw new Error('Messages must be an array of 1 to 25 items.');
  }
  const cleaned = [];
  for (let i = 0; i < list.length; i++) {
    if (typeof list[i] !== 'string') {
      throw new Error(`Message at index ${i} must be a string.`);
    }
    const trimmed = list[i].trim();
    if (trimmed.length === 0 || trimmed.length > 250) {
      throw new Error(`Message at index ${i} must be 1-250 characters.`);
    }
    cleaned.push(trimmed);
  }
  return cleaned;
}

// GET /api/admin/settings/notice — fetch dentist notice bar config
admin.get('/settings/notice', verifyAdmin(), async (c) => {
  try {
    await ensureAppSettingsTable(c.env.DB);
    const row = await c.env.DB.prepare(
      "SELECT value, updated_at, updated_by FROM app_settings WHERE key = 'dentist_notice_bar'"
    ).first();
    return c.json(parseNotice(row, DEFAULT_NOTICE_MESSAGES));
  } catch (err) {
    logger.error('Admin notice get error', { error: err.message });
    return c.json(parseNotice(null, DEFAULT_NOTICE_MESSAGES));
  }
});

// PUT /api/admin/settings/notice — update dentist notice bar config
admin.put('/settings/notice', verifyAdmin(), async (c) => {
  try {
    await ensureAppSettingsTable(c.env.DB);
    const body = await c.req.json();
    if (typeof body.enabled !== 'boolean') {
      return c.json({ message: '"enabled" must be a boolean.' }, 400);
    }
    const cleaned = cleanNoticeMessages(body.messages, body.message);
    const value = JSON.stringify({ enabled: body.enabled, messages: cleaned });
    const ts = now();
    const updatedBy = c.get('admin').username;

    await c.env.DB.prepare(
      `INSERT INTO app_settings (key, value, updated_at, updated_by)
       VALUES ('dentist_notice_bar', ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         value = excluded.value,
         updated_at = excluded.updated_at,
         updated_by = excluded.updated_by`
    ).bind(value, ts, updatedBy).run();

    auditLog('ADMIN_NOTICE_UPDATED', { updated_by: updatedBy, count: cleaned.length, enabled: body.enabled });
    return c.json({
      success: true,
      enabled: body.enabled,
      messages: cleaned,
      message: cleaned[0] || '',
      updated_at: ts,
      updatedAt: ts,
      updated_by: updatedBy,
      updatedBy,
    });
  } catch (err) {
    logger.error('Admin notice update error', { error: err.message });
    return c.json({ message: err.message || 'Failed to update notice settings.' }, 400);
  }
});

// GET /api/admin/settings/staff-notice — fetch staff broadcast notice
admin.get('/settings/staff-notice', verifyAdmin(), async (c) => {
  try {
    await ensureAppSettingsTable(c.env.DB);
    const row = await c.env.DB.prepare(
      "SELECT value, updated_at, updated_by FROM app_settings WHERE key = 'staff_notice_bar'"
    ).first();
    return c.json(parseNotice(row, DEFAULT_STAFF_NOTICE_MESSAGES));
  } catch (err) {
    logger.error('Admin staff notice get error', { error: err.message });
    return c.json(parseNotice(null, DEFAULT_STAFF_NOTICE_MESSAGES));
  }
});

// PUT /api/admin/settings/staff-notice — update staff broadcast notice
admin.put('/settings/staff-notice', verifyAdmin(), async (c) => {
  try {
    await ensureAppSettingsTable(c.env.DB);
    const body = await c.req.json();
    if (typeof body.enabled !== 'boolean') {
      return c.json({ message: '"enabled" must be a boolean.' }, 400);
    }
    const cleaned = cleanNoticeMessages(body.messages, body.message);
    const value = JSON.stringify({ enabled: body.enabled, messages: cleaned });
    const ts = now();
    const updatedBy = c.get('admin').username;

    await c.env.DB.prepare(
      `INSERT INTO app_settings (key, value, updated_at, updated_by)
       VALUES ('staff_notice_bar', ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         value = excluded.value,
         updated_at = excluded.updated_at,
         updated_by = excluded.updated_by`
    ).bind(value, ts, updatedBy).run();

    auditLog('ADMIN_STAFF_NOTICE_UPDATED', { updated_by: updatedBy, count: cleaned.length, enabled: body.enabled });
    return c.json({
      success: true,
      enabled: body.enabled,
      messages: cleaned,
      message: cleaned[0] || '',
      updated_at: ts,
      updatedAt: ts,
      updated_by: updatedBy,
      updatedBy,
    });
  } catch (err) {
    logger.error('Admin staff notice update error', { error: err.message });
    return c.json({ message: err.message || 'Failed to update staff notice settings.' }, 400);
  }
});

// ── Maintenance Mode Settings (Admin) ─────────────────────────────────────────
// ponytail: Lean configuration schema with safe defaults and zero redundant fields
const DEFAULT_MAINTENANCE_CONFIG = {
  enabled: false,
  target: 'both',
  customMessage: 'We are upgrading our ceramic CAD/CAM milling server to serve your clinic faster.',
  estimatedTime: 'Expected back online: Today at 6:00 PM IST',
  showEmergencyContact: true,
};

function parseMaintenance(row) {
  if (row?.value) {
    try {
      const parsed = JSON.parse(row.value);
      return {
        enabled: Boolean(parsed.enabled),
        target: ['dentists', 'staff', 'both'].includes(parsed.target) ? parsed.target : 'both',
        customMessage: typeof parsed.customMessage === 'string' && parsed.customMessage.trim() ? parsed.customMessage.trim() : DEFAULT_MAINTENANCE_CONFIG.customMessage,
        estimatedTime: typeof parsed.estimatedTime === 'string' && parsed.estimatedTime.trim() ? parsed.estimatedTime.trim() : DEFAULT_MAINTENANCE_CONFIG.estimatedTime,
        showEmergencyContact: parsed.showEmergencyContact !== false,
        updated_at: row.updated_at || null,
        updatedAt: row.updated_at || null,
        updated_by: row.updated_by || null,
        updatedBy: row.updated_by || null,
      };
    } catch {}
  }
  return {
    ...DEFAULT_MAINTENANCE_CONFIG,
    updated_at: null,
    updatedAt: null,
    updated_by: null,
    updatedBy: null,
  };
}

// GET /api/admin/settings/maintenance — fetch maintenance mode configuration
admin.get('/settings/maintenance', verifyAdmin(), async (c) => {
  try {
    await ensureAppSettingsTable(c.env.DB);
    const row = await c.env.DB.prepare(
      "SELECT value, updated_at, updated_by FROM app_settings WHERE key = 'maintenance_mode'"
    ).first();
    return c.json(parseMaintenance(row));
  } catch (err) {
    logger.error('Admin maintenance settings get error', { error: err.message });
    return c.json(parseMaintenance(null));
  }
});

// PUT /api/admin/settings/maintenance — update maintenance mode configuration
admin.put('/settings/maintenance', verifyAdmin(), async (c) => {
  try {
    await ensureAppSettingsTable(c.env.DB);
    const body = await c.req.json();
    const result = updateMaintenanceSchema.safeParse(body);
    if (!result.success) {
      const firstError = result.error?.issues?.[0]?.message || result.error?.errors?.[0]?.message || 'Invalid maintenance configuration.';
      return c.json({ message: firstError }, 400);
    }

    const { enabled, target, customMessage, estimatedTime, showEmergencyContact } = result.data;
    const value = JSON.stringify({
      enabled,
      target,
      customMessage: customMessage || DEFAULT_MAINTENANCE_CONFIG.customMessage,
      estimatedTime: estimatedTime || DEFAULT_MAINTENANCE_CONFIG.estimatedTime,
      showEmergencyContact,
    });
    const ts = now();
    const updatedBy = c.get('admin').username;

    // ponytail: single upsert with ON CONFLICT prevents race conditions and duplicate keys
    await c.env.DB.prepare(
      `INSERT INTO app_settings (key, value, updated_at, updated_by)
       VALUES ('maintenance_mode', ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         value = excluded.value,
         updated_at = excluded.updated_at,
         updated_by = excluded.updated_by`
    ).bind(value, ts, updatedBy).run();

    auditLog('ADMIN_MAINTENANCE_MODE_UPDATED', { updated_by: updatedBy, enabled, target });

    return c.json({
      message: 'Maintenance settings updated.',
      enabled,
      target,
      customMessage: customMessage || DEFAULT_MAINTENANCE_CONFIG.customMessage,
      estimatedTime: estimatedTime || DEFAULT_MAINTENANCE_CONFIG.estimatedTime,
      showEmergencyContact,
      updated_at: ts,
      updatedAt: ts,
      updated_by: updatedBy,
      updatedBy,
    });
  } catch (err) {
    logger.error('Admin maintenance update error', { error: err.message });
    return c.json({ message: err.message || 'Failed to update maintenance settings.' }, 400);
  }
});

export default admin;

