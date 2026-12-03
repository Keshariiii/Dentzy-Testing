import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const readSrc = (rel) => readFileSync(join(__dirname, '../src', rel), 'utf8');
const sliceBetween = (src, startMarker, endMarker) => {
  const start = src.indexOf(startMarker);
  assert.notEqual(start, -1, `Expected marker not found: ${startMarker}`);
  const end = endMarker ? src.indexOf(endMarker, start + startMarker.length) : src.length;
  assert.ok(end > start, `Expected end marker after start: ${endMarker}`);
  return src.slice(start, end);
};

describe('Dentist Portal search bar placement (PC & Mobile)', () => {
  it('removes global navbar/header search and CompletedOrdersView search', () => {
    const pc = readSrc('components/DentistDashboard.jsx');
    const pcNavbar = sliceBetween(pc, '<PortalNavbar', '<PortalSidebar');
    assert.doesNotMatch(pcNavbar, /search=\{\{|<DentzySearchBar/);

    const mob = readSrc('views/mobile/MobileDashboard.jsx');
    const mobHeader = sliceBetween(mob, '<MobileHeader', '<main className="m-dash-main">');
    assert.doesNotMatch(mobHeader, /DentzySearchBar|search=\{\{/);

    const cov = readSrc('components/dashboard/CompletedOrdersView.jsx');
    assert.doesNotMatch(cov, /DentzySearchBar/);

    const skel = readSrc('components/SkeletonBlocks.jsx');
    assert.doesNotMatch(skel, /ud-header-search|m-header__center/);
  });

  it('keeps Lab Orders search, adds Payments search, gates order search on activeTab, and leaves Profile search-free', () => {
    const pc = readSrc('components/DentistDashboard.jsx');
    const pcFetchOrders = sliceBetween(pc, 'const fetchOrders = useCallback', 'const fetchPayments = useCallback');
    assert.match(pcFetchOrders, /activeTab === 'orders' && search/);

    const pcOrders = sliceBetween(pc, 'const renderOrders = () =>', 'const renderContent = () =>');
    assert.match(pcOrders, /<DentzySearchBar/);

    const pcPayments = sliceBetween(pc, 'const PaymentsTab =', null);
    assert.match(pcPayments, /<DentzySearchBar/);

    const pcProfile = sliceBetween(pc, "if (activeTab === 'profile'", "if (activeTab === 'payments')");
    assert.doesNotMatch(pcProfile, /<DentzySearchBar/);

    const mob = readSrc('views/mobile/MobileDashboard.jsx');
    const mobFetchOrders = sliceBetween(mob, 'const fetchOrders = useCallback', 'const fetchPayments = useCallback');
    assert.match(mobFetchOrders, /activeTab === 'orders' && search/);

    const mobOrders = sliceBetween(mob, 'const renderOrders = () =>', 'const renderPayments = () =>');
    assert.match(mobOrders, /<DentzySearchBar/);

    const mobPayments = sliceBetween(mob, 'const renderPayments = () =>', 'const renderContent = () =>');
    assert.match(mobPayments, /<DentzySearchBar/);

    const mobProfile = sliceBetween(mob, "case 'profile':", 'default:');
    assert.doesNotMatch(mobProfile, /<DentzySearchBar/);
  });
});

describe('Admin PC search bar placement', () => {
  it('removes global PortalNavbar search, renders DentzySearchBar in dentists/orders/payments, and leaves settings search-free', () => {
    const src = readSrc('admin/AdminDashboard.jsx');
    const navbar = sliceBetween(src, '<PortalNavbar', '<PortalSidebar');
    assert.doesNotMatch(navbar, /search=\{\{|<DentzySearchBar/);

    const paymentsSection = sliceBetween(
      src,
      "adminView === 'dentists' && dentistSubView === 'payments'",
      "adminView === 'dentists' && dentistSubView === 'orders'"
    );
    assert.match(paymentsSection, /<DentzySearchBar/);

    const ordersSection = sliceBetween(
      src,
      "adminView === 'dentists' && dentistSubView === 'orders'",
      ") : adminView === 'dentists' ? ("
    );
    assert.match(ordersSection, /<DentzySearchBar/);

    const dentistsSection = sliceBetween(
      src,
      ") : adminView === 'dentists' ? (",
      ") : adminView === 'staff' ? ("
    );
    assert.match(dentistsSection, /<DentzySearchBar/);

    const settingsSection = sliceBetween(src, ") : adminView === 'settings' ? (", '</main>');
    assert.doesNotMatch(settingsSection, /<DentzySearchBar/);
  });
});

describe('Admin Mobile search bar placement', () => {
  it('renders DentzySearchBar in mobile admin dentists, orders (drill & overview), and payments without header or settings search', () => {
    const src = readSrc('views/mobile/MobileAdminDashboard.jsx');
    const headerMatch = src.match(/<MobileHeader[\s\S]*?\n\s*\/>/);
    assert.ok(headerMatch, 'MobileHeader should exist');
    assert.doesNotMatch(headerMatch[0], /DentzySearchBar/);

    const usersSection = sliceBetween(src, "dentistSubView === 'users'", "dentistSubView === 'orders'");
    const ordersSection = sliceBetween(src, "dentistSubView === 'orders'", "dentistSubView === 'payments'");
    const paymentsSection = sliceBetween(src, "dentistSubView === 'payments'", "adminView === 'staff' && !staffSubView");
    const settingsSection = sliceBetween(src, "{adminView === 'settings' && !settingsSubView", '<TwentyFirstBottomNav');

    assert.match(usersSection, /<DentzySearchBar/);
    assert.doesNotMatch(usersSection, /ma-search-input/);
    assert.equal((ordersSection.match(/<DentzySearchBar/g) || []).length, 2);
    assert.match(paymentsSection, /<DentzySearchBar/);
    assert.doesNotMatch(settingsSection, /<DentzySearchBar/);
  });
});

describe('Admin Staff Management (Members, Inventory, Attendance, Metrics) & Staff Portal', () => {
  it('renders DentzySearchBar in members, attendance, inventory, and metrics', () => {
    const src = readSrc('admin/StaffManagementView.jsx');
    const membersSection = sliceBetween(src, "{subView === 'members'", "{subView === 'attendance'");
    const attendanceSection = sliceBetween(src, "{subView === 'attendance'", "{subView === 'inventory'");
    const inventorySection = sliceBetween(src, "{subView === 'inventory'", "{subView === 'metrics'");
    const metricsSection = sliceBetween(src, "{subView === 'metrics'", 'CREATE STAFF MODAL');

    assert.match(membersSection, /<DentzySearchBar/);
    assert.match(attendanceSection, /<DentzySearchBar/);
    assert.match(inventorySection, /<DentzySearchBar/);
    assert.match(metricsSection, /<DentzySearchBar/);

    const designationGroupsBlock = sliceBetween(src, 'const designationGroups = useMemo', '/* ── Shared Styles');
    assert.match(designationGroupsBlock, /staffSearch/);
  });

  it('keeps Staff Portal dashboards and StaffSettingsView untouched (no navbar search)', () => {
    for (const file of [
      'staff/designations/ReceptionistStaffDashboard.jsx',
      'staff/designations/DeliveryStaffDashboard.jsx',
      'staff/common/ProductionStaffView.jsx',
    ]) {
      const src = readSrc(file);
      const navbar = sliceBetween(src, '<PortalNavbar', '<PortalSidebar');
      assert.doesNotMatch(navbar, /search=\{\{|<DentzySearchBar/);
      assert.match(src, /<DentzySearchBar/);
    }

    const staffSettings = readSrc('staff/common/StaffSettingsView.jsx');
    assert.doesNotMatch(staffSettings, /<DentzySearchBar/);
    assert.doesNotMatch(staffSettings, /<PortalNavbar/);
  });
});
