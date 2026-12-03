import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { SignJWT } from 'jose';
import app from '../src/index.js';
import { renderDentzyEmailLayout, sendGmailSMTP } from '../src/utils/email.js';
import logger, { auditLog, bindAuditContext } from '../src/utils/logger.js';

const STAFF_SECRET = 'test-staff-secret-task4';
const ADMIN_SECRET = 'test-admin-secret-task4';
const USER_SECRET = 'test-user-secret-task4';

async function makeToken(payload, secret) {
  return new SignJWT(payload)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(new TextEncoder().encode(secret));
}

function createPaymentMockEnv({ designation = 'Ceramic', revokedJtis = new Set(), maintenance = null } = {}) {
  const batchRows = [
    {
      id: 'p1',
      caseId: 'DZ-101',
      ownerId: 'dentist-1',
      patientName: 'Alice',
      serviceType: 'Crown',
      teethData: '["11"]',
      amount: 2500,
      status: 'Paid',
      batchId: 'BATCH-1',
      dentistName: 'Dr. One',
      clinicName: 'One Clinic',
      dentistPhone: '9999999999',
      dentistAddress: 'Mumbai',
    },
  ];

  return {
    STAFF_JWT_SECRET: STAFF_SECRET,
    ADMIN_JWT_SECRET: ADMIN_SECRET,
    JWT_SECRET: USER_SECRET,
    ALLOWED_ORIGINS: 'https://dentzy-testing.pages.dev',
    NODE_ENV: 'production',
    DB: {
      prepare: (query) => ({
        bind: (...args) => ({
          first: async () => {
            if (query.includes('FROM rate_limits WHERE key = ?')) {
              const key = args[0];
              if (typeof key === 'string' && key.startsWith('revoked_jwt:') && revokedJtis.has(key.slice('revoked_jwt:'.length))) {
                return { key };
              }
              return null;
            }
            if (query.includes('FROM app_settings WHERE key')) {
              return maintenance ? { value: JSON.stringify(maintenance), updated_at: '2026-12-03T00:00:00Z' } : null;
            }
            if (query.includes('FROM staff WHERE id = ?')) {
              return { id: args[0], username: 'staff1', displayName: 'Staff One', designation, status: 'active' };
            }
            if (query.includes('FROM users WHERE id = ?')) {
              return { id: args[0], name: 'Dr. One', email: 'dr@dentzy.in', status: 'approved' };
            }
            if (query.includes('FROM payments p')) {
              return batchRows[0];
            }
            return null;
          },
          all: async () => {
            if (query.includes('FROM payments p') || query.includes('FROM lab_orders o')) {
              return { results: batchRows };
            }
            return { results: [] };
          },
          run: async () => ({ meta: { changes: 1 } }),
        }),
        first: async () => {
          if (query.includes('SELECT 1')) return { 1: 1 };
          if (query.includes('FROM app_settings WHERE key')) {
            return maintenance ? { value: JSON.stringify(maintenance), updated_at: '2026-12-03T00:00:00Z' } : null;
          }
          return null;
        },
      }),
      batch: async (stmts) => Promise.all(stmts.map(() => ({ results: [] }))),
    },
  };
}

