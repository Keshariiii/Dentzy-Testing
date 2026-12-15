'use client';
/**
 * MobileHeader — Sleek app-style top bar for mobile views.
 *
 * Shows Dentzy logo, screen title, and user avatar/initials badge.
 */
import { useRouter, usePathname } from 'next/navigation';
import Link from 'next/link';
import React from 'react';
import { ChevronLeft, LogIn } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
const dentzyLogo = '/dentzy-logo-v2.png';
import './MobileHeader.css';

const MobileHeader = ({ title = null, showBack = false, transparent = false, showLogin = true, onAvatarClick = null, onLogoClick = null, logoAriaLabel = 'Dentzy Overview', children = null, rightElement = null }) => {
  const { user } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const initials = user?.name
    ? user.name.split(' ').map(w => w[0]).slice(0, 2).join('').toUpperCase()
    : '?';

  const handleAvatarClick = () => {
    if (onAvatarClick) {
      onAvatarClick();
    } else {
      router.push('/dashboard');
    }
  };

  return (
    <header className={`m-header ${transparent ? 'm-header--transparent' : ''}`}>
      <div className="m-header__left">
        {showBack ? (
          <button
            type="button"
            className="m-header__back"
            onClick={() => (typeof window !== 'undefined' && window.history.length > 1 ? router.back() : router.push('/'))}
            aria-label="Go back"
            title="Go back"
          >
            <ChevronLeft size={22} />
          </button>
        ) : onLogoClick ? (
          <button
            type="button"
            onClick={onLogoClick}
            aria-label={logoAriaLabel}
            title={logoAriaLabel}
            style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', display: 'flex', alignItems: 'center', minWidth: 44, minHeight: 44 }}
          >
            <img src={dentzyLogo} alt="Dentzy" className="m-header__logo" />
          </button>
        ) : (
          <Link
            href="/"
            onClick={(e) => {
              if (pathname === '/') {
                e.preventDefault();
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }
            }}
            aria-label="Dentzy Home"
            title="Dentzy Home"
            style={{ display: 'flex', alignItems: 'center', minWidth: 44, minHeight: 44 }}
          >
            <img src={dentzyLogo} alt="Dentzy" className="m-header__logo" />
          </Link>
        )}
      </div>

      {children ? (
        <div className="m-header__center">{children}</div>
      ) : title ? (
        <span className="m-header__title">{title}</span>
      ) : null}

      <div className="m-header__right">
        {rightElement ? (
          rightElement
        ) : user ? (
          <button type="button" className="dz-avatar dz-avatar--sm" onClick={handleAvatarClick} aria-label="Profile" title="Profile" style={{ cursor: 'pointer', minWidth: 44, minHeight: 44 }}>
            {initials}
          </button>
        ) : showLogin ? (
          <button type="button" className="m-header__login-btn" onClick={() => router.push('/login')} aria-label="Login" title="Login">
            <LogIn size={20} />
          </button>
        ) : null}
      </div>
    </header>
  );
};

export default MobileHeader;
