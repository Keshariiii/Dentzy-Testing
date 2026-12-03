import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { SignJWT } from 'jose';
import app from '../src/index.js';
import { hashPassword, verifyJWT, passwordVersion } from '../src/utils/crypto.js';
import { adminPasswordVersion } from '../src/middleware/auth.js';
import * as staffValidators from '../src/validators/staff.js';

const STAFF_SECRET = 'test-staff-secret-key-task3-rbac-32chars';
const ADMIN_SECRET = 'test-admin-secret-key-task3-rbac-32chars';

async function makeStaffToken(payload) {
  return new SignJWT({ role: 'staff', ...payload })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(new TextEncoder().encode(STAFF_SECRET));
}

async function makeAdminToken(payload = {}) {
  return new SignJWT({ role: 'admin', username: 'admin', ...payload })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(new TextEncoder().encode(ADMIN_SECRET));
}

function extractCookieValue(setCookieHeader, name) {
  if (!setCookieHeader) return null;
  const match = setCookieHeader.match(new RegExp(`${name}=([^;]+)`));
  return match ? match[1] : null;
}

function createMockEnv(seed = {}) {
  const rateLimits = [...(seed.rateLimits || [])];
  const staffRows = [...(seed.staff || [])];
  const usersRows = [...(seed.users || [])];
  const ordersRows = [...(seed.orders || [])];
  const paymentsRows = [...(seed.payments || [])];
  const queries = [];

  const runStatement = async (sql, params) => {
    queries.push({ sql, params });
    if (sql.includes('DELETE FROM rate_limits WHERE key = ? AND ts < ?')) {
      const [key, windowStart] = params;
      for (let i = rateLimits.length - 1; i >= 0; i--) {
        if (rateLimits[i].key === key && rateLimits[i].ts < windowStart) rateLimits.splice(i, 1);
      }
      return { meta: { changes: 1 } };
    }
    if (sql.includes('DELETE FROM rate_limits WHERE key = ?')) {
      const [key] = params;
      for (let i = rateLimits.length - 1; i >= 0; i--) {
        if (rateLimits[i].key === key) rateLimits.splice(i, 1);
      }
      return { meta: { changes: 1 } };
    }
    if (sql.includes('INSERT INTO rate_limits')) {
      rateLimits.push({ key: params[0], ts: params[1] });
      return { meta: { changes: 1 } };
    }
    if (sql.includes('INSERT INTO lab_orders')) {
      ordersRows.push({
        id: params[0],
        ownerId: params[1],
        patientName: params[2],
        caseId: params[3],
        serviceType: params[4],
        status: 'Pending',
        stage: 'received',
      });
      return { meta: { changes: 1 } };
    }
    if (sql.includes('DELETE FROM lab_orders WHERE id = ?')) {
      const idx = ordersRows.findIndex(o => o.id === params[0]);
      if (idx >= 0) ordersRows.splice(idx, 1);
      return { meta: { changes: idx >= 0 ? 1 : 0 } };
    }
    if (sql.includes('INSERT INTO payments')) {
      paymentsRows.push({
        id: params[0],
        ownerId: params[1],
        patientName: params[2],
        caseId: params[3],
        amount: params[5],
        status: 'Pending',
      });
      return { meta: { changes: 1 } };
    }
    if (sql.includes('DELETE FROM payments WHERE id = ?')) {
      const idx = paymentsRows.findIndex(p => p.id === params[0]);
      if (idx >= 0) paymentsRows.splice(idx, 1);
      return { meta: { changes: idx >= 0 ? 1 : 0 } };
    }
    return { meta: { changes: 1 } };
  };

  const firstStatement = async (sql, params) => {
    queries.push({ sql, params });
    if (sql.includes('SELECT COUNT(*) as cnt FROM rate_limits WHERE key = ? AND ts >= ?')) {
      const [key, windowStart] = params;
      const cnt = rateLimits.filter(r => r.key === key && r.ts >= windowStart).length;
      return { cnt };
    }
    if (sql.includes('SELECT MIN(ts) as oldest FROM rate_limits WHERE key = ? AND ts >= ?')) {
      const [key, windowStart] = params;
      const hits = rateLimits.filter(r => r.key === key && r.ts >= windowStart).map(r => r.ts);
      return { oldest: hits.length ? Math.min(...hits) : null };
    }
    if (sql.includes('SELECT key FROM rate_limits WHERE key = ? AND ts >= ? LIMIT 1')) {
      return null;
    }
    if (sql.includes('FROM staff WHERE id = ?')) {
      return staffRows.find(s => s.id === params[0]) || null;
    }
    if (sql.includes('SELECT password FROM staff WHERE id = ?')) {
      return staffRows.find(s => s.id === params[0]) || null;
    }
    if (sql.includes('FROM staff WHERE username = ?')) {
      return staffRows.find(s => s.username?.toLowerCase() === String(params[0]).toLowerCase()) || null;
    }
    if (sql.includes('SELECT id, status FROM staff WHERE id = ?')) {
      return staffRows.find(s => s.id === params[0]) || null;
    }
    if (sql.includes('FROM staff WHERE designation = ?')) {
      return staffRows.find(s => s.designation === params[0] && s.status === 'active') || null;
    }
    if (sql.includes('FROM users WHERE id = ?')) {
      return usersRows.find(u => u.id === params[0]) || null;
    }
    if (sql.includes('SELECT COALESCE(SUM(amount),0) as totalDebt FROM payments')) {
      if (typeof seed.getDebt === 'function') {
        return { totalDebt: seed.getDebt(paymentsRows) };
      }
      const totalDebt = paymentsRows
        .filter(p => p.ownerId === params[0] && (p.status === 'Pending' || p.status === 'Overdue'))
        .reduce((sum, p) => sum + Number(p.amount || 0), 0);
      return { totalDebt };
    }
    if (sql.includes('SELECT * FROM lab_orders WHERE id = ?')) {
      return ordersRows.find(o => o.id === params[0]) || null;
    }
    if (sql.includes('FROM lab_orders o') && sql.includes('WHERE o.id = ? OR o.caseId = ?')) {
      return ordersRows.find(o => o.id === params[0] || o.caseId === params[1]) || null;
    }
    if (sql.includes('SELECT id, status FROM lab_orders WHERE id = ?')) {
      return ordersRows.find(o => o.id === params[0]) || null;
    }
    if (sql.includes('MAX(CAST(employeeId AS INTEGER))')) {
      return { maxId: 1 };
    }
    return null;
  };

  const allStatement = async (sql, params) => {
    queries.push({ sql, params });
    return { results: [] };
  };

  const DB = {
    prepare(sql) {
      return {
        _sql: sql,
        _params: [],
        bind(...params) {
          return {
            _sql: sql,
            _params: params,
            first: () => firstStatement(sql, params),
            all: () => allStatement(sql, params),
            run: () => runStatement(sql, params),
          };
        },
        first: () => firstStatement(sql, []),
        all: () => allStatement(sql, []),
        run: () => runStatement(sql, []),
      };
    },
    async batch(stmts) {
      const results = [];
      for (const s of stmts) {
        if (s._sql.startsWith('SELECT')) {
          const row = await s.first();
          results.push({ results: row ? [row] : [] });
        } else {
          results.push(await s.run());
        }
      }
      return results;
    },
  };

  return {
    DB,
    STAFF_JWT_SECRET: STAFF_SECRET,
    ADMIN_JWT_SECRET: ADMIN_SECRET,
    ADMIN_USERNAME: 'admin',
    ADMIN_PASSWORD: 'SuperSecretAdminPassword1!',
    _state: { queries, rateLimits, ordersRows, paymentsRows },
  };
}

