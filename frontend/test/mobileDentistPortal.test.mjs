import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const readSrc = (rel) => readFileSync(join(__dirname, '../src', rel), 'utf8');

describe('Dentist Mobile Portal Truth, Search, Keys & Typography', () => {
  it('removes false Place First Order and STL upload copy across dashboard, banner, landing copy, and constants', () => {
    const mob = readSrc('views/mobile/MobileDashboard.jsx');
    const pc = readSrc('components/DentistDashboard.jsx');
    const banner = readSrc('components/common/DentistWelcomeBanner.jsx');
    const constants = readSrc('components/dashboard/shared/constants.js');
    const landingContent = readSrc('data/landingContent.js');
    const whyChoose = readSrc('components/WhyChoose.jsx');

    assert.doesNotMatch(mob, /\+ Place First Order/);
    assert.match(mob, /Request Pickup \/ WhatsApp Desk/);
    assert.match(mob, /https:\/\/wa\.me\/919503668112/);

    assert.doesNotMatch(pc, /\+ Place First Order/);
    assert.doesNotMatch(pc, /No lab orders submitted yet/);
    assert.doesNotMatch(pc, /Orders placed through your dashboard/);
    assert.match(pc, /No lab orders logged yet\. Contact pickup desk or share a digital scan via WhatsApp\./);
    assert.match(pc, /Request Pickup \/ WhatsApp Desk/);
    assert.match(pc, /https:\/\/wa\.me\/919503668112/);

    assert.doesNotMatch(banner, /STL files/i);
    assert.match(banner, /Send Prescription Slip or WhatsApp Scan/);
    assert.match(banner, /Hand physical slips to pickup staff or WhatsApp \.stl scans \(\+91 9503668112\)/);

    assert.doesNotMatch(constants, /Submit STL files/i);
    assert.match(
      constants,
      /Physical slips collected at clinic pickup — share digital scans via WhatsApp Lab Desk/,
    );

    assert.doesNotMatch(landingContent, /STL uploads/i);
    assert.match(landingContent, /Digital \.stl scans via WhatsApp Lab Desk/);
    assert.doesNotMatch(whyChoose, /STL uploads/i);
    assert.match(whyChoose, /Digital \.stl scans via WhatsApp Lab Desk/);
  });

  it('uses semantic button elements in DentistWelcomeBanner without directional border stripes or text-xs', () => {
    const banner = readSrc('components/common/DentistWelcomeBanner.jsx');
    assert.match(banner, /<button\b[^>]*type="button"/);
    assert.doesNotMatch(banner, /<div\b[^>]*onClick=/);
    assert.doesNotMatch(banner, /border-(?:l|t|r|b)-\d/);
    assert.doesNotMatch(banner, /\btext-xs\b/);
    assert.match(banner, /\btext-sm\b/);
  });

  it('adds Orders status filters, DentzyStatusPill on order cards, safe ID fallback keys, and debounced search', () => {
    const mob = readSrc('views/mobile/MobileDashboard.jsx');
    assert.match(mob, /AbortController/);
    assert.match(mob, /300/);
    assert.match(mob, /15000|15\s*\*\s*1000/);
    assert.match(mob, /statsError/);
    assert.match(mob, /ordersError/);
    assert.match(mob, /paymentsError/);
    assert.doesNotMatch(mob, /const \[error,\s*setError\]/);
    assert.match(mob, /TwentyFirstSegmentedTabs/);
    assert.match(mob, /DentzyStatusPill\s+type="workflow"/);
    assert.match(mob, /o\.id \|\| o\._id \|\| o\.caseId/);
    assert.match(mob, /p\.id \|\| p\._id/);
    assert.match(mob, /e\.key === ' '/);
    assert.doesNotMatch(mob, /const Ticker\b|ACTION_ITEMS|RESOURCES/);
  });

  it('cleans dead mobile CSS/monospace Case IDs and adds safe-area bottom clearance', () => {
    const css = readSrc('views/mobile/MobileDashboard.css');
    assert.doesNotMatch(css, /'SF Mono'|'Fira Code'|monospace/);
    assert.doesNotMatch(css, /\.m-ticker-|\.m-action-|\.m-resource-|\.m-coming-soon|\.m-order-card|\.m-modal/);
    assert.doesNotMatch(css, /#f1f5f9|#94a3b8|#64748b|#cbd5e1/i);
    assert.match(css, /var\(--dz-font-family\)/);
    assert.match(css, /letter-spacing:\s*0\.04em/);
    assert.match(css, /calc\(96px \+ env\(safe-area-inset-bottom/);
    assert.match(css, /font-size:\s*(1rem|16px)/);
    assert.match(css, /min-height:\s*44px/);
  });
});
