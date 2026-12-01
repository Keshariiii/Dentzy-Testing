import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import app from '../src/index.js';
import { checkRateLimit } from '../src/utils/rateLimit.js';
import { createOtpToken, verifyOtpToken, signJWT, passwordVersion } from '../src/utils/crypto.js';
import { verifyGoogleIdToken, consumeGoogleCredential } from '../src/utils/googleAuth.js';
import {
  sendUnregisteredLoginAdminAlert,
  sendStaffEmailVerificationOtp,
  sendStaffEmailChangedNotice,
} from '../src/utils/email.js';

/** Minimal in-memory D1 rate_limits stub (supports omitting db.batch). */
function createRateLimitDb({ withBatch = false } = {}) {
  const rows = [];

  const execSql = (query, args) => {
    const q = query.trim();
    return {
      run: async () => {
        if (q.startsWith('DELETE FROM rate_limits WHERE key = ? AND ts < ?')) {
          const [key, cutoff] = args;
          for (let i = rows.length - 1; i >= 0; i--) {
            if (rows[i].key === key && rows[i].ts < cutoff) rows.splice(i, 1);
          }
        } else if (q.startsWith('DELETE FROM rate_limits WHERE key LIKE ? AND ts < ?')) {
          const [pattern, cutoff] = args;
          const prefix = pattern.replace(/%$/, '');
          for (let i = rows.length - 1; i >= 0; i--) {
            if (rows[i].key.startsWith(prefix) && rows[i].ts < cutoff) rows.splice(i, 1);
          }
        } else if (q.startsWith('INSERT INTO rate_limits')) {
          const [key, ts] = args;
          rows.push({ key, ts });
        }
        return { meta: { changes: 1 } };
      },
      first: async () => {
        if (q.startsWith('SELECT COUNT(*) as cnt FROM rate_limits')) {
          const [key, windowStart] = args;
          const cnt = rows.filter(r => r.key === key && r.ts >= windowStart).length;
          return { cnt };
        }
        if (q.startsWith('SELECT MIN(ts) as oldest FROM rate_limits')) {
          const [key, windowStart] = args;
          const matches = rows.filter(r => r.key === key && r.ts >= windowStart).map(r => r.ts);
          return { oldest: matches.length ? Math.min(...matches) : null };
        }
        if (q.startsWith('SELECT key FROM rate_limits WHERE key = ? AND ts >= ?')) {
          const [key, nowMs] = args;
          const hit = rows.find(r => r.key === key && r.ts >= nowMs);
          return hit ? { key: hit.key } : null;
        }
        if (q.startsWith('SELECT key FROM rate_limits WHERE key = ?')) {
          const [key] = args;
          const hit = rows.find(r => r.key === key);
          return hit ? { key: hit.key } : null;
        }
        return null;
      },
      all: async () => ({ results: [] }),
    };
  };

  const db = {
    rows,
    prepare: (query) => ({
      bind: (...args) => ({ ...execSql(query, args), _stmt: { query, args } }),
    }),
  };

  if (withBatch) {
    db.batch = async (stmts) => {
      const results = [];
      for (const s of stmts) {
        if (s._stmt.query.trim().startsWith('SELECT COUNT(*)')) {
          results.push({ results: [await s.first()] });
        } else {
          results.push(await s.run());
        }
      }
      return results;
    };
  }

  return db;
}

describe('Task 2: RateLimit Fallback & Scoped OTP Tokens', () => {
  it('runs sequential fallback in checkRateLimit when db.batch is omitted and never fails open', async () => {
    const db = createRateLimitDb({ withBatch: false });
    const r1 = await checkRateLimit(db, 'k1', { windowMs: 60000, max: 2, recordOnCheck: true });
    const r2 = await checkRateLimit(db, 'k1', { windowMs: 60000, max: 2, recordOnCheck: true });
    const r3 = await checkRateLimit(db, 'k1', { windowMs: 60000, max: 2, recordOnCheck: true });

    assert.equal(r1.allowed, true);
    assert.equal(r2.allowed, true);
    assert.equal(r3.allowed, false);
    assert.ok(r3.retryAfterSecs >= 1);

    await assert.rejects(() => checkRateLimit(null, 'k1', { windowMs: 60000, max: 2 }));
  });

  it('blocks cross-user, cross-endpoint, and replayed scoped OTP tokens while keeping unscoped compatible', async () => {
    const db = createRateLimitDb();
    const scoped = await createOtpToken('Staff@Dentzy.in ', '123456', 'staff-secret', 'staff-email-s1');

    const wrongScope = await verifyOtpToken(scoped, 'staff@dentzy.in', '123456', 'staff-secret', db, 'staff-email-s2');
    assert.equal(wrongScope.valid, false);

    const unscopedVerify = await verifyOtpToken(scoped, 'staff@dentzy.in', '123456', 'staff-secret', db, '');
    assert.equal(unscopedVerify.valid, false);

    const wrongSecret = await verifyOtpToken(scoped, 'staff@dentzy.in', '123456', 'dentist-secret', db, 'staff-email-s1');
    assert.equal(wrongSecret.valid, false);

    const validOnce = await verifyOtpToken(scoped, 'staff@dentzy.in', '123456', 'staff-secret', db, 'staff-email-s1');
    assert.equal(validOnce.valid, true);

    const replay = await verifyOtpToken(scoped, 'staff@dentzy.in', '123456', 'staff-secret', db, 'staff-email-s1');
    assert.equal(replay.valid, false);

    // Colon-containing scope stays 4-part and unscoped 3-arg/5-arg flow remains intact
    const colonScoped = await createOtpToken('a@b.com', '654321', 'staff-secret', 'staff:email:s9');
    assert.equal((await verifyOtpToken(colonScoped, 'a@b.com', '654321', 'staff-secret', null, 'staff:email:s9')).valid, true);

    const legacy = await createOtpToken('doc@clinic.in', '111222', 'jwt-secret');
    assert.equal((await verifyOtpToken(legacy, 'doc@clinic.in', '111222', 'jwt-secret')).valid, true);
    assert.equal((await verifyOtpToken(legacy, 'doc@clinic.in', '111222', 'jwt-secret', null, 'staff-email-s1')).valid, false);
  });
});

