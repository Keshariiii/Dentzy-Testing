import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (rel) => readFileSync(join(__dirname, '..', rel), 'utf8');

describe('PWA Manifest & Dev Cross-Device Config', () => {
  it('matches Dentzy mint theme and includes maskable icon metadata', () => {
    const manifest = JSON.parse(read('public/manifest.json'));
    assert.equal(manifest.background_color, '#f0f5f2');
    assert.equal(manifest.theme_color, '#f0f5f2');
    assert.equal(manifest.scope, '/');
    assert.equal(manifest.id, '/');
    const hasMaskable = manifest.icons.some((i) => String(i.purpose || '').includes('maskable'));
    assert.ok(hasMaskable, 'manifest.json should declare a maskable icon');
  });

  it('allows LAN mobile dev origins on port 5173 and gates HSTS to production', () => {
    const nextCfg = read('next.config.mjs');
    assert.match(nextCfg, /:5173/);
    const backendSrc = read('../backend/src/index.js');
    assert.match(backendSrc, /172\./);
    assert.match(backendSrc, /capacitor:/);
    assert.match(backendSrc, /ionic:/);
    assert.match(backendSrc, /NODE_ENV\s*===\s*['"]production['"][\s\S]*Strict-Transport-Security/);
  });
});

describe('Offline Banner Honest Copy & Safe Area', () => {
  it('uses safe-area-inset-top padding and honest reconnect message', () => {
    const offlineCtx = read('src/context/OfflineQueueContext.jsx');
    assert.match(offlineCtx, /env\(safe-area-inset-top/);
    assert.match(offlineCtx, /You are offline — reconnect to load updates and save changes/);
    assert.doesNotMatch(offlineCtx, /actions will be queued and synced automatically/);
  });
});

describe('Global CSS Accessibility, Sticky Scroll & Token Discipline', () => {
  it('preserves :focus-visible rings instead of killing outline/box-shadow globally', () => {
    const resetCss = read('src/styles/reset.css');
    assert.doesNotMatch(resetCss, /button:focus-visible\s*\{[^}]*outline:\s*none\s*!important/);
    assert.match(resetCss, /:focus-visible/);
  });

  it('uses overflow-x: clip on root, scopes scrollbar hiding, and enforces 44px mobile controls', () => {
    const indexCss = read('src/index.css');
    assert.match(indexCss, /overflow-x:\s*clip/);
    assert.doesNotMatch(indexCss, /overflow-x:\s*hidden/);
    assert.doesNotMatch(indexCss, /html,\s*body,\s*\*\s*\{\s*scrollbar-width:\s*none\s*!important/);
    assert.match(indexCss, /\.no-scrollbar/);
    assert.match(indexCss, /\.dz-no-scrollbar/);
    assert.match(indexCss, /\.dz-btn--sm\s*\{\s*min-height:\s*44px/);
    assert.match(indexCss, /button\.dz-avatar--sm[\s\S]*min-width:\s*44px/);
    assert.match(indexCss, /:has\(:focus-visible\)/);
  });

  it('gives .dentzy-brand--light .dentzy-t high-contrast light sage token and drops SVG displacement filter clutter', () => {
    const tokensCss = read('src/styles/tokens.css');
    assert.match(tokensCss, /\.dentzy-brand--light\s+\.dentzy-t\s*\{[^}]*--dz-color-primary-light/);
    assert.match(tokensCss, /--dz-font-family:\s*'DM Sans',\s*'Inter'/);
    const layoutJsx = read('src/app/layout.jsx');
    assert.doesNotMatch(layoutJsx, /id="dz-glass"/);
    const headerCss = read('src/components/Header.css');
    assert.doesNotMatch(headerCss, /url\(["']?#dz-glass["']?\)/);
  });
});
