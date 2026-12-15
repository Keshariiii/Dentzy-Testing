import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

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
});
