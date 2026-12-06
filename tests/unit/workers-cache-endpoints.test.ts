import { afterEach, describe, expect, it, vi } from 'vitest';

import worker, {
  CachedAdminStoreOrderIndex,
  CachedAdminStoreReads,
  buildAdminStoreOrdersWorkersCachePurgeProps
} from '../../worker/src/index.js';
import {
  adminStoreReadCacheTagsForDomains
} from '../../worker/src/workers-cache-policy.js';

class MockKVNamespace {
  store = new Map<string, string>();
  metadata = new Map<string, unknown>();

  get = vi.fn(async (key: string | string[], options?: { type?: string }) => {
    if (Array.isArray(key)) {
      return new Map(key.map((keyName) => {
        const value = this.store.get(keyName);
        return [keyName, value === undefined ? null : (options?.type === 'json' ? JSON.parse(value) : value)];
      }));
    }
    if (!this.store.has(key)) return null;
    const value = this.store.get(key) as string;
    return options?.type === 'json' ? JSON.parse(value) : value;
  });

  put = vi.fn(async (key: string, value: string, options?: { metadata?: unknown }) => {
    this.store.set(key, value);
    if (options?.metadata !== undefined) this.metadata.set(key, options.metadata);
  });

  delete = vi.fn(async (key: string) => {
    this.store.delete(key);
    this.metadata.delete(key);
  });

  list = vi.fn(async ({ prefix = '', cursor }: { prefix?: string; cursor?: string } = {}) => {
    if (cursor) return { keys: [], list_complete: true, cursor: undefined };
    return {
      keys: Array.from(this.store.keys())
        .filter((key) => key.startsWith(prefix))
        .map((name) => ({ name, metadata: this.metadata.get(name) })),
      list_complete: true,
      cursor: undefined
    };
  });
}

const SITE_BASE = 'http://127.0.0.1:4002';
const WORKER_BASE = 'http://127.0.0.1:8989';
let nextIpOctet = 10;

function requestIp() {
  nextIpOctet += 1;
  return `127.0.0.${nextIpOctet}`;
}

function buildEnv(overrides: Record<string, unknown> = {}) {
  return {
    APP_MODE: 'test',
    SITE_BASE,
    WORKER_BASE,
    CORS_ALLOWED_ORIGIN: SITE_BASE,
    ADMIN_BOOTSTRAP_EMAILS: 'admin@example.com',
    ADMIN_USERS_JSON: JSON.stringify([{
      name: 'Admin User',
      email: 'admin@example.com',
      role: 'super_admin'
    }]),
    ADMIN_SESSION_SECRET: 'test_admin_session_secret',
    MAGIC_LINK_SECRET: 'test_magic_link_secret',
    ADMIN_SECRET: 'test_admin_secret',
    ADMIN_EXPOSE_LOGIN_LINK: 'true',
    WORKERS_CACHE_PURGE_SECRET: 'deploy_secret',
    WORKERS_CACHE_EVIDENCE_SECRET: 'evidence_secret',
    OBSERVABILITY_SAMPLE_RATE: '0',
    STORE_STATE: new MockKVNamespace(),
    RATELIMIT: new MockKVNamespace(),
    ...overrides
  } as any;
}

function buildCtx(cacheFetch = vi.fn()) {
  const waitUntilTasks: Promise<unknown>[] = [];
  return {
    waitUntilTasks,
    waitUntil: vi.fn((task: Promise<unknown>) => {
      waitUntilTasks.push(Promise.resolve(task));
    }),
    exports: {
      CachedAdminStoreReads: {
        fetch: cacheFetch
      }
    }
  } as any;
}

async function createAdminSession(env: any, ctx: any) {
  const startResponse = await worker.fetch(new Request(`${WORKER_BASE}/admin/auth/start`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: SITE_BASE,
      'CF-Connecting-IP': requestIp()
    },
    body: JSON.stringify({ email: 'admin@example.com', preferredLang: 'en' })
  }), env, ctx);
  expect(startResponse.status).toBe(200);
  const startBody = await startResponse.json();
  const token = new URL(String(startBody.loginUrl)).searchParams.get('admin_login') || '';
  expect(token).toBeTruthy();

  const exchangeResponse = await worker.fetch(new Request(`${WORKER_BASE}/admin/auth/exchange`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: SITE_BASE,
      'CF-Connecting-IP': requestIp()
    },
    body: JSON.stringify({ token })
  }), env, ctx);
  expect(exchangeResponse.status).toBe(200);
  const exchangeBody = await exchangeResponse.json();
  const setCookie = exchangeResponse.headers.get('Set-Cookie') || '';
  expect(setCookie).toContain('store_admin_session=');

  return {
    cookie: setCookie.split(';')[0],
    csrfToken: String(exchangeBody.csrfToken || ''),
    user: exchangeBody.user
  };
}

