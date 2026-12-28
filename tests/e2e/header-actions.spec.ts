import { test, expect, type Page } from '@playwright/test';

type Probe = { shared: unknown[]; written: string[] };

test.use({ serviceWorkers: 'block' });

/** Opens the page with a native share that resolves, or rejects with the named error. */
async function open(page: Page, outcome = '', liveFeatures: Record<string, boolean> = {}) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.route('**/api/**', (route) => route.fulfill({ json: { ok: true, status: 'offline', liveFeatures } }));
  await page.routeWebSocket('wss://api.lanyard.rest/socket', () => {});
  await page.addInitScript((name) => {
    const probe = window as unknown as Probe;
    probe.shared = [];
    probe.written = [];
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: async (data: unknown) => {
        probe.shared.push(data);
        if (name) throw new DOMException('share', name);
      },
    });
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (value: string) => { probe.written.push(value); } },
    });
  }, outcome);
  await page.goto('/');
  await expect(page.locator('#wall .room').first()).toBeVisible();
  return errors;
}

const probe = (page: Page) => page.evaluate(() => {
  const { shared, written } = window as unknown as Probe;
  return { shared: shared.length, written };
});

// Success, the visitor closing the sheet, and a second tap while it is still open.
for (const outcome of ['', 'AbortError', 'InvalidStateError']) {
  test(`share leaves the clipboard alone after ${outcome || 'a shared link'}`, async ({ page }) => {
    const errors = await open(page, outcome);
    const button = page.getByRole('button', { name: 'Share this page' });
    await button.click();
    await expect.poll(async () => (await probe(page)).shared).toBe(1);
    await page.waitForTimeout(100);
    expect((await probe(page)).written).toEqual([]);
    await expect(button).not.toHaveAttribute('data-copied');
    expect(errors).toEqual([]);
  });
}

test('share copies the canonical link when the native sheet is refused', async ({ page }) => {
  const errors = await open(page, 'NotAllowedError');
  const button = page.locator('#shareBtn');
  await button.press('Enter');
  await expect(button).toHaveAttribute('data-copied', '');
  await expect(page.locator('#said')).toHaveText('Link copied');
  await expect(button.locator('.copied')).toHaveCSS('opacity', '1');
  expect((await probe(page)).written).toEqual(['https://ta13.online/']);
  expect(errors).toEqual([]);
});

test('header actions are safe, 44px targets that fit narrow screens', async ({ page }, { project }) => {
  await open(page);
  const github = page.getByRole('link', { name: 'GitHub', exact: true });
  await expect(github).toHaveAttribute('href', 'https://github.com/TarekAboElftuoh');
  await expect(github).toHaveAttribute('target', '_blank');
  await expect(github).toHaveAttribute('rel', 'noopener noreferrer');
  for (const width of project.name === 'mobile' ? [390, 320] : [1280]) {
    await page.setViewportSize({ width, height: 800 });
    for (const selector of ['#githubHeaderLink', '#shareBtn']) {
      const box = await page.locator(selector).boundingBox();
      expect(box?.width).toBeGreaterThanOrEqual(44);
      expect(box?.height).toBeGreaterThanOrEqual(44);
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
    }
  }
});

test('share shows a hover state on a fine pointer', async ({ page }, { project }) => {
  test.skip(project.name === 'mobile', 'Touch screens have no hover.');
  await open(page);
  const edge = () => page.locator('#shareBtn').evaluate((node) => getComputedStyle(node, '::before').borderTopColor);
  const resting = await edge();
  await page.locator('#shareBtn').hover();
  await expect.poll(edge).not.toBe(resting);
});

test('the Vault can take the GitHub link off the header', async ({ page }) => {
  await open(page, '', { githubEnabled: false });
  await expect(page.locator('#githubHeaderLink')).toBeHidden();
});
