import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { SignJWT } from 'jose';
import app from '../src/index.js';
import { parseRangeParam } from '../src/utils/id.js';

async function makeDentistToken(id = 'dentist-1', secret = 'test-jwt-secret') {
  return new SignJWT({ id, role: 'user', name: 'Dr. Dentist' })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(new TextEncoder().encode(secret));
}

describe('parseRangeParam edge cases & allowlist security', () => {
  it('clamps month-end dates safely without skipping February', () => {
    const mar31 = new Date('2026-03-31T12:00:00.000Z');
    const res = parseRangeParam('1m', mar31);
    assert.equal(res.valid, true);
    assert.equal(res.range, '1m');
    assert.equal(res.cutoffISO, '2026-02-28T12:00:00.000Z');
  });

  it('handles leap-year February clamping', () => {
    const mar31Leap = new Date('2024-03-31T08:30:00.000Z');
    const res = parseRangeParam('1m', mar31Leap);
    assert.equal(res.valid, true);
    assert.equal(res.cutoffISO, '2024-02-29T08:30:00.000Z');
  });

  it('rejects unknown values and prototype keys', () => {
    for (const bad of ['2y', '1d', 'constructor', '__proto__', 'toString', '1m; DROP TABLE']) {
      const res = parseRangeParam(bad);
      assert.equal(res.valid, false, `Expected ${bad} to be rejected`);
      assert.equal(res.cutoffISO, null);
    }
  });
});

