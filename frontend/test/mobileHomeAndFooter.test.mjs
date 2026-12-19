import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const readSrc = (rel) => readFileSync(join(__dirname, '../src', rel), 'utf8');

const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;

describe('MobileHome Payload, Hierarchy, Contrast & Contact Form UX', () => {
  it('renders lazy IntersectionObserver background videos with WebP posters, removes Hero login CTA, and eagerly loads signature services', () => {
    const jsx = readSrc('views/mobile/MobileHome.jsx');
    assert.match(jsx, /<video\b/);
    assert.match(jsx, /poster="\/images\/hero-mobile\.webp"/);
    assert.match(jsx, /poster="\/images\/about-mobile\.webp"/);
    assert.match(jsx, /poster="\/images\/products-mobile\.webp"/);
    assert.match(jsx, /IntersectionObserver/);
    assert.match(jsx, /HERO_MEDIA\.videoSrc/);
    assert.match(jsx, /HERO_MEDIA\.aboutVideoSrc/);
    assert.match(jsx, /HERO_MEDIA\.productsVideoSrc/);
    assert.doesNotMatch(jsx, /m-hero__cta/);
    assert.doesNotMatch(jsx, /Doctor Portal Login/);
    const servicesSection = jsx.match(/id="services"[\s\S]*?<\/section>/);
    assert.ok(servicesSection, 'Services section should exist');
    assert.doesNotMatch(servicesSection[0], /loading="lazy"/);
  });

  it('restores high-contrast dentzy-brand--light T accents, removes skipped h4 headings, deduplicates partner heading, and cleans CSS', () => {
    const jsx = readSrc('views/mobile/MobileHome.jsx');
    assert.match(jsx, /<h1[^>]*aria-label="CRAFTED WITH CARE, FOR PATIENTS WELFARE"/);
    assert.match(jsx, /<span className="m-hero__line1 dentzy-brand--light">CRAF<span className="dentzy-t">T<\/span>ED/);
    assert.match(jsx, /<h2[^>]*>Our\s*<span className="dentzy-brand--light">PRODUC<span className="dentzy-t">T<\/span>S<\/span><\/h2>/);
    assert.doesNotMatch(jsx, /CONNEC<span[^>]*>T<\/span>/);
    assert.doesNotMatch(jsx, /className="m-accent"/);
    assert.match(jsx, /<h2[^>]*>About\s*<span className="dentzy-brand--light">DEN<span className="dentzy-t">T<\/span>ZY<\/span><\/h2>/);
    assert.match(jsx, /className="m-smile-brand"[\s\S]*?<span className="dentzy-brand">DEN<span className="dentzy-t">T<\/span>ZY<\/span>/);
    assert.doesNotMatch(jsx, /<h4\b/);
    assert.match(jsx, /<h3>\{w\.title\}<\/h3>/);

    const partnerHeadingMatches = jsx.match(/Your Partner In Modern Dentistry/g) || [];
    assert.equal(partnerHeadingMatches.length, 1);

    assert.doesNotMatch(jsx, /\buseRouter\b|\buseAuth\b|\bTwentyFirstIconButton\b|\bscrollTo\b|\bdentzyLogo\b/);
    assert.equal(EMOJI_RE.test(jsx), false);

    const css = readSrc('views/mobile/MobileHome.css');
    assert.doesNotMatch(css, /font-size:\s*0\.72rem/);
    assert.doesNotMatch(css, /font-size:\s*0\.(6\d*|7\d*|8[0-6]\d*)rem/);
    assert.doesNotMatch(css, /\.m-footer\b|\.m-quick-actions\b|\.m-bottom-spacer\b/);
    assert.doesNotMatch(css, /\.m-hero__img\b|\.m-about-img\b|\.m-products-img\b/);
    assert.match(css, /\.m-hero__video\s*\{[^}]*z-index:\s*0/);
    assert.match(css, /\.m-about-video\s*\{[^}]*z-index:\s*0/);
    assert.match(css, /\.m-products-video\s*\{[^}]*z-index:\s*0/);
    assert.doesNotMatch(css, /#94a3b8|#cbd5e1|#475569|#64748b/i);
    assert.doesNotMatch(css, /var\(--dz-color-text-(light|muted)/);
    assert.match(css, /\.m-hero\s*\{[^}]*min-height:\s*(?:2[78]\dpx|clamp\(2[34]0px)/);
    assert.doesNotMatch(css, /\.m-hero__cta/);
    assert.match(css, /\.m-cta-btn\s*\{[^}]*min-height:\s*44px/);
    assert.match(css, /\.m-cta-btn:focus-visible/);
    assert.match(css, /\.m-contact-card\s*\{[^}]*#e2ece6/);
    assert.doesNotMatch(css, /\.m-contact-card\s*\{[^}]*#e2e8f0/i);
    for (const sel of ['.m-hero__line1', '.m-section-title', '.m-about-content h2', '.m-smile-content h2', '.m-products-content h2']) {
      assert.match(css, new RegExp(sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{[^}]*text-wrap:\\s*balance'));
    }
    for (const sel of ['.m-intro-text', '.m-details-card p', '.m-catalog-body p']) {
      assert.match(css, new RegExp(sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{[^}]*text-wrap:\\s*pretty'));
    }
    assert.doesNotMatch(css, /border-(left|top|right|bottom):\s*[2-9]px\s+solid/);
  });

  it('stacks Email/Phone in Contact form, wires htmlFor/id, exposes real Dentzy Vasai West info, and uses labeled Send Message button', () => {
    const jsx = readSrc('views/mobile/MobileHome.jsx');
    assert.match(jsx, /htmlFor="m-cf-name"/);
    assert.match(jsx, /id="m-cf-name"/);
    assert.match(jsx, /htmlFor="m-cf-email"/);
    assert.match(jsx, /id="m-cf-email"/);
    assert.match(jsx, /autoCapitalize="none"/);
    assert.match(jsx, /spellCheck=\{false\}/);
    assert.match(jsx, /htmlFor="m-cf-phone"/);
    assert.match(jsx, /id="m-cf-phone"/);
    assert.match(jsx, /inputMode="tel"/);
    assert.match(jsx, /htmlFor="m-cf-subject"/);
    assert.match(jsx, /id="m-cf-subject"/);
    assert.match(jsx, /htmlFor="m-cf-message"/);
    assert.match(jsx, /id="m-cf-message"/);
    assert.match(jsx, />Send Message</);
    assert.doesNotMatch(jsx, /m-contact-info-card|Reach Our Lab Desk/);

    const css = readSrc('views/mobile/MobileHome.css');
    assert.match(css, /\.m-cf-row\s*\{[^}]*grid-template-columns:\s*1fr/);
    assert.match(css, /\.m-cf-input\s*\{[^}]*font-size:\s*(1rem|16px)/);
    assert.match(css, /\.m-cf-input:focus:not\(:focus-visible\)/);
    assert.doesNotMatch(css, /\.m-cf-input:focus\s*\{[^}]*outline:\s*none/);
    assert.match(css, /\.m-cf-submit\s*\{[^}]*min-height:\s*(4[4-9]|[5-9]\d)px/);
  });

  it('replaces mobile Footer QR code with tappable WhatsApp link, keeps desktop QR, and uses 767px breakpoint + 44px touch targets', () => {
    const footerJsx = readSrc('components/Footer.jsx');
    assert.match(footerJsx, /Chat on WhatsApp/);
    assert.doesNotMatch(footerJsx, /\bMessageCircle\b/);
    assert.match(footerJsx, /dz-footer__wa-cta"[\s\S]*?<svg\b[^>]*viewBox="0 0 24 24"/);
    assert.match(footerJsx, /dz-footer__qr-desktop/);
    assert.match(footerJsx, /dz-footer__wa-cta/);
    assert.match(footerJsx, /QRCode/);
    assert.match(footerJsx, /Vasai West/);
    assert.match(footerJsx, /tel:\+919503668112/);
    assert.match(footerJsx, /mailto:support@dentzy\.in/);
    assert.equal(EMOJI_RE.test(footerJsx), false);

    const footerCss = readSrc('components/Footer.css');
    assert.match(footerCss, /max-width:\s*767px/);
    assert.doesNotMatch(footerCss, /max-width:\s*640px/);
    assert.match(footerCss, /min-height:\s*44px/);
    assert.match(footerCss, /@media\s*\(max-width:\s*767px\)[\s\S]*?\.dz-footer__qr-desktop\s*\{\s*display:\s*none;/);
    assert.match(footerCss, /@media\s*\(max-width:\s*767px\)[\s\S]*?\.dz-footer__wa-mobile\s*\{\s*display:\s*flex;/);
    assert.doesNotMatch(footerCss, /#94a3b8|#cbd5e1/i);
    assert.match(footerCss, /\.dz-footer__disclaimer-item p\s*\{[^}]*text-wrap:\s*pretty/);
  });
});
