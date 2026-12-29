import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { expectNoHorizontalOverflow } from './helpers/mobile';
import { gotoDomReady } from './helpers/navigation';
import { applyTextScale, waitForStableRendering } from './helpers/rendering';

const WORKER_BASE = process.env.PLAYWRIGHT_WORKER_BASE_URL || 'http://127.0.0.1:8989';
const SITE_BASE = process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:4002';
const JSON_HEADERS = {
  'content-type': 'application/json',
  'access-control-allow-origin': SITE_BASE,
  'access-control-allow-credentials': 'true'
};
const axePath = path.resolve(process.cwd(), 'node_modules', 'axe-core', 'axe.min.js');
const performanceBudgets = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'config', 'performance-budgets.json'), 'utf8')).dashboard;

type AdminRole = 'super_admin' | 'limited_admin';

const SUPER_ADMIN_EMAIL = 'admin@example.com';
const LIMITED_ADMIN_EMAIL = 'creator@example.com';
const OTHER_ADMIN_EMAIL = 'other-admin@example.com';
const NEW_ADMIN_EMAIL = 'editor@example.com';
const TICKET_ORDER_TOKEN = 'store-order-ticket-e2e';
const DIGITAL_ORDER_TOKEN = 'store-order-digital-e2e';
const DEMO_ORDER_TOKEN = 'store-order-local-demo-all';
const TICKET_BUYER_NAME = 'Ticket Buyer';
const TICKET_BUYER_EMAIL = 'ticket-buyer@example.com';
const DIGITAL_BUYER_NAME = 'Download Buyer';
const DIGITAL_BUYER_EMAIL = 'download-buyer@example.com';
const DEMO_BUYER_NAME = 'Demo Customer';
const DEMO_BUYER_EMAIL = 'demo@example.com';
const TICKET_ITEM_ID = 'fronteras-ticket-general';
const DIGITAL_ITEM_ID = 'fronteras-download';
const DEMO_DIGITAL_ITEM_ID = 'demo-digital-download';
const DEMO_TICKET_ITEM_ID = 'demo-ticket-general';
const DEMO_RSVP_ITEM_ID = 'demo-rsvp';
const RSVP_ITEM_ID = 'rsvp-1';

function withFieldHelp<T extends { label: string; help?: string }>(row: T): T {
  return {
    ...row,
    help: row.help || `Explains the ${row.label} field.`
  };
}

function settingsRow(row: Record<string, any>) {
  return withFieldHelp(row as { label: string; help?: string });
}

async function runAxe(page: any, selector = '') {
  await page.route('**/__axe-core.js', async (route: any) => {
    await route.fulfill({
      path: axePath,
      contentType: 'application/javascript'
    });
  });
  await page.addScriptTag({ url: '/__axe-core.js' });
  return page.evaluate(async (contextSelector: string) => {
    const context = contextSelector ? document.querySelector(contextSelector) : document;
    if (!context) throw new Error(`Missing axe context: ${contextSelector}`);
    return (window as any).axe.run(context, {
      rules: {
        'color-contrast': { enabled: false }
      }
    });
  }, selector);
}

async function expectNoAxeViolations(page: any, selector = '') {
  const results = await runAxe(page, selector);
  expect(
    results.violations,
    results.violations.map((violation: any) => `${violation.id}: ${violation.help}`).join('\n')
  ).toEqual([]);
}

async function routeAdminWorker(page: any, options: { role?: AdminRole; productStatus?: string; localCatalog?: boolean; productsPayload?: ReturnType<typeof storeProductsPayload> } = {}) {
  const role = options.role || 'super_admin';
  const calls: Record<string, any> = {
    authStart: [],
    authExchange: [],
    adminSessions: [],
    adminSessionRevokes: [],
    summary: [],
    settings: [],
    settingsPreview: [],
    settingsPublish: [],
    workersCachePurges: [],
    logoUploads: [],
    imageUploads: [],
    adminUsersSave: [],
    addOnInventory: [],
    storeHealth: [],
    planUsage: [],
    storeAnalytics: [],
    storeMarketingReferrals: [],
    storeMarketingAbandonedHealth: [],
    storeMarketingAbandonedSuppression: [],
    storeEventFollowupProducts: [],
    storeEventFollowupPreviews: [],
    storeMarketingDrafts: [],
    auditCsv: [],
    auditSearch: [],
    performanceObservability: [],
    storeReconciliationCsv: [],
    storeOrders: [],
    storeOrderCsv: [],
    storeAttendeeCsv: [],
    storeSnipcartImports: [],
    storeOrderCheckIns: [],
    storeOrderDownloadAccesses: [],
    storeDownloadAbuse: [],
    storeProducts: [],
    storeCoupons: [],
    storeProductMedia: [],
    storeProductPreviews: [],
    storeProductPublishes: [],
    storeDeployments: [],
    storeDeploymentDelayMs: 0,
    storeDeploymentConclusion: 'success',
    storeDeploymentRequestedAt: new Date().toISOString(),
    storeProductEvents: [],
    storeProductBulkPublishes: [],
    storeProductOrders: [],
    storeProductSavedOrder: [],
    storeDownloads: [],
    storeDownloadUploads: [],
    storeDownloadCreates: [],
    storeDownloadDeletes: [],
    storeInventoryWrites: [],
    expireSession: false
  };
  const requestedDeployment = {
    state: 'requested',
    commitSha: 'a'.repeat(40),
    workflow: 'deploy.yml',
    requestedAt: calls.storeDeploymentRequestedAt
  };
  const completedDeployment = {
    found: true,
    runId: 32859642847,
    status: 'completed',
    conclusion: 'success',
    requestedAt: calls.storeDeploymentRequestedAt,
    createdAt: '2026-08-25T14:27:48.000Z',
    startedAt: '2026-08-25T14:28:00.000Z',
    updatedAt: '2026-08-25T14:29:06.000Z',
    durationMs: 66000,
    elapsedMs: 79000,
    url: 'https://github.com/dustwave/store/actions/runs/32859642847'
  };
  const user = {
    email: role === 'super_admin' ? SUPER_ADMIN_EMAIL : LIMITED_ADMIN_EMAIL,
    role,
    accessScopes: role === 'super_admin' ? [] : ['store']
  };
  const checkIns: Record<string, any> = {};
  let activeSessions = [{
    id: 'a'.repeat(64),
    email: OTHER_ADMIN_EMAIL,
    role: 'super_admin',
    source: 'magic_link',
    createdAt: '2026-06-11T11:00:00.000Z',
    expiresAt: '2026-06-11T19:00:00.000Z',
    client: { browser: 'Safari', operatingSystem: 'macOS', device: 'Desktop' },
    networkId: 'network123456789'
  }];

  await page.route(/^http:\/\/127\.0\.0\.1:(8989|8787)\/admin\//, async (route: any) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const body = request.postData() ? JSON.parse(request.postData() || '{}') : {};
    const fulfillJson = (payload: Record<string, any>, status = 200, extraHeaders: Record<string, string> = {}) => route.fulfill({
      status,
      headers: { ...JSON_HEADERS, ...extraHeaders },
      body: JSON.stringify(payload)
    });

    if (url.pathname === '/admin/store/licenses/config') return fulfillJson({ enabled: false, paidActions: role === 'super_admin' });
    if (url.pathname === '/admin/session') {
      return fulfillJson({ error: 'Unauthorized' }, 401);
    }
    if (url.pathname === '/admin/sessions' && method === 'GET') {
      calls.adminSessions.push({ method });
      return fulfillJson({
        active: activeSessions,
        recent: activeSessions.map((session) => ({ ...session, active: true })),
        retentionDays: 30,
        privacy: { storesFullIp: false, storesFullUserAgent: false, storesPreciseLocation: false }
      });
    }
    if (url.pathname === '/admin/sessions/revoke' && method === 'POST') {
      calls.adminSessionRevokes.push(body);
      activeSessions = activeSessions.filter((session) => session.id !== body.id);
      return fulfillJson({ success: true, revoked: { id: body.id, email: OTHER_ADMIN_EMAIL } });
    }
    if (url.pathname === '/admin/auth/start') {
      calls.authStart.push(body);
      return fulfillJson({ success: true, sent: false, loginUrl: `${SITE_BASE}/admin/?admin_login=test-token` });
    }
    if (url.pathname === '/admin/auth/exchange') {
      calls.authExchange.push(body);
      return fulfillJson({
        success: true,
        user,
        csrfToken: 'csrf-test-token',
        expiresAt: '2026-06-11T23:00:00.000Z'
      }, 200, {
        'set-cookie': 'store_admin_session=session-test; Path=/admin; HttpOnly; SameSite=Lax'
      });
    }
    if (calls.expireSession) {
      return fulfillJson({ error: 'Unauthorized' }, 401);
    }
    if (url.pathname === '/admin/dashboard/summary') {
      calls.summary.push({ method });
      return fulfillJson({
        user,
        scope: 'store',
        totals: {
          orders: 1,
          products: 1,
          inventoryRows: 1
        },
        writeBudget: { readOnly: true, kvWritesExpected: 0 }
      });
    }
    if (url.pathname === '/admin/store/health' && method === 'GET') {
      calls.storeHealth.push({ method });
      return fulfillJson(storeHealthPayload());
    }
    if (url.pathname === '/admin/plan-usage' && method === 'GET') {
      calls.planUsage.push({ method });
      return fulfillJson(planUsagePayload());
    }
    if (url.pathname === '/admin/observability/performance' && method === 'GET') {
      calls.performanceObservability.push(Object.fromEntries(url.searchParams.entries()));
      return fulfillJson({
        sampleRate: 0.1,
        slowRoutes: [{ date: '2026-06-11', operation: 'store_order_fulfillment', count: 20, p50Ms: 50, p95Ms: 250, p99Ms: 500, maxMs: 412 }]
      });
    }
    if (url.pathname === '/admin/store/analytics' && method === 'GET') {
      const params = Object.fromEntries(url.searchParams.entries());
      calls.storeAnalytics.push(params);
      return fulfillJson(storeAnalyticsPayload(params));
    }
    if (url.pathname === '/admin/store/marketing/referrals' && method === 'GET') {
      calls.storeMarketingReferrals.push({ method });
      return fulfillJson({
        scope: 'store',
        referrals: [{
          code: 'flyer-crew',
          name: 'Flyer Crew',
          referrer: 'Flyer Crew',
          url: `${SITE_BASE}/?utm_source=dustwave&utm_medium=social&utm_campaign=shop&ref=flyer-crew`,
          path: '/',
          utmSource: 'dustwave',
          utmMedium: 'social',
          utmCampaign: 'shop',
          utmContent: '',
          qrCode: { format: 'qr-code', url: `${SITE_BASE}/?ref=flyer-crew` },
          createdAt: '2026-06-11T12:00:00.000Z'
        }],
        writeBudget: { readOnly: true, kvWritesExpected: 0 }
      });
    }
    if (url.pathname === '/admin/store/marketing/abandoned-checkout/health' && method === 'GET') {
      calls.storeMarketingAbandonedHealth.push({ method });
      return fulfillJson({
        scope: 'store',
        queue: {
          hasPending: true,
          nextDueAt: '2026-06-21T12:00:00.000Z',
          updatedAt: '2026-06-21T06:00:00.000Z'
        },
        totals: {
          queued: 2,
          pending: 1,
          sent: 1,
          skipped: 0,
          failed: 0,
          suppressed: 1,
          completed: 1,
          alreadySent: 0,
          invalid: 0
        },
        recentOutcomes: [{
          at: '2026-06-21T06:30:00.000Z',
          type: 'suppressed',
          reason: 'admin_suppression',
          email: 'buyer@example.com',
          emailHash: 'a'.repeat(64)
        }],
        writeBudget: { readOnly: true, kvWritesExpected: 0 }
      });
    }
    if (url.pathname === '/admin/store/marketing/event-followup/products' && method === 'GET') {
      calls.storeEventFollowupProducts.push({ method });
      return fulfillJson({
        success: true,
        scope: 'store',
        products: [{
          productId: 'ticket-1',
          name: 'DUST WAVE Event Ticket',
          status: 'active',
          fulfillmentType: 'ticket',
          eventEndsAt: '2026-08-22T15:00:00-06:00',
          eventFollowupEnabled: true,
          launchTest: false
        }, {
          productId: 'ticket-disabled',
          name: 'Disabled follow-up event',
          status: 'active',
          fulfillmentType: 'ticket',
          eventEndsAt: '2026-08-23T15:00:00-06:00',
          eventFollowupEnabled: false,
          launchTest: false
        }],
        writeBudget: { readOnly: true, kvWritesExpected: 0 }
      });
    }
    if (url.pathname === '/admin/store/marketing/event-followup/preview' && method === 'POST') {
      calls.storeEventFollowupPreviews.push(body);
      return fulfillJson({
        success: true,
        scope: 'store',
        product: { productId: body.productId, name: 'DUST WAVE Event Ticket', fulfillmentType: 'ticket' },
        preview: {
          copyVersion: 'store-event-followup-v2',
          from: 'Dust Wave Shop <updates@dustwave.xyz>',
          subject: body.preferredLang === 'es'
            ? 'Gracias por acompañarnos en DUST WAVE Event Ticket | Dust Wave Shop'
            : 'Thanks for showing up for DUST WAVE Event Ticket | Dust Wave Shop',
          html: '<!doctype html><html><head><style>@media only screen and (max-width: 620px) { .store-event-followup-support-column { display: block !important; } }</style></head><body style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;"><h1 style="color: #4b3cf0;">You showed up -- and that matters.</h1><p style="font-weight: 700;">Styled email body</p></body></html>',
          text: 'You showed up -- and that matters.',
          configurationReady: true
        },
        writeBudget: { readOnly: true, kvWritesExpected: 0 }
      });
    }
    if (url.pathname === '/admin/store/marketing/abandoned-checkout/suppression' && (method === 'POST' || method === 'DELETE')) {
      calls.storeMarketingAbandonedSuppression.push({ method, body });
      return fulfillJson({
        success: true,
        suppressed: method === 'POST',
        emailHash: body.emailHash || 'b'.repeat(64),
        writeBudget: { readOnly: false, kvWritesExpected: 2 }
      });
    }
    if (url.pathname === '/admin/store/marketing/referrals' && method === 'POST') {
      calls.storeMarketingReferrals.push({ method, body });
      return fulfillJson({
        success: true,
        scope: 'store',
        referrals: [{
          code: body.code,
          name: body.referrer,
          referrer: body.referrer,
          url: body.url,
          path: body.path,
          utmSource: body.utmSource,
          utmMedium: body.utmMedium,
          utmCampaign: body.utmCampaign,
          utmContent: body.utmContent,
          qrCode: { format: 'qr-code', url: body.url },
          createdAt: '2026-06-11T12:00:00.000Z'
        }],
        writeBudget: { readOnly: false, kvWritesExpected: 1 }
      });
    }
    if (url.pathname === '/admin/store/marketing/referrals' && method === 'DELETE') {
      calls.storeMarketingReferrals.push({ method, body });
      return fulfillJson({
        success: true,
        scope: 'store',
        deletedCode: body.code,
        referrals: [],
        writeBudget: { readOnly: false, kvWritesExpected: 1 }
      });
    }
    if (url.pathname === '/admin/store/marketing/draft' && method === 'GET') {
      calls.storeMarketingDrafts.push({ method });
      return fulfillJson({
        scope: 'store',
        draft: null,
        ttlSeconds: 604800,
        writeBudget: { readOnly: true, kvWritesExpected: 0 }
      });
    }
    if (url.pathname === '/admin/store/marketing/draft' && method === 'POST') {
      calls.storeMarketingDrafts.push({ method, body });
      return fulfillJson({
        success: true,
        scope: 'store',
        draft: {
          draft: body.draft,
          revision: 'draft-revision',
          updatedAt: '2026-06-11T12:00:00.000Z',
          updatedBy: SUPER_ADMIN_EMAIL,
          expiresAt: '2026-06-18T12:00:00.000Z'
        },
        writeBudget: { readOnly: false, kvWritesExpected: 1 }
      });
    }
    if (url.pathname === '/admin/store/marketing/draft' && method === 'DELETE') {
      calls.storeMarketingDrafts.push({ method, body });
      return fulfillJson({
        success: true,
        scope: 'store',
        draft: null,
        writeBudget: { readOnly: false, kvWritesExpected: 1 }
      });
    }
    if (url.pathname === '/admin/audit.csv' && method === 'GET') {
      calls.auditCsv.push(Object.fromEntries(url.searchParams.entries()));
      return route.fulfill({
        status: 200,
        headers: {
          ...JSON_HEADERS,
          'content-type': 'text/csv',
          'content-disposition': 'attachment; filename="admin-audit-2026-06-11.csv"'
        },
        body: `key,created_at,action,admin_email\nstore-admin-audit:2026-06-11:store_order:check_in:test,2026-06-11T12:00:00.000Z,store_order:check_in,${SUPER_ADMIN_EMAIL}\n`
      });
    }
    if (url.pathname === '/admin/audit' && method === 'GET') {
      calls.auditSearch.push(Object.fromEntries(url.searchParams.entries()));
      return fulfillJson({
        rows: [{
          key: 'store-admin-audit:2026-06-11:store_order:check_in:test',
          createdAt: '2026-06-11T12:00:00.000Z',
          action: 'store_order:check_in',
          adminEmail: SUPER_ADMIN_EMAIL,
          adminRole: 'super_admin',
          orderToken: TICKET_ORDER_TOKEN,
          itemId: TICKET_ITEM_ID,
          mutation: 'check_in',
          changedFields: []
        }],
        page: { matched: 1, returned: 1, limit: 100 }
      });
    }
    if (url.pathname === '/admin/store/reconciliation.csv' && method === 'GET') {
      calls.storeReconciliationCsv.push(Object.fromEntries(url.searchParams.entries()));
      return route.fulfill({
        status: 200,
        headers: {
          ...JSON_HEADERS,
          'content-type': 'text/csv',
          'content-disposition': 'attachment; filename="store-reconciliation-2026-06-11.csv"'
        },
        body: `order_token,status,total_cents,payment_amount_cents,needs_review\n${TICKET_ORDER_TOKEN},confirmed,1200,1200,no\n`
      });
    }
    if (url.pathname === '/admin/settings') {
      const params = Object.fromEntries(url.searchParams.entries());
      calls.settings.push({ method, params });
      return fulfillJson({
        user,
        scope: role === 'super_admin' ? 'platform' : 'store',
        campaigns: [],
        cardStatement: { prefix: 'TEN LETTER', maxLength: 10 },
        sections: role === 'super_admin' ? storeSettingsSections(params.preferredLang || 'en') : [],
        writeBudget: { readOnly: true, kvWritesExpected: 0 }
      });
    }
    if (url.pathname === '/admin/settings/preview') {
      calls.settingsPreview.push(body);
      return fulfillJson({ valid: true, errors: [], warnings: [], writeBudget: { readOnly: true, kvWritesExpected: 0 } });
    }
    if (url.pathname === '/admin/settings/publish') {
      calls.settingsPublish.push(body);
      return fulfillJson({ success: true, deployNotice: 'Settings published. Deploy started.', writeBudget: { readOnly: false, kvWritesExpected: 1 } });
    }
    if (url.pathname === '/admin/workers-cache/purge') {
      calls.workersCachePurges.push(body);
      return fulfillJson({
        success: true,
        target: body.target || 'admin_orders',
        purges: [{
          entrypoint: 'CachedAdminStoreReads',
          ok: true,
          status: 200,
          tags: ['admin-store-reads', 'orders', 'order-index'],
          purgedAt: '2026-07-09T00:00:00.000Z'
        }],
        writeBudget: { readOnly: false, kvWritesExpected: 1 }
      });
    }
    if (url.pathname === '/admin/settings/logo-upload') {
      calls.logoUploads.push(body);
      return fulfillJson({
        success: true,
        path: '/assets/images/defaults/logo-e2e.png',
        githubPath: 'assets/images/defaults/logo-e2e.png',
        contentType: body.contentType,
        bytes: 128,
        writeBudget: { readOnly: false, kvWritesExpected: 0 }
      });
    }
    if (url.pathname === '/admin/settings/image-upload') {
      calls.imageUploads.push(body);
      return fulfillJson({
        success: true,
        path: '/assets/images/products/product-fronteras-poster-big-e2e.png',
        githubPath: 'assets/images/products/product-fronteras-poster-big-e2e.png',
        contentType: body.contentType,
        bytes: 256,
        writeBudget: { readOnly: false, kvWritesExpected: 0 }
      });
    }
    if (url.pathname === '/admin/users') {
      calls.adminUsersSave.push(body);
      return fulfillJson({ success: true, emailed: [], writeBudget: { readOnly: false, kvWritesExpected: 1 } });
    }
    if (url.pathname === '/admin/add-ons/inventory') {
      calls.addOnInventory.push({ method, body });
      return fulfillJson({
        rows: [{
          productId: 'dust-wave-sticker',
          variantId: '',
          label: 'DUST WAVE Sticker',
          configuredInventory: 50,
          inventory: 50,
          sold: 2,
          remaining: 48,
          hasOverride: false
        }],
        writeBudget: { readOnly: method === 'GET', kvWritesExpected: method === 'GET' ? 0 : 1 }
      });
    }
    if (url.pathname === '/admin/store/orders' && method === 'GET') {
      const params = Object.fromEntries(url.searchParams.entries());
      calls.storeOrders.push(params);
      return fulfillJson(storeOrdersPayload(params, checkIns));
    }
    if (url.pathname === '/admin/store/orders/download-abuse' && method === 'GET') {
      calls.storeDownloadAbuse.push(Object.fromEntries(url.searchParams.entries()));
      return fulfillJson({
        orderToken: url.searchParams.get('orderToken'),
        failedAttempts: 3,
        softLocks: 1,
        lastFailedAt: '2026-06-11T12:30:00.000Z',
        lastLockedUntil: '2026-06-11T13:00:00.000Z',
        policy: { failedAttemptLimit: 10, windowMinutes: 15, softLockMinutes: 30 }
      });
    }
    if (url.pathname === '/admin/store/orders.csv' && method === 'GET') {
      calls.storeOrderCsv.push(Object.fromEntries(url.searchParams.entries()));
      return route.fulfill({
        status: 200,
        headers: {
          ...JSON_HEADERS,
          'content-type': 'text/csv',
          'content-disposition': 'attachment; filename="store-orders-2026-06-11.csv"'
        },
        body: `order,item,quantity\n${TICKET_ORDER_TOKEN},Fronteras Screening,1\n`
      });
    }
    if (url.pathname === '/admin/store/orders/import-snipcart' && method === 'POST') {
      calls.storeSnipcartImports.push(body);
      return fulfillJson({
        success: true,
        message: 'Imported 1 Snipcart order.',
        filename: body.filename,
        rowCount: 2,
        parsedOrderCount: 1,
        importedOrderCount: 1,
        skippedOrderCount: 0,
        failedOrderCount: 0,
        warnings: [],
        writeBudget: { readOnly: false, kvWritesExpected: 2, kvListExpected: 1 }
      });
    }
    if (url.pathname === '/admin/store/attendees.csv' && method === 'GET') {
      calls.storeAttendeeCsv.push(Object.fromEntries(url.searchParams.entries()));
      return route.fulfill({
        status: 200,
        headers: {
          ...JSON_HEADERS,
          'content-type': 'text/csv',
          'content-disposition': 'attachment; filename="store-attendees-2026-06-11.csv"'
        },
        body: `event,item,order,customer_email,quantity,checked_in\nFronteras Screening,Fronteras Screening,${TICKET_ORDER_TOKEN},${TICKET_BUYER_EMAIL},1,no\n`
      });
    }
    if (url.pathname === '/admin/store/orders/check-in' && method === 'POST') {
      calls.storeOrderCheckIns.push(body);
      checkIns[`${body.orderToken}:${body.itemId}`] = {
        checkedIn: body.checkedIn,
        quantity: body.quantity
      };
      return fulfillJson({
        success: true,
        mutation: {
          orderToken: body.orderToken,
          itemId: body.itemId,
          checkedIn: body.checkedIn,
          quantity: body.quantity
        },
        writeBudget: { readOnly: false, kvWritesExpected: 1 }
      });
    }
    if (url.pathname === '/admin/store/orders/download-access' && method === 'POST') {
      calls.storeOrderDownloadAccesses.push(body);
      return fulfillJson({
        success: true,
        message: body.action === 'revoke' ? 'Download access revoked.' : 'Download access refreshed.',
        mutation: {
          orderToken: body.orderToken,
          itemId: body.itemId,
          action: body.action,
          revokedAt: body.action === 'revoke' ? '2026-06-14T12:00:00.000Z' : '',
          linkTtlSeconds: 259200
        },
        writeBudget: { readOnly: false, kvWritesExpected: 2 }
      });
    }
    if (url.pathname === '/admin/store/products' && method === 'GET') {
      calls.storeProducts.push({ method });
      calls.storeProductEvents.push('products');
      const payload = options.productsPayload || storeProductsPayload(options.productStatus, calls.storeProductSavedOrder);
      if (options.localCatalog) {
        Object.assign(payload.catalog, { sourceHash: (calls.localCatalogReady && !calls.localCatalogStaleReadback ? 'b' : 'a').repeat(64) });
        if (calls.localCatalogReady) {
          const saved = calls.storeProductPublishes.at(-1);
          const product = payload.products.find((item: any) => item.productId === saved?.productId);
          if (product && saved?.fields.name) {
            product.name = saved.fields.name;
            payload.rows.filter((item: any) => item.productId === saved.productId).forEach((item) => { item.label = saved.fields.name; });
          }
        }
      }
      return fulfillJson(payload);
    }
    if (url.pathname === '/admin/store/products/media' && method === 'GET') {
      calls.storeProductMedia.push(Object.fromEntries(url.searchParams.entries()));
      return fulfillJson({
        scope: 'store',
        productId: url.searchParams.get('productId') || '',
        media: [{
          path: '/assets/images/fronteras-poster.png',
          label: 'Fronteras Poster (Big)',
          productId: 'fronteras-poster-big',
          currentProduct: true
        }],
        totals: { media: 1 },
        writeBudget: { readOnly: true, kvWritesExpected: 0 }
      });
    }
    if (url.pathname === '/admin/store/products/preview' && method === 'POST') {
      calls.storeProductPreviews.push(body);
      const image = body.fields?.image || '/assets/images/fronteras-poster.png';
      const previewImage = String(image).startsWith('/') ? `https://shop.dustwave.xyz${image}` : image;
      const previewName = body.fields?.name || 'Preview';
      const previewDescription = body.fields?.description || '';
      return fulfillJson({
        success: true,
        scope: 'store',
        productId: body.productId,
        preview: {
          html: `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><base href="https://shop.dustwave.xyz/"><link rel="stylesheet" href="https://shop.dustwave.xyz/assets/main.css"><script>window.__storePreviewHeadScriptRan = true;</script></head><body class="admin-store-product-preview-body"><section class="storefront storefront--product admin-store-product-preview" data-admin-store-product-preview onclick="window.__storePreviewInlineHandlerRan = true"><div class="storefront__header storefront__header--compact"><h1>${previewName}</h1></div><div class="storefront__product-detail"><article class="store-product-card store-product-card--purchase-only" data-store-product-card><a class="store-product-card__media" href="javascript:window.__storePreviewHrefRan=true" tabindex="-1" aria-disabled="true"><img class="store-product-card__image" src="${previewImage}" alt="${previewName}" loading="eager" decoding="async" fetchpriority="high"></a><div class="store-product-card__body"><div class="store-product-card__purchase"><p class="store-product-card__price">$35</p><p class="store-product-card__availability" data-store-inventory-state="none"></p><div class="store-product-card__controls store-product-card__controls--simple"><div class="store-product-card__field store-product-card__field--quantity"><label class="store-product-card__label">Quantity</label><div class="store-product-card__stepper"><button class="store-product-card__stepper-button" type="button" disabled>-</button><input class="store-product-card__qty" type="number" value="1" disabled><button class="store-product-card__stepper-button" type="button" disabled>+</button></div></div><button class="store-add-item store-product-card__button" type="button" disabled>Add to cart - $35</button></div></div></div></article><div class="storefront__product-copy"><p>${previewDescription}</p><p>Preview copy extends beyond the first fold so the admin iframe can scroll like the Store preview surface.</p><p>Second preview paragraph.</p><p>Third preview paragraph.</p></div></div></section><script>window.__storePreviewBodyScriptRan = true;</script></body></html>`,
          generatedAt: '2026-06-11T12:00:00.000Z'
        },
        writeBudget: { readOnly: true, kvWritesExpected: 0 }
      });
    }
    if (url.pathname === '/admin/store/products/publish' && method === 'POST') {
      calls.storeProductPublishes.push(body);
      calls.storeProductEvents.push('publish');
      if (options.localCatalog) {
        return fulfillJson({
          success: true, published: true, productId: body.productId, repositoryMode: 'local', deployment: null,
          rebuild: { ok: !calls.localCatalogFailure, sourceHash: calls.localCatalogFailure ? '' : 'b'.repeat(64) }
        });
      }
      return fulfillJson({
        success: true,
        published: true,
        created: body.createProduct === true,
        productId: body.productId,
        commitSha: 'a'.repeat(40),
        deployment: requestedDeployment,
        deployNotice: body.createProduct === true ? 'Product created. Deploy started.' : 'Product published. Deploy started.',
        writeBudget: { readOnly: false, kvWritesExpected: 0 }
      });
    }
    if (url.pathname === '/admin/store/deployments/status' && method === 'GET') {
      calls.storeDeployments.push(Object.fromEntries(url.searchParams.entries()));
      calls.storeProductEvents.push('deployment');
      if (options.localCatalog) {
        return fulfillJson({ success: true, deployment: {
          mode: 'local', sourceHash: 'b'.repeat(64),
          status: calls.localCatalogReady ? 'completed' : 'in_progress',
          conclusion: calls.localCatalogReady ? 'success' : null
        } });
      }
      if (calls.storeDeploymentDelayMs) {
        await new Promise((resolve) => setTimeout(resolve, calls.storeDeploymentDelayMs));
      }
      return fulfillJson({
        success: true,
        deployment: {
          ...completedDeployment,
          conclusion: calls.storeDeploymentConclusion,
          ...(calls.storeDeploymentOverride || {})
        }
      });
    }
    if (url.pathname === '/admin/store/products/bulk-publish' && method === 'POST') {
      calls.storeProductBulkPublishes.push(body);
      calls.storeProductEvents.push('bulk-publish');
      return fulfillJson({
        success: true,
        published: true,
        updated: body.productIds?.length || 0,
        skipped: 0,
        productIds: body.productIds || [],
        commitSha: 'a'.repeat(40),
        deployment: requestedDeployment,
        deployNotice: 'Bulk product publish committed changes to GitHub and started a deploy.',
        writeBudget: { readOnly: false, kvWritesExpected: 1 }
      });
    }
    if (url.pathname === '/admin/store/products/order' && method === 'POST') {
      calls.storeProductOrders.push(body);
      calls.storeProductEvents.push('order-publish');
      calls.storeProductSavedOrder = (body.productIds || []).slice();
      return fulfillJson({
        success: true,
        published: true,
        updated: body.productIds?.length || 0,
        productIds: body.productIds || [],
        order: (body.productIds || []).map((productId: string, index: number) => ({
          productId,
          order: (index + 1) * 10
        })),
        deployment: requestedDeployment,
        deployNotice: 'Product order saved in GitHub and deploy started.',
        writeBudget: { readOnly: false, kvWritesExpected: 1 }
      });
    }
    if (url.pathname === '/admin/store/coupons' && method === 'GET') {
      calls.storeCoupons.push({ method });
      return fulfillJson(storeCouponsPayload());
    }
    if (url.pathname === '/admin/store/coupons' && method === 'POST') {
      calls.storeCoupons.push({ method, body });
      const coupon = body.coupon || body || {};
      return fulfillJson({
        success: true,
        coupon: {
          id: String(coupon.code || '').toLowerCase(),
          code: String(coupon.code || '').toUpperCase(),
          description: coupon.description || '',
          status: coupon.status || 'draft',
          discountType: coupon.discountType || 'percent',
          percentOff: Number(coupon.percentOff || 0),
          amountOffCents: Number(coupon.amountOffCents || 0),
          appliesTo: coupon.appliesTo || 'cart',
          productIds: Array.isArray(coupon.productIds) ? coupon.productIds : []
        },
        coupons: storeCouponsPayload().coupons,
        products: storeCouponsPayload().products,
        writeBudget: { readOnly: false, kvWritesExpected: 1 }
      });
    }
    if (url.pathname === '/admin/store/coupons/delete' && method === 'POST') {
      calls.storeCoupons.push({ method, body, delete: true });
      return fulfillJson({
        success: true,
        deleted: body.code,
        coupons: [],
        products: storeCouponsPayload().products,
        writeBudget: { readOnly: false, kvWritesExpected: 1 }
      });
    }
    if (url.pathname === '/admin/store/downloads' && method === 'GET') {
      calls.storeDownloads.push({ method });
      return fulfillJson(storeDownloadsPayload());
    }
    if (url.pathname === '/admin/store/downloads/upload' && method === 'POST') {
      calls.storeDownloadUploads.push(body);
      return fulfillJson({
        success: true,
        productId: body.productId,
        variantId: body.variantId,
        fileKey: DIGITAL_ITEM_ID,
        filename: body.filename,
        size: 24,
        writeBudget: { readOnly: false, kvWritesExpected: 0 }
      });
    }
    if (url.pathname === '/admin/store/downloads/create' && method === 'POST') {
      calls.storeDownloadCreates.push(body);
      const fileKey = body.fileKey || String(body.filename || 'store-download')
        .toLowerCase()
        .replace(/\.[a-z0-9]+$/i, '')
        .replace(/[^a-z0-9._-]+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-+|-+$/g, '') || 'store-download';
      return fulfillJson({
        success: true,
        uploaded: true,
        fileKey,
        filename: body.filename,
        writeBudget: { readOnly: false, kvWritesExpected: 1, r2WritesExpected: 1 }
      });
    }
    if (url.pathname === '/admin/store/downloads/delete' && method === 'POST') {
      calls.storeDownloadDeletes.push(body);
      return fulfillJson({
        success: true,
        deleted: true,
        fileKey: body.fileKey,
        filename: body.filename || body.fileKey,
        writeBudget: { readOnly: false, kvWritesExpected: 1, r2WritesExpected: 1 }
      });
    }
    if (url.pathname === '/admin/store/inventory' && method === 'POST') {
      calls.storeInventoryWrites.push(body);
      return fulfillJson({
        success: true,
        mutation: {
          action: body.action,
          productId: body.productId,
          variantId: body.variantId,
          before: { inventory: 12 },
          after: { inventory: body.action === 'set' ? body.inventory : 14 }
        },
        writeBudget: { readOnly: false, kvWritesExpected: 1 }
      });
    }

    throw new Error(`Unexpected admin route: ${method} ${url.pathname}`);
  });

  return calls;
}

