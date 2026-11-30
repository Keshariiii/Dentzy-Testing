'use client';
// ponytail: desktop-only portal footer — Home, support email, copyright.
// Hidden on mobile (useIsMobile returns true); never renders on public pages.
import React from 'react';
import Link from 'next/link';
import { useIsMobile } from '@/hooks/useIsMobile';

export default function PortalPageFooter() {
  const isMobile = useIsMobile();

  // SSR + mobile: render nothing
  if (isMobile !== false) return null;

  return (
    <footer
      style={{
        borderTop: '1px solid var(--dz-color-border, #e2e8f0)',
        padding: 'var(--dz-space-2, 8px) var(--dz-space-6, 24px)',
        fontSize: '0.78rem',
        color: 'var(--dz-color-text-muted, #64748b)',
        flexShrink: 0,
      }}
    >
      <div
        style={{
          maxWidth: '1200px',
          margin: '0 auto',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 'var(--dz-space-3, 12px)',
        }}
      >
        <nav
          style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--dz-space-4, 16px)' }}
          aria-label="Portal footer"
        >
          <Link
            href="/"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              minHeight: '44px',
              color: 'inherit',
              textDecoration: 'none',
            }}
          >
            Home
          </Link>
          <a
            href="mailto:support@dentzy.in"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              minHeight: '44px',
              color: 'inherit',
              textDecoration: 'none',
            }}
          >
            support@dentzy.in
          </a>
        </nav>
        <span>© 2026 Dentzy by Namrata Dental Solutions</span>
      </div>
    </footer>
  );
}
