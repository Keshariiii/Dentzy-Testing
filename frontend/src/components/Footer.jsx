'use client';
/**
 * Footer — 4-column dark theme footer for Dentzy.
 *
 * Columns: Quick Links | Contact Us | WhatsApp (QR on desktop, direct CTA on mobile) | Disclaimer
 * Bottom bar with copyright.
 */
import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { QRCode } from 'react-qrcode-logo';
import { MapPin, Phone, Mail, Clock, AlertTriangle, Info, ShieldAlert } from 'lucide-react';

import './Footer.css';

const QUICK_LINKS = [
  { label: 'Home',            href: '/#home' },
  { label: 'About Us',        href: '/#about' },
  { label: 'Products',        href: '/#products' },
  { label: 'Services',        href: '/#services' },
  { label: 'Contact Us',      href: '/#contact' },
  { label: 'Login',           href: '/login' },
  { label: 'Register',        href: '/register' },
  { label: 'Forgot Password', href: '/forgot-password' },
];

const DISCLAIMERS = [
  {
    icon: AlertTriangle,
    text: 'In case of any unforeseen circumstances beyond control, expected delivery times may be adjusted without prior notice.',
  },
  {
    icon: Info,
    text: 'Registration on Dentzy does not guarantee exclusive partnership. Order processing is subject to the individual laboratory\'s operational capacity.',
  },
  {
    icon: ShieldAlert,
    text: 'Dentzy is a B2B practice management application. No responsibility is assumed by the platform for the clinical outcome of the dental products manufactured.',
  },
];

const WHATSAPP_LINK = 'https://wa.me/919503668112';