describe('Task 4: Payment RBAC by staff designation', () => {
  for (const blockedRole of ['Ceramic', 'Delivery']) {
    it(`${blockedRole} staff receives 403 on batch, single, and unpaid-statement payment endpoints`, async () => {
      const env = createPaymentMockEnv({ designation: blockedRole });
      const token = await makeToken({ id: 'staff-1', role: 'staff', username: 's1' }, STAFF_SECRET);
      const headers = { Authorization: `Bearer ${token}` };

      const r1 = await app.fetch(new Request('http://localhost/api/payments/batch/BATCH-1', { headers }), env);
      const r2 = await app.fetch(new Request('http://localhost/api/payments/single/p1', { headers }), env);
      const r3 = await app.fetch(new Request('http://localhost/api/payments/unpaid-statement?dentistId=dentist-1', { headers }), env);

      assert.equal(r1.status, 403);
      assert.equal(r2.status, 403);
      assert.equal(r3.status, 403);
    });
  }

  for (const allowedRole of ['Receptionist', 'CEO', 'CTO']) {
    it(`${allowedRole} staff succeeds (200) on batch, single, and unpaid-statement payment endpoints`, async () => {
      const env = createPaymentMockEnv({ designation: allowedRole });
      const token = await makeToken({ id: 'staff-1', role: 'staff', username: 's1' }, STAFF_SECRET);
      const headers = { Authorization: `Bearer ${token}` };

      const r1 = await app.fetch(new Request('http://localhost/api/payments/batch/BATCH-1', { headers }), env);
      const r2 = await app.fetch(new Request('http://localhost/api/payments/single/p1', { headers }), env);
      const r3 = await app.fetch(new Request('http://localhost/api/payments/unpaid-statement?dentistId=dentist-1', { headers }), env);

      assert.equal(r1.status, 200);
      assert.equal(r2.status, 200);
      assert.equal(r3.status, 200);
    });
  }
});

describe('Task 4: CSRF origin & Sec-Fetch-Site enforcement on mutating /api/* requests', () => {
  for (const method of ['POST', 'PATCH', 'DELETE']) {
    it(`${method} with Sec-Fetch-Site: cross-site returns 403`, async () => {
      const env = createPaymentMockEnv();
      const res = await app.fetch(
        new Request('http://localhost/api/auth/logout', {
          method,
          headers: { 'Sec-Fetch-Site': 'cross-site' },
        }),
        env
      );
      assert.equal(res.status, 403);
    });

    it(`${method} with disallowed Origin returns 403`, async () => {
      const env = createPaymentMockEnv();
      const res = await app.fetch(
        new Request('http://localhost/api/auth/logout', {
          method,
          headers: { Origin: 'https://evil.example.com' },
        }),
        env
      );
      assert.equal(res.status, 403);
    });
  }

  it('POST with allowed Origin or no Origin and non-cross-site Sec-Fetch-Site succeeds', async () => {
    const env = createPaymentMockEnv();
    const resAllowedOrigin = await app.fetch(
      new Request('http://localhost/api/auth/logout', {
        method: 'POST',
        headers: {
          Origin: 'https://dentzy-testing.pages.dev',
          'Sec-Fetch-Site': 'same-site',
        },
      }),
      env
    );
    assert.notEqual(resAllowedOrigin.status, 403);

    const resNoOrigin = await app.fetch(
      new Request('http://localhost/api/auth/logout', {
        method: 'POST',
        headers: { 'Sec-Fetch-Site': 'none' },
      }),
      env
    );
    assert.notEqual(resNoOrigin.status, 403);
  });
});

describe('Task 4: API security headers', () => {
  it('/api/* responses include Cache-Control, Content-Security-Policy, and Permissions-Policy', async () => {
    const env = createPaymentMockEnv();
    const res = await app.fetch(new Request('http://localhost/api/health'), env);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('Cache-Control'), 'no-store, no-cache, must-revalidate');
    assert.equal(res.headers.get('Content-Security-Policy'), "default-src 'none'; frame-ancestors 'none'");
    assert.equal(res.headers.get('Permissions-Policy'), 'camera=(), microphone=(), geolocation=()');
  });
});