function cachedOrdersPayload() {
  return {
    user: null,
    scope: 'store',
    orders: [],
    fulfillments: [],
    totals: {
      orders: 0,
      fulfillmentRows: 0,
      totalCents: 0,
      ticketQuantity: 0,
      checkedInQuantity: 0,
      physicalQuantity: 0,
      digitalQuantity: 0
    },
    attendance: {
      totals: {
        eventCount: 0,
        orderCount: 0,
        quantity: 0,
        checkedInQuantity: 0,
        uncheckedQuantity: 0
      },
      events: []
    },
    page: {
      limit: 100,
      cursor: 0,
      nextCursor: null,
      returned: 0,
      matched: 0,
      matchedOrders: 0,
      scanned: 0,
      indexed: 0,
      truncated: false,
      cache: null,
      generatedAt: '2026-07-09T00:00:00.000Z'
    },
    filters: {
      status: 'confirmed',
      fulfillment: 'all',
      query: ''
    },
    writeBudget: {
      readOnly: true,
      kvReadsExpected: 0,
      kvWritesExpected: 0,
      kvListExpected: 0
    },
    generatedAt: '2026-07-09T00:00:00.000Z'
  };
}

function auditEvents(env: any) {
  return Array.from(env.STORE_STATE.store.entries())
    .filter(([key]) => String(key).startsWith('store-admin-audit:'))
    .map(([, value]) => JSON.parse(String(value)));
}

