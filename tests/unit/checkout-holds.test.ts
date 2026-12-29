import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StoreInventoryCoordinator } from '../../worker/src/tier-inventory-do.js';
import { EMAIL_DELIVERY_PREFIX, EMAIL_OUTBOX_PREFIX, processEmailOutbox } from '../../worker/src/email-outbox.js';
import catalog from '../../worker/src/generated/catalog-snapshot.js';

import { Storage } from './helpers/storage';
const first = 'a'.repeat(64), second = 'b'.repeat(64);
const inventory = { ticket: { limit: 1, claimed: 0 }, mug: { limit: 2, claimed: 0 } };
let storage: Storage, coordinator: StoreInventoryCoordinator, orders: Map<string, string>;
let providerAmount: number;
let status: string, createCount: number, createKeys: string[], cancelFails: boolean;
const call = async (action: string, body: any = {}) => (await coordinator.fetch(new Request(`https://inventory/${action}`, {
  method: 'POST', body: JSON.stringify({ scope: 'store', attemptId: first, ...body })
}))).json() as Promise<any>;
const hold = (attemptId = first, counts = { ticket: 1 }) => call('checkout-hold', { attemptId, counts, inventory, selection: 'cart-1' });
const pay = (attemptId = first) => call('checkout-pay', { attemptId, counts: { ticket: 1 }, inventory, selection: 'cart-1',
  publishableKey: 'pk_test_fixture', params: { amount: 1000, currency: 'usd' },
  order: { orderToken: `store-order-${attemptId}`, orderHash: 'hash-1', status: 'draft', orderDraft: { totals: { totalCents: 1000 } }, payment: { required: true } }
});
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-09-24T12:00:00Z'));
  storage = new Storage(); orders = new Map(); status = 'requires_payment_method'; providerAmount = 1000; createCount = 0; createKeys = []; cancelFails = false;
  coordinator = new StoreInventoryCoordinator({ storage } as never, {
    APP_MODE: 'test', STRIPE_SECRET_KEY_TEST: 'sk_test_fixture', STORE_STATE: {
      put: async (key: string, value: string) => { orders.set(key, value); },
      delete: async (key: string) => { orders.delete(key); },
      list: async ({ prefix = '', limit = 1000 } = {}) => {
        const names = [...orders.keys()].filter((name) => name.startsWith(prefix)).sort();
        return { keys: names.slice(0, limit).map((name) => ({ name })), list_complete: names.length <= limit };
      },
      get: async (key: string, options?: any) => { const value = orders.get(key); return options?.type === 'json' ? (value ? JSON.parse(value) : null) : value; }
    }
  } as never);
  vi.stubGlobal('fetch', vi.fn(async (url: string, options?: any) => {
    if (url.endsWith('/cancel')) {
      if (cancelFails) return Response.json({ error: { message: 'race' } }, { status: 409 });
      status = 'canceled';
    } else if (options?.method === 'POST') {
      providerAmount = Number(new URLSearchParams(options.body).get('amount')) || providerAmount;
      createCount++; createKeys.push(options.headers['Idempotency-Key']);
    }
    return Response.json({ id: 'pi_fixture', client_secret: 'pi_fixture_secret_test', status, amount: providerAmount, currency: 'usd' });
  }));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('checkout inventory lifecycle', () => {
  it('does not return a canceled intent on replay and releases it through the existing checkpoint', async () => {
    await hold(); await pay(); status = 'canceled';
    expect(await pay()).toMatchObject({ code: 'hold_expired' });
    expect(await call('checkout-status')).toMatchObject({ phase: 'released' });
    expect(createCount).toBe(1);
    expect(await hold(second)).toMatchObject({ success: true });
  });
  it.each(['succeeded', 'processing', 'requires_capture'])('blocks remounting a %s intent without creating another charge', async (paymentStatus) => {
    await hold(); await pay(); status = paymentStatus;
    expect(await pay()).toMatchObject({ code: 'payment_resolving' });
    expect(await call('checkout-status')).toMatchObject({ code: 'payment_resolving' });
    expect(await hold(second)).toMatchObject({ code: 'temporarily_held' });
    expect(createCount).toBe(1);
  });
  it('rejects a terminal intent returned by a replayed Stripe create', async () => {
    await hold(); status = 'canceled';
    expect(await pay()).toMatchObject({ code: 'hold_expired' });
    expect(await call('checkout-status')).toMatchObject({ phase: 'released' });
  });
  it('finishes an uncertain cancellation on status check before offering another payment', async () => {
    await hold(); await pay(); cancelFails = true;
    expect(await call('checkout-release')).toMatchObject({ code: 'payment_resolving' });
    expect(await call('checkout-status')).toMatchObject({ code: 'payment_resolving' });
    cancelFails = false;
    expect(await call('checkout-status')).toMatchObject({ phase: 'released' });
    expect(createCount).toBe(1);
  });
  it('keeps the same payment and stock when Stripe status cannot be read', async () => {
    await hold(); await pay();
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network unavailable')));
    expect(await pay()).toMatchObject({ code: 'payment_resolving' });
    expect(await call('checkout-status')).toMatchObject({ code: 'payment_resolving' });
    expect(await hold(second)).toMatchObject({ code: 'temporarily_held' });
    expect(createCount).toBe(1);
  });
  it('serializes simultaneous buyers and reuses the winning attempt without resetting time', async () => {
    const results = await Promise.all([hold(), hold(second)]);
    expect(results.filter((r) => r.success)).toHaveLength(1);
    expect(results[1]).toMatchObject({ code: 'temporarily_held', remaining: 0 });
    const deadline = results[0].expiresAt;
    vi.setSystemTime(Date.now() + 120000);
    expect(await hold()).toMatchObject({ success: true, expiresAt: deadline, heldQuantity: 1 });
    expect(orders.has('store-inventory:v1:store')).toBe(false);
  });
  it('does not let direct or multi-item claims steal reserved units', async () => {
    await hold();
    expect(await call('claim', { sku: 'ticket', qty: 1, inventory })).toMatchObject({ success: false });
    expect(await call('claim-selection', { nextCounts: { ticket: 1 }, inventory })).toMatchObject({ success: false });
  });
  it('checks a selection atomically and reports genuine sellout separately', async () => {
    expect(await hold(first, { ticket: 2, mug: 1 } as any)).toMatchObject({ code: 'sold_out' });
    expect((await call('snapshot')).reservedCounts).toEqual({});
  });
  it('allows ten explicit extensions near expiry; duplicates do not consume time allowances', async () => {
    await hold();
    for (let index = 0; index < 10; index++) {
      vi.setSystemTime(Date.now() + 480000);
      const extended = await call('checkout-extend');
      expect(extended).toMatchObject({ success: true, extensionsRemaining: 9 - index });
      expect(await call('checkout-extend')).toMatchObject(index === 9 ? { code: 'extension_limit' } : { expiresAt: extended.expiresAt });
      vi.setSystemTime(Date.parse(extended.expiresAt) - 600000);
    }
  });
  it('releases an abandoned pre-payment hold when its alarm runs', async () => {
    await hold(); vi.setSystemTime(Date.now() + 601000);
    await coordinator.alarm();
    expect(await call('checkout-status')).toMatchObject({ phase: 'expired' });
    expect(await hold(second)).toMatchObject({ success: true });
  });
  it('reuses one frozen PaymentIntent for duplicate requests and rejects changed totals', async () => {
    await hold();
    expect(await pay()).toMatchObject({ success: true, paymentIntentId: 'pi_fixture' });
    expect(await pay()).toMatchObject({ success: true, paymentIntentId: 'pi_fixture' });
    expect(createCount).toBe(1);
    expect(await call('checkout-pay', { order: { orderHash: 'changed' } })).toMatchObject({ code: 'checkout_locked' });
  });
  it('recovers an ambiguous creation with the same request/key and keeps stock', async () => {
    await hold();
    const original = globalThis.fetch;
    vi.stubGlobal('fetch', vi.fn().mockRejectedValueOnce(new Error('response lost')).mockImplementation(original));
    expect(await pay()).toMatchObject({ code: 'payment_resolving' });
    expect(await hold(second)).toMatchObject({ success: false });
    vi.setSystemTime(Date.now() + 31000);
    expect(await pay()).toMatchObject({ success: true });
    const calls = (globalThis.fetch as any).mock.calls;
    expect(calls[0][1].headers['Idempotency-Key']).toBe(calls[1][1].headers['Idempotency-Key']);
    expect(calls[0][1].body).toBe(calls[1][1].body);
  });
  it('coalesces a slow in-flight creation even after its durable lease expires', async () => {
    await hold();
    const original = globalThis.fetch;
    let complete!: () => void;
    let started!: () => void;
    const waiting = new Promise<void>((resolve) => { complete = resolve; });
    const entered = new Promise<void>((resolve) => { started = resolve; });
    vi.stubGlobal('fetch', vi.fn(async (...args: Parameters<typeof fetch>) => {
      started(); await waiting; return original(...args);
    }));
    const firstRequest = pay();
    await entered;
    vi.setSystemTime(Date.now() + 31000);
    const retry = pay();
    await vi.advanceTimersByTimeAsync(1);
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    complete();
    const results = await Promise.all([firstRequest, retry]);
    expect(results.every((result) => result.paymentIntentId === 'pi_fixture')).toBe(true);
    expect(createCount).toBe(1);
  });
  it('cancels a payable intent before releasing expired inventory', async () => {
    await hold(); await pay(); vi.setSystemTime(Date.now() + 601000);
    await coordinator.alarm();
    expect(status).toBe('canceled');
    expect(await call('checkout-status')).toMatchObject({ phase: 'expired' });
    expect(await hold(second)).toMatchObject({ success: true });
  });
  it.each(['processing', 'succeeded'])('pins stock while Stripe reports %s, then commits success exactly once', async (providerStatus) => {
    await hold(); await pay(); status = providerStatus; vi.setSystemTime(Date.now() + 601000);
    expect(await call('checkout-release')).toMatchObject({ code: 'payment_resolving' });
    expect(await hold(second)).toMatchObject({ success: false });
    status = 'succeeded';
    await call('checkout-confirm'); await call('checkout-confirm');
    expect((await call('snapshot')).inventory.ticket.claimed).toBe(1);
  });
  it('keeps stock and schedules recovery after a cancel/success race or provider failure', async () => {
    await hold(); await pay(); cancelFails = true;
    expect(await call('checkout-release')).toMatchObject({ code: 'payment_resolving' });
    expect(await hold(second)).toMatchObject({ success: false });
    expect(storage.alarmAt).toBeGreaterThan(Date.now());
  });
  it('retries a failed canceled-order checkpoint before returning its capacity', async () => {
    await hold(); await pay();
    const orderPut = coordinator.env.STORE_STATE.put;
    let failCheckpoint = true;
    coordinator.env.STORE_STATE.put = vi.fn(async (key: string, value: string) => {
      if (key.startsWith('orders:') && failCheckpoint) {
        failCheckpoint = false;
        throw new Error('KV unavailable');
      }
      return orderPut(key, value);
    });
    expect(await call('checkout-release')).toMatchObject({ code: 'payment_resolving' });
    expect(status).toBe('canceled');
    expect(await hold(second)).toMatchObject({ success: false });
    expect(await call('checkout-release')).toMatchObject({ phase: 'released' });
    expect(JSON.parse(orders.get(`orders:store-order-${first}`)!)).toMatchObject({ status: 'payment_failed', payment: { status: 'canceled' } });
    expect(await hold(second)).toMatchObject({ success: true });
  });
  it('allows payment-stage extensions without exposing payable stock to lazy expiry', async () => {
    await hold(); await pay(); vi.setSystemTime(Date.now() + 481000);
    expect(await call('checkout-extend')).toMatchObject({ success: true, extensionsRemaining: 9 });
    vi.setSystemTime(Date.now() + 200000);
    expect(await hold(second)).toMatchObject({ success: false });
  });
  it('does not show artificial ticket holds for non-ticket checkout and can confirm empty inventory', async () => {
    await hold(first, {} as any);
    const response = await call('checkout-pay', { inventory, counts: {}, selection: 'cart-1', publishableKey: 'pk_test_fixture', params: { amount: 1000 }, order: { orderHash: 'hash-1', orderDraft: { totals: {} } } });
    expect(response).toMatchObject({ heldQuantity: 0, success: true });
    expect(await call('checkout-confirm')).toMatchObject({ confirmed: true });
  });
  it('commits a free ticket only once across retry and preserves a recovery checkpoint', async () => {
    await hold();
    const body = { selection: 'cart-1', counts: { ticket: 1 }, inventory, order: { orderToken: `store-order-${first}`, status: 'confirmed' } };
    expect(await call('checkout-free', body)).toMatchObject({ success: true });
    expect(await call('checkout-free', body)).toMatchObject({ success: true });
    expect((await call('snapshot')).inventory.ticket.claimed).toBe(1);
    expect(JSON.parse(orders.get(`orders:store-order-${first}`)!)).toMatchObject({ status: 'confirmed' });
  });
  it('does not overwrite fulfillment on free-order replay or after its checkpoint expires', async () => {
    await hold();
    const body = { selection: 'cart-1', counts: { ticket: 1 }, inventory, order: { orderToken: `store-order-${first}`, status: 'confirmed' } };
    await call('checkout-free', body);
    orders.set(`orders:store-order-${first}`, JSON.stringify({ ...body.order, checkedIn: true }));
    expect(await call('checkout-free', body)).toMatchObject({ order: { checkedIn: true } });
    vi.setSystemTime(Date.now() + 31 * 86400000);
    await coordinator.alarm();
    expect(JSON.parse(orders.get(`orders:store-order-${first}`)!)).toMatchObject({ checkedIn: true });
    expect(await hold()).toMatchObject({ phase: 'confirmed' });
    expect(createCount).toBe(0);
  });
  it('stops ambiguous creation retries before the provider idempotency window ends', async () => {
    await hold();
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('lost response')));
    await pay();
    vi.setSystemTime(Date.now() + 23 * 3600000);
    await coordinator.alarm();
    expect((globalThis.fetch as any).mock.calls).toHaveLength(1);
    const record = await storage.get(`checkout:${first}`);
    expect(record.phase).toBe('unresolved');
    expect(record.order).toBeUndefined();
    expect(await hold(second)).toMatchObject({ success: false });
  });
  it('blocks inventory rebuild while a checkout owns stock', async () => {
    await hold(); await pay();
    expect(await call('replace', { inventory })).toMatchObject({ success: false });
    expect(await hold(second)).toMatchObject({ success: false });
  });
});