describe('Task 4: maintenanceGuard rejects revoked JWT bypasses', () => {
  it('revoked admin JWT cannot bypass maintenanceGuard on /api/staff/* or /api/payments/*', async () => {
    const revokedJti = 'revoked-admin-jti-1';
    const env = createPaymentMockEnv({
      revokedJtis: new Set([revokedJti]),
      maintenance: { enabled: true, target: 'both' },
    });
    const adminToken = await makeToken({ role: 'admin', username: 'admin', jti: revokedJti }, ADMIN_SECRET);

    const staffRouteRes = await app.fetch(
      new Request('http://localhost/api/staff/orders', {
        headers: { Cookie: `dentzy_admin_jwt=${adminToken}` },
      }),
      env
    );
    assert.equal(staffRouteRes.status, 503);

    const payRouteRes = await app.fetch(
      new Request('http://localhost/api/payments/batch/BATCH-1', {
        headers: { Cookie: `dentzy_admin_jwt=${adminToken}` },
      }),
      env
    );
    assert.equal(payRouteRes.status, 503);
  });

  it('revoked executive staff JWT cannot bypass maintenanceGuard on /api/staff/* or /api/payments/*', async () => {
    const revokedJti = 'revoked-ceo-jti-1';
    const env = createPaymentMockEnv({
      designation: 'CEO',
      revokedJtis: new Set([revokedJti]),
      maintenance: { enabled: true, target: 'staff' },
    });
    const ceoToken = await makeToken({ id: 'staff-1', role: 'staff', username: 'ceo1', jti: revokedJti }, STAFF_SECRET);

    const staffRouteRes = await app.fetch(
      new Request('http://localhost/api/staff/orders', {
        headers: { Cookie: `dentzy_staff_jwt=${ceoToken}` },
      }),
      env
    );
    assert.equal(staffRouteRes.status, 503);

    const payRouteRes = await app.fetch(
      new Request('http://localhost/api/payments/batch/BATCH-1', {
        headers: { Cookie: `dentzy_staff_jwt=${ceoToken}` },
      }),
      env
    );
    assert.equal(payRouteRes.status, 503);
  });
});

describe('Task 4: Email sanitization (ctaUrl & SMTP CRLF)', () => {
  it('renderDentzyEmailLayout rejects javascript: ctaUrl and falls back to #', () => {
    const html = renderDentzyEmailLayout({
      heading: 'Verify',
      ctaText: 'Click Me',
      ctaUrl: 'javascript:alert(1)',
    });
    assert.equal(html.includes('javascript:'), false);
    assert.equal(html.includes('href="#"'), true);

    const safeHtml = renderDentzyEmailLayout({
      heading: 'Verify',
      ctaText: 'Open',
      ctaUrl: 'https://dentzy-testing.pages.dev/dashboard',
    });
    assert.equal(safeHtml.includes('href="https://dentzy-testing.pages.dev/dashboard"'), true);
  });

  it('sendGmailSMTP strips \\r and \\n from email headers and envelope addresses', async () => {
    const writes = [];
    const responses = [
      '220 smtp.gmail.com ESMTP ready\r\n',
      '250-smtp.gmail.com at your service\r\n250 AUTH LOGIN\r\n',
      '334 VXNlcm5hbWU6\r\n',
      '334 UGFzc3dvcmQ6\r\n',
      '235 2.7.0 Accepted\r\n',
      '250 2.1.0 OK\r\n',
      '250 2.1.5 OK\r\n',
      '354 Go ahead\r\n',
      '250 2.0.0 OK\r\n',
    ];
    let idx = 0;
    const mockConnect = () => ({
      readable: new ReadableStream({
        pull(controller) {
          if (idx < responses.length) {
            controller.enqueue(new TextEncoder().encode(responses[idx++]));
          } else {
            controller.close();
          }
        },
      }),
      writable: new WritableStream({
        write(chunk) {
          writes.push(new TextDecoder().decode(chunk));
        },
      }),
      close: async () => {},
    });

    const res = await Promise.race([
      sendGmailSMTP({
        user: 'sender@dentzy.in\r\nBcc: evil@attacker.com',
        pass: 'app-pass',
        to: { email: 'doc@clinic.in\r\nCc: leak@attacker.com', name: 'Dr.\r\nBcc: evil@attacker.com' },
        subject: 'Hello',
        htmlContent: '<p>Hi</p>',
        senderName: 'Dentzy\r\nX-Evil: injected',
        fromEmail: 'noreply@dentzy.in\nBcc: evil@attacker.com',
        replyTo: 'reply@dentzy.in\r\nBcc: evil@attacker.com',
        _connect: mockConnect,
      }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('sendGmailSMTP timed out (missing _connect or SMTP hang)')), 250)),
    ]);

    assert.equal(res.success, true);
    const fullTranscript = writes.join('');
    assert.equal(fullTranscript.includes('\r\nBcc:'), false);
    assert.equal(fullTranscript.includes('\r\nCc:'), false);
    assert.equal(fullTranscript.includes('\r\nX-Evil:'), false);
    assert.equal(fullTranscript.includes('\nBcc:'), false);
  });
});

