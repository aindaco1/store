import { describe, expect, it } from 'vitest';
import STORE_CATALOG_SNAPSHOT from '../../worker/src/generated/catalog-snapshot.js';
import {
  findStoreProduct,
  validateStoreOrderDraft
} from '../../worker/src/catalog.js';
import { normalizeEventRegistrationConfig } from '../../worker/src/event-registration.js';

describe('Store catalog snapshot and validation', () => {
  it('generates a canonical Worker snapshot from repo products', () => {
    expect(STORE_CATALOG_SNAPSHOT.version).toBe(1);
    expect(STORE_CATALOG_SNAPSHOT.source).toBe('_products');
    expect(STORE_CATALOG_SNAPSHOT.source_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(STORE_CATALOG_SNAPSHOT.products.length).toBeGreaterThanOrEqual(27);

    const fronterasShirt = findStoreProduct('t-shirt-2', STORE_CATALOG_SNAPSHOT);
    expect(fronterasShirt).toMatchObject({
      id: 't-shirt-2',
      name: 'Fronteras T-Shirt',
      collection: 'fronteras',
      category: 'apparel',
      localized_paths: {
        en: '/products/fronteras-t-shirt/',
        es: '/es/products/fronteras-t-shirt/'
      },
      shipping_preset: 'tshirt',
      tax_category: 'standard'
    });
    expect(fronterasShirt?.variants).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'm',
          sku: 't-shirt-2-m',
          price_cents: 3000
        })
      ])
    );
  });

  it('keeps event addresses compact in the Worker catalog snapshot', () => {
    const filmFatale = findStoreProduct('film-fatale-at-the-guild-cinema', STORE_CATALOG_SNAPSHOT);

    expect(filmFatale).toMatchObject({
      id: 'film-fatale-at-the-guild-cinema',
      status: 'archived'
    });
    expect(filmFatale?.event_details?.address).toBe('3405 Central Ave NE\nAlbuquerque, NM 87106');
    expect(filmFatale?.event_details?.address).not.toMatch(/Bernalillo County|United States|Nob Hill|The Guild Cinema/);

    const result = validateStoreOrderDraft({
      items: [{ id: 'film-fatale-at-the-guild-cinema', price: 15, quantity: 1 }]
    });
    expect(result.valid).toBe(false);
    expect(result.errors).toEqual(expect.arrayContaining([
      expect.objectContaining({
        code: 'product_unavailable',
        productId: 'film-fatale-at-the-guild-cinema'
      })
    ]));
  });

  it('keeps every published RSVP registration config valid and RSVP-scoped', () => {
    const configuredProducts = STORE_CATALOG_SNAPSHOT.products.filter((product) => (
      product?.event_details?.registration
    ));

    expect(configuredProducts.length).toBeGreaterThan(0);
    for (const product of configuredProducts) {
      expect(product.fulfillment_type).toBe('rsvp');
      const normalized = normalizeEventRegistrationConfig(product.event_details);
      expect(normalized.configured).toBe(true);
      expect(normalized.errors, `Invalid RSVP registration config for ${product.id}`).toEqual([]);
    }
  });

  it('keeps archived products visible to admin catalog data but unavailable for checkout', () => {
    const archivedProduct = findStoreProduct('annihilation-1', STORE_CATALOG_SNAPSHOT);
    expect(archivedProduct).toMatchObject({
      id: 'annihilation-1',
      status: 'archived',
      public: false
    });

    const result = validateStoreOrderDraft({
      items: [
        {
          id: 'annihilation-1',
          price: 10,
          quantity: 1
        }
      ]
    });

    expect(result.valid).toBe(false);
    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'product_unavailable',
          productId: 'annihilation-1'
        })
      ])
    );
  });

  it('validates Store cart items against product IDs, variants, SKUs, and catalog prices', () => {
    const result = validateStoreOrderDraft({
      items: [
        {
          id: 't-shirt-2__m',
          name: 'Fronteras T-Shirt',
          price: 30,
          quantity: 2,
          customFields: [
            { name: '_product_type', value: 'physical' },
            { name: '_sku', value: 't-shirt-2' },
            { name: '_variant', value: 'M' }
          ]
        }
      ]
    });

    expect(result.valid).toBe(true);
    expect(result.items).toEqual([
      expect.objectContaining({
        productId: 't-shirt-2',
        variantId: 'm',
        sku: 't-shirt-2-m',
        quantity: 2,
        unitPriceCents: 3000,
        subtotalCents: 6000,
        fulfillmentType: 'physical',
        event: 'fronteras',
        collection: 'fronteras',
        category: 'apparel',
        shippable: true,
        shippingPreset: 'tshirt',
        taxCategory: 'standard'
      })
    ]);
    expect(result.totals).toMatchObject({
      itemCount: 2,
      subtotalCents: 6000,
      requiresPayment: true,
      requiresShipping: true,
      requiresTurnstile: false
    });
    expect(result.warnings.map((warning) => warning.code)).toContain('inventory_unset_or_empty');
  });

  it('accepts inherited and zero variant prices but rejects catalog amounts above the Store ceiling', () => {
    const snapshot = {
      version: 1,
      source: 'test',
      defaults: { currency: 'USD' },
      products: [{
        id: 'priced-product',
        sku: 'priced-product',
        name: 'Priced product',
        price_cents: 2500,
        status: 'active',
        fulfillment_type: 'digital',
        variants: [
          { id: 'inherit', sku: 'priced-product-inherit', label: 'Inherit', status: 'active' },
          { id: 'free', sku: 'priced-product-free', label: 'Free', price_cents: 0, status: 'active' },
          { id: 'excessive', sku: 'priced-product-excessive', label: 'Excessive', price_cents: 100000001, status: 'active' }
        ]
      }]
    };

    const inherited = validateStoreOrderDraft({ items: [{ id: 'priced-product__inherit', price: 25, quantity: 1 }] }, { snapshot });
    const free = validateStoreOrderDraft({ items: [{ id: 'priced-product__free', price: 0, quantity: 1 }] }, { snapshot });
    const excessive = validateStoreOrderDraft({ items: [{ id: 'priced-product__excessive', quantity: 1 }] }, { snapshot });

    expect(inherited.valid).toBe(true);
    expect(inherited.items[0].unitPriceCents).toBe(2500);
    expect(free.valid).toBe(true);
    expect(free.items[0].unitPriceCents).toBe(0);
    expect(excessive.valid).toBe(false);
    expect(excessive.errors).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'catalog_price_invalid' })
    ]));
  });

  it('rejects submitted prices that do not match the catalog', () => {
    const result = validateStoreOrderDraft({
      items: [
        {
          id: 'ticket-1__supporter',
          price: 12,
          quantity: 1
        }
      ]
    });

    expect(result.valid).toBe(false);
    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'price_mismatch',
          productId: 'ticket-1',
          variantId: 'supporter',
          submittedPriceCents: 1200,
          expectedPriceCents: 2000
        })
      ])
    );
  });

  it('requires variants for products that define variant options', () => {
    const result = validateStoreOrderDraft({
      items: [
        {
          id: 't-shirt-2',
          price: 30,
          quantity: 1
        }
      ]
    });

    expect(result.valid).toBe(false);
    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'variant_required',
          productId: 't-shirt-2'
        })
      ])
    );
  });

  it('keeps free RSVP items on the same canonical validation path without shipping or payment', () => {
    const draft = { items: [{ id: 'rsvp-1', price: 0, quantity: 1 }] };
    const registration = findStoreProduct('rsvp-1', STORE_CATALOG_SNAPSHOT)?.event_details?.registration;
    const closing = Date.parse(registration.closes_at);
    const result = validateStoreOrderDraft(draft, { nowMs: closing - 1 });
    const closed = validateStoreOrderDraft(draft, { nowMs: closing });
    expect(closed.valid).toBe(false);
    expect(closed.errors).toContainEqual(expect.objectContaining({ code: 'registration_closed' }));

    expect(result.valid).toBe(true);
    expect(result.items[0]).toEqual(
      expect.objectContaining({
        productId: 'rsvp-1',
        sku: 'rsvp-1',
        unitPriceCents: 0,
        subtotalCents: 0,
        fulfillmentType: 'rsvp',
        shippable: false,
        shipping: null,
        taxCategory: 'admission',
        turnstileRequired: true,
        eventDetails: expect.objectContaining({
          ics: true,
          ticket_delivery: 'qr'
        })
      })
    );
    expect(result.totals).toMatchObject({
      itemCount: 1,
      subtotalCents: 0,
      requiresPayment: false,
      requiresShipping: false,
      requiresTurnstile: true
    });
  });

  it('keeps paid service products non-shippable and free of ticket or download fulfillment', () => {
    const snapshot = {
      version: 1,
      source: 'test',
      defaults: { currency: 'USD', tax_category: 'standard' },
      products: [{
        id: 'event-sponsorship',
        sku: 'event-sponsorship',
        name: 'Event sponsorship',
        price_cents: 10000,
        currency: 'USD',
        fulfillment_type: 'service',
        status: 'active',
        inventory_tracking: false,
        inventory: 0,
        tax_category: 'standard',
        variants: []
      }]
    };

    const result = validateStoreOrderDraft({
      items: [{ id: 'event-sponsorship', price: 100, quantity: 1 }]
    }, { snapshot });

    expect(result.valid).toBe(true);
    expect(result.items[0]).toEqual(expect.objectContaining({
      productId: 'event-sponsorship',
      fulfillmentType: 'service',
      shippable: false,
      shippingPreset: '',
      shipping: null,
      download: null,
      eventDetails: null
    }));
    expect(result.totals).toMatchObject({
      requiresPayment: true,
      requiresShipping: false
    });
  });

  it('can fail closed on unavailable products and inventory when those checks are enabled', () => {
    const snapshot = {
      version: 1,
      source: 'test',
      products: [
        {
          id: 'limited-zine',
          sku: 'limited-zine',
          name: 'Limited Zine',
          price_cents: 500,
          currency: 'USD',
          fulfillment_type: 'digital',
          status: 'draft',
          inventory_tracking: true,
          inventory: 1,
          tax_category: 'standard',
          variants: []
        },
        {
          id: 'limited-poster',
          sku: 'limited-poster',
          name: 'Limited Poster',
          price_cents: 2500,
          currency: 'USD',
          fulfillment_type: 'physical',
          status: 'active',
          inventory_tracking: true,
          inventory: 1,
          shipping_preset: 'poster',
          tax_category: 'standard',
          variants: []
        }
      ],
      defaults: { currency: 'USD', tax_category: 'standard' }
    };

    const unavailable = validateStoreOrderDraft({
      items: [{ id: 'limited-zine', price: 5, quantity: 1 }]
    }, { snapshot });
    expect(unavailable.valid).toBe(false);
    expect(unavailable.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'product_unavailable', productId: 'limited-zine' })
      ])
    );

    const oversold = validateStoreOrderDraft({
      items: [{ id: 'limited-poster', price: 25, quantity: 2 }]
    }, { snapshot, enforceInventory: true });
    expect(oversold.valid).toBe(false);
    expect(oversold.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'insufficient_inventory',
          productId: 'limited-poster',
          requestedQuantity: 2,
          availableQuantity: 1
        })
      ])
    );
  });
});
