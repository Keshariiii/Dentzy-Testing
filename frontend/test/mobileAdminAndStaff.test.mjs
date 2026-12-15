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

  it('wraps SubViewHeader and DentzySearchBar inside <main className="...ma-main..."> across Dentists and Staff subviews for unified scrolling', () => {
    const adm = readSrc('views/mobile/MobileAdminDashboard.jsx');
    const sliceBetween = (src, startMarker, endMarker) => {
      const start = src.indexOf(startMarker);
      assert.notEqual(start, -1, `Expected marker not found: ${startMarker}`);
      const end = src.indexOf(endMarker, start + startMarker.length);
      assert.ok(end > start, `Expected end marker after start: ${endMarker}`);
      return src.slice(start, end);
    };

    const assertUnifiedScroll = (section, name, expectedMainCount = 1) => {
      const mainTagRe = /<main\b[^>]*className=[^>]*\bma-main\b[^>]*>/g;
      const mainMatches = [...section.matchAll(mainTagRe)];
      assert.equal(mainMatches.length, expectedMainCount, `${name} should have ${expectedMainCount} unified ma-main container(s)`);

      const mainBlocks = section.match(/<main\b[^>]*className=[^>]*\bma-main\b[^>]*>[\s\S]*?<\/main>/g) || [];
      assert.equal(mainBlocks.length, expectedMainCount, `${name} ma-main block(s) should close cleanly`);

      const firstMainIdx = mainMatches[0].index;
      const firstHeaderIdx = section.indexOf('<SubViewHeader');
      const firstSearchIdx = section.indexOf('<DentzySearchBar');
      assert.notEqual(firstHeaderIdx, -1, `${name} missing <SubViewHeader`);
      assert.ok(firstMainIdx < firstHeaderIdx, `${name}: <main ...ma-main> must appear before <SubViewHeader`);
      if (firstSearchIdx !== -1) {
        assert.ok(firstMainIdx < firstSearchIdx, `${name}: <main ...ma-main> must appear before <DentzySearchBar`);
      }

      const joinedBlocks = mainBlocks.join('\n');
      assert.equal(
        (joinedBlocks.match(/<SubViewHeader/g) || []).length,
        (section.match(/<SubViewHeader/g) || []).length,
        `${name}: every <SubViewHeader must sit inside <main ...ma-main>`
      );
      assert.equal(
        (joinedBlocks.match(/<DentzySearchBar/g) || []).length,
        (section.match(/<DentzySearchBar/g) || []).length,
        `${name}: every <DentzySearchBar must sit inside <main ...ma-main>`
      );
    };

    const usersSection = sliceBetween(adm, "dentistSubView === 'users'", "dentistSubView === 'orders'");
    assertUnifiedScroll(usersSection, 'Dentists -> Users', 1);

    const ordersSection = sliceBetween(adm, "dentistSubView === 'orders'", "dentistSubView === 'payments'");
    assertUnifiedScroll(ordersSection, 'Dentists -> Orders (drill & overview)', 2);

    const paymentsSection = sliceBetween(adm, "dentistSubView === 'payments'", "adminView === 'staff' && !staffSubView");
    assertUnifiedScroll(paymentsSection, 'Dentists -> Payments', 1);
    const payCloseMainIdx = paymentsSection.lastIndexOf('</main>');
    const batchBarIdx = paymentsSection.indexOf('<BatchFloatingBar');
    assert.ok(batchBarIdx > payCloseMainIdx, 'Dentists -> Payments: BatchFloatingBar must stay fixed outside </main>');

    const staffSubSection = sliceBetween(adm, "adminView === 'staff' && staffSubView", "adminView === 'settings' && !settingsSubView");
    assertUnifiedScroll(staffSubSection, 'Staff -> SubView', 1);
  });

  it('removes All Dentists dropdown from Payments SubViewHeader and uses slim 38px mobile DentzySearchBar', () => {
    const adm = readSrc('views/mobile/MobileAdminDashboard.jsx');
    assert.doesNotMatch(adm, /ma-dentist-filter-select/);
    assert.doesNotMatch(adm, /All Dentists/);

    for (const rel of [
      'views/mobile/MobileAdminDashboard.jsx',
      'views/mobile/MobileDashboard.jsx',
      'staff/common/ProductionStaffView.jsx',
    ]) {
      const src = readSrc(rel);
      const searchBars = src.match(/<DentzySearchBar[\s\S]*?\/>/g) || [];
      assert.ok(searchBars.length > 0, `${rel} should render DentzySearchBar`);
      for (const bar of searchBars) {
        assert.doesNotMatch(bar, /minHeight:\s*['"]44px['"]/, `${rel} should not inflate DentzySearchBar with inline minHeight: 44px`);
      }
    }

    const searchCss = readSrc('components/common/DentzySearchBar.css');
    assert.match(searchCss, /@media\s*\(max-width:\s*767px\)[\s\S]*?\.dz-search-bar\s*\{[^}]*height:\s*38px/);
    assert.match(searchCss, /@media\s*\(max-width:\s*767px\)[\s\S]*?\.dz-search-bar\s+\.dz-search-input\s*\{[^}]*min-height:\s*0/);
  });

  it('keeps sticky header flush with ma-main scroll container (no header gap)', () => {
    const adminCss = readSrc('views/mobile/MobileAdminDashboard.css');
    assert.doesNotMatch(adminCss, /\.ma-shell\s*>\s*\.m-header\s*\{[^}]*margin-bottom/);
    assert.match(adminCss, /\.ma-main\s*\{[^}]*padding:\s*16px\s+16px/);

    const adm = readSrc('views/mobile/MobileAdminDashboard.jsx');
    assert.doesNotMatch(adm, /<main className="ma-main" style=\{\{ paddingTop:/);
  });

  it('unifies Staff management inside common BaseModal with executive hierarchy and self-delete guards', () => {
    const staffSrc = readSrc('admin/StaffManagementView.jsx');
    assert.doesNotMatch(staffSrc, /staff-member-actions-modal/);
    assert.doesNotMatch(staffSrc, /staff-attendance-actions-modal/);
    assert.match(staffSrc, /AdminAuthContext/);
    assert.match(staffSrc, /isExecutiveRole/);
    assert.match(staffSrc, /canManageStaff/);
    assert.match(staffSrc, /isSelfStaff/);
    assert.match(staffSrc, /assignableDesignations/);
    assert.match(staffSrc, /color:\s*'#b91c1c'/);
    assert.match(staffSrc, /onClick=\{isMobileView \? \(\) => openEditModal\(s\) : undefined\}/);
  });
});
