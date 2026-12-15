import { Hono } from 'hono';
import { cors } from 'hono/cors';
import auth from './routes/auth.js';
import admin from './routes/admin.js';
import dashboard from './routes/dashboard.js';
import contact from './routes/contact.js';
import staff from './routes/staff.js';
import { sendEmail } from './utils/email.js';
import { verifyAnyAuth } from './middleware/auth.js';
import { calculateOrderAmount } from './utils/pricing.js';
import { maintenanceGuard } from './middleware/maintenance.js';
import { bindAuditContext } from './utils/logger.js';
import { normalizeDesignation } from './utils/roles.js';
import { parseRangeParam, RANGE_LABELS } from './utils/id.js';

const app = new Hono();

const isAllowedOrigin = (origin, env) => {
  if (!origin) return null;
  const origins = (env?.ALLOWED_ORIGINS || '').split(',').map(o => o.trim()).filter(Boolean);
  if (origins.includes(origin)) return origin;
  // Wildcard match (e.g. https://*.dentzy-testing.pages.dev — single DNS label only)
  for (const o of origins) {
    if (o.includes('*')) {
      const re = new RegExp('^' + o.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^./]+') + '$');
      if (re.test(origin)) return origin;
    }
  }
  // Local network (localhost, 192.168.*, 10.*, 172.16-31.*) & native shells — dev only
  if (env?.NODE_ENV !== 'production') {
    if (origin.startsWith('capacitor://') || origin.startsWith('ionic://')) {
      return origin;
    }
    try {
      const host = new URL(origin).hostname;
      if (
        host === 'localhost' ||
        host === '127.0.0.1' ||
        /^192\.168\./.test(host) ||
        /^10\./.test(host) ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(host)
      )
        return origin;
    } catch { }
  }
  return null;
};

// ── CORS ─────────────────────────────────────────────────────────────────────
app.use('*', async (c, next) => {
  const corsMiddleware = cors({
    origin: (origin) => isAllowedOrigin(origin, c.env),
    credentials: true,
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization'],
    maxAge: 86400,
  });

  return corsMiddleware(c, next);
});

// ── Security headers (100% HTTPS & Protection) ──────────────────────────────
app.use('*', async (c, next) => {
  await next();
  if (c.env?.NODE_ENV === 'production') {
    c.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
  }
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('X-Frame-Options', 'DENY');
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  c.header('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  c.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (!c.res.headers.has('Cache-Control')) {
    c.header('Cache-Control', 'no-store, no-cache, must-revalidate');
  }
  if (!['dentzy.in', 'www.dentzy.in'].includes(new URL(c.req.url).hostname)) {
    c.header('X-Robots-Tag', 'noindex, nofollow, noarchive');
  }
});

// ── CSRF Origin / Sec-Fetch-Site Guard for Mutating API Requests ─────────────
app.use('/api/*', async (c, next) => {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(c.req.method)) {
    if (c.req.header('sec-fetch-site') === 'cross-site') {
      return c.json({ message: 'Forbidden' }, 403);
    }
    const origin = c.req.header('origin');
    if (origin && !isAllowedOrigin(origin, c.env)) {
      return c.json({ message: 'Forbidden' }, 403);
    }
  }
  await next();
});

// ── Health check ─────────────────────────────────────────────────────────────
app.get('/api/health', async (c) => {
  let dbOk = false;
  try {
    await c.env.DB.prepare('SELECT 1').first();
    dbOk = true;
  } catch { }
  return c.json({ status: 'ok', db: dbOk ? 'connected' : 'error', time: new Date().toISOString() });
});