const ES_BRAND_SEO_SETTING_LABELS: Record<string, string> = {
  'platform.favicon_path': 'Favicon',
  'platform.default_social_image_path': 'Imagen social predeterminada',
  'seo.x_handle': 'Usuario de X',
  'seo.default_social_image_alt': 'Texto alternativo de imagen social',
  'seo.same_as': 'Enlaces same-as',
  'seo.merchant_return_policy.applicable_country': 'Pais de politica de devoluciones',
  'seo.merchant_return_policy.return_policy_category': 'Tipo de politica de devoluciones',
  'seo.merchant_return_policy.merchant_return_days': 'Dias para devoluciones',
  'seo.merchant_return_policy.return_fees': 'Costos de devolucion',
  'seo.merchant_return_policy.return_method': 'Metodo de devolucion'
};

const ES_BRAND_SEO_OPTION_LABELS: Record<string, string> = {
  US: 'Estados Unidos',
  CA: 'Canada',
  'https://schema.org/MerchantReturnFiniteReturnWindow': 'Ventana de devolucion finita',
  'https://schema.org/MerchantReturnNotPermitted': 'No se permiten devoluciones',
  'https://schema.org/ReturnFeesCustomerResponsibility': 'Cliente cubre envio de devolucion',
  'https://schema.org/FreeReturn': 'Devoluciones gratis',
  'https://schema.org/ReturnByMail': 'Devolucion por correo',
  'https://schema.org/ReturnInStore': 'Devolucion en tienda'
};

function localizeStoreSettingsSections(sections: any[], lang = 'en') {
  if (!String(lang || '').toLowerCase().startsWith('es')) return sections;
  const sectionTitles: Record<string, string> = {
    'Brand & SEO': 'Marca y SEO',
    'Admin sessions': 'Sesiones de administración',
    'Audit log': 'Registro de auditoría'
  };
  return sections.map((section) => ({
    ...section,
    title: sectionTitles[section.title] || section.title,
    rows: (section.rows || []).map((row: any) => {
      const label = ES_BRAND_SEO_SETTING_LABELS[row.path] || row.label;
      return {
        ...row,
        label,
        options: Array.isArray(row.options)
          ? row.options.map((option: any) => ({
            ...option,
            label: ES_BRAND_SEO_OPTION_LABELS[String(option.value)] || option.label
          }))
          : row.options
      };
    })
  }));
}

function storeSettingsSections(lang = 'en') {
  const sections = [{
    title: 'Platform',
    rows: [
      settingsRow({ label: 'Site title', value: 'Shop', rawValue: 'Shop', editable: true, path: 'title', type: 'string', input: 'text' }),
      settingsRow({ label: 'Name', value: 'Shop', rawValue: 'Shop', editable: true, path: 'platform.name', type: 'string', input: 'text' }),
      settingsRow({ label: 'Company', value: 'Dust Wave', rawValue: 'Dust Wave', editable: true, path: 'platform.company_name', type: 'string', input: 'text' }),
	      settingsRow({ label: 'Site author', value: 'Dust Wave', rawValue: 'Dust Wave', editable: true, path: 'author', type: 'string', input: 'text' }),
		      settingsRow({ label: 'Default timezone', value: 'America/Denver', rawValue: 'America/Denver', editable: true, path: 'platform.timezone', type: 'string', input: 'select', options: [{ value: 'America/Denver', label: 'America/Denver' }, { value: 'Europe/London', label: 'Europe/London' }] }),
		      settingsRow({ label: 'Add-ons Enabled', value: 'Yes', rawValue: true, editable: true, path: 'add_ons.enabled', type: 'boolean', input: 'boolean', layoutGroup: 'platform-addons' }),
		      settingsRow({ label: 'Add-on product count', value: '3', rawValue: 3, editable: true, path: 'add_ons.product_count', type: 'number', input: 'integer', min: 1, max: 5, step: 1, layoutGroup: 'platform-addons' }),
		      settingsRow({ label: 'App mode', value: 'test' })
		    ]
  }, {
    title: 'Post-event email',
    rows: [
      settingsRow({ label: 'Commercial email postal address', value: '709 Haines Avenue NW', rawValue: '709 Haines Avenue NW\nAlbuquerque, NM 87102', editable: true, path: 'email.event_followup.postal_address', type: 'string', input: 'textarea', layoutGroup: 'event-followup-timing-compliance' }),
      settingsRow({ label: 'Post-event delay hours', value: '24', rawValue: 24, editable: true, path: 'email.event_followup.delay_hours', type: 'number', input: 'integer', layoutGroup: 'event-followup-timing-compliance' }),
      settingsRow({ label: 'Post-event mission statement (English)', value: 'Dust Wave makes **independent film.**', rawValue: 'Dust Wave makes **independent film.**', editable: true, path: 'email.event_followup.mission', type: 'string', input: 'rich-text', layoutGroup: 'event-followup-missions' }),
      settingsRow({ label: 'Post-event mission statement (Spanish)', value: 'Dust Wave hace **cine independiente.**', rawValue: 'Dust Wave hace **cine independiente.**', editable: true, path: 'email.event_followup.mission_es', type: 'string', input: 'rich-text', layoutGroup: 'event-followup-missions' }),
      settingsRow({ label: 'Organization URL', value: 'https://dustwave.xyz', rawValue: 'https://dustwave.xyz', editable: true, path: 'email.event_followup.organization_url', type: 'string', input: 'url', layoutGroup: 'event-followup-brand-links' }),
      settingsRow({ label: 'Merch shop URL', value: 'https://shop.dustwave.xyz', rawValue: 'https://shop.dustwave.xyz', editable: true, path: 'email.event_followup.shop_url', type: 'string', input: 'url', layoutGroup: 'event-followup-brand-links' }),
      settingsRow({ label: 'Project-support URL', value: 'https://pool.dustwave.xyz', rawValue: 'https://pool.dustwave.xyz', editable: true, path: 'email.event_followup.project_support_url', type: 'string', input: 'url', layoutGroup: 'event-followup-project-link' }),
      settingsRow({ label: 'Project-support name', value: 'The Pool', rawValue: 'The Pool', editable: true, path: 'email.event_followup.project_support_name', type: 'string', input: 'text', layoutGroup: 'event-followup-project-link' }),
      settingsRow({ label: 'One-time support URL', value: 'https://buy.stripe.com/one-time', rawValue: 'https://buy.stripe.com/one-time', editable: true, path: 'email.event_followup.support_one_time_url', type: 'string', input: 'url', layoutGroup: 'event-followup-one-time' }),
      settingsRow({ label: 'Suggested amount (USD)', value: '10', rawValue: 10, editable: true, path: 'email.event_followup.support_one_time_suggested_usd', type: 'number', input: 'number', layoutGroup: 'event-followup-one-time' }),
      settingsRow({ label: 'Monthly support URL', value: 'https://buy.stripe.com/monthly', rawValue: 'https://buy.stripe.com/monthly', editable: true, path: 'email.event_followup.support_monthly_url', type: 'string', input: 'url', layoutGroup: 'event-followup-monthly' }),
      settingsRow({ label: 'Monthly amount (USD)', value: '5', rawValue: 5, editable: true, path: 'email.event_followup.support_monthly_usd', type: 'number', input: 'number', layoutGroup: 'event-followup-monthly' }),
      settingsRow({ label: 'Newsletter opt-in URL', value: 'https://dustwave.xyz/newsletter.html', rawValue: 'https://dustwave.xyz/newsletter.html', editable: true, path: 'email.event_followup.newsletter_url', type: 'string', input: 'url' }),
      settingsRow({ label: 'Email preview', value: '', rawValue: '', input: 'event-followup-preview', hideLabel: true })
    ]
  }, {
    title: 'Brand & SEO',
    rows: [
      settingsRow({ label: 'Logo', value: '/assets/images/defaults/dust-wave-square.png', rawValue: '/assets/images/defaults/dust-wave-square.png', editable: true, path: 'platform.logo_path', type: 'string', input: 'image-upload', layoutGroup: 'brand-logo-footer-logo' }),
      settingsRow({ label: 'Footer logo', value: '/assets/images/defaults/dust-wave-square.png', rawValue: '/assets/images/defaults/dust-wave-square.png', editable: true, path: 'platform.footer_logo_path', type: 'string', input: 'image-upload', layoutGroup: 'brand-logo-footer-logo' }),
      settingsRow({ label: 'Favicon', value: '/assets/icons/favicon.png', rawValue: '/assets/icons/favicon.png', editable: true, path: 'platform.favicon_path', type: 'string', input: 'image-upload', layoutGroup: 'brand-favicon-social-image' }),
      settingsRow({ label: 'Default social image', value: '/assets/images/defaults/dust-wave-square.png', rawValue: '/assets/images/defaults/dust-wave-square.png', editable: true, path: 'platform.default_social_image_path', type: 'string', input: 'image-upload', layoutGroup: 'brand-favicon-social-image' }),
      settingsRow({ label: 'X handle', value: '', rawValue: '', editable: true, path: 'seo.x_handle', type: 'string', input: 'text', layoutGroup: 'brand-x-social-alt' }),
      settingsRow({ label: 'Default social image alt', value: 'Dust Wave Shop', rawValue: 'Dust Wave Shop', editable: true, path: 'seo.default_social_image_alt', type: 'string', input: 'text', layoutGroup: 'brand-x-social-alt' }),
      settingsRow({ label: 'Same-as links', value: '', rawValue: [], editable: true, path: 'seo.same_as', type: 'list', input: 'url-list' }),
      settingsRow({ label: 'Return policy country', value: 'US', rawValue: 'US', editable: true, path: 'seo.merchant_return_policy.applicable_country', type: 'string', input: 'select', layoutGroup: 'brand-return-policy', options: [{ value: 'US', label: 'United States' }, { value: 'CA', label: 'Canada' }] }),
      settingsRow({ label: 'Return policy type', value: 'Finite return window', rawValue: 'https://schema.org/MerchantReturnFiniteReturnWindow', editable: true, path: 'seo.merchant_return_policy.return_policy_category', type: 'string', input: 'select', layoutGroup: 'brand-return-policy', options: [{ value: 'https://schema.org/MerchantReturnFiniteReturnWindow', label: 'Finite return window' }, { value: 'https://schema.org/MerchantReturnNotPermitted', label: 'Returns not permitted' }] }),
      settingsRow({ label: 'Return window days', value: '14', rawValue: 14, editable: true, path: 'seo.merchant_return_policy.merchant_return_days', type: 'number', input: 'integer', min: 1, max: 3650, step: 1, layoutGroup: 'brand-return-policy', visibleWhen: { path: 'seo.merchant_return_policy.return_policy_category', value: 'https://schema.org/MerchantReturnFiniteReturnWindow' } }),
      settingsRow({ label: 'Return fees', value: 'Customer handles return shipping', rawValue: 'https://schema.org/ReturnFeesCustomerResponsibility', editable: true, path: 'seo.merchant_return_policy.return_fees', type: 'string', input: 'select', layoutGroup: 'brand-return-policy', options: [{ value: 'https://schema.org/ReturnFeesCustomerResponsibility', label: 'Customer handles return shipping' }, { value: 'https://schema.org/FreeReturn', label: 'Free returns' }] }),
      settingsRow({ label: 'Return method', value: 'Return by mail', rawValue: 'https://schema.org/ReturnByMail', editable: true, path: 'seo.merchant_return_policy.return_method', type: 'string', input: 'select', layoutGroup: 'brand-return-policy', options: [{ value: 'https://schema.org/ReturnByMail', label: 'Return by mail' }, { value: 'https://schema.org/ReturnInStore', label: 'Return in store' }] })
    ]
  }, {
    title: 'Canonical URLs',
    rows: [
      settingsRow({ label: 'Production site URL', value: 'https://shop.dustwave.xyz', rawValue: 'https://shop.dustwave.xyz', editable: true, path: 'platform.site_url', type: 'string', input: 'url' }),
      settingsRow({ label: 'Production Worker URL', value: 'https://checkout.dustwave.xyz', rawValue: 'https://checkout.dustwave.xyz', editable: true, path: 'platform.worker_url', type: 'string', input: 'url' })
    ]
  }, {
    title: 'Checkout',
    rows: [
      settingsRow({ label: 'Card statement name', value: 'STORE', rawValue: 'STORE', editable: true,
        path: 'payments.statement_descriptor_suffix', type: 'string', input: 'card-statement' })
    ]
  }, {
    title: 'Pricing',
    rows: [
      settingsRow({ label: 'Sales Tax Rate', value: '0.07625', rawValue: '0.07625', editable: true, path: 'pricing.sales_tax_rate', type: 'number', input: 'percent', min: 0, max: 1, step: 0.0001, displayMultiplier: 100, submitDivisor: 100 }),
      settingsRow({ label: 'Default Platform Tip Percent', value: '0', rawValue: '0', editable: true, path: 'pricing.default_tip_percent', type: 'number', input: 'percent', min: 0, max: 100, step: 1 })
    ]
  }, {
    title: 'Tax',
    rows: [
      settingsRow({
        label: 'Provider',
        value: 'nm_grt',
        rawValue: 'nm_grt',
        editable: true,
        path: 'tax.provider',
        type: 'string',
        input: 'select',
        options: [
          { value: 'flat', label: 'Flat rate' },
          { value: 'offline_rules', label: 'Offline rules' },
          { value: 'nm_grt', label: 'New Mexico GRT' },
          { value: 'zip_tax', label: 'ZIP.TAX' }
        ]
      }),
      settingsRow({ label: 'Origin country', value: 'US', rawValue: 'US', editable: true, path: 'tax.origin_country', type: 'string', input: 'select', options: [{ value: 'US', label: 'United States' }, { value: 'CA', label: 'Canada' }] }),
      settingsRow({ label: 'New Mexico GRT API base', value: 'https://grt.edacnm.org', rawValue: 'https://grt.edacnm.org', path: 'tax.nm_grt_api_base', visibleWhen: { path: 'tax.provider', value: 'nm_grt' } }),
      settingsRow({ label: 'ZIP.TAX API base', value: 'https://api.zip-tax.com', rawValue: 'https://api.zip-tax.com', path: 'tax.zip_tax_api_base', visibleWhen: { path: 'tax.provider', value: 'zip_tax' } })
    ]
  }, {
    title: 'Shipping',
    rows: [
      settingsRow({ label: 'Origin postal code', value: '87120', rawValue: '87120', editable: true, path: 'shipping.origin_zip', type: 'string', input: 'text' }),
      settingsRow({ label: 'Origin country', value: 'US', rawValue: 'US', editable: true, path: 'shipping.origin_country', type: 'string', input: 'select', options: [{ value: 'US', label: 'United States' }, { value: 'CA', label: 'Canada' }] }),
      settingsRow({ label: 'USPS enabled', value: 'Yes', rawValue: 'true', editable: true, path: 'shipping.usps.enabled', type: 'boolean', input: 'boolean' }),
      settingsRow({ label: 'USPS client ID', value: 'Not configured', rawValue: '', editable: true, path: 'shipping.usps.client_id', type: 'string', input: 'text', visibleWhen: { path: 'shipping.usps.enabled', value: 'true' } }),
      settingsRow({ label: 'USPS API base', value: 'Not configured', rawValue: '', editable: true, path: 'shipping.usps.api_base', type: 'string', input: 'url', placeholder: 'Default: https://apis.usps.com', visibleWhen: { path: 'shipping.usps.enabled', value: 'true' } })
    ]
  }, {
    title: 'Marketing',
    rows: [
      settingsRow({ label: 'Default UTM source', value: 'dustwave', rawValue: 'dustwave', editable: true, path: 'marketing.default_utm_source', type: 'string', input: 'text', layoutGroup: 'marketing-utm-defaults' }),
      settingsRow({ label: 'Default UTM medium', value: 'social', rawValue: 'social', editable: true, path: 'marketing.default_utm_medium', type: 'string', input: 'text', layoutGroup: 'marketing-utm-defaults' }),
      settingsRow({ label: 'Default UTM campaign', value: 'shop', rawValue: 'shop', editable: true, path: 'marketing.default_utm_campaign', type: 'string', input: 'text', layoutGroup: 'marketing-utm-defaults' }),
      settingsRow({ label: 'Default UTM content', value: '', rawValue: '', editable: true, path: 'marketing.default_utm_content', type: 'string', input: 'text', layoutGroup: 'marketing-utm-defaults' }),
      settingsRow({ label: 'Default referral code', value: '', rawValue: '', editable: true, path: 'marketing.default_ref', type: 'string', input: 'text', layoutGroup: 'marketing-link-defaults' }),
      settingsRow({ label: 'Landing page path', value: '/', rawValue: '/', editable: true, path: 'marketing.landing_page_path', type: 'string', input: 'url', layoutGroup: 'marketing-link-defaults' }),
      settingsRow({ label: 'Share title', value: 'Dust Wave Shop', rawValue: 'Dust Wave Shop', editable: true, path: 'marketing.share_title', type: 'string', input: 'text', layoutGroup: 'marketing-share-copy' }),
      settingsRow({ label: 'Share text', value: 'Dust Wave merch, prints, tickets, downloads, and event RSVPs.', rawValue: 'Dust Wave merch, prints, tickets, downloads, and event RSVPs.', editable: true, path: 'marketing.share_text', type: 'string', input: 'textarea' })
    ]
  }, {
    title: 'Design',
    rows: [
      settingsRow({ label: 'Layout max width', value: '1000px', rawValue: '1000px', editable: true, path: 'design.layout_max_width', type: 'string', input: 'text' }),
      settingsRow({ label: 'Body font', value: '"Inter", sans-serif', rawValue: '"Inter", sans-serif', editable: true, path: 'design.font_body', type: 'string', input: 'text', layoutGroup: 'design-fonts' }),
      settingsRow({ label: 'Heading font', value: '"gambado-sans", sans-serif', rawValue: '"gambado-sans", sans-serif', editable: true, path: 'design.font_display', type: 'string', input: 'text', layoutGroup: 'design-fonts' }),
      settingsRow({ label: 'Text Color', value: '#252930', rawValue: '#252930', editable: true, path: 'design.color_text', type: 'string', input: 'color', layoutGroup: 'design-colors' }),
      settingsRow({ label: 'Muted Color', value: '#5d6573', rawValue: '#5d6573', editable: true, path: 'design.color_text_muted', type: 'string', input: 'color', layoutGroup: 'design-colors' }),
      settingsRow({ label: 'Surface Color', value: '#f0f1ed', rawValue: '#f0f1ed', editable: true, path: 'design.color_surface_subtle', type: 'string', input: 'color', layoutGroup: 'design-colors' }),
      settingsRow({ label: 'Border Color', value: '#d2d7df', rawValue: '#d2d7df', editable: true, path: 'design.color_border', type: 'string', input: 'color', layoutGroup: 'design-colors' }),
      settingsRow({ label: 'Primary Color', value: '#101215', rawValue: '#101215', editable: true, path: 'design.color_primary', type: 'string', input: 'color', layoutGroup: 'design-colors' })
    ]
	  }, {
	    title: 'Store readiness',
    rows: [
      settingsRow({ label: 'Store readiness', value: '', rawValue: '', input: 'store-readiness', hideLabel: true })
    ]
  }, {
    title: 'Plan usage',
    rows: [
      settingsRow({ label: 'Plan usage', value: '', rawValue: '', input: 'plan-usage', hideLabel: true })
    ]
  }, {
    title: 'Users',
    rows: [
      settingsRow({
        label: 'Users',
        value: '3 users',
        rawValue: [
          { name: 'Admin User', email: SUPER_ADMIN_EMAIL, role: 'super_admin', accessScopes: [] },
          { name: 'Other Admin', email: OTHER_ADMIN_EMAIL, role: 'super_admin', accessScopes: [] },
          { name: 'Store User', email: LIMITED_ADMIN_EMAIL, role: 'limited_admin', accessScopes: ['store'] }
        ],
        editable: true,
        path: 'admin.users',
        type: 'admin_users',
        input: 'admin-users',
        accessOptions: [{ label: 'Store', value: 'store' }],
        currentUserEmail: SUPER_ADMIN_EMAIL
      })
    ]
  }, {
    title: 'Admin sessions',
    rows: [settingsRow({ label: 'Admin sessions', value: '', rawValue: '', input: 'admin-session-review', hideLabel: true })]
  }, {
    title: 'Audit log',
    rows: [settingsRow({ label: 'Audit log', value: '', rawValue: '', input: 'admin-audit-review', hideLabel: true })]
  }, {
    title: 'Advanced performance',
    rows: [
      settingsRow({ label: 'Intent prefetch enabled', value: 'true', rawValue: 'true', editable: true, path: 'performance.intent_prefetch_enabled', type: 'boolean', input: 'boolean' }),
      settingsRow({ label: 'Intent prefetch delay ms', value: '90', rawValue: '90', editable: true, path: 'performance.intent_prefetch_delay_ms', type: 'number', input: 'integer', min: 0, step: 10 }),
      settingsRow({ label: 'Intent prefetch limit', value: '3', rawValue: '3', editable: true, path: 'performance.intent_prefetch_limit', type: 'number', input: 'integer', min: 0, step: 1 }),
      settingsRow({ label: 'Live inventory cache TTL seconds', value: '300', rawValue: '300', editable: true, path: 'cache.live_inventory_ttl_seconds', type: 'number', input: 'integer' }),
      settingsRow({ label: 'Workers Cache enabled', value: 'true', rawValue: 'true', editable: true, path: 'cache.workers_enabled', type: 'boolean', input: 'boolean' }),
      settingsRow({ label: 'Workers Cache admin Orders enabled', value: 'true', rawValue: 'true', editable: true, path: 'cache.workers_admin_orders_enabled', type: 'boolean', input: 'boolean' }),
      settingsRow({ label: 'Workers Cache admin Analytics enabled', value: 'false', rawValue: 'false', editable: true, path: 'cache.workers_admin_analytics_enabled', type: 'boolean', input: 'boolean' }),
      settingsRow({ label: 'Workers Cache admin Inventory enabled', value: 'false', rawValue: 'false', editable: true, path: 'cache.workers_admin_inventory_enabled', type: 'boolean', input: 'boolean' }),
      settingsRow({ label: 'Workers Cache admin Downloads enabled', value: 'false', rawValue: 'false', editable: true, path: 'cache.workers_admin_downloads_enabled', type: 'boolean', input: 'boolean' })
    ]
  }, {
    title: 'Secrets & credentials',
    rows: [
      settingsRow({ label: 'Stripe secret key', value: 'Configured', layoutGroup: 'secrets-credentials' }),
      settingsRow({ label: 'Checkout intent secret', value: 'Configured', layoutGroup: 'secrets-credentials' }),
      settingsRow({ label: 'Magic link secret', value: 'Configured', layoutGroup: 'secrets-credentials' })
    ]
  }, {
    title: 'Runtime diagnostics',
    rows: [
      settingsRow({ label: 'Current site base', value: SITE_BASE }),
      settingsRow({ label: 'Current Worker base', value: WORKER_BASE }),
      settingsRow({ label: 'CORS allowed origin', value: SITE_BASE }),
      settingsRow({ label: 'Workers Cache gateway', value: 'disabled' }),
      settingsRow({ label: 'Workers Cache admin Orders', value: 'enabled' }),
      settingsRow({ label: 'Workers Cache admin Analytics', value: 'disabled' }),
      settingsRow({ label: 'Workers Cache admin Inventory', value: 'disabled' }),
      settingsRow({ label: 'Workers Cache admin Download readiness', value: 'disabled' }),
      settingsRow({ label: 'Performance observations', value: '', rawValue: '', input: 'performance-observability', hideLabel: true }),
      settingsRow({ label: 'Workers Cache controls', value: '', rawValue: '', input: 'workers-cache-controls', hideLabel: true })
    ]
  }];
  return localizeStoreSettingsSections(sections, lang);
}

function storeOrdersPayload(params: Record<string, string> = {}, checkIns: Record<string, any> = {}) {
  const allOrders = [{
      orderToken: DEMO_ORDER_TOKEN,
      status: 'confirmed',
      createdAt: '2026-06-11T12:10:00.000Z',
      confirmedAt: '2026-06-11T12:10:00.000Z',
      customer: {
        name: DEMO_BUYER_NAME,
        email: DEMO_BUYER_EMAIL
      },
      totals: {
        totalCents: 13505
      },
      payment: {
        status: 'paid'
      },
      fulfillmentTypes: ['digital', 'physical', 'rsvp', 'ticket'],
      items: [{
        id: 'demo-shirt',
        productId: 'demo-shirt',
        name: 'Demo Physical Shirt',
        variantLabel: 'Black / M',
        quantity: 1,
        fulfillmentType: 'physical'
      }, {
        id: DEMO_DIGITAL_ITEM_ID,
        productId: 'demo-digital-download',
        name: 'Demo Digital Download',
        variantLabel: '',
        quantity: 1,
        fulfillmentType: 'digital'
      }, {
        id: DEMO_TICKET_ITEM_ID,
        productId: 'demo-event-ticket',
        name: 'Demo Event Ticket',
        variantLabel: 'General Admission',
        quantity: 2,
        fulfillmentType: 'ticket'
      }, {
        id: DEMO_RSVP_ITEM_ID,
        productId: 'demo-rsvp',
        name: 'Demo RSVP',
        variantLabel: '',
        quantity: 2,
        fulfillmentType: 'rsvp'
      }]
    }, {
      orderToken: TICKET_ORDER_TOKEN,
      status: 'confirmed',
      createdAt: '2026-06-11T12:00:00.000Z',
      confirmedAt: '2026-06-11T12:00:00.000Z',
      customer: {
        name: TICKET_BUYER_NAME,
        email: TICKET_BUYER_EMAIL
      },
      totals: {
        totalCents: 1200
      },
      payment: {
        status: 'paid'
      },
      fulfillmentTypes: ['ticket'],
      items: [{
        id: TICKET_ITEM_ID,
        productId: 'fronteras-ticket',
        name: 'Fronteras Screening',
        variantLabel: 'General Admission',
        quantity: 1,
        fulfillmentType: 'ticket'
      }]
    }, {
      orderToken: DIGITAL_ORDER_TOKEN,
      status: 'confirmed',
      createdAt: '2026-06-11T12:05:00.000Z',
      confirmedAt: '2026-06-11T12:05:00.000Z',
      customer: {
        name: DIGITAL_BUYER_NAME,
        email: DIGITAL_BUYER_EMAIL
      },
      totals: {
        totalCents: 500
      },
      payment: {
        status: 'paid'
      },
      fulfillmentTypes: ['digital'],
      items: [{
        id: DIGITAL_ITEM_ID,
        productId: 'fronteras-download',
        name: 'Fronteras Download',
        variantLabel: '',
        quantity: 1,
        fulfillmentType: 'digital'
      }]
    }];
  const rawFulfillments = [{
      orderToken: DEMO_ORDER_TOKEN,
      createdAt: '2026-06-11T12:10:00.000Z',
      confirmedAt: '2026-06-11T12:10:00.000Z',
      customerName: DEMO_BUYER_NAME,
      customerEmail: DEMO_BUYER_EMAIL,
      itemId: DEMO_DIGITAL_ITEM_ID,
      productId: 'demo-digital-download',
      itemName: 'Demo Digital Download',
      variantLabel: '',
      sku: DEMO_DIGITAL_ITEM_ID,
      fulfillmentType: 'digital',
      status: 'confirmed',
      paymentStatus: 'paid',
      totalCents: 1200,
      quantity: 1,
      checkInAvailable: false,
      checkedIn: false,
      checkedInQuantity: 0,
      downloadAccessManageable: true,
      downloadAccessStatus: 'active',
      downloadAccessExpiresAt: '',
      downloadAccessExpiresHours: 0,
      downloadAccess: {
        itemId: DEMO_DIGITAL_ITEM_ID,
        status: 'active',
        available: true,
        issuedAt: '2026-06-11T12:10:00.000Z',
        expiresAt: '',
        expiresInSeconds: 0,
        expiresHours: 0
      }
    }, {
      orderToken: DEMO_ORDER_TOKEN,
      createdAt: '2026-06-11T12:10:00.000Z',
      confirmedAt: '2026-06-11T12:10:00.000Z',
      customerName: DEMO_BUYER_NAME,
      customerEmail: DEMO_BUYER_EMAIL,
      itemId: DEMO_TICKET_ITEM_ID,
      productId: 'demo-event-ticket',
      itemName: 'Demo Event Ticket',
      variantLabel: 'General Admission',
      sku: DEMO_TICKET_ITEM_ID,
      fulfillmentType: 'ticket',
      eventStartsAt: '2026-07-01T01:00:00.000Z',
      eventVenue: 'Guild Cinema',
      eventAddress: '3405 Central Ave NE, Albuquerque, NM',
      status: 'confirmed',
      paymentStatus: 'paid',
      totalCents: 2400,
      quantity: 2,
      checkInAvailable: true,
      checkedIn: false,
      checkedInQuantity: 0
    }, {
      orderToken: DEMO_ORDER_TOKEN,
      createdAt: '2026-06-11T12:10:00.000Z',
      confirmedAt: '2026-06-11T12:10:00.000Z',
      customerName: DEMO_BUYER_NAME,
      customerEmail: DEMO_BUYER_EMAIL,
      itemId: DEMO_RSVP_ITEM_ID,
      productId: 'demo-rsvp',
      itemName: 'Demo RSVP',
      variantLabel: '',
      sku: DEMO_RSVP_ITEM_ID,
      fulfillmentType: 'rsvp',
      eventStartsAt: '2026-07-01T01:00:00.000Z',
      eventVenue: 'Guild Cinema',
      eventAddress: '3405 Central Ave NE, Albuquerque, NM',
      status: 'confirmed',
      paymentStatus: 'not_required',
      totalCents: 0,
      quantity: 2,
      checkInAvailable: true,
      checkedIn: false,
      checkedInQuantity: 0,
      registration: {
        version: 1,
        answers: [{
          id: 'accessibility_needs',
          label: 'Accessibility needs or accommodations',
          type: 'textarea',
          scope: 'party',
          value: 'None'
        }],
        attendees: [{
          id: 'attendee-1',
          name: 'Casey Example',
          answers: [{
            id: 'age_group',
            label: 'Age group',
            type: 'single_select',
            scope: 'attendee',
            value: '18_plus',
            displayValue: '18 or older'
          }],
          checkIn: { checkedIn: false, quantity: 0 }
        }, {
          id: 'attendee-2',
          name: 'Kathleen Holscher',
          answers: [{
            id: 'age_group',
            label: 'Age group',
            type: 'single_select',
            scope: 'attendee',
            value: '18_plus',
            displayValue: '18 or older'
          }],
          checkIn: { checkedIn: false, quantity: 0 }
        }]
      }
    }, {
      orderToken: TICKET_ORDER_TOKEN,
      createdAt: '2026-06-11T12:00:00.000Z',
      customerName: TICKET_BUYER_NAME,
      customerEmail: TICKET_BUYER_EMAIL,
      itemId: TICKET_ITEM_ID,
      productId: 'fronteras-ticket',
      itemName: 'Fronteras Screening',
      variantLabel: 'General Admission',
      sku: TICKET_ITEM_ID,
      fulfillmentType: 'ticket',
      eventStartsAt: '2026-07-01T01:00:00.000Z',
      eventVenue: 'Guild Cinema',
      eventAddress: '3405 Central Ave NE, Albuquerque, NM',
      status: 'confirmed',
      paymentStatus: 'paid',
      totalCents: 1200,
      quantity: 1,
      checkInAvailable: true,
      checkedIn: false,
      checkedInQuantity: 0
    }, {
      orderToken: DIGITAL_ORDER_TOKEN,
      createdAt: '2026-06-11T12:05:00.000Z',
      confirmedAt: '2026-06-11T12:05:00.000Z',
      customerName: DIGITAL_BUYER_NAME,
      customerEmail: DIGITAL_BUYER_EMAIL,
      itemId: DIGITAL_ITEM_ID,
      productId: 'fronteras-download',
      itemName: 'Fronteras Download',
      variantLabel: '',
      sku: DIGITAL_ITEM_ID,
      fulfillmentType: 'digital',
      status: 'confirmed',
      paymentStatus: 'paid',
      totalCents: 500,
      quantity: 1,
      checkInAvailable: false,
      checkedIn: false,
      checkedInQuantity: 0,
      downloadAccessManageable: true,
      downloadAccessStatus: 'active',
      downloadAccessExpiresAt: '',
      downloadAccessExpiresHours: 0,
      downloadAccess: {
        itemId: DIGITAL_ITEM_ID,
        status: 'active',
        available: true,
        issuedAt: '2026-06-11T12:05:00.000Z',
        expiresAt: '',
        expiresInSeconds: 0,
        expiresHours: 0,
        history: [{ action: 'reissue', at: '2026-06-11T12:06:00.000Z', by: SUPER_ADMIN_EMAIL }]
      }
    }];
  const allFulfillments = rawFulfillments.map((row) => {
    const checkIn = checkIns[`${row.orderToken}:${row.itemId}`];
    if (!checkIn) return row;
    const quantity = Math.max(0, Number(row.quantity || 0) || 0);
    const checkedIn = checkIn.checkedIn === true;
    const checkedInQuantity = checkedIn
      ? Math.min(quantity, Math.max(1, Number(checkIn.quantity || quantity) || quantity))
      : 0;
    return {
      ...row,
      checkedIn,
      checkedInQuantity,
      checkedInAt: checkedIn ? '2026-06-11T12:15:00.000Z' : '',
      checkedInBy: checkedIn ? SUPER_ADMIN_EMAIL : ''
    };
  });
  const filterOptions = {
    products: Array.from(new Map(allOrders.flatMap((order) => order.items || []).map((item) => [
      item.productId,
      { productId: item.productId, name: item.name }
    ])).values()).sort((a, b) => a.name.localeCompare(b.name))
  };
  const query = String(params.q || '').trim().toLowerCase();
  const productId = String(params.product || '').trim();
  const rowsByToken = new Map<string, typeof allFulfillments>();
  for (const row of allFulfillments) {
    const rows = rowsByToken.get(row.orderToken) || [];
    rows.push(row);
    rowsByToken.set(row.orderToken, rows);
  }
  const queryOrders = query
    ? allOrders.filter((order) => JSON.stringify([order, rowsByToken.get(order.orderToken) || []]).toLowerCase().includes(query))
    : allOrders;
  const productFulfillments = productId
    ? allFulfillments.filter((row) => row.productId === productId)
    : allFulfillments;
  const productOrderTokens = new Set(productFulfillments.map((row) => row.orderToken));
  const orders = queryOrders
    .filter((order) => productOrderTokens.has(order.orderToken))
    .map((order) => productId ? {
      ...order,
      items: order.items.filter((item) => item.productId === productId),
      fulfillmentTypes: Array.from(new Set(order.items
        .filter((item) => item.productId === productId)
        .map((item) => item.fulfillmentType)))
    } : order);
  const orderTokens = new Set(orders.map((order) => order.orderToken));
  const fulfillments = productFulfillments.filter((row) => orderTokens.has(row.orderToken));
  const ticketRows = fulfillments.filter((row) => row.fulfillmentType === 'ticket');
  const fronterasCheckedInQuantity = ticketRows
    .filter((row) => row.itemId === TICKET_ITEM_ID)
    .reduce((sum, row) => sum + Math.max(0, Number(row.checkedInQuantity || 0) || 0), 0);
  const checkedInQuantity = fulfillments
    .filter((row) => row.checkInAvailable)
    .reduce((sum, row) => sum + Math.max(0, Number(row.checkedInQuantity || 0) || 0), 0);
  const attendance = ticketRows.length
    ? {
        totals: {
          eventCount: 1,
          orderCount: 1,
          quantity: 1,
          checkedInQuantity: fronterasCheckedInQuantity,
          uncheckedQuantity: Math.max(0, 1 - fronterasCheckedInQuantity)
        },
        events: [{
          productId: 'fronteras-ticket',
          variantId: 'general',
          itemName: 'Fronteras Screening',
          variantLabel: 'General Admission',
          fulfillmentType: 'ticket',
          eventStartsAt: '2026-07-01T01:00:00.000Z',
          eventVenue: 'Guild Cinema',
          eventAddress: '3405 Central Ave NE, Albuquerque, NM',
          quantity: 1,
          checkedInQuantity: fronterasCheckedInQuantity,
          uncheckedQuantity: Math.max(0, 1 - fronterasCheckedInQuantity),
          checkedInRate: fronterasCheckedInQuantity > 0 ? 100 : 0,
          orderCount: 1,
          rowCount: 1
        }]
      }
    : {
        totals: {
          eventCount: 0,
          orderCount: 0,
          quantity: 0,
          checkedInQuantity: 0,
          uncheckedQuantity: 0
        },
        events: []
      };
  const watermark = Object.keys(checkIns).length
    ? 'orders-v2-1111111111111111'
    : 'orders-v2-0000000000000000';
  if (!query && params.watermark === watermark) {
    return {
      scope: 'store',
      unchanged: true,
      latestKnownUpdatedAt: '2026-06-11T12:10:00.000Z',
      watermark,
      page: {
        watermark,
        latestKnownUpdatedAt: '2026-06-11T12:10:00.000Z'
      },
      filterOptions,
      writeBudget: { readOnly: true, kvWritesExpected: 0 }
    };
  }
  return {
    scope: 'store',
    unchanged: false,
    latestKnownUpdatedAt: '2026-06-11T12:10:00.000Z',
    watermark,
    orders,
    filterOptions,
    totals: {
      orders: orders.length,
      fulfillmentRows: fulfillments.length,
      physicalQuantity: 0,
      digitalQuantity: fulfillments.filter((row) => row.fulfillmentType === 'digital').reduce((sum, row) => sum + row.quantity, 0),
      ticketQuantity: ticketRows.reduce((sum, row) => sum + row.quantity, 0),
      rsvpQuantity: 0,
      checkedInQuantity
    },
    page: {
      cursor: 0,
      returned: orders.length,
      matched: fulfillments.length,
      matchedOrders: orders.length,
      nextCursor: null,
      latestKnownUpdatedAt: '2026-06-11T12:10:00.000Z',
      watermark
    },
    attendance,
    fulfillments,
    writeBudget: { readOnly: true, kvWritesExpected: 0 }
  };
}

