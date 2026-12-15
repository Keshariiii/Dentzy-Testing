import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const readSrc = (rel) => readFileSync(join(__dirname, '../src', rel), 'utf8');

function createMockWindow(onBack) {
  const listeners = new Map();
  return {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(type) {
      for (const fn of [...(listeners.get(type) || [])]) {
        fn({ type });
      }
    },
    history: {
      back() {
        onBack();
      },
    },
  };
}

describe('MobileHeader & TwentyFirstBottomNav Standards', () => {
  it('uses router.back() instead of invalid router.push(-1) and enforces 44px buttons', () => {
    const hdr = readSrc('components/mobile/MobileHeader.jsx');
    assert.doesNotMatch(hdr, /router\.push\(-1\)/);
    assert.match(hdr, /router\.back\(\)/);
    assert.match(hdr, /window\.history\.length\s*>\s*1\s*\?\s*router\.back\(\)\s*:\s*router\.push\('\/'\)/);
    assert.match(hdr, /onClick=\{onLogoClick\}[\s\S]*?minWidth:\s*44[\s\S]*?minHeight:\s*44/);
    assert.match(hdr, /onClick=\{handleAvatarClick\}[\s\S]*?minWidth:\s*44[\s\S]*?minHeight:\s*44/);

    const css = readSrc('components/mobile/MobileHeader.css');
    assert.match(css, /\.m-header__back[\s\S]*?(width|min-width):\s*44px[\s\S]*?(height|min-height):\s*44px/);
    assert.match(css, /\.m-header__login-btn[\s\S]*?(width|min-width):\s*44px[\s\S]*?(height|min-height):\s*44px/);
    assert.doesNotMatch(css, /url\("#dz-glass"\)/);
  });

  it('gives TwentyFirstBottomNav safe-area-inset-bottom offset and valid ARIA inside <nav>', () => {
    const nav = readSrc('components/ui/twentyfirst-bottom-nav.jsx');
    assert.match(nav, /env\(safe-area-inset-bottom/);
    assert.doesNotMatch(nav, /\bbottom-3\b/);
    assert.doesNotMatch(nav, /role="tab"/);
    assert.doesNotMatch(nav, /aria-selected=/);
    assert.match(nav, /aria-current=/);
    assert.doesNotMatch(nav, /url\("#dz-glass"\)/);
    assert.match(nav, /text-\[11px\]/);
    assert.match(nav, /font-semibold/);
    assert.match(nav, /text-neutral-600/);
  });

  it('triggers haptics only on intentional click activation without injecting hidden DOM switch', () => {
    const hap = readSrc('hooks/useGlobalHaptics.js');
    assert.doesNotMatch(hap, /window\.addEventListener\('pointerdown'/);
    assert.doesNotMatch(hap, /display\s*=\s*'none'/);
    assert.match(hap, /window\.addEventListener\('click'/);
    assert.match(hap, /userActivation\?\.hasBeenActive\s*!==\s*false|userActivation\?\.hasBeenActive\s*===\s*false/);
    assert.match(hap, /\.m-role-tab/);
  });

  it('suppresses ScrollToTop on dashboard/staff/admin portal shells and supports fallback in ResponsiveLayout', () => {
    const stt = readSrc('components/ScrollToTop.jsx');
    assert.match(stt, /\/dashboard|\/admin|\/staff/);
    assert.match(stt, /\/login/);
    assert.match(stt, /\/register/);
    assert.match(stt, /\/forgot-password/);
    assert.match(stt, /\/invoice/);
    assert.doesNotMatch(stt, /url\("#dz-glass"\)/);

    const sttCss = readSrc('components/ScrollToTop.css');
    assert.match(sttCss, /calc\(20px \+ env\(safe-area-inset-bottom,\s*0px\)\)/);
    assert.match(sttCss, /right:\s*16px/);
    assert.match(sttCss, /width:\s*44px/);
    assert.match(sttCss, /height:\s*44px/);

    const rl = readSrc('layouts/ResponsiveLayout.jsx');
    assert.match(rl, /fallback\s*=\s*null/);
  });

  it('serializes useBackNavigation history pops without parallel 400ms timer leaks', async () => {
    const backNavSrc = readSrc('hooks/useBackNavigation.js');
    assert.match(backNavSrc, /popPromiseChain/);
    assert.doesNotMatch(backNavSrc, /setTimeout\([^,]+,\s*400\)/);
    assert.match(backNavSrc, /250/);
    assert.match(backNavSrc, /document\.body\.style\.overflow/);

    const mod = await import('../src/hooks/useBackNavigation.js');
    assert.equal(typeof mod.enqueueProgrammaticPop, 'function');

    const prevWindow = globalThis.window;
    let backCalls = 0;
    const mockWin = createMockWindow(() => {
      backCalls++;
    });
    globalThis.window = mockWin;

    try {
      const p1 = mod.enqueueProgrammaticPop();
      const p2 = mod.enqueueProgrammaticPop();

      // Let microtask start first pop, but do not fire popstate yet
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(backCalls, 1, 'second history.back() must wait for first popstate');

      // Resolve first pop via popstate; second pop should immediately run
      mockWin.dispatchEvent('popstate');
      await p1;
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(backCalls, 2, 'second history.back() should run once first settles');

      // Do not fire popstate for second pop — verify 250ms fallback guard resolves it
      await p2;
    } finally {
      globalThis.window = prevWindow;
    }
  });
});
