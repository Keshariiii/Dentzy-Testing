import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const readSrc = (rel) => readFileSync(join(__dirname, '../src', rel), 'utf8');

describe('Dentist Portal search bar placement (PC & Mobile)', () => {
  it('removes global navbar/header search and CompletedOrdersView search', () => {
    const pc = readSrc('components/DentistDashboard.jsx');
    assert.doesNotMatch(pc, /<PortalNavbar[\s\S]*?search=\{\{/);

    const mob = readSrc('views/mobile/MobileDashboard.jsx');
    assert.doesNotMatch(mob, /<MobileHeader[\s\S]*?DentzySearchBar/);

    const cov = readSrc('components/dashboard/CompletedOrdersView.jsx');
    assert.doesNotMatch(cov, /DentzySearchBar/);

    const skel = readSrc('components/SkeletonBlocks.jsx');
    assert.doesNotMatch(skel, /ud-header-search/);
  });

  it('keeps Lab Orders search and adds Payments search on both PC and Mobile Dentist', () => {
    const pc = readSrc('components/DentistDashboard.jsx');
    assert.match(pc, /const renderOrders[\s\S]*?<DentzySearchBar/);
    assert.match(pc, /const PaymentsTab[\s\S]*?<DentzySearchBar/);

    const mob = readSrc('views/mobile/MobileDashboard.jsx');
    assert.match(mob, /const renderOrders[\s\S]*?<DentzySearchBar/);
    assert.match(mob, /const renderPayments[\s\S]*?<DentzySearchBar/);
  });
});

describe('Admin PC search bar placement', () => {
  it('removes global PortalNavbar search and renders DentzySearchBar in dentists, orders, and payments', () => {
    const src = readSrc('admin/AdminDashboard.jsx');
    assert.doesNotMatch(src, /<PortalNavbar[\s\S]*?search=\{\{/);
    assert.match(src, /dentistSubView === 'payments'[\s\S]*?<DentzySearchBar/);
    assert.match(src, /dentistSubView === 'orders'[\s\S]*?<DentzySearchBar/);
    assert.match(src, /adminView === 'dentists' \?[\s\S]*?<DentzySearchBar/);
  });
});

describe('Admin Mobile search bar placement', () => {
  it('renders DentzySearchBar in mobile admin dentists, orders (drill & overview), and payments without header search', () => {
    const src = readSrc('views/mobile/MobileAdminDashboard.jsx');
    const headerMatch = src.match(/<MobileHeader[\s\S]*?\n\s*\/>/);
    assert.ok(headerMatch, 'MobileHeader should exist');
    assert.doesNotMatch(headerMatch[0], /DentzySearchBar/);

    const usersSection = src.slice(src.indexOf("dentistSubView === 'users'"), src.indexOf("dentistSubView === 'orders'"));
    const ordersSection = src.slice(src.indexOf("dentistSubView === 'orders'"), src.indexOf("dentistSubView === 'payments'"));
    const paymentsSection = src.slice(src.indexOf("dentistSubView === 'payments'"), src.indexOf("adminView === 'staff' && !staffSubView"));

    assert.match(usersSection, /<DentzySearchBar/);
    assert.doesNotMatch(usersSection, /ma-search-input/);
    assert.equal((ordersSection.match(/<DentzySearchBar/g) || []).length, 2);
    assert.match(paymentsSection, /<DentzySearchBar/);
  });
});

describe('Admin Staff Management (Members, Inventory, Attendance, Metrics) & Staff Portal', () => {
  it('renders DentzySearchBar in members, attendance, inventory, and metrics', () => {
    const src = readSrc('admin/StaffManagementView.jsx');
    const membersSection = src.slice(src.indexOf("{subView === 'members'"), src.indexOf("{subView === 'attendance'"));
    const attendanceSection = src.slice(src.indexOf("{subView === 'attendance'"), src.indexOf("{subView === 'inventory'"));
    const inventorySection = src.slice(src.indexOf("{subView === 'inventory'"), src.indexOf("{subView === 'metrics'"));
    const metricsSection = src.slice(src.indexOf("{subView === 'metrics'"), src.indexOf('CREATE STAFF MODAL'));

    assert.ok(membersSection.length > 0 && attendanceSection.length > 0 && inventorySection.length > 0 && metricsSection.length > 0);
    assert.match(membersSection, /<DentzySearchBar/);
    assert.match(attendanceSection, /<DentzySearchBar/);
    assert.match(inventorySection, /<DentzySearchBar/);
    assert.match(metricsSection, /<DentzySearchBar/);

    const designationGroupsBlock = src.slice(src.indexOf('const designationGroups = useMemo'), src.indexOf('/* ── Shared Styles'));
    assert.match(designationGroupsBlock, /staffSearch/);
  });

  it('keeps Staff Portal dashboards untouched (no navbar search)', () => {
    for (const file of [
      'staff/designations/ReceptionistStaffDashboard.jsx',
      'staff/designations/DeliveryStaffDashboard.jsx',
      'staff/common/ProductionStaffView.jsx',
    ]) {
      const src = readSrc(file);
      assert.doesNotMatch(src, /<PortalNavbar[\s\S]*?search=\{\{/);
      assert.match(src, /<DentzySearchBar/);
    }
  });
});
