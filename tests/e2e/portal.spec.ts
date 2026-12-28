import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import vercel from '../../vercel.json';

const csp = vercel.headers[0].headers.find(
  ({ key }) => key === 'Content-Security-Policy',
)?.value;

test.describe('ta13.online portal QA & a11y', () => {
  test.use({ serviceWorkers: 'block' });

  test.beforeEach(async ({ page }) => {
    await page.route('http://127.0.0.1:4173/', async (route) => {
      const response = await route.fetch();
      await route.fulfill({
        response,
        headers: { ...response.headers(), 'content-security-policy': csp ?? '' },
      });
    });
    // Vite preview serves static files. Supply the API contracts used by the bundle.
    await page.route('**/api/vault-data', (route) => route.fulfill({ json: { ok: true } }));
    await page.route('**/api/steam-status', (route) => route.fulfill({
      json: { ok: true, status: 'offline' },
    }));
    await page.route('**/api/track-visit', (route) => route.fulfill({ json: { ok: true } }));
    await page.route('**/api/vault-session', (route) => route.fulfill({ status: 401 }));
    await page.routeWebSocket('wss://api.lanyard.rest/socket', (socket) => {
      socket.onMessage(() => socket.send(JSON.stringify({
        op: 0,
        t: 'INIT_STATE',
        d: {
          discord_status: 'online', activities: [], listening_to_spotify: true,
          spotify: {
            song: 'Test Song', artist: 'Test Artist', track_id: 'test123',
            timestamps: { start: Date.now() - 1000, end: Date.now() + 180_000 },
          },
        },
      })));
      socket.send(JSON.stringify({ op: 1, d: { heartbeat_interval: 30_000 } }));
    });
  });

  test('loads with zero console errors, page errors, or CSP violations', async ({ page }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const cspViolations: string[] = [];

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = [msg.text(), msg.location().url].filter(Boolean).join(' ');
        if (/content security policy|csp/i.test(text)) cspViolations.push(text);
        else consoleErrors.push(text);
      }
    });
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    await page.addInitScript(() => {
      document.addEventListener('securitypolicyviolation', (e) => {
        console.error(`CSP violation: ${e.violatedDirective} -> ${e.blockedURI}`);
      });
    });

    const response = await page.goto('/');
    expect(csp).toBeTruthy();
    expect(response?.headers()['content-security-policy']).toBe(csp);
    await page.waitForSelector('#wall .room:not([data-fixed])', { timeout: 10000 });

    const bg = await page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);
    expect(bg).toBe('rgb(3, 6, 7)');

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    );
    expect(overflow, 'Horizontal overflow detected').toBe(true);

    expect(cspViolations, 'CSP violations').toEqual([]);
    expect(pageErrors, 'Uncaught page errors').toEqual([]);
    expect(consoleErrors, 'Console errors').toEqual([]);
  });

  test('passes WCAG 2.2 AA axe scan with a live Spotify track and no CSP errors', async ({ page }) => {
    const cspErrors: string[] = [];
    page.on('console', (message) => {
      if (/content security policy/i.test(message.text())) cspErrors.push(message.text());
    });
    await page.goto('/');
    await expect(page.locator('#room-spotify .door')).toHaveAccessibleName(/Test Song Test Artist/);
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(results.violations.map(({ id, impact, nodes }) => ({
      id, impact, targets: nodes.map(({ target }) => target),
    }))).toEqual([]);
    expect(cspErrors).toEqual([]);
  });
  test('preserves native OS cursor and keeps reorder bar hidden/inert when off', async ({ page }) => {
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    const bodyCursor = await page.evaluate(() => getComputedStyle(document.body).cursor);
    expect(bodyCursor).not.toBe('none');

    const hud = page.locator('#gridReorderHUD');
    await expect(hud).toBeHidden();
    await expect(hud).toHaveAttribute('hidden', '');
    await expect(hud).toHaveAttribute('inert', '');
  });

  test('renders 8 default rooms with safe hrefs, no phone digits, and working copy/share feedback', async ({ page, context, baseURL }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: baseURL });
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
    });
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    const doors = page.locator('#wall .room:not([data-fixed]) > a.door');
    await expect(doors).toHaveCount(8);

    const hrefs = await doors.evaluateAll((els) => els.map((el) => el.getAttribute('href') || ''));
    for (const href of hrefs) {
      const parsed = new URL(href);
      expect(['https:', 'mailto:']).toContain(parsed.protocol);
      expect(href).not.toMatch(/01[0125]\d{8}|201[0125]\d{8}/);
    }

    const bodyText = await page.evaluate(() => document.body.innerText);
    expect(bodyText).not.toMatch(/01[0125]\d{8}|201[0125]\d{8}/);

    const said = page.locator('#said');
    const waRoom = page.locator('#room-whatsapp');
    await page.getByRole('button', { name: 'Copy WhatsApp handle' }).click();
    await expect(waRoom).toHaveAttribute('data-copied', '');
    await expect(said).toHaveAttribute('role', 'status');
    await expect(said).toHaveText('WhatsApp handle copied');
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText()))
      .toBe('@Tarek_AboElftouh13');

    const shareBtn = page.locator('#shareBtn');
    await shareBtn.click();
    await expect(shareBtn).toHaveAttribute('data-copied', '');
    await expect(said).toHaveText('Link copied');
  });

  test('vault drawer is inert when closed and PIN dialog handles keyboard Escape', async ({ page }) => {
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    const vault = page.locator('#adminVault');
    await expect(vault).toHaveAttribute('inert', '');
    await expect(vault).toHaveAttribute('hidden', '');

    const trigger = page.locator('#statusTrigger');
    await trigger.focus();
    await page.keyboard.press('Control+Shift+V');
    const pinDialog = page.locator('#pinDialog');
    await expect(pinDialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(pinDialog).toBeHidden();
    await expect(trigger).toBeFocused();
    await expect(vault).toHaveAttribute('inert', '');
    await expect(vault).toHaveAttribute('hidden', '');
  });

  test('vault drawer stays hidden/inert on load, under RTL, and without CSS', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('ta13_is_admin', 'true'));
    await page.goto('/');
    const vault = page.locator('#adminVault');
    await expect(vault).toBeHidden();
    await expect(vault).toHaveAttribute('inert', '');
    await expect(vault).toHaveAttribute('hidden', '');
    expect(await page.evaluate(() => localStorage.getItem('ta13_is_admin'))).toBeNull();

    // RTL (e.g. browser translation) flips the inline edge; drop `hidden` to test the CSS alone.
    await vault.evaluate((el: HTMLElement) => { document.documentElement.dir = 'rtl'; el.hidden = false; });
    await expect(vault).toHaveAttribute('inert', '');
    await expect(vault).not.toBeInViewport();

    await page.route('**/assets/*.css', (route) => route.abort());
    await page.reload();
    await expect(vault).toBeHidden();
    await expect(vault).toHaveAttribute('hidden', '');
  });

  test('vault trigger needs a verified session or a successful PIN login', async ({ page }) => {
    let loginStatus = 401;
    // A 200 that does not say authenticated:true must not unlock.
    await page.route('**/api/vault-session', (route) => route.fulfill({ json: { authenticated: false } }));
    await page.route('**/api/vault-login', (route) => route.fulfill({ status: loginStatus, json: {} }));
    await page.addInitScript(() => localStorage.setItem('ta13_is_admin', 'true'));
    await page.goto('/');

    const vault = page.locator('#adminVault');
    const pinDialog = page.locator('#pinDialog');
    await page.locator('#statusTrigger').click({ clickCount: 3 });
    await expect(pinDialog).toBeVisible();
    await expect(vault).toBeHidden();

    await page.locator('#vaultPinInput').fill('0000');
    await page.locator('#pinSubmitBtn').click();
    await expect(page.locator('#pinDialogStatus')).toHaveText('Incorrect PIN. Try again.');
    await expect(vault).toBeHidden();

    loginStatus = 200;
    await page.locator('#vaultPinInput').fill('0000');
    await page.locator('#pinSubmitBtn').click();
    await expect(vault).toBeInViewport();
    await expect(vault).not.toHaveAttribute('inert', '');
    await page.locator('#vaultCloseBtn').click();
    await expect(vault).toBeHidden();
    await expect(vault).toHaveAttribute('inert', '');

    await page.route('**/api/vault-session', (route) => route.fulfill({ json: { authenticated: true } }));
    await page.keyboard.press('Control+Shift+V');
    await expect(vault).toBeInViewport();
    await expect(pinDialog).toBeHidden();
  });

  test('mobile 390x844 has >=44x44px touch targets and zero horizontal overflow', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile', 'Mobile-only layout check');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#wall .room:not([data-fixed])', { timeout: 10000 });

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    );
    expect(overflow, 'Horizontal overflow detected').toBe(true);

    const smallTargets = await page.evaluate(() => {
      const items = Array.from(document.querySelectorAll('#wall .room:not([data-fixed]) > a.door, button:not([hidden])'))
        .filter((el) => {
          if (el.closest('[inert]') || el.closest('[hidden]')) return false;
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
        });
      return items
        .map((el) => {
          const r = el.getBoundingClientRect();
          return { id: el.id || el.className, w: Math.round(r.width), h: Math.round(r.height) };
        })
        .filter((t) => t.w < 44 || t.h < 44);
    });
    expect(smallTargets, JSON.stringify(smallTargets)).toEqual([]);
  });
});