function storeAnalyticsPayload(params: Record<string, string> = {}) {
  const filterOptions = {
    products: [
      { productId: 'fronteras-download', name: 'Fronteras Download' },
      { productId: 'fronteras-ticket', name: 'Fronteras Screening' }
    ]
  };
  if (params.product) {
    const ticketSelected = params.product === 'fronteras-ticket';
    const revenueCents = ticketSelected ? 1200 : (params.product === 'fronteras-download' ? 500 : 0);
    const productName = ticketSelected ? 'Fronteras Screening - General Admission' : 'Fronteras Download';
    const fulfillment = ticketSelected ? 'ticket' : 'digital';
    const quantity = revenueCents ? 1 : 0;
    return {
      scope: 'store',
      filters: { productId: params.product },
      filterOptions,
      totals: {
        orders: quantity,
        fulfillmentRows: quantity,
        itemQuantity: quantity,
        revenueCents,
        tipRevenueCents: ticketSelected ? 120 : (revenueCents ? 50 : 0),
        itemSubtotalCents: revenueCents,
        averageOrderCents: revenueCents,
        physicalQuantity: 0,
        digitalQuantity: ticketSelected ? 0 : quantity,
        ticketQuantity: ticketSelected ? quantity : 0,
        checkedInQuantity: 0,
        uncheckedQuantity: ticketSelected ? quantity : 0,
        checkedInRate: 0
      },
      breakdowns: {
        fulfillment: quantity ? [{ key: fulfillment, count: 1, quantity: 1, revenueCents }] : [],
        status: quantity ? [{ key: 'confirmed', count: 1, quantity: 1, revenueCents }] : [],
        payment: quantity ? [{ key: 'paid', count: 1, quantity: 1, revenueCents }] : [],
        referral: quantity ? [{ key: ticketSelected ? 'flyer-crew' : 'direct', count: 1, quantity: 1, revenueCents }] : [],
        channel: quantity ? [{ key: ticketSelected ? 'social' : 'untagged', count: 1, quantity: 1, revenueCents }] : [],
        utmSource: [],
        utmMedium: [],
        utmCampaign: [],
        utmContent: [],
        products: quantity ? [{ key: productName, count: 1, quantity: 1, revenueCents }] : []
      },
      referralLabels: { 'flyer-crew': 'Flyer Crew' },
      generatedAt: '2026-06-11T12:10:00.000Z',
      writeBudget: { readOnly: true, kvWritesExpected: 0 }
    };
  }
  return {
    scope: 'store',
    filterOptions,
    totals: {
      orders: 2,
      fulfillmentRows: 2,
      itemQuantity: 2,
      revenueCents: 1700,
      tipRevenueCents: 170,
      itemSubtotalCents: 1700,
      averageOrderCents: 850,
      physicalQuantity: 0,
      digitalQuantity: 1,
      ticketQuantity: 1,
      checkedInQuantity: 0,
      uncheckedQuantity: 1,
      checkedInRate: 0
    },
    breakdowns: {
      fulfillment: [
        { key: 'ticket', count: 1, quantity: 1, revenueCents: 1200 },
        { key: 'digital', count: 1, quantity: 1, revenueCents: 500 }
      ],
      status: [
        { key: 'confirmed', count: 2, quantity: 2, revenueCents: 1700 }
      ],
      payment: [
        { key: 'paid', count: 2, quantity: 2, revenueCents: 1700 }
      ],
      referral: [
        { key: 'flyer-crew', count: 1, quantity: 1, revenueCents: 1200 },
        { key: 'direct', count: 1, quantity: 1, revenueCents: 500 }
      ],
      utmSource: [
        { key: 'dustwave', count: 1, quantity: 1, revenueCents: 1200 }
      ],
      channel: [
        { key: 'social', count: 1, quantity: 1, revenueCents: 1200 },
        { key: 'untagged', count: 1, quantity: 1, revenueCents: 500 }
      ],
      utmMedium: [
        { key: 'social', count: 1, quantity: 1, revenueCents: 1200 }
      ],
      utmCampaign: [
        { key: 'shop', count: 1, quantity: 1, revenueCents: 1200 }
      ],
      utmContent: [
        { key: 'none', count: 2, quantity: 2, revenueCents: 1700 }
      ],
      products: [
        { key: 'Fronteras Screening - General Admission', count: 1, quantity: 1, revenueCents: 1200 },
        { key: 'Fronteras Download', count: 1, quantity: 1, revenueCents: 500 }
      ]
    },
    referralLabels: {
      'flyer-crew': 'Flyer Crew'
    },
    generatedAt: '2026-06-11T12:10:00.000Z',
    writeBudget: { readOnly: true, kvWritesExpected: 0 }
  };
}

function storeHealthPayload() {
  return {
    scope: 'store',
    overallStatus: 'warning',
    totals: { total: 8, ok: 5, warning: 1, action: 0, info: 2 },
    checks: [{
      key: 'catalog-snapshot',
      label: 'Catalog snapshot',
      status: 'ok',
      detail: '27 products and 33 sellable rows loaded from _products.',
      meta: {
        products: 27,
        rows: 33,
        source: '_products',
        sourceHash: '1234567890abcdef',
        updatedAt: '2026-06-11T12:00:00.000Z'
      }
    }, {
      key: 'download-readiness',
      label: 'Download readiness',
      status: 'ok',
      detail: '1 of 1 download files are ready in R2.',
      meta: {
        count: 1,
        ready: 1,
        missing: 0,
        r2Ready: 1,
        updatedAt: '2026-06-11T12:00:00.000Z'
      }
    }, {
      key: 'inventory-baselines',
      label: 'Inventory baselines',
      status: 'warning',
      detail: '1 inventory row is at or below the launch warning threshold.',
      meta: {
        rows: 1,
        lowRows: 1,
        updatedAt: '2026-06-11T12:00:00.000Z'
      }
    }, {
      key: 'webhook-observability',
      label: 'Webhook activity',
      status: 'info',
      detail: 'No Stripe webhook activity has been recorded in the last 2 days.',
      meta: { received: 0, errorCount: 0 }
    }, {
      key: 'cron-heartbeat',
      label: 'Cron heartbeat',
      status: 'info',
      detail: 'No cron heartbeat has been recorded yet for this environment.',
      meta: { lastRun: '' }
    }, {
      key: 'secret-stripe-secret-key',
      label: 'Stripe secret key',
      status: 'ok',
      detail: 'Configured',
      meta: {}
    }, {
      key: 'secret-stripe-webhook-secret',
      label: 'Stripe webhook secret',
      status: 'ok',
      detail: 'Configured',
      meta: {}
    }, {
      key: 'secret-usps-client-secret',
      label: 'USPS client secret',
      status: 'ok',
      detail: 'Configured',
      meta: {}
    }],
    store: {
      catalog: { totals: { products: 27, rows: 33 }, catalog: { source: '_products', sourceHash: '1234567890abcdef' } },
      downloads: { bucketConfigured: true, totals: { count: 1, ready: 1, missing: 0, r2Ready: 1 } },
      inventory: { rows: 1, scanned: 1, indexed: 1, truncated: false },
      webhooks: { summaries: [], recent: [] },
      cron: { lastRun: '', lastError: null }
    },
    generatedAt: '2026-06-11T12:00:00.000Z',
    writeBudget: { readOnly: true, kvWritesExpected: 0 }
  };
}

function planUsagePayload() {
  return {
    thresholds: { warning: 80, critical: 95 },
    providers: [{
      id: 'cloudflare',
      name: 'Cloudflare',
      planName: 'Workers Paid',
      planKey: 'standard',
      status: 'ok',
      scope: 'Worker script: store-worker',
      upgradeUrl: 'https://dash.cloudflare.com/?to=/:account/workers/plans',
      metrics: [{
        id: 'cloudflare-workers-requests',
        label: 'Workers requests',
        period: 'monthly',
        used: 1200,
        limit: 10000000,
        unit: 'requests',
        percent: 0.012,
        severity: 'ok'
      }, {
        id: 'cloudflare-kv-reads',
        label: 'KV reads',
        period: 'monthly',
        used: 950,
        limit: 10000000,
        unit: 'operations',
        percent: 0.0095,
        severity: 'ok'
      }]
    }, {
      id: 'resend',
      name: 'Resend',
      planName: 'Pro',
      planKey: 'pro',
      status: 'ok',
      scope: 'Team email quota',
      upgradeUrl: 'https://resend.com/settings/billing',
      links: [{ label: 'Usage', url: 'https://resend.com/settings/usage' }],
      metrics: [{
        id: 'resend-monthly-emails',
        label: 'Monthly emails',
        period: 'monthly',
        used: 42,
        limit: 50000,
        unit: 'emails',
        percent: 0.084,
        severity: 'ok'
      }, {
        id: 'resend-daily-emails',
        label: 'Daily emails',
        period: 'daily',
        unlimited: true,
        unit: 'emails',
        severity: 'ok'
      }]
    }],
    generatedAt: '2026-06-11T12:00:00.000Z',
    writeBudget: { readOnly: true, kvWritesExpected: 0 }
  };
}

function storeDownloadFilesPayload() {
  return [{
    fileKey: DIGITAL_ITEM_ID,
    filename: 'fronteras-download.pdf',
    contentType: 'application/pdf',
    source: 'r2',
    status: 'r2_ready',
    ready: true,
    size: 2048,
    uploadedAt: '2026-06-10T12:00:00.000Z',
    attachedTo: [{
      productId: DIGITAL_ITEM_ID,
      variantId: '',
      label: 'DUST WAVE Digital Download',
      sku: DIGITAL_ITEM_ID
    }]
  }];
}

function storeProductsPayload(productStatus = 'active', orderIds: string[] = []) {
  const payload = {
    scope: 'store',
    availability: {
      status: 'ready',
      updatedAt: '2026-06-11T12:00:00.000Z'
    },
    catalog: {
      version: 1,
      source: '_products',
      shippingPresets: ['tshirt', 'sticker', 'poster', 'parcel', 'mug', 'ticket']
    },
    totals: {
      products: 4,
      rows: 4,
      variants: 2,
      trackingInventory: 3,
      withOverrides: 0
    },
    downloads: {
      bucketConfigured: true,
      totals: { count: 1, ready: 1, missing: 0, r2Ready: 1, files: 1 },
      files: storeDownloadFilesPayload(),
      updatedAt: '2026-06-10T12:00:00.000Z'
    },
    rows: [{
      productId: 'fronteras-poster-big',
      variantId: '',
      sku: 'fronteras-poster-big',
      label: 'Fronteras Poster (Big)',
      fulfillmentType: 'physical',
      order: 10,
      collection: 'fronteras',
      storefrontCategory: 'prints',
      priceCents: 3500,
      status: 'active',
      image: '/assets/images/fronteras-poster.png',
      inventoryTracking: true,
      configuredInventory: 12,
      inventory: 12,
      coordinatorLimit: 12,
      claimed: 0,
      reserved: 0,
      available: 12,
      remaining: 12,
      availabilityStatus: 'ready',
      baselineInSync: true,
      hasOverride: false,
      shippingPreset: 'poster'
    }, {
      productId: DIGITAL_ITEM_ID,
      variantId: '',
      sku: DIGITAL_ITEM_ID,
      label: 'DUST WAVE Digital Download',
      fulfillmentType: 'digital',
      order: 20,
      collection: 'dustwave',
      storefrontCategory: 'downloads',
      priceCents: 500,
      status: 'active',
      public: false,
      launchTest: true,
      image: '/assets/images/default.png',
      inventoryTracking: false,
      inventory: 0,
      sold: 0,
      remaining: null,
      hasOverride: false,
      shippingPreset: 'ticket',
      downloadFileKey: DIGITAL_ITEM_ID,
      downloadFilename: 'fronteras-download.pdf'
    }, {
      productId: 'ticket-1',
      variantId: '',
      sku: 'ticket-1',
      label: 'DUST WAVE Event Ticket',
      fulfillmentType: 'ticket',
      order: 30,
      collection: 'dustwave',
      storefrontCategory: 'event-access',
      priceCents: 1200,
      priceMinCents: 1200,
      priceMaxCents: 2000,
      status: 'active',
      public: false,
      launchTest: true,
      image: '/assets/images/dancewave.png',
      inventoryTracking: true,
      configuredInventory: 0,
      inventory: 0,
      coordinatorLimit: 0,
      claimed: 0,
      reserved: 0,
      available: 0,
      remaining: 0,
      availabilityStatus: 'ready',
      baselineInSync: true,
      hasOverride: false,
      variantCount: 2,
      shippingPreset: 'ticket'
    }, {
      productId: RSVP_ITEM_ID,
      variantId: '',
      sku: RSVP_ITEM_ID,
      label: 'DUST WAVE Free RSVP',
      fulfillmentType: 'rsvp',
      order: 40,
      collection: 'dustwave',
      storefrontCategory: 'event-access',
      priceCents: 0,
      status: 'active',
      public: false,
      launchTest: true,
      image: '/assets/images/calendar-2026.png',
      inventoryTracking: true,
      configuredInventory: 0,
      inventory: 0,
      coordinatorLimit: 0,
      claimed: 0,
      reserved: 0,
      available: 0,
      remaining: 0,
      availabilityStatus: 'ready',
      baselineInSync: true,
      hasOverride: false,
      shippingPreset: 'ticket'
    }],
    products: [{
      productId: 'fronteras-poster-big',
      sku: 'poster-1',
      name: 'Fronteras Poster (Big)',
      description: '18" X 24" super heavyweight matte poster. Butterflies are cool.',
      longContent: [{
        type: 'text',
        body: '18" X 24" super heavyweight matte poster. Butterflies are cool.',
        align: 'left'
      }],
      slug: 'fronteras-poster-big',
      sourcePath: '_products/fronteras-poster-big.md',
      order: 10,
      priceCents: 3500,
      status: 'active',
      fulfillmentType: 'physical',
      image: '/assets/images/fronteras-poster.png',
      collection: 'fronteras',
      storefrontCategory: 'prints',
      shippingPreset: 'poster',
      inventoryTracking: true,
      inventory: 12,
      variants: []
    }, {
      productId: DIGITAL_ITEM_ID,
      name: 'DUST WAVE Digital Download',
      description: 'A starter digital-download product for Store post-payment signed-link flow.',
      longContent: [],
      slug: 'dust-wave-digital-download',
      sourcePath: '_products/dust-wave-digital-download.md',
      order: 20,
      priceCents: 500,
      status: 'active',
      public: false,
      launchTest: true,
      fulfillmentType: 'digital',
      image: '/assets/images/default.png',
      collection: 'dustwave',
      storefrontCategory: 'downloads',
      shippingPreset: 'ticket',
      inventoryTracking: false,
      inventory: 0,
      downloadFileKey: DIGITAL_ITEM_ID,
      downloadFilename: 'fronteras-download.pdf',
      variants: []
    }, {
      productId: 'ticket-1',
      name: 'DUST WAVE Event Ticket',
      description: 'A starter paid ticket product.',
      longContent: [],
      slug: 'dust-wave-event-ticket',
      sourcePath: '_products/dust-wave-event-ticket.md',
      order: 30,
      priceCents: 1200,
      status: 'active',
      public: false,
      launchTest: true,
      fulfillmentType: 'ticket',
      image: '/assets/images/dancewave.png',
      collection: 'dustwave',
      storefrontCategory: 'event-access',
      shippingPreset: 'ticket',
      inventoryTracking: true,
      inventory: 0,
      eventStartsAt: '2026-08-22T13:30:00-06:00',
      eventEndsAt: '2026-08-22T15:00:00-06:00',
      eventFollowupEnabled: true,
      eventFollowupScheduledAt: '2026-08-23T15:00:00-06:00',
      eventFollowupLocked: true,
      eventVenue: 'Guild Cinema',
      eventAddress: '3405 Central Ave NE\nAlbuquerque, NM 87106',
      variantOptionName: 'Ticket Type',
      variants: [{
        id: 'general',
        label: 'General Admission',
        sku: 'ticket-1-general',
        priceCents: 1200,
        inventory: 0,
        status: 'active'
      }, {
        id: 'supporter',
        label: 'Supporter Ticket',
        sku: 'ticket-1-supporter',
        priceCents: 2000,
        inventory: 0,
        status: 'active'
      }]
    }, {
      productId: RSVP_ITEM_ID,
      name: 'DUST WAVE Free RSVP',
      description: "A starter free RSVP product for Store's no-payment, Turnstile-protected ticket flow.",
      longContent: [],
      slug: 'dust-wave-free-rsvp',
      sourcePath: '_products/dust-wave-free-rsvp.md',
      order: 40,
      priceCents: 0,
      status: 'active',
      public: false,
      launchTest: true,
      fulfillmentType: 'rsvp',
      image: '/assets/images/calendar-2026.png',
      collection: 'dustwave',
      storefrontCategory: 'event-access',
      shippingPreset: 'ticket',
      inventoryTracking: true,
      inventory: 0,
      rsvpRegistrationEnabled: true,
      rsvpRegistrationOpensAt: '2026-08-01T06:00:00.000Z',
      rsvpRegistrationClosesAt: '2026-12-18T06:59:00.000Z',
      rsvpMaxPartySize: 4,
      rsvpRequireContactName: true,
      rsvpRequireAttendeeNames: true,
      rsvpQuestions: [{
        id: 'accessibility_needs',
        label: 'Accessibility needs or accommodations',
        type: 'textarea',
        scope: 'party',
        required: false,
        maxLength: 500,
        options: []
      }],
      variants: []
    }],
    writeBudget: { readOnly: true, kvWritesExpected: 0 }
  };
  payload.rows[0].status = productStatus;
  payload.products[0].status = productStatus;
  if (orderIds.length === payload.products.length) {
    const orderByProductId = new Map(orderIds.map((productId, index) => [productId, index]));
    [payload.rows, payload.products].forEach((items) => {
      items.sort((left, right) => (
        (orderByProductId.get(left.productId) ?? items.length) -
        (orderByProductId.get(right.productId) ?? items.length)
      ));
      items.forEach((item, index) => {
        item.order = (index + 1) * 10;
      });
    });
  }
  return payload;
}

function storeCouponsPayload() {
  return {
    scope: 'store',
    coupons: [{
      id: 'save10',
      code: 'SAVE10',
      description: 'Ten percent off the whole cart.',
      status: 'active',
      discountType: 'percent',
      percentOff: 10,
      amountOffCents: 0,
      appliesTo: 'cart',
      productIds: [],
      createdAt: '2026-06-10T12:00:00.000Z',
      updatedAt: '2026-06-10T12:00:00.000Z'
    }, {
      id: 'poster5',
      code: 'POSTER5',
      description: 'Five dollars off the Fronteras poster.',
      status: 'draft',
      discountType: 'amount',
      percentOff: 0,
      amountOffCents: 500,
      appliesTo: 'products',
      productIds: ['fronteras-poster-big'],
      createdAt: '2026-06-10T12:00:00.000Z',
      updatedAt: '2026-06-10T12:00:00.000Z'
    }],
    products: [{
      productId: 'fronteras-poster-big',
      name: 'Fronteras Poster (Big)',
      status: 'active',
      fulfillmentType: 'physical',
      collection: 'fronteras',
      category: 'prints'
    }, {
      productId: DIGITAL_ITEM_ID,
      name: 'DUST WAVE Digital Download',
      status: 'active',
      fulfillmentType: 'digital',
      collection: 'dustwave',
      category: 'downloads'
    }],
    totals: {
      coupons: 2,
      active: 1,
      draft: 1
    },
    updatedAt: '2026-06-10T12:00:00.000Z',
    writeBudget: { readOnly: true, kvWritesExpected: 0 }
  };
}

function storeDownloadsPayload() {
  return {
    scope: 'store',
    bucketConfigured: true,
    totals: { count: 1, ready: 1, missing: 0, files: 1 },
    rows: [{
      productId: DIGITAL_ITEM_ID,
      variantId: '',
      sku: DIGITAL_ITEM_ID,
      label: 'DUST WAVE Digital Download',
      fileKey: DIGITAL_ITEM_ID,
      filename: 'fronteras-download.pdf',
      source: 'product',
      status: 'ready',
      ready: true,
      size: 2048,
      uploadedAt: '2026-06-10T12:00:00.000Z'
    }],
    files: storeDownloadFilesPayload(),
    writeBudget: { readOnly: true, kvWritesExpected: 0 }
  };
}

async function selectSettingsSection(page: any, name: string) {
  const tab = page.locator('#admin-settings-section-tabs button').filter({ hasText: name }).first();
  const mobileSelect = page.locator('#admin-settings-section-tabs + .admin-mobile-tab-select select');
  await expect.poll(async () => {
    const tabVisible = await tab.isVisible().catch(() => false);
    const selectVisible = await mobileSelect.isVisible().catch(() => false);
    return tabVisible || selectVisible;
  }).toBe(true);
  if (await tab.isVisible().catch(() => false)) {
    await tab.click();
  } else {
    await mobileSelect.selectOption({ label: name });
  }
  await expect(tab).toHaveAttribute('aria-selected', 'true');
}

async function selectAdminSection(page: any, name: string) {
  const tab = page.locator('[data-admin-tabs] > .admin-tabs__list button').filter({ hasText: name }).first();
  if (await tab.isVisible().catch(() => false)) {
    await tab.click();
  } else {
    await page.locator('[data-admin-tabs] > .admin-mobile-tab-select select').selectOption({ label: name });
  }
  await expect(tab).toHaveAttribute('aria-selected', 'true');
}

