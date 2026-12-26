import { test, expect } from '@playwright/test';
import { expectNoHorizontalOverflow } from './helpers/mobile';
import { gotoDomReady } from './helpers/navigation';
import { routeCheckoutHold } from './helpers/checkout';
import { waitForStableRendering } from './helpers/rendering';

const SITE_BASE = process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:4002';

const CART_ROOT = '[data-store-cart-root]';
const PRODUCT_CARD = '[data-store-product-card]';
const LEGACY_CART_SELECTORS = [
  '[data-' + 'pool-cart-root]',
  '.' + 'pool' + 'cart-add-item',
  '[data-' + 'pool' + 'cart-add-item]'
].join(', ');

async function clearCartStorage(page: any) {
  await page.addInitScript(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });
}

async function firstProductCard(page: any) {
  const card = page.locator(PRODUCT_CARD).filter({ hasText: 'Fronteras T-Shirt' });
  await expect(card).toHaveCount(1);
  await expect(card.locator('[data-store-availability]')).toHaveAttribute('data-store-inventory-state', 'low');
  return card;
}

async function storefrontLayoutMetrics(page: any) {
  await waitForStableRendering(page);

  return page.evaluate((productCardSelector) => {
    function renderedLineCount(element: Element) {
      const target = element.querySelector('a') || element;
      const range = document.createRange();
      range.selectNodeContents(target);
      const lineTops = Array.from(range.getClientRects())
        .filter((rect) => rect.width > 0 && rect.height > 0)
        .map((rect) => Math.round(rect.top));
      range.detach();
      return new Set(lineTops).size;
    }

    const cards = Array.from(document.querySelectorAll(productCardSelector));
    const firstTop = Math.round(cards[0]?.getBoundingClientRect().top || 0);
    const titles = Array.from(document.querySelectorAll('.store-product-card__title'));
    const descriptions = Array.from(document.querySelectorAll('.store-product-card__description'));

    return {
      firstRowCount: cards.filter((card) => Math.abs(Math.round(card.getBoundingClientRect().top) - firstTop) <= 1).length,
      maxTitleLines: Math.max(...titles.map(renderedLineCount)),
      titleOverflows: titles
        .filter((title) => title.scrollHeight > title.clientHeight + 1)
        .map((title) => title.textContent?.trim() || ''),
      titleBlockHeights: Array.from(new Set(titles.map((title) => Math.round(title.getBoundingClientRect().height)))),
      descriptionFontSize: parseFloat(window.getComputedStyle(descriptions[0]).fontSize)
    };
  }, PRODUCT_CARD);
}

async function visibleProductMetadata(page: any) {
  return page.locator(PRODUCT_CARD).evaluateAll((cards: Element[]) => cards
    .filter((card) => !(card as HTMLElement).hidden)
    .map((card) => ({
      title: card.querySelector('.store-product-card__title')?.textContent?.trim() || '',
      collection: (card as HTMLElement).dataset.storeCollection || '',
      category: (card as HTMLElement).dataset.storeCategory || ''
    })));
}

async function productCardImageMetrics(page: any, limit = 3) {
  return page.locator(`${PRODUCT_CARD} img.store-product-card__image`).evaluateAll((images: HTMLImageElement[], limit: number) => images
    .slice(0, limit)
    .map((image) => ({
      alt: image.alt,
      src: image.getAttribute('src') || '',
      loading: image.getAttribute('loading') || '',
      complete: image.complete,
      naturalWidth: image.naturalWidth,
      naturalHeight: image.naturalHeight,
      currentSrc: image.currentSrc,
      objectFit: window.getComputedStyle(image).objectFit
    })), limit);
}

