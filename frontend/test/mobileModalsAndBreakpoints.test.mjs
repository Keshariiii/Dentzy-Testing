import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const readSrc = (rel) => readFileSync(join(__dirname, '../src', rel), 'utf8');

describe('Modal Breakpoints, Monospace Ban & Pipeline Mobile Continuity', () => {
  it('unifies mobile modal breakpoints to 767px instead of 600px/640px', () => {
    for (const cssPath of [
      'components/OrderDetailModal.css',
      'components/PaymentDetailModal.css',
      'admin/DentistDetailModal.css',
      'components/common/CreateOrderModal.css',
    ]) {
      const css = readSrc(cssPath);
      assert.doesNotMatch(css, /max-width:\s*(600|640)px/, `${cssPath} still uses 600/640px split breakpoint`);
      assert.match(css, /max-width:\s*767px/);
      assert.match(css, /44px/);
    }
  });

  it('removes forbidden monospace font families from Case IDs', () => {
    for (const cssPath of [
      'components/PaymentDetailModal.css',
      'admin/DentistDetailModal.css',
      'app/dashboard/pipeline/PipelinePage.css',
    ]) {
      assert.doesNotMatch(readSrc(cssPath), /'SF Mono'|'Fira Code'/);
    }
  });

  it('adds mobile header and accessible 16px labels to Pipeline & CreateOrderModal', () => {
    assert.match(readSrc('app/dashboard/pipeline/page.jsx'), /MobileHeader/);
    const com = readSrc('components/common/CreateOrderModal.jsx');
    assert.match(com, /htmlFor=/);
    assert.match(readSrc('components/common/CreateOrderModal.css'), /font-size:\s*(1rem|16px)/);
  });

  it('cleans dead modal CSS rules, scopes desktop wrap widths to >=768px, and owns safe-area once in BaseModal', () => {
    const baseModalCss = readSrc('components/ui/BaseModal.css');
    assert.match(baseModalCss, /\.dz-modal-mobile-sheet[\s\S]*?env\(safe-area-inset-bottom/);

    const ddm = readSrc('admin/DentistDetailModal.css');
    assert.doesNotMatch(ddm, /\.ddm-order-form|\.ddm-overlay\b|\.ddm-panel\s*\{/);
    assert.doesNotMatch(ddm, /env\(safe-area-inset-bottom/);
    assert.doesNotMatch(ddm, /max-width:\s*760px\s*!important/);
    assert.match(ddm, /@media\s*\(min-width:\s*768px\)[\s\S]*?\.ddm-panel-wrap[\s\S]*?max-width:\s*760px/);

    const odm = readSrc('components/OrderDetailModal.css');
    assert.match(odm, /min-width:\s*44px/);
    assert.doesNotMatch(odm, /\.odm-overlay\b|\.odm-modal\s*\{/);
    assert.doesNotMatch(odm, /env\(safe-area-inset-bottom/);
    assert.doesNotMatch(odm, /max-width:\s*40rem\s*!important/);
    assert.match(odm, /@media\s*\(min-width:\s*768px\)[\s\S]*?\.odm-modal-wrap[\s\S]*?max-width:\s*40rem/);

    const pdm = readSrc('components/PaymentDetailModal.css');
    assert.match(pdm, /min-width:\s*44px/);
    assert.doesNotMatch(pdm, /\.pdm-overlay\b|\.pdm-modal\s*\{/);
    assert.doesNotMatch(pdm, /env\(safe-area-inset-bottom/);
    assert.doesNotMatch(pdm, /max-width:\s*580px\s*!important/);
    assert.match(pdm, /@media\s*\(min-width:\s*768px\)[\s\S]*?\.pdm-modal-wrap[\s\S]*?max-width:\s*580px/);

    const comCss = readSrc('components/common/CreateOrderModal.css');
    assert.doesNotMatch(comCss, /\.com-clasp-step\b/);
    assert.doesNotMatch(comCss, /env\(safe-area-inset-bottom/);

    for (const cssPath of [
      'components/OrderDetailModal.css',
      'components/PaymentDetailModal.css',
      'components/common/CreateOrderModal.css',
    ]) {
      assert.doesNotMatch(
        readSrc(cssPath),
        /#f1f5f9|#f8fafc|#cbd5e1|#e2e8f0|#334155|#475569|#1e293b|#64748b|#94a3b8|#ecfdf5|#10b981|#065f46/i,
        `${cssPath} contains leftover cool slate or off-brand emerald colors`
      );
    }

    const comJsx = readSrc('components/common/CreateOrderModal.jsx');
    assert.match(comJsx, /useIsMobile/);
    assert.match(comJsx, /Next:\s*Teeth\s*(?:&|&amp;)\s*Billing/);
    assert.doesNotMatch(comJsx, /role="tablist"|role="tab"/);
    assert.match(comJsx, /<nav\b[^>]*aria-label="Order creation steps"/);
    assert.match(comJsx, /aria-current=/);
    assert.doesNotMatch(comJsx, /<label[^>]*htmlFor=(?:"com-tooth-chart"|"com-arch-upper"|\{`com-category-)/);
    assert.match(comJsx, /<span id="com-tooth-chart-label"/);
    assert.match(comJsx, /role="alert"/);

    const plpJsx = readSrc('app/dashboard/pipeline/page.jsx');
    assert.match(plpJsx, /useIsMobile/);
    assert.match(plpJsx, /isMobile\s*!==\s*undefined/);
    assert.match(plpJsx, /<main className="plp-container">/);
    assert.match(readSrc('app/dashboard/pipeline/PipelinePage.css'), /env\(safe-area-inset-bottom/);
  });
});
