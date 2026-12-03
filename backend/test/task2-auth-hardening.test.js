import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import app from '../src/index.js';
import { adminPasswordVersion } from '../src/middleware/auth.js';
import {
  hashPassword,
  passwordVersion,
  signJWT,
  verifyJWT,
  createOtpToken,
  createResetToken,
} from '../src/utils/crypto.js';

function createTask2MockEnv(overrides = {}) {
  const rateLimits = [];
  const users = new Map();
  const staff = new Map();

  const execSql = (rawQuery, args = []) => {
    const q = rawQuery.trim().replace(/\s+/g, ' ');
    return {
      run: async () => {
        if (q.startsWith('DELETE FROM rate_limits WHERE key = ? AND ts < ?')) {
          const [key, cutoff] = args;
          for (let i = rateLimits.length - 1; i >= 0; i--) {
            if (rateLimits[i].key === key && rateLimits[i].ts < cutoff) rateLimits.splice(i, 1);
          }
        } else if (q.startsWith('DELETE FROM rate_limits WHERE key LIKE ? AND ts < ?')) {
          const prefix = String(args[0] || '').replace(/%$/, '');
          const cutoff = args[1];
          for (let i = rateLimits.length - 1; i >= 0; i--) {
            if (rateLimits[i].key.startsWith(prefix) && rateLimits[i].ts < cutoff) rateLimits.splice(i, 1);
          }
        } else if (q.startsWith('DELETE FROM rate_limits WHERE key = ?')) {
          const [key] = args;
          for (let i = rateLimits.length - 1; i >= 0; i--) {
            if (rateLimits[i].key === key) rateLimits.splice(i, 1);
          }
        } else if (q.startsWith('INSERT INTO rate_limits')) {
          rateLimits.push({ key: args[0], ts: args[1] });
        } else if (q.startsWith('INSERT INTO users')) {
          const [id, name, email, password, status, adminNote, dob, phone, clinicName, address, ...rest] = args;
          users.set(id, { id, name, email, password, status, adminNote, dob, phone, clinicName, address, createdAt: rest[rest.length - 2] });
        } else if (q.startsWith('UPDATE users SET password = ?')) {
          const [password, updatedAt, id] = args;
          const u = users.get(id);
          if (u) {
            u.password = password;
            u.updatedAt = updatedAt;
          }
        }
        return { results: [], meta: { changes: 1 } };
      },
      first: async () => {
        if (q.startsWith('SELECT COUNT(*) as cnt FROM rate_limits')) {
          const [key, windowStart] = args;
          return { cnt: rateLimits.filter(r => r.key === key && r.ts >= windowStart).length };
        }
        if (q.startsWith('SELECT MIN(ts) as oldest FROM rate_limits')) {
          const [key, windowStart] = args;
          const matches = rateLimits.filter(r => r.key === key && r.ts >= windowStart).map(r => r.ts);
          return { oldest: matches.length ? Math.min(...matches) : null };
        }
        if (q.startsWith('SELECT key FROM rate_limits WHERE key = ? AND ts >= ?')) {
          const [key, nowMs] = args;
          return rateLimits.find(r => r.key === key && r.ts >= nowMs) || null;
        }
        if (q.startsWith('SELECT key FROM rate_limits WHERE key = ?')) {
          const [key] = args;
          return rateLimits.find(r => r.key === key) || null;
        }
        if (q.includes('FROM users WHERE email = ?')) {
          const target = String(args[0] || '').toLowerCase();
          for (const u of users.values()) {
            if (u.email.toLowerCase() === target) return { ...u };
          }
          return null;
        }
        if (q.includes('FROM users WHERE id = ?')) {
          const u = users.get(args[0]);
          return u ? { ...u } : null;
        }
        if (q.includes('FROM staff WHERE id = ?')) {
          const s = staff.get(args[0]);
          return s ? { ...s } : null;
        }
        return null;
      },
      all: async () => ({ results: [] }),
    };
  };

  const db = {
    async batch(stmts) {
      const out = [];
      for (const s of stmts) {
        if (s._query.trim().startsWith('SELECT COUNT(*)')) {
          out.push({ results: [await s.first()] });
        } else {
          out.push(await s.run());
        }
      }
      return out;
    },
    prepare(query) {
      return {
        bind: (...args) => ({ ...execSql(query, args), _query: query }),
        ...execSql(query, []),
        _query: query,
      };
    },
  };

  return {
    users,
    staff,
    rateLimits,
    env: {
      DB: db,
      JWT_SECRET: 'task2-user-secret',
      ADMIN_JWT_SECRET: 'task2-admin-secret',
      STAFF_JWT_SECRET: 'task2-staff-secret',
      ADMIN_USERNAME: 'admin',
      ADMIN_PASSWORD: 'AdminPassword123!',
      BREVO_API_KEY: 'test-brevo-key',
      GOOGLE_CLIENT_ID: 'test-google-client-id',
      NODE_ENV: 'production',
      ...overrides,
    },
  };
}