describe('Dentist Dashboard & Statement Range Filters Security', () => {
  it('GET /api/dashboard/stats keeps totalUnpaid all-time and rejects invalid range', async () => {
    const token = await makeDentistToken('dentist-1');
    const capturedQueries = [];

    const mockEnv = {
      JWT_SECRET: 'test-jwt-secret',
      DB: {
        prepare: (query) => ({
          bind: (...args) => {
            capturedQueries.push({ query, args });
            return {
              first: async () => (query.includes('FROM users WHERE id = ?') ? { id: 'dentist-1', status: 'approved' } : null),
              all: async () => ({ results: [] }),
              _query: query,
              _args: args,
            };
          },
        }),
        batch: async (stmts) => stmts.map((s) => {
          if (s._query.includes('FROM lab_orders')) {
            return { results: [{ total: 10, pending: 2, inProgress: 3, completed: 5 }] };
          }
          if (s._query.includes('periodUnpaid')) {
            return { results: [{ periodUnpaid: 4500, periodUnpaidCount: 1 }] };
          }
          return { results: [{ total: 10, paid: 7, pending: 2, overdue: 1, totalUnpaid: 185000 }] };
        }),
      },
    };

    const badRes = await app.fetch(
      new Request('http://localhost/api/dashboard/stats?range=99y', {
        headers: { Cookie: `dentzy_jwt=${token}` },
      }),
      mockEnv
    );
    assert.equal(badRes.status, 400);

    const okRes = await app.fetch(
      new Request('http://localhost/api/dashboard/stats?range=1m', {
        headers: { Cookie: `dentzy_jwt=${token}` },
      }),
      mockEnv
    );
    assert.equal(okRes.status, 200);
    const body = await okRes.json();
    assert.equal(body.payments.totalUnpaid, 185000, 'totalUnpaid must remain all-time');
    assert.equal(body.payments.periodUnpaid, 4500);
    assert.equal(body.payments.periodUnpaidCount, 1);
    assert.equal(body.payments.range, '1m');
    assert.ok(capturedQueries.some((q) => q.query.includes('periodUnpaid') && q.args.includes('dentist-1')));
  });

  it('GET /api/dashboard/payments returns SQL-grouped batches scoped to ownerId and rejects invalid range', async () => {
    const token = await makeDentistToken('dentist-42');
    let batchBindArgs = null;

    const mockEnv = {
      JWT_SECRET: 'test-jwt-secret',
      DB: {
        prepare: (query) => ({
          bind: (...args) => {
            if (query.includes('GROUP BY p.batchId')) batchBindArgs = args;
            return {
              first: async () => (query.includes('FROM users WHERE id = ?') ? { id: 'dentist-42', status: 'approved' } : null),
              _query: query,
              _args: args,
            };
          },
        }),
        batch: async (stmts) => stmts.map((s) => {
          if (s._query.includes('GROUP BY p.batchId')) {
            return {
              results: [{
                batchId: 'BATCH-ABC-1',
                count: 4,
                totalAmount: 12000,
                paymentMode: 'UPI',
                referenceNumber: 'UTR1234',
                paidAt: '2026-11-20T10:00:00.000Z',
              }],
            };
          }
          return { results: [] };
        }),
      },
    };

    const badRes = await app.fetch(
      new Request('http://localhost/api/dashboard/payments?range=bad', {
        headers: { Cookie: `dentzy_jwt=${token}` },
      }),
      mockEnv
    );
    assert.equal(badRes.status, 400);

    const okRes = await app.fetch(
      new Request('http://localhost/api/dashboard/payments?range=6m', {
        headers: { Cookie: `dentzy_jwt=${token}` },
      }),
      mockEnv
    );
    assert.equal(okRes.status, 200);
    const body = await okRes.json();
    assert.equal(body.range, '6m');
    assert.equal(body.batches.length, 1);
    assert.equal(body.batches[0].batchId, 'BATCH-ABC-1');
    assert.equal(body.batches[0].totalAmount, 12000);
    assert.equal(batchBindArgs[0], 'dentist-42');
    assert.match(batchBindArgs[1], /^\d{4}-\d{2}-\d{2}T/);
  });

  it('GET /api/payments/unpaid-statement validates range/month, blocks ambiguity & IDOR, and sets no-store', async () => {
    const token = await makeDentistToken('dentist-1');
    let lastSql = '';
    let lastParams = [];

    const mockEnv = {
      JWT_SECRET: 'test-jwt-secret',
      DB: {
        prepare: (query) => ({
          bind: (...args) => {
            if (query.includes('FROM lab_orders o')) {
              lastSql = query;
              lastParams = args;
            }
            return {
              first: async () => (query.includes('FROM users WHERE id = ?')
                ? { id: 'dentist-1', status: 'approved', name: 'Dr. Dentist', clinicName: 'Clinic', phone: '9999999999', address: 'Mumbai' }
                : null),
              all: async () => ({ results: [] }),
            };
          },
        }),
      },
    };

    const bothRes = await app.fetch(
      new Request('http://localhost/api/payments/unpaid-statement?month=2026-11&range=3m', {
        headers: { Cookie: `dentzy_jwt=${token}` },
      }),
      mockEnv
    );
    assert.equal(bothRes.status, 400);

    const badMonthRes = await app.fetch(
      new Request('http://localhost/api/payments/unpaid-statement?month=2026-13', {
        headers: { Cookie: `dentzy_jwt=${token}` },
      }),
      mockEnv
    );
    assert.equal(badMonthRes.status, 400);

    const idorRes = await app.fetch(
      new Request('http://localhost/api/payments/unpaid-statement?dentistId=dentist-2&range=3m', {
        headers: { Cookie: `dentzy_jwt=${token}` },
      }),
      mockEnv
    );
    assert.equal(idorRes.status, 403);

    const okRes = await app.fetch(
      new Request('http://localhost/api/payments/unpaid-statement?range=3m', {
        headers: { Cookie: `dentzy_jwt=${token}` },
      }),
      mockEnv
    );
    assert.equal(okRes.status, 200);
    assert.match(okRes.headers.get('cache-control') || '', /no-store/);
    const body = await okRes.json();
    assert.equal(body.month, 'Last 3 Months');
    assert.equal(body.range, '3m');
    assert.ok(lastSql.includes('o.createdAt >= ?'));
    assert.ok(lastSql.includes('LIMIT 500'));
    assert.equal(lastParams[0], 'dentist-1');
  });
});