/* ── Component ───────────────────────────────────────────────── */
const Footer = ({ whatsappLink = WHATSAPP_LINK }) => {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const handleLinkClick = (e, href) => {
    if (href.startsWith('/#')) {
      const id = href.replace('/#', '');
      if (id === 'home') {
        e.preventDefault();
        window.scrollTo({ top: 0, behavior: 'smooth' });
        window.history.pushState(null, '', '/');
        return;
      }
      const el = document.getElementById(id);
      if (el) {
        e.preventDefault();
        const headerEl = document.querySelector('.m-header') || document.querySelector('.header');
        const headerH = headerEl ? headerEl.offsetHeight : 64;
        const top = el.getBoundingClientRect().top + window.scrollY - headerH;
        window.scrollTo({ top, behavior: 'smooth' });
        window.history.pushState(null, '', href);
      }
    }
  };

  return (
    <footer className="dz-footer">
      <div className="dz-footer__inner">
        {/* ═══ Column 1: Quick Links ═══ */}
        <div className="dz-footer__col dz-footer__links">
          <h3 className="dz-footer__heading">
            <span>QUICK LINKS</span>
            <span className="dz-footer__heading-line" />
          </h3>

          <ul className="dz-footer__links-list">
            {QUICK_LINKS.map(({ label, href }) => (
              <li key={href}>
                <Link href={href} className="dz-footer__link" onClick={(e) => handleLinkClick(e, href)}>
                  {label}
                </Link>
              </li>
            ))}
          </ul>
        </div>

        {/* ═══ Column 2: Contact Us ═══ */}
        <div className="dz-footer__col dz-footer__contact">
          <h3 className="dz-footer__heading">
            <span>CONTACT US</span>
            <span className="dz-footer__heading-line" />
          </h3>

          <ul className="dz-footer__contact-list">
            <li>
              <MapPin size={16} className="dz-footer__contact-icon" aria-hidden="true" />
              <div>
                <span className="dz-footer__contact-primary">Namrata Dental Solutions</span>
                <span className="dz-footer__contact-secondary">Dindayal Nagar, Vasai West - 401202, Maharashtra, India</span>
              </div>
            </li>
            <li>
              <Phone size={16} className="dz-footer__contact-icon" aria-hidden="true" />
              <a href="tel:+919503668112" className="dz-footer__contact-primary dz-footer__contact-link">+91 95036 68112</a>
            </li>
            <li>
              <Mail size={16} className="dz-footer__contact-icon" aria-hidden="true" />
              <a href="mailto:support@dentzy.in" className="dz-footer__contact-primary dz-footer__contact-link">support@dentzy.in</a>
            </li>
            <li>
              <Clock size={16} className="dz-footer__contact-icon" aria-hidden="true" />
              <div>
                <span className="dz-footer__contact-primary">Mon – Sat | 9:00 AM – 7:00 PM</span>
                <span className="dz-footer__contact-secondary">(Order related query)</span>
              </div>
            </li>
          </ul>
        </div>

        {/* ═══ Column 3: WhatsApp (Desktop QR + Mobile CTA) ═══ */}
        <div className="dz-footer__col dz-footer__qr">
          <h3 className="dz-footer__heading">
            <span>WHATSAPP</span>
            <span className="dz-footer__heading-line" />
          </h3>

          <div className="dz-footer__qr-container dz-footer__qr-desktop">
            <div className="dz-footer__qr-box">
              {mounted ? (
                <QRCode
                  value={whatsappLink}
                  size={136}
                  bgColor="#ffffff"
                  fgColor="#3A5A40"
                  qrStyle="dots"
                  eyeRadius={[
                    [8, 8, 0, 8],
                    [8, 8, 8, 0],
                    [8, 0, 8, 8],
                  ]}
                  eyeColor={[
                    { outer: '#2d4a34', inner: '#588157' },
                    { outer: '#2d4a34', inner: '#588157' },
                    { outer: '#2d4a34', inner: '#588157' },
                  ]}
                  logoImage="/dentzy-icon.png"
                  logoWidth={32}
                  logoHeight={32}
                  logoOpacity={1}
                  removeQrCodeBehindLogo={true}
                  logoPadding={3}
                  logoPaddingStyle="circle"
                  ecLevel="H"
                />
              ) : (
                <div style={{ width: 136, height: 136, background: '#ffffff', borderRadius: 8 }} />
              )}
            </div>
            <div className="dz-footer__qr-label">
              Scan for Quick Access
            </div>
          </div>

          <div className="dz-footer__wa-mobile">
            <a
              href={whatsappLink}
              target="_blank"
              rel="noopener noreferrer"
              className="dz-footer__wa-cta"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38c1.45.79 3.08 1.21 4.74 1.21 5.46 0 9.91-4.45 9.91-9.91C21.95 6.45 17.5 2 12.04 2zm5.82 14.01c-.25.7-1.44 1.34-2 1.42-.51.08-1.15.11-1.85-.12-.43-.14-.98-.32-1.69-.63-2.98-1.29-4.92-4.29-5.07-4.49-.15-.2-1.21-1.61-1.21-3.07 0-1.46.76-2.18 1.03-2.48.27-.3.59-.38.79-.38.2 0 .4 0 .57.01.18.01.43-.07.67.51.25.6.85 2.07.92 2.22.07.15.12.33.02.53-.1.2-.15.33-.3.51-.15.18-.32.4-.45.54-.15.15-.31.31-.13.62.18.3.8 1.32 1.72 2.14 1.18 1.05 2.18 1.38 2.48 1.53.3.15.48.13.66-.08.18-.2.76-.88.96-1.19.2-.3.4-.25.67-.15.27.1 1.74.82 2.04.97.3.15.5.22.57.34.07.12.07.7-.18 1.4z" />
              </svg>
              <span>Chat on WhatsApp</span>
            </a>
            <p className="dz-footer__wa-note">Quick order updates &amp; digital scan desk</p>
          </div>
        </div>

        {/* ═══ Column 4: Disclaimer ═══ */}
        <div className="dz-footer__col dz-footer__disclaimer">
          <h3 className="dz-footer__heading">
            <span>DISCLAIMER</span>
            <span className="dz-footer__heading-line" />
          </h3>

          <ul className="dz-footer__disclaimer-list">
            {DISCLAIMERS.map(({ icon: Icon, text }, i) => (
              <li key={i} className="dz-footer__disclaimer-item">
                <Icon size={15} className="dz-footer__disclaimer-icon" aria-hidden="true" />
                <p>{text}</p>
              </li>
            ))}
          </ul>
        </div>
      </div>

      {/* ═══ Bottom Bar ═══ */}
      <div className="dz-footer__bottom">
        <p className="dz-footer__copyright">
          © 2026{' '}
          <span className="dz-footer__copyright-highlight">
            Dentzy by Namrata Dental Solutions
          </span>
          . All Rights Reserved.
        </p>
      </div>
    </footer>
  );
};

export default Footer;