describe('Task 2: Google ID Token Verifier & Replay Consumption', () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = originalFetch; });

  const mockTokenInfo = (payload, ok = true) => {
    globalThis.fetch = async () => ({ ok, json: async () => payload });
  };

  it('returns 500 when GOOGLE_CLIENT_ID is missing and 503 on network/timeout failure', async () => {
    const noConfig = await verifyGoogleIdToken('tok', {});
    assert.equal(noConfig.ok, false);
    assert.equal(noConfig.status, 500);

    globalThis.fetch = async () => { throw new Error('network abort'); };
    const timedOut = await verifyGoogleIdToken('tok', { GOOGLE_CLIENT_ID: 'cid' });
    assert.equal(timedOut.ok, false);
    assert.equal(timedOut.status, 503);
  });

  it('validates iss, exp, email_verified, aud, azp, and requireSub', async () => {
    const validExp = Math.floor(Date.now() / 1000) + 600;

    mockTokenInfo({ iss: 'https://evil.example.com', aud: 'cid', email: 'a@b.com', email_verified: true, exp: validExp, sub: 's1' });
    assert.equal((await verifyGoogleIdToken('tok', { GOOGLE_CLIENT_ID: 'cid' })).status, 401);

    mockTokenInfo({ iss: 'https://accounts.google.com', aud: 'cid', email: 'a@b.com', email_verified: true, exp: Math.floor(Date.now() / 1000) - 5, sub: 's1' });
    assert.equal((await verifyGoogleIdToken('tok', { GOOGLE_CLIENT_ID: 'cid' })).status, 401);

    mockTokenInfo({ iss: 'accounts.google.com', aud: 'cid', email: 'a@b.com', email_verified: false, exp: validExp, sub: 's1' });
    assert.equal((await verifyGoogleIdToken('tok', { GOOGLE_CLIENT_ID: 'cid' })).status, 400);

    mockTokenInfo({ iss: 'accounts.google.com', aud: 'other-cid', email: 'a@b.com', email_verified: 'true', exp: validExp, sub: 's1' });
    assert.equal((await verifyGoogleIdToken('tok', { GOOGLE_CLIENT_ID: 'cid' })).status, 401);

    mockTokenInfo({ iss: 'accounts.google.com', aud: 'cid', azp: 'other-azp', email: 'a@b.com', email_verified: 'true', exp: validExp, sub: 's1' });
    assert.equal((await verifyGoogleIdToken('tok', { GOOGLE_CLIENT_ID: 'cid' })).status, 401);

    mockTokenInfo({ iss: 'accounts.google.com', aud: 'cid', azp: 'cid', email: 'a@b.com', email_verified: 'true', exp: validExp });
    assert.equal((await verifyGoogleIdToken('tok', { GOOGLE_CLIENT_ID: 'cid' }, { requireSub: true })).status, 401);

    mockTokenInfo({ iss: 'accounts.google.com', aud: 'cid', azp: 'cid', email: ' Staff@Dentzy.in ', name: ' Priya ', email_verified: 'true', exp: validExp, sub: 'sub-99' });
    const ok = await verifyGoogleIdToken('my-raw-jwt', { GOOGLE_CLIENT_ID: 'cid' }, { requireSub: true });
    assert.equal(ok.ok, true);
    assert.equal(ok.user.email, 'staff@dentzy.in');
    assert.equal(ok.user.name, 'Priya');
    assert.equal(ok.user.sub, 'sub-99');
    assert.equal(ok.user.expMs, validExp * 1000);
    assert.match(ok.user.tokenHash, /^[a-f0-9]{64}$/);
  });

  it('prevents single-use replay of verified Google credentials via consumeGoogleCredential', async () => {
    const db = createRateLimitDb();
    const expMs = Date.now() + 300_000;
    assert.equal(await consumeGoogleCredential(db, 'hash-abc', expMs), true);
    assert.equal(await consumeGoogleCredential(db, 'hash-abc', expMs), false);

    // Expired entry should be pruned on next call
    db.rows[0].ts = Date.now() - 1000;
    assert.equal(await consumeGoogleCredential(db, 'hash-abc', expMs), true);

    // Minimal user-row mock DB without rate_limits key should not block login
    const legacyStubDb = {
      prepare: () => ({
        bind: () => ({
          first: async () => ({ id: 'u-1', email: 'doc@example.com', status: 'approved' }),
          run: async () => ({ meta: { changes: 1 } }),
        }),
      }),
    };
    assert.equal(await consumeGoogleCredential(legacyStubDb, 'hash-legacy', expMs), true);
  });
});

