import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { onRequest } from '../functions/_middleware.js';

function makeContext(url, upstreamBody = 'ok', upstreamInit = { status: 200 }) {
  let nextCalled = false;
  return {
    get nextCalled() {
      return nextCalled;
    },
    request: new Request(url),
    next: async () => {
      nextCalled = true;
      return new Response(upstreamBody, upstreamInit);
    },
  };
}

describe('seoMiddleware onRequest', () => {
  it('passes through https://dentzy.in/ with no x-robots-tag header', async () => {
    const ctx = makeContext('https://dentzy.in/');
    const res = await onRequest(ctx);

    assert.equal(ctx.nextCalled, true);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-robots-tag'), null);
  });

  it('passes through https://www.dentzy.in/sitemap.xml', async () => {
    const ctx = makeContext('https://www.dentzy.in/sitemap.xml', '<urlset/>', {
      status: 200,
      headers: { 'Content-Type': 'application/xml' },
    });
    const res = await onRequest(ctx);

    assert.equal(ctx.nextCalled, true);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-robots-tag'), null);
    assert.equal(await res.text(), '<urlset/>');
  });

  it('adds x-robots-tag on https://dentzy-testing.pages.dev/', async () => {
    const ctx = makeContext('https://dentzy-testing.pages.dev/', '<html></html>', {
      status: 200,
      headers: { 'Content-Type': 'text/html' },
    });
    const res = await onRequest(ctx);

    assert.equal(ctx.nextCalled, true);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-robots-tag'), 'noindex, nofollow, noarchive');
    assert.equal(res.headers.get('content-type'), 'text/html');
    assert.equal(await res.text(), '<html></html>');
  });

  it('returns 404 with x-robots-tag on https://dentzy-testing.pages.dev/sitemap.xml', async () => {
    const ctx = makeContext('https://dentzy-testing.pages.dev/sitemap.xml');
    const res = await onRequest(ctx);

    assert.equal(ctx.nextCalled, false);
    assert.equal(res.status, 404);
    assert.equal(res.headers.get('x-robots-tag'), 'noindex, nofollow, noarchive');
  });

  it('returns 200 Allow: / with no Disallow or Sitemap and x-robots-tag on https://dentzy-testing.pages.dev/robots.txt', async () => {
    const ctx = makeContext('https://dentzy-testing.pages.dev/robots.txt');
    const res = await onRequest(ctx);
    const body = await res.text();

    assert.equal(ctx.nextCalled, false);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'text/plain; charset=utf-8');
    assert.equal(res.headers.get('x-robots-tag'), 'noindex, nofollow, noarchive');
    assert.match(body, /Allow:\s*\//);
    assert.doesNotMatch(body, /Disallow/i);
    assert.doesNotMatch(body, /Sitemap/i);
  });
});
