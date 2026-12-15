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

  it('cleans dead ddm-order-form rules and ensures safe-area padding & 2-step mobile CreateOrderModal', () => {
    const ddm = readSrc('admin/DentistDetailModal.css');
    assert.doesNotMatch(ddm, /\.ddm-order-form/);
    assert.match(ddm, /env\(safe-area-inset-bottom/);

    const odm = readSrc('components/OrderDetailModal.css');
    assert.match(odm, /min-width:\s*44px/);
    assert.match(odm, /env\(safe-area-inset-bottom/);

    const pdm = readSrc('components/PaymentDetailModal.css');
    assert.match(pdm, /min-width:\s*44px/);
    assert.match(pdm, /env\(safe-area-inset-bottom/);

    const comJsx = readSrc('components/common/CreateOrderModal.jsx');
    assert.match(comJsx, /useIsMobile/);
    assert.match(comJsx, /Next: Select Teeth & Billing/);

    const plpJsx = readSrc('app/dashboard/pipeline/page.jsx');
    assert.match(plpJsx, /useIsMobile/);
    assert.match(readSrc('app/dashboard/pipeline/PipelinePage.css'), /env\(safe-area-inset-bottom/);
  });
});
