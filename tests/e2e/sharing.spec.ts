import { expect, test } from '@playwright/test';
import { installShareProbe } from '../../shared/dust-wave-platform/packages/test-core/src/rendering.js';

test('sharing uses the localized public page, never checkout or visitor state', async ({ page }) => {
  await page.addInitScript(installShareProbe, { cancelNext: true });
  for (const path of ['/', '/es/', '/products/dust-wave-mug/', '/es/products/dust-wave-mug/']) {
    await page.goto(path + '?token=private&variant=private#cart', { waitUntil: 'domcontentloaded' });
    const bar = page.locator('.store-share');
    await expect(bar).toBeVisible();
    const url = await page.locator('link[rel=canonical]').getAttribute('href');
    const title = await page.locator('meta[property="og:title"]').getAttribute('content');
    expect(new URL(url!).pathname).toBe(path);
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({width, height: 850});
      const sizes = await bar.locator('.dw-share-bar > *').evaluateAll(nodes => nodes.map(n => {
        const r = n.getBoundingClientRect();
        return r.width >= 44 && r.height >= 44 && r.left >= 0 && r.right <= innerWidth;
      }));
      expect(sizes).toEqual(Array(10).fill(true));
    }
    const mail = new URL((await bar.locator('a[data-network=email]').getAttribute('href'))!);
    expect(mail.searchParams.get('body')).toBe(title + ' ' + url);
    await bar.getByRole('button', { name: path.startsWith('/es/') ? 'Compartir' : 'Share', exact: true }).click();
    expect(await page.evaluate(() => (window as any).shareProbe.calls)).toEqual([{ title, url }]);
    await bar.locator('[data-copy]').click();
    expect(await page.evaluate(() => (window as any).shareProbe.calls.at(-1))).toBe(url);
  }
  for (const path of ['/orders/', '/order-success/', '/admin/']) {
    await page.goto(path, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('.store-share')).toHaveCount(0);
  }
});
