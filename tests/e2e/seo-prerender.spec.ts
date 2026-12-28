import { expect, test } from '@playwright/test';
import defaultLinks from '../../data/links.json';

test.use({ javaScriptEnabled: false, serviceWorkers: 'block' });

test('public links are accessible without JavaScript', async ({ page }) => {
  await page.goto('/');

  const navigation = page.getByRole('navigation', { name: 'Links for Tarek AboElftouh' });
  const publicLinks = defaultLinks.filter(({ visible }) => visible);
  await expect(navigation.getByRole('link')).toHaveCount(publicLinks.length);

  for (const { title, url } of publicLinks) {
    const link = navigation.getByRole('link', { name: title, exact: true });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute('href', new URL(url).href);
    const bounds = await link.boundingBox();
    expect(bounds?.height).toBeGreaterThanOrEqual(44);
    expect(bounds?.width).toBeGreaterThanOrEqual(44);
  }
});