function extractCookieValue(setCookieHeader, name) {
  const match = String(setCookieHeader || '').match(new RegExp(`${name}=([^;]+)`));
  return match ? match[1] : null;
}

describe('Task 2 Auth Hardening (Ponytail)', () => {
  const originalFetch = globalThis.fetch;
  let ctx;

  beforeEach(() => {
    ctx = createTask2MockEnv({ NODE_ENV: 'development', RECAPTCHA_SECRET_KEY: '' });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('POST /api/auth/register/resend-otp rejects dummy/forged/mismatched otpToken and succeeds with genuine token', async () => {
    const sentOtps = [];
    globalThis.fetch = async (url, init) => {
      if (String(url).includes('api.brevo.com')) {
        sentOtps.push(JSON.parse(init.body));
        return { ok: true, text: async () => '{}' };
      }
      return { ok: false, text: async () => '' };
    };

    const dummyRes = await app.request('/api/auth/register/resend-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'newdoc@clinic.com', otpToken: 'forged-token' }),
    }, ctx.env);
    assert.equal(dummyRes.status, 400);

    const otherEmailToken = await createOtpToken('other@clinic.com', '123456', ctx.env.JWT_SECRET);
    const mismatchRes = await app.request('/api/auth/register/resend-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'newdoc@clinic.com', otpToken: otherEmailToken }),
    }, ctx.env);
    assert.equal(mismatchRes.status, 400);

    const sendRes = await app.request('/api/auth/register/send-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Dr. New',
        email: 'newdoc@clinic.com',
        password: 'StrongPassword1!',
      }),
    }, ctx.env);
    assert.equal(sendRes.status, 200);
    const sendBody = await sendRes.json();
    assert.ok(sendBody.otpToken);

    const resendRes = await app.request('/api/auth/register/resend-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'newdoc@clinic.com', otpToken: sendBody.otpToken }),
    }, ctx.env);
    assert.equal(resendRes.status, 200);
    const resendBody = await resendRes.json();
    assert.equal(resendBody.success, true);
    assert.ok(typeof resendBody.otpToken === 'string' && resendBody.otpToken.length > 0);
    assert.equal(sentOtps.length, 2);
  });

  it('POST /api/auth/login returns identical 401 for missing user, wrong password, and pending/rejected with wrong password', async () => {
    const pwHash = await hashPassword('CorrectPass123!');
    ctx.users.set('u-app', {
      id: 'u-app', name: 'Dr. Approved', email: 'approved@clinic.com', password: pwHash, status: 'approved',
    });
    ctx.users.set('u-pend', {
      id: 'u-pend', name: 'Dr. Pending', email: 'pending@clinic.com', password: pwHash, status: 'pending',
    });
    ctx.users.set('u-rej', {
      id: 'u-rej', name: 'Dr. Rejected', email: 'rejected@clinic.com', password: pwHash, status: 'rejected',
    });

    const missingRes = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'nobody@clinic.com', password: 'WrongPassword1!' }),
    }, ctx.env);
    const wrongPwRes = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'approved@clinic.com', password: 'WrongPassword1!' }),
    }, ctx.env);
    const pendWrongRes = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'pending@clinic.com', password: 'WrongPassword1!' }),
    }, ctx.env);
    const rejWrongRes = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'rejected@clinic.com', password: 'WrongPassword1!' }),
    }, ctx.env);

    for (const r of [missingRes, wrongPwRes, pendWrongRes, rejWrongRes]) {
      assert.equal(r.status, 401);
    }
    const missingBody = await missingRes.json();
    const wrongPwBody = await wrongPwRes.json();
    const pendWrongBody = await pendWrongRes.json();
    const rejWrongBody = await rejWrongRes.json();

    assert.equal(missingBody.message, 'Invalid email or password.');
    assert.deepEqual(missingBody, wrongPwBody);
    assert.deepEqual(missingBody, pendWrongBody);
    assert.deepEqual(missingBody, rejWrongBody);

    // After password matches, pending/rejected still return 403 with status
    const pendOkRes = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'pending@clinic.com', password: 'CorrectPass123!' }),
    }, ctx.env);
    assert.equal(pendOkRes.status, 403);
    assert.equal((await pendOkRes.json()).status, 'pending');

    const rejOkRes = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'rejected@clinic.com', password: 'CorrectPass123!' }),
    }, ctx.env);
    assert.equal(rejOkRes.status, 403);
    assert.equal((await rejOkRes.json()).status, 'rejected');
  });

  it('POST /api/auth/forgot-password/send-otp returns identical 200 shape with opaque unusable otpToken for nonexistent/unapproved emails', async () => {
    const sentPayloads = [];
    globalThis.fetch = async (url, init) => {
      if (String(url).includes('api.brevo.com')) {
        sentPayloads.push(JSON.parse(init.body));
        return { ok: true, text: async () => '{}' };
      }
      return { ok: false, text: async () => '' };
    };

    ctx.users.set('u-app', {
      id: 'u-app', name: 'Dr. Approved', email: 'approved@clinic.com', status: 'approved', password: 'hash',
    });
    ctx.users.set('u-pend', {
      id: 'u-pend', name: 'Dr. Pending', email: 'pending@clinic.com', status: 'pending', password: 'hash',
    });

    const missingRes = await app.request('/api/auth/forgot-password/send-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'missing@clinic.com' }),
    }, ctx.env);
    const pendRes = await app.request('/api/auth/forgot-password/send-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'pending@clinic.com' }),
    }, ctx.env);
    const appRes = await app.request('/api/auth/forgot-password/send-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'approved@clinic.com' }),
    }, ctx.env);

    assert.equal(missingRes.status, 200);
    assert.equal(pendRes.status, 200);
    assert.equal(appRes.status, 200);

    const missingBody = await missingRes.json();
    const pendBody = await pendRes.json();
    const appBody = await appRes.json();

    assert.deepEqual(Object.keys(missingBody).sort(), Object.keys(appBody).sort());
    assert.deepEqual(Object.keys(pendBody).sort(), Object.keys(appBody).sort());
    assert.equal(missingBody.message, appBody.message);
    assert.equal(pendBody.message, appBody.message);
    assert.equal(typeof missingBody.otpToken, 'string');
    assert.equal(typeof pendBody.otpToken, 'string');
    assert.equal(typeof appBody.otpToken, 'string');
    assert.ok(missingBody.otpToken.length > 10);
    assert.equal(sentPayloads.length, 1);

    // Dummy otpToken must fail verification at /forgot-password/verify-otp
    const verifyDummy = await app.request('/api/auth/forgot-password/verify-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'pending@clinic.com', otp: '123456', otpToken: pendBody.otpToken }),
    }, ctx.env);
    assert.equal(verifyDummy.status, 400);
  });

  it('enforces rate limiting (429) on change-password, DELETE /profile, and forgot-password/reset', async () => {
    const pwHash = await hashPassword('ValidPass123!');
    ctx.users.set('u-rl', {
      id: 'u-rl', name: 'Dr. RL', email: 'rl@clinic.com', password: pwHash, status: 'approved',
    });
    const token = await signJWT({ id: 'u-rl', pv: passwordVersion(pwHash) }, ctx.env.JWT_SECRET, '1h');

    // 1. PUT /api/auth/change-password -> 5 failed attempts allowed, 6th returns 429
    for (let i = 0; i < 5; i++) {
      const r = await app.request('/api/auth/change-password', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: `dentzy_jwt=${token}` },
        body: JSON.stringify({ currentPassword: 'WrongPass123!', newPassword: 'NewStrongPass1!' }),
      }, ctx.env);
      assert.equal(r.status, 401);
    }
    const pwRl = await app.request('/api/auth/change-password', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: `dentzy_jwt=${token}` },
      body: JSON.stringify({ currentPassword: 'WrongPass123!', newPassword: 'NewStrongPass1!' }),
    }, ctx.env);
    assert.equal(pwRl.status, 429);

    // 2. DELETE /api/auth/profile -> 5 failed attempts allowed, 6th returns 429
    for (let i = 0; i < 5; i++) {
      const r = await app.request('/api/auth/profile', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json', Cookie: `dentzy_jwt=${token}` },
        body: JSON.stringify({ password: 'WrongPass123!' }),
      }, ctx.env);
      assert.equal(r.status, 401);
    }
    const delRl = await app.request('/api/auth/profile', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Cookie: `dentzy_jwt=${token}` },
      body: JSON.stringify({ password: 'WrongPass123!' }),
    }, ctx.env);
    assert.equal(delRl.status, 429);

    // 3. POST /api/auth/forgot-password/reset -> IP rate limited when cf-connecting-ip is present
    const resetToken = await createResetToken('rl@clinic.com', pwHash.slice(-10), ctx.env.JWT_SECRET);
    const prodEnv = { ...ctx.env, NODE_ENV: 'production' };
    for (let i = 0; i < 10; i++) {
      const r = await app.request('/api/auth/forgot-password/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '198.51.100.77' },
        body: JSON.stringify({ resetToken: 'invalid-reset-token', password: 'NewStrongPass1!' }),
      }, prodEnv);
      assert.equal(r.status, 400);
    }
    const resetRl = await app.request('/api/auth/forgot-password/reset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '198.51.100.77' },
      body: JSON.stringify({ resetToken, password: 'NewStrongPass1!' }),
    }, prodEnv);
    assert.equal(resetRl.status, 429);

    // Without cf-connecting-ip in production ('unknown-ip'), reset must NOT be globally blocked
    const unknownIpReset = await app.request('/api/auth/forgot-password/reset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ resetToken: 'invalid-reset-token', password: 'NewStrongPass1!' }),
    }, prodEnv);
    assert.equal(unknownIpReset.status, 400);
  });

  it('verifyUser and verifyStaff reject JWTs missing pv when DB row has non-empty password hash', async () => {
    const pwHash = await hashPassword('SecretPass123!');
    ctx.users.set('u-1', { id: 'u-1', name: 'Dr. One', email: 'one@clinic.com', password: pwHash, status: 'approved' });
    ctx.staff.set('s-1', { id: 's-1', username: 'tech1', displayName: 'Tech 1', designation: 'Ceramic', password: pwHash, status: 'active' });

    const userNoPv = await signJWT({ id: 'u-1' }, ctx.env.JWT_SECRET, '1h');
    const userRes = await app.request('/api/auth/me', {
      headers: { Cookie: `dentzy_jwt=${userNoPv}` },
    }, ctx.env);
    assert.equal(userRes.status, 401);

    const staffNoPv = await signJWT({ id: 's-1', role: 'staff', username: 'tech1' }, ctx.env.STAFF_JWT_SECRET, '1h');
    const staffRes = await app.request('/api/staff/me', {
      headers: { Cookie: `dentzy_staff_jwt=${staffNoPv}` },
    }, ctx.env);
    assert.equal(staffRes.status, 401);
  });

  it('verifyAdmin and verifyAnyAuth reject dentzy_admin_jwt containing apv after ADMIN_PASSWORD rotation', async () => {
    assert.equal(await adminPasswordVersion(''), '');
    const apv = await adminPasswordVersion(ctx.env.ADMIN_PASSWORD);
    assert.match(apv, /^[a-f0-9]{10}$/);

    const adminToken = await signJWT({ role: 'admin', username: 'admin', apv }, ctx.env.ADMIN_JWT_SECRET, '1h');

    // Valid before rotation
    const okAdmin = await app.request('/api/admin/me', {
      headers: { Cookie: `dentzy_admin_jwt=${adminToken}` },
    }, ctx.env);
    assert.equal(okAdmin.status, 200);

    // Rotate ADMIN_PASSWORD -> both verifyAdmin and verifyAnyAuth reject
    const rotatedEnv = { ...ctx.env, ADMIN_PASSWORD: 'RotatedPassword999!' };
    const staleAdmin = await app.request('/api/admin/me', {
      headers: { Cookie: `dentzy_admin_jwt=${adminToken}` },
    }, rotatedEnv);
    assert.equal(staleAdmin.status, 401);

    const staleAny = await app.request('/api/payments/single/pay-missing', {
      headers: { Cookie: `dentzy_admin_jwt=${adminToken}` },
    }, rotatedEnv);
    assert.equal(staleAny.status, 401);
  });

  it('POST /api/auth/login and GET /api/auth/me issue 7-day JWTs', async () => {
    const pwHash = await hashPassword('ValidPass123!');
    ctx.users.set('u-7d', {
      id: 'u-7d', name: 'Dr. Seven', email: 'seven@clinic.com', password: pwHash, status: 'approved', createdAt: 1000,
    });

    const loginRes = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'seven@clinic.com', password: 'ValidPass123!' }),
    }, ctx.env);
    assert.equal(loginRes.status, 200);
    const loginCookie = loginRes.headers.get('set-cookie') || '';
    const loginJwt = extractCookieValue(loginCookie, 'dentzy_jwt');
    assert.ok(loginJwt);
    assert.match(loginCookie, /Max-Age=604800/);
    const loginPayload = await verifyJWT(loginJwt, ctx.env.JWT_SECRET);
    assert.ok(loginPayload.exp - loginPayload.iat <= 7 * 86400 + 5);
    assert.ok(loginPayload.exp - loginPayload.iat >= 7 * 86400 - 5);

    const meRes = await app.request('/api/auth/me', {
      headers: { Cookie: `dentzy_jwt=${loginJwt}` },
    }, ctx.env);
    assert.equal(meRes.status, 200);
    const meCookie = meRes.headers.get('set-cookie') || '';
    const meJwt = extractCookieValue(meCookie, 'dentzy_jwt');
    assert.ok(meJwt);
    assert.match(meCookie, /Max-Age=604800/);
    const mePayload = await verifyJWT(meJwt, ctx.env.JWT_SECRET);
    assert.ok(mePayload.exp - mePayload.iat <= 7 * 86400 + 5);
  });

  it('POST /api/auth/google consumes credential on register mode and issues 7d JWT on login mode', async () => {
    const validExp = Math.floor(Date.now() / 1000) + 600;
    globalThis.fetch = async (url) => {
      if (String(url).includes('googleapis.com/tokeninfo')) {
        return {
          ok: true,
          json: async () => ({
            iss: 'https://accounts.google.com',
            aud: 'test-google-client-id',
            azp: 'test-google-client-id',
            email_verified: 'true',
            email: 'googledoc@clinic.com',
            name: 'Dr. Google',
            sub: 'sub-g-1',
            exp: validExp,
          }),
        };
      }
      if (String(url).includes('api.brevo.com')) {
        return { ok: true, text: async () => '{}' };
      }
      return { ok: false, text: async () => '' };
    };

    const reg1 = await app.request('/api/auth/google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: 'g-reg-cred', mode: 'register' }),
    }, ctx.env);
    assert.equal(reg1.status, 201);

    // Delete inserted user to simulate replay attempt of the exact same credential on register mode
    ctx.users.clear();
    const regReplay = await app.request('/api/auth/google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: 'g-reg-cred', mode: 'register' }),
    }, ctx.env);
    assert.equal(regReplay.status, 401);

    const pwHash = await hashPassword('GoogleDoc123!');
    ctx.users.set('u-g', {
      id: 'u-g', name: 'Dr. Google', email: 'googledoc@clinic.com', password: pwHash, status: 'approved', createdAt: 1000,
    });
    const loginRes = await app.request('/api/auth/google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: 'g-login-cred', mode: 'login' }),
    }, ctx.env);
    assert.equal(loginRes.status, 200);
    const loginCookie = loginRes.headers.get('set-cookie') || '';
    const loginJwt = extractCookieValue(loginCookie, 'dentzy_jwt');
    assert.match(loginCookie, /Max-Age=604800/);
    const loginPayload = await verifyJWT(loginJwt, ctx.env.JWT_SECRET);
    assert.ok(loginPayload.exp - loginPayload.iat <= 7 * 86400 + 5);
  });
});
