import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const readSrc = (rel) => readFileSync(join(__dirname, '../src', rel), 'utf8');

describe('Mobile Auth Flows Contrast, Touch, A11y & Polish', () => {
  it('removes duplicate .m-auth-back-btn and dead .m-captcha-* CSS, and enforces 44px touch targets, safe areas, 16px inputs, and WCAG AA palette', () => {
    const css = readSrc('views/mobile/MobileLogin.css');

    assert.equal((css.match(/\.m-auth-back-btn\s*\{/g) || []).length, 1, 'duplicate .m-auth-back-btn rule must be deleted');
    assert.match(css, /\.m-auth-back-btn[\s\S]*?width:\s*44px[\s\S]*?height:\s*44px/);
    assert.match(css, /\.m-auth-back-btn[\s\S]*?env\(safe-area-inset-top/);
    assert.match(css, /\.m-auth-back-btn[\s\S]*?background:\s*rgba\(255,\s*255,\s*255,\s*0\.94\)/);
    assert.match(css, /\.m-auth-back-btn[\s\S]*?color:\s*#1e2824/);

    assert.match(css, /\.m-auth-page[\s\S]*?env\(safe-area-inset-top/);
    assert.match(css, /\.m-auth-page[\s\S]*?84px\s*\+\s*env\(safe-area-inset-bottom/);

    assert.match(css, /\.m-pw-toggle[\s\S]*?width:\s*44px[\s\S]*?height:\s*44px/);
    assert.match(css, /\.m-auth-input-group input[\s\S]*?font-size:\s*(1rem|16px)/);
    assert.match(css, /\.m-auth-submit[\s\S]*?#1e5038[\s\S]*?#174230/);

    assert.match(css, /\.m-role-switcher[\s\S]*?#f0f5f2/);
    assert.match(css, /\.m-role-tab[\s\S]*?min-height:\s*44px[\s\S]*?#4a7060/);
    assert.match(css, /\.m-role-tab--active[\s\S]*?#1e5038/);
    assert.match(css, /\.m-auth-resend-btn[\s\S]*?min-height:\s*44px/);

    assert.doesNotMatch(css, /\.m-captcha-/);
    assert.doesNotMatch(css, /#94a3b8|#cbd5e1|#708c80|#f1f5f9|#475569/i);
  });

  it('provides accessible role tabs, synced document.title, email sanity check, labeled inputs, and guarded Google divider in MobileLogin', () => {
    const login = readSrc('views/mobile/MobileLogin.jsx');

    assert.match(login, /role="tablist"/);
    assert.match(login, /role="tab"/);
    assert.match(login, /aria-selected=/);
    assert.match(login, /role="tabpanel"/);
    assert.match(login, /aria-controls=/);

    assert.match(login, /document\.title\s*=/);
    assert.match(login, /Admin Access/);
    assert.match(login, /Staff Portal/);
    assert.match(login, /Dentist Login/);

    assert.match(login, /EMAIL_REGEX/);
    assert.match(login, /NEXT_PUBLIC_GOOGLE_CLIENT_ID/);
    assert.match(login, /htmlFor="m-login-email"/);
    assert.match(login, /id="m-login-email"/);
    assert.match(login, /htmlFor="m-login-password"/);
    assert.match(login, /id="m-login-password"/);
    assert.match(login, /autoCapitalize="none"/);
    assert.match(login, /spellCheck=\{false\}/);
    assert.doesNotMatch(login, /#94a3b8|#6b8a7a/i);
  });

  it('links logos, wires htmlFor/id, keeps a single clean Step 2 back flow, guards Google divider, and removes low-contrast copy in MobileRegister', () => {
    const reg = readSrc('views/mobile/MobileRegister.jsx');

    const logoLinks = reg.match(/<Link href="\/" className="m-auth-logo"/g) || [];
    assert.equal(logoLinks.length, 3, 'all 3 register steps should wrap .m-auth-logo in <Link href="/">');
    assert.doesNotMatch(reg, /<div className="m-auth-logo">/);

    assert.match(reg, /htmlFor="m-reg-name"/);
    assert.match(reg, /id="m-reg-name"/);
    assert.match(reg, /htmlFor="m-reg-email"/);
    assert.match(reg, /id="m-reg-email"/);
    assert.match(reg, /htmlFor="m-reg-password"/);
    assert.match(reg, /id="m-reg-password"/);
    assert.match(reg, /autoCapitalize="none"/);
    assert.match(reg, /spellCheck=\{false\}/);
    assert.match(reg, /NEXT_PUBLIC_GOOGLE_CLIENT_ID/);
    assert.match(reg, /m-auth-resend-btn/);

    assert.doesNotMatch(reg, /TwentyFirstIconButton/, 'Step 2 should not render a second competing back button');
    assert.doesNotMatch(reg, /#94a3b8|#64748b/i);
  });

  it('wires htmlFor/id, 44x44px password toggles on both password fields, and explicit Sign In Now button without forced redirect in MobileForgotPassword', () => {
    const fp = readSrc('views/mobile/MobileForgotPassword.jsx');

    assert.match(fp, /htmlFor="m-fp-email"/);
    assert.match(fp, /id="m-fp-email"/);
    assert.match(fp, /htmlFor="m-fp-password"/);
    assert.match(fp, /id="m-fp-password"/);
    assert.match(fp, /htmlFor="m-fp-confirm"/);
    assert.match(fp, /id="m-fp-confirm"/);
    assert.match(fp, /autoCapitalize="none"/);
    assert.match(fp, /spellCheck=\{false\}/);

    const pwToggles = fp.match(/className="m-pw-toggle"/g) || [];
    assert.equal(pwToggles.length, 2, 'both New Password and Confirm Password must use 44x44px .m-pw-toggle');
    assert.match(fp, /showConfirm/);
    assert.match(fp, /m-auth-resend-btn/);

    assert.doesNotMatch(fp, /setTimeout\s*\([^)]*router\.push\(['"]\/login['"]\)/, 'Step 4 must not force timed auto-redirect');
    assert.match(fp, /className="m-auth-submit"[^>]*>[\s\S]*Sign In Now/);
    assert.doesNotMatch(fp, /#94a3b8/i);
  });
});
