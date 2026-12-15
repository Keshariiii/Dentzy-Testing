import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { navigateUrlParams } from '../src/hooks/useDashboardUrlState.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const readSrc = (rel) => readFileSync(join(__dirname, '../src', rel), 'utf8');

describe('Admin & Staff Mobile Safe Areas, Back Stack, Dynamic Pills & Error States', () => {
  it('syncs staff tabs and drill-downs to URL history state and renders MobileHeader on <768px', () => {
    for (const file of [
      'staff/designations/DeliveryStaffDashboard.jsx',
      'staff/designations/ReceptionistStaffDashboard.jsx',
      'staff/common/ProductionStaffView.jsx',
    ]) {
      const src = readSrc(file);
      assert.match(src, /useDashboardUrlState/, `${file} missing useDashboardUrlState`);
      assert.match(src, /useIsMobile/, `${file} missing useIsMobile`);
      assert.match(src, /MobileHeader/, `${file} missing MobileHeader for mobile viewport`);
      assert.doesNotMatch(
        src,
        /<main[^>]*className=["'][^"']*sd-main[^"']*["'][^>]*style=\{\{[^}]*padding\s*:/,
        `${file} should not override .sd-main CSS padding inline`
      );
    }

    const rec = readSrc('staff/designations/ReceptionistStaffDashboard.jsx');
    assert.match(rec, /useDashboardUrlState\(['"]dentist['"]/, 'Receptionist should sync drill-down dentist to URL state');
  });

  it('preserves top and bottom safe-area insets, 1rem inputs, and 44px controls in StaffDashboard.css @media (max-width: 767px)', () => {
    const css = readSrc('staff/StaffDashboard.css');
    const mobileStart = css.indexOf('@media (max-width: 767px)');
    assert.notEqual(mobileStart, -1);
    const mobileBlock = css.slice(mobileStart);
    assert.match(mobileBlock, /safe-area-inset-top/);
    assert.match(mobileBlock, /safe-area-inset-bottom/);
    assert.match(mobileBlock, /\.sd-main--batch-active/);
    assert.match(mobileBlock, /font-size:\s*1rem/);
    assert.match(mobileBlock, /min-height:\s*44px/);
  });

  it('fixes Delivery hardcoded QC Passed badge and Production silent catch -> Queue Clear bug', () => {
    const del = readSrc('staff/designations/DeliveryStaffDashboard.jsx');
    assert.doesNotMatch(del, /rightPills=\{<DentzyStatusPill type="workflow" status="qc" label="QC Passed" \/>\}/);
    assert.match(del, /Delivered/);
    assert.match(del, /Out for Delivery/);
    assert.match(del, /QC Passed/);

    const prod = readSrc('staff/common/ProductionStaffView.jsx');
    assert.match(prod, /fetchError/);
    assert.match(prod, /Retry/);
    assert.match(prod, /OrderDetailModal/);
    assert.match(prod, /ConfirmDialog/);
    assert.match(prod, /order\.notes/);
    assert.match(prod, /Urgent/i);
  });

  it('gives Receptionist Payments mobile card layout and upgrades action targets', () => {
    const rec = readSrc('staff/designations/ReceptionistStaffDashboard.jsx');
    assert.match(rec, /renderMobileCard/);
    assert.match(rec, /sd-main--batch-active/);
  });

  it('fixes MobileAdminDashboard landing container, header targets, URL back stack, filters, controls, and colors', () => {
    const adm = readSrc('views/mobile/MobileAdminDashboard.jsx');
    assert.match(adm, /dentistSubView[\s\S]{0,200}?ma-main/);
    assert.match(adm, /Pending Dentist Approvals/);
    assert.match(adm, /useDashboardUrlState\(['"]tab['"]/);
    assert.match(adm, /useDashboardUrlState\(['"]dentist['"]/);
    assert.match(adm, /15000/);
    assert.match(adm, /Filters/);
    assert.match(adm, /Reject/);
    assert.match(adm, /role="button"/);

    // Ensure onLogoClick does not go to settings and header has separate onAvatarClick
    const headerSlice = adm.slice(adm.indexOf('<MobileHeader'), adm.indexOf('rightElement='));
    assert.doesNotMatch(headerSlice, /setAdminView\(['"]settings['"]\)/);
    assert.match(adm, /onAvatarClick=/);

    const admCss = readSrc('views/mobile/MobileAdminDashboard.css');
    assert.match(admCss, /safe-area-inset-bottom/);
    assert.doesNotMatch(admCss, /#f1f5f9|#94a3b8|#64748b|#cbd5e1|#708c80/i);
    assert.doesNotMatch(admCss, /border-(left|top|right|bottom):\s*[2-9]px\s+solid/i);
  });

  it('wires htmlFor/id labels and 1rem mobile inputs in StaffSettingsView.jsx', () => {
    const settings = readSrc('staff/common/StaffSettingsView.jsx');
    assert.match(settings, /htmlFor=/);
    assert.match(settings, /fontSize:\s*['"]1rem['"]/);
  });

  it('atomically updates multi-param URL history via navigateUrlParams without redundant entries', () => {
    const origWindow = globalThis.window;
    const origPopState = globalThis.PopStateEvent;
    try {
      const historyCalls = [];
      const dispatched = [];
      const locationState = {
        href: 'https://dentzy.in/admin/dashboard?view=dentists&sub=payments&dentist=12&settingsSub=notice',
        pathname: '/admin/dashboard',
        search: '?view=dentists&sub=payments&dentist=12&settingsSub=notice',
      };
      globalThis.PopStateEvent = class MockPopStateEvent {
        constructor(type) { this.type = type; }
      };
      globalThis.window = {
        location: locationState,
        history: {
          state: { s: 1 },
          pushState(_state, _title, url) {
            historyCalls.push({ method: 'pushState', url });
            const parsed = new URL(url, 'https://dentzy.in');
            locationState.pathname = parsed.pathname;
            locationState.search = parsed.search;
            locationState.href = parsed.href;
          },
          replaceState(_state, _title, url) {
            historyCalls.push({ method: 'replaceState', url });
            const parsed = new URL(url, 'https://dentzy.in');
            locationState.pathname = parsed.pathname;
            locationState.search = parsed.search;
            locationState.href = parsed.href;
          },
        },
        dispatchEvent(evt) {
          dispatched.push(evt.type);
        },
      };

      navigateUrlParams({ view: 'dentists', sub: 'users', tab: 'pending', dentist: null, settingsSub: null });
      assert.equal(historyCalls.length, 1);
      assert.equal(historyCalls[0].method, 'pushState');
      assert.equal(historyCalls[0].url, '/admin/dashboard?view=dentists&sub=users&tab=pending');
      assert.deepEqual(dispatched, ['popstate']);

      // Unchanged URL should not push or dispatch duplicate popstate
      navigateUrlParams({ view: 'dentists', sub: 'users', tab: 'pending', dentist: null });
      assert.equal(historyCalls.length, 1);
      assert.deepEqual(dispatched, ['popstate']);

      // replace: true should use replaceState
      navigateUrlParams({ view: 'settings', sub: null, tab: null, settingsSub: 'maintenance' }, { replace: true });
      assert.equal(historyCalls.length, 2);
      assert.equal(historyCalls[1].method, 'replaceState');
      assert.equal(historyCalls[1].url, '/admin/dashboard?view=settings&settingsSub=maintenance');
      assert.deepEqual(dispatched, ['popstate', 'popstate']);
    } finally {
      globalThis.window = origWindow;
      globalThis.PopStateEvent = origPopState;
    }
  });

  it('fixes Gate 2 Critical/Important/Minor findings in MobileAdminDashboard and Staff portals', () => {
    const adm = readSrc('views/mobile/MobileAdminDashboard.jsx');
    assert.match(adm, /String\(id\) !== String\(drillDentistPayments\._id\)/);
    assert.match(adm, /p\.ownerId \?\? p\.owner\?\._id/);
    assert.match(adm, /navigateUrlParams/);
    assert.match(adm, /TICKER_MESSAGES/);
    assert.doesNotMatch(adm, /Submit STL files/i);
    assert.doesNotMatch(adm, /dentist submits/i);
    assert.match(adm, /<button type="button" onClick=\{\(\) => \{ fetchStats\(\); fetchUsers\(\); \}\}>Retry<\/button>/);
    assert.match(adm, /aria-label="Sort dentists"/);
    assert.match(adm, /htmlFor="ma-pay-amount"/);
    assert.match(adm, /id="ma-pay-amount"/);
    assert.match(adm, /htmlFor="ma-pay-cheque"/);
    assert.match(adm, /id="ma-pay-cheque"/);
    assert.match(adm, /htmlFor="ma-pay-utr"/);
    assert.match(adm, /id="ma-pay-utr"/);
    assert.match(adm, /htmlFor="ma-pay-notes"/);
    assert.match(adm, /id="ma-pay-notes"/);
    assert.match(adm, /const orderKey = o\.id \|\| o\._id \|\| o\.caseId;/);
    assert.match(adm, /const payId = p\.id \|\| p\._id;/);

    const admCss = readSrc('views/mobile/MobileAdminDashboard.css');
    assert.match(admCss, /\.ma-error-banner button[\s\S]*?min-height:\s*44px/);
    assert.match(admCss, /\.ma-error-banner button[\s\S]*?min-width:\s*44px/);
    assert.doesNotMatch(admCss, /\.ma-uc-pw|\.ma-pw-value|\.ma-pw-toggle|\.ma-action-btn|\.ma-pill/);
    assert.doesNotMatch(admCss, /rgba\(\s*0\s*,\s*0\s*,\s*0/);

    for (const file of [
      'staff/designations/DeliveryStaffDashboard.jsx',
      'staff/designations/ReceptionistStaffDashboard.jsx',
      'staff/common/ProductionStaffView.jsx',
    ]) {
      const src = readSrc(file);
      assert.match(src, /isMobile === true \?[\s\S]*?: isMobile === false \?[\s\S]*?<PortalNavbar[\s\S]*?<PortalSidebar/, `${file} must guard desktop PortalNavbar/PortalSidebar on isMobile === false`);
    }

    const rec = readSrc('staff/designations/ReceptionistStaffDashboard.jsx');
    assert.match(rec, /navigateUrlParams/);
    assert.match(rec, /lastFetchedDrillRef/);
  });
});