describe('Workers Cache admin endpoints', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('serves admin Orders from Workers Cache without forwarding credentials or admin identity', async () => {
    const env = buildEnv();
    const cacheFetch = vi.fn(async () => new Response(JSON.stringify(cachedOrdersPayload()), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Cf-Cache-Status': 'HIT'
      }
    }));
    const ctx = buildCtx(cacheFetch);
    const session = await createAdminSession(env, ctx);

    const response = await worker.fetch(new Request(`${WORKER_BASE}/admin/store/orders?status=Confirmed&limit=250&q=&locale=ES&ignored=1`, {
      headers: {
        Cookie: session.cookie,
        Origin: SITE_BASE,
        Authorization: 'Bearer browser-token-never-forward',
        'CF-Connecting-IP': requestIp()
      }
    }), env, ctx);

    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store, max-age=0');
    expect(response.headers.get('X-Store-Workers-Cache')).toBe('HIT');
    expect(response.headers.get('X-Store-Workers-Cache-Entry')).toBe('CachedAdminStoreReads');
    expect(response.headers.get('X-Store-Workers-Cache-Route')).toBe('orders');
    expect(cacheFetch).toHaveBeenCalledOnce();

    const [cacheRequest, cacheInit] = cacheFetch.mock.calls[0] as [Request, { props: Record<string, unknown> }];
    const cacheUrl = new URL(cacheRequest.url);
    expect(cacheUrl.origin).toBe('https://store-cache.internal');
    expect(cacheUrl.pathname).toBe('/admin/store/orders');
    expect(cacheUrl.searchParams.get('status')).toBe('confirmed');
    expect(cacheUrl.searchParams.get('limit')).toBe('100');
    expect(cacheUrl.searchParams.get('locale')).toBe('es');
    expect(cacheUrl.searchParams.has('q')).toBe(false);
    expect(cacheUrl.searchParams.has('ignored')).toBe(false);
    expect(cacheRequest.headers.has('Authorization')).toBe(false);
    expect(cacheRequest.headers.has('Cookie')).toBe(false);
    expect(cacheRequest.headers.has('x-store-admin-csrf')).toBe(false);
    expect(JSON.stringify(cacheInit.props)).not.toContain('admin@example.com');
    expect(cacheInit.props).toMatchObject({
      source: 'store-admin-read-cache-gateway',
      version: 2,
      routeId: 'orders',
      role: 'super_admin',
      scopeKey: 'super_admin',
      accessScope: 'store'
    });

    const body = await response.json();
    expect(body.user).toMatchObject({
      email: 'admin@example.com',
      role: 'super_admin'
    });
    expect(body.page.cache.workers).toMatchObject({
      enabled: true,
      entrypoint: 'CachedAdminStoreReads',
      status: 'HIT',
      bypass: ''
    });
  });

  it('bypasses Workers Cache for free-text admin Orders searches', async () => {
    const env = buildEnv();
    const cacheFetch = vi.fn();
    const ctx = buildCtx(cacheFetch);
    const session = await createAdminSession(env, ctx);

    const response = await worker.fetch(new Request(`${WORKER_BASE}/admin/store/orders?q=buyer@example.com`, {
      headers: {
        Cookie: session.cookie,
        Origin: SITE_BASE,
        'CF-Connecting-IP': requestIp()
      }
    }), env, ctx);

    expect(response.status).toBe(200);
    expect(response.headers.has('X-Store-Workers-Cache')).toBe(false);
    expect(cacheFetch).not.toHaveBeenCalled();
    const body = await response.json();
    expect(body.page.cache.workers).toMatchObject({
      enabled: true,
      entrypoint: 'CachedAdminStoreReads',
      status: 'unavailable',
      bypass: 'search_query'
    });
  });

  it('honors the admin Orders Workers Cache kill switch', async () => {
    const env = buildEnv({ WORKERS_CACHE_ADMIN_ORDERS_ENABLED: 'false' });
    const cacheFetch = vi.fn();
    const ctx = buildCtx(cacheFetch);
    const session = await createAdminSession(env, ctx);

    const response = await worker.fetch(new Request(`${WORKER_BASE}/admin/store/orders?status=confirmed`, {
      headers: {
        Cookie: session.cookie,
        Origin: SITE_BASE,
        'CF-Connecting-IP': requestIp()
      }
    }), env, ctx);

    expect(response.status).toBe(200);
    expect(cacheFetch).not.toHaveBeenCalled();
    const body = await response.json();
    expect(body.page.cache.workers).toMatchObject({
      enabled: false,
      entrypoint: 'CachedAdminStoreReads',
      status: 'disabled',
      bypass: 'disabled'
    });
  });

  it('honors the global Workers Cache kill switch', async () => {
    const env = buildEnv({ WORKERS_CACHE_ENABLED: 'false' });
    const cacheFetch = vi.fn();
    const ctx = buildCtx(cacheFetch);
    const session = await createAdminSession(env, ctx);

    const response = await worker.fetch(new Request(`${WORKER_BASE}/admin/store/orders?status=confirmed`, {
      headers: { Cookie: session.cookie, Origin: SITE_BASE, 'CF-Connecting-IP': requestIp() }
    }), env, ctx);

    expect(response.status).toBe(200);
    expect(cacheFetch).not.toHaveBeenCalled();
    const body = await response.json();
    expect(body.workersCache).toMatchObject({ enabled: false, bypass: 'disabled' });
  });

  it('returns a sanitized, rate-limited three-read warmup probe only to the evidence credential', async () => {
    const writeDataPoint = vi.fn();
    const env = buildEnv({ STORE_CACHE_METRICS: { writeDataPoint } });
    let reads = 0;
    const cacheFetch = vi.fn(async (request: Request) => {
      reads += 1;
      const noChange = new URL(request.url).searchParams.has('watermark');
      return new Response(JSON.stringify({
        ...cachedOrdersPayload(),
        ...(noChange ? { orders: undefined, fulfillments: undefined } : {}),
        watermark: 'orders-v2-0123456789abcdef',
        unchanged: noChange,
        writeBudget: {
          readOnly: true,
          workersRequestsExpected: 1,
          kvReadsExpected: reads <= 2 ? 1 : 0,
          kvWritesExpected: 0,
          kvListExpected: reads <= 2 ? 1 : 0
        }
      }), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Cf-Cache-Status': reads <= 2 ? 'MISS' : 'HIT'
        }
      });
    });
    const ctx = buildCtx(cacheFetch);
    const unauthorized = await worker.fetch(new Request(`${WORKER_BASE}/admin/workers-cache/evidence`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer wrong-secret',
        'Content-Type': 'application/json',
        'CF-Connecting-IP': requestIp()
      },
      body: JSON.stringify({ route: 'orders' })
    }), env, ctx);
    expect(unauthorized.status).toBe(401);
    expect(cacheFetch).not.toHaveBeenCalled();

    const response = await worker.fetch(new Request(`${WORKER_BASE}/admin/workers-cache/evidence`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer evidence_secret',
        'Content-Type': 'application/json',
        'CF-Connecting-IP': requestIp()
      },
      body: JSON.stringify({ route: 'orders' })
    }), env, ctx);
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store, max-age=0');
    expect(body).toMatchObject({
      schemaVersion: 1,
      route: 'orders',
      containsResponseBodies: false,
      containsCredentials: false,
      containsCustomerData: false,
      probe: {
        status: 'MISS',
        unchanged: false,
        writeBudget: { kvReadsExpected: 1, kvListExpected: 1 }
      },
      warmup: {
        status: 'MISS',
        unchanged: true,
        writeBudget: { kvReadsExpected: 1, kvListExpected: 1 }
      },
      repeat: {
        status: 'HIT',
        unchanged: true,
        writeBudget: { kvReadsExpected: 0, kvListExpected: 0 }
      },
      requestBudget: {
        probeReads: 3,
        fullLookupReads: 1,
        noChangeWarmupReads: 1,
        noChangeRepeatReads: 1,
        rateLimitKvReadsExpected: 1,
        rateLimitKvWritesExpected: 1
      }
    });
    expect(cacheFetch).toHaveBeenCalledTimes(3);
    expect(writeDataPoint).toHaveBeenCalledTimes(3);
    expect(JSON.stringify(body)).not.toContain('admin@example.com');
    expect(JSON.stringify(body)).not.toContain('store-order');
    expect(JSON.stringify(body)).not.toContain('evidence_secret');
  });

  it('fails closed when the cached entrypoint rejects the scoped evidence read', async () => {
    const env = buildEnv();
    const cacheFetch = vi.fn(async () => new Response(JSON.stringify({ error: 'Forbidden' }), {
      status: 403,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'private, no-store'
      }
    }));
    const response = await worker.fetch(new Request(`${WORKER_BASE}/admin/workers-cache/evidence`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer evidence_secret',
        'Content-Type': 'application/json',
        'CF-Connecting-IP': requestIp()
      },
      body: JSON.stringify({ route: 'orders' })
    }), env, buildCtx(cacheFetch));

    expect(response.status).toBe(403);
    expect(response.headers.get('Cache-Control')).toContain('private');
    expect(await response.json()).toEqual({ error: 'Forbidden' });
    expect(cacheFetch).toHaveBeenCalledTimes(1);
  });

  it('routes Analytics, Inventory, and Downloads through the cohesive cached entrypoint', async () => {
    const env = buildEnv();
    const cacheFetch = vi.fn(async (request: Request, init: { props: Record<string, unknown> }) => {
      const routeId = String(init.props.routeId || '');
      return new Response(JSON.stringify({
        scope: 'store',
        routeId,
        rows: [],
        files: [],
        page: {},
        writeBudget: { readOnly: true, kvWritesExpected: 0 }
      }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Cf-Cache-Status': 'HIT' }
      });
    });
    const ctx = buildCtx(cacheFetch);
    const session = await createAdminSession(env, ctx);

    for (const [path, routeId] of [
      ['/admin/store/analytics', 'analytics'],
      ['/admin/store/inventory', 'inventory'],
      ['/admin/store/downloads', 'downloads']
    ]) {
      const response = await worker.fetch(new Request(`${WORKER_BASE}${path}`, {
        headers: { Cookie: session.cookie, Origin: SITE_BASE, 'CF-Connecting-IP': requestIp() }
      }), env, ctx);
      expect(response.status).toBe(200);
      expect(response.headers.get('Cache-Control')).toBe('private, no-store, max-age=0');
      expect(response.headers.get('X-Store-Workers-Cache-Route')).toBe(routeId);
      const body = await response.json();
      expect(body.user.email).toBe('admin@example.com');
      expect(body.workersCache).toMatchObject({ routeId, status: 'HIT' });
      expect(body.writeBudget).toMatchObject({ workersRequestsExpected: 1 });
    }

    expect(cacheFetch).toHaveBeenCalledTimes(3);
    expect(cacheFetch.mock.calls.map((call) => new URL(String(call[0].url)).pathname)).toEqual([
      '/admin/store/analytics',
      '/admin/store/inventory',
      '/admin/store/downloads'
    ]);
    expect(cacheFetch.mock.calls.map((call) => call[1].props.routeId)).toEqual([
      'analytics', 'inventory', 'downloads'
    ]);
  });

  it('returns a minimal unchanged Orders payload for a matching non-PII watermark', async () => {
    const env = buildEnv({ WORKERS_CACHE_ENABLED: 'false' });
    env.STORE_STATE.store.set('orders:store-order-alpha', JSON.stringify({
      orderToken: 'store-order-alpha',
      status: 'confirmed',
      createdAt: '2026-07-09T12:00:00.000Z',
      confirmedAt: '2026-07-09T12:01:00.000Z',
      updatedAt: '2026-07-09T12:02:00.000Z',
      orderDraft: {
        status: 'confirmed',
        customer: { email: 'buyer@example.com', name: 'Private Buyer' },
        items: [{ id: 'line-1', sku: 'poster', quantity: 1, fulfillmentType: 'physical' }],
        totals: { totalCents: 2500, currency: 'USD' }
      }
    }));
    const ctx = buildCtx();
    const session = await createAdminSession(env, ctx);
    const headers = { Cookie: session.cookie, Origin: SITE_BASE, 'CF-Connecting-IP': requestIp() };
    const first = await worker.fetch(new Request(`${WORKER_BASE}/admin/store/orders?status=all`, { headers }), env, ctx);
    const firstBody = await first.json();
    expect(firstBody.unchanged).toBe(false);
    expect(firstBody.watermark).toMatch(/^orders-v2-[a-f0-9]{16}$/);
    expect(Array.isArray(firstBody.orders)).toBe(true);

    const second = await worker.fetch(new Request(
      `${WORKER_BASE}/admin/store/orders?status=all&watermark=${encodeURIComponent(firstBody.watermark)}`,
      { headers: { ...headers, 'CF-Connecting-IP': requestIp() } }
    ), env, ctx);
    const secondBody = await second.json();
    expect(secondBody).toMatchObject({
      unchanged: true,
      watermark: firstBody.watermark,
      latestKnownUpdatedAt: '2026-07-09T12:02:00.000Z'
    });
    expect(secondBody.orders).toBeUndefined();
    expect(secondBody.fulfillments).toBeUndefined();
  });

  it('applies one canonical product scope to Orders and Analytics', async () => {
    const env = buildEnv({
      WORKERS_CACHE_ENABLED: 'false',
      STORE_CATALOG_JSON: JSON.stringify({
        products: [
          { id: 'film-ticket', name: 'Film Ticket' },
          { id: 'zine', name: 'Zine' }
        ]
      })
    });
    env.STORE_STATE.store.set('orders:store-order-mixed', JSON.stringify({
      orderToken: 'store-order-mixed',
      status: 'confirmed',
      createdAt: '2026-07-09T12:00:00.000Z',
      updatedAt: '2026-07-09T12:02:00.000Z',
      payment: { required: true, status: 'succeeded', amountCents: 4200, currency: 'USD' },
      orderDraft: {
        status: 'confirmed',
        customer: { email: 'buyer@example.com', name: 'Private Buyer' },
        items: [
          {
            id: 'line-ticket',
            productId: 'film-ticket',
            sku: 'film-ticket-general',
            name: 'Film Ticket',
            quantity: 2,
            unitPriceCents: 1200,
            subtotalCents: 2400,
            fulfillmentType: 'ticket'
          },
          {
            id: 'line-zine',
            productId: 'zine',
            sku: 'zine',
            name: 'Zine',
            quantity: 1,
            unitPriceCents: 1800,
            subtotalCents: 1800,
            fulfillmentType: 'physical',
            shippable: true
          }
        ],
        totals: { subtotalCents: 4200, totalCents: 4200, itemCount: 3, currency: 'USD' }
      }
    }));
    const ctx = buildCtx();
    const session = await createAdminSession(env, ctx);
    const headers = { Cookie: session.cookie, Origin: SITE_BASE, 'CF-Connecting-IP': requestIp() };

    const ordersResponse = await worker.fetch(new Request(
      `${WORKER_BASE}/admin/store/orders?status=all&product=film-ticket`,
      { headers }
    ), env, ctx);
    const ordersBody = await ordersResponse.json();
    expect(ordersResponse.status).toBe(200);
    expect(ordersBody.filters.productId).toBe('film-ticket');
    expect(ordersBody.filterOptions.products).toEqual([
      { productId: 'film-ticket', name: 'Film Ticket' },
      { productId: 'zine', name: 'Zine' }
    ]);
    expect(ordersBody.orders[0].items).toHaveLength(1);
    expect(ordersBody.orders[0].items[0].productId).toBe('film-ticket');
    expect(ordersBody.fulfillments).toHaveLength(1);
    expect(ordersBody.totals.totalCents).toBe(2400);

    const analyticsResponse = await worker.fetch(new Request(
      `${WORKER_BASE}/admin/store/analytics?product=film-ticket`,
      { headers: { ...headers, 'CF-Connecting-IP': requestIp() } }
    ), env, ctx);
    const analyticsBody = await analyticsResponse.json();
    expect(analyticsResponse.status).toBe(200);
    expect(analyticsBody.totals.revenueCents).toBe(2400);
    expect(analyticsBody.totals.itemQuantity).toBe(2);
    expect(analyticsBody.breakdowns.products).toEqual([
      { key: 'Film Ticket', count: 1, quantity: 2, revenueCents: 2400 }
    ]);
  });

  it('reuses one shared cached index across immediate Orders query variants', async () => {
    const env = buildEnv();
    for (let index = 0; index < 417; index += 1) {
      const orderToken = `store-order-shared-${String(index).padStart(3, '0')}`;
      env.STORE_STATE.store.set(`orders:${orderToken}`, JSON.stringify({
        orderToken,
        status: 'confirmed',
        createdAt: '2026-07-10T12:00:00.000Z',
        updatedAt: '2026-07-10T12:01:00.000Z',
        orderDraft: {
          status: 'confirmed',
          items: [{ id: `line-${index}`, sku: 'poster', quantity: 1, fulfillmentType: 'physical' }],
          totals: { totalCents: 2500, currency: 'USD' }
        }
      }));
    }
    const ctx = buildCtx();
    let cachedIndexResponse: Response | null = null;
    const indexHandler = vi.fn(async (request: Request, props: Record<string, unknown>) => {
      const generated = await CachedAdminStoreOrderIndex.fetch(request, env, { ...ctx, props });
      const headers = new Headers(generated.headers);
      headers.set('Cf-Cache-Status', 'MISS');
      const response = new Response(await generated.arrayBuffer(), { status: generated.status, headers });
      cachedIndexResponse = response.clone();
      return response;
    });
    const indexFactory = vi.fn(({ props }: { props: Record<string, unknown> }) => ({
      fetch: async (request: Request) => {
        if (!cachedIndexResponse) return indexHandler(request, props);
        const headers = new Headers(cachedIndexResponse.headers);
        headers.set('Cf-Cache-Status', 'HIT');
        return new Response(await cachedIndexResponse.clone().arrayBuffer(), {
          status: cachedIndexResponse.status,
          headers
        });
      }
    }));
    const readsFactory = vi.fn(({ props }: { props: Record<string, unknown> }) => ({
      fetch: async (request: Request) => {
        const generated = await CachedAdminStoreReads.fetch(request, env, {
          ...ctx,
          props,
          exports: { CachedAdminStoreOrderIndex: indexFactory }
        });
        const headers = new Headers(generated.headers);
        headers.set('Cf-Cache-Status', 'MISS');
        return new Response(await generated.arrayBuffer(), { status: generated.status, headers });
      }
    }));
    ctx.exports.CachedAdminStoreReads = readsFactory;
    const session = await createAdminSession(env, ctx);
    const headers = { Cookie: session.cookie, Origin: SITE_BASE, 'CF-Connecting-IP': requestIp() };

    const first = await worker.fetch(new Request(`${WORKER_BASE}/admin/store/orders?status=all`, { headers }), env, ctx);
    const firstBody = await first.json();
    const second = await worker.fetch(new Request(
      `${WORKER_BASE}/admin/store/orders?status=all&watermark=${encodeURIComponent(firstBody.watermark)}`,
      { headers: { ...headers, 'CF-Connecting-IP': requestIp() } }
    ), env, ctx);
    const secondBody = await second.json();
    const bulkCalls = env.STORE_STATE.get.mock.calls.filter(([key]) => Array.isArray(key));

    expect(first.status).toBe(200);
    expect(firstBody.writeBudget).toMatchObject({
      workersRequestsExpected: 2,
      kvReadsExpected: 417,
      kvListExpected: 1
    });
    expect(second.status).toBe(200);
    expect(secondBody).toMatchObject({
      unchanged: true,
      writeBudget: {
        workersRequestsExpected: 2,
        kvReadsExpected: 0,
        kvListExpected: 0
      }
    });
    expect(indexFactory).toHaveBeenCalledTimes(2);
    expect(indexHandler).toHaveBeenCalledOnce();
    expect(bulkCalls.map(([keys]) => keys.length)).toEqual([100, 100, 100, 100, 17]);
  });

  it('rebuilds the 417-order index with bounded bulk reads while preserving billed read counts', async () => {
    const env = buildEnv({ WORKERS_CACHE_ENABLED: 'false' });
    for (let index = 0; index < 417; index += 1) {
      const orderToken = `store-order-bulk-${String(index).padStart(3, '0')}`;
      env.STORE_STATE.store.set(`orders:${orderToken}`, JSON.stringify({
        orderToken,
        status: 'confirmed',
        createdAt: '2026-07-10T12:00:00.000Z',
        updatedAt: '2026-07-10T12:01:00.000Z',
        orderDraft: {
          status: 'confirmed',
          items: [{ id: `line-${index}`, sku: 'poster', quantity: 1, fulfillmentType: 'physical' }],
          totals: { totalCents: 2500, currency: 'USD' }
        }
      }));
    }
    const ctx = buildCtx();
    const session = await createAdminSession(env, ctx);

    const response = await worker.fetch(new Request(`${WORKER_BASE}/admin/store/orders?status=all`, {
      headers: { Cookie: session.cookie, Origin: SITE_BASE, 'CF-Connecting-IP': requestIp() }
    }), env, ctx);
    const body = await response.json();
    const bulkCalls = env.STORE_STATE.get.mock.calls.filter(([key]) => Array.isArray(key));
    const individualOrderCalls = env.STORE_STATE.get.mock.calls.filter(([key]) => (
      typeof key === 'string' && key.startsWith('orders:')
    ));

    expect(response.status).toBe(200);
    expect(bulkCalls.map(([keys]) => keys.length)).toEqual([100, 100, 100, 100, 17]);
    expect(individualOrderCalls).toEqual([]);
    expect(body.page).toMatchObject({ scanned: 417, indexed: 417, truncated: false });
    expect(body.writeBudget).toMatchObject({ kvReadsExpected: 417, kvListExpected: 1 });
  });

  it('falls back to individual order reads for local KV adapters without bulk support', async () => {
    const env = buildEnv({ WORKERS_CACHE_ENABLED: 'false' });
    for (let index = 0; index < 3; index += 1) {
      const orderToken = `store-order-legacy-${index}`;
      env.STORE_STATE.store.set(`orders:${orderToken}`, JSON.stringify({
        orderToken,
        status: 'confirmed',
        orderDraft: { status: 'confirmed', items: [], totals: { totalCents: 0, currency: 'USD' } }
      }));
    }
    const originalGet = env.STORE_STATE.get.getMockImplementation();
    env.STORE_STATE.get = vi.fn(async (key: string | string[], options?: { type?: string }) => (
      Array.isArray(key) ? null : originalGet?.(key, options)
    ));
    const ctx = buildCtx();
    const session = await createAdminSession(env, ctx);

    const response = await worker.fetch(new Request(`${WORKER_BASE}/admin/store/orders?status=all`, {
      headers: { Cookie: session.cookie, Origin: SITE_BASE, 'CF-Connecting-IP': requestIp() }
    }), env, ctx);
    const body = await response.json();
    const individualOrderCalls = env.STORE_STATE.get.mock.calls.filter(([key]) => (
      typeof key === 'string' && key.startsWith('orders:')
    ));

    expect(response.status).toBe(200);
    expect(individualOrderCalls).toHaveLength(3);
    expect(body.page).toMatchObject({ scanned: 3, indexed: 3 });
    expect(body.writeBudget).toMatchObject({ kvReadsExpected: 3, kvListExpected: 1 });
  });

  it('falls back to KV order scanning when the Workers Cache entrypoint is unavailable', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const env = buildEnv();
    const cacheFetch = vi.fn().mockRejectedValue(new Error('cache unavailable'));
    const ctx = buildCtx(cacheFetch);
    const session = await createAdminSession(env, ctx);

    const response = await worker.fetch(new Request(`${WORKER_BASE}/admin/store/orders?status=confirmed`, {
      headers: {
        Cookie: session.cookie,
        Origin: SITE_BASE,
        'CF-Connecting-IP': requestIp()
      }
    }), env, ctx);

    expect(response.status).toBe(200);
    expect(cacheFetch).toHaveBeenCalledOnce();
    expect(warn.mock.calls.some((call) => (
      call.includes('Admin Store orders Workers Cache bypassed:') &&
      call.includes('cache unavailable')
    ))).toBe(true);
    const body = await response.json();
    expect(body.page.cache.workers).toMatchObject({
      enabled: true,
      entrypoint: 'CachedAdminStoreReads',
      status: 'unavailable',
      bypass: 'entrypoint_unavailable'
    });
  });

  it('keeps mutations successful and records bounded diagnostics when background purge fails', async () => {
    const env = buildEnv();
    const cacheFetch = vi.fn().mockRejectedValue(new Error('synthetic purge outage'));
    const ctx = buildCtx(cacheFetch);
    const session = await createAdminSession(env, ctx);
    const response = await worker.fetch(new Request(`${WORKER_BASE}/admin/store/marketing/referrals`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: session.cookie,
        Origin: SITE_BASE,
        'x-store-admin-csrf': session.csrfToken,
        'CF-Connecting-IP': requestIp()
      },
      body: JSON.stringify({
        code: 'cache-test',
        referrer: 'Cache Test',
        url: `${SITE_BASE}/?ref=cache-test`
      })
    }), env, ctx);

    expect(response.status).toBe(200);
    expect((await response.json()).success).toBe(true);
    await Promise.all(ctx.waitUntilTasks);
    const failure = JSON.parse(env.STORE_STATE.store.get('workers-cache-purge-failure:recent') || '{}');
    expect(failure).toMatchObject({
      entrypoint: 'CachedAdminStoreReads',
      domains: ['marketing'],
      status: 0,
      error: 'synthetic purge outage'
    });
    expect(JSON.stringify(failure)).not.toContain('admin@example.com');
    expect(JSON.stringify(failure)).not.toContain('Cache Test');
  });

  it('returns a bounded purge failure when the cache binding throws synchronously', async () => {
    const env = buildEnv();
    const cacheFetch = vi.fn(() => {
      throw new Error('synthetic synchronous binding failure');
    });
    const ctx = buildCtx(cacheFetch);
    const session = await createAdminSession(env, ctx);

    const response = await worker.fetch(new Request(`${WORKER_BASE}/admin/workers-cache/purge`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: session.cookie,
        Origin: SITE_BASE,
        'x-store-admin-csrf': session.csrfToken,
        'CF-Connecting-IP': requestIp()
      },
      body: JSON.stringify({ target: 'admin_orders', source: 'dashboard' })
    }), env, ctx);

    expect(response.status).toBe(502);
    const body = await response.json();
    expect(body).toMatchObject({
      success: false,
      target: 'admin_orders',
      purges: [expect.objectContaining({
        ok: false,
        status: 0,
        error: 'synthetic synchronous binding failure'
      })]
    });
    expect(auditEvents(env)[0]).toMatchObject({
      action: 'workers_cache:purge',
      target: 'admin_orders'
    });
  });

  it('allows a super-admin session with CSRF to purge known Workers Cache tags', async () => {
    const env = buildEnv();
    const cacheFetch = vi.fn(async () => new Response(JSON.stringify({
      ok: true,
      purgedAt: '2026-07-09T00:00:00.000Z'
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    }));
    const ctx = buildCtx(cacheFetch);
    const session = await createAdminSession(env, ctx);

    const response = await worker.fetch(new Request(`${WORKER_BASE}/admin/workers-cache/purge`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: session.cookie,
        Origin: SITE_BASE,
        'x-store-admin-csrf': session.csrfToken,
        'CF-Connecting-IP': requestIp()
      },
      body: JSON.stringify({ target: 'admin_orders', source: 'dashboard button' })
    }), env, ctx);

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({
      success: true,
      target: 'admin_orders'
    });
    expect(body.purges[0]).toMatchObject({
      ok: true,
      entrypoint: 'CachedAdminStoreReads',
      tags: adminStoreReadCacheTagsForDomains(['orders', 'order-index'])
    });
    expect(cacheFetch).toHaveBeenCalledWith(expect.objectContaining({ method: 'POST' }), {
      props: buildAdminStoreOrdersWorkersCachePurgeProps()
    });

    expect(auditEvents(env)[0]).toMatchObject({
      action: 'workers_cache:purge',
      adminEmail: 'admin@example.com',
      adminRole: 'super_admin',
      authSource: 'admin_session',
      target: 'admin_orders',
      purgeSource: 'dashboard-button'
    });
  });

  it('searches new audit events from redacted KV metadata without per-event value reads', async () => {
    const env = buildEnv();
    const cacheFetch = vi.fn(async () => new Response(JSON.stringify({
      ok: true,
      purgedAt: '2026-07-09T00:00:00.000Z'
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    const ctx = buildCtx(cacheFetch);
    const session = await createAdminSession(env, ctx);

    const purgeResponse = await worker.fetch(new Request(`${WORKER_BASE}/admin/workers-cache/purge`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: session.cookie,
        Origin: SITE_BASE,
        'x-store-admin-csrf': session.csrfToken,
        'CF-Connecting-IP': requestIp()
      },
      body: JSON.stringify({ target: 'admin_orders', source: 'audit metadata test' })
    }), env, ctx);
    expect(purgeResponse.status).toBe(200);

    const [auditKey] = Array.from(env.STORE_STATE.store.keys()).filter((key) => key.startsWith('store-admin-audit:'));
    expect(env.STORE_STATE.metadata.get(auditKey)).toEqual(expect.objectContaining({
      action: 'workers_cache:purge',
      adminEmail: 'admin@example.com'
    }));
    expect(env.STORE_STATE.metadata.get(auditKey)).not.toHaveProperty('purgeSource');
    env.STORE_STATE.get.mockClear();

    const auditResponse = await worker.fetch(new Request(`${WORKER_BASE}/admin/audit?action=workers_cache`, {
      headers: {
        Cookie: session.cookie,
        Origin: SITE_BASE,
        'CF-Connecting-IP': requestIp()
      }
    }), env, ctx);
    expect(auditResponse.status).toBe(200);
    expect(await auditResponse.json()).toMatchObject({
      rows: [expect.objectContaining({ action: 'workers_cache:purge' })],
      page: { valueReads: 0 },
      writeBudget: { kvReadsExpected: 0, kvListExpected: 1 }
    });
    expect(env.STORE_STATE.get.mock.calls.some(([key]) => String(key).startsWith('store-admin-audit:'))).toBe(false);
  });

  it('applies the audit row size after filtering and returns all matches within the scan bound', async () => {
    const env = buildEnv();
    const ctx = buildCtx();
    const session = await createAdminSession(env, ctx);
    for (let index = 0; index < 300; index++) {
      const action = index < 275 ? 'store_product:update' : 'workers_cache:purge';
      const metadata = { action, createdAt: '2026-12-05T12:00:00Z', adminEmail: 'admin@example.com' };
      await env.STORE_STATE.put('store-admin-audit:' + index, '{}', { metadata });
    }
    for (const [limit, returned] of [['25', 25], ['999', 250], ['all', 275]] as const) {
      const url = new URL('/admin/audit', WORKER_BASE);
      url.searchParams.set('action', 'store_product');
      url.searchParams.set('limit', limit);
      const response = await worker.fetch(new Request(url, {
        headers: { Cookie: session.cookie, Origin: SITE_BASE, 'CF-Connecting-IP': requestIp() }
      }), env, ctx);
      expect(response.status).toBe(200);
      const data = await response.json();
      expect(data.page).toMatchObject({ matched: 275, returned, valueReads: 0 });
      expect(data.rows).toHaveLength(returned);
    }
  });

  it('allows deploy-secret cache purges without storing the secret in audit data', async () => {
    const purgeSecret = 's3cr3t-cache-purge-token';
    const env = buildEnv({ WORKERS_CACHE_PURGE_SECRET: purgeSecret });
    const cacheFetch = vi.fn(async () => new Response(JSON.stringify({
      ok: true,
      purgedAt: '2026-07-09T00:00:00.000Z'
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    }));
    const ctx = buildCtx(cacheFetch);

    const response = await worker.fetch(new Request(`${WORKER_BASE}/admin/workers-cache/purge`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${purgeSecret}`,
        Origin: SITE_BASE,
        'CF-Connecting-IP': requestIp()
      },
      body: JSON.stringify({ target: 'all-known', source: 'deploy workflow 1' })
    }), env, ctx);

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({
      success: true,
      target: 'all_known'
    });

    const [purgeRequest, purgeInit] = cacheFetch.mock.calls[0] as [Request, { props: Record<string, unknown> }];
    expect(purgeRequest.url).toBe(
      'https://store-cache.internal/__store-cache/admin-reads/purge?domains=analytics%2Cdownloads%2Cinventory%2Cmarketing%2Corder-index%2Corders%2Cproducts'
    );
    expect(purgeRequest.method).toBe('POST');
    expect(purgeInit.props).toEqual(buildAdminStoreOrdersWorkersCachePurgeProps());

    const events = auditEvents(env);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      action: 'workers_cache:purge',
      adminEmail: 'deploy@github-actions',
      adminRole: 'super_admin',
      authSource: 'deploy_secret',
      target: 'all_known',
      purgeSource: 'deploy-workflow-1'
    });
    expect(JSON.stringify(events[0])).not.toContain(purgeSecret);
  });
});