describe('Task 3: Unregistered Login Admin Alerts & Staff Email OTP', () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = originalFetch; });

  it('enforces per-(portal, email) and per-IP cooldowns and escapes XSS/CRLF in alerts', async () => {
    const db = createRateLimitDb();
    const sentPayloads = [];
    globalThis.fetch = async (url, init) => {
      if (url.includes('brevo.com')) {
        sentPayloads.push(JSON.parse(init.body));
        return { ok: true, text: async () => '{}' };
      }
      return { ok: false, text: async () => '' };
    };

    const env = { BREVO_API_KEY: 'brevo-key', ADMIN_NOTIFICATION_EMAIL: 'ceo@dentzy.in' };

    const first = await sendUnregisteredLoginAdminAlert({
      env,
      db,
      portal: 'Staff Portal',
      email: 'attacker@example.com\r\nBcc:evil@x.com',
      name: '<script>alert(1)</script>',
      ip: '203.0.113.5',
      userAgent: '<img src=x onerror=alert(2)>',
      extraNote: '<b>test</b>',
    });
    assert.deepEqual(first, { sent: true, throttled: false });
    assert.equal(sentPayloads.length, 1);
    assert.equal(sentPayloads[0].to[0].email, 'ceo@dentzy.in');
    assert.ok(!/[\r\n]/.test(sentPayloads[0].subject), 'Subject must strip CR/LF');
    assert.ok(!sentPayloads[0].htmlContent.includes('<script>'));
    assert.ok(sentPayloads[0].htmlContent.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.ok(!sentPayloads[0].htmlContent.includes('<img src=x'));

    // Second attempt for same (portal, email) within 1 hour is throttled and does not burn IP quota
    for (let i = 0; i < 5; i++) {
      const repeat = await sendUnregisteredLoginAdminAlert({
        env,
        db,
        portal: 'Staff Portal',
        email: 'attacker@example.com\r\nBcc:evil@x.com',
        ip: '203.0.113.5',
      });
      assert.deepEqual(repeat, { sent: false, throttled: true });
    }
    assert.equal(sentPayloads.length, 1);

    // Different emails from same IP work up to IP cap (10/hr -> 9 remaining after first)
    for (let i = 1; i <= 9; i++) {
      const ok = await sendUnregisteredLoginAdminAlert({
        env,
        db,
        portal: 'Dentist Portal',
        email: `other${i}@example.com`,
        ip: '203.0.113.5',
      });
      assert.equal(ok.sent, true);
    }
    const ipBlocked = await sendUnregisteredLoginAdminAlert({
      env,
      db,
      portal: 'Dentist Portal',
      email: 'other10@example.com',
      ip: '203.0.113.5',
    });
    assert.deepEqual(ipBlocked, { sent: false, throttled: true });
    assert.equal(sentPayloads.length, 10);
  });

  it('sends Staff email verification OTP and email changed notice using Dentzy layout', async () => {
    const sentPayloads = [];
    globalThis.fetch = async (url, init) => {
      if (url.includes('brevo.com')) {
        sentPayloads.push(JSON.parse(init.body));
        return { ok: true, text: async () => '{}' };
      }
      return { ok: false, text: async () => '' };
    };

    const env = { BREVO_API_KEY: 'brevo-key' };
    const otpRes = await sendStaffEmailVerificationOtp({
      env,
      to: 'newstaff@dentzy.in',
      displayName: '<b onclick="x">Riya</b>',
      otp: '987654',
    });
    assert.equal(otpRes.success, true);
    assert.equal(sentPayloads[0].to[0].email, 'newstaff@dentzy.in');
    assert.ok(sentPayloads[0].htmlContent.includes('987654'));
    assert.ok(sentPayloads[0].htmlContent.includes('5 minutes'));
    assert.ok(sentPayloads[0].htmlContent.includes('Dentzy Staff Portal'));
    assert.ok(sentPayloads[0].htmlContent.includes('dentzy-testing.pages.dev'));
    assert.ok(!sentPayloads[0].htmlContent.includes('<b onclick='));

    const noOld = await sendStaffEmailChangedNotice({
      env,
      oldEmail: '',
      newEmail: 'newstaff@dentzy.in',
      displayName: 'Riya',
      username: 'riya',
    });
    assert.equal(noOld.success, false);

    const noticeRes = await sendStaffEmailChangedNotice({
      env,
      oldEmail: 'oldstaff@dentzy.in',
      newEmail: 'newstaff@dentzy.in',
      displayName: 'Riya',
      username: 'riya',
    });
    assert.equal(noticeRes.success, true);
    assert.equal(sentPayloads[1].to[0].email, 'oldstaff@dentzy.in');
    assert.ok(sentPayloads[1].htmlContent.includes('newstaff@dentzy.in'));
    assert.ok(sentPayloads[1].htmlContent.includes('@riya'));
  });
});