describe('Task 3 RBAC, Input Validation, Rate Limiting & Query Hardening', () => {
  it('blocks Delivery staff with 403 on GET /api/staff/orders', async () => {
    const env = createMockEnv({
      staff: [{ id: 'staff-del-1', username: 'rider1', displayName: 'Rider', designation: 'Delivery', status: 'active' }],
    });
    const token = await makeStaffToken({ id: 'staff-del-1', username: 'rider1' });
    const res = await app.request('/api/staff/orders', {
      headers: { Cookie: `dentzy_staff_jwt=${token}` },
    }, env);
    assert.equal(res.status, 403);
  });

  it('rejects Infinity, negative amount, inactive/missing assigned_staff_id, and oversized notes on POST /api/staff/orders', async () => {
    assert.ok(staffValidators.staffCreateOrderSchema, 'staffCreateOrderSchema must be exported');
    const infCheck = staffValidators.staffCreateOrderSchema.safeParse({
      dentistId: 'dentist-1',
      patientName: 'John Doe',
      amount: Infinity,
    });
    assert.equal(infCheck.success, false);

    const env = createMockEnv({
      staff: [
        { id: 'staff-rec-1', username: 'rec1', displayName: 'Reception', designation: 'Receptionist', status: 'active' },
        { id: 'staff-inactive', username: 'oldtech', displayName: 'Old Tech', designation: 'Ceramic', status: 'inactive' },
      ],
      users: [{ id: 'dentist-1', name: 'Dr. Smile', email: 'smile@dentzy.in', status: 'approved' }],
    });
    const token = await makeStaffToken({ id: 'staff-rec-1', username: 'rec1' });

    const negRes = await app.request('/api/staff/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: `dentzy_staff_jwt=${token}` },
      body: JSON.stringify({ dentistId: 'dentist-1', patientName: 'John Doe', amount: -50 }),
    }, env);
    assert.equal(negRes.status, 422);

    const notesRes = await app.request('/api/staff/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: `dentzy_staff_jwt=${token}` },
      body: JSON.stringify({ dentistId: 'dentist-1', patientName: 'John Doe', notes: 'x'.repeat(2001) }),
    }, env);
    assert.equal(notesRes.status, 422);

    const inactiveStaffRes = await app.request('/api/staff/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: `dentzy_staff_jwt=${token}` },
      body: JSON.stringify({ dentistId: 'dentist-1', patientName: 'John Doe', assigned_staff_id: 'staff-inactive' }),
    }, env);
    assert.equal(inactiveStaffRes.status, 400);

    const missingStaffRes = await app.request('/api/staff/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: `dentzy_staff_jwt=${token}` },
      body: JSON.stringify({ dentistId: 'dentist-1', patientName: 'John Doe', assigned_staff_id: 'staff-does-not-exist' }),
    }, env);
    assert.equal(missingStaffRes.status, 400);
  });

  it('rejects stage and status=Cancelled on PATCH /api/staff/orders/:id with 422', async () => {
    const env = createMockEnv({
      staff: [{ id: 'staff-rec-1', username: 'rec1', displayName: 'Reception', designation: 'Receptionist', status: 'active' }],
      orders: [{ id: 'ord-1', status: 'Pending', stage: 'received' }],
    });
    const token = await makeStaffToken({ id: 'staff-rec-1', username: 'rec1' });

    const stageRes = await app.request('/api/staff/orders/ord-1', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: `dentzy_staff_jwt=${token}` },
      body: JSON.stringify({ stage: 'qc' }),
    }, env);
    assert.equal(stageRes.status, 422);

    const cancelRes = await app.request('/api/staff/orders/ord-1', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: `dentzy_staff_jwt=${token}` },
      body: JSON.stringify({ status: 'Cancelled' }),
    }, env);
    assert.equal(cancelRes.status, 422);
  });

  it('rejects reverting a completed delivery back to dispatched on PATCH /api/staff/deliveries/:orderId/status', async () => {
    const env = createMockEnv({
      staff: [{ id: 'staff-del-1', username: 'rider1', displayName: 'Rider', designation: 'Delivery', status: 'active' }],
      orders: [{ id: 'ord-done', caseId: 'DZ-20260101-AAAA', stage: 'completed', status: 'Completed', patientName: 'Jane' }],
    });
    const token = await makeStaffToken({ id: 'staff-del-1', username: 'rider1' });

    const res = await app.request('/api/staff/deliveries/ord-done/status', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: `dentzy_staff_jwt=${token}` },
      body: JSON.stringify({ status: 'dispatched' }),
    }, env);
    assert.equal(res.status, 400);
  });

  it('enforces strong password policy, rejects reuse, and rate-limits PUT /api/staff/change-password', async () => {
    const currentHash = await hashPassword('CurrentP@ss1');
    const env = createMockEnv({
      staff: [{ id: 'staff-1', username: 'tech1', displayName: 'Tech', designation: 'Ceramic', status: 'active', password: currentHash }],
    });
    const token = await makeStaffToken({ id: 'staff-1', username: 'tech1', pv: passwordVersion(currentHash) });

    const weakRes = await app.request('/api/staff/change-password', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: `dentzy_staff_jwt=${token}` },
      body: JSON.stringify({ currentPassword: 'CurrentP@ss1', newPassword: 'weakpass' }),
    }, env);
    assert.equal(weakRes.status, 422);

    const sameRes = await app.request('/api/staff/change-password', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: `dentzy_staff_jwt=${token}` },
      body: JSON.stringify({ currentPassword: 'CurrentP@ss1', newPassword: 'CurrentP@ss1' }),
    }, env);
    assert.equal(sameRes.status, 400);

    for (let i = 0; i < 5; i++) {
      const failRes = await app.request('/api/staff/change-password', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: `dentzy_staff_jwt=${token}` },
        body: JSON.stringify({ currentPassword: 'WrongPassword1!', newPassword: 'NewStrongP@ss2' }),
      }, env);
      assert.equal(failRes.status, 401);
    }

    const lockedRes = await app.request('/api/staff/change-password', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: `dentzy_staff_jwt=${token}` },
      body: JSON.stringify({ currentPassword: 'WrongPassword1!', newPassword: 'NewStrongP@ss2' }),
    }, env);
    assert.equal(lockedRes.status, 429);
  });

  it('rejects unrecognized designation on POST /api/admin/staff and weak passwords on PATCH /api/admin/staff/:id', async () => {
    const env = createMockEnv({
      staff: [{ id: 'staff-1', username: 'tech1', email: '', designation: 'Ceramic', status: 'active' }],
    });
    const adminToken = await makeAdminToken();

    const createRes = await app.request('/api/admin/staff', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: `dentzy_admin_jwt=${adminToken}` },
      body: JSON.stringify({
        username: 'bad_role_user',
        password: 'StrongP@ssword1',
        displayName: 'Bad Role',
        designation: 'RandomInvalidRole',
      }),
    }, env);
    assert.equal(createRes.status, 422);

    const editRes = await app.request('/api/admin/staff/staff-1', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: `dentzy_admin_jwt=${adminToken}` },
      body: JSON.stringify({ password: 'weakpassword' }),
    }, env);
    assert.equal(editRes.status, 422);
  });

  it('rejects malformed month parameter on GET /api/admin/staff/metrics and GET /api/admin/staff/:id/attendance', async () => {
    const env = createMockEnv();
    const adminToken = await makeAdminToken();

    const metricsRes = await app.request('/api/admin/staff/metrics?month=%25', {
      headers: { Cookie: `dentzy_admin_jwt=${adminToken}` },
    }, env);
    assert.equal(metricsRes.status, 400);

    const attRes = await app.request('/api/admin/staff/staff-1/attendance?month=%25', {
      headers: { Cookie: `dentzy_admin_jwt=${adminToken}` },
    }, env);
    assert.equal(attRes.status, 400);
  });

  it('includes apv claim in dentzy_admin_jwt on POST /api/admin/login and uses 7d JWT for staff login', async () => {
    const staffHash = await hashPassword('StaffPass@123');
    const env = createMockEnv({
      staff: [{ id: 'staff-1', username: 'tech1', displayName: 'Tech', designation: 'Ceramic', status: 'active', password: staffHash }],
    });

    const adminRes = await app.request('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: env.ADMIN_USERNAME, password: env.ADMIN_PASSWORD }),
    }, env);
    assert.equal(adminRes.status, 200);
    const adminJwt = extractCookieValue(adminRes.headers.get('set-cookie'), 'dentzy_admin_jwt');
    assert.ok(adminJwt);
    const adminPayload = await verifyJWT(adminJwt, ADMIN_SECRET);
    assert.equal(adminPayload.apv, await adminPasswordVersion(env.ADMIN_PASSWORD));

    const staffRes = await app.request('/api/staff/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'tech1', password: 'StaffPass@123' }),
    }, env);
    assert.equal(staffRes.status, 200);
    const staffCookie = staffRes.headers.get('set-cookie');
    const staffJwt = extractCookieValue(staffCookie, 'dentzy_staff_jwt');
    assert.ok(staffJwt);
    const staffPayload = await verifyJWT(staffJwt, STAFF_SECRET);
    assert.equal(staffPayload.exp - staffPayload.iat, 7 * 24 * 60 * 60);
    assert.ok(staffCookie.includes(`Max-Age=${7 * 24 * 60 * 60}`));
  });

  it('escapes LIKE wildcards in search queries on GET /api/admin/orders', async () => {
    const env = createMockEnv();
    const adminToken = await makeAdminToken();

    const res = await app.request('/api/admin/orders?search=100%25_test%5C', {
      headers: { Cookie: `dentzy_admin_jwt=${adminToken}` },
    }, env);
    assert.equal(res.status, 200);

    const searchQuery = env._state.queries.find(q => q.sql.includes('o.patientName LIKE ?'));
    assert.ok(searchQuery);
    assert.ok(searchQuery.sql.includes("ESCAPE '\\'"));
    assert.equal(searchQuery.params[0], '%100\\%\\_test\\\\%');
  });

  it('rolls back order & payment if post-insert debt hits credit limit on POST /api/staff/orders', async () => {
    // Simulate concurrent request pushing debt over 200000 after insert
    const env = createMockEnv({
      staff: [{ id: 'staff-rec-1', username: 'rec1', displayName: 'Reception', designation: 'Receptionist', status: 'active' }],
      users: [{ id: 'dentist-1', name: 'Dr. Smile', email: 'smile@dentzy.in', status: 'approved' }],
      payments: [{ id: 'pay-existing', ownerId: 'dentist-1', amount: 199000, status: 'Pending' }],
    });
    const token = await makeStaffToken({ id: 'staff-rec-1', username: 'rec1' });

    const res = await app.request('/api/staff/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: `dentzy_staff_jwt=${token}` },
      body: JSON.stringify({
        dentistId: 'dentist-1',
        patientName: 'Over Limit',
        amount: 2000,
      }),
    }, env);
    assert.equal(res.status, 403);
    assert.equal(env._state.ordersRows.length, 0);
    assert.equal(env._state.paymentsRows.length, 1);
  });
});
