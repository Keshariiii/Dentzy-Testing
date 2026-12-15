import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const readSrc = (rel) => readFileSync(join(__dirname, '../src', rel), 'utf8');

const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;

describe('MobileHome Payload, Hierarchy, Contrast & Contact Form UX', () => {
  it('swaps heavy .mp4 background videos for existing *-mobile.webp assets and adds Hero CTA', () => {
    const jsx = readSrc('views/mobile/MobileHome.jsx');
    assert.doesNotMatch(jsx, /<video\b/);
    assert.match(jsx, /\/images\/hero-mobile\.webp/);
    assert.match(jsx, /\/images\/about-mobile\.webp/);
    assert.match(jsx, /\/images\/products-mobile\.webp/);
    assert.match(jsx, /className="m-hero__cta"/);
    assert.match(jsx, /href="\/login"\s+className="m-hero__cta"/);
  });

  it('fixes brand T contrast, removes skipped h4 headings, deduplicates partner heading, and deletes dead imports/CSS', () => {
    const jsx = readSrc('views/mobile/MobileHome.jsx');
    assert.doesNotMatch(jsx, /CRAF<span className="dentzy-t">T<\/span>ED/);
    assert.doesNotMatch(jsx, /PRODUC<span[^>]*>T<\/span>S/);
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
    assert.doesNotMatch(css, /#94a3b8|#cbd5e1|#475569|#64748b/i);
    assert.doesNotMatch(css, /var\(--dz-color-text-(light|muted)/);
    assert.match(css, /\.m-hero\s*\{[^}]*min-height:\s*3[24]\dpx/);
    assert.match(css, /\.m-hero__cta\s*\{[^}]*min-height:\s*44px/);
    assert.match(css, /\.m-cta-btn\s*\{[^}]*min-height:\s*44px/);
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
    assert.match(jsx, /CONTACT_INFO/);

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
  });
});