/** Full-stack mock D1 + fetch + waitUntil harness for Staff/Dentist Google Auth & Admin routes. */
function createRouteHarness({ staffRows = [], userRows = [], maintenanceTarget = '' } = {}) {
  const staff = staffRows.map(r => ({ google_sub: '', phone: '', dob: '', employeeId: '', status: 'active', ...r }));
  const users = userRows.map(u => ({ ...u }));
  const rateLimits = [];
  const sentEmails = [];
  const pendingWaits = [];
  let tokenPayloadByCred = () => null;

  const execSql = (rawQuery, args = []) => {
    const q = rawQuery.trim().replace(/\s+/g, ' ');
    return {
      first: async () => {
        if (q.startsWith('SELECT COUNT(*) as cnt FROM rate_limits')) {
          const [key, winStart] = args;
          return { cnt: rateLimits.filter(r => r.key === key && r.ts >= winStart).length };
        }
        if (q.startsWith('SELECT MIN(ts) as oldest FROM rate_limits')) {
          const [key, winStart] = args;
          const m = rateLimits.filter(r => r.key === key && r.ts >= winStart).map(r => r.ts);
          return { oldest: m.length ? Math.min(...m) : null };
        }
        if (q.startsWith('SELECT key FROM rate_limits WHERE key = ? AND ts >= ?')) {
          const [key, nowMs] = args;
          const hit = rateLimits.find(r => r.key === key && r.ts >= nowMs);
          return hit ? { key: hit.key } : null;
        }
        if (q.startsWith('SELECT key FROM rate_limits WHERE key = ?')) {
          const [key] = args;
          const hit = rateLimits.find(r => r.key === key);
          return hit ? { key: hit.key } : null;
        }
        if (q.includes('FROM app_settings') && q.includes('maintenance_mode')) {
          return maintenanceTarget ? { value: JSON.stringify({ enabled: true, target: maintenanceTarget, reason: 'Maintenance test' }) } : null;
        }
        if (q.startsWith('SELECT id, status FROM users WHERE email = ?')) {
          const [email] = args;
          return users.find(u => u.email === email) || null;
        }
        if (q.startsWith('SELECT * FROM users WHERE email = ?')) {
          const [email] = args;
          return users.find(u => u.email === email) || null;
        }
        if (q.startsWith('SELECT id FROM staff WHERE LOWER(TRIM(email)) = ? AND id != ?')) {
          const [email, excludeId] = args;
          return staff.find(s => (s.email || '').trim().toLowerCase() === email && s.id !== excludeId) || null;
        }
        if (q.startsWith('SELECT id FROM staff WHERE LOWER(TRIM(email)) = ?')) {
          const [email] = args;
          return staff.find(s => (s.email || '').trim().toLowerCase() === email) || null;
        }
        if (q.startsWith("SELECT MAX(CAST(employeeId AS INTEGER)) as maxId FROM staff")) {
          const maxId = staff.reduce((mx, s) => Math.max(mx, parseInt(s.employeeId || '0', 10) || 0), 0);
          return { maxId };
        }
        if (q.includes('FROM staff WHERE id = ?')) {
          const [id] = args;
          return staff.find(s => s.id === id) || null;
        }
        return null;
      },
      all: async () => {
        if (q.startsWith('SELECT * FROM staff WHERE LOWER(TRIM(email)) = ?')) {
          const [email] = args;
          return { results: staff.filter(s => (s.email || '').trim().toLowerCase() === email).slice(0, 2) };
        }
        return { results: [] };
      },
      run: async () => {
        if (q.startsWith('DELETE FROM rate_limits WHERE key = ? AND ts < ?')) {
          const [key, cutoff] = args;
          for (let i = rateLimits.length - 1; i >= 0; i--) {
            if (rateLimits[i].key === key && rateLimits[i].ts < cutoff) rateLimits.splice(i, 1);
          }
          return { meta: { changes: 1 } };
        }
        if (q.startsWith('DELETE FROM rate_limits WHERE key LIKE ? AND ts < ?')) {
          const [pattern, cutoff] = args;
          const prefix = pattern.replace(/%$/, '');
          for (let i = rateLimits.length - 1; i >= 0; i--) {
            if (rateLimits[i].key.startsWith(prefix) && rateLimits[i].ts < cutoff) rateLimits.splice(i, 1);
          }
          return { meta: { changes: 1 } };
        }
        if (q.startsWith('DELETE FROM rate_limits WHERE key = ?')) {
          const [key] = args;
          for (let i = rateLimits.length - 1; i >= 0; i--) {
            if (rateLimits[i].key === key) rateLimits.splice(i, 1);
          }
          return { meta: { changes: 1 } };
        }
        if (q.startsWith('INSERT INTO rate_limits')) {
          const [key, ts] = args;
          rateLimits.push({ key, ts });
          return { meta: { changes: 1 } };
        }
        if (q.startsWith('INSERT INTO staff')) {
          const [id, username, password, displayName, email, designation, employeeId, status, createdAt, updatedAt] = args;
          if (staff.some(s => s.username.toLowerCase() === username.toLowerCase())) {
            throw new Error('UNIQUE constraint failed: staff.username');
          }
          if (email && staff.some(s => (s.email || '').trim().toLowerCase() === email.trim().toLowerCase())) {
            throw new Error('UNIQUE constraint failed: idx_staff_unique_email');
          }
          staff.push({ id, username, password, displayName, email, designation, employeeId, google_sub: '', status, createdAt, updatedAt });
          return { meta: { changes: 1 } };
        }
        if (q.startsWith('INSERT INTO users')) {
          const [id, name, email, password, status, adminNote, dob, phone, clinicName, address, createdAt, updatedAt] = args;
          users.push({ id, name, email, password, status, adminNote, dob, phone, clinicName, address, createdAt, updatedAt });
          return { meta: { changes: 1 } };
        }
        if (q.startsWith('UPDATE staff SET google_sub = ?, updatedAt = ? WHERE id = ?')) {
          const [sub, updatedAt, id] = args;
          const row = staff.find(s => s.id === id && !(s.google_sub || '').trim());
          if (!row) return { meta: { changes: 0 } };
          row.google_sub = sub;
          row.updatedAt = updatedAt;
          return { meta: { changes: 1 } };
        }
        if (q.startsWith("UPDATE staff SET email = ?, google_sub = '', updatedAt = ? WHERE id = ?")) {
          const [email, updatedAt, id] = args;
          const row = staff.find(s => s.id === id);
          if (!row) return { meta: { changes: 0 } };
          if (email && staff.some(s => s.id !== id && (s.email || '').trim().toLowerCase() === email.toLowerCase())) {
            throw new Error('UNIQUE constraint failed: idx_staff_unique_email');
          }
          row.email = email;
          row.google_sub = '';
          row.updatedAt = updatedAt;
          return { meta: { changes: 1 } };
        }
        if (q.startsWith('UPDATE staff SET status = ?, updatedAt = ? WHERE id = ?')) {
          const [status, updatedAt, id] = args;
          const row = staff.find(s => s.id === id);
          if (!row) return { meta: { changes: 0 } };
          row.status = status;
          row.updatedAt = updatedAt;
          return { meta: { changes: 1 } };
        }
        if (q.includes('SET status = \'inactive\'')) {
          const [password, updatedAt, id] = args;
          const row = staff.find(s => s.id === id);
          if (!row) return { meta: { changes: 0 } };
          row.status = 'inactive';
          row.password = password;
          row.updatedAt = updatedAt;
          return { meta: { changes: 1 } };
        }
        if (q.startsWith('UPDATE staff SET ')) {
          const id = args[args.length - 1];
          const row = staff.find(s => s.id === id);
          if (!row) return { meta: { changes: 0 } };
          const setClause = q.slice(q.indexOf('SET ') + 4, q.indexOf(' WHERE '));
          let idx = 0;
          for (const part of setClause.split(',').map(p => p.trim())) {
            const [col, rhs] = part.split('=').map(p => p.trim());
            if (rhs === '?') {
              const val = args[idx++];
              if (col === 'email' && val && staff.some(s => s.id !== id && (s.email || '').trim().toLowerCase() === val.toLowerCase())) {
                throw new Error('UNIQUE constraint failed: idx_staff_unique_email');
              }
              row[col] = val;
            } else if (rhs === "''") {
              row[col] = '';
            }
          }
          return { meta: { changes: 1 } };
        }
        return { meta: { changes: 1 } };
      },
    };
  };

  const db = {
    prepare: (query) => ({
      bind: (...args) => ({ ...execSql(query, args), _stmt: { query, args } }),
      first: () => execSql(query, []).first(),
      all: () => execSql(query, []).all(),
      run: () => execSql(query, []).run(),
    }),
    batch: async (stmts) => {
      const results = [];
      for (const s of stmts) {
        const q = s._stmt?.query?.trim() || '';
        if (q.startsWith('SELECT COUNT(*)')) results.push({ results: [await s.first()] });
        else results.push(await s.run());
      }
      return results;
    },
  };

  const env = {
    DB: db,
    GOOGLE_CLIENT_ID: 'dentzy-google-cid',
    STAFF_JWT_SECRET: 'test-staff-secret-key',
    JWT_SECRET: 'test-dentist-jwt-secret',
    ADMIN_JWT_SECRET: 'test-admin-jwt-secret',
    ADMIN_NOTIFICATION_EMAIL: 'ceo@dentzy.in',
    BREVO_API_KEY: 'brevo-test-key',
    GMAIL_USER: 'dentzycore@gmail.com',
  };

  const executionCtx = {
    waitUntil: (p) => pendingWaits.push(Promise.resolve(p)),
  };

  const flush = async () => {
    await Promise.allSettled(pendingWaits.splice(0));
  };

  const installFetch = (resolver) => {
    tokenPayloadByCred = resolver;
    globalThis.fetch = async (url, init) => {
      if (String(url).includes('oauth2.googleapis.com/tokeninfo')) {
        const parsed = new URL(String(url));
        const cred = parsed.searchParams.get('id_token');
        const payload = tokenPayloadByCred(cred);
        if (!payload) return { ok: false, json: async () => ({}) };
        return {
          ok: true,
          json: async () => ({
            iss: 'https://accounts.google.com',
            aud: 'dentzy-google-cid',
            azp: 'dentzy-google-cid',
            email_verified: 'true',
            exp: Math.floor(Date.now() / 1000) + 600,
            ...payload,
          }),
        };
      }
      if (String(url).includes('api.brevo.com')) {
        sentEmails.push(JSON.parse(init.body));
        return { ok: true, text: async () => '{}' };
      }
      throw new Error(`Unexpected fetch URL in test: ${url}`);
    };
  };

  return { db, env, staff, users, rateLimits, sentEmails, executionCtx, flush, installFetch };
}

