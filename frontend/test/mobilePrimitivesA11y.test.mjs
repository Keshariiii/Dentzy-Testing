import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const readSrc = (rel) => readFileSync(join(__dirname, '../src', rel), 'utf8');

describe('Primitives, Forms, Modals & Domain Components Mobile Hardening', () => {
  it('enforces >=16px inputs and >=44px mobile controls in Tailwind UI primitives', () => {
    assert.match(readSrc('components/ui/input.tsx'), /text-base|text-\[16px\]/);
    assert.match(readSrc('components/ui/textarea.tsx'), /text-base|text-\[16px\]/);
    assert.match(readSrc('components/ui/button.tsx'), /min-h-\[44px\]|h-11/);
    const iconBtn = readSrc('components/ui/twentyfirst-icon-button.jsx');
    assert.match(iconBtn, /matchMedia\(['"]\(max-width:\s*767px\)['"]\)/);
    assert.match(iconBtn, /Math\.max\([^,]+,\s*44\)/);
  });

  it('sizes GoogleSignInButton responsively instead of hardcoded width: 380', () => {
    const gsi = readSrc('components/ui/GoogleSignInButton.jsx');
    assert.doesNotMatch(gsi, /width:\s*380\b/);
    assert.match(gsi, /ResizeObserver|clientWidth|offsetWidth/);
  });

  it('handles multi-char SMS autofill in TwentyFirstOtpBox without maxLength=1 truncation or Unidentified Backspace focus-jump on non-empty box', () => {
    const otp = readSrc('components/ui/twentyfirst-otp-box.jsx');
    assert.doesNotMatch(otp, /maxLength=\{1\}/);
    assert.doesNotMatch(otp, /lastKeyRef\.current\s*===\s*['"]Unidentified['"][\s\S]*?focusInput\(index\s*-\s*1\)/);
  });

  it('restores focus / traps Tab in BaseModal without hijacking descendant portals, avoids double safe-area/slate hexes, and removes global Enter delete hazard from ConfirmDialog', () => {
    const modal = readSrc('components/ui/BaseModal.jsx');
    assert.match(modal, /previousFocus|lastFocused/);
    assert.match(modal, /containerRef\.current\.contains\(e\.target\)/);
    assert.match(modal, /key === 'Tab'[\s\S]*?e\.stopPropagation\(\)/);
    assert.match(modal, /focusables\.length === 0[\s\S]*?container\.focus/);
    const modalCss = readSrc('components/ui/BaseModal.css');
    assert.match(modalCss, /@media\s*\(max-width:\s*767px\)/);
    assert.match(modalCss, /env\(safe-area-inset-top/);
    assert.match(modalCss, /@media\s*\(max-width:\s*767px\)[\s\S]*?\.dz-modal-close-btn[\s\S]*?44px/);
    assert.doesNotMatch(modalCss, /#94a3b8|#cbd5e1|#64748b/i);
    assert.doesNotMatch(modalCss, /\.dz-modal-container,\s*\.dz-modal-mobile-sheet\s*\{[^}]*padding-bottom:\s*env\(safe-area-inset-bottom/);
    assert.match(modalCss, /\.dz-modal-mobile-sheet:not\(:has\(\.dz-modal-footer\)\)[\s\S]*?padding-bottom:\s*env\(safe-area-inset-bottom/);
    assert.match(modalCss, /\.dz-modal-mobile-sheet\s+\.dz-modal-footer[\s\S]*?padding-bottom:\s*calc\([^)]*env\(safe-area-inset-bottom/);
    const cd = readSrc('components/ConfirmDialog.jsx');
    assert.doesNotMatch(cd, /window\.addEventListener\('keydown'/);
  });

  it('gives DentzyRowCard Space key support and non-truncating mobile subtitles', () => {
    const cardJsx = readSrc('components/common/DentzyCard.jsx');
    assert.match(cardJsx, /e\.key === ' '/);
    const cardCss = readSrc('components/common/DentzyCard.css');
    assert.match(cardCss, /@media\s*\(max-width:\s*767px\)[\s\S]*?\.dz-row-card__sub[\s\S]*?white-space:\s*normal/);
  });

  it('adds mobile card support, shared desktop/mobile footer, and accessible contrast to DentzyDataTable', () => {
    const tableJsx = readSrc('components/common/DentzyChartTable.jsx');
    assert.match(tableJsx, /renderMobileCard/);
    assert.doesNotMatch(tableJsx, /!hasMobileCards\s*&&\s*footer/);
    assert.equal(tableJsx.match(/\{footer\}/g)?.length, 1);
    const tableCss = readSrc('components/common/DentzyChartTable.css');
    assert.match(tableCss, /@media\s*\(max-width:\s*767px\)/);
    assert.doesNotMatch(tableCss, /\.dz-stage-dot--numbered\s*\{[^}]*color:\s*#6b8a7a/i);
  });

  it('preserves :focus-visible rings, AA contrast, and 16px/44px mobile rules in DentzySearchBar and TwentyFirstIconButton', () => {
    const searchCss = readSrc('components/common/DentzySearchBar.css');
    assert.doesNotMatch(searchCss, /\.dz-search-bar:focus-within\s*\{[^}]*outline:\s*none\s*!important/i);
    assert.doesNotMatch(searchCss, /\.dz-search-clear\s*\{[^}]*outline:\s*none\s*!important/i);
    assert.doesNotMatch(searchCss, /#8fa398|#9cb0a5/i);
    assert.match(searchCss, /@media\s*\(max-width:\s*767px\)[\s\S]*?\.dz-search-input[\s\S]*?font-size:\s*1rem/);
    assert.match(searchCss, /@media\s*\(max-width:\s*767px\)[\s\S]*?\.dz-search-clear[\s\S]*?min-width:\s*44px[\s\S]*?min-height:\s*44px/);
    const iconBtn = readSrc('components/ui/twentyfirst-icon-button.jsx');
    assert.doesNotMatch(iconBtn, /outline:\s*['"]none['"]/);
  });

  it('enlarges ToothChart buttons to >=44px at 767px breakpoint and offsets BatchFloatingBar above bottom nav', () => {
    const tcCss = readSrc('components/common/ToothChart.css');
    assert.match(tcCss, /max-width:\s*767px/);
    assert.doesNotMatch(tcCss, /max-width:\s*600px/);
    assert.match(tcCss, /min-height:\s*44px/);
    const bsf = readSrc('components/common/BatchSettlementFlow.jsx');
    assert.match(bsf, /env\(safe-area-inset-bottom/);
  });

  it('makes StatCardSkeleton responsive, fixes AdminShellSkeleton .ma-header, and tunes route loading padding', () => {
    const skel = readSrc('components/Skeleton.jsx');
    assert.doesNotMatch(skel, /repeat\(\$\{Math\.min\(count,\s*4\)\},\s*1fr\)/);
    const blocks = readSrc('components/SkeletonBlocks.jsx');
    assert.doesNotMatch(blocks, /className="ma-header"/);
    assert.match(blocks, /className="m-header"/);
    assert.doesNotMatch(blocks, /m-header__center/);
    for (const rel of ['app/dashboard/loading.jsx', 'app/admin/dashboard/loading.jsx', 'app/staff/dashboard/loading.jsx']) {
      assert.match(readSrc(rel), /16px/);
    }
  });

  it('aligns TwentyFirstNavCard and TwentyFirstSegmentedTabs to Dentzy forest/charcoal contrast tokens, dz-no-scrollbar, and 44px floor', () => {
    const navCard = readSrc('components/ui/twentyfirst-nav-card.jsx');
    assert.doesNotMatch(navCard, /text-\[#708c80\]|text-\[#aab\]|text-\[0\.76rem\]/);
    assert.match(navCard, /#1e2824|#1a3028/);
    assert.match(navCard, /#4a7060/);
    const segTabs = readSrc('components/ui/twentyfirst-segmented-tabs.jsx');
    assert.match(segTabs, /min-h-\[44px\]|44px/);
    assert.doesNotMatch(segTabs, /\bscrollbar-none\b/);
    assert.match(segTabs, /\bdz-no-scrollbar\b/);
  });
});