test.describe('Store Public Page Controls', () => {
  test.beforeEach(async ({ page }) => {
    await clearCartStorage(page);
  });

  test('Spanish storefront cards open the matching localized product', async ({ page }) => {
    await gotoDomReady(page, '/es/');
    const titleLink = page.locator('.store-product-card__title').getByText('Taza DUST WAVE', { exact: true });
    await expect(titleLink).toHaveAttribute('href', '/es/products/dust-wave-mug/');
    await titleLink.click();
    await expect(page).toHaveURL(/\/es\/products\/dust-wave-mug\/$/);
    await expect(page.locator('h1')).toContainText('Taza DUST WAVE');
  });

  test('storefront grid uses wider cards and reserves two-line product titles', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 1000 });
    await gotoDomReady(page, '/');
    await expect(page.locator(PRODUCT_CARD).first()).toBeVisible();
    await expect(page.locator('.store-product-card__eyebrow').first()).toBeVisible();
    await expect.poll(async () => {
      const images = await productCardImageMetrics(page, 3);
      return images.length === 3 && images[0].loading === 'eager' && images.slice(1).every((image) => image.loading === 'lazy') && images.every((image) => image.complete && image.naturalWidth > 0 && image.objectFit === 'contain');
    }).toBe(true);

    await expect.poll(async () => (await storefrontLayoutMetrics(page)).firstRowCount).toBe(3);
    await expect.poll(async () => (await storefrontLayoutMetrics(page)).maxTitleLines).toBeLessThanOrEqual(2);
    let metrics = await storefrontLayoutMetrics(page);
    expect(metrics.titleOverflows).toEqual([]);
    expect(metrics.titleBlockHeights).toHaveLength(1);
    expect(metrics.descriptionFontSize).toBeLessThan(13);

    await page.setViewportSize({ width: 768, height: 900 });
    await expect.poll(async () => (await storefrontLayoutMetrics(page)).firstRowCount).toBe(2);
    await expect.poll(async () => (await storefrontLayoutMetrics(page)).maxTitleLines).toBeLessThanOrEqual(2);
    metrics = await storefrontLayoutMetrics(page);
    expect(metrics.titleOverflows).toEqual([]);
    expect(metrics.titleBlockHeights).toHaveLength(1);

    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(async () => (await storefrontLayoutMetrics(page)).firstRowCount).toBe(1);
    await expect.poll(async () => (await storefrontLayoutMetrics(page)).maxTitleLines).toBeLessThanOrEqual(2);
    metrics = await storefrontLayoutMetrics(page);
    expect(metrics.titleOverflows).toEqual([]);
    expect(metrics.titleBlockHeights).toHaveLength(1);
    expect(metrics.descriptionFontSize).toBeLessThan(13);
    await expectNoHorizontalOverflow(page);
  });

  test('mobile cards preload the first visible artwork and size responsive portraits appropriately', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1.75 });
    try {
      const page = await context.newPage();
      await gotoDomReady(page, '/');
      const firstCard = page.locator(PRODUCT_CARD).first();
      const preload = page.locator('link[rel="preload"][as="image"]');
      const firstSource = firstCard.locator('source');
      if (await firstSource.count()) {
        await expect(preload).toHaveAttribute('imagesrcset', (await firstSource.getAttribute('srcset'))!);
        await expect(preload).toHaveAttribute('imagesizes', (await firstSource.getAttribute('sizes'))!);
      } else {
        await expect(preload).toHaveAttribute('href', (await firstCard.locator('img').getAttribute('src'))!);
      }
      const picture = page.locator(`${PRODUCT_CARD} picture`).first();
      const sizes = await picture.locator('source').getAttribute('sizes');
      expect(sizes).toBeTruthy();
      await expect.poll(() => picture.locator('img').evaluate((img: HTMLImageElement) => img.complete && img.currentSrc)).toMatch(/-(?:320|480|640)\.webp$/);
    } finally {
      await context.close();
    }
  });

  test('product card images survive product navigation and browser back', async ({ page }) => {
    await gotoDomReady(page, '/');
    await expect.poll(async () => {
      const images = await productCardImageMetrics(page, 3);
      return images.length === 3 && images.every((image) => image.complete && image.naturalWidth > 0);
    }).toBe(true);

    await page.locator('a.store-product-card__media[href="/products/dust-wave-sticker/"]').click();
    await expect(page).toHaveURL(/\/products\/dust-wave-sticker\/$/);
    await expect(page.locator('h1')).toContainText('DUST WAVE Sticker');
    await expect.poll(async () => {
      const images = await productCardImageMetrics(page, 1);
      return images.length === 1 && images[0].loading === 'eager' && images[0].complete && images[0].naturalWidth > 0;
    }).toBe(true);

    await page.goBack();
    await expect(page).toHaveURL(/\/$/);
    await expect.poll(async () => {
      const images = await productCardImageMetrics(page, 3);
      return images.length === 3 && images.every((image) => image.complete && image.naturalWidth > 0);
    }).toBe(true);
    await expectNoHorizontalOverflow(page);
  });

  test('storefront filters products by collection and category metadata', async ({ page }) => {
    await gotoDomReady(page, '/');

    const filters = page.locator('[data-store-product-filters]');
    await expect(filters.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
    await expect(filters.getByRole('button', { name: 'Clear filters' })).toBeHidden();

    await filters.getByRole('button', { name: 'Fronteras' }).click();
    await expect(filters.getByRole('button', { name: 'Fronteras' })).toHaveAttribute('aria-pressed', 'true');
    let visibleProducts = await visibleProductMetadata(page);
    expect(visibleProducts.length).toBeGreaterThan(3);
    expect(visibleProducts.every((product) => product.collection === 'fronteras')).toBe(true);
    await expect(page.locator('[data-store-filter-status]')).toContainText(/Showing \d+ Fronteras products\./);
    await expect(filters.getByRole('button', { name: 'Clear filters' })).toBeVisible();

    await filters.getByRole('button', { name: 'Apparel' }).click();
    await expect(filters.getByRole('button', { name: 'Fronteras' })).toHaveAttribute('aria-pressed', 'true');
    await expect(filters.getByRole('button', { name: 'Apparel' })).toHaveAttribute('aria-pressed', 'true');
    visibleProducts = await visibleProductMetadata(page);
    expect(visibleProducts.length).toBeGreaterThan(0);
    expect(visibleProducts.every((product) => product.collection === 'fronteras')).toBe(true);
    expect(visibleProducts.every((product) => product.category === 'apparel')).toBe(true);
    expect(visibleProducts.some((product) => product.title === 'Fronteras T-Shirt')).toBe(true);
    await expect(page.locator('[data-store-filter-status]')).toContainText(/matching Fronteras \+ Apparel\./);

    await filters.getByRole('button', { name: 'All' }).click();
    await expect(filters.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
    await expect(filters.getByRole('button', { name: 'Apparel' })).toHaveAttribute('aria-pressed', 'true');
    visibleProducts = await visibleProductMetadata(page);
    expect(visibleProducts.length).toBeGreaterThan(3);
    expect(visibleProducts.every((product) => product.category === 'apparel')).toBe(true);

    await filters.getByRole('button', { name: 'Clear filters' }).click();
    await expect(page.locator('[data-store-filter-status]')).toHaveText('');
    await expect(filters.getByRole('button', { name: 'Clear filters' })).toBeHidden();
    await expect(filters.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
    await expect(filters.getByRole('button', { name: 'Apparel' })).toHaveAttribute('aria-pressed', 'false');
    visibleProducts = await visibleProductMetadata(page);
    expect(visibleProducts.length).toBe(await page.locator(PRODUCT_CARD).count());
    await expectNoHorizontalOverflow(page);
  });

  test('product controls render with Store-only markup on desktop and mobile', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await gotoDomReady(page, '/');

    await expect(page).toHaveTitle(/Shop/);
    await expect(page.locator(CART_ROOT)).toHaveCount(1);
    await expect(page.locator(LEGACY_CART_SELECTORS)).toHaveCount(0);
    expect(await page.locator(PRODUCT_CARD).count()).toBeGreaterThan(3);

    const card = await firstProductCard(page);
    await expect(card.locator('[data-store-price]')).toHaveText('$30');
    await expect(card.locator('[data-store-variant-select]')).toBeVisible();
    await expect(card.locator('[data-store-variant-select]')).toHaveValue('s');
    await expect(card.locator('[data-store-variant-select]')).toHaveCSS('background-image', /linear-gradient/);
    await card.locator('[data-store-variant-select]').focus();
    await expect(card.locator('[data-store-variant-select]')).toHaveCSS('background-image', /linear-gradient/);
    await expect(card.locator('[data-store-availability]')).toHaveText('Only 1 left');
    await expect(card.locator('[data-store-availability]')).toHaveAttribute('data-store-inventory-state', 'low');
    await expect(card.locator('[data-store-quantity]')).toHaveValue('1');
    await expect(card.locator('button.store-add-item')).toHaveText(/Add to Cart - \$30/i);
    await expectNoHorizontalOverflow(page);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await expect(page.locator(CART_ROOT)).toHaveCount(1);
    await expect(page.locator(LEGACY_CART_SELECTORS)).toHaveCount(0);
    await expect(await firstProductCard(page)).toBeVisible();
    await expect((await firstProductCard(page)).locator('[data-store-variant-select]')).toHaveCSS('background-image', /linear-gradient/);
    await expectNoHorizontalOverflow(page);
  });

  for (const localePrefix of ['', '/es']) {
    test(`product detail option caret stays visible during focus and selection (${localePrefix || 'en'})`, async ({ page }) => {
      await gotoDomReady(page, `${localePrefix}/products/a-night-in-paradiso-sponsorship/`);
      const select = page.locator('[data-store-variant-select]');
      for (const width of [1280, 390]) {
        await page.setViewportSize({ width, height: 900 });
        await expect(select).toBeVisible();
        await expect(select).toHaveCSS('background-image', /linear-gradient/);
        await select.focus();
        await expect(select).toHaveCSS('background-image', /linear-gradient/);
        await expect(select).toHaveCSS('background-position-x', /14px/);
        await select.selectOption('shout-out');
        await select.press('Tab');
        await expect(select).toHaveValue('shout-out');
        await expect(page.locator('button.store-add-item')).toContainText('$250');
        await expectNoHorizontalOverflow(page);
      }
    });
  }

  test('archived Film Fatale stays out of the catalog and cannot be added from its direct page', async ({ page }) => {
    await gotoDomReady(page, '/');
    await expect(page.locator('#film-fatale-at-the-guild-cinema')).toHaveCount(0);

    const catalogResponse = await page.request.get('/api/products.json');
    expect(catalogResponse.ok()).toBe(true);
    const catalog = await catalogResponse.json();
    expect(catalog.products.some((product: { id?: string }) => (
      product.id === 'film-fatale-at-the-guild-cinema'
    ))).toBe(false);

    await gotoDomReady(page, '/products/film-fatale-at-the-guild-cinema/');
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/i);
    const archivedCard = page.locator('.storefront__product-detail [data-store-product-card]').first();
    const addButton = archivedCard.locator('button.store-add-item');
    await expect(archivedCard).toBeVisible();
    await expect(addButton).toBeDisabled();
    await expect(addButton).toHaveAttribute('aria-disabled', 'true');
    await expect(addButton).toHaveAttribute('data-product-status', 'archived');
    await expect(addButton).toHaveText(/sold out/i);
  });

  test('product pages expose language-prefixed localized routes with canonical product controls', async ({ page }) => {
    await gotoDomReady(page, '/products/fronteras-t-shirt/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.locator('h1')).toContainText('Fronteras T-Shirt');
    const englishCard = page.locator('.storefront__product-detail > .store-product-card').first();
    await expect(englishCard).toBeVisible();
    await expect(englishCard.locator('.store-product-card__title')).toHaveCount(0);
    await expect(englishCard.locator('.store-product-card__description')).toHaveCount(0);
    await expect(page.locator('.storefront--product .storefront__eyebrow')).toHaveCount(0);
    await expect(page.locator('.storefront--product .store-product-card__eyebrow')).toHaveCount(0);
    await expect(page.locator('link[rel="alternate"][hreflang="es"]')).toHaveAttribute('href', /\/es\/products\/fronteras-t-shirt\/$/);
    await expect(page.getByRole('link', { name: 'Español' })).toHaveAttribute('href', '/es/products/fronteras-t-shirt/');

    await gotoDomReady(page, '/es/products/fronteras-t-shirt/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'es');
    await expect(page.locator('.storefront--product .storefront__eyebrow')).toHaveCount(0);
    await expect(page.locator('.storefront--product .store-product-card__eyebrow')).toHaveCount(0);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', /\/es\/products\/fronteras-t-shirt\/$/);
    await expect(page.locator('link[rel="alternate"][hreflang="en"]')).toHaveAttribute('href', /\/products\/fronteras-t-shirt\/$/);
    await expect(page.locator('h1')).toContainText('Fronteras T-Shirt');

    const card = page.locator('.storefront__product-detail > .store-product-card').first();
    await expect(card).toBeVisible();
    await expect(card.locator('.store-product-card__title')).toHaveCount(0);
    await expect(card.locator('.store-product-card__description')).toHaveCount(0);
    await expect(card.locator('.store-product-card__label').filter({ hasText: 'Talla' })).toBeVisible();
    await expect(card.locator('.store-product-card__label').filter({ hasText: 'Cantidad' })).toBeVisible();
    await expect(card.locator('button.store-add-item')).toHaveText(/Añadir al carrito - \$30/i);
    await expect(page.getByRole('link', { name: 'English' })).toHaveAttribute('href', '/products/fronteras-t-shirt/');
    await expect(page.getByRole('link', { name: 'Español' })).toHaveAttribute('aria-current', 'page');
    await expectNoHorizontalOverflow(page);
  });

  test('product availability warning follows selected variant inventory', async ({ page }) => {
    await gotoDomReady(page, '/');

    const card = await firstProductCard(page);
    const variantSelect = card.locator('[data-store-variant-select]');
    await variantSelect.evaluate((select: HTMLSelectElement) => {
      const option = select.options[select.selectedIndex];
      option.setAttribute('data-inventory', '3');
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });

    await expect(card.locator('[data-store-availability]')).toHaveText('Only 3 left');
    await expect(card.locator('[data-store-availability]')).toHaveAttribute('data-store-inventory-state', 'low');
    await expect(card.locator('button.store-add-item')).toHaveAttribute('data-product-inventory', '3');
    await expectNoHorizontalOverflow(page);
  });

  test('homepage and product detail refresh the mug from confirmed live inventory', async ({ page }) => {
    let inventoryRequests = 0;
    await page.route('**/api/store/inventory', async (route: any) => {
      inventoryRequests += 1;
      await route.fulfill({
        status: 200,
        headers: {
          'content-type': 'application/json',
          'access-control-allow-origin': '*',
          'cache-control': 'public, max-age=15'
        },
        body: JSON.stringify({
          ok: true,
          status: 'ready',
          inventory: {
            'mug-1': { available: 4 }
          }
        })
      });
    });

    await gotoDomReady(page, '/');
    const homeMug = page.locator(PRODUCT_CARD).filter({ hasText: 'DUST WAVE Mug' });
    await expect(homeMug.locator('[data-store-availability]')).toHaveText('Only 4 left');
    await expect(homeMug.locator('.store-add-item')).toHaveAttribute('data-product-inventory', '4');
    expect(inventoryRequests).toBe(1);

    await gotoDomReady(page, '/products/dust-wave-mug/');
    const detailMug = page.locator('.storefront__product-detail > .store-product-card').first();
    await expect(detailMug.locator('[data-store-availability]')).toHaveText('Only 4 left');
    await expect(detailMug.locator('.store-add-item')).toHaveAttribute('data-product-inventory', '4');
    expect(inventoryRequests).toBe(2);
    await expectNoHorizontalOverflow(page);
  });

  test('product quantity stepper updates the card button total', async ({ page }) => {
    await gotoDomReady(page, '/');

    const card = await firstProductCard(page);
    await card.locator('[data-store-quantity-step="1"]').click();

    await expect(card.locator('[data-store-quantity]')).toHaveValue('2');
    await expect(card.locator('[data-store-price]')).toHaveText('$30');
    await expect(card.locator('button.store-add-item')).toHaveText(/Add to Cart - \$60/i);

    await card.locator('[data-store-quantity-step="-1"]').click();
    await expect(card.locator('[data-store-quantity]')).toHaveValue('1');
    await expect(card.locator('button.store-add-item')).toHaveText(/Add to Cart - \$30/i);
  });

  test('cart quantity controls update item quantity and order totals', async ({ page }) => {
    await gotoDomReady(page, '/');

    const card = await firstProductCard(page);
    await card.locator('[data-store-quantity-step="1"]').click();
    await card.locator('button.store-add-item').click();

    const cart = page.locator(CART_ROOT);
    await expect(cart).toBeVisible();
    await expect(cart).toContainText('Fronteras T-Shirt');
    await expect(cart.locator('input[type="number"]').first()).toHaveValue('2');
    await expect(cart).toContainText('Subtotal $60.00');

    await cart.locator('button', { hasText: '+' }).press('Enter');
    await expect(cart.locator('input[type="number"]').first()).toHaveValue('3');
    await expect(cart.locator('[data-cart-item-quantity-step="1"]')).toBeFocused();
    await expect(cart).toContainText('Subtotal $90.00');

    await cart.locator('button', { hasText: '-' }).press('Enter');
    await expect(cart.locator('input[type="number"]').first()).toHaveValue('2');
    await expect(cart.locator('[data-cart-item-quantity-step="-1"]')).toBeFocused();
    await expect(cart).toContainText('Subtotal $60.00');
    await expectNoHorizontalOverflow(page);
  });

  test('collects direct-link RSVP attendee details without persisting responses in browser storage', async ({ page }) => {
    await routeCheckoutHold(page);
    let checkoutBody: Record<string, any> | null = null;
    await page.route('**/api/store/inventory**', async (route) => {
      await route.fulfill({
        status: 200,
        headers: {
          'content-type': 'application/json',
          'access-control-allow-origin': SITE_BASE
        },
        body: JSON.stringify({
          ok: true,
          status: 'ready',
          inventory: {
            'rsvp-1': { available: 4 }
          }
        })
      });
    });
    await page.route('**/api/checkout/intent', async (route) => {
      checkoutBody = JSON.parse(route.request().postData() || '{}');
      await route.fulfill({
        status: 422,
        headers: {
          'content-type': 'application/json',
          'access-control-allow-origin': SITE_BASE,
          'access-control-allow-credentials': 'true'
        },
        body: JSON.stringify({ error: 'Captured RSVP browser test payload' })
      });
    });

    await gotoDomReady(page, '/products/dust-wave-free-rsvp/');
    const card = page.locator('.storefront__product-detail > .store-product-card').first();
    await card.locator('[data-store-quantity-step="1"]').click();
    await expect(card.locator('[data-store-quantity]')).toHaveValue('2');
    await card.locator('button.store-add-item').click();

    const cart = page.locator(CART_ROOT);
    await expect(cart).toBeVisible();
    await expect(cart.locator('[data-cart-tip-box]')).toHaveCount(0);
    await cart.getByRole('button', { name: 'Checkout' }).click();
    const registrationSection = cart.locator('[data-rsvp-registration]');
    await expect(registrationSection).toHaveClass(/store-first-party-cart__callout--base/);
    await expect.poll(() => cart.locator('[data-cart-custom-checkout-name]').evaluate((field) => {
      const contact = field.closest('.store-first-party-cart__callout');
      const registration = document.querySelector('[data-rsvp-registration]');
      return Boolean(contact && registration && (contact.compareDocumentPosition(registration) & Node.DOCUMENT_POSITION_FOLLOWING));
    })).toBe(true);
    await expect(cart.getByText('RSVP details: DUST WAVE Free RSVP')).toBeVisible();
    await expect(cart.getByText(/Respond by/)).toBeVisible();
    await expect(cart.getByLabel('Attendee name')).toHaveCount(2);
    await expect(cart.getByText('Payment method', { exact: true })).toHaveCount(0);
    await expect(cart.getByRole('button', { name: 'Complete order' })).toBeVisible();

    await cart.getByLabel('Full name').fill('Casey Host');
    await cart.getByLabel('Email address').fill('casey@example.com');
    await cart.getByLabel('Accessibility needs or accommodations').fill('Step-free access');
    await cart.getByLabel('Attendee name').nth(0).fill('Alex Guest');
    await cart.getByLabel('Attendee name').nth(1).fill('Sam Guest');
    await cart.getByLabel('Age group').nth(0).selectOption('18_plus');
    await cart.getByLabel('Age group').nth(1).selectOption('under_18');
    await expect(cart.getByRole('button', { name: 'Complete order' })).toBeEnabled();
    await page.waitForTimeout(500); // Longer than paid checkout's automatic preparation debounce.
    expect(checkoutBody).toBeNull();
    await cart.getByRole('button', { name: 'Complete order' }).click();

    await expect.poll(() => checkoutBody).not.toBeNull();
    expect(checkoutBody).toMatchObject({
      customer: { name: 'Casey Host', email: 'casey@example.com' },
      items: [{
        productId: 'rsvp-1',
        quantity: 2,
        registration: {
          answers: { accessibility_needs: 'Step-free access' },
          attendees: [
            { name: 'Alex Guest', answers: { age_group: '18_plus' } },
            { name: 'Sam Guest', answers: { age_group: 'under_18' } }
          ]
        }
      }]
    });
    expect(await page.evaluate(() => JSON.stringify({
      local: { ...localStorage },
      session: { ...sessionStorage }
    }))).not.toMatch(/Alex Guest|Sam Guest|Step-free access/);
    await expectNoHorizontalOverflow(page);
  });

  test('order lookup sends a generic email response and renders token results', async ({ page }) => {
    const lookupCalls: any[] = [];
    await page.route('**/api/orders/lookup**', async (route: any) => {
      const request = route.request();
      const url = new URL(request.url());
      const fulfillJson = (payload: Record<string, any>, status = 200) => route.fulfill({
        status,
        headers: {
          'content-type': 'application/json',
          'access-control-allow-origin': SITE_BASE,
          'access-control-allow-credentials': 'true'
        },
        body: JSON.stringify(payload)
      });

      if (request.method() === 'POST') {
        const body = JSON.parse(request.postData() || '{}');
        lookupCalls.push(body);
        return fulfillJson({
          ok: true,
          message: 'If that email has Shop orders, a secure lookup link has been sent.'
        });
      }

      if (request.method() === 'GET' && url.searchParams.get('token') === 'lookup-token') {
        return fulfillJson({
          ok: true,
          orders: [{
            orderToken: 'store-order-demo123',
            status: 'confirmed',
            fulfillmentReady: true,
            confirmedAt: '2026-06-11T18:00:00.000Z',
            totalCents: 3500,
            currency: 'USD',
            itemCount: 1,
            orderUrl: '/order-success/?orderToken=store-order-demo123',
            items: [{
              name: 'Fronteras Poster (Big)',
              variantLabel: '',
              quantity: 1,
              subtotalCents: 3500,
              fulfillmentType: 'physical'
            }]
          }]
        });
      }

      return fulfillJson({ error: 'Unexpected lookup request' }, 500);
    });

    await gotoDomReady(page, '/orders/');
    await expect(page.locator('h1')).toContainText('Find your order');
    await page.getByLabel('Email address').fill('customer@example.com');
    await page.getByRole('button', { name: 'Email lookup link' }).click();

    await expect(page.locator('[data-store-order-lookup-status]')).toContainText('If that email has Shop orders');
    expect(lookupCalls).toEqual([{ email: 'customer@example.com' }]);

    await gotoDomReady(page, '/orders/?token=lookup-token');
    await expect(page.locator('[data-store-order-lookup-status]')).toContainText('Lookup link verified.');
    await expect(page.locator('.store-order-lookup__order')).toContainText('Fronteras Poster (Big)');
    await expect(page.locator('.store-order-lookup__order')).toContainText('$35.00');
    await expect(page.getByRole('link', { name: 'View order' })).toHaveAttribute('href', /order-success\/\?orderToken=store-order-demo123/);
    await expectNoHorizontalOverflow(page);
  });

  test('supports keyboard-only product add-to-cart flow', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await gotoDomReady(page, '/');

    const card = await firstProductCard(page);
    const increase = card.locator('[data-store-quantity-step="1"]');
    const addButton = card.locator('button.store-add-item');

    await increase.focus();
    await expect(increase).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(card.locator('[data-store-quantity]')).toHaveValue('2');

    await addButton.focus();
    await expect(addButton).toBeFocused();
    await page.keyboard.press('Enter');

    const cart = page.locator(CART_ROOT);
    await expect(cart).toBeVisible();
    await expect(cart).toContainText('Fronteras T-Shirt');
    await expect(cart.locator('input[type="number"]').first()).toHaveValue('2');
    await expectNoHorizontalOverflow(page);
  });
});
