import { expect, test } from '@playwright/test';
import defaultLinks from '../../data/links.json';

type Snapshot = { ids: string[]; fbHandle: string; shells: boolean };

const CUSTOM_LINKS = defaultLinks.map((link) => {
  if (link.id === 'card-facebook') {
    return { ...link, subtitle: '@vault_fb_handle', group: 'follow', order: 0 };
  }
  if (link.id === 'card-instagram') return { ...link, group: 'follow', order: 1 };
  if (link.id === 'card-tiktok') return { ...link, group: 'follow', order: 2 };
  return { ...link, order: 10 };
});

const VAULT_PAYLOAD = {
  ok: true,
  links: CUSTOM_LINKS,
  bioQuote: 'Saved Vault Bio',
  spotifyMode: 'auto',
  spotifyEnabled: true,
  liveFeatures: {
    discordStatusEnabled: true,
    codingEnabled: true,
    streamEnabled: true,
    githubEnabled: true,
    psnEnabled: true,
  },
};

test.use({ serviceWorkers: 'block' });

test('eliminates default-to-Vault flash on cold visit and reload, with API failure fallback', async ({ page }) => {
  let holdVault = false;
  let releaseVault = (): void => {};
  let vaultStatus = 200;

  await page.route('**/api/vault-data', async (route) => {
    if (holdVault) {
      await new Promise<void>((resolve) => { releaseVault = resolve; });
    } else {
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    if (vaultStatus !== 200) return route.fulfill({ status: vaultStatus, json: { ok: false } });
    return route.fulfill({ json: VAULT_PAYLOAD });
  });
  await page.route('**/api/steam-status', (route) => route.fulfill({ json: { ok: true, status: 'offline' } }));
  await page.route('**/api/track-visit', (route) => route.fulfill({ json: { ok: true } }));
  await page.route('**/api/vault-session', (route) => route.fulfill({ status: 401 }));
  await page.routeWebSocket('wss://api.lanyard.rest/socket', (socket) => {
    socket.send(JSON.stringify({ op: 0, t: 'INIT_STATE', d: { discord_status: 'offline', activities: [] } }));
  });

  await page.addInitScript(() => {
    const seen: Snapshot[] = [];
    (window as unknown as { __followSnapshots: Snapshot[] }).__followSnapshots = seen;
    const record = () => {
      const list = document.querySelector('.rooms[data-group="follow"]');
      if (!list || list.children.length === 0) return;
      const ids = Array.from(list.children).map((el) => el.id);
      const fbHandle = document.querySelector('#room-facebook .told')?.textContent ?? '';
      const shells = list.querySelectorAll('.room[aria-hidden="true"] .well').length === 3
        && !document.querySelector('.cluster[hidden], #wall a');
      seen.push({ ids, fbHandle, shells });
    };
    const observer = new MutationObserver(record);
    document.addEventListener('DOMContentLoaded', () => {
      const follow = document.querySelector('.rooms[data-group="follow"]');
      if (follow) observer.observe(follow, { childList: true });
      record();
    });
  });

  // 1. Cold visit: waits for /api/vault-data instead of flashing default links.json.
  await page.goto('/');
  await expect(page.locator('#room-facebook .told')).toHaveText('@vault_fb_handle');
  await expect(page.locator('#customBioQuote')).toHaveText('Saved Vault Bio');

  const coldSnapshots = await page.evaluate(
    () => (window as unknown as { __followSnapshots: Snapshot[] }).__followSnapshots,
  );
  expect(coldSnapshots[0]).toMatchObject({ shells: true, fbHandle: '' });
  expect(coldSnapshots.length).toBeGreaterThan(1);
  for (const snap of coldSnapshots.slice(1)) {
    expect(snap.ids[0]).toBe('room-facebook');
    expect(snap.fbHandle).toBe('@vault_fb_handle');
  }

  // 2. Warm reload: paints exact Vault order & handle on frame 1 even while /api/vault-data is held.
  holdVault = true;
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('.rooms[data-group="follow"] > li').first()).toHaveId('room-facebook');
  await expect(page.locator('#room-facebook .told')).toHaveText('@vault_fb_handle');
  await expect(page.locator('#customBioQuote')).toHaveText('Saved Vault Bio');

  const beforeRelease = await page.evaluate(() => {
    (window as unknown as { __fbNode: Element | null }).__fbNode = document.getElementById('room-facebook');
    return (window as unknown as { __followSnapshots: Snapshot[] }).__followSnapshots.length;
  });
  releaseVault();
  await page.waitForTimeout(150);
  const { afterRelease, sameNode } = await page.evaluate(() => ({
    afterRelease: (window as unknown as { __followSnapshots: Snapshot[] }).__followSnapshots.length,
    sameNode: (window as unknown as { __fbNode: Element | null }).__fbNode === document.getElementById('room-facebook'),
  }));
  expect(afterRelease).toBe(beforeRelease);
  expect(sameNode).toBe(true);

  // A Redis outage preserves a warm snapshot across reloads.
  holdVault = false;
  vaultStatus = 503;
  const failed = page.waitForResponse((res) => res.url().endsWith('/api/vault-data') && res.status() === 503);
  await page.reload();
  await failed;
  await expect(page.locator('#room-facebook .told')).toHaveText('@vault_fb_handle');
  await expect(page.locator('#customBioQuote')).toHaveText('Saved Vault Bio');
  expect(await page.evaluate(() => localStorage.getItem('ta13_vault_cache_v1'))).toContain('@vault_fb_handle');

  // Without a snapshot, the same outage uses the bundled links without seeding the cache.
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.locator('#wall .room:not([data-fixed])')).toHaveCount(8);
  await expect(page.locator('#room-facebook .told')).toHaveText(
    defaultLinks.find((link) => link.id === 'card-facebook')!.subtitle,
  );
  expect(await page.evaluate(() => localStorage.getItem('ta13_vault_cache_v1'))).toBeNull();
});