describe('Task 4: logger and auditLog sensitive field redaction', () => {
  it('redacts password, currentPassword, newPassword, token, otp, otpToken, resetToken, secret, credential', () => {
    const logged = [];
    const savedDetails = [];
    const origLog = console.log;
    console.log = (line) => logged.push(line);
    bindAuditContext({
      batch: (stmts) => Promise.resolve(stmts),
      prepare: (q) => ({
        bind: (...args) => {
          if (q.includes('INSERT INTO audit_logs')) savedDetails.push(args[2]);
          return { q, args };
        },
      }),
    }, null);

    try {
      const sensitiveMeta = {
        userId: 'u-1',
        password: 'p1',
        currentPassword: 'p2',
        newPassword: 'p3',
        token: 't1',
        otp: '123456',
        otpToken: 'ot1',
        resetToken: 'rt1',
        secret: 's1',
        credential: 'c1',
      };

      logger.info('auth attempt', sensitiveMeta);
      auditLog('USER_ACTION', sensitiveMeta);

      assert.equal(logged.length, 2);
      for (const line of logged) {
        const parsed = JSON.parse(line);
        for (const key of ['password', 'currentPassword', 'newPassword', 'token', 'otp', 'otpToken', 'resetToken', 'secret', 'credential']) {
          assert.equal(parsed[key], '[REDACTED]', `Expected ${key} to be redacted in logger output`);
        }
        assert.equal(parsed.userId, 'u-1');
      }

      assert.equal(savedDetails.length, 1);
      const dbParsed = JSON.parse(savedDetails[0]);
      for (const key of ['password', 'currentPassword', 'newPassword', 'token', 'otp', 'otpToken', 'resetToken', 'secret', 'credential']) {
        assert.equal(dbParsed[key], '[REDACTED]', `Expected ${key} to be redacted in audit_logs DB payload`);
      }
      assert.equal(dbParsed.userId, 'u-1');
    } finally {
      console.log = origLog;
      bindAuditContext(null, null);
    }
  });
});

describe('Task 4: app.onError log sanitization', () => {
  it('logs pathname without query string and omits stack in production', async () => {
    const errors = [];
    const origErr = console.error;
    console.error = (line) => errors.push(line);
    try {
      const token = await makeToken({ role: 'admin', username: 'admin' }, ADMIN_SECRET);
      const env = {
        ADMIN_JWT_SECRET: ADMIN_SECRET,
        NODE_ENV: 'production',
        DB: {
          prepare: (q) => {
            if (q.includes('FROM payments')) throw new Error('boom');
            return { bind: () => ({ first: async () => null, all: async () => ({ results: [] }) }) };
          },
        },
      };
      const res = await app.fetch(
        new Request('http://localhost/api/payments/batch/B1?token=supersecret', {
          headers: { Authorization: `Bearer ${token}` },
        }),
        env
      );
      assert.equal(res.status, 500);
      assert.equal(errors.length, 1);
      const parsed = JSON.parse(errors[0]);
      assert.equal(parsed.path, '/api/payments/batch/B1');
      assert.equal(errors[0].includes('supersecret'), false);
      assert.equal('stack' in parsed, false);
    } finally {
      console.error = origErr;
    }
  });
});