// ── Public Maintenance Status (Never Blocked) ─────────────────────────────────
// ponytail: Public read of maintenance config so clients can check live status and reconnect
app.get('/api/maintenance/status', async (c) => {
  let maintenance = {
    enabled: false,
    target: 'both',
    customMessage: 'We are upgrading our ceramic CAD/CAM milling server to serve your clinic faster.',
    estimatedTime: 'Expected back online: Today at 6:00 PM IST',
    showEmergencyContact: true,
    updated_at: null,
    updatedAt: null,
  };

  try {
    const row = await c.env.DB.prepare(
      "SELECT value, updated_at FROM app_settings WHERE key = 'maintenance_mode'"
    ).first();
    if (row?.value) {
      const parsed = JSON.parse(row.value);
      maintenance = {
        enabled: Boolean(parsed.enabled),
        target: ['dentists', 'staff', 'both'].includes(parsed.target) ? parsed.target : 'both',
        customMessage: typeof parsed.customMessage === 'string' && parsed.customMessage.trim() ? parsed.customMessage.trim() : maintenance.customMessage,
        estimatedTime: typeof parsed.estimatedTime === 'string' && parsed.estimatedTime.trim() ? parsed.estimatedTime.trim() : maintenance.estimatedTime,
        showEmergencyContact: parsed.showEmergencyContact !== false,
        updated_at: row.updated_at || null,
        updatedAt: row.updated_at || null,
      };
    }
  } catch {}

  c.header('Cache-Control', 'no-store, no-cache, must-revalidate');
  return c.json({
    ...maintenance,
    serverTime: new Date().toISOString(),
  });
});

// ── Audit Context Middleware (CERT-In 180-Day D1 Persistence) ──────────────
app.use('*', async (c, next) => {
  let executionCtx = null;
  try {
    executionCtx = c.executionCtx;
  } catch {}
  bindAuditContext(c.env?.DB, executionCtx);
  await next();
});

// ── Fast Global Maintenance Middleware ───────────────────────────────────────
// ponytail: Guard runs after public endpoints and before protected application routes
app.use('*', maintenanceGuard());

// ── Routes ───────────────────────────────────────────────────────────────────
app.route('/api/auth', auth);
app.route('/api/admin', admin);
app.route('/api/staff', staff);
app.route('/api/dashboard', dashboard);
app.route('/api/contact', contact);

const canStaffReadPayments = (c) =>
  c.get('role') !== 'staff' || ['CEO', 'CTO', 'Receptionist'].includes(normalizeDesignation(c.get('staff')?.designation));

// ── Batch Invoice (Admin, Executive/Receptionist Staff, or owning Dentist) ───
app.get('/api/payments/batch/:batchId', verifyAnyAuth(), async (c) => {
  if (!canStaffReadPayments(c)) return c.json({ message: 'Forbidden' }, 403);
  const batchId = c.req.param('batchId');
  const role = c.get('role');
  const user = c.get('user');

  const { results: batchPayments } = await c.env.DB.prepare(
    `SELECT p.*, o.serviceType, COALESCE(o.teeth_data, '[]') as teethData, o.dueDate, u.name as dentistName, u.clinicName, u.phone as dentistPhone, u.address as dentistAddress
     FROM payments p
     LEFT JOIN lab_orders o ON p.caseId = o.caseId AND p.ownerId = o.ownerId
     LEFT JOIN users u ON p.ownerId = u.id
     WHERE p.batchId = ?`
  ).bind(batchId).all();

  if (!batchPayments || batchPayments.length === 0) {
    return c.json({ message: 'Batch invoice not found.' }, 404);
  }

  // ponytail: strict cross-tenant isolation, verify EVERY record belongs to authenticated dentist
  if (role === 'user' && batchPayments.some(p => p.ownerId !== user.id)) {
    return c.json({ message: 'Forbidden' }, 403);
  }

  const first = batchPayments[0];
  const items = batchPayments.map(p => {
    let teethStr = '1 unit';
    try {
      const arr = JSON.parse(p.teethData || '[]');
      if (Array.isArray(arr) && arr.length > 0) {
        teethStr = `${arr.join(', ')} (${arr.length} ${arr.length === 1 ? 'unit' : 'units'})`;
      }
    } catch {}

    const effAmt = Number(p.amount) > 0 ? Number(p.amount) : calculateOrderAmount({ serviceType: p.serviceType, teeth_data: p.teethData }).amount;
    return {
      caseId: p.caseId,
      patientName: p.patientName,
      service: p.serviceType || 'Dental Prosthetics',
      teeth: teethStr,
      amount: effAmt,
      dueDate: p.dueDate,
    };
  });
  const totalAmount = items.reduce((s, it) => s + it.amount, 0);

  return c.json({
    batchId,
    statementNumber: batchId,
    status: first.status,
    paymentMode: first.paymentMode || '',
    referenceNumber: first.referenceNumber || '',
    paidAt: first.paidAt || null,
    notes: first.description || '',
    dentist: {
      name: first.dentistName || 'Registered Practitioner',
      clinicName: first.clinicName || '',
      phone: first.dentistPhone || '',
      address: (first.dentistAddress || '').trim(),
    },
    items,
    totalAmount,
  });
});

