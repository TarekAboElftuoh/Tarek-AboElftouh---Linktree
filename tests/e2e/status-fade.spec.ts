import { test, expect, type Page } from '@playwright/test';

type Faded = { faded: string[] };
const VAULT = { ok: true, links: [], bioQuote: '' };

async function open(page: Page, context: import('@playwright/test').BrowserContext) {
  let steam: { status: string; game: string | null } = { status: 'online', game: null };
  let polls = 0;
  await context.route('**/api/**', (route) => {
    const { pathname } = new URL(route.request().url());
    if (!pathname.endsWith('/steam-status')) return route.fulfill({ json: VAULT });
    polls++;
    return route.fulfill({ json: { ok: true, ...steam, source: 'push', updatedAt: new Date().toISOString() } });
  });
  await page.routeWebSocket('wss://api.lanyard.rest/socket', (socket) => {
    socket.send(JSON.stringify({ op: 0, t: 'INIT_STATE', d: { discord_status: 'offline', activities: [] } }));
  });
  await page.addInitScript(() => {
    const seen = window as unknown as Faded;
    seen.faded = [];
    document.addEventListener('transitionrun', (event) => {
      const { className } = event.target as HTMLElement;
      if (event.propertyName === 'opacity' && /^(word|doing|live-words)$/.test(className)) seen.faded.push(className);
    }, true);
  });
  await page.goto('/');
  await expect(page.locator('#room-steam .word')).toHaveText('Online');
  await expect(page.locator('#room-discord .word')).toHaveText('Offline');
  return {
    faded: () => page.evaluate(() => (window as unknown as Faded).faded.splice(0).sort()),
    set: async (next: typeof steam) => {
      steam = next;
      const before = polls;
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await expect.poll(() => polls).toBeGreaterThan(before);
      await page.waitForTimeout(300);
    },
  };
}

test('status words fade only when they really change', async ({ page, context }, { project }) => {
  const live = project.name === 'mobile' ? ['live-words'] : [];
  const { faded, set } = await open(page, context);
  const word = page.locator('#room-steam .word');
  await page.waitForTimeout(300);
  expect(await faded()).toEqual([]);
  await expect(word).toHaveCSS('transition-duration', '0.18s, 0.18s');

  await set({ status: 'online', game: null });
  expect(await faded()).toEqual([]);

  await set({ status: 'in-game', game: 'Portal' });
  await expect(page.locator('#room-steam .doing')).toHaveText('Portal');
  expect(await faded()).toEqual(['doing', ...live, 'word']);

  // Another game: "In game" stays put and only the title fades.
  await set({ status: 'in-game', game: 'Hades' });
  await expect(page.locator('#room-steam .doing')).toHaveText('Hades');
  expect(await faded()).toEqual(['doing', ...live]);
  await expect(word).toHaveCSS('opacity', '1');
});

test('status words swap at once when reduced motion is asked for', async ({ page, context }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const { faded, set } = await open(page, context);
  await set({ status: 'in-game', game: 'Portal' });
  await expect(page.locator('#room-steam .doing')).toHaveText('Portal');
  expect(await faded()).toEqual([]);
});

test('loads silently: blank status until the services answer, with no shift', async ({ page, context }, { project }) => {
  let release = () => {};
  const held = new Promise<void>((done) => { release = done; });
  await context.route('**/api/**', async (route) => {
    if (!route.request().url().includes('steam-status')) return route.fulfill({ json: VAULT });
    await held;
    return route.fulfill({ json: { ok: true, status: 'online', source: 'push', updatedAt: new Date().toISOString() } });
  });
  await page.routeWebSocket('wss://api.lanyard.rest/socket', (socket) => {
    void held.then(() => socket.send(JSON.stringify({ op: 0, t: 'INIT_STATE', d: { discord_status: 'offline', activities: [] } })));
  });
  await page.goto('/');
  const words = page.locator('#room-steam .word, #room-discord .word');
  await expect(words).toHaveText(['', '']);
  await expect(page.locator('#room-steam .shape')).toBeHidden();
  await expect(page.locator('#liveLine')).toBeHidden();
  await expect(page.locator('body')).not.toContainText('Checking status');
  const geometry = () => page.evaluate(() => ['#liveLine', '#room-steam .status', '#room-steam .name', '#room-discord .name']
    .map((selector) => {
      const node = document.querySelector<HTMLElement>(selector);
      return [node?.offsetTop, node?.offsetHeight];
    }));
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(1200); // The entrance has settled.
  const before = await geometry();
  await page.evaluate(() => document.addEventListener('transitionrun', (event) => {
    const { className } = event.target as HTMLElement;
    if (event.propertyName === 'opacity' && /^(word|live-words)$/.test(className)) document.body.dataset.faded = '';
  }, true));
  release();
  await expect(words).toHaveText(['Offline', 'Online']);
  if (project.name === 'mobile') await expect(page.locator('.live-words')).toHaveText('Online on Steam');
  await page.waitForTimeout(300);
  expect(await geometry()).toEqual(before);
  await expect(page.locator('body')).not.toHaveAttribute('data-faded');
});