describe('public checkout gateway', () => {
  async function checkoutGateway() {
    const { default: worker } = await import('../../worker/src/index.js');
    const inventoryStub = { fetch: (url: string, options: RequestInit) => coordinator.fetch(new Request(url, options)) };
    const env: any = { ...(coordinator as any).env,
      // Keep this lifecycle fixture purchasable when the real event is archived.
      STORE_CATALOG_JSON: JSON.stringify({ ...catalog, products: catalog.products.map((product) =>
        product.id === 'a-night-in-paradiso' ? { ...product, status: 'active' } : product) }),
      SITE_BASE: 'http://127.0.0.1:4002', CORS_ALLOWED_ORIGIN: 'http://127.0.0.1:4002',
      STRIPE_WEBHOOK_SECRET_TEST: 'whsec_fixture',
      ABANDONED_CART_TOKEN_SECRET: 'fixture_reminder_secret',
      STRIPE_PUBLISHABLE_KEY_TEST: 'pk_test_fixture', TAX_PROVIDER: 'flat', SALES_TAX_RATE: '0',
      OBSERVABILITY_SAMPLE_RATE: '0', STORE_EMAIL_DRY_RUN: 'true', ADMIN_SESSION_SECRET: 'fixture_admin_secret',
      RATELIMIT: { get: async () => null, put: async () => {} },
      STORE_INVENTORY_COORDINATOR: { idFromName: () => 'store', get: () => inventoryStub }
    };
    const background: Promise<unknown>[] = [];
    const request = (action: string, body: any, origin = 'http://127.0.0.1:4002') => worker.fetch(new Request(`http://127.0.0.1:8989/api/checkout/${action}`, {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    }), env, { waitUntil: (task: Promise<unknown>) => background.push(task) } as any);
    async function postWebhook(payload: string) {
      const timestamp = Math.floor(Date.now() / 1000);
      const encoder = new TextEncoder();
      const secret = await crypto.subtle.importKey('raw', encoder.encode(env.STRIPE_WEBHOOK_SECRET_TEST),
        { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
      const digest = await crypto.subtle.sign('HMAC', secret, encoder.encode(`${timestamp}.${payload}`));
      const signature = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
      const tasks: Promise<unknown>[] = [];
      try {
        return await worker.fetch(new Request('http://127.0.0.1:8989/webhooks/stripe', {
          method: 'POST', headers: { 'stripe-signature': `t=${timestamp},v1=${signature}`, 'Content-Type': 'application/json' }, body: payload
        }), env, { waitUntil: (task: Promise<unknown>) => tasks.push(task) } as any);
      } finally {
        await Promise.allSettled(tasks);
      }
    }
    return { env, inventoryStub, background, request, postWebhook };
  }

  it('requires a new shipping selection if the mixed-cart quote loses its signature service', async () => {
    const { env, request, inventoryStub } = await checkoutGateway();
    const parcel = { id: 'test-parcel', sku: 'test-parcel', price_cents: 1000, currency: 'USD',
      name: 'Parcel', fulfillment_type: 'physical', shippable: true, shipping: { weight_oz: 5, length_in: 18, width_in: 3, height_in: 3 } };
    const license = { id: 'test-license', sku: 'test-license', price_cents: 1000, currency: 'USD',
      name: 'License', fulfillment_type: 'digital', software_license: { product: 'ascii-vj-remix', seats: 1, billing: 'month' } };
    Object.assign(env, {
      STORE_CATALOG_JSON: JSON.stringify({ ...catalog, products: [parcel, license] }),
      SOFTWARE_CHECKOUT_ENABLED: 'true', SOFTWARE_LICENSING_ENABLED: 'true', LICENSING_SERVICE: {},
      LICENSING_ADMIN_SECRET: 'fixture', LICENSING_KEY_SECRET: 'f'.repeat(32), USPS_ENABLED: 'false'
    });
    const frozen: any[] = [];
    const original = inventoryStub.fetch;
    vi.spyOn(inventoryStub, 'fetch').mockImplementation(async (url, init) => {
      if (!url.endsWith('/checkout-pay')) return original(url, init);
      frozen.push(JSON.parse(String(init.body)).order.orderDraft);
      return Response.json({ success: true });
    });
    const cart = { attemptId: first, items: [parcel, license].map(({ id }) => ({ id, price: 10, quantity: 1 })),
      customer: { email: 'buyer@example.test' }, shippingAddress: { country: 'US', state: 'CO', postalCode: '80205' } };
    const stale = await request('intent', { ...cart, shippingOption: 'signature_required', shippingCents: 1070 });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ code: 'shipping_option_changed' });
    expect(frozen).toHaveLength(0);
    const reviewed = await request('intent', { ...cart, shippingOption: 'standard', shippingCents: 300 });
    expect(reviewed.status).toBe(200);
    expect(frozen).toHaveLength(1);
    expect(frozen[0]).toMatchObject({ shippingOption: 'standard', totals: { shippingCents: 300 } });
  });

  it.each(['ticket', 'contribution'])('checks origin, settles and reuses a paid %s attempt', async (kind) => {
    const { env, background, request, postWebhook } = await checkoutGateway();
    env.CARD_STATEMENT_NAME = 'New Shop';
    const contribution = kind === 'contribution';
    const cart = { attemptId: first, items: [contribution ? { id: 'support-paradiso', price: 25.37, customAmountCents: 2537, quantity: 1 } : { id: 'a-night-in-paradiso', price: 20, quantity: 1 }], customer: { email: 'fixture@example.com' }, ...(contribution ? { abandonedCartConsent: true } : { tipPercent: 5 }) };
    for (const action of ['hold', 'status', 'extend', 'release']) {
      for (const origin of ['https://untrusted.example', 'null']) {
        const rejected = await request(action, cart, origin);
        expect(rejected.status).toBe(403);
        expect(rejected.headers.get('cache-control')).toContain('no-store');
      }
      expect((await request(action, { ...cart, attemptId: 'guessable' })).status).toBe(400);
    }
    expect((await request('status', { attemptId: second })).status).toBe(404);
    expect((await request('hold', { ...cart, items: [{ id: 'a-night-in-paradiso', price: 0.01, quantity: 1 }] })).status).toBe(422);
    expect(createCount).toBe(0);
    const held = await request('hold', cart);
    expect(held.headers.get('cache-control')).toContain('no-store');
    expect(await held.json()).toMatchObject({ success: true, heldQuantity: contribution ? 0 : 1, items: [contribution ? { productId: 'support-paradiso', eventDetails: null } : { productId: 'a-night-in-paradiso', eventDetails: { venue: expect.any(String) } }] });
    const paid = await request('intent', cart);
    const creation = vi.mocked(fetch).mock.calls.find(([url, options]) =>
      String(url).endsWith('/payment_intents') && options?.method === 'POST');
    expect(new URLSearchParams(String(creation?.[1]?.body)).get('statement_descriptor_suffix')).toBe('NEW SHOP');
    env.CARD_STATEMENT_NAME = 'Renamed';
    expect(await paid.json()).toMatchObject({ success: true, orderToken: `store-order-${first}`, totals: { tipPercent: contribution ? 0 : 5, tipAmountCents: contribution ? 0 : 100 }, paymentIntentId: 'pi_fixture' });
    expect((await request('intent', cart)).status).toBe(200);
    expect(createCount).toBe(1);
    if (contribution) expect(providerAmount).toBe(2537);
    await Promise.all(background);
    if (contribution) {
      const reminder = [...orders.entries()].find(([key]) => key.startsWith('abandoned-cart:'));
      expect(reminder).toBeDefined();
      expect(JSON.parse(reminder![1]).resumeSnapshot.cart).toMatchObject({
        tipPercent: 0,
        items: [{ customAmountCents: 2537, price: 25.37, pricingMode: 'pay_what_you_want' }]
      });
    }
    const stored = JSON.parse(orders.get(`orders:store-order-${first}`)!);
    const intent = { id: 'pi_fixture', amount: stored.payment.amountCents, currency: 'usd', status: 'requires_payment_method',
      metadata: { checkoutProvider: 'first_party', orderToken: stored.orderToken, orderHash: stored.orderHash } };
    const webhook = (type: string, id: string) => postWebhook(JSON.stringify({ id, type, livemode: false, data: { object: intent } }));
    // A regional KV read can still see the pre-provider checkpoint after the DO committed its PaymentIntent.
    const stale=structuredClone(stored);delete stale.payment.paymentIntentId;
    orders.set(`orders:${stored.orderToken}`,JSON.stringify(stale));
    expect((await webhook('payment_intent.payment_failed', 'evt_decline')).status).toBe(200);
    intent.id='pi_foreign';
    expect((await webhook('payment_intent.payment_failed','evt_foreign')).status).toBe(409);
    intent.id='pi_fixture';
    expect((await call('checkout-status')).phase).toBe('payment');
    status = intent.status = 'succeeded';
    expect((await webhook('payment_intent.succeeded', 'evt_success')).status).toBe(200);
    expect((await webhook('payment_intent.succeeded', 'evt_success_replay')).status).toBe(200);
    expect(JSON.parse(orders.get(`orders:store-order-${first}`)!).status).toBe('confirmed');
    if (!contribution) expect((await call('snapshot')).inventory['a-night-in-paradiso'].claimed).toBe(1);
    else expect(JSON.parse(orders.get(`orders:store-order-${first}`)!).orderDraft.items[0]).toMatchObject({ unitPriceCents: 2537, fulfillmentType: 'service' });
  });

  async function pendingTicketWebhook(eventId: string) {
    const { env, inventoryStub, background, request, postWebhook } = await checkoutGateway();
    const ticket = 'a-night-in-paradiso';
    const cart = { attemptId: first, items: [{ id: ticket, quantity: 1 }], customer: { email: 'fixture@example.com' } };
    const holdResponse = await request('hold', cart);
    expect(await holdResponse.json()).toMatchObject({ success: true, heldQuantity: 1 });
    const payment = await (await request('intent', cart)).json();
    expect(payment).toMatchObject({ success: true, orderToken: `store-order-${first}`, paymentIntentId: 'pi_fixture' });
    await Promise.all(background);

    const orderKey = `orders:${payment.orderToken}`;
    const storedOrder = () => JSON.parse(orders.get(orderKey)!);
    const pending = storedOrder();
    expect(pending.status).toBe('payment_pending');
    const claimed = async () => (await call('snapshot')).inventory[ticket].claimed;
    expect(await claimed()).toBe(0);
    status = 'succeeded';
    const eventKey = `stripe-event:${eventId}`;
    const intent = {
      id: payment.paymentIntentId, status, amount: pending.payment.amountCents, currency: 'usd',
      metadata: { checkoutProvider: 'first_party', orderToken: payment.orderToken, orderHash: pending.orderHash }
    };
    const payload = JSON.stringify({ id: eventId, type: 'payment_intent.succeeded', livemode: false, data: { object: intent } });

    async function expectSettled() {
      expect([...orders.keys()].filter((key) => key.startsWith('orders:'))).toEqual([orderKey]);
      expect(storedOrder()).toMatchObject({
        orderToken: payment.orderToken, status: 'confirmed',
        payment: { status: 'succeeded', paymentIntentId: payment.paymentIntentId }
      });
      expect(await claimed()).toBe(1);
      expect(JSON.parse(orders.get(eventKey)!)).toMatchObject({ eventId, status: 'processed' });
    }
    return {
      env, kv: env.STORE_STATE, inventoryStub, orderKey, eventKey, storedOrder, claimed, expectSettled,
      deliver: () => postWebhook(payload)
    };
  }

  it.each(['inventory claim', 'confirmed order write'] as const)('recovers the same Stripe event after a crash following the %s', async (checkpoint) => {
    const eventId = 'evt_ticket_retry';
    const { kv, inventoryStub, orderKey, eventKey, storedOrder, claimed, deliver, expectSettled } = await pendingTicketWebhook(eventId);
    const put = kv.put.bind(kv);
    const inventoryFetch = inventoryStub.fetch.bind(inventoryStub);
    const crash = new Error('simulated worker termination');
    const fault = checkpoint === 'inventory claim'
      ? vi.spyOn(inventoryStub, 'fetch').mockImplementation(async (url, options) => {
        const response = await inventoryFetch(url, options);
        if (new URL(url).pathname === '/checkout-confirm' && response.ok) throw crash;
        return response;
      })
      : vi.spyOn(kv, 'put').mockImplementation(async (key, value, ...options) => {
        await put(key, value, ...options);
        if (key === orderKey && JSON.parse(value as string).status === 'confirmed') throw crash;
      });
    try {
      await expect(deliver()).rejects.toThrow(crash);
    } finally {
      fault.mockRestore();
    }
    expect(await claimed()).toBe(1);
    expect(storedOrder().status).toBe(checkpoint === 'inventory claim' ? 'payment_pending' : 'confirmed');
    expect(JSON.parse(orders.get(eventKey)!)).toMatchObject({ eventId, status: 'processing' });

    // Recreate the coordinator over the same persisted state before redelivery.
    coordinator = new StoreInventoryCoordinator({ storage } as never, coordinator.env);
    expect((await deliver()).status).toBe(409);
    vi.setSystemTime(Date.now() + 11 * 60_000);
    const replay = await deliver();
    expect(replay.status).toBe(200);
    expect(await replay.json()).toEqual({ received: true, storeOrder: 'confirmed' });
    await expectSettled();
  });

  async function deliverSimultaneously({ kv, eventKey, deliver }: Awaited<ReturnType<typeof pendingTicketWebhook>>) {
    const bothRead = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const observedMarkers: (string | null)[] = [];
    const get = kv.get.bind(kv);
    const reads = vi.spyOn(kv, 'get').mockImplementation(async (key, ...args) => {
      const value = await get(key, ...args);
      if (key === eventKey && observedMarkers.length < 2) {
        observedMarkers.push(value ?? null);
        if (observedMarkers.length === 2) bothRead.resolve();
        await release.promise;
      }
      return value;
    });

    const deliveries = [deliver(), deliver()];
    try {
      // An early response must fail the barrier check instead of leaving its peer waiting.
      await Promise.race([bothRead.promise, ...deliveries]);
      expect(observedMarkers).toEqual([null, null]);
      expect(orders.has(eventKey)).toBe(false);
      release.resolve();
      const statuses = (await Promise.all(deliveries)).map((response) => response.status);
      expect(statuses).toContain(200);
      for (const status of statuses) expect([200, 409]).toContain(status);
    } finally {
      release.resolve();
      await Promise.allSettled(deliveries);
      reads.mockRestore();
    }
  }

  it('settles one ticket when simultaneous deliveries both read a missing event marker', async () => {
    const event = await pendingTicketWebhook('evt_ticket_simultaneous');
    await deliverSimultaneously(event);
    await event.expectSettled();
  });

  it('retries one buyer receipt after simultaneous Stripe deliveries and a lost provider response', async () => {
    const event = await pendingTicketWebhook('evt_ticket_receipt');
    const { env, kv, storedOrder } = event;
    Object.assign(env, {
      EMAIL_OUTBOX_ENABLED: 'true', STORE_EMAIL_DRY_RUN: 'false', RESEND_API_KEY: 're_test_fixture',
      ORDERS_EMAIL_FROM: 'Store <orders@shop.test>'
    });

    // Accept one message per idempotency key. Lose the first response after recording acceptance.
    const accepted = new Map<string | null, string>();
    const sendReceipt = vi.fn(async (init: RequestInit) => {
      const key = new Headers(init.headers).get('Idempotency-Key');
      const loseResponse = accepted.size === 0;
      const id = accepted.get(key) ?? `email_${accepted.size + 1}`;
      accepted.set(key, id);
      if (loseResponse) throw new TypeError('Response lost after acceptance');
      return Response.json({ id });
    });
    const stripeStub = globalThis.fetch;
    vi.stubGlobal('fetch', (url: string, init: RequestInit) =>
      url === 'https://api.resend.com/emails' ? sendReceipt(init) : stripeStub(url, init));

    await deliverSimultaneously(event);
    await event.expectSettled();
    expect(sendReceipt).not.toHaveBeenCalled();
    const { orderToken, emailOutboxJobId: jobId } = storedOrder();
    expect(storedOrder()).toMatchObject({ emailQueued: true, emailSent: false, emailOutboxJobId: expect.any(String) });
    const receiptJobs = [...orders.entries()]
      .filter(([key]) => key.startsWith(EMAIL_OUTBOX_PREFIX))
      .map(([, value]) => JSON.parse(value))
      .filter((job) => job.kind === 'store_order');
    expect(receiptJobs).toHaveLength(1);
    expect(receiptJobs[0]).toMatchObject({ jobId, orderToken, status: 'pending', payload: { email: 'fixture@example.com' } });

    const jobKey = EMAIL_OUTBOX_PREFIX + jobId;
    const deliveryKey = EMAIL_DELIVERY_PREFIX + jobId;
    const providerKey = `store/${jobId}`;
    expect(await processEmailOutbox(env)).toMatchObject({ sent: 0, retried: 1 });
    const retry = await kv.get(jobKey, { type: 'json' });
    expect(retry).toMatchObject({ jobId, status: 'retry', attempts: 1 });
    expect(sendReceipt).toHaveBeenCalledTimes(1);
    expect(accepted.get(providerKey)).toBe('email_1');
    expect(storedOrder().emailSent).toBe(false);
    expect(orders.has(deliveryKey)).toBe(false);

    vi.setSystemTime(new Date(retry.nextAttemptAt));
    expect(await processEmailOutbox(env)).toMatchObject({ sent: 1, retried: 0 });
    expect(sendReceipt).toHaveBeenCalledTimes(2);
    const [firstAttempt, secondAttempt] = sendReceipt.mock.calls.map(([init]) => init);
    for (const attempt of [firstAttempt, secondAttempt]) {
      expect(new Headers(attempt.headers).get('Idempotency-Key')).toBe(providerKey);
    }
    expect(JSON.parse(String(firstAttempt.body))).toMatchObject({ to: 'fixture@example.com' });
    expect(secondAttempt.body).toBe(firstAttempt.body);
    expect(accepted.size).toBe(1);
    expect(orders.has(jobKey)).toBe(false);
    expect(await kv.get(deliveryKey, { type: 'json' })).toMatchObject({ status: 'accepted', providerId: 'email_1', orderToken });
    expect(storedOrder()).toMatchObject({ status: 'confirmed', emailSent: true, emailOutboxJobId: jobId });
  });
});