test.describe('Admin Dashboard', () => {
  for (const lang of ['en', 'es']) {
    test(`uses independent row headers for coupons, downloads, products, and reminder outcomes in ${lang}`, async ({ page }) => {
      await routeAdminWorker(page);
      const coupons = storeCouponsPayload();
      coupons.coupons = Array.from({ length: 115 }, (_, i) => ({ ...coupons.coupons[0], code: 'CODE' + i }));
      const files = coupons.coupons.map(({ code }) => ({ fileKey: code, filename: code + '.pdf' }));
      const products = coupons.coupons.map(({ code }) => ({ key: code, quantity: 1, revenueCents: 100 }));
      await page.route(WORKER_BASE + '/admin/store/coupons', route => route.fulfill({ headers: JSON_HEADERS, json: coupons }));
      await page.route(WORKER_BASE + '/admin/store/downloads', route => route.fulfill({ headers: JSON_HEADERS, json: { files } }));
      await page.route(WORKER_BASE + '/admin/store/analytics', route => route.fulfill({
        headers: JSON_HEADERS, json: { ...storeAnalyticsPayload(), breakdowns: { products } }
      }));
      await page.route(WORKER_BASE + '/admin/store/marketing/abandoned-checkout/health', route => route.fulfill({
        headers: JSON_HEADERS, json: { totals: {}, recentOutcomes: products.slice(0, 20).map(() => ({ type: 'sent' })) }
      }));
      const start = (lang === 'es' ? '/es' : '') + '/admin/?admin_login=table-sizes';
      await gotoDomReady(page, start);
      const count = (key: string) => page.locator(`[data-table-count="${key}"]`);
      const control = (key: string, value: string) => page.locator(`[data-table-rows="${key}"]`).getByRole('button', { name: value, exact: true });
      const all = lang === 'es' ? 'Todas' : 'All';
      const open = (tab: string) => page.locator(`[data-admin-tab="store-${tab}"]`).click();
      await open('coupons');
      await expect(count('coupons')).toHaveText(lang === 'es' ? '1–25 de 115 cupones' : '1–25 of 115 coupons');
      await control('coupons', '50').click();
      await page.locator('[data-store-coupon-edit="CODE49"]').click();
      const description = page.locator('[data-store-coupon-field="description"]');
      await description.fill('Keep this draft');
      await control('coupons', '25').click();
      await expect(description).toHaveValue('Keep this draft');
      await expect(page.locator('[data-store-coupon-edit]')).toHaveCount(25);
      await control('coupons', '50').click();
      await expect(description).toHaveValue('Keep this draft');
      await open('downloads');
      await expect(count('downloads')).toHaveText(lang === 'es' ? '1–25 de 115 archivos' : '1–25 of 115 files');
      const upload = page.locator('[data-store-download-create] input[type="file"]');
      await upload.setInputFiles({ name: 'draft.pdf', mimeType: 'application/pdf', buffer: Buffer.from('fixture') });
      await control('downloads', '100').click();
      await expect(page.locator('.admin-store-downloads__table tbody tr')).toHaveCount(100);
      expect(await upload.evaluate((input: HTMLInputElement) => input.files?.[0].name)).toBe('draft.pdf');
      await open('analytics');
      await expect(count('topProducts')).toContainText(lang === 'es' ? '115 productos' : '115 products');
      await expect(page.locator('.admin-store-analytics__table tbody tr')).toHaveCount(25);
      const [csv] = await Promise.all([page.waitForEvent('download'), page.locator('[data-store-analytics-export]').click()]);
      expect(fs.readFileSync((await csv.path())!, 'utf8').trimEnd().split('\n')).toHaveLength(116);
      await control('topProducts', all).click();
      await expect(page.locator('.admin-store-analytics__table tbody tr')).toHaveCount(115);
      await open('marketing');
      await expect(count('reminderOutcomes')).toHaveText(lang === 'es' ? '20 resultados' : '20 outcomes');
      await control('reminderOutcomes', all).click();
      await expect(page.locator('.admin-store-marketing__outcomes-table tbody tr')).toHaveCount(20);
      await page.setViewportSize({ width: 390, height: 844 });
      await control('reminderOutcomes', all).scrollIntoViewIfNeeded();
      await expect(control('reminderOutcomes', all)).toBeInViewport();
      await expectNoHorizontalOverflow(page);
      await page.setViewportSize({ width: 1280, height: 800 });
      await gotoDomReady(page, start);
      await expect(control('reminderOutcomes', all)).toHaveAttribute('aria-pressed', 'true');
      await open('coupons');
      await expect(control('coupons', '50')).toHaveAttribute('aria-pressed', 'true');
      await open('downloads');
      await expect(control('downloads', '100')).toHaveAttribute('aria-pressed', 'true');
    });
  }

  for (const lang of ['en', 'es']) {
    test(`lays out audit filters, columns, and shared row controls in ${lang}`, async ({ page }, testInfo) => {
      const calls = await routeAdminWorker(page);
      const events = Array.from({ length: 270 }, (_, index) => index % 2 === 0 ? {
        createdAt: '2026-12-05T23:38:00Z', action: 'workers_cache:purge', adminEmail: 'deploy@github-actions'
      } : {
        createdAt: '2026-12-04T20:31:00Z', action: 'store_product:update',
        adminEmail: 'store-operations@example.com',
        productId: index === 1 ? 'fronteras-poster' : 'products/' + 'lengthy-file-identifier-'.repeat(5),
        changedFields: ['fulfillment_type', 'shipping_preset']
      });
      await page.route(`${WORKER_BASE}/admin/audit?**`, route => {
        const params = new URL(route.request().url()).searchParams;
        const matches = events.filter(row => row.action.includes(params.get('action') || ''));
        const limit = params.get('limit');
        return route.fulfill({ headers: JSON_HEADERS, json: {
          rows: matches.slice(0, limit === 'all' ? matches.length : Number(limit)),
          page: { matched: matches.length }
        } });
      });
      await page.setViewportSize({ width: 1440, height: 940 });
      await gotoDomReady(page, (lang === 'es' ? '/es' : '') + '/admin/?admin_login=audit-layout');
      await selectSettingsSection(page, lang === 'es' ? 'Registro de auditoría' : 'Audit log');
      const audit = page.locator('[data-admin-audit-review]');
      const control = audit.getByRole('group', { name: lang === 'es' ? 'Filas' : 'Rows' });
      const count = audit.locator('[data-table-count="audit"]');
      const rows = audit.locator('tbody tr');
      await expect(count).toContainText(lang === 'es' ? '1–25 de 270 eventos' : '1–25 of 270 matching events');
      await expect(rows).toHaveCount(25);
      for (const width of [1920, 1440, 1024, 768, 390, 320]) {
        await page.setViewportSize({ width, height: 940 });
        await waitForStableRendering(page);
        const layout = await audit.evaluate(element => {
          const inputs = Array.from(element.querySelectorAll('input'), field => field.getBoundingClientRect());
          const buttons = Array.from(element.querySelectorAll('form button'), button => button.getBoundingClientRect());
          const table = element.querySelector('table')!;
          const row = table.tBodies[0].rows[0];
          return {
            inputs: inputs.map(({ x, y, width, height }) => ({ x, y, width, height })),
            actionsApart: buttons[1].top >= buttons[0].bottom + 6 || buttons[1].left >= buttons[0].right + 6,
            rowDisplay: getComputedStyle(row).display,
            timeWidth: row.cells[0].offsetWidth,
            rowHeight: row.offsetHeight,
            label: getComputedStyle(row.cells[0], '::before').content,
            overflow: element.scrollWidth - element.clientWidth
          };
        });
        expect(layout.overflow, `panel overflow at ${width}`).toBeLessThanOrEqual(1);
        expect(layout.actionsApart).toBe(true);
        expect(layout.inputs.every(input => Math.abs(input.width - layout.inputs[0].width) <= 1 &&
          Math.abs(input.height - layout.inputs[0].height) <= 1)).toBe(true);
        if (width >= 1440) {
          expect(layout.inputs.every(input => Math.abs(input.y - layout.inputs[0].y) <= 1), JSON.stringify(layout.inputs)).toBe(true);
          expect(layout.rowDisplay).toBe('table-row');
          expect(layout.timeWidth).toBeGreaterThan(110);
          expect(layout.rowHeight).toBeLessThan(70);
        }
        if (width <= 390) {
          expect(layout.rowDisplay).toBe('grid');
          expect(layout.label).toContain(lang === 'es' ? 'Hora' : 'Time');
          expect(layout.inputs[1].y).toBeGreaterThan(layout.inputs[0].y);
        }
        if (lang === 'en' && [1440, 390].includes(width)) {
          await audit.locator('form').evaluate(form => form.scrollIntoView({ block: 'start' }));
          const panel = (await audit.boundingBox())!;
          const lastRow = (await rows.nth(1).boundingBox())!;
          const preview = testInfo.outputPath('audit-' + width + '.png');
          await page.screenshot({ path: preview, animations: 'disabled', clip: { ...panel, height: lastRow.y + lastRow.height - panel.y } });
          await testInfo.attach('audit-' + width, { path: preview, contentType: 'image/png' });
        }
      }
      for (const [label, total] of [['50', 50], ['100', 100], [lang === 'es' ? 'Todas' : 'All', 270]] as const) {
        const button = control.getByRole('button', { name: label, exact: true });
        await button.click();
        await expect(button).toHaveAttribute('aria-pressed', 'true');
        await expect(rows).toHaveCount(total);
      }
      await audit.locator('[name="action"]').fill('workers_cache');
      await audit.locator('[type="submit"]').click();
      await expect(rows).toHaveCount(135);
      await control.getByRole('button', { name: '25' }).click();
      await expect(rows).toHaveCount(25);
      await audit.getByRole('button', { name: lang === 'es' ? 'Exportar CSV filtrado' : 'Export filtered CSV' }).click();
      await expect.poll(() => calls.auditCsv.at(-1)).toEqual({ action: 'workers_cache' });
      await audit.locator('[name="action"]').fill('unknown');
      await audit.locator('[type="submit"]').click();
      await expect(rows).toHaveCount(0);
      await expect(count).toContainText(lang === 'es' ? '0 eventos' : '0 matching events');
      await control.getByRole('button', { name: '50' }).click();
      await gotoDomReady(page, (lang === 'es' ? '/es' : '') + '/admin/?admin_login=audit-reload');
      await expect(control.getByRole('button', { name: '50' })).toHaveAttribute('aria-pressed', 'true');
      await expect(rows).toHaveCount(50);
    });
  }

  for (const { width, lang = 'en', textScale = 100 } of [
    { width: 1440 }, { width: 1280 }, { width: 1024 }, { width: 768 },
    { width: 390 }, { width: 320 }, { width: 1280, lang: 'es' }, { width: 1280, textScale: 200 }
  ]) {
    test(`keeps product price ranges inside their column at ${width}px (${lang}, ${textScale}%)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 1000 });
      const productsPayload = storeProductsPayload();
      Object.assign(productsPayload.rows[1], {
        label: 'A Night in Paradiso Sponsorship', fulfillmentType: 'service',
        priceCents: 10000, priceMinCents: 10000, priceMaxCents: 100000,
        variantCount: 4, public: true, launchTest: false
      });
      Object.assign(productsPayload.rows[2], { priceMinCents: 9999999, priceMaxCents: 100000000 });
      await routeAdminWorker(page, { productsPayload });
      await gotoDomReady(page, `${lang === 'es' ? '/es' : ''}/admin/?admin_login=product-price-layout`);
      await expect(page.locator('#admin-app')).toBeVisible();
      await selectAdminSection(page, lang === 'es' ? 'Productos' : 'Products');
      const table = page.locator('.admin-store-products__table');
      await expect(table).toContainText('A Night in Paradiso Sponsorship');
      if (textScale !== 100) await applyTextScale(page, textScale);
      await waitForStableRendering(page);
      const overflowingPrices = await table.locator('.admin-store-products__price').evaluateAll(prices => {
        return prices.filter(price => {
          const bounds = price.getBoundingClientRect();
          const range = document.createRange();
          range.selectNodeContents(price);
          return Array.from(range.getClientRects()).some(rect => rect.left < bounds.left - 1 || rect.right > bounds.right + 1);
        }).map(price => price.textContent);
      });
      await table.screenshot({ path: testInfo.outputPath('product-price-ranges.png') });
      expect(overflowingPrices).toEqual([]);
      await expectNoHorizontalOverflow(page);
    });
  }

  for (const width of [320, 390, 1280]) {
    test(`adds and removes daily product report recipients in Create and Edit at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      const productsPayload = storeProductsPayload();
      Object.assign(productsPayload.products[0], { dailyReportEmails: ['existing@example.com'] });
      const calls = await routeAdminWorker(page, { productsPayload });
      await gotoDomReady(page, '/admin/?admin_login=product-reports');
      await expect(page.locator('#admin-app')).toBeVisible();
      await selectAdminSection(page, 'Products');
      await page.locator('tr[data-store-product-order-row]').filter({ hasText: 'Fronteras Poster (Big)' })
        .getByRole('button', { name: 'Edit', exact: true }).click();
      const editor = page.locator('[data-store-product-editor="fronteras-poster-big"]');
      const emails = editor.getByRole('textbox', { name: 'Daily product report emails', exact: true });
      await expect(editor.getByRole('button', { name: 'Remove email existing@example.com' })).toBeVisible();
      await emails.fill('a-long-report-recipient-address@example.com');
      await emails.press('Enter');
      await expect(editor.getByRole('button', { name: 'Remove email a-long-report-recipient-address@example.com' })).toBeVisible();
      await editor.getByRole('button', { name: 'Remove email existing@example.com' }).click();
      await editor.getByRole('button', { name: 'Remove email a-long-report-recipient-address@example.com' }).click();
      await expectNoHorizontalOverflow(page);
      await expectNoAxeViolations(page, '[data-store-product-field="dailyReportEmails"]');
      await editor.getByRole('button', { name: 'Publish changes', exact: true }).click();
      await expect.poll(() => calls.storeProductPublishes.length).toBe(1);
      expect(calls.storeProductPublishes[0].fields.dailyReportEmails).toEqual([]);
      await expect.poll(() => calls.storeProducts.length).toBe(2);
      await page.locator('#admin-store-product-create').click();
      const create = page.locator('[data-store-product-editor="__new_store_product__"]');
      await create.locator('[data-store-product-field="name"]').fill('Report test service');
      await create.locator('[data-store-product-field="fulfillmentType"]').selectOption('service');
      const newEmails = create.getByRole('textbox', { name: 'Daily product report emails', exact: true });
      await newEmails.fill('first@example.com,');
      await newEmails.fill('a-long-report-recipient-address@example.com');
      await expectNoHorizontalOverflow(page);
      await create.getByRole('button', { name: 'Create product', exact: true }).click();
      await expect.poll(() => calls.storeProductPublishes.length).toBe(2);
      expect(calls.storeProductPublishes[1].fields.dailyReportEmails).toEqual(['first@example.com', 'a-long-report-recipient-address@example.com']);
    });
  }

  test('authors a pay what you want service with suggested amounts', async ({ page }) => {
    const calls = await routeAdminWorker(page);
    await gotoDomReady(page, '/admin/?admin_login=contribution-setup');
    await expect(page.locator('#admin-app')).toBeVisible();
    await selectAdminSection(page, 'Products');
    await page.locator('#admin-store-product-create').click();
    const editor = page.locator('[data-store-product-editor="__new_store_product__"]');
    await editor.locator('[data-store-product-field="name"]').fill('Support Test Film');
    await editor.locator('[data-store-product-field="fulfillmentType"]').selectOption('service');
    await editor.locator('[data-store-product-field="inventoryTracking"]').selectOption('false');
    await editor.locator('[data-store-product-field="pricingMode"]').selectOption('pay_what_you_want');
    await expect(editor.locator('[data-store-product-field="suggestedAmounts"]')).toBeVisible();
    await editor.locator('[data-store-product-field="price"]').fill('10');
    await editor.locator('[data-store-product-field="suggestedAmounts"]').fill('10, 25, 50, 100');
    await expect.poll(() => calls.storeProductPreviews.some((body: any) => body.fields?.suggestedAmounts?.length === 4)).toBe(true);
    await editor.locator('[data-store-product-publish]').click();
    await expect.poll(() => calls.storeProductPublishes.length).toBe(1);
    expect(calls.storeProductPublishes[0]).toMatchObject({ createProduct: true, fields: {
      fulfillmentType: 'service', pricingMode: 'pay_what_you_want', suggestedAmounts: [10, 25, 50, 100], price: 10, inventoryTracking: false
    }, variants: [] });
  });

  test('covers Store admin login, settings, readiness, plan usage, analytics, marketing, orders, products, downloads, and inventory', async ({ page }) => {
    const calls = await routeAdminWorker(page);
    const sandboxScriptErrors: string[] = [];
    page.on('console', (message) => {
      const text = message.text();
      if (text.includes('Blocked script execution')) sandboxScriptErrors.push(text);
    });
    page.on('dialog', async (dialog) => {
      await dialog.accept();
    });

    await gotoDomReady(page, '/admin/');
    await expect(page.locator('#admin-auth-panel')).toBeVisible();
    await page.locator('#admin-email').fill(SUPER_ADMIN_EMAIL);
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');

    await expect.poll(() => calls.authStart.length).toBe(1);
    expect(calls.authStart[0]).toMatchObject({ email: SUPER_ADMIN_EMAIL, preferredLang: 'en' });
    await expect(page.locator('#admin-auth-status')).toContainText('Local login link ready.');
    await expect(page.locator('#admin-auth-status a')).toHaveAttribute('href', `${SITE_BASE}/admin/?admin_login=test-token`);

	    const initialReadyStartedAt = Date.now();
	    await page.locator('#admin-auth-status a').click();
    await expect.poll(() => calls.authExchange.length).toBe(1);
    await expect(page.locator('#admin-app')).toBeVisible();
	    await expect(page.getByText(`Signed in as ${SUPER_ADMIN_EMAIL}`)).toBeVisible();
	    expect(Date.now() - initialReadyStartedAt).toBeLessThanOrEqual(performanceBudgets.initialReadyMs);
	    await expect(page.locator('[data-admin-tabs] > .admin-tabs__list').getByRole('tab')).toHaveText([
	      'Settings',
	      'Products',
	      'Coupons',
	      'Downloads',
	      'Orders',
	      'Licenses',
	      'Analytics',
	      'Marketing'
	    ]);
	    expect(calls.summary).toHaveLength(0);
	    await expect.poll(() => calls.settings.length).toBeGreaterThan(0);
	    await expect(page.locator('#admin-settings-section-tabs [data-settings-section-label="Marketing"]')).toHaveCount(0);
	    await expect(page.locator('#admin-settings-section-tabs [data-settings-section-label="Analytics"]')).toHaveCount(0);
	    await expect(page.getByRole('button', { name: 'About Dashboard' })).toHaveCount(0);
	    await expect(page.locator('#admin-overview-title')).toHaveCSS('font-family', /gambado-sans/);
	    await expect(calls.settings[0].params).toMatchObject({ preferredLang: 'en' });

	    await selectSettingsSection(page, 'Platform');
	    await expect(page.locator('[data-settings-section-panel="Platform"] .admin-settings__section-title')).toHaveCount(0);
	    await expect(page.getByRole('button', { name: 'About Platform' })).toHaveCount(0);
	    await expect(page.getByRole('button', { name: 'About Site title' })).toBeVisible();
	    await expect(page.getByRole('button', { name: 'About Name' })).toBeVisible();
		    await expect(page.locator('[data-settings-path="title"]')).toHaveValue('Shop');
	    await expect(page.locator('[data-settings-path="platform.name"]')).toHaveValue('Shop');
	    await expect(page.locator('[data-settings-path="platform.company_name"]')).toHaveValue('Dust Wave');
	    await expect(page.locator('[data-settings-path="add_ons.enabled"]')).toHaveValue('true');
	    await expect(page.locator('[data-settings-path="add_ons.product_count"]')).toHaveValue('3');

    await selectSettingsSection(page, 'Post-event email');
    const followupSettings = page.locator('[data-settings-section-panel="Post-event email"]');
    await expect(followupSettings.locator('.admin-settings__field-grid')).toHaveCount(6);
    await expect.poll(() => calls.storeEventFollowupProducts.length).toBe(1);
    await expect.poll(() => calls.storeEventFollowupPreviews.length).toBeGreaterThanOrEqual(1);
    await expect(followupSettings.locator('[data-event-followup-preview-product] option')).toHaveCount(1);
    await expect(followupSettings.locator('[data-event-followup-preview-frame]')).toBeVisible();
    await expect(followupSettings.locator('[data-event-followup-preview-frame]')).toHaveAttribute('src', '/admin/email-preview-frame/');
    await expect(followupSettings.locator('[data-event-followup-preview-refresh]')).toHaveCount(0);
    await expect(followupSettings.locator('.admin-event-followup-preview__recipient')).toHaveCount(0);
    await expect(followupSettings.getByText('to preview recipient')).toHaveCount(0);
    const timingGrid = followupSettings.locator('[data-settings-layout-group="event-followup-timing-compliance"]');
    await expect(timingGrid.locator('.admin-settings__field-grid-item').nth(0)).toHaveAttribute('data-settings-row-label', 'Commercial email postal address');
    await expect(timingGrid.locator('.admin-settings__field-grid-item').nth(1)).toHaveAttribute('data-settings-row-label', 'Post-event delay hours');
    await expect.poll(async () => {
      const timingBoxes = await timingGrid.locator('.admin-settings__field-grid-item').evaluateAll((items) => items.map((item) => item.getBoundingClientRect().width));
      return timingBoxes[0] / timingBoxes[1];
    }).toBeGreaterThan(1.8);
    const oneTimeGrid = followupSettings.locator('[data-settings-layout-group="event-followup-one-time"]');
    await expect.poll(async () => {
      const oneTimeBoxes = await oneTimeGrid.locator('.admin-settings__field-grid-item').evaluateAll((items) => items.map((item) => item.getBoundingClientRect().width));
      return oneTimeBoxes[0] / oneTimeBoxes[1];
    }).toBeGreaterThan(1.4);
    for (const label of ['Suggested amount (USD)', 'Monthly amount (USD)']) {
      const labelControl = followupSettings.locator(`[data-settings-row-label="${label}"] .admin-settings__row-header > label`);
      await expect.poll(() => labelControl.evaluate((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return range.getClientRects().length;
      })).toBe(1);
    }
    const englishMissionEditor = followupSettings.locator('[data-settings-rich-text-editor="email.event_followup.mission"]');
    const englishMissionLabelId = await englishMissionEditor.getAttribute('aria-labelledby');
    expect(englishMissionLabelId).toBeTruthy();
    await expect(followupSettings.locator(`#${englishMissionLabelId}`)).toHaveAttribute('data-settings-label', 'true');
    await expect(followupSettings.locator(`label[for="${await englishMissionEditor.getAttribute('id')}"]`)).toHaveCount(0);
    await expect(englishMissionEditor.locator('strong')).toContainText('independent film.');
    const englishMissionToolbar = englishMissionEditor.locator('..').getByRole('toolbar');
    for (const format of ['Bold', 'Italic', 'Underline', 'Link']) {
      await expect(englishMissionToolbar.getByRole('button', { name: format })).toBeVisible();
    }
    await englishMissionEditor.evaluate((editor) => {
      editor.innerHTML = '<p><strong>Bold</strong> <em>Italic</em> <u>Underline</u> <a href="https://dustwave.xyz/mission">Link</a></p>';
      editor.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await expect.poll(() => calls.storeEventFollowupPreviews.at(-1)?.settings?.mission).toBe('**Bold** *Italic* <u>Underline</u> [Link](https://dustwave.xyz/mission)');
    const spanishMissionEditor = followupSettings.locator('[data-settings-rich-text-editor="email.event_followup.mission_es"]');
    const spanishMissionLabelId = await spanishMissionEditor.getAttribute('aria-labelledby');
    expect(spanishMissionLabelId).toBeTruthy();
    await expect(followupSettings.locator(`#${spanishMissionLabelId}`)).toHaveAttribute('data-settings-label', 'true');
    await expect(followupSettings.locator(`label[for="${await spanishMissionEditor.getAttribute('id')}"]`)).toHaveCount(0);
    const spanishMissionToolbar = spanishMissionEditor.locator('..').getByRole('toolbar');
    for (const format of ['Bold', 'Italic', 'Underline', 'Link']) {
      await expect(spanishMissionToolbar.getByRole('button', { name: format })).toBeVisible();
    }
    const linkButton = spanishMissionToolbar.getByRole('button', { name: 'Link' });
    await expect(linkButton).toHaveText('');
    await expect(linkButton.locator('svg')).toHaveAttribute('aria-hidden', 'true');
    await expect.poll(async () => {
      const [boldWidth, linkWidth] = await Promise.all([
        spanishMissionToolbar.getByRole('button', { name: 'Bold' }).evaluate((button) => button.getBoundingClientRect().width),
        linkButton.evaluate((button) => button.getBoundingClientRect().width)
      ]);
      return Math.abs(boldWidth - linkWidth);
    }).toBeLessThanOrEqual(1);
    await spanishMissionEditor.evaluate((editor) => {
      editor.innerHTML = Array.from({ length: 12 }, (_, index) => `<p>Spanish mission line ${index + 1}</p>`).join('');
    });
    await expect.poll(async () => {
      const [englishHeight, spanishHeight] = await Promise.all([
        englishMissionEditor.evaluate((editor) => editor.getBoundingClientRect().height),
        spanishMissionEditor.evaluate((editor) => editor.getBoundingClientRect().height)
      ]);
      return Math.abs(englishHeight - spanishHeight);
    }).toBeLessThanOrEqual(1);
    await spanishMissionEditor.fill('Una misión española sin publicar.');
    await expect.poll(() => calls.storeEventFollowupPreviews.at(-1)?.settings?.missionEs).toBe('Una misión española sin publicar.');
    await followupSettings.locator('[data-event-followup-preview-language]').selectOption('es');
    await expect.poll(() => calls.storeEventFollowupPreviews.at(-1)?.preferredLang).toBe('es');
    await expect(followupSettings.locator('[data-event-followup-preview-subject]')).toContainText('Gracias por acompañarnos');
    await expect(followupSettings.locator('[data-event-followup-preview-sender-name]')).toHaveText('Dust Wave Shop');
    const emailPreview = followupSettings.frameLocator('[data-event-followup-preview-frame]');
    await expect(emailPreview.locator('h1')).toContainText('You showed up -- and that matters.');
    await expect(emailPreview.locator('p')).toHaveCSS('font-weight', '700');
    await expect(emailPreview.locator('body')).toHaveCSS('max-width', '600px');
    await expect(emailPreview.locator('html')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    const desktopViewport = page.viewportSize() || { width: 1280, height: 720 };
    await page.setViewportSize({ width: 390, height: 844 });
    await expectNoHorizontalOverflow(page);
    for (const grid of [timingGrid, oneTimeGrid]) {
      const itemTops = await grid.locator('.admin-settings__field-grid-item').evaluateAll((items) => items.map((item) => item.getBoundingClientRect().top));
      expect(Math.abs(itemTops[0] - itemTops[1])).toBeGreaterThan(8);
    }
    await expect(englishMissionToolbar.getByRole('button', { name: 'Link' })).toBeVisible();
    await page.setViewportSize(desktopViewport);

    await selectSettingsSection(page, 'Brand & SEO');
    const brandPanel = page.locator('[data-settings-section-panel="Brand & SEO"]');
    await expect(brandPanel.locator('.admin-settings__field-grid')).toHaveCount(4);
    await expect(brandPanel.locator('.admin-settings__field-grid .admin-settings__field-grid-item')).toHaveCount(11);
    await expect(brandPanel.locator('.admin-settings__image-preview img')).toHaveCount(4);
    const logoRow = page.locator('[data-settings-row-label="Logo"]');
    await expect(page.locator('[data-settings-path="platform.logo_path"]')).toHaveValue('/assets/images/defaults/dust-wave-square.png');
    await expect(page.locator('[data-settings-path="platform.logo_path"]')).toBeHidden();
    await expect(page.locator('[data-settings-path="platform.favicon_path"]')).toHaveValue('/assets/icons/favicon.png');
    await expect(page.locator('[data-settings-path="platform.default_social_image_path"]')).toHaveValue('/assets/images/defaults/dust-wave-square.png');
    await expect(page.locator('[data-settings-path="seo.default_social_image_alt"]')).toHaveValue('Dust Wave Shop');
    await expect(page.locator('[data-settings-path="seo.merchant_return_policy.applicable_country"]')).toHaveValue('US');
    await expect(page.locator('[data-settings-path="seo.merchant_return_policy.return_policy_category"]')).toHaveValue('https://schema.org/MerchantReturnFiniteReturnWindow');
    await expect(page.locator('[data-settings-path="seo.merchant_return_policy.merchant_return_days"]')).toHaveValue('14');
    await expect(page.locator('[data-settings-path="seo.merchant_return_policy.return_fees"]')).toHaveValue('https://schema.org/ReturnFeesCustomerResponsibility');
    await expect(page.locator('[data-settings-path="seo.merchant_return_policy.return_method"]')).toHaveValue('https://schema.org/ReturnByMail');
    await expect(logoRow.locator('input[type="text"]')).toHaveCount(0);
    await expect(logoRow.locator('.admin-settings__image-preview img')).toHaveAttribute('src', /\/assets\/images\/defaults\/dust-wave-square\.png$/);
    await logoRow.locator('[data-logo-upload-input]').setInputFiles({
      name: 'logo-e2e.png',
      mimeType: 'image/png',
      buffer: Buffer.from('store logo e2e')
    });
    await expect.poll(() => calls.logoUploads.length).toBe(1);
    expect(calls.logoUploads[0]).toMatchObject({
      filename: 'logo-e2e.png',
      contentType: 'image/png',
      kind: 'logo',
      fieldPath: 'platform.logo_path'
    });
    await expect(page.locator('[data-settings-path="platform.logo_path"]')).toHaveValue('/assets/images/defaults/logo-e2e.png');
    await expect(logoRow.locator('.admin-settings__image-preview img')).toHaveAttribute('src', /logo-e2e\.png$/);
    await expect(page.locator('#admin-settings-publish')).toBeEnabled();
    await page.locator('#admin-settings-publish').click();
    await expect.poll(() => calls.settingsPublish.length).toBe(1);
    expect(calls.settingsPublish[0].changes).toContainEqual({
      path: 'platform.logo_path',
      value: '/assets/images/defaults/logo-e2e.png'
    });

    await selectSettingsSection(page, 'Canonical URLs');
    await expect(page.locator('#admin-settings-publish')).toBeVisible();
    const settingsHeaderHeight = await page.locator('#admin-panel-settings .admin-settings__header').evaluate((element: HTMLElement) => element.getBoundingClientRect().height);
    await expect(page.getByRole('button', { name: 'About Production Worker URL' })).toBeVisible();
    await expect(page.locator('label .admin-settings__help-button')).toHaveCount(0);
    await expect(page.locator('[data-settings-path="platform.site_url"]')).toHaveValue('https://shop.dustwave.xyz');
    await expect(page.locator('[data-settings-path="platform.worker_url"]')).toHaveValue('https://checkout.dustwave.xyz');
    await expect(page.locator('[data-settings-path="platform.worker_url"]')).toHaveAttribute('aria-describedby', /admin-setting-help-/);

    await selectSettingsSection(page, 'Runtime diagnostics');
    await expect(page.locator('#admin-settings-publish')).toBeHidden();
    await expect(page.locator('#admin-panel-settings .admin-settings__header')).toHaveJSProperty('offsetHeight', Math.round(settingsHeaderHeight));
    await expect(page.locator('#admin-settings-results')).toContainText('Current site base');
	    await expect(page.locator('#admin-settings-results')).toContainText(SITE_BASE);
	    await expect.poll(() => calls.performanceObservability.length).toBe(1);
	    await expect(page.locator('[data-performance-observability-results]')).toContainText('store_order_fulfillment');
	    await expect(page.locator('[data-performance-observability-results]')).toContainText('250 ms');
    await page.getByRole('button', { name: 'Clear Workers cache' }).click();
    await expect.poll(() => calls.workersCachePurges.length).toBe(1);
    expect(calls.workersCachePurges[0]).toMatchObject({ target: 'all_known', source: 'dashboard' });
    await expect(page.locator('[data-workers-cache-status]')).toContainText('Workers Cache cleared.');

	    await selectSettingsSection(page, 'Store readiness');
	    await expect(page.locator('[data-settings-section-panel="Store readiness"] .admin-settings__section-title')).toHaveCount(0);
	    await expect(page.getByRole('button', { name: 'About Store readiness' })).toHaveCount(0);
	    await expect.poll(() => calls.storeHealth.length).toBe(1);
    await expect(page.locator('[data-store-readiness-summary]')).toContainText('Overall');
    await expect(page.locator('[data-store-readiness-summary]')).toContainText('Watch');
    await expect(page.locator('[data-store-readiness-results]')).toContainText('Catalog snapshot');
    await expect(page.locator('[data-store-readiness-results]')).toContainText('Download readiness');
    await expect(page.locator('[data-store-readiness-results]')).toContainText('Webhook activity');
    await expect(page.locator('[data-store-readiness-results]')).toContainText('Stripe webhook secret');
    await page.getByRole('button', { name: 'Export audit' }).click();
    await expect.poll(() => calls.auditCsv.length).toBe(1);
    await expect(page.locator('[data-store-readiness-status]')).toContainText('Audit CSV download started.');
    await page.getByRole('button', { name: 'Export reconciliation' }).click();
    await expect.poll(() => calls.storeReconciliationCsv.length).toBe(1);
	    await expect(page.locator('[data-store-readiness-status]')).toContainText('Reconciliation CSV download started.');

	    await selectSettingsSection(page, 'Admin sessions');
	    await expect.poll(() => calls.adminSessions.length).toBe(1);
	    await expect(page.locator('[data-admin-session-results]')).toContainText(OTHER_ADMIN_EMAIL);
	    await expect(page.locator('[data-admin-session-results]')).toContainText('Safari / macOS / Desktop');
	    await page.getByRole('button', { name: 'Revoke' }).click();
	    await expect.poll(() => calls.adminSessionRevokes.length).toBe(1);
	    await expect(page.locator('[data-admin-session-results]')).toContainText('No active sessions.');

	    await selectSettingsSection(page, 'Audit log');
	    await expect.poll(() => calls.auditSearch.length).toBe(1);
	    await expect(page.locator('[data-admin-audit-results]')).toContainText('store_order:check_in');
	    await page.locator('#admin-audit-action').fill('store_order');
	    await page.getByRole('button', { name: 'Apply filters' }).click();
	    await expect.poll(() => calls.auditSearch.length).toBe(2);
	    expect(calls.auditSearch[1]).toMatchObject({ action: 'store_order' });
	    await page.getByRole('button', { name: 'Export filtered CSV' }).click();
	    await expect.poll(() => calls.auditCsv.length).toBe(2);
	    expect(calls.auditCsv[1]).toMatchObject({ action: 'store_order' });

	    await selectSettingsSection(page, 'Plan usage');
	    await expect(page.locator('[data-settings-section-panel="Plan usage"] .admin-settings__section-title')).toHaveCount(0);
	    await expect(page.getByRole('button', { name: 'About Plan usage' })).toHaveCount(0);
	    await expect.poll(() => calls.planUsage.length).toBe(1);
    await expect(page.locator('[data-plan-usage-results]')).toContainText('Cloudflare');
    await expect(page.getByRole('button', { name: 'About Cloudflare' })).toBeVisible();
    await expect(page.locator('[data-plan-usage-results]')).toContainText('Workers requests');
    await expect(page.locator('[data-plan-usage-results]')).toContainText('Resend');
    await expect(page.getByRole('button', { name: 'About Resend' })).toBeVisible();
    await expect(page.locator('[data-plan-usage-results]')).toContainText('Monthly emails');
    await expect(page.locator('[data-plan-usage-results]')).toContainText('Manage plan');

	    const analyticsStartedAt = Date.now();
	    await selectAdminSection(page, 'Analytics');
	    expect(Date.now() - analyticsStartedAt).toBeLessThanOrEqual(performanceBudgets.tabSwitchMs);
    await expect(page.locator('#admin-store-analytics-load')).toHaveCount(0);
    await expect.poll(() => calls.storeAnalytics.length).toBe(1);
    await expect(page.locator('#admin-store-analytics-results')).toContainText('Revenue');
    await expect(page.locator('#admin-store-analytics-results')).toContainText('$17');
    const tipRevenueCard = page.locator('#admin-store-analytics-results .admin-stat-card').filter({ hasText: 'Tip Revenue' });
    await expect(tipRevenueCard).toContainText('$1.70');
    await expect(page.locator('#admin-store-analytics-results')).toContainText('Fronteras Screening');
    const channelCard = page.locator('.admin-store-analytics__breakdown').filter({ hasText: 'Top campaign channels' });
    await expect(channelCard).toContainText('Social');
    await expect(channelCard).toContainText('No tagged medium');
    await expect(page.locator('#admin-store-analytics-results')).toContainText('Referral codes');
	    await expect(page.locator('#admin-store-analytics-results')).toContainText('Flyer Crew (flyer-crew)');
	    expect(Date.now() - analyticsStartedAt).toBeLessThanOrEqual(performanceBudgets.tableRenderMs);
    await expect(page.getByRole('button', { name: 'About Fulfillment' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'About Top products' })).toBeVisible();
    await expect(page.locator('#admin-store-analytics-product')).toHaveValue('');
    await expect(page.locator('#admin-store-analytics-product option')).toHaveText([
      'All products',
      'Fronteras Download',
      'Fronteras Screening'
    ]);
    const topProductsHeadingStyle = await page.locator('.admin-store-analytics__table-actions .admin-report-heading').filter({ hasText: 'Top products' }).first().evaluate((element: HTMLElement) => {
      const style = getComputedStyle(element);
      return {
        fontFamily: style.fontFamily,
        fontSize: style.fontSize,
        fontWeight: style.fontWeight,
        letterSpacing: style.letterSpacing,
        lineHeight: style.lineHeight,
      textTransform: style.textTransform
    };
    });
    await page.locator('#admin-store-analytics-product').selectOption('fronteras-ticket');
    await expect.poll(() => calls.storeAnalytics.some((call) => call.product === 'fronteras-ticket')).toBe(true);
    await expect(page.locator('#admin-store-analytics-results')).toContainText('$12');
    await expect(tipRevenueCard).toContainText('$1.20');
    await expect(channelCard.locator('li')).toHaveCount(1);
    await expect(channelCard).toContainText('Social');
    await expect(page.locator('#admin-store-analytics-results')).toContainText('Fronteras Screening');
    await expect(page.locator('#admin-store-analytics-results')).not.toContainText('Fronteras Download');
    await page.locator('#admin-store-analytics-results').getByRole('button', { name: 'Export CSV' }).click();
    await expect(page.locator('#admin-store-analytics-status')).toContainText('Analytics CSV download started.');

    await selectAdminSection(page, 'Marketing');
    await expect.poll(() => calls.storeMarketingReferrals.length).toBeGreaterThan(0);
    await expect.poll(() => calls.storeMarketingAbandonedHealth.length).toBeGreaterThan(0);
    await expect(page.locator('#admin-store-marketing-defaults')).toHaveCount(0);
    await expect(page.locator('#admin-store-marketing-snippets')).toHaveCount(0);
    await expect(page.locator('#admin-store-marketing-load-draft')).toHaveCount(0);
    await expect(page.locator('#admin-store-marketing-save-draft')).toHaveCount(0);
    await expect(page.locator('#admin-store-marketing-clear-draft')).toHaveCount(0);
    await expect(page.locator('#admin-store-marketing-path')).toHaveAttribute('placeholder', '/');
    await expect(page.locator('#admin-store-marketing-source')).toHaveAttribute('placeholder', 'dustwave');
    await expect(page.locator('#admin-store-marketing-medium')).toHaveAttribute('placeholder', 'social');
    await expect(page.locator('#admin-store-marketing-campaign')).toHaveAttribute('placeholder', 'shop');
    await expect(page.locator('#admin-store-marketing-source')).toHaveValue('');
    await expect(page.locator('#admin-store-marketing-url')).not.toHaveValue(/utm_source=dustwave/);
    await expect(page.locator('#admin-store-marketing-url')).not.toHaveValue(/utm_medium=social/);
    await expect(page.locator('#admin-store-marketing-url')).not.toHaveValue(/utm_campaign=shop/);
    await expect(page.locator('#admin-store-marketing-qr-preview canvas')).toBeVisible();
    for (const extension of ['svg', 'png']) {
      const event = page.waitForEvent('download');
      await page.locator('#admin-store-marketing-qr-download-' + extension).click();
      const file = await event;
      expect(file.suggestedFilename()).toMatch(new RegExp('\\.' + extension + '$'));
      const bytes = fs.readFileSync((await file.path())!);
      if (extension === 'svg') {
        expect(bytes.toString()).toContain('role="img" aria-label=');
        expect(bytes.toString()).toContain('fill="#000"');
      } else {
        expect(bytes.readUInt32BE(0)).toBe(0x89504e47);
        expect(bytes.readUInt32BE(16)).toBe(bytes.readUInt32BE(20));
      }
    }
    await expect(page.locator('#admin-store-marketing-referrals')).toContainText('Flyer Crew');
    await expect(page.getByRole('button', { name: 'About QR code' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'About Saved referrals' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'About Abandoned-checkout reminders' })).toBeVisible();
    await expect(page.locator('#admin-store-marketing-abandoned-health')).toContainText('Queued');
    await expect(page.locator('#admin-store-marketing-abandoned-health')).toContainText('Reminder suppression');
    await expect(page.locator('#admin-store-marketing-abandoned-health')).toContainText('buyer@example.com');
    await page.locator('#admin-store-abandoned-suppression-email').fill('second@example.com, third@example.com,');
    await expect(page.locator('#admin-store-marketing-abandoned-health .admin-items__item')).toHaveText([
      'second@example.comx',
      'third@example.comx'
    ]);
    await page.locator('#admin-store-marketing-abandoned-health').getByRole('button', { name: 'Suppress', exact: true }).click();
    await expect.poll(() => calls.storeMarketingAbandonedSuppression.length).toBe(2);
    expect(calls.storeMarketingAbandonedSuppression[0]).toMatchObject({
      method: 'POST',
      body: { email: 'second@example.com' }
    });
    expect(calls.storeMarketingAbandonedSuppression[1]).toMatchObject({
      method: 'POST',
      body: { email: 'third@example.com' }
    });
    const savedReferralsHeadingStyle = await page.locator('#admin-store-marketing-referrals .admin-report-heading').filter({ hasText: 'Saved referrals' }).first().evaluate((element: HTMLElement) => {
      const style = getComputedStyle(element);
      return {
        fontFamily: style.fontFamily,
        fontSize: style.fontSize,
        fontWeight: style.fontWeight,
        letterSpacing: style.letterSpacing,
        lineHeight: style.lineHeight,
        textTransform: style.textTransform
      };
    });
    expect(savedReferralsHeadingStyle).toEqual(topProductsHeadingStyle);
    await page.locator('#admin-store-marketing-referrer').fill('Flyer Crew');
    await expect(page.locator('#admin-store-marketing-ref')).toHaveValue('flyer-crew');
    await expect(page.locator('#admin-store-marketing-url')).toHaveValue(/ref=flyer-crew/);
    await page.locator('#admin-store-marketing-save-referral').click();
    await expect(page.locator('#admin-store-marketing-status')).toContainText('Referral saved.');
    await page.locator('#admin-store-marketing-reset').click();
    await expect(page.locator('#admin-store-marketing-ref')).toHaveValue('');
    await expect(page.locator('#admin-store-marketing-source')).toHaveValue('');

    await selectAdminSection(page, 'Settings');
    await selectSettingsSection(page, 'Tax');
    await expect(page.locator('[data-settings-path="tax.provider"]')).toHaveValue('nm_grt');
    await expect(page.locator('[data-settings-path="tax.provider"] option')).toHaveText(['Flat rate', 'Offline rules', 'New Mexico GRT', 'ZIP.TAX']);
    await expect(page.locator('[data-settings-row-label="New Mexico GRT API base"]')).toBeVisible();
    await expect(page.locator('[data-settings-row-label="ZIP.TAX API base"]')).toBeHidden();
    await page.locator('[data-settings-path="tax.provider"]').selectOption('zip_tax');
    await expect(page.locator('[data-settings-row-label="New Mexico GRT API base"]')).toBeHidden();
    await expect(page.locator('[data-settings-row-label="ZIP.TAX API base"]')).toBeVisible();

    await selectSettingsSection(page, 'Pricing');
    await expect(page.locator('[data-settings-path="pricing.sales_tax_rate"]')).toHaveValue('7.625');

    await selectSettingsSection(page, 'Shipping');
    await expect(page.locator('[data-settings-path="shipping.origin_country"]')).toHaveValue('US');
    await expect(page.locator('[data-settings-row-label="USPS client ID"]')).toBeVisible();
    await expect(page.locator('[data-settings-row-label="USPS API base"]')).toBeVisible();
    await expect(page.locator('[data-settings-path="shipping.usps.api_base"]')).toHaveValue('');
    await expect(page.locator('[data-settings-path="shipping.usps.api_base"]')).toHaveAttribute('placeholder', 'Default: https://apis.usps.com');
    await page.locator('[data-settings-path="shipping.usps.enabled"]').selectOption('false');
    await expect(page.locator('[data-settings-row-label="USPS API base"]')).toBeHidden();

    await selectSettingsSection(page, 'Design');
    const designPanel = page.locator('[data-settings-section-panel="Design"]');
    await expect(page.locator('[data-settings-path="design.layout_max_width"]')).toHaveValue('1000px');
    await expect(designPanel.locator('.admin-settings__field-grid')).toHaveCount(2);
    await expect(designPanel.locator('.admin-settings__field-grid .admin-settings__field-grid-item')).toHaveCount(7);
    const overlappingColorFields = await designPanel.locator('.admin-settings__color-field').evaluateAll((fields) => {
      return fields.map((field) => {
        const row = field as HTMLElement;
        const picker = row.querySelector('input[type="color"]') as HTMLElement | null;
        const text = row.querySelector('input[type="text"]') as HTMLInputElement | null;
        if (!picker || !text) return null;
        const rowRect = row.getBoundingClientRect();
        const pickerRect = picker.getBoundingClientRect();
        const textRect = text.getBoundingClientRect();
        const tolerance = 1;
        const overlaps = pickerRect.right > textRect.left - tolerance;
        const overflows = textRect.right > rowRect.right + tolerance || row.scrollWidth > row.clientWidth + tolerance;
        return overlaps || overflows ? text.dataset.settingsPath || text.value : null;
      }).filter(Boolean);
    });
    expect(overlappingColorFields).toEqual([]);
    const textColorRow = page.locator('[data-settings-row-label="Text Color"]');
    await expect(textColorRow.locator('input[type="color"]')).toHaveValue('#252930');
    await expect(page.locator('[data-settings-path="design.color_text"]')).toHaveValue('#252930');
    await textColorRow.locator('input[type="color"]').fill('#123456');
    await expect(page.locator('[data-settings-path="design.color_text"]')).toHaveValue('#123456');

    await selectSettingsSection(page, 'Advanced performance');
    await expect(page.locator('[data-settings-path="performance.intent_prefetch_enabled"]')).toHaveValue('true');
    await expect(page.locator('[data-settings-path="performance.intent_prefetch_delay_ms"]')).toHaveValue('90');
    await expect(page.locator('[data-settings-path="performance.intent_prefetch_limit"]')).toHaveValue('3');
    await expect(page.locator('[data-settings-path="cache.workers_enabled"]')).toHaveValue('true');
    await expect(page.locator('[data-settings-path="cache.workers_admin_orders_enabled"]')).toHaveValue('true');
    await expect(page.locator('[data-settings-path="cache.workers_admin_analytics_enabled"]')).toHaveValue('false');
    await expect(page.locator('[data-settings-path="cache.workers_admin_inventory_enabled"]')).toHaveValue('false');
    await expect(page.locator('[data-settings-path="cache.workers_admin_downloads_enabled"]')).toHaveValue('false');

    await selectSettingsSection(page, 'Users');
    const adminUsersEditor = page.locator('[data-settings-path="admin.users"]');
    await expect(adminUsersEditor).toBeVisible();
    await expect(adminUsersEditor.locator('[data-admin-user-card]')).toHaveCount(3);
    await expect(adminUsersEditor.getByRole('checkbox')).toHaveCount(0);
    await expect(adminUsersEditor.getByRole('button', { name: 'Save users' })).toBeDisabled();
    const selfAdminUser = adminUsersEditor.locator('[data-admin-user-card]').first();
    await expect(selfAdminUser.locator('[data-admin-user-field="email"]')).toHaveValue(SUPER_ADMIN_EMAIL);
    await expect(selfAdminUser.locator('[data-admin-user-field="email"]')).toHaveAttribute('readonly', '');
    await expect(selfAdminUser.locator('[data-admin-user-field="role"]')).toBeDisabled();
    await expect(selfAdminUser.getByRole('button', { name: new RegExp(`Delete admin user ${SUPER_ADMIN_EMAIL}`) })).toBeDisabled();
    const otherAdminUser = adminUsersEditor.locator('[data-admin-user-card]').nth(1);
    await otherAdminUser.locator('[data-admin-user-field="role"]').selectOption('limited_admin');
    await adminUsersEditor.getByRole('button', { name: 'Add user' }).click();
    const newAdminUser = adminUsersEditor.locator('[data-admin-user-card]').first();
    await newAdminUser.locator('[data-admin-user-field="name"]').fill('Store Editor');
    await newAdminUser.locator('[data-admin-user-field="email"]').fill(NEW_ADMIN_EMAIL);
    await newAdminUser.locator('[data-admin-user-field="role"]').selectOption('limited_admin');
    await expect(newAdminUser.getByRole('checkbox')).toHaveCount(0);
    await adminUsersEditor.getByRole('button', { name: 'Save users' }).click();
    await expect.poll(() => calls.adminUsersSave.length).toBe(1);
    expect(calls.adminUsersSave[0].users[0]).toMatchObject({
      name: 'Store Editor',
      email: NEW_ADMIN_EMAIL,
      role: 'limited_admin',
      accessScopes: ['store']
    });
    expect(calls.adminUsersSave[0].users.find((user: any) => user.email === OTHER_ADMIN_EMAIL)).toMatchObject({
      role: 'limited_admin', accessScopes: ['store']
    });
    expect(calls.adminUsersSave[0].users.find((user: any) => user.email === SUPER_ADMIN_EMAIL)).toMatchObject({
      role: 'super_admin', accessScopes: []
    });
    await expect(adminUsersEditor.locator('[data-admin-users-status]')).toContainText('Users saved');
    await expectNoAxeViolations(page);

    await selectSettingsSection(page, 'Secrets & credentials');
    const secretsPanel = page.locator('[data-settings-section-panel="Secrets & credentials"]');
    const secretsGrid = secretsPanel.locator('.admin-settings__field-grid');
    await expect(secretsGrid).toHaveCount(1);
    await expect(secretsGrid.locator('.admin-settings__field-grid-item')).toHaveCount(3);
    const secretsGridColumns = await secretsGrid.evaluate((grid: HTMLElement) => getComputedStyle(grid).gridTemplateColumns.split(' ').length);
    expect(secretsGridColumns).toBe(2);
    await expect(page.locator('#admin-settings-publish')).toBeHidden();
    await selectSettingsSection(page, 'Platform');
    await expect(page.locator('#admin-settings-publish')).toBeVisible();

    await selectAdminSection(page, 'Orders');
    await expect(page.locator('#admin-panel-store-orders')).toBeVisible();
    await expect.poll(() => page.locator('.admin-store-orders__export-group').evaluate((group: HTMLElement) => {
      const buttons = Array.from(group.querySelectorAll<HTMLElement>('.admin-store-orders__export'));
      return buttons.length === 2 && Math.abs(buttons[0].getBoundingClientRect().top - buttons[1].getBoundingClientRect().top) <= 1;
    })).toBe(true);
    await expect(page.locator('#admin-store-event-followup')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'About Import Snipcart CSV' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'About Status' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'About Fulfillment' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'About Product' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'About Search' })).toBeVisible();
    await expect.poll(() => calls.storeOrders.length).toBeGreaterThanOrEqual(1);
    await expect(page.locator('#admin-store-orders-results')).toContainText(DEMO_ORDER_TOKEN);
    await expect(page.locator('#admin-store-orders-results')).toContainText(TICKET_ORDER_TOKEN);
    await expect(page.locator('#admin-store-orders-results')).toContainText('Fronteras Download');
    await expect(page.locator('#admin-store-orders-summary')).toContainText('Checked in');
    await expect(page.locator('#admin-store-orders-attendance')).toContainText('Attendance');
    await expect(page.getByRole('button', { name: 'About Attendance' })).toBeVisible();
    await expect(page.locator('#admin-store-orders-attendance')).toContainText('Guild Cinema');
    const demoRow = page.locator('#admin-store-orders-results tbody tr').filter({ hasText: DEMO_ORDER_TOKEN });
    await expect(demoRow).not.toContainText('3 item actions');
    await expect(demoRow).toContainText('Demo Digital Download');
    await expect(demoRow.getByRole('button', { name: 'Refresh access: Demo Digital Download' })).toBeVisible();
    await expect(demoRow.getByRole('button', { name: 'Revoke access: Demo Digital Download' })).toBeVisible();
    await expect(demoRow.getByRole('button', { name: /Check in/ })).toHaveCount(3);
    await expect.poll(() => demoRow.locator('.admin-store-orders__actions .btn').evaluateAll((buttons: HTMLElement[]) => {
      return buttons.every((button) => {
        var style = getComputedStyle(button);
        return style.whiteSpace === 'nowrap' && button.scrollWidth <= button.clientWidth + 1;
      });
    })).toBe(true);
    const ticketRow = page.locator('#admin-store-orders-results tbody tr').filter({ hasText: TICKET_ORDER_TOKEN });
    const storeOrdersBeforeRefresh = calls.storeOrders.length;
    await page.locator('#admin-store-orders-refresh').click();
    await expect.poll(() => calls.storeOrders.length).toBeGreaterThan(storeOrdersBeforeRefresh);
    expect(calls.storeOrders.at(-1)).toMatchObject({ watermark: 'orders-v2-0000000000000000' });
    await expect(page.locator('#admin-store-orders-status')).toContainText('No order changes since the last refresh.');
    await expect(page.locator('#admin-store-orders-results')).toContainText(TICKET_ORDER_TOKEN);
    const storeOrdersBeforeCheckIn = calls.storeOrders.length;
    await ticketRow.getByRole('button', { name: 'Check in' }).click();
    await expect.poll(() => calls.storeOrderCheckIns.length).toBe(1);
    expect(calls.storeOrderCheckIns[0]).toMatchObject({
      orderToken: TICKET_ORDER_TOKEN,
      itemId: TICKET_ITEM_ID,
      checkedIn: true,
      quantity: 1
    });
    await expect.poll(() => calls.storeOrders.length).toBeGreaterThan(storeOrdersBeforeCheckIn);
    await expect(page.locator('#admin-store-orders-status')).toContainText('Check-in saved.');
    await expect.poll(() => page.locator('#admin-store-orders-summary .admin-stat-card').filter({ hasText: 'Checked in' }).innerText()).toContain('1');
    const attendanceRow = page.locator('#admin-store-orders-attendance tbody tr').filter({ hasText: 'Fronteras Screening' });
    await expect(attendanceRow).toContainText('1 / 1');
    await expect(attendanceRow).toContainText('100%');
    const digitalRow = page.locator('#admin-store-orders-results tbody tr').filter({ hasText: 'Fronteras Download' });
    await expect(digitalRow).toContainText('Active entitlement');
	    await expect(digitalRow).toContainText('Access history (1)');
    await expect(digitalRow.getByRole('button', { name: 'Apply' })).toHaveCount(0);
    await expect(digitalRow.getByRole('button', { name: 'Refresh access: Fronteras Download' })).toBeVisible();
    await expect(digitalRow.getByRole('button', { name: 'Revoke access: Fronteras Download' })).toBeVisible();
	    await digitalRow.getByRole('button', { name: 'Abuse diagnostics' }).click();
	    await expect.poll(() => calls.storeDownloadAbuse.length).toBe(1);
	    expect(calls.storeDownloadAbuse[0]).toMatchObject({ orderToken: DIGITAL_ORDER_TOKEN });
	    await expect(digitalRow).toContainText('3 failed attempts');
	    await expect(digitalRow).toContainText('1 soft locks');
    await digitalRow.getByRole('button', { name: 'Refresh access: Fronteras Download' }).click();
    await expect.poll(() => calls.storeOrderDownloadAccesses.length).toBe(1);
    expect(calls.storeOrderDownloadAccesses[0]).toMatchObject({
      orderToken: DIGITAL_ORDER_TOKEN,
      itemId: DIGITAL_ITEM_ID,
      action: 'reissue'
    });
    expect(calls.storeOrderDownloadAccesses[0]).not.toHaveProperty('expiresHours');
    await expect(page.locator('#admin-store-orders-status')).toContainText('Download access refreshed.');
    await digitalRow.getByRole('button', { name: 'Revoke access: Fronteras Download' }).click();
    await expect.poll(() => calls.storeOrderDownloadAccesses.length).toBe(2);
    expect(calls.storeOrderDownloadAccesses[1]).toMatchObject({
      orderToken: DIGITAL_ORDER_TOKEN,
      itemId: DIGITAL_ITEM_ID,
      action: 'revoke'
    });
    await expect(page.locator('#admin-store-orders-status')).toContainText('Download access revoked.');
    await page.locator('#admin-store-order-query').fill(TICKET_BUYER_NAME);
    await expect.poll(() => calls.storeOrders.some((call) => call.q === TICKET_BUYER_NAME)).toBe(true);
    await expect(page.locator('#admin-store-orders-results')).toContainText(TICKET_ORDER_TOKEN);
    await expect(page.locator('#admin-store-orders-results')).not.toContainText(DIGITAL_ORDER_TOKEN);
    const storeOrderCallsAfterSearch = calls.storeOrders.length;
    await page.locator('#admin-store-order-query').fill(TICKET_BUYER_NAME);
    await page.waitForTimeout(450);
    expect(calls.storeOrders).toHaveLength(storeOrderCallsAfterSearch);
    await page.locator('#admin-store-order-query').fill('');
    await page.waitForTimeout(450);
    await page.locator('#admin-store-order-product').selectOption('fronteras-ticket');
    await expect.poll(() => calls.storeOrders.some((call) => call.product === 'fronteras-ticket')).toBe(true);
    await expect(page.locator('#admin-store-orders-results')).toContainText(TICKET_ORDER_TOKEN);
    await expect(page.locator('#admin-store-orders-results')).toContainText('Fronteras Screening');
    await expect(page.locator('#admin-store-orders-results')).not.toContainText('Fronteras Download');
    await page.locator('#admin-store-attendees-export').click();
    await expect.poll(() => calls.storeAttendeeCsv.length).toBe(1);
    expect(calls.storeAttendeeCsv[0]).toMatchObject({ product: 'fronteras-ticket' });
    await expect(page.locator('#admin-store-orders-status')).toContainText('Attendee CSV download started.');
    await page.locator('#admin-store-orders-export').click();
    await expect.poll(() => calls.storeOrderCsv.length).toBe(1);
    expect(calls.storeOrderCsv[0]).toMatchObject({ product: 'fronteras-ticket' });
    await expect(page.locator('#admin-store-orders-status')).toContainText('Order CSV download started.');
    await page.locator('#admin-store-orders-snipcart-file').setInputFiles({
      name: 'snipcart-orders.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('Invoice number,Token,Customer email,Item name\nSNIP-1,legacy-token,buyer@example.com,DUST WAVE Sticker\n')
    });
    await expect(page.locator('#admin-store-orders-snipcart-file-name')).toContainText('snipcart-orders.csv');
    await page.locator('#admin-store-orders-snipcart-import').click();
    await expect.poll(() => calls.storeSnipcartImports.length).toBe(1);
    expect(calls.storeSnipcartImports[0]).toMatchObject({
      filename: 'snipcart-orders.csv'
    });
    expect(calls.storeSnipcartImports[0].csv).toContain('SNIP-1');
    await expect(page.locator('#admin-store-orders-status')).toContainText('Imported 1 Snipcart order.');
    await expect(page.locator('#admin-store-orders-import-summary')).toContainText('2 CSV rows / 1 legacy order');

    await selectAdminSection(page, 'Products');
    await expect(page.locator('#admin-store-products-load')).toHaveCount(0);
    await expect.poll(() => calls.storeProducts.length).toBe(1);
    const productsResults = page.locator('#admin-store-products-results');
    await expect(productsResults).toContainText('Fronteras Poster (Big)');
    await expect(productsResults).toContainText('DUST WAVE Digital Download');
    await expect(productsResults).toContainText('DUST WAVE Event Ticket');
    await expect(productsResults).toContainText('DUST WAVE Free RSVP');
    await expect(page.locator('#admin-store-products-summary .admin-store-products__card')).toHaveCount(3);
    await expect(page.locator('#admin-store-products-summary')).not.toContainText('Rows');
    await expect(page.locator('#admin-store-products-refresh')).toBeVisible();
    const storeProductsBeforeRefresh = calls.storeProducts.length;
    await page.locator('#admin-store-products-refresh').click();
    await expect.poll(() => calls.storeProducts.length).toBeGreaterThan(storeProductsBeforeRefresh);
    await expect(page.locator('#admin-store-products-status')).toContainText('Inventory availability refreshed.');
    await expect(productsResults.getByText('Set status', { exact: true })).toHaveCount(0);
    await expect(productsResults.getByRole('button', { name: 'Clear' })).toHaveCount(0);
    await expect(productsResults.locator('thead')).not.toContainText('Order');
    await expect(productsResults.getByLabel('Bulk product status')).toBeVisible();
    await expect(page.locator('.admin-store-products__header #admin-store-product-create')).toHaveCount(0);
    await expect(productsResults.locator('.admin-store-products__bulk-actions #admin-store-product-create')).toBeVisible();
    expect(await productsResults.locator('.admin-store-products__bulk-actions').evaluate((row) => {
      const apply = row.querySelector('[data-store-products-bulk-apply]');
      const save = row.querySelector('[data-store-products-order-save]');
      const create = row.querySelector('[data-store-product-create]');
      if (!(apply instanceof HTMLElement) || !(save instanceof HTMLElement) || !(create instanceof HTMLElement)) return false;
      const applyRect = apply.getBoundingClientRect();
      const saveRect = save.getBoundingClientRect();
      const createRect = create.getBoundingClientRect();
      const rowRect = row.getBoundingClientRect();
      const leftGap = saveRect.left - applyRect.right;
      const rightGap = createRect.left - saveRect.right;
      const createRightInset = rowRect.right - createRect.right;
      return leftGap >= 16
        && rightGap >= 16
        && Math.abs(leftGap - rightGap) <= 2
        && createRightInset >= 0
        && createRightInset <= 14
        && rowRect.height <= 72;
    })).toBe(true);
    const productListRows = productsResults.locator('tbody > tr:not(.admin-store-products__editor-row)');
    const posterRow = productListRows.filter({ hasText: 'Fronteras Poster (Big)' });
    const digitalProductRow = productListRows.filter({ hasText: 'DUST WAVE Digital Download' });
    const ticketProductRow = productListRows.filter({ hasText: 'DUST WAVE Event Ticket' });
    const rsvpProductRow = productListRows.filter({ hasText: 'DUST WAVE Free RSVP' });
    await expect(ticketProductRow).toHaveCount(1);
    await expect(ticketProductRow).toContainText('2 variants');
    await expect(ticketProductRow).toContainText('$12-$20');
    await expect(ticketProductRow.locator('[data-store-product-inventory-controls]')).toHaveCount(0);
    await expect(ticketProductRow).not.toContainText('Edit variants to manage inventory.');
    await expect(posterRow.locator('.admin-store-products__thumb img')).toHaveAttribute('src', /fronteras-poster\.png$/);
    await expect(rsvpProductRow.locator('.admin-store-products__thumb img')).toHaveAttribute('src', /calendar-2026\.png$/);
    await expect(digitalProductRow.locator('.admin-store-products__status')).toContainText('Test fixture');
    await expect(digitalProductRow.locator('.admin-store-products__status')).toContainText('not public');
    await expect(productsResults.getByRole('button', { name: 'Restock', exact: true })).toHaveCount(0);
    const currentProductOrder = async () => productsResults.evaluate(() => {
      return Array.from(document.querySelectorAll('#admin-store-products-results tbody > tr[data-store-product-order-row]'))
        .map((row) => row.getAttribute('data-store-product-order-row') || '');
    });
    const saveOrder = productsResults.locator('[data-store-products-order-save]');
    await expect(saveOrder).toBeDisabled();
    await digitalProductRow.getByRole('button', { name: 'Edit' }).click();
    const reorderDigitalEditor = productsResults.locator(`[data-store-product-editor][data-store-product-editor="${DIGITAL_ITEM_ID}"]`);
    await expect(reorderDigitalEditor).toBeVisible();
    await expect.poll(() => calls.storeProductPreviews.length).toBeGreaterThan(0);
    const previewsBeforeReorder = calls.storeProductPreviews.length;
    const publishesBeforeReorder = calls.storeProductPublishes.length;
    const bulkPublishesBeforeReorder = calls.storeProductBulkPublishes.length;
    const orderPublishesBeforeReorder = calls.storeProductOrders.length;
    await expect(posterRow).toHaveAttribute('draggable', 'true');
    await posterRow.focus();
    await page.keyboard.press('ArrowDown');
    await expect(saveOrder).toBeEnabled();
    expect(calls.storeProductOrders).toHaveLength(orderPublishesBeforeReorder);
    expect(calls.storeProductPublishes).toHaveLength(publishesBeforeReorder);
    expect(calls.storeProductBulkPublishes).toHaveLength(bulkPublishesBeforeReorder);
    expect(calls.storeProductPreviews).toHaveLength(previewsBeforeReorder);
    expect(await currentProductOrder()).toEqual([
      DIGITAL_ITEM_ID,
      'fronteras-poster-big',
      'ticket-1',
      RSVP_ITEM_ID
    ]);
    const productsBeforeOrderPublish = calls.storeProducts.length;
    calls.storeDeploymentDelayMs = 750;
    await saveOrder.click();
    await expect.poll(() => calls.storeProductOrders.length).toBe(1);
    expect(calls.storeProductOrders[0]).toEqual({
      intent: 'order_publish',
      productIds: [
        DIGITAL_ITEM_ID,
        'fronteras-poster-big',
        'ticket-1',
        RSVP_ITEM_ID
      ]
    });
    const orderDeploymentStatus = page.locator('#admin-store-products-status');
    await expect(orderDeploymentStatus).toContainText('Product order saved. Waiting for the deployment to start');
    await expect(orderDeploymentStatus.locator('progress')).toBeVisible();
    await expect(saveOrder).toBeDisabled();
    expect(calls.storeProducts).toHaveLength(productsBeforeOrderPublish);
    expect(await currentProductOrder()).toEqual([
      DIGITAL_ITEM_ID,
      'fronteras-poster-big',
      'ticket-1',
      RSVP_ITEM_ID
    ]);
    await expect(orderDeploymentStatus).toContainText('Product order deployment completed in 1m 19s.');
    await expect.poll(() => calls.storeProducts.length).toBe(productsBeforeOrderPublish + 1);
    expect(calls.storeProductEvents.slice(-3)).toEqual(['order-publish', 'deployment', 'products']);
    expect(await currentProductOrder()).toEqual([
      DIGITAL_ITEM_ID,
      'fronteras-poster-big',
      'ticket-1',
      RSVP_ITEM_ID
    ]);
    calls.storeDeploymentDelayMs = 0;
    await page.evaluate(() => {
      const original = Element.prototype.scrollIntoView;
      (window as any).__storeProductOriginalScrollIntoView = original;
      (window as any).__storeProductScrollCalls = [];
      Element.prototype.scrollIntoView = function(options?: boolean | ScrollIntoViewOptions) {
        const normalized = typeof options === 'object' && options ? options : {};
        (window as any).__storeProductScrollCalls.push({
          editor: (this as HTMLElement).dataset.storeProductEditor || '',
          block: (normalized as ScrollIntoViewOptions).block || '',
          inline: (normalized as ScrollIntoViewOptions).inline || '',
          behavior: (normalized as ScrollIntoViewOptions).behavior || ''
        });
      };
    });
    await digitalProductRow.getByRole('button', { name: 'Edit' }).click();
    const digitalEditor = page.locator(`[data-store-product-editor="${DIGITAL_ITEM_ID}"]`);
    await expect(digitalEditor).toBeVisible();
    await expect(digitalEditor.locator('[data-store-product-field="downloadFileKey"]')).toBeVisible();
    await expect(digitalEditor.locator('[data-store-product-field="downloadFileKey"]')).toHaveValue(DIGITAL_ITEM_ID);
    await expect(digitalEditor.locator('[data-store-product-field="downloadFileKey"] option')).toContainText([
      'No file selected',
      `fronteras-download.pdf (${DIGITAL_ITEM_ID})`
    ]);
    await expect(digitalEditor.locator('[data-store-product-field-wrapper="shippingPreset"]')).toBeHidden();
    await expect(digitalEditor.locator('[data-store-product-variants]')).toBeHidden();
    await digitalEditor.locator('[data-store-product-variants-enabled]').selectOption('true');
    await expect(digitalEditor.locator('[data-store-product-field="downloadFileKey"]')).toBeHidden();
    await expect(digitalEditor.locator('[data-store-product-variants]')).toBeVisible();
    await expect(digitalEditor.locator('[data-store-product-variant]')).toHaveCount(1);
    await expect(digitalEditor.locator('.admin-store-products__variants-table th:not([hidden])')).toHaveText([
      'Label',
      'ID',
      'SKU',
      'File',
      'Price (USD)',
      'Status',
      ''
    ]);
    await expect(digitalEditor.locator('[data-store-variant-field="downloadFileKey"]')).toBeVisible();
    await expect.poll(async () => page.evaluate((productId) => {
      return ((window as any).__storeProductScrollCalls || []).some((call: { editor: string; block: string }) => {
        return call.editor === productId && call.block === 'start';
      });
    }, DIGITAL_ITEM_ID)).toBe(true);
    await page.evaluate(() => {
      if ((window as any).__storeProductOriginalScrollIntoView) {
        Element.prototype.scrollIntoView = (window as any).__storeProductOriginalScrollIntoView;
      }
    });
    await expect(productsResults.locator('.admin-store-products__editor-row')).toHaveAttribute('data-store-product-editor-row', DIGITAL_ITEM_ID);
    expect(await productsResults.evaluate(() => {
      return Array.from(document.querySelectorAll('#admin-store-products-results .admin-store-products__table > tbody > tr')).map((row) => {
        if (row.classList.contains('admin-store-products__editor-row')) {
          return `editor:${row.getAttribute('data-store-product-editor-row') || ''}`;
        }
        const editButton = row.querySelector('[data-store-product-edit]');
        return `product:${editButton ? editButton.getAttribute('data-store-product-edit') || '' : ''}`;
      });
    })).toEqual([
      `product:${DIGITAL_ITEM_ID}`,
      `editor:${DIGITAL_ITEM_ID}`,
      'product:fronteras-poster-big',
      'product:ticket-1',
      `product:${RSVP_ITEM_ID}`
    ]);
    await digitalEditor.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.locator('[data-store-product-editor]')).toHaveCount(0);
    await rsvpProductRow.getByRole('button', { name: 'Edit' }).click();
    const rsvpEditor = page.locator(`[data-store-product-editor="${RSVP_ITEM_ID}"]`);
    await expect(rsvpEditor).toBeVisible();
    await expect(rsvpEditor.locator('[data-store-product-field="image"]')).toHaveValue('/assets/images/calendar-2026.png');
    await expect(rsvpEditor.locator('.admin-store-products__image-preview img')).toHaveAttribute('src', /calendar-2026\.png$/);
    await expect(rsvpEditor.locator('[data-store-product-field="rsvpRegistrationEnabled"]')).toHaveValue('true');
    await expect(rsvpEditor.locator('[data-store-product-field="rsvpMaxPartySize"]')).toHaveValue('4');
    await expect(rsvpEditor.locator('[data-store-product-field="rsvpQuestions"]')).toHaveValue(/accessibility_needs/);
    await expect(rsvpEditor.locator('[data-store-product-field="rsvpQuestions"]')).toBeHidden();
    await expect(rsvpEditor.locator('[data-store-product-field-wrapper="rsvpQuestions"]')).toBeVisible();
    await expect(rsvpEditor.locator('[data-store-rsvp-question]')).toHaveCount(1);
    const existingRsvpQuestion = rsvpEditor.locator('[data-store-rsvp-question]').first();
    await expect(existingRsvpQuestion.locator('[data-store-rsvp-question-field="label"]')).toHaveValue('Accessibility needs or accommodations');
    await expect(existingRsvpQuestion.locator('[data-store-rsvp-question-field="type"]')).toHaveValue('textarea');
    await expect(existingRsvpQuestion.locator('[data-store-rsvp-question-field="scope"]')).toHaveValue('party');
    await expect.poll(async () => rsvpEditor.frameLocator('[data-store-product-preview-frame]').locator('img').evaluate((image: HTMLImageElement) => image.src)).toBe(`${SITE_BASE}/assets/images/calendar-2026.png`);
    await expect.poll(async () => rsvpEditor.frameLocator('[data-store-product-preview-frame]').locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
    await rsvpEditor.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.locator('[data-store-product-editor]')).toHaveCount(0);
    await ticketProductRow.getByRole('button', { name: 'Edit' }).click();
    const ticketEditor = page.locator('[data-store-product-editor="ticket-1"]');
    await expect(ticketEditor).toBeVisible();
    await expect(productsResults.locator('.admin-store-products__editor-row')).toHaveAttribute('data-store-product-editor-row', 'ticket-1');
    await expect(ticketEditor.locator('[data-store-product-variants]')).toBeVisible();
    await expect(ticketEditor.locator('[data-store-product-field-wrapper="rsvpRegistrationEnabled"]')).toBeHidden();
    const eventTimingFields = ticketEditor.locator('[data-store-product-field-wrapper="eventStartsAt"], [data-store-product-field-wrapper="eventEndsAt"], [data-store-product-field-wrapper="eventFollowupEnabled"]');
    await expect(eventTimingFields).toHaveCount(3);
    await expect.poll(() => eventTimingFields.evaluateAll((fields: HTMLElement[]) => {
      const tops = fields.map((field) => Math.round(field.getBoundingClientRect().top));
      return new Set(tops).size;
    })).toBe(1);
    await expect(ticketEditor.locator('[data-store-product-field="eventFollowupEnabled"]')).toBeDisabled();
    await expect(ticketEditor.locator('[data-store-product-field-wrapper="eventFollowupEnabled"]')).toContainText('Locked after the scheduled send time');
    const eventAddress = ticketEditor.locator('[data-store-product-field="eventAddress"]');
    const findAddress = ticketEditor.getByRole('button', { name: 'Find address' });
    await expect(eventAddress).toHaveJSProperty('tagName', 'TEXTAREA');
    await expect(eventAddress).toHaveValue('3405 Central Ave NE\nAlbuquerque, NM 87106');
    expect(await ticketEditor.locator('.admin-store-products__event-address-control').evaluate((controls) => {
      const address = controls.querySelector('textarea');
      const button = controls.querySelector('button');
      if (!(address instanceof HTMLElement) || !(button instanceof HTMLElement)) return false;
      const addressRect = address.getBoundingClientRect();
      const buttonRect = button.getBoundingClientRect();
      return Math.abs(addressRect.top - buttonRect.top) <= 2 && buttonRect.left > addressRect.right;
    })).toBe(true);
    await expect(findAddress).toBeVisible();
    await expect(ticketEditor.locator('[data-store-product-variant]')).toHaveCount(2);
    await expect(ticketEditor.locator('[data-store-product-variant="general-admission"] [data-store-variant-field="label"]')).toHaveValue('General Admission');
    await expect(ticketEditor.locator('[data-store-product-variant="supporter-ticket"] [data-store-variant-field="price"]')).toHaveValue('20');
    await expect(ticketEditor.locator('[data-store-product-variants-enabled]')).toHaveValue('true');
    await expect(ticketEditor.getByRole('button', { name: 'Publish changes' })).toBeDisabled();
    await ticketEditor.locator('[data-store-product-variants-enabled]').selectOption('false');
    await expect(ticketEditor.locator('[data-store-product-variants]')).toBeHidden();
    await expect(ticketEditor.getByRole('button', { name: 'Publish changes' })).toBeEnabled();
    await ticketEditor.locator('[data-store-product-variants-enabled]').selectOption('true');
    await expect(ticketEditor.locator('[data-store-product-variants]')).toBeVisible();
    await expect(ticketEditor.getByRole('button', { name: 'Publish changes' })).toBeDisabled();
    await ticketEditor.locator('[data-store-product-variants-enabled]').selectOption('false');
    await expect(ticketEditor.locator('[data-store-product-variants]')).toBeHidden();
    await expect(ticketEditor.getByRole('button', { name: 'Publish changes' })).toBeEnabled();
    await ticketEditor.getByRole('button', { name: 'Publish changes' }).click();
    await expect.poll(() => calls.storeProductPublishes.length).toBe(1);
    expect(calls.storeProductPublishes[0]).toMatchObject({
      intent: 'publish',
      productId: 'ticket-1',
      variants: []
    });
    await expect(page.locator('#admin-store-products-status')).toContainText('Product deployment completed in 1m 19s.');
    const productInventoryControls = posterRow.locator('[data-store-product-inventory-controls]');
    await expect(productInventoryControls).toContainText('Available 12');
    await expect(productInventoryControls).toContainText('Baseline 12');
    await expect(productInventoryControls).toContainText('Claimed 0');
    await expect(productInventoryControls).toContainText('Reserved 0');
    const storeProductsBeforeBlockedRefresh = calls.storeProducts.length;
    await productInventoryControls.locator('[data-store-product-inventory-input]').fill('13');
    await page.locator('#admin-store-products-refresh').click();
    expect(calls.storeProducts).toHaveLength(storeProductsBeforeBlockedRefresh);
    await expect(page.locator('#admin-store-products-status')).toContainText('Save or cancel product changes before refreshing inventory.');
    await productInventoryControls.locator('[data-store-product-inventory-input]').fill('14');
    await productInventoryControls.getByRole('button', { name: 'Set baseline', exact: true }).click();
    await expect.poll(() => calls.storeInventoryWrites.length).toBe(1);
    expect(calls.storeInventoryWrites[0]).toMatchObject({
      action: 'set',
      productId: 'fronteras-poster-big',
      variantId: '',
      inventory: 14
    });
    await expect(page.locator('#admin-store-products-status')).toContainText('Inventory updated.');
    await posterRow.getByRole('button', { name: 'Edit' }).click();
    const productEditor = page.locator('[data-store-product-editor="fronteras-poster-big"]');
    await expect(productEditor).toBeVisible();
    await expect(productEditor.getByRole('button', { name: 'About Fronteras Poster (Big)' })).toHaveCount(0);
    await expect(productEditor.getByRole('button', { name: 'About Name' })).toHaveCount(0);
    await expect(productEditor.locator('[data-store-product-readonly-field="sku"]')).toHaveValue('poster-1');
    await expect(productEditor.locator('[data-store-product-readonly-field="sku"]')).toHaveAttribute('readonly', '');
    const skuHelp = productEditor.getByRole('button', { name: 'About SKU' });
    await skuHelp.focus();
    const skuTip = productEditor.getByRole('tooltip');
    await expect(skuTip).toBeVisible();
    await expect(productEditor.locator('[data-store-product-readonly-field="sku"]')).toHaveAttribute('aria-describedby', (await skuTip.getAttribute('id'))!);
    await skuHelp.press('Escape');
    await expect(skuTip).toBeHidden();
    await expect(skuHelp).toBeFocused();
    expect(await productEditor.evaluate((editor) => {
      const sku = editor.querySelector('[data-store-product-field-wrapper="sku"]');
      const shipping = editor.querySelector('[data-store-product-field-wrapper="shippingPreset"]');
      if (!sku || !shipping) return false;
      return Boolean(sku.compareDocumentPosition(shipping) & Node.DOCUMENT_POSITION_FOLLOWING);
    })).toBe(true);
    await expect(productEditor.locator('.admin-store-products__field-label').filter({ hasText: 'Price (USD)' })).toBeVisible();
    await expect(productEditor.locator('[data-store-product-field="price"]')).toHaveAttribute('type', 'number');
    await expect(productEditor.getByRole('button', { name: 'About Price (USD)' })).toBeVisible();
    await expect(productEditor.getByRole('button', { name: 'About Shipping preset' })).toBeVisible();
    await expect(productEditor.getByRole('button', { name: 'About Variant Based' })).toBeVisible();
    await expect(productEditor.getByRole('button', { name: 'About Image' })).toBeVisible();
    await expect(productEditor.getByRole('button', { name: 'About Product page content' })).toBeVisible();
    await expect(productEditor.getByRole('button', { name: 'About SEO description' })).toBeVisible();
    await expect(productEditor.getByRole('button', { name: 'About Preview' })).toBeVisible();
    await productEditor.locator('[data-store-product-field-wrapper="shippingPreset"] .admin-settings__help-button').hover();
    const shippingPresetTooltipBounds = await productEditor.locator('[data-store-product-field-wrapper="shippingPreset"] .admin-settings__help-tooltip').evaluate((tooltip: HTMLElement) => {
      const rect = tooltip.getBoundingClientRect();
      const styles = getComputedStyle(tooltip);
      return {
        display: styles.display,
        left: Math.floor(rect.left),
        right: Math.ceil(rect.right),
        viewport: window.innerWidth,
        whiteSpace: styles.whiteSpace,
        width: Math.round(rect.width)
      };
    });
    expect(shippingPresetTooltipBounds.display).toBe('block');
    expect(shippingPresetTooltipBounds.left).toBeGreaterThanOrEqual(0);
    expect(shippingPresetTooltipBounds.right).toBeLessThanOrEqual(shippingPresetTooltipBounds.viewport);
    expect(shippingPresetTooltipBounds.whiteSpace).toBe('normal');
    expect(shippingPresetTooltipBounds.width).toBeLessThanOrEqual(360);
    await productEditor.locator('[data-store-product-field-wrapper="fulfillmentType"] .admin-settings__help-button').hover();
    expect(await productEditor.locator('[data-store-product-field-wrapper="fulfillmentType"] .admin-settings__help-tooltip').evaluate((tooltip: HTMLElement) => {
      const rect = tooltip.getBoundingClientRect();
      return {
        display: getComputedStyle(tooltip).display,
        left: Math.floor(rect.left),
        right: Math.ceil(rect.right),
        width: Math.round(rect.width),
        viewport: window.innerWidth
      };
    })).toMatchObject({
      display: 'block'
    });
    const fulfillmentTooltipBounds = await productEditor.locator('[data-store-product-field-wrapper="fulfillmentType"] .admin-settings__help-tooltip').evaluate((tooltip: HTMLElement) => {
      const rect = tooltip.getBoundingClientRect();
      return {
        left: Math.floor(rect.left),
        right: Math.ceil(rect.right),
        width: Math.round(rect.width),
        viewport: window.innerWidth
      };
    });
    expect(fulfillmentTooltipBounds.left).toBeGreaterThanOrEqual(0);
    expect(fulfillmentTooltipBounds.right).toBeLessThanOrEqual(fulfillmentTooltipBounds.viewport);
    expect(fulfillmentTooltipBounds.width).toBeGreaterThan(120);
    expect(await productEditor.evaluate((editor) => {
      const tracker = editor.querySelector('[data-store-product-field-wrapper="inventoryTracking"] .admin-store-products__field-label');
      const inventory = editor.querySelector('[data-store-product-field-wrapper="inventory"] .admin-store-products__field-label');
      if (!(tracker instanceof HTMLElement) || !(inventory instanceof HTMLElement)) return 0;
      const trackerRect = tracker.getBoundingClientRect();
      const inventoryRect = inventory.getBoundingClientRect();
      return Math.round(inventoryRect.left - trackerRect.right);
    })).toBeGreaterThanOrEqual(8);
    expect(await productEditor.evaluate((editor) => {
      const inventory = editor.querySelector('[data-store-product-field-wrapper="inventory"]');
      if (!(inventory instanceof HTMLElement) || inventory.hidden) return false;
      const editorRect = editor.getBoundingClientRect();
      const inventoryRect = inventory.getBoundingClientRect();
      return inventoryRect.left >= editorRect.left && inventoryRect.right <= editorRect.right;
    })).toBe(true);
    await expect(productEditor.getByRole('button', { name: 'Refresh preview' })).toHaveCount(0);
    await expect(productEditor.locator('[data-store-product-field="image"]')).toHaveValue('/assets/images/fronteras-poster.png');
    const productPublish = productEditor.getByRole('button', { name: 'Publish changes' });
    await expect(productPublish).toBeDisabled();
    await productEditor.locator('[data-store-product-field="name"]').fill('Fronteras Poster (Big) Draft');
    await expect(productPublish).toBeEnabled();
    await productEditor.locator('[data-store-product-field="name"]').fill('Fronteras Poster (Big)');
    await expect(productPublish).toBeDisabled();
    const shippingPreset = productEditor.locator('select[data-store-product-field="shippingPreset"]');
    await expect(shippingPreset).toHaveValue('poster');
    await expect(shippingPreset.locator('option')).toHaveText(['None', 'T-shirt', 'Sticker', 'Poster', 'Parcel', 'Mug', 'Ticket / digital']);
    await expect(productEditor.locator('.admin-store-products__image-preview img')).toHaveAttribute('src', /fronteras-poster\.png$/);
    const descriptionEditor = productEditor.locator('[data-store-product-description-editor]');
    await expect(descriptionEditor).toBeVisible();
    await expect(productEditor.locator('[data-store-product-variants]')).toBeHidden();
    await expect(productEditor.locator('.admin-store-products__editor-section--media-description')).toBeVisible();
    await expect(productEditor.locator('.admin-store-products__editor-section--media-description .admin-store-products__field--image')).toBeVisible();
    await expect(productEditor.locator('.admin-store-products__editor-section--media-description [data-store-product-description-editor]')).toBeVisible();
    expect(await productEditor.evaluate((editor) => {
      const media = editor.querySelector('.admin-store-products__editor-section--media-description');
      const image = editor.querySelector('.admin-store-products__field--image');
      const description = editor.querySelector('[data-store-product-description-editor]');
      const variants = editor.querySelector('[data-store-product-variants]');
      const preview = editor.querySelector('.admin-store-products__preview');
      const previewFrame = editor.querySelector('[data-store-product-preview-frame]');
      const follows = (first: Element | null, second: Element | null) => {
        return Boolean(first && second && (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING));
      };
      return {
        mediaHasDescription: Boolean(media && description && media.contains(description)),
        mediaHasImage: Boolean(media && image && media.contains(image)),
        descriptionBeforeVariants: follows(description, variants),
        variantsBeforePreview: follows(variants, preview),
        previewContainsFrame: Boolean(preview && previewFrame && preview.contains(previewFrame))
      };
    })).toEqual({
      mediaHasDescription: true,
      mediaHasImage: true,
      descriptionBeforeVariants: true,
      variantsBeforePreview: true,
      previewContainsFrame: true
    });
    expect(await productEditor.evaluate((editor) => {
      const header = editor.querySelector('.admin-store-products__description-header');
      const description = editor.querySelector('[data-store-product-description-editor]');
      if (!header || !description) return Number.POSITIVE_INFINITY;
      return Math.round(description.getBoundingClientRect().top - header.getBoundingClientRect().bottom);
    })).toBeLessThanOrEqual(12);
    await expect(descriptionEditor).toContainText('Butterflies are cool.');
    await expect(descriptionEditor.locator('.admin-content-block')).toHaveCount(1);
    await expect(descriptionEditor.getByLabel('Block type').first()).toHaveValue('text');
    await descriptionEditor.locator('[contenteditable="true"][data-content-field="body"]').first().click();
    await expect(descriptionEditor.getByRole('button', { name: 'Bold' }).first()).toBeVisible();
    await expect(descriptionEditor.getByRole('button', { name: 'Unordered list' }).first()).toBeVisible();
    await expect(productEditor.locator('[data-store-product-preview-frame]')).toBeVisible();
    await expect.poll(() => calls.storeProductPreviews.length).toBeGreaterThan(0);
    await expect(productEditor.frameLocator('[data-store-product-preview-frame]').locator('img')).toHaveAttribute('src', /fronteras-poster\.png$/);
    await expect.poll(async () => productEditor.frameLocator('[data-store-product-preview-frame]').locator('img').evaluate((image: HTMLImageElement) => image.src)).toBe(`${SITE_BASE}/assets/images/fronteras-poster.png`);
    await expect.poll(async () => productEditor.frameLocator('[data-store-product-preview-frame]').locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
    await expect(productEditor.frameLocator('[data-store-product-preview-frame]').locator('script')).toHaveCount(0);
    await expect.poll(async () => productEditor.frameLocator('[data-store-product-preview-frame]').locator('[data-admin-store-product-preview]').evaluate((section: HTMLElement) => {
      return {
        inlineHandler: section.getAttribute('onclick'),
        headScriptRan: (section.ownerDocument.defaultView as any).__storePreviewHeadScriptRan === true,
        bodyScriptRan: (section.ownerDocument.defaultView as any).__storePreviewBodyScriptRan === true,
        javascriptHref: section.querySelector('.store-product-card__media')?.getAttribute('href') || ''
      };
    })).toEqual({
      inlineHandler: null,
      headScriptRan: false,
      bodyScriptRan: false,
      javascriptHref: ''
    });
    expect(sandboxScriptErrors).toEqual([]);
    await expect(productEditor.frameLocator('[data-store-product-preview-frame]').locator('.storefront--product.admin-store-product-preview')).toBeVisible();
    await expect(productEditor.frameLocator('[data-store-product-preview-frame]').locator('.storefront__eyebrow')).toHaveCount(0);
    await expect(productEditor.frameLocator('[data-store-product-preview-frame]').locator('.store-product-card__eyebrow')).toHaveCount(0);
    await expect(productEditor.frameLocator('[data-store-product-preview-frame]').locator('.storefront__product-detail')).toBeVisible();
    await expect(productEditor.frameLocator('[data-store-product-preview-frame]').locator('.store-product-card')).toBeVisible();
    await expect(productEditor.frameLocator('[data-store-product-preview-frame]').locator('.store-product-card')).toHaveClass(/store-product-card--purchase-only/);
    await expect(productEditor.frameLocator('[data-store-product-preview-frame]').locator('.store-product-card__title')).toHaveCount(0);
    await expect(productEditor.frameLocator('[data-store-product-preview-frame]').locator('.store-product-card__description')).toHaveCount(0);
    await expect(productEditor.frameLocator('[data-store-product-preview-frame]').locator('.store-product-card__button')).toContainText('Add to cart');
    await expect.poll(async () => productEditor.frameLocator('[data-store-product-preview-frame]').locator('body').evaluate(() => {
      return document.documentElement.scrollWidth <= window.innerWidth + 1 && document.body.scrollWidth <= window.innerWidth + 1;
    })).toBe(true);
    await expect.poll(async () => productEditor.frameLocator('[data-store-product-preview-frame]').locator('body').evaluate(() => {
      return getComputedStyle(document.body).overflowY;
    })).toBe('auto');
    expect(await productEditor.locator('[data-store-product-preview-frame]').evaluate((frame: HTMLIFrameElement) => Math.round(frame.getBoundingClientRect().height))).toBeGreaterThanOrEqual(360);
    const fulfillmentSelect = productEditor.locator('select[data-store-product-field="fulfillmentType"]');
    const taxCategory = productEditor.locator('select[data-store-product-field="taxCategory"]');
    await expect(taxCategory).toHaveValue('standard');
    await expect(taxCategory.locator('option')).toHaveText([
      'Standard',
      'Digital download',
      'Ticket / admission',
      'Tax exempt'
    ]);
    await fulfillmentSelect.selectOption('digital');
    await expect(taxCategory).toHaveValue('digital');
    await expect(shippingPreset).toBeHidden();
    await expect(productEditor.locator('[data-store-product-field="inventoryTracking"]')).toBeHidden();
    await expect(productEditor.locator('[data-store-product-field="inventory"]')).toBeHidden();
    await productEditor.locator('[data-store-product-variants-enabled]').selectOption('true');
    await expect(productEditor.locator('[data-store-product-variants]')).toBeVisible();
    await expect(productEditor.locator('[data-store-variant-field="inventory"]')).toBeHidden();
    await productEditor.locator('[data-store-product-variants-enabled]').selectOption('false');
    await expect(productEditor.locator('[data-store-product-variants]')).toBeHidden();
    await fulfillmentSelect.selectOption('physical');
    await expect(taxCategory).toHaveValue('standard');
    await expect(shippingPreset).toBeVisible();
    await expect(productEditor.locator('[data-store-product-field="inventoryTracking"]')).toBeVisible();
    await expect(productEditor.locator('[data-store-product-field="inventory"]')).toBeVisible();
    await expect(productPublish).toBeDisabled();
    const previewCountBeforeVariantToggles = calls.storeProductPreviews.length;
    await productEditor.locator('[data-store-product-variants-enabled]').selectOption('true');
    await expect(productEditor.locator('[data-store-product-variants]')).toBeVisible();
    await expect(productEditor.locator('[data-store-product-field="inventory"]')).toBeHidden();
    await productEditor.locator('[data-store-product-field="inventoryTracking"]').selectOption('false');
    await expect(productEditor.locator('[data-store-product-field="inventory"]')).toBeHidden();
    await expect(productEditor.locator('[data-store-variant-field="inventory"]')).toBeHidden();
    await productEditor.locator('[data-store-product-field="inventoryTracking"]').selectOption('true');
    await expect(productEditor.locator('[data-store-variant-field="inventory"]')).toBeVisible();
    await productEditor.locator('[data-store-product-variants-enabled]').selectOption('false');
    await expect(productEditor.locator('[data-store-product-variants]')).toBeHidden();
    await expect(productPublish).toBeDisabled();
    await productEditor.locator('[data-store-product-variants-enabled]').selectOption('true');
    await expect(productEditor.locator('[data-store-product-variants]')).toBeVisible();
    await productEditor.locator('[data-store-product-variants-enabled]').selectOption('false');
    await expect(productEditor.locator('[data-store-product-variants]')).toBeHidden();
    await expect.poll(() => calls.storeProductPreviews.length).toBeGreaterThan(previewCountBeforeVariantToggles);
    expect(calls.storeProductPreviews.slice(previewCountBeforeVariantToggles).every((call) => {
      return call.fields?.image === '/assets/images/fronteras-poster.png';
    })).toBe(true);
    await expect.poll(async () => productEditor.frameLocator('[data-store-product-preview-frame]').locator('img').evaluate((image: HTMLImageElement) => image.src)).toBe(`${SITE_BASE}/assets/images/fronteras-poster.png`);
    await expect.poll(async () => productEditor.frameLocator('[data-store-product-preview-frame]').locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
    await descriptionEditor.locator('[data-content-action="insert-block"]').last().click({ force: true });
    await expect(descriptionEditor.locator('.admin-content-block')).toHaveCount(2);
    await descriptionEditor.getByLabel('Block type').last().selectOption('image');
    const imageBlock = descriptionEditor.locator('.admin-content-block').last();
    await imageBlock.getByRole('button', { name: 'Media settings' }).click();
    await imageBlock.getByRole('button', { name: 'Choose existing image' }).click();
    await expect.poll(() => calls.storeProductMedia.length).toBe(1);
    await productEditor.locator('.admin-store-products__media-item').first().click();
    await expect(descriptionEditor.locator('.content-block--image img')).toHaveAttribute('src', /fronteras-poster\.png$/);
    await expect(productEditor.locator('[data-store-product-field="longContent"]')).toHaveValue(/"type":"image"/);
    await expect(productEditor.locator('[data-store-product-field="longContent"]')).toHaveValue(/fronteras-poster\.png/);
    await productEditor.locator('[data-store-product-image-upload="true"]').setInputFiles({
      name: 'poster-e2e.png',
      mimeType: 'image/png',
      buffer: Buffer.from('poster image e2e')
    });
    await expect.poll(() => calls.imageUploads.length).toBe(1);
    expect(calls.imageUploads[0]).toMatchObject({
      filename: 'poster-e2e.png',
      contentType: 'image/png',
      kind: 'store-product',
      productId: 'fronteras-poster-big'
    });
    await expect(productEditor.locator('[data-store-product-field="image"]')).toHaveValue('/assets/images/products/product-fronteras-poster-big-e2e.png');
    await productEditor.locator('[data-store-product-field="name"]').fill('Fronteras Poster (Big) Updated');
    await productEditor.locator('[data-store-product-field="price"]').fill('36');
    await expect(productEditor.locator('[data-store-product-variants-enabled]')).toHaveValue('false');
    await productEditor.locator('[data-store-product-variants-enabled]').selectOption('true');
    await expect(productEditor.locator('.admin-store-products__variants-table th:not([hidden])')).toHaveText([
      'Label',
      'ID',
      'SKU',
      'Price (USD)',
      'Inventory',
      'Status',
      ''
    ]);
    await expect(productEditor.locator('[data-store-product-variant]')).toHaveCount(1);
    const generatedVariant = productEditor.locator('[data-store-product-variant]').first();
    await generatedVariant.locator('[data-store-variant-field="label"]').fill('Standard');
    await expect(generatedVariant.locator('[data-store-variant-field="id"]')).toHaveValue('standard');
    await expect(generatedVariant.locator('[data-store-variant-field="sku"]')).toHaveValue('fronteras-poster-big-standard');
    await generatedVariant.locator('[data-store-variant-field="price"]').fill('36');
    await generatedVariant.locator('[data-store-variant-field="inventory"]').fill('14');
    await productEditor.getByRole('button', { name: 'Add variant' }).click();
    await expect(productEditor.locator('[data-store-product-variant]')).toHaveCount(2);
    const addedVariant = productEditor.locator('[data-store-product-variant]').last();
    await addedVariant.locator('[data-store-variant-field="label"]').fill('Deluxe');
    await expect(addedVariant.locator('[data-store-variant-field="id"]')).toHaveValue('deluxe');
    await expect(addedVariant.locator('[data-store-variant-field="sku"]')).toHaveValue('fronteras-poster-big-deluxe');
    await addedVariant.locator('[data-store-variant-field="price"]').fill('40');
    await addedVariant.locator('[data-store-variant-field="inventory"]').fill('3');
    await generatedVariant.getByRole('button', { name: 'Remove' }).click();
    await expect(productEditor.locator('[data-store-product-variant]')).toHaveCount(1);
    await productEditor.getByRole('button', { name: 'Publish changes' }).click();
    await expect.poll(() => calls.storeProductPublishes.length).toBe(2);
    expect(calls.storeProductPublishes[1]).toMatchObject({
      intent: 'publish',
      productId: 'fronteras-poster-big',
      fields: {
        name: 'Fronteras Poster (Big) Updated',
        price: 36
      },
      variants: [{
        id: 'deluxe',
        label: 'Deluxe',
        sku: 'fronteras-poster-big-deluxe',
        price: 40,
        inventory: 3,
        status: 'active'
      }]
    });
    expect(calls.storeProductPublishes[1].fields).not.toHaveProperty('sku');
    expect(calls.storeProductPublishes[1].fields.longContent).toEqual(expect.arrayContaining([
      expect.objectContaining({
        type: 'text',
        body: expect.stringContaining('Butterflies are cool.')
      }),
      expect.objectContaining({
        type: 'image',
        src: '/assets/images/fronteras-poster.png',
        alt: 'Fronteras Poster (Big)'
      })
    ]));
    await expect(page.locator('#admin-store-products-status')).toContainText('Product deployment completed in 1m 19s.');

    await page.locator('#admin-store-product-create').click();
    await expect(productsResults.locator('.admin-store-products__editor-row').first()).toHaveAttribute('data-store-product-editor-row', '__new_store_product__');
    const createEditor = page.locator('[data-store-product-editor="__new_store_product__"]');
    await expect(createEditor).toBeVisible();
    await expect(createEditor.locator('.admin-store-products__editor-title')).toHaveText('Create product');
    await expect(createEditor.locator('[data-store-product-field="status"]')).toHaveValue('draft');
    await expect(createEditor.locator('[data-store-product-readonly-field="sku"]')).toHaveValue('new-product');
    await expect(createEditor.locator('.admin-store-products__preview-header .admin-store-products__preview-status')).toHaveCount(0);
    await expect(createEditor.locator('.admin-store-products__preview > .admin-store-products__preview-status')).toHaveCount(1);
    await expect(createEditor.locator('.admin-store-products__preview-header')).not.toContainText('Request failed.');
    await expect(createEditor.getByRole('button', { name: 'Create product' })).toBeEnabled();
    await createEditor.locator('[data-store-product-field="inventoryTracking"]').selectOption('true');
    await expect(createEditor.locator('[data-store-product-field-wrapper="inventory"]')).toBeVisible();
    expect(await createEditor.evaluate((editor) => {
      const inventory = editor.querySelector('[data-store-product-field-wrapper="inventory"]');
      if (!(inventory instanceof HTMLElement) || inventory.hidden) return false;
      const editorRect = editor.getBoundingClientRect();
      const inventoryRect = inventory.getBoundingClientRect();
      return inventoryRect.left >= editorRect.left && inventoryRect.right <= editorRect.right;
    })).toBe(true);
    await createEditor.locator('[data-store-product-field="name"]').fill('DUST WAVE New Zine');
    await expect(createEditor.locator('[data-store-product-readonly-field="sku"]')).toHaveValue('dust-wave-new-zine');
    await createEditor.locator('[data-store-product-field="price"]').fill('8');
    await createEditor.locator('[data-store-product-field="shippingPreset"]').selectOption('sticker');
    await createEditor.locator('[data-store-product-image-upload="true"]').setInputFiles({
      name: 'zine-e2e.png',
      mimeType: 'image/png',
      buffer: Buffer.from('zine image e2e')
    });
    await expect.poll(() => calls.imageUploads.length).toBe(2);
    expect(calls.imageUploads[1]).toMatchObject({
      filename: 'zine-e2e.png',
      contentType: 'image/png',
      kind: 'store-product',
      productId: 'dust-wave-new-zine',
      filenameBase: 'DUST WAVE New Zine',
      createProduct: true
    });
    await createEditor.locator('[data-store-product-variants-enabled]').selectOption('true');
    const createVariant = createEditor.locator('[data-store-product-variant]').first();
    await createVariant.locator('[data-store-variant-field="label"]').fill('Signed');
    await expect(createVariant.locator('[data-store-variant-field="id"]')).toHaveValue('signed');
    await expect(createVariant.locator('[data-store-variant-field="sku"]')).toHaveValue('dust-wave-new-zine-signed');
    await createVariant.locator('[data-store-variant-field="price"]').fill('10');
    await createEditor.getByRole('button', { name: 'Create product' }).click();
    await expect.poll(() => calls.storeProductPublishes.length).toBe(3);
    expect(calls.storeProductPublishes[2]).toMatchObject({
      intent: 'publish',
      createProduct: true,
      productId: 'dust-wave-new-zine',
      fields: {
        name: 'DUST WAVE New Zine',
        price: 8,
        status: 'draft',
        image: '/assets/images/products/product-fronteras-poster-big-e2e.png',
        shippingPreset: 'sticker'
      },
      variants: [{
        id: 'signed',
        label: 'Signed',
        sku: 'dust-wave-new-zine-signed',
        price: 10,
        status: 'active'
      }]
    });
    await expect(page.locator('#admin-store-products-status')).toContainText('Product deployment completed in 1m 19s.');

    const bulkApply = page.locator('[data-store-products-bulk-apply]');
    const bulkStatus = page.locator('[data-store-products-bulk-status]');
    await expect(bulkApply).toBeDisabled();
    await page.locator('[data-store-product-select="fronteras-poster-big"]').check();
    await expect(bulkApply).toBeDisabled();
    await bulkStatus.selectOption('draft');
    await expect(bulkApply).toBeEnabled();
    await bulkStatus.selectOption('');
    await expect(bulkApply).toBeDisabled();
    await bulkStatus.selectOption('draft');
    await expect(bulkApply).toBeEnabled();
    const productsBeforeBulkPublish = calls.storeProducts.length;
    calls.storeDeploymentDelayMs = 750;
    await bulkApply.click();
    await expect.poll(() => calls.storeProductBulkPublishes.length).toBe(1);
    expect(calls.storeProductBulkPublishes[0]).toMatchObject({
      intent: 'bulk_publish',
      productIds: ['fronteras-poster-big'],
      fields: { status: 'draft' }
    });
    const bulkDeploymentStatus = page.locator('#admin-store-products-status');
    await expect(bulkDeploymentStatus).toContainText('Draft saved. Waiting for the deployment to start');
    expect(calls.storeProducts).toHaveLength(productsBeforeBulkPublish);
    await expect(bulkDeploymentStatus).toContainText('Saved as draft. Deployment completed in 1m 19s.');
    await expect.poll(() => calls.storeProducts.length).toBe(productsBeforeBulkPublish + 1);
    expect(calls.storeProductEvents.slice(-3)).toEqual(['bulk-publish', 'deployment', 'products']);
    calls.storeDeploymentDelayMs = 0;

    await selectAdminSection(page, 'Downloads');
    await expect(page.locator('#admin-store-downloads-load')).toHaveCount(0);
    await expect.poll(() => calls.storeDownloads.length).toBe(1);
    await expect(page.locator('#admin-store-downloads-results')).toContainText('fronteras-download.pdf');
    await expect(page.locator('#admin-store-downloads-results th')).toContainText(['File', 'Status', 'Attached to', 'Uploaded', 'Actions']);
    await expect(page.locator('#admin-store-downloads-results').getByRole('button', { name: 'Replace', exact: true })).toBeVisible();
    await expect(page.locator('#admin-store-downloads-results').getByRole('button', { name: 'Delete fronteras-download.pdf' })).toBeVisible();
    await page.locator('[data-store-download-upload="true"]').setInputFiles({
      name: 'fronteras-download-updated.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n% Store E2E download\n')
    });
    await expect.poll(() => calls.storeDownloadCreates.length).toBe(1);
    expect(calls.storeDownloadCreates[0]).toMatchObject({
      fileKey: DIGITAL_ITEM_ID,
      filename: 'fronteras-download-updated.pdf',
      contentType: 'application/pdf'
    });
    expect(calls.storeDownloadCreates[0].content).toMatch(/^data:application\/pdf;base64,/);
    await expect(page.locator('#admin-store-downloads-status')).toContainText('fronteras-download-updated.pdf uploaded.');
    await page.locator('#admin-store-downloads-results').getByRole('button', { name: 'Delete fronteras-download.pdf' }).click();
    await expect.poll(() => calls.storeDownloadDeletes.length).toBe(1);
    expect(calls.storeDownloadDeletes[0]).toMatchObject({ fileKey: DIGITAL_ITEM_ID, filename: 'fronteras-download.pdf' });
    await expect(page.locator('#admin-store-downloads-status')).toContainText('fronteras-download.pdf deleted.');

    const createDownloadForm = page.locator('[data-store-download-create]');
    await expect(createDownloadForm.locator('[data-store-download-create-field="name"]')).toHaveCount(0);
    await expect(createDownloadForm.locator('[data-store-download-create-field="productId"]')).toHaveCount(0);
    await expect(createDownloadForm.locator('[data-store-download-create-field="price"]')).toHaveCount(0);
    await expect(createDownloadForm.locator('[data-store-download-create-field="description"]')).toHaveCount(0);
    await createDownloadForm.locator('[data-store-download-create-field="file"]').setInputFiles({
      name: 'dust-wave-new-download.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n% Store new download\n')
    });
    await createDownloadForm.getByRole('button', { name: 'Upload file', exact: true }).click();
    await expect.poll(() => calls.storeDownloadCreates.length).toBe(2);
    expect(calls.storeDownloadCreates[1]).toMatchObject({
      filename: 'dust-wave-new-download.pdf',
      contentType: 'application/pdf'
    });
    expect(calls.storeDownloadCreates[1]).not.toHaveProperty('productId');
    expect(calls.storeDownloadCreates[1]).not.toHaveProperty('price');
    expect(calls.storeDownloadCreates[1]).not.toHaveProperty('status');
    expect(calls.storeDownloadCreates[1]).not.toHaveProperty('description');
    expect(calls.storeDownloadCreates[1].content).toMatch(/^data:application\/pdf;base64,/);
    await expect(page.locator('#admin-store-downloads-status')).toContainText('dust-wave-new-download.pdf uploaded.');

	    await page.locator('#admin-tab-settings').focus();
	    await page.keyboard.press('ArrowRight');
	    await expect(page.getByRole('tab', { name: 'Products', exact: true })).toHaveAttribute('aria-selected', 'true');
	    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('tab', { name: 'Coupons', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect.poll(() => calls.storeCoupons.length).toBe(1);
	    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('tab', { name: 'Downloads', exact: true })).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('tab', { name: 'Orders', exact: true })).toHaveAttribute('aria-selected', 'true');
  });

  [
    {
      targetStatus: 'active',
      initialStatus: 'draft',
      hint: 'Active selected - publish to save.',
      action: 'Activate product',
      requested: 'Active status saved. Waiting for the deployment to start',
      complete: 'Active status deployed in 1m 19s.'
    },
    {
      targetStatus: 'draft',
      initialStatus: 'active',
      hint: 'Draft selected - publish to save.',
      action: 'Save as draft',
      requested: 'Draft saved. Waiting for the deployment to start',
      complete: 'Saved as draft. Deployment completed in 1m 19s.'
    },
    {
      targetStatus: 'sold_out',
      initialStatus: 'active',
      hint: 'Sold out selected - publish to save.',
      action: 'Mark sold out',
      requested: 'Sold out status saved. Waiting for the deployment to start',
      complete: 'Sold out and unavailable for purchase. Deployment completed in 1m 19s.'
    }
  ].forEach((statusCase) => {
    test(`tracks ${statusCase.targetStatus} publishing without changing its existing action UX`, async ({ page }) => {
      const calls = await routeAdminWorker(page, { productStatus: statusCase.initialStatus });

      await gotoDomReady(page, `/admin/?admin_login=admin-token-product-${statusCase.targetStatus}`);
      await expect(page.locator('#admin-app')).toBeVisible();
      await selectAdminSection(page, 'Products');
      await expect.poll(() => calls.storeProducts.length).toBe(1);

      const productRow = page.locator('#admin-store-products-results tbody > tr[data-store-product-order-row]')
        .filter({ hasText: 'Fronteras Poster (Big)' });
      await productRow.getByRole('button', { name: 'Edit', exact: true }).click();
      const editor = page.locator('[data-store-product-editor="fronteras-poster-big"]');
      await editor.locator('[data-store-product-field="status"]').selectOption(statusCase.targetStatus);
      await expect(editor.getByText(statusCase.hint, { exact: true })).toBeVisible();

      calls.storeDeploymentDelayMs = 750;
      await editor.getByRole('button', { name: statusCase.action, exact: true }).click();
      await expect.poll(() => calls.storeProductPublishes.length).toBe(1);
      expect(calls.storeProductPublishes[0]).toMatchObject({
        intent: 'publish',
        productId: 'fronteras-poster-big',
        fields: { status: statusCase.targetStatus }
      });

      const deploymentStatus = page.locator('#admin-store-products-status');
      await expect(deploymentStatus).toContainText(statusCase.requested);
      await expect(deploymentStatus.locator('progress')).toBeVisible();
      await expect(editor).toBeVisible();
      expect(calls.storeProducts).toHaveLength(1);
      await expect(deploymentStatus.locator('.admin-store-products__deployment-step')).toHaveText([
        '✓ Saved',
        '● Deploying',
        '○ Deployed'
      ]);
      await expect(deploymentStatus).toContainText(statusCase.complete);
      await expect.poll(() => calls.storeProducts.length).toBe(2);
      expect(calls.storeProductEvents.slice(-3)).toEqual(['publish', 'deployment', 'products']);
    });
  });

  for (const { width, lang = 'en', textScale = 100 } of [
    { width: 1440 }, { width: 1024 }, { width: 768 }, { width: 390 }, { width: 320 },
    { width: 768, lang: 'es' }, { width: 768, textScale: 200 }
  ]) {
    test(`previews unpublished images and keeps media publishing beside the action at ${width}px (${lang}, ${textScale}%)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 1000 });
      const calls = await routeAdminWorker(page);
      calls.storeDeploymentOverride = {
        status: 'in_progress', conclusion: null,
        phases: {
          media: { status: 'in_progress', conclusion: null },
          build: { status: 'requested', conclusion: null },
          deploy: { status: 'requested', conclusion: null }
        }
      };
      // This repository path is deliberately unavailable on the public storefront.
      await page.route('**/assets/images/products/product-fronteras-poster-big-e2e.png', route => route.fulfill({ status: 404, body: '' }));
      await gotoDomReady(page, `${lang === 'es' ? '/es' : ''}/admin/?admin_login=unpublished-media`);
      await expect(page.locator('#admin-app')).toBeVisible();
      if (textScale !== 100) await applyTextScale(page, textScale);
      await selectAdminSection(page, lang === 'es' ? 'Productos' : 'Products');
      await page.locator('tr[data-store-product-order-row]').filter({ hasText: 'Fronteras Poster (Big)' })
        .getByRole('button', { name: 'Edit', exact: true }).click();
      const editor = page.locator('[data-store-product-editor="fronteras-poster-big"]');
      await editor.locator('[data-store-product-image-upload]').setInputFiles({
        name: 'poster.png', mimeType: 'image/png', buffer: fs.readFileSync('assets/images/fronteras-poster.png')
      });
      const imagePath = '/assets/images/products/product-fronteras-poster-big-e2e.png';
      await expect(editor.locator('[data-store-product-field="image"]')).toHaveValue(imagePath);
      const fieldImage = editor.locator('.admin-store-products__image-preview img');
      const previewImage = editor.frameLocator('[data-store-product-preview-frame]').locator('img');
      for (const image of [fieldImage, previewImage]) {
        await expect(image).toHaveAttribute('src', /^data:image\/png;base64,/);
        await expect.poll(() => image.evaluate((node: HTMLImageElement) => node.naturalWidth)).toBeGreaterThan(0);
      }
      expect(calls.storeProductPreviews.at(-1).fields.image).toBe(imagePath);
      const publish = editor.getByRole('button', { name: 'Publish changes', exact: true });
      await publish.click();
      await expect.poll(() => calls.storeProductPublishes.length).toBe(1);
      expect(calls.storeProductPublishes[0]).toMatchObject({ prepareMedia: true, fields: { image: imagePath } });
      expect(JSON.stringify(calls.storeProductPublishes[0])).not.toContain('data:image');
      const status = editor.locator('[data-store-product-publish-status] #admin-store-products-status');
      await expect(status).toContainText(lang === 'es' ? 'Preparando medios' : 'Preparing media');
      await expect(status.locator('.admin-store-products__deployment-step')).toHaveText(lang === 'es' ? [
        '✓ Guardado', '● Medios', '○ Desplegando', '○ Desplegado'
      ] : [
        '✓ Saved', '● Media', '○ Deploying', '○ Deployed'
      ]);
      await expect(publish).toBeDisabled();
      expect(calls.storeProducts).toHaveLength(1);
      await expect(status.getByRole('link', { name: lang === 'es' ? 'Abrir ejecución de GitHub' : 'Open GitHub run' })).toBeVisible();
      await expectNoHorizontalOverflow(page);
      const header = editor.locator('.admin-store-products__editor-header');
      await waitForStableRendering(page);
      const layout = await header.evaluate(node => {
        const textMetrics = (element: Element) => {
          const style = getComputedStyle(element);
          const range = document.createRange();
          range.selectNodeContents(element);
          return { fontSize: style.fontSize, lineHeight: style.lineHeight,
            height: element.getBoundingClientRect().height,
            textLines: new Set(Array.from(range.getClientRects()).filter(rect => rect.width > 0).map(rect => Math.round(rect.y))).size };
        };
        return {
          statusText: Array.from(node.querySelectorAll('.admin-store-products__deployment-message, .admin-store-products__deployment-step, .admin-dashboard__status-action')).map(textMetrics),
          buttons: Array.from(node.querySelectorAll('.admin-store-products__editor-actions .btn')).map(textMetrics)
        };
      });
      expect(new Set(layout.statusText.map(text => text.fontSize)).size).toBe(1);
      expect(new Set(layout.statusText.map(text => text.lineHeight)).size).toBe(1);
      if (textScale === 100) expect(layout.buttons.map(button => button.textLines)).toEqual([1, 1]);
      if (width <= 1024) expect(layout.buttons.every(button => button.height >= 44)).toBe(true);
      const overflowingControls = await editor.evaluate(form => {
        const bounds = form.getBoundingClientRect();
        return Array.from(form.querySelectorAll('input, select, textarea, button, iframe')).filter(node => {
          const rect = node.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0 && (rect.left < bounds.left - 1 || rect.right > bounds.right + 1);
        }).map(node => node.getAttribute('name') || node.getAttribute('class'));
      });
      expect(overflowingControls).toEqual([]);
      expect((await header.boundingBox())!.height).toBeLessThan(textScale > 100 ? 300 : width < 500 ? 230 : 150);
      await editor.screenshot({ path: testInfo.outputPath(`product-editor-${width}.png`) });
      await editor.locator('[data-store-product-field="name"]').evaluate(node => {
        window.scrollBy(0, node.getBoundingClientRect().top + 100);
      });
      const scrollContainers = await header.evaluate(node => {
        const ancestors = [];
        for (let current: HTMLElement | null = node as HTMLElement; current; current = current.parentElement) {
          const style = getComputedStyle(current);
          ancestors.push({ tag: current.tagName, class: current.className, overflow: style.overflow,
            display: style.display, position: style.position, top: current.getBoundingClientRect().top });
        }
        return ancestors;
      });
      await expect(header, JSON.stringify(scrollContainers)).toBeInViewport({ ratio: 1 });
      expect((await header.boundingBox())!.y).toBeLessThanOrEqual(1);
      await page.screenshot({ path: testInfo.outputPath(`media-publishing-${width}.png`) });
      await expectNoAxeViolations(page, '[data-store-product-publish-status]');
      calls.storeDeploymentOverride.phases.media = { status: 'completed', conclusion: 'success' };
      calls.storeDeploymentOverride.phases.build = { status: 'in_progress', conclusion: null };
      await expect(status).toContainText(lang === 'es' ? 'Generando la tienda' : 'Building storefront', { timeout: 10000 });
      expect(calls.storeProducts).toHaveLength(1);
      calls.storeDeploymentOverride.phases.build = { status: 'completed', conclusion: 'success' };
      calls.storeDeploymentOverride.phases.deploy = { status: 'in_progress', conclusion: null };
      await expect(status).toContainText(lang === 'es' ? 'Actualizando checkout y tienda' : 'Updating checkout and storefront', { timeout: 10000 });
      await expectNoHorizontalOverflow(page);
      const elapsedLines = await status.locator('time').evaluate(node => {
        const range = document.createRange();
        range.selectNodeContents(node);
        return range.getClientRects().length;
      });
      expect(elapsedLines).toBe(1);
      await header.screenshot({ path: testInfo.outputPath(`publishing-header-${width}.png`) });
      calls.storeDeploymentOverride = {};
      await expect.poll(() => calls.storeProducts.length, { timeout: 10000 }).toBe(2);
      await expect(editor).toHaveCount(0);
    });
  }

  test('previews a store-wide card name, rejects invalid edits and allows clearing it', async ({ page }) => {
    const calls = await routeAdminWorker(page);
    await gotoDomReady(page, '/admin/?admin_login=statement-name');
    await expect(page.locator('#admin-app')).toBeVisible();
    await selectAdminSection(page, 'Settings');
    await selectSettingsSection(page, 'Checkout');
    const field = page.getByRole('textbox', { name: 'Card statement name' });
    const preview = page.locator('.admin-settings__statement');
    const publish = page.locator('#admin-settings-publish');
    await expect(preview).toContainText('TEN LETTER* STORE');
    await field.fill('wc burners');
    await expect(preview).toContainText('TEN LETTER* WC BURNERS');
    await expect(preview).toContainText('10 / 10 characters');
    await field.fill('whole card burners');
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    await publish.click();
    await expect(field).toBeFocused();
    expect(calls.settingsPublish).toHaveLength(0);
    await field.clear();
    await expect(preview).toContainText('Stripe account default');
    await publish.click();
    await expect.poll(() => calls.settingsPublish.length).toBe(1);
    expect(calls.settingsPublish[0].changes).toEqual([{ path: 'payments.statement_descriptor_suffix', value: '' }]);
    await expect(publish).toBeDisabled();
    await selectSettingsSection(page, 'Pricing');
    await selectSettingsSection(page, 'Checkout');
    await expect(field).toHaveValue('');
    await expect(preview).toContainText('Stripe account default');
  });

  test('shared image removal clears settings without deleting library media', async ({ page }) => {
    const calls = await routeAdminWorker(page);
    let completeUpload: (() => Promise<void>) | undefined;
    await page.route('**/admin/settings/logo-upload', route => {
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: JSON_HEADERS });
      completeUpload = () => route.fulfill({ headers: JSON_HEADERS, body: JSON.stringify({ path: '/assets/images/defaults/late.png' }) });
    });
    await gotoDomReady(page, '/admin/?admin_login=settings-image-removal');
    await expect(page.locator('#admin-app')).toBeVisible();
    await selectAdminSection(page, 'Settings');
    await selectSettingsSection(page, 'Brand & SEO');
    const logo = page.locator('[data-settings-row-label="Logo"]');
    const remove = logo.getByRole('button', { name: 'Remove image', exact: true });
    await logo.locator('[data-logo-upload-input]').setInputFiles({
      name: 'logo.png', mimeType: 'image/png', buffer: fs.readFileSync('assets/images/share-icons/facebook.png')
    });
    await expect.poll(() => Boolean(completeUpload)).toBe(true);
    await remove.click();
    await expect(logo.locator('.admin-file-picker__button')).toBeFocused();
    await completeUpload!();
    await expect(page.locator('[data-settings-path="platform.logo_path"]')).toHaveValue('');
    await expect(remove).toBeDisabled();
    await expect(logo.locator('img')).toHaveCount(0);
    await expect(logo).toContainText('Image removed');
    await expect(page.locator('[data-settings-path="seo.default_social_image_alt"]')).toHaveValue('Dust Wave Shop');
    await expect(page.locator('#admin-settings-publish')).toBeEnabled();
    expect(calls.logoUploads).toHaveLength(0);
    await selectAdminSection(page, 'Orders');
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Choose CSV', exact: true }).press('Enter');
    await (await chooser).setFiles([]);
  });

  for (const lang of ['en', 'es']) {
    test(`shared image removal rejects late uploads and preserves descriptions (${lang})`, async ({ page }) => {
      await page.setViewportSize({ width: lang === 'es' ? 390 : 1440, height: 1000 });
      const calls = await routeAdminWorker(page);
      const pending: Array<() => Promise<void>> = [];
      await page.route('**/admin/settings/image-upload', async route => {
        if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: JSON_HEADERS });
        pending.push(() => route.fulfill({ headers: JSON_HEADERS, body: JSON.stringify({ path: '/assets/images/products/late.png' }) }));
      });
      await gotoDomReady(page, `${lang === 'es' ? '/es' : ''}/admin/?admin_login=image-removal`);
      await expect(page.locator('#admin-app')).toBeVisible();
      await selectAdminSection(page, lang === 'es' ? 'Productos' : 'Products');
      await page.locator('tr[data-store-product-order-row]').filter({ hasText: 'Fronteras Poster (Big)' })
        .getByRole('button', { name: 'Edit', exact: true }).click();
      const editor = page.locator('[data-store-product-editor="fronteras-poster-big"]');
      const imageField = editor.locator('[data-store-product-field-wrapper="image"]');
      const removeLabel = lang === 'es' ? 'Quitar imagen' : 'Remove image';
      const remove = imageField.getByRole('button', { name: removeLabel, exact: true });
      const upload = editor.locator('[data-store-product-image-upload]');
      const image = editor.locator('[data-store-product-field="image"]');
      const file = { name: 'poster.png', mimeType: 'image/png', buffer: fs.readFileSync('assets/images/fronteras-poster.png') };
      await remove.focus();
      await page.keyboard.press('Enter');
      await expect(image).toHaveValue('');
      await expect(remove).toBeDisabled();
      await expect(imageField.locator('.admin-file-picker__button')).toBeFocused();
      await expect(imageField.locator('.admin-settings__image-preview img')).toHaveCount(0);
      const chooser = page.waitForEvent('filechooser');
      await imageField.locator('.admin-file-picker__button').press('Enter');
      await (await chooser).setFiles(file);
      await expect.poll(() => pending.length).toBe(1);
      await expect(remove).toBeEnabled();
      await remove.click();
      await pending.shift()!();
      await expect(editor.getByRole('button', { name: 'Publish changes', exact: true })).toBeEnabled();
      await expect(image).toHaveValue('');
      await expect(remove).toBeDisabled();
      await expect(imageField).toContainText(lang === 'es' ? 'Imagen quitada' : 'Image removed');

      // A newer library selection also supersedes an in-flight upload.
      await upload.setInputFiles(file);
      await expect.poll(() => pending.length).toBe(1);
      await imageField.getByRole('button', { name: 'Choose existing', exact: true }).click();
      await imageField.locator('[data-store-product-media-path="/assets/images/fronteras-poster.png"]').click();
      await expect(image).toHaveValue('/assets/images/fronteras-poster.png');
      await pending.shift()!();
      await expect(editor.getByRole('button', { name: 'Publish changes', exact: true })).toBeEnabled();
      await expect(image).toHaveValue('/assets/images/fronteras-poster.png');

      const description = editor.locator('[data-store-product-description-editor]');
      await description.locator('[data-content-action="insert-block"]').last().press('Enter');
      await description.getByLabel('Block type').last().selectOption('image');
      const block = description.locator('.admin-content-block').last();
      await block.locator('[data-content-field="caption"]').fill('Preserved caption');
      await block.getByRole('button', { name: 'Media settings', exact: true }).click();
      const source = block.locator('[data-content-field="src"]');
      await expect(block.getByRole('button', { name: removeLabel })).toBeDisabled();
      await source.fill('/assets/images/fronteras-poster.png');
      await block.locator('[data-content-field="alt"]').fill('Preserved description');
      await block.getByRole('button', { name: removeLabel }).click();
      await expect(source).toHaveValue('');
      await expect(source).toBeFocused();
      await expect(block.locator('[data-content-action="toggle-media-settings"]')).toHaveAttribute('aria-expanded', 'true');
      await expect(block.locator('[data-content-field="alt"]')).toHaveValue('Preserved description');
      await expect(block.locator('[data-content-field="caption"]')).toHaveText('Preserved caption');
      await block.locator('input[type="file"]').setInputFiles(file);
      await expect.poll(() => pending.length).toBe(1);
      await block.getByRole('button', { name: removeLabel }).click();
      await pending.shift()!();
      await expect(source).toHaveValue('');
      await expect(block.locator('img')).toHaveCount(0);
      await source.press('Escape');
      await expect(editor.getByRole('button', { name: 'Publish changes', exact: true })).toBeEnabled();
      await description.locator('[data-content-action="insert-block"]').last().press('Enter');
      await description.getByLabel('Block type').last().selectOption('gallery');
      const gallery = description.locator('.content-block--gallery');
      await gallery.getByRole('button', { name: 'Gallery settings', exact: true }).click();
      await gallery.locator('[data-content-action="add-gallery-image-upload"]').setInputFiles(file);
      await expect.poll(() => pending.length).toBe(1);
      await gallery.locator('[data-content-action="toggle-gallery-image-settings"]').click();
      const galleryRemove = gallery.getByRole('button', { name: removeLabel });
      await expect(galleryRemove).toBeEnabled();
      await gallery.locator('[data-content-field="alt"]').fill('Gallery description');
      await gallery.locator('textarea[data-content-field="caption"]').fill('Gallery caption');
      await galleryRemove.click();
      await expect(gallery.locator('[data-content-field="src"]')).toBeFocused();
      await pending.shift()!();
      await expect(editor.getByRole('button', { name: 'Publish changes', exact: true })).toBeEnabled();
      await expect(gallery.locator('[data-content-field="src"]')).toHaveValue('');
      await expect(gallery.locator('[data-content-field="alt"]')).toHaveValue('Gallery description');
      await expect(gallery.locator('textarea[data-content-field="caption"]')).toHaveValue('Gallery caption');
      await expect(galleryRemove).toBeDisabled();
      await expect(gallery.locator('img')).toHaveCount(0);
      // Reordering a block while uploading must keep the result on that block.
      await gallery.locator('input[data-content-action="select-media-upload"]').setInputFiles(file);
      await expect.poll(() => pending.length).toBe(1);
      await gallery.locator('[data-content-field="src"]').press('Escape');
      await expect(gallery.locator('[data-content-action="toggle-gallery-image-settings"]')).toBeFocused();
      await gallery.locator('[data-content-action="up"]').click({ force: true });
      await pending.shift()!();
      await expect(gallery.locator('img')).toHaveAttribute('src', /^data:image/);
      await expect(gallery.locator('textarea[data-content-field="caption"]')).toHaveValue('Gallery caption');
      await gallery.locator('[data-content-action="toggle-gallery-image-settings"]').click();
      await gallery.locator('[data-content-action="choose-media-library"]').click();
      await gallery.locator('[data-content-field="src"]').press('Escape');
      await gallery.locator('[data-content-action="down"]').press('Enter');
      await editor.locator('.admin-store-products__media-library:not([hidden]) [data-store-product-media-path="/assets/images/fronteras-poster.png"]').click();
      await expect(gallery.locator('img')).toHaveAttribute('src', /fronteras-poster\.png$/);
      await expect(description.locator('.content-block--image img')).toHaveCount(0);
      await expectNoHorizontalOverflow(page);
      await expectNoAxeViolations(page, '[data-store-product-field-wrapper="image"]');
      expect(calls.storeProductPublishes).toHaveLength(0);
    });
  }

  test('allows publishing to retry failed media preparation without reuploading', async ({ page }) => {
    const calls = await routeAdminWorker(page);
    calls.storeDeploymentOverride = {
      status: 'completed', conclusion: 'failure',
      phases: {
        media: { status: 'completed', conclusion: 'failure' },
        build: { status: 'completed', conclusion: 'skipped' },
        deploy: { status: 'completed', conclusion: 'skipped' }
      }
    };
    await gotoDomReady(page, '/admin/?admin_login=media-retry');
    await expect(page.locator('#admin-app')).toBeVisible();
    await selectAdminSection(page, 'Products');
    await page.locator('tr[data-store-product-order-row]').filter({ hasText: 'Fronteras Poster (Big)' })
      .getByRole('button', { name: 'Edit', exact: true }).click();
    const editor = page.locator('[data-store-product-editor="fronteras-poster-big"]');
    await editor.locator('[data-store-product-field="name"]').fill('Updated poster');
    const publish = editor.getByRole('button', { name: 'Publish changes', exact: true });
    await publish.click();
    await expect(editor.locator('#admin-store-products-status')).toContainText('Media preparation failed. The current storefront is unchanged.');
    await expect(publish).toBeEnabled();
    expect(calls.storeProducts).toHaveLength(1);
    calls.storeDeploymentOverride = {};
    await publish.click();
    await expect.poll(() => calls.storeProducts.length).toBe(2);
    expect(calls.storeProductPublishes[1].prepareMedia).toBe(true);
  });

  test('waits for the saved local catalog before refreshing and reopening a product', async ({ page }) => {
    const calls = await routeAdminWorker(page, { localCatalog: true });
    await gotoDomReady(page, '/admin/?admin_login=local-product-save');
    await expect(page.locator('#admin-app')).toBeVisible();
    await selectAdminSection(page, 'Products');
    const row = page.locator('tr[data-store-product-order-row]').filter({ hasText: 'Fronteras Poster (Big)' });
    await row.getByRole('button', { name: 'Edit', exact: true }).click();
    const editor = page.locator('[data-store-product-editor="fronteras-poster-big"]');
    await editor.locator('[data-store-product-field="name"]').fill('Locally edited poster');
    await editor.locator('[data-store-product-publish]').click();

    const status = page.locator('#admin-store-products-status');
    await expect(status).toContainText('Saved locally. Waiting for the Worker catalog to reload.');
    await expect(status.locator('progress')).toBeVisible();
    await expect(editor).toBeVisible();
    await expect(page.locator('#admin-store-products-refresh')).toBeDisabled();
    await expect.poll(() => calls.storeDeployments.length).toBeGreaterThan(0);
    expect(calls.storeDeployments[0]).toEqual({ sourceHash: 'b'.repeat(64) });
    expect(calls.storeProducts).toHaveLength(1);
    await expect(status.getByRole('link', { name: 'Open GitHub run' })).toHaveCount(0);

    calls.localCatalogReady = true;
    await expect(status).toContainText('Saved locally. The dashboard and Worker catalog are up to date.');
    expect(calls.storeProducts).toHaveLength(2);
    const savedRow = page.locator('tr[data-store-product-order-row]').filter({ hasText: 'Locally edited poster' });
    await savedRow.getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(editor.locator('[data-store-product-field="name"]')).toHaveValue('Locally edited poster');
    await expect(editor.locator('[data-store-product-publish]')).toBeDisabled();
  });

  for (const failure of ['rebuild', 'stale readback']) {
    test(`preserves the local editor on ${failure} failure without claiming success`, async ({ page }) => {
      const calls = await routeAdminWorker(page, { localCatalog: true });
      calls.localCatalogFailure = failure === 'rebuild';
      calls.localCatalogStaleReadback = failure === 'stale readback';
      await gotoDomReady(page, '/admin/?admin_login=local-product-failure');
      await expect(page.locator('#admin-app')).toBeVisible();
      await selectAdminSection(page, 'Products');
      await page.locator('tr[data-store-product-order-row]').filter({ hasText: 'Fronteras Poster (Big)' })
        .getByRole('button', { name: 'Edit', exact: true }).click();
      const editor = page.locator('[data-store-product-editor="fronteras-poster-big"]');
      await editor.locator('[data-store-product-field="name"]').fill('Saved draft still visible');
      calls.localCatalogReady = true;
      await editor.locator('[data-store-product-publish]').click();
      const status = page.locator('#admin-store-products-status');
      await expect(status).toContainText('Saved locally, but the Worker catalog could not be refreshed.');
      await expect(status).not.toContainText('are up to date');
      await expect(status.locator('progress')).toHaveCount(0);
      await expect(editor.locator('[data-store-product-field="name"]')).toHaveValue('Saved draft still visible');
      await expect(page.locator('#admin-store-products-refresh')).toBeEnabled();
      expect(calls.storeProducts).toHaveLength(failure === 'rebuild' ? 1 : 2);
    });
  }

  test('returns an expired authenticated session to the admin login', async ({ page }) => {
    const calls = await routeAdminWorker(page);
    await gotoDomReady(page, '/admin/?admin_login=expired-session-test');
    await expect(page.locator('#admin-app')).toBeVisible();

    calls.expireSession = true;
    await selectAdminSection(page, 'Orders');

    await expect(page.locator('#admin-auth-panel')).toBeVisible();
    await expect(page.locator('#admin-app')).toBeHidden();
    await expect(page.locator('#admin-auth-status')).toContainText('Your admin session expired. Sign in again.');
    await expect(page.locator('#admin-auth-status')).not.toContainText('Unauthorized');
    await expect(page.locator('#admin-email')).toBeFocused();
  });

  test('keeps the sold out edit visible when its saved deployment fails', async ({ page }) => {
    const calls = await routeAdminWorker(page);
    calls.storeDeploymentConclusion = 'failure';

    await gotoDomReady(page, '/admin/?admin_login=admin-token-product-sold-out-failure');
    await expect(page.locator('#admin-app')).toBeVisible();
    await selectAdminSection(page, 'Products');
    await expect.poll(() => calls.storeProducts.length).toBe(1);

    const productRow = page.locator('#admin-store-products-results tbody > tr[data-store-product-order-row]')
      .filter({ hasText: 'Fronteras Poster (Big)' });
    await productRow.getByRole('button', { name: 'Edit', exact: true }).click();
    const editor = page.locator('[data-store-product-editor="fronteras-poster-big"]');
    await editor.locator('[data-store-product-field="status"]').selectOption('sold_out');
    await editor.getByRole('button', { name: 'Mark sold out', exact: true }).click();

    const deploymentStatus = page.locator('#admin-store-products-status');
    await expect(deploymentStatus).toContainText(
      'Sold out status saved, but the deployment did not complete. The prior storefront availability may still be live.'
    );
    await expect(deploymentStatus.locator('progress')).toHaveCount(0);
    await expect(deploymentStatus.getByRole('link', { name: 'Open GitHub run' })).toHaveAttribute(
      'href',
      'https://github.com/dustwave/store/actions/runs/32859642847'
    );
    await expect(editor).toBeVisible();
    expect(calls.storeProducts).toHaveLength(1);
    expect(calls.storeProductEvents.slice(-2)).toEqual(['publish', 'deployment']);
  });

  test('keeps product help controls separated and makes archive publishing explicit', async ({ page }) => {
    const calls = await routeAdminWorker(page);
    await page.setViewportSize({ width: 1586, height: 900 });

    await gotoDomReady(page, '/admin/?admin_login=admin-token-product-archive');
    await expect(page.locator('#admin-app')).toBeVisible();
    await selectAdminSection(page, 'Products');
    await expect.poll(() => calls.storeProducts.length).toBe(1);

    const productRow = page.locator('#admin-store-products-results tbody > tr[data-store-product-order-row]')
      .filter({ hasText: 'Fronteras Poster (Big)' });
    await productRow.getByRole('button', { name: 'Edit', exact: true }).click();
    const editor = page.locator('[data-store-product-editor="fronteras-poster-big"]');
    await expect(editor).toBeVisible();

    expect(await editor.evaluate((root) => {
      const price = root.querySelector('[data-store-product-field-wrapper="price"]');
      const status = root.querySelector('[data-store-product-field-wrapper="status"]');
      const priceLabel = price?.querySelector('.admin-store-products__field-label');
      const priceHelp = price?.querySelector('.admin-settings__help-button');
      const statusLabel = status?.querySelector('.admin-store-products__field-label');
      if (!priceLabel || !priceHelp || !statusLabel) return false;
      return priceLabel.scrollWidth <= priceLabel.clientWidth + 1 &&
        priceHelp.getBoundingClientRect().right + 8 <= statusLabel.getBoundingClientRect().left;
    })).toBe(true);

    await editor.locator('[data-store-product-field="status"]').selectOption('archived');
    await expect(editor.getByText('Not archived yet - publish to save.', { exact: true })).toBeVisible();
    const archive = editor.getByRole('button', { name: 'Archive product', exact: true });
    await expect(archive).toBeVisible();
    await expect(archive).toBeEnabled();
    expect(await archive.evaluate((button) => {
      const rect = button.getBoundingClientRect();
      return rect.top >= 0 && rect.bottom <= window.innerHeight;
    })).toBe(true);

    calls.storeDeploymentDelayMs = 2000;
    await archive.click();
    await expect.poll(() => calls.storeProductPublishes.length).toBe(1);
    expect(calls.storeProductPublishes[0]).toMatchObject({
      intent: 'publish',
      productId: 'fronteras-poster-big',
      fields: { status: 'archived' }
    });
    const deploymentStatus = page.locator('#admin-store-products-status');
    await expect(deploymentStatus).toContainText('Archive saved. Waiting for the deployment to start');
    await expect(deploymentStatus.locator('progress')).toBeVisible();
    await expect(editor).toBeVisible();
    expect(calls.storeProducts).toHaveLength(1);
    await page.setViewportSize({ width: 390, height: 844 });
    await expectNoHorizontalOverflow(page);
    await expect(deploymentStatus.locator('.admin-store-products__deployment-step')).toHaveText([
      '✓ Saved',
      '● Deploying',
      '○ Deployed'
    ]);
    await expect.poll(() => calls.storeDeployments.length).toBe(1);
    await expect(deploymentStatus).toContainText('Archived and unavailable to shoppers. Deployment completed in 1m 19s.');
    await expect.poll(() => calls.storeProducts.length).toBe(2);
    expect(calls.storeProductEvents.slice(-3)).toEqual(['publish', 'deployment', 'products']);
    expect(calls.storeDeployments[0]).toMatchObject({
      commitSha: 'a'.repeat(40),
      requestedAt: calls.storeDeploymentRequestedAt,
      workflow: 'deploy.yml'
    });
  });

  test('pages matching orders independently of fulfillment rows and exports all filtered orders and attendees', async ({ page }) => {
    await routeAdminWorker(page);
    const ids = Array.from({ length: 127 }, (_, index) => 'order-' + String(index).padStart(3, '0'));
    const requests: [number, number][] = [];
    const filtered = (q: string | null) => q ? ids.slice(0, 38) : ids;
    await page.route(`${WORKER_BASE}/admin/store/orders?**`, route => {
      const params = new URL(route.request().url()).searchParams;
      const cursor = Number(params.get('cursor'));
      const limit = Number(params.get('limit'));
      requests.push([cursor, limit]);
      const matches = filtered(params.get('q'));
      const batch = matches.slice(cursor, cursor + limit);
      return route.fulfill({ headers: JSON_HEADERS, json: {
        orders: batch.map(orderToken => ({ orderToken, items: [] })),
        page: { nextCursor: cursor + limit < matches.length ? cursor + limit : null,
          matched: 2 * matches.length, matchedOrders: matches.length }
      } });
    });
    const csvRequests: Record<string, string>[] = [];
    await page.route(/\/admin\/store\/(orders|attendees)\.csv\?/, route => {
      const url = new URL(route.request().url());
      csvRequests.push(Object.fromEntries(url.searchParams));
      return route.fulfill({ headers: { ...JSON_HEADERS, 'content-type': 'text/csv' },
        body: ['order', ...filtered(url.searchParams.get('q'))].join('\n') });
    });
    await gotoDomReady(page, '/admin/?admin_login=orders-row-controls');
    await selectAdminSection(page, 'Orders');
    const control = page.locator('[data-table-rows="orders"]');
    const count = page.locator('[data-table-count="orders"]');
    const rows = page.locator('#admin-store-orders-results tbody tr');
    const more = page.locator('#admin-store-orders-next');
    await expect(count).toHaveText('1–25 of 127 orders');
    await control.getByRole('button', { name: '50' }).click();
    await expect(rows).toHaveCount(50);
    await more.click();
    await expect(count).toHaveText('1–100 of 127 orders');
    await more.click();
    await expect(rows).toHaveCount(127);
    await expect(more).toBeHidden();
    await control.getByRole('button', { name: 'All' }).click();
    await expect.poll(() => requests.slice(-2)).toEqual([[0, 100], [100, 100]]);
    await expect(count).toHaveAttribute('aria-busy', 'false');
    await expect(count).toHaveText('127 orders');
    await control.getByRole('button', { name: '100' }).click();
    await expect(rows).toHaveCount(100);
    await expect(more).toBeVisible();
    await control.getByRole('button', { name: '25' }).click();
    await page.locator('#admin-store-order-query').fill('ticket');
    await expect(count).toHaveText('1–25 of 38 orders');
    for (const button of ['orders', 'attendees']) {
      const [download] = await Promise.all([
        page.waitForEvent('download'), page.locator('#admin-store-' + button + '-export').click()
      ]);
      expect(csvRequests.at(-1)).toEqual({ q: 'ticket', status: 'confirmed' });
      const lines = fs.readFileSync((await download.path())!, 'utf8').trimEnd().split('\n');
      expect(lines).toHaveLength(39);
      expect(lines.at(-1)).toBe('order-037');
    }
    await more.click();
    await expect(count).toHaveText('38 orders');
    await expect(more).toBeHidden();
  });

  test('discards an unfinished All page when the order filters change', async ({ page }) => {
    await routeAdminWorker(page);
    let releasePage!: () => void;
    const paused = new Promise<void>(resolve => { releasePage = resolve; });
    let waiting = false;
    await page.route(`${WORKER_BASE}/admin/store/orders?**`, async route => {
      const params = new URL(route.request().url()).searchParams;
      const oldPage = Number(params.get('cursor')) > 0;
      if (oldPage) {
        waiting = true;
        await paused;
      }
      const filtered = params.get('q') === 'new';
      await route.fulfill({ headers: JSON_HEADERS, json: {
        orders: [{ orderToken: filtered ? 'new-match' : 'old-match', items: [] }],
        page: { matchedOrders: filtered ? 1 : 2, nextCursor: filtered || oldPage ? null : 1 }
      } });
    });
    await gotoDomReady(page, '/admin/?admin_login=orders-row-controls');
    await selectAdminSection(page, 'Orders');
    const results = page.locator('#admin-store-orders-results');
    await expect(results).toContainText('old-match');
    await page.getByRole('group', { name: 'Rows' }).getByRole('button', { name: 'All' }).click();
    await expect.poll(() => waiting).toBe(true);
    try {
      await page.locator('#admin-store-order-query').fill('new');
      await expect(results).toContainText('new-match');
    } finally {
      const finished = page.waitForResponse(response => new URL(response.url()).searchParams.get('cursor') === '1');
      releasePage();
      await finished;
    }
    await expect(results).not.toContainText('old-match');
    await expect(page.locator('[data-table-count="orders"]')).toHaveText('1 order');
  });

  test('keeps RSVP responses and actions inside the desktop orders table', async ({ page }) => {
    await routeAdminWorker(page);
    await page.setViewportSize({ width: 1366, height: 768 });

    await gotoDomReady(page, '/admin/?admin_login=admin-token-orders-desktop');
    await expect(page.locator('#admin-app')).toBeVisible();

    await selectAdminSection(page, 'Orders');
    const ordersResults = page.locator('#admin-store-orders-results');
    await expect(ordersResults).toContainText(DEMO_ORDER_TOKEN);

    const demoRow = ordersResults.locator('tbody tr').filter({ hasText: DEMO_ORDER_TOKEN });
    const actions = demoRow.locator('.admin-store-orders__actions');
    await expect(actions).toContainText('Registration responses');
    await expect(actions).toContainText('Casey Example');
    await expect(actions).toContainText('Kathleen Holscher');
    await expect.poll(() => actions.evaluate((cell: HTMLElement) => {
      const buttons = Array.from(cell.querySelectorAll('.btn')) as HTMLElement[];
      const root = cell.closest('#admin-store-orders-results') as HTMLElement | null;
      if (!buttons.length || !root) return false;
      const cellRect = cell.getBoundingClientRect();
      const rootRect = root.getBoundingClientRect();
      return (
        cell.scrollWidth <= cell.clientWidth + 2 &&
        buttons.every((button) => {
          const buttonRect = button.getBoundingClientRect();
          return button.scrollWidth <= button.clientWidth + 1 &&
            buttonRect.left >= cellRect.left - 1 &&
            buttonRect.right <= cellRect.right + 1;
        }) &&
        cellRect.right <= rootRect.right + 1
      );
    })).toBe(true);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2)).toBe(true);
    await expectNoAxeViolations(page, '#admin-store-orders-results');
  });

  test('builds RSVP questions without requiring admins to edit JSON', async ({ page }) => {
    const calls = await routeAdminWorker(page);

    await gotoDomReady(page, '/admin/?admin_login=admin-token-rsvp-builder');
    await expect(page.locator('#admin-app')).toBeVisible();
    await selectAdminSection(page, 'Products');

    const productsResults = page.locator('#admin-store-products-results');
    const rsvpProductRow = productsResults.locator('tbody > tr:not(.admin-store-products__editor-row)')
      .filter({ hasText: 'DUST WAVE Free RSVP' });
    await rsvpProductRow.getByRole('button', { name: 'Edit' }).click();

    const editor = page.locator(`[data-store-product-editor="${RSVP_ITEM_ID}"]`);
    const source = editor.locator('[data-store-product-field="rsvpQuestions"]');
    await expect(source).toBeHidden();
    const existingQuestion = editor.locator('[data-store-rsvp-question]').first();
    const existingQuestionLabel = existingQuestion.locator('[data-store-rsvp-question-field="label"]');
    const existingQuestionId = existingQuestion.locator('[data-store-rsvp-question-field="id"]');
    await expect(existingQuestionId).toHaveAttribute('readonly', '');
    await existingQuestionLabel.fill('Accessibility requests');
    await expect(existingQuestionId).toHaveValue('accessibility_needs');
    await existingQuestionLabel.fill('Accessibility needs or accommodations');

    await editor.getByRole('button', { name: 'Add question' }).click();
    await expect(editor.locator('[data-store-rsvp-question]')).toHaveCount(2);

    const question = editor.locator('[data-store-rsvp-question]').last();
    await expect(question.locator('[data-store-rsvp-question-field="label"]')).toHaveAttribute('required', '');
    await expect(question.locator('[data-store-rsvp-question-field="id"]')).toHaveAttribute('required', '');
    await expect(question.locator('[data-store-rsvp-question-field="id"]')).toHaveAttribute('readonly', '');
    await question.locator('[data-store-rsvp-question-field="label"]').fill('Age group');
    await expect(question.locator('[data-store-rsvp-question-field="id"]')).toHaveValue('age_group');
    await question.locator('[data-store-rsvp-question-field="type"]').selectOption('single_select');
    await question.locator('[data-store-rsvp-question-field="scope"]').selectOption('attendee');
    await question.locator('[data-store-rsvp-question-field="required"]').selectOption('true');
    await expect(question.locator('[data-store-rsvp-option]')).toHaveCount(2);

    const choices = question.locator('[data-store-rsvp-option]');
    await expect(choices.nth(0).locator('[data-store-rsvp-option-field="label"]')).toHaveAttribute('required', '');
    await expect(choices.nth(0).locator('[data-store-rsvp-option-field="value"]')).toHaveAttribute('required', '');
    await expect(choices.nth(0).locator('[data-store-rsvp-option-field="value"]')).toHaveAttribute('readonly', '');
    await choices.nth(0).locator('[data-store-rsvp-option-field="label"]').fill('Under 18');
    await expect(choices.nth(0).locator('[data-store-rsvp-option-field="value"]')).toHaveValue('under_18');
    await choices.nth(1).locator('[data-store-rsvp-option-field="label"]').fill('18 or older');
    await expect(choices.nth(1).locator('[data-store-rsvp-option-field="value"]')).toHaveValue('18_or_older');
    const describedControls = editor.locator([
      '[data-store-product-field-wrapper="rsvpQuestions"] [data-store-rsvp-question-field]',
      '[data-store-product-field-wrapper="rsvpQuestions"] [data-store-rsvp-option-field]'
    ].join(', '));
    await expect.poll(() => describedControls.evaluateAll((controls) => controls.every((control) => {
      const helpId = control.getAttribute('aria-describedby');
      const tooltip = helpId ? document.getElementById(helpId) : null;
      return Boolean(tooltip && tooltip.getAttribute('role') === 'tooltip' && tooltip.textContent?.trim());
    }))).toBe(true);
    await expect(editor.locator('.admin-store-products__rsvp-builder-title .admin-settings__help-button')).toBeVisible();
    await expect(question.locator('.admin-store-products__rsvp-choices-title .admin-settings__help-button')).toBeVisible();
    await expectNoAxeViolations(page, '[data-store-product-field-wrapper="rsvpQuestions"]');

    await editor.getByRole('button', { name: 'Publish changes' }).click();
    await expect.poll(() => calls.storeProductPublishes.length).toBe(1);
    const publishedQuestions = JSON.parse(calls.storeProductPublishes[0].fields.rsvpQuestions);
    expect(publishedQuestions).toEqual([
      expect.objectContaining({
        id: 'accessibility_needs',
        label: 'Accessibility needs or accommodations',
        type: 'textarea',
        scope: 'party',
        required: false,
        maxLength: 500
      }),
      {
        id: 'age_group',
        label: 'Age group',
        type: 'single_select',
        scope: 'attendee',
        required: true,
        options: [
          { value: 'under_18', label: 'Under 18' },
          { value: '18_or_older', label: '18 or older' }
        ]
      }
    ]);
  });

  test('shows the user validation reason and retains edits after a rejected save', async ({ page }) => {
    await routeAdminWorker(page);
    await page.route('**/admin/users', route => route.fulfill({
      status: 422, headers: JSON_HEADERS,
      body: JSON.stringify({ valid: false, errors: ['Limited admin needs at least one access area.'] })
    }));
    await gotoDomReady(page, '/admin/?admin_login=user-validation-token');
    await expect(page.locator('#admin-app')).toBeVisible();
    await selectAdminSection(page, 'Settings');
    await selectSettingsSection(page, 'Users');
    const editor = page.locator('[data-settings-path="admin.users"]');
    await editor.getByRole('button', { name: 'Add user' }).click();
    const user = editor.locator('[data-admin-user-card]').first();
    await user.locator('[data-admin-user-field="name"]').fill('New operator');
    await user.locator('[data-admin-user-field="email"]').fill(NEW_ADMIN_EMAIL);
    await editor.getByRole('button', { name: 'Save users' }).click();
    await expect(editor.locator('[data-admin-users-status]')).toHaveText('Limited admin needs at least one access area.');
    await expect(user.locator('[data-admin-user-field="email"]')).toHaveValue(NEW_ADMIN_EMAIL);
    await expect(editor.getByRole('button', { name: 'Save users' })).toBeEnabled();
  });

  test('loads the Spanish admin route and keeps limited admins in Store-only areas', async ({ page }) => {
    const calls = await routeAdminWorker(page, { role: 'limited_admin' });

    await gotoDomReady(page, '/es/admin/?admin_login=creator-token');
    await expect(page.locator('html')).toHaveAttribute('lang', 'es');
    await expect(page.locator('#admin-app')).toBeVisible();
	    await expect(page.locator('#admin-session-summary')).toContainText(LIMITED_ADMIN_EMAIL);
	    await expect(page.locator('#admin-tab-settings')).toBeHidden();
	    await expect(page.locator('#admin-tab-addons')).toHaveCount(0);
    await expect(page.locator('#admin-tab-store-orders')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#admin-panel-store-orders')).toBeVisible();
    await expect(page.getByRole('group', { name: 'Filas' }).getByRole('button', { name: 'Todas' })).toBeVisible();
    await expect(page.locator('[data-table-count="orders"]')).toHaveText(/\d+ pedidos/);
    await expect(page.locator('#admin-tab-store-analytics')).toBeVisible();
	    await expect(page.locator('#admin-tab-store-marketing')).toBeVisible();
	    await expect(page.locator('#admin-tab-store-products')).toBeVisible();
	    await expect(page.locator('#admin-tab-store-downloads')).toBeVisible();
	    await expect(page.locator('#admin-tab-inventory')).toHaveCount(0);
    await expect.poll(() => calls.storeOrders.length).toBe(1);
    await expect(page.locator('#admin-store-orders-results')).toContainText(TICKET_ORDER_TOKEN);
  });

  test('restores the last admin tab and settings section after an authenticated reload', async ({ page }) => {
    await routeAdminWorker(page);
    const reloadAdmin = async (path: string) => {
      await gotoDomReady(page, path, { waitUntil: 'domcontentloaded' });
      await expect(page.locator('#admin-app')).toBeVisible();
    };

    await reloadAdmin('/admin/?admin_login=persist-token-orders');
    await selectAdminSection(page, 'Orders');
    await expect(page.locator('#admin-panel-store-orders')).toBeVisible();
    const fiftyRows = page.getByRole('group', { name: 'Rows' }).getByRole('button', { name: '50' });
    await fiftyRows.click();
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('store-admin-dashboard-state:v1') || '{}').tab)).toBe('store-orders');

    await reloadAdmin('/admin/?admin_login=persist-token-orders-refresh');
    await expect(fiftyRows).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#admin-tab-store-orders')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#admin-panel-store-orders')).toBeVisible();

    await selectAdminSection(page, 'Settings');
    await selectSettingsSection(page, 'Shipping');
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('store-admin-dashboard-state:v1') || '{}'))).toMatchObject({
      tab: 'settings',
      settingsSection: expect.any(Number)
    });

    await reloadAdmin('/admin/?admin_login=persist-token-settings-refresh');
    await expect(page.locator('#admin-tab-settings')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#admin-settings-section-tabs [data-settings-section-label="Shipping"]')).toHaveAttribute('aria-selected', 'true');

    await reloadAdmin('/admin/?admin_login=persist-token-products&tab=store-products');
    await expect(page.locator('#admin-tab-store-products')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#admin-panel-store-products')).toBeVisible();
  });

  test('keeps Spanish admin tabs compact on tablet viewports', async ({ page }) => {
    const calls = await routeAdminWorker(page);
    await page.setViewportSize({ width: 912, height: 1368 });

    await gotoDomReady(page, '/es/admin/?admin_login=admin-token-es-tablet');
    await expect(page.locator('#admin-app')).toBeVisible();
    expect(calls.summary).toHaveLength(0);
    await expect.poll(() => calls.settings.length).toBeGreaterThan(0);
    await expect(calls.settings[0].params).toMatchObject({ preferredLang: 'es' });

    await selectSettingsSection(page, 'Marca y SEO');
    await expect(page.locator('[data-settings-row-label="Imagen social predeterminada"]')).toBeVisible();
    await expect(page.locator('[data-settings-row-label="Pais de politica de devoluciones"]')).toBeVisible();
    await expect(page.locator('[data-settings-path="seo.merchant_return_policy.return_policy_category"] option')).toHaveText([
      'Ventana de devolucion finita',
      'No se permiten devoluciones'
    ]);
    await expect(page.getByRole('button', { name: 'Acerca de Pais de politica de devoluciones' })).toBeVisible();

    await selectSettingsSection(page, 'Sesiones de administración');
    await expect.poll(() => calls.adminSessions.length).toBe(1);
    await expect(page.locator('[data-admin-session-results]')).toContainText('Sesiones activas: 1.');
    await expect(page.getByRole('button', { name: 'Revocar' })).toBeVisible();

    await selectSettingsSection(page, 'Registro de auditoría');
    await expect.poll(() => calls.auditSearch.length).toBe(1);
    await expect(page.locator('[data-table-count="audit"]')).toHaveText('1 evento coincidente. Se excluyen las cargas sensibles de los eventos.');
    await expect(page.getByRole('button', { name: 'Aplicar filtros' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Exportar CSV filtrado' })).toBeVisible();

    await selectAdminSection(page, 'Productos');
    await expect.poll(() => calls.storeProducts.length).toBe(1);
    await expect(page.getByRole('button', { name: 'Actualizar inventario' })).toBeVisible();
    await expect(page.locator('#admin-store-products-results')).toContainText('Disponible 12');

    const tabs = page.locator('[data-admin-tabs] > .admin-tabs__list');
    await expect(tabs).toBeVisible();
    await expect.poll(() => tabs.evaluate((element: HTMLElement) => {
      return element.scrollWidth <= element.clientWidth + 1;
    })).toBe(true);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2)).toBe(true);
    await expect(page.locator('#admin-tab-settings')).toHaveAttribute('aria-label', 'Configuración');
    await expect(page.locator('#admin-tab-campaigns')).toHaveCount(0);
	    const expectedCompactLabels = [
	      ['#admin-tab-settings', 'Config.'],
	      ['#admin-tab-store-products', 'Productos'],
	      ['#admin-tab-store-downloads', 'Descargas'],
	      ['#admin-tab-store-orders', 'Pedidos'],
	      ['#admin-tab-store-licenses', 'Licencias'],
	      ['#admin-tab-store-analytics', 'Datos'],
	      ['#admin-tab-store-marketing', 'Mktg']
	    ];
    for (const [selector, label] of expectedCompactLabels) {
      await expect.poll(() => page.locator(selector).evaluate((element: HTMLElement) => {
        return window.getComputedStyle(element, '::after').content.replace(/^"|"$/g, '');
      })).toBe(label);
    }
  });

  test('keeps Store products admin usable on mobile viewports', async ({ page }) => {
    const calls = await routeAdminWorker(page);
    await page.setViewportSize({ width: 390, height: 844 });

    await gotoDomReady(page, '/admin/?admin_login=admin-token-products-mobile');
    await expect(page.locator('#admin-app')).toBeVisible();
    expect(calls.summary).toHaveLength(0);

    await selectAdminSection(page, 'Products');
    await expect.poll(() => calls.storeProducts.length).toBe(1);
    const productsResults = page.locator('#admin-store-products-results');
    await expect(productsResults).toContainText('Fronteras Poster (Big)');
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2)).toBe(true);
    await expect.poll(() => productsResults.locator('.admin-store-products__table').evaluate((table: HTMLElement) => {
      return getComputedStyle(table).display === 'block' && table.scrollWidth <= table.clientWidth + 2;
    })).toBe(true);
    await expect.poll(() => productsResults.locator('.admin-store-products__table thead').evaluate((thead: HTMLElement) => {
      return getComputedStyle(thead).display;
    })).toBe('none');

    const productListRows = productsResults.locator('tbody > tr[data-store-product-order-row]');
    await expect(productListRows).toHaveCount(4);
    await expect.poll(() => productListRows.first().evaluate((row: HTMLElement) => {
      return getComputedStyle(row).display === 'grid' && row.getBoundingClientRect().right <= window.innerWidth + 1;
    })).toBe(true);
    await expect.poll(() => productsResults.locator('[data-store-products-bulk-status]').evaluate((select: HTMLSelectElement) => {
      const styles = getComputedStyle(select);
      return styles.appearance === 'none' && styles.backgroundImage !== 'none' && select.getBoundingClientRect().right <= window.innerWidth + 1;
    })).toBe(true);

    const ticketProductRow = productListRows.filter({ hasText: 'DUST WAVE Event Ticket' });
    await ticketProductRow.getByRole('button', { name: 'Edit' }).click();
    const ticketEditor = page.locator('[data-store-product-editor="ticket-1"]');
    await expect(ticketEditor).toBeVisible();
    await expect(ticketEditor.locator('[data-store-product-field="eventAddress"]')).toHaveJSProperty('tagName', 'TEXTAREA');
    await expect(ticketEditor.locator('[data-store-product-field="eventAddress"]')).toHaveValue('3405 Central Ave NE\nAlbuquerque, NM 87106');
    expect(await ticketEditor.locator('.admin-store-products__event-address-control').evaluate((controls) => {
      const address = controls.querySelector('textarea');
      const button = controls.querySelector('button');
      if (!(address instanceof HTMLElement) || !(button instanceof HTMLElement)) return false;
      const addressRect = address.getBoundingClientRect();
      const buttonRect = button.getBoundingClientRect();
      return buttonRect.top >= addressRect.bottom && buttonRect.right <= window.innerWidth + 1;
    })).toBe(true);
    await expect(ticketEditor.locator('[data-store-product-variants]')).toBeVisible();
    const variantsTable = ticketEditor.locator('.admin-store-products__variants-table');
    await expect.poll(() => variantsTable.evaluate((table: HTMLElement) => {
      return getComputedStyle(table).display === 'block' && table.scrollWidth <= table.clientWidth + 2;
    })).toBe(true);
    await expect.poll(() => variantsTable.locator('thead').evaluate((thead: HTMLElement) => {
      return getComputedStyle(thead).display;
    })).toBe('none');
    await expect.poll(() => variantsTable.locator('tbody > tr').first().evaluate((row: HTMLElement) => {
      return row.getBoundingClientRect().right <= window.innerWidth + 1;
    })).toBe(true);
    await expect.poll(() => variantsTable.locator('tbody > tr').first().evaluate((row: HTMLElement) => {
      return Array.from(row.querySelectorAll('td')).map((cell) => (cell as HTMLElement).dataset.label || '');
    })).toEqual(['Label', 'ID', 'SKU', 'File', 'Price (USD)', 'Inventory', 'Status', 'Actions']);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2)).toBe(true);
    await expect.poll(() => ticketEditor.locator('select[data-store-product-field="taxCategory"]').evaluate((select: HTMLSelectElement) => {
      const styles = getComputedStyle(select);
      return styles.appearance === 'none' && styles.backgroundImage !== 'none' && select.getBoundingClientRect().right <= window.innerWidth + 1;
    })).toBe(true);
    await ticketEditor.getByRole('button', { name: 'Cancel', exact: true }).click();
    calls.storeDeploymentOverride = { status: 'queued', conclusion: null };
    await page.locator('[data-store-product-select="fronteras-poster-big"]').check();
    await page.locator('[data-store-products-bulk-status]').selectOption('draft');
    await page.locator('[data-store-products-bulk-apply]').click();
    const bulkStatus = page.locator('#admin-store-products-status');
    await expect(bulkStatus).toContainText('Deployment queued');
    await expect(bulkStatus.getByRole('link', { name: 'Open GitHub run' })).toBeVisible();
    expect(await bulkStatus.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
    await expectNoHorizontalOverflow(page);
  });

  test('keeps Store orders admin rows usable on mobile viewports', async ({ page }) => {
    const calls = await routeAdminWorker(page);
    await page.setViewportSize({ width: 390, height: 844 });

    await gotoDomReady(page, '/admin/?admin_login=admin-token-orders-mobile');
    await expect(page.locator('#admin-app')).toBeVisible();
    expect(calls.summary).toHaveLength(0);

    await selectAdminSection(page, 'Orders');
    await expect.poll(() => calls.storeOrders.length).toBeGreaterThanOrEqual(1);
    await expect.poll(() => page.locator('.admin-store-orders__export-group').evaluate((group: HTMLElement) => {
      const buttons = Array.from(group.querySelectorAll<HTMLElement>('.admin-store-orders__export'));
      return buttons.length === 2 &&
        Math.abs(buttons[0].getBoundingClientRect().top - buttons[1].getBoundingClientRect().top) <= 1 &&
        buttons.every((button) => button.getBoundingClientRect().right <= window.innerWidth + 1);
    })).toBe(true);
    const ordersResults = page.locator('#admin-store-orders-results');
    await expect(ordersResults).toContainText(TICKET_ORDER_TOKEN);
    await expect(ordersResults).toContainText('Fronteras Download');
    await expect(page.locator('#admin-store-orders-attendance')).toContainText('Attendance');
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2)).toBe(true);

    const importControls = page.locator('#admin-store-orders-snipcart-file').locator('..');
    await expect.poll(() => importControls.evaluate((controls: HTMLElement) => {
      const chooseButton = controls.querySelector<HTMLElement>('.admin-store-orders__file-button');
      const filename = controls.querySelector<HTMLElement>('.admin-store-orders__file-name');
      const importButton = controls.querySelector<HTMLElement>('#admin-store-orders-snipcart-import');
      if (!chooseButton || !filename || !importButton) return false;
      const chooseBounds = chooseButton.getBoundingClientRect();
      const filenameBounds = filename.getBoundingClientRect();
      const importBounds = importButton.getBoundingClientRect();
      return Math.abs(chooseBounds.top - importBounds.top) <= 1 &&
        chooseBounds.right <= importBounds.left &&
        filenameBounds.top >= Math.max(chooseBounds.bottom, importBounds.bottom) &&
        filenameBounds.left <= chooseBounds.left + 1 &&
        filenameBounds.right >= importBounds.right - 1 &&
        chooseButton.scrollWidth <= chooseButton.clientWidth + 1 &&
        importButton.scrollWidth <= importButton.clientWidth + 1;
    })).toBe(true);

    await expect.poll(() => ordersResults.locator('.admin-store-orders__table').evaluate((table: HTMLElement) => {
      return getComputedStyle(table).display === 'block' && table.scrollWidth <= table.clientWidth + 2;
    })).toBe(true);
    await expect.poll(() => ordersResults.locator('.admin-store-orders__table thead').evaluate((thead: HTMLElement) => {
      return getComputedStyle(thead).display;
    })).toBe('none');

    const orderRows = ordersResults.locator('tbody > tr');
    await expect(orderRows).toHaveCount(3);
    await expect.poll(() => orderRows.first().evaluate((row: HTMLElement) => {
      return getComputedStyle(row).display === 'grid' && row.getBoundingClientRect().right <= window.innerWidth + 1;
    })).toBe(true);
    await expect.poll(() => orderRows.first().evaluate((row: HTMLElement) => {
      return Array.from(row.querySelectorAll('td')).map((cell) => (cell as HTMLElement).dataset.label || '');
    })).toEqual(['Order', 'Customer', 'Item', 'Status', 'Total', 'Actions']);
    const demoMobileRow = orderRows.filter({ hasText: DEMO_ORDER_TOKEN });
    await expect.poll(() => demoMobileRow.locator('.admin-store-orders__actions .btn').evaluateAll((buttons: HTMLElement[]) => {
      return buttons.every((button) => {
        var style = getComputedStyle(button);
        return style.whiteSpace === 'nowrap' && button.scrollWidth <= button.clientWidth + 1;
      });
    })).toBe(true);

    const attendance = page.locator('#admin-store-orders-attendance');
    await expect.poll(() => attendance.locator('.admin-store-orders__attendance-header').evaluate((header: HTMLElement) => {
      const title = header.querySelector<HTMLElement>('.admin-store-orders__attendance-title');
      const summary = header.querySelector<HTMLElement>('.admin-store-orders__attendance-summary');
      if (!title || !summary) return false;
      const titleBounds = title.getBoundingClientRect();
      const summaryBounds = summary.getBoundingClientRect();
      return title.scrollWidth <= title.clientWidth + 1 &&
        summary.scrollWidth <= summary.clientWidth + 1 &&
        titleBounds.bottom <= summaryBounds.top + 1;
    })).toBe(true);
    await expect.poll(() => attendance.locator('.admin-store-orders__attendance-table').evaluate((table: HTMLElement) => {
      return getComputedStyle(table).display === 'block' && table.scrollWidth <= table.clientWidth + 2;
    })).toBe(true);
    await expect.poll(() => attendance.locator('.admin-store-orders__attendance-table thead').evaluate((thead: HTMLElement) => {
      return getComputedStyle(thead).display;
    })).toBe('none');
    await expect.poll(() => attendance.locator('tbody > tr').first().evaluate((row: HTMLElement) => {
      return Array.from(row.querySelectorAll('td')).map((cell) => (cell as HTMLElement).dataset.label || '');
    })).toEqual(['Event', 'Venue', 'Orders', 'Checked in', 'Rate']);
    await expect.poll(() => attendance.locator('tbody > tr').first().locator('td:has(.admin-store-orders__meta)').evaluateAll((cells: HTMLElement[]) => cells.every((cell) => {
      const metadata = cell.querySelector<HTMLElement>('.admin-store-orders__meta');
      const tracks = getComputedStyle(cell).gridTemplateColumns.match(/[\d.]+px/g) || [];
      const valueTrackWidth = Number.parseFloat(tracks.at(-1) || '0');
      const bounds = cell.getBoundingClientRect();
      return Boolean(metadata) &&
        metadata.getBoundingClientRect().left >= bounds.left + (bounds.width * 0.25) &&
        valueTrackWidth >= bounds.width * 0.35;
    }))).toBe(true);

    const ticketRow = ordersResults.locator('tbody > tr').filter({ hasText: TICKET_ORDER_TOKEN });
    await ticketRow.getByRole('button', { name: 'Check in' }).click();
    await expect.poll(() => calls.storeOrderCheckIns.length).toBe(1);
    await expect(page.locator('#admin-store-orders-status')).toContainText('Check-in saved.');
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2)).toBe(true);
  });

  test('keeps Store downloads admin usable on mobile viewports', async ({ page }) => {
    const calls = await routeAdminWorker(page);
    await page.setViewportSize({ width: 390, height: 844 });
    page.on('dialog', async (dialog) => {
      await dialog.accept();
    });

    await gotoDomReady(page, '/admin/?admin_login=admin-token-downloads-mobile');
    await expect(page.locator('#admin-app')).toBeVisible();
    expect(calls.summary).toHaveLength(0);

    await selectAdminSection(page, 'Downloads');
    await expect.poll(() => calls.storeDownloads.length).toBe(1);
    const downloadsResults = page.locator('#admin-store-downloads-results');
    await expect(downloadsResults).toContainText('fronteras-download.pdf');
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2)).toBe(true);
    await expect.poll(() => downloadsResults.locator('.admin-store-downloads__table').evaluate((table: HTMLElement) => {
      return getComputedStyle(table).display === 'block' && table.scrollWidth <= table.clientWidth + 2;
    })).toBe(true);
    await expect.poll(() => downloadsResults.locator('.admin-store-downloads__table thead').evaluate((thead: HTMLElement) => {
      return getComputedStyle(thead).display;
    })).toBe('none');

    const downloadRows = downloadsResults.locator('tbody > tr');
    await expect(downloadRows).toHaveCount(1);
    await expect.poll(() => downloadRows.first().evaluate((row: HTMLElement) => {
      return getComputedStyle(row).display === 'grid' && row.getBoundingClientRect().right <= window.innerWidth + 1;
    })).toBe(true);
    await expect.poll(() => downloadRows.first().evaluate((row: HTMLElement) => {
      return Array.from(row.querySelectorAll('td')).map((cell) => (cell as HTMLElement).dataset.label || '');
    })).toEqual(['File', 'Status', 'Attached to', 'Uploaded', 'Actions']);
    await expect(downloadRows.first().getByRole('button', { name: 'Replace', exact: true })).toBeVisible();
    await expect(downloadRows.first().getByRole('button', { name: 'Delete fronteras-download.pdf' })).toBeVisible();
    await expect.poll(() => downloadsResults.locator('[data-store-download-upload="true"]').evaluate((input: HTMLInputElement) => {
      return input.getBoundingClientRect().right <= window.innerWidth + 1 && getComputedStyle(input).width !== 'auto';
    })).toBe(true);
    const createDownloadForm = page.locator('[data-store-download-create]');
    await createDownloadForm.getByRole('button', { name: 'About File' }).hover();
    const downloadFileTooltipBounds = await createDownloadForm.locator('.admin-settings__help-tooltip').evaluate((tooltip: HTMLElement) => {
      const rect = tooltip.getBoundingClientRect();
      const styles = getComputedStyle(tooltip);
      return {
        bottom: Math.ceil(rect.bottom),
        display: styles.display,
        left: Math.floor(rect.left),
        position: styles.position,
        right: Math.ceil(rect.right),
        top: Math.floor(rect.top),
        viewportHeight: window.innerHeight,
        viewportWidth: window.innerWidth
      };
    });
    expect(downloadFileTooltipBounds.display).toBe('block');
    expect(downloadFileTooltipBounds.position).toBe('fixed');
    expect(downloadFileTooltipBounds.left).toBeGreaterThanOrEqual(0);
    expect(downloadFileTooltipBounds.right).toBeLessThanOrEqual(downloadFileTooltipBounds.viewportWidth);
    expect(downloadFileTooltipBounds.top).toBeGreaterThanOrEqual(0);
    expect(downloadFileTooltipBounds.bottom).toBeLessThanOrEqual(downloadFileTooltipBounds.viewportHeight);
    await downloadRows.first().getByRole('button', { name: 'Delete fronteras-download.pdf' }).click();
    await expect.poll(() => calls.storeDownloadDeletes.length).toBe(1);
    expect(calls.storeDownloadDeletes[0]).toMatchObject({
      fileKey: DIGITAL_ITEM_ID,
      filename: 'fronteras-download.pdf'
    });
    await expect(page.locator('#admin-store-downloads-status')).toContainText('fronteras-download.pdf deleted.');

    await downloadsResults.locator('[data-store-download-upload="true"]').setInputFiles({
      name: 'fronteras-download-mobile.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n% Store mobile download\n')
    });
    await expect.poll(() => calls.storeDownloadCreates.length).toBe(1);
    await expect(page.locator('#admin-store-downloads-status')).toContainText('fronteras-download-mobile.pdf uploaded.');
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2)).toBe(true);
  });

  test('keeps Store admin release surfaces usable with 200% text scaling', async ({ page }) => {
    const calls = await routeAdminWorker(page);
    await page.setViewportSize({ width: 1280, height: 900 });

    await gotoDomReady(page, '/admin/?admin_login=admin-token-text-scale');
    await expect(page.locator('#admin-app')).toBeVisible();
    await applyTextScale(page);
    expect(calls.summary).toHaveLength(0);
    await expectNoHorizontalOverflow(page);

    await selectAdminSection(page, 'Products');
    await expect.poll(() => calls.storeProducts.length).toBe(1);
    await expect(page.locator('#admin-store-products-results')).toContainText('Fronteras Poster (Big)');
    await expectNoHorizontalOverflow(page);

    await selectAdminSection(page, 'Orders');
    await expect.poll(() => calls.storeOrders.length).toBeGreaterThanOrEqual(1);
    await expect(page.locator('#admin-store-orders-results')).toContainText(TICKET_ORDER_TOKEN);
    await expectNoHorizontalOverflow(page);

    await selectAdminSection(page, 'Downloads');
    await expect.poll(() => calls.storeDownloads.length).toBe(1);
    await expect(page.locator('#admin-store-downloads-results')).toContainText('fronteras-download.pdf');
    await expectNoHorizontalOverflow(page);

    await selectAdminSection(page, 'Marketing');
    await expect(page.locator('#admin-store-marketing-builder')).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });
});