// ── Unpaid Statement / Outstanding Bill (Admin, Executive/Receptionist Staff, or owning Dentist) ────
app.get('/api/payments/unpaid-statement', verifyAnyAuth(), async (c) => {
  if (!canStaffReadPayments(c)) return c.json({ message: 'Forbidden' }, 403);
  const role = c.get('role');
  const user = c.get('user');
  const requestedDentistId = c.req.query('dentistId');
  const month = c.req.query('month');
  const rawRange = c.req.query('range');

  if (month && rawRange) {
    return c.json({ message: 'Provide either month or range, not both.' }, 400);
  }
  if (month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    return c.json({ message: 'Invalid month format. Expected YYYY-MM.' }, 400);
  }
  const parsedRange = parseRangeParam(rawRange);
  if (!parsedRange.valid) {
    return c.json({ message: 'Invalid range filter. Allowed: 1m, 3m, 6m, 1y, all.' }, 400);
  }

  let targetOwnerId = user?.id;
  if (role === 'admin' || role === 'staff') {
    if (!requestedDentistId) {
      return c.json({ message: 'Dentist ID (dentistId) is required for administrative billing statements.' }, 400);
    }
    targetOwnerId = requestedDentistId;
  } else if (role === 'user') {
    if (requestedDentistId && requestedDentistId !== user.id) {
      return c.json({ message: 'Forbidden' }, 403);
    }
    targetOwnerId = user.id;
  }

  let sql = `
    SELECT o.id as orderId, o.caseId, o.patientName, o.serviceType,
           COALESCE(o.teeth_data, '[]') as teethData, o.dueDate, o.createdAt,
           COALESCE(p.id, '') as paymentId,
           COALESCE(p.amount, 0) as amount,
           COALESCE(p.status, 'Pending') as status,
           u.name as dentistName, u.clinicName, u.phone as dentistPhone, u.address as dentistAddress
    FROM lab_orders o
    LEFT JOIN payments p ON o.caseId = p.caseId AND o.ownerId = p.ownerId
    LEFT JOIN users u ON o.ownerId = u.id
    WHERE o.ownerId = ? AND COALESCE(p.status, 'Pending') IN ('Pending', 'Overdue') AND o.status != 'Cancelled'
  `;
  const params = [targetOwnerId];

  if (month) {
    sql += ' AND o.createdAt LIKE ?';
    params.push(`${month}%`);
  } else if (parsedRange.cutoffISO) {
    sql += ' AND o.createdAt >= ?';
    params.push(parsedRange.cutoffISO);
  }

  // ponytail: bounded statement query ceiling to prevent unbounded reads
  sql += ' ORDER BY o.createdAt ASC LIMIT 500';

  const { results } = await c.env.DB.prepare(sql).bind(...params).all();

  const dentistInfo = results && results.length > 0 ? {
    name: results[0].dentistName || 'Registered Practitioner',
    clinicName: results[0].clinicName || '',
    phone: results[0].dentistPhone || '',
    address: results[0].dentistAddress || '',
  } : await (async () => {
    const u = await c.env.DB.prepare('SELECT name, clinicName, phone, address FROM users WHERE id = ?').bind(targetOwnerId).first();
    return {
      name: u?.name || 'Registered Practitioner',
      clinicName: u?.clinicName || '',
      phone: u?.phone || '',
      address: u?.address || '',
    };
  })();

  const items = (results || []).map(row => {
    let teethStr = '1 unit';
    try {
      const arr = JSON.parse(row.teethData || '[]');
      if (Array.isArray(arr) && arr.length > 0) {
        teethStr = `${arr.join(', ')} (${arr.length} ${arr.length === 1 ? 'unit' : 'units'})`;
      }
    } catch {}

    const effAmt = Number(row.amount) > 0 ? Number(row.amount) : calculateOrderAmount({ serviceType: row.serviceType, teeth_data: row.teethData }).amount;
    return {
      orderId: row.orderId,
      caseId: row.caseId,
      patientName: row.patientName,
      service: row.serviceType || 'Dental Prosthetics Restoration',
      teeth: teethStr,
      amount: effAmt,
      dueDate: row.dueDate,
      createdAt: row.createdAt,
      status: row.status,
    };
  });

  const totalAmount = items.reduce((sum, item) => sum + item.amount, 0);
  const monthTag = month || new Date().toISOString().slice(0, 7);
  const randSuffix = (targetOwnerId || 'USER').slice(-4).toUpperCase();
  const periodLabel = month || RANGE_LABELS.get(parsedRange.range) || 'All Outstanding';

  return c.json({
    statementType: 'UNPAID_BILL',
    statementNumber: `BILL-${monthTag.replace('-', '')}-${randSuffix}`,
    month: periodLabel,
    range: parsedRange.range,
    status: 'Pending',
    paymentMode: '',
    referenceNumber: '',
    paidAt: null,
    dentist: dentistInfo,
    items,
    totalAmount,
  });
});

