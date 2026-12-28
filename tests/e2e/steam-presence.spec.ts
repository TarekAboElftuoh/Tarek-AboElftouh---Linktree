import { test, expect } from '@playwright/test';

test('updates Steam game, away, and offline states on the same worker-controlled tab', async ({ page, context }) => {
  test.setTimeout(75_000);
  let current: { status: 'in-game' | 'online' | 'away' | 'offline'; game: string | null } = {
    status: 'in-game', game: 'Game Name',
  };
  let workerPolls = 0;
  await context.route('**/api/**', (route) => {
    const request = route.request();
    if (!new URL(request.url()).pathname.endsWith('/steam-status')) {
      return route.fulfill({ json: { ok: true } });
    }
    if (request.serviceWorker()) workerPolls++;
    return route.fulfill({
      headers: { 'Cache-Control': 'no-store' },
      json: {
        ok: true,
        status: current.status,
        game: current.game,
        source: 'push',
        updatedAt: new Date().toISOString(),
      },
    });
  });
  await page.routeWebSocket('wss://api.lanyard.rest/socket', (socket) => {
    socket.send(JSON.stringify({
      op: 0, t: 'INIT_STATE', d: { discord_status: 'offline', activities: [] },
    }));
  });

  await page.goto('/');
  let navigations = 0;
  page.on('framenavigated', (frame) => { if (frame === page.mainFrame()) navigations++; });
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);

  const room = page.locator('#room-steam');
  // The header mark and the tab icon follow the same live state: a lit T, or bare stone.
  const wears = async (icon: string, stem: string) => {
    await expect(page.locator('link[rel="icon"]')).toHaveAttribute('href', icon);
    await expect(page.locator('.mark-fall')).toHaveCSS('transform', stem);
    expect((await page.request.get(icon)).headers()['content-type']).toContain('image/svg+xml');
  };
  const lit = () => wears('/favicon.svg', 'none');
  await expect(room.locator('.word')).toHaveText('In game');
  await expect(room.locator('.doing')).toHaveText('Game Name');
  await expect(room).toHaveAttribute('data-level', '3');
  await expect(room.locator('.shape use')).toHaveAttribute('href', '#s-active');
  await lit();

  // Coming back to the window refreshes at once, without waiting for the 30s poll.
  current = { status: 'away', game: null };
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(room.locator('.cut-fading')).toHaveAttribute('data-lit', '3', { timeout: 5_000 });
  await expect(room.locator('.word')).toHaveText('Away');
  await expect(room.locator('.doing')).toBeEmpty();
  await expect(room.locator('.doing')).toBeHidden();
  await expect(room).toHaveAttribute('data-level', '1');
  await expect(room.locator('.shape use')).toHaveAttribute('href', '#s-idle');
  await lit();
  await expect(room.locator('.cut-fading')).toHaveCount(0);

  // A tab left open catches up on its own.
  current = { status: 'offline', game: null };
  await expect(room.locator('.word')).toHaveText('Offline', { timeout: 35_000 });
  await expect(room).toHaveAttribute('data-level', '0');
  await expect(room.locator('.shape use')).toHaveAttribute('href', '#s-offline');
  await wears('/favicon-offline.svg', 'matrix(1, 0, 0, 1, 0, -16)');
  expect(workerPolls).toBeGreaterThan(0);
  expect(navigations).toBe(0);
});
