import { test, expect, type Page } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

test.beforeEach(async ({ page }) => {
  await page.route('**/api/**', (route) => route.fulfill({
    json: route.request().url().includes('steam-status')
      ? { ok: true, status: 'in-game', game: 'Portal 2', source: 'push', updatedAt: new Date().toISOString() }
      : { ok: true },
  }));
  await page.routeWebSocket('wss://api.lanyard.rest/socket', (socket) => {
    socket.send(JSON.stringify({ op: 0, t: 'INIT_STATE', d: { discord_status: 'dnd', activities: [] } }));
  });
});

// Where every back wall stands inside its room, to a tenth of a pixel.
const walls = (page: Page) => page.evaluate(() => [...document.querySelectorAll('.room:not([hidden])')].map((room) => {
  const outer = room.getBoundingClientRect();
  const wall = room.querySelector('.face-back')!.getBoundingClientRect();
  return [room.id, (wall.left - outer.left).toFixed(1), (wall.top - outer.top).toFixed(1), wall.width.toFixed(1)].join(' ');
}));

test('rooms stay still under the pointer and the scroll, with words clear of the walls', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#room-steam')).toHaveAttribute('data-level', '3');
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator('html')).not.toHaveAttribute('data-opening');
  await page.waitForTimeout(200);
  const still = await walls(page);
  const { width, height } = page.viewportSize()!;
  for (const [x, y] of [[2, 2], [width - 2, height - 2], [width / 2, height / 2]] as const) {
    await page.mouse.move(x, y);
    await page.evaluate((top) => scrollTo(0, top), y);
    await page.waitForTimeout(150);
    expect(await walls(page)).toEqual(still);
  }

  const touching = await page.evaluate(() => [...document.querySelectorAll('.room:not([hidden])')].flatMap((room) => {
    const wall = room.querySelector('.face-back')!.getBoundingClientRect();
    return [...room.querySelectorAll('.name, .told, .word, .doing, .glyph')].filter((item) => {
      const box = item.getBoundingClientRect();
      return box.width > 0 && box.height > 0 && (box.left < wall.left || box.right > wall.right
        || box.top < wall.top || box.bottom > wall.bottom);
    }).map((item) => `${room.id} ${item.getAttribute('class')}`);
  }));
  expect(touching).toEqual([]);
});

test('only the playing room casts the beam, and it adds no height or width', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#room-steam')).toHaveAttribute('data-beam', '');
  await expect(page.locator('[data-beam]')).toHaveCount(1);
  const size = () => page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight]);
  const cast = await size();
  await page.locator('#room-steam').evaluate((room) => room.removeAttribute('data-beam'));
  await page.evaluate(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('.room::before { content: none !important; }');
    document.adoptedStyleSheets = [sheet];
  });
  expect(await size()).toEqual(cast);
});

test('the wall opens once per session and never for reduced motion', async ({ page }) => {
  await page.addInitScript(() => {
    new MutationObserver(() => {
      if (document.documentElement?.hasAttribute('data-opening')) (window as unknown as { opened: boolean }).opened = true;
    }).observe(document, { attributes: true, subtree: true, attributeFilter: ['data-opening'] });
  });
  const opened = () => page.evaluate(() => Boolean((window as unknown as { opened?: boolean }).opened));
  await page.goto('/');
  expect(await opened()).toBe(true);
  await expect(page.locator('html')).not.toHaveAttribute('data-opening');
  await page.reload();
  expect(await opened()).toBe(false);

  await page.evaluate(() => sessionStorage.clear());
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  expect(await opened()).toBe(false);
});

test('the live line reserves 44px on phones, names the brightest room and leads to it', async ({ page }, { project }) => {
  let answer = (): void => {};
  const held = new Promise<void>((done) => { answer = done; });
  await page.route('**/api/steam-status', async (route) => { await held; await route.fallback(); });
  await page.goto('/');
  const line = page.locator('#liveLine');
  if (project.name !== 'mobile') {
    await expect(line).toBeHidden();
    return;
  }
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  const before = await page.locator('#h-message').boundingBox();
  expect((await line.boundingBox())?.height).toBe(44);
  answer();
  await expect(line).toContainText('In game: Portal 2');
  expect(await page.locator('#h-message').boundingBox()).toEqual(before);

  await line.click();
  await expect(page.locator('#room-steam .door')).toBeFocused();
  await expect(page.locator('#room-steam')).toBeInViewport({ ratio: 1 });
});