// ── Single Invoice (Admin, Executive/Receptionist Staff, or owning Dentist) ───
app.get('/api/payments/single/:id', verifyAnyAuth(), async (c) => {
  if (!canStaffReadPayments(c)) return c.json({ message: 'Forbidden' }, 403);
  const id = c.req.param('id');
  const role = c.get('role');
  const user = c.get('user');

  const payment = await c.env.DB.prepare(
    `SELECT p.*, o.serviceType, COALESCE(o.teeth_data, '[]') as teethData, o.dueDate as orderDueDate,
            u.name as dentistName, u.clinicName, u.phone as dentistPhone, u.address as dentistAddress
     FROM payments p
     LEFT JOIN lab_orders o ON p.caseId = o.caseId AND p.ownerId = o.ownerId
     LEFT JOIN users u ON p.ownerId = u.id
     WHERE p.id = ? OR p.caseId = ? OR o.id = ?`
  ).bind(id, id, id).first();

  if (!payment) {
    return c.json({ message: 'Invoice not found.' }, 404);
  }

  if (role === 'user' && payment.ownerId !== user.id) {
    return c.json({ message: 'Forbidden' }, 403);
  }

  let parsedTeeth = '';
  try {
    const arr = JSON.parse(payment.teethData || '[]');
    if (Array.isArray(arr) && arr.length > 0) {
      parsedTeeth = `${arr.join(', ')} (${arr.length} ${arr.length === 1 ? 'unit' : 'units'})`;
    }
  } catch {}

  const effAmt = Number(payment.amount) > 0 ? Number(payment.amount) : calculateOrderAmount({ serviceType: payment.serviceType, teeth_data: payment.teethData }).amount;

  return c.json({
    id: payment.id,
    caseId: payment.caseId,
    invoiceNumber: payment.invoiceNumber || `INV-${payment.caseId}`,
    patientName: payment.patientName,
    serviceType: payment.serviceType || 'Dental Prosthetics',
    teeth: parsedTeeth || '1 unit',
    amount: effAmt,
    status: payment.status,
    paymentMode: payment.paymentMode || '',
    referenceNumber: payment.referenceNumber || '',
    paidAt: payment.paidAt || null,
    dueDate: payment.dueDate || payment.orderDueDate || null,
    createdAt: payment.createdAt,
    dentist: {
      name: payment.dentistName || 'Registered Practitioner',
      clinicName: payment.clinicName || '',
      phone: payment.dentistPhone || '',
      address: (payment.dentistAddress || '').trim(),
    },
  });
});

// ── Root ─────────────────────────────────────────────────────────────────────
app.get('/', (c) => c.text('Dentzy Backend is Running'));

// ── Global error handler ─────────────────────────────────────────────────────
app.onError((err, c) => {
  let path = c.req.path;
  try { path = new URL(c.req.url).pathname; } catch {}
  const logEntry = { level: 'error', message: err.message, path };
  if (c.env?.NODE_ENV !== 'production') logEntry.stack = err.stack;
  console.error(JSON.stringify(logEntry));

  if (err.message?.includes('UNIQUE constraint failed'))
    return c.json({ message: 'Duplicate entry. This value is already in use.' }, 409);

  return c.json({ message: 'Internal server error.' }, 500);
});

export default app;