function getSetCookies(res) {
  return typeof res.headers.getSetCookie === 'function'
    ? res.headers.getSetCookie()
    : [res.headers.get('set-cookie')].filter(Boolean);
}

describe('Tasks 4-6 Integration: Staff Google Auth, Dentist Alerts, Profile Email OTP, & CEO=CTO>Admin', () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = originalFetch; });

  it('POST /api/staff/google allows active non-executive staff, binds google_sub, clears non-staff cookies, and blocks replay', async () => {
    const h = createRouteHarness({
      staffRows: [
        { id: 'st-rec-1', username: 'rec_priya', password: 'pw1', displayName: 'Priya', email: 'priya@dentzy.in', designation: 'Receptionist', employeeId: '2' },
      ],
    });
    h.installFetch((cred) => (
      cred === 'cred-priya-1'
        ? { email: 'Priya@Dentzy.in', name: 'Priya Google', sub: 'google-sub-priya' }
        : { email: 'Priya@Dentzy.in', name: 'Priya Impostor', sub: 'google-sub-attacker' }
    ));

    const res = await app.request('/api/staff/google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.10' },
      body: JSON.stringify({ credential: 'cred-priya-1' }),
    }, h.env, h.executionCtx);
    await h.flush();

    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.staff.username, 'rec_priya');
    assert.equal(data.staff.password, undefined);
    assert.equal(h.staff[0].google_sub, 'google-sub-priya');

    const cookies = getSetCookies(res);
    const staffCookie = cookies.find(c => c.startsWith('dentzy_staff_jwt='));
    assert.ok(staffCookie && !staffCookie.includes('Max-Age=0'));
    assert.ok(cookies.some(c => c.startsWith('dentzy_jwt=') && c.includes('Max-Age=0')));
    assert.ok(cookies.some(c => c.startsWith('dentzy_admin_jwt=') && c.includes('Max-Age=0')));

    // Token replay must fail with 401
    const replayRes = await app.request('/api/staff/google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.10' },
      body: JSON.stringify({ credential: 'cred-priya-1' }),
    }, h.env, h.executionCtx);
    assert.equal(replayRes.status, 401);

    // Sub mismatch against pinned staff must be rejected with 403 + alert email
    const mismatchRes = await app.request('/api/staff/google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.10' },
      body: JSON.stringify({ credential: 'cred-priya-other' }),
    }, h.env, h.executionCtx);
    await h.flush();
    assert.equal(mismatchRes.status, 403);
    assert.equal((await mismatchRes.json()).error, 'GOOGLE_ACCOUNT_MISMATCH');
    assert.equal(h.sentEmails.length, 1);
    assert.ok(h.sentEmails[0].htmlContent.includes('sub) mismatch'));
  });

  it('POST /api/staff/google denies unregistered, executive (CEO/CTO), inactive, and duplicate accounts without creating records', async () => {
    const h = createRouteHarness({
      staffRows: [
        { id: 'st-ceo', username: 'ceo', password: 'pw', displayName: 'CEO', email: 'ceo@dentzy.in', designation: 'CEO', status: 'active' },
        { id: 'st-cto', username: 'cto', password: 'pw', displayName: 'CTO', email: 'cto@dentzy.in', designation: 'CTO', status: 'active' },
        { id: 'st-off', username: 'ex_tech', password: 'pw', displayName: 'Ex Tech', email: 'extech@dentzy.in', designation: 'Ceramic', status: 'inactive' },
        { id: 'st-dup1', username: 'd1', password: 'pw', displayName: 'D1', email: 'dup@dentzy.in', designation: 'Milling', status: 'active' },
        { id: 'st-dup2', username: 'd2', password: 'pw', displayName: 'D2', email: 'dup@dentzy.in', designation: 'Acrylic', status: 'active' },
      ],
      userRows: [
        { id: 'doc-1', email: 'dentistonly@clinic.in', status: 'approved' },
      ],
    });
    h.installFetch((cred) => ({
      'cred-unreg': { email: 'dentistonly@clinic.in', name: 'Dr Outside', sub: 'sub-u1' },
      'cred-ceo': { email: 'ceo@dentzy.in', name: 'CEO', sub: 'sub-ceo' },
      'cred-cto': { email: 'cto@dentzy.in', name: 'CTO', sub: 'sub-cto' },
      'cred-off': { email: 'extech@dentzy.in', name: 'Inactive', sub: 'sub-off' },
      'cred-dup': { email: 'dup@dentzy.in', name: 'Dup', sub: 'sub-dup' },
    }[cred]));

    const unregRes = await app.request('/api/staff/google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.20' },
      body: JSON.stringify({ credential: 'cred-unreg' }),
    }, h.env, h.executionCtx);
    await h.flush();
    assert.equal(unregRes.status, 403);
    assert.equal((await unregRes.json()).error, 'STAFF_NOT_REGISTERED');
    assert.equal(h.staff.length, 5, 'Must never auto-create staff rows');
    assert.ok(h.sentEmails[0].htmlContent.includes('Dentist clinic account'));

    const ceoRes = await app.request('/api/staff/google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.21' },
      body: JSON.stringify({ credential: 'cred-ceo' }),
    }, h.env, h.executionCtx);
    await h.flush();
    assert.equal(ceoRes.status, 403);
    assert.equal((await ceoRes.json()).error, 'EXECUTIVE_PASSWORD_ONLY');

    const ctoRes = await app.request('/api/staff/google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.22' },
      body: JSON.stringify({ credential: 'cred-cto' }),
    }, h.env, h.executionCtx);
    await h.flush();
    assert.equal(ctoRes.status, 403);
    assert.equal((await ctoRes.json()).error, 'EXECUTIVE_PASSWORD_ONLY');

    const offRes = await app.request('/api/staff/google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.23' },
      body: JSON.stringify({ credential: 'cred-off' }),
    }, h.env, h.executionCtx);
    await h.flush();
    assert.equal(offRes.status, 403);
    assert.equal((await offRes.json()).error, 'STAFF_INACTIVE');

    const dupRes = await app.request('/api/staff/google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.24' },
      body: JSON.stringify({ credential: 'cred-dup' }),
    }, h.env, h.executionCtx);
    await h.flush();
    assert.equal(dupRes.status, 409);
    assert.equal((await dupRes.json()).error, 'STAFF_EMAIL_CONFLICT');
    assert.equal(h.sentEmails.length, 5);

    // Per-email 5/15m rate limit locks on 6th blocked attempt for unregistered email
    for (let i = 0; i < 4; i++) {
      await app.request('/api/staff/google', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': `203.0.113.3${i}` },
        body: JSON.stringify({ credential: 'cred-unreg' }),
      }, h.env, h.executionCtx);
    }
    const rlRes = await app.request('/api/staff/google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.39' },
      body: JSON.stringify({ credential: 'cred-unreg' }),
    }, h.env, h.executionCtx);
    assert.equal(rlRes.status, 429);
    assert.ok(rlRes.headers.get('Retry-After'));
  });

  it('POST /api/staff/google is fail-closed on missing secret and blocked when staff maintenance mode is active', async () => {
    const h = createRouteHarness({ maintenanceTarget: 'staff' });
    const maintRes = await app.request('/api/staff/google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: 'any-cred' }),
    }, h.env, h.executionCtx);
    assert.equal(maintRes.status, 503);

    const h2 = createRouteHarness();
    const res500 = await app.request('/api/staff/google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: 'any-cred' }),
    }, { ...h2.env, STAFF_JWT_SECRET: '' }, h2.executionCtx);
    assert.equal(res500.status, 500);
  });

  it('POST /api/auth/google sends Dentist Portal admin alert on unregistered login mode only and leaves register mode alerts unchanged', async () => {
    const h = createRouteHarness();
    h.installFetch((cred) => (
      cred === 'doc-login'
        ? { email: 'stranger@clinic.in', name: 'Dr Stranger', sub: 'sub-d1' }
        : { email: 'newdoc@clinic.in', name: 'Dr New', sub: 'sub-d2' }
    ));

    const loginRes = await app.request('/api/auth/google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.50' },
      body: JSON.stringify({ credential: 'doc-login', mode: 'login' }),
    }, h.env, h.executionCtx);
    await h.flush();
    assert.equal(loginRes.status, 404);
    assert.equal((await loginRes.json()).error, 'ACCOUNT_NOT_REGISTERED');
    assert.equal(h.users.length, 0);
    assert.equal(h.sentEmails.length, 1);
    assert.ok(h.sentEmails[0].htmlContent.includes('Dentist Portal'));

    const regRes = await app.request('/api/auth/google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.51' },
      body: JSON.stringify({ credential: 'doc-reg', mode: 'register' }),
    }, h.env, h.executionCtx);
    await h.flush();
    assert.equal(regRes.status, 201);
    assert.equal(h.users.length, 1);
    assert.equal(h.users[0].status, 'pending');
    // Register sends sendNewUserAdminAlert + sendRegistrationPendingEmail, not an unregistered login alert
    assert.ok(!h.sentEmails.slice(1).some(m => m.subject.includes('Unregistered Login Attempt')));
  });

  it('Staff Email OTP endpoints verify ownership, enforce uniqueness & cross-staff scope, reset google_sub, and notify old email', async () => {
    const h = createRouteHarness({
      staffRows: [
        { id: 'st-1', username: 'tech1', password: 'pw1', displayName: 'Tech 1', email: 'old1@dentzy.in', designation: 'Ceramic', google_sub: 'old-sub-1', status: 'active' },
        { id: 'st-2', username: 'tech2', password: 'pw2', displayName: 'Tech 2', email: 'taken@dentzy.in', designation: 'Milling', status: 'active' },
      ],
    });
    h.installFetch(() => null);

    const t1 = await signJWT({ id: 'st-1', role: 'staff', username: 'tech1', pv: passwordVersion('pw1') }, h.env.STAFF_JWT_SECRET, '1h');
    const t2 = await signJWT({ id: 'st-2', role: 'staff', username: 'tech2', pv: passwordVersion('pw2') }, h.env.STAFF_JWT_SECRET, '1h');

    // Same email -> 400
    const sameRes = await app.request('/api/staff/profile/email-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: `dentzy_staff_jwt=${t1}` },
      body: JSON.stringify({ email: 'old1@dentzy.in' }),
    }, h.env, h.executionCtx);
    assert.equal(sameRes.status, 400);

    // Email belonging to st-2 -> 409
    const dupRes = await app.request('/api/staff/profile/email-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: `dentzy_staff_jwt=${t1}` },
      body: JSON.stringify({ email: 'taken@dentzy.in' }),
    }, h.env, h.executionCtx);
    assert.equal(dupRes.status, 409);

    // Valid new email -> sends OTP email and returns scoped token
    const otpRes = await app.request('/api/staff/profile/email-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: `dentzy_staff_jwt=${t1}` },
      body: JSON.stringify({ email: 'new1@dentzy.in' }),
    }, h.env, h.executionCtx);
    assert.equal(otpRes.status, 200);
    const otpData = await otpRes.json();
    assert.equal(otpData.success, true);
    const otpMatch = h.sentEmails[0].htmlContent.match(/>(\d{6})</);
    assert.ok(otpMatch, 'OTP email must contain 6-digit code');
    const otpCode = otpMatch[1];

    // Cross-staff token misuse must fail
    const crossVerify = await app.request('/api/staff/profile/verify-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: `dentzy_staff_jwt=${t2}` },
      body: JSON.stringify({ email: 'new1@dentzy.in', otp: otpCode, otpToken: otpData.otpToken }),
    }, h.env, h.executionCtx);
    assert.equal(crossVerify.status, 400);

    // Valid verify-email updates email, clears google_sub, and notifies old email
    const verifyRes = await app.request('/api/staff/profile/verify-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: `dentzy_staff_jwt=${t1}` },
      body: JSON.stringify({ email: 'new1@dentzy.in', otp: otpCode, otpToken: otpData.otpToken }),
    }, h.env, h.executionCtx);
    await h.flush();
    assert.equal(verifyRes.status, 200);
    const verifyData = await verifyRes.json();
    assert.equal(verifyData.staff.email, 'new1@dentzy.in');
    assert.equal(h.staff[0].email, 'new1@dentzy.in');
    assert.equal(h.staff[0].google_sub, '');
    assert.equal(h.sentEmails[1].to[0].email, 'old1@dentzy.in');
    assert.ok(h.sentEmails[1].htmlContent.includes('new1@dentzy.in'));

    // Exceeding 3 email-otp requests in 15m triggers 429
    await app.request('/api/staff/profile/email-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: `dentzy_staff_jwt=${t1}` },
      body: JSON.stringify({ email: 'extra@dentzy.in' }),
    }, h.env, h.executionCtx);
    const rlBlocked = await app.request('/api/staff/profile/email-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: `dentzy_staff_jwt=${t1}` },
      body: JSON.stringify({ email: 'extra2@dentzy.in' }),
    }, h.env, h.executionCtx);
    assert.equal(rlBlocked.status, 429);
  });

  it('Admin staff routes enforce CEO = CTO > Admin authority, email uniqueness, and google_sub reset on email edit', async () => {
    const h = createRouteHarness({
      staffRows: [
        { id: 'st-ceo', username: 'ceo_user', password: 'pw', displayName: 'CEO User', email: 'ceo@dentzy.in', designation: 'CEO', employeeId: '1', status: 'active' },
        { id: 'st-cto', username: 'cto_user', password: 'pw', displayName: 'CTO User', email: 'cto@dentzy.in', designation: 'CTO', employeeId: '2', status: 'active' },
        { id: 'st-rec', username: 'rec_user', password: 'pw', displayName: 'Rec User', email: 'rec@dentzy.in', designation: 'Receptionist', employeeId: '3', google_sub: 'sub-rec', status: 'active' },
      ],
    });

    const regularAdminToken = await signJWT({ id: 'admin-static', role: 'admin', username: 'admin' }, h.env.ADMIN_JWT_SECRET, '1h');
    const ctoStaffToken = await signJWT({ id: 'st-cto', role: 'staff', username: 'cto_user', pv: passwordVersion('pw') }, h.env.STAFF_JWT_SECRET, '1h');

    // Regular admin cannot create CEO/CTO
    const createCtoBlocked = await app.request('/api/admin/staff', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: `dentzy_admin_jwt=${regularAdminToken}` },
      body: JSON.stringify({ username: 'new_cto', password: 'StrongPassword!1', displayName: 'New CTO', email: 'newcto@dentzy.in', designation: 'CTO' }),
    }, h.env, h.executionCtx);
    assert.equal(createCtoBlocked.status, 403);

    // Regular admin cannot edit CTO, promote Receptionist to CEO, toggle CTO status, or delete CEO
    const editCtoBlocked = await app.request('/api/admin/staff/st-cto', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: `dentzy_admin_jwt=${regularAdminToken}` },
      body: JSON.stringify({ displayName: 'Hacked CTO' }),
    }, h.env, h.executionCtx);
    assert.equal(editCtoBlocked.status, 403);

    const promoteBlocked = await app.request('/api/admin/staff/st-rec', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: `dentzy_admin_jwt=${regularAdminToken}` },
      body: JSON.stringify({ designation: 'CEO' }),
    }, h.env, h.executionCtx);
    assert.equal(promoteBlocked.status, 403);

    const toggleBlocked = await app.request('/api/admin/staff/st-cto/status', {
      method: 'PATCH',
      headers: { Cookie: `dentzy_admin_jwt=${regularAdminToken}` },
    }, h.env, h.executionCtx);
    assert.equal(toggleBlocked.status, 403);

    const deleteCeoBlocked = await app.request('/api/admin/staff/st-ceo', {
      method: 'DELETE',
      headers: { Cookie: `dentzy_admin_jwt=${regularAdminToken}` },
    }, h.env, h.executionCtx);
    assert.equal(deleteCeoBlocked.status, 403);

    // Duplicate email rejected with 409 on POST & PATCH
    const dupCreate = await app.request('/api/admin/staff', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: `dentzy_admin_jwt=${regularAdminToken}` },
      body: JSON.stringify({ username: 'rec2', password: 'StrongPassword!1', displayName: 'Rec Two', email: 'REC@DENTZY.IN', designation: 'Receptionist' }),
    }, h.env, h.executionCtx);
    assert.equal(dupCreate.status, 409);

    const dupPatch = await app.request('/api/admin/staff/st-rec', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: `dentzy_admin_jwt=${regularAdminToken}` },
      body: JSON.stringify({ email: 'ceo@dentzy.in' }),
    }, h.env, h.executionCtx);
    assert.equal(dupPatch.status, 409);

    // Updating Receptionist email resets google_sub and normalizes lowercase
    const emailPatch = await app.request('/api/admin/staff/st-rec', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: `dentzy_admin_jwt=${regularAdminToken}` },
      body: JSON.stringify({ email: '  Rec.Updated@Dentzy.in  ' }),
    }, h.env, h.executionCtx);
    assert.equal(emailPatch.status, 200);
    assert.equal(h.staff[2].email, 'rec.updated@dentzy.in');
    assert.equal(h.staff[2].google_sub, '');

    // CTO executive session CAN edit CEO record
    const ctoEditsCeo = await app.request('/api/admin/staff/st-ceo', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: `dentzy_staff_jwt=${ctoStaffToken}` },
      body: JSON.stringify({ displayName: 'Chief Executive Officer' }),
    }, h.env, h.executionCtx);
    assert.equal(ctoEditsCeo.status, 200);
    assert.equal(h.staff[0].displayName, 'Chief Executive Officer');
  });
});
