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
