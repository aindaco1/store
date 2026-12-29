import { campaignChannel } from '../../shared/dust-wave-platform/packages/worker-core/src/campaign-channel.js';
import { escapeIcsText, foldIcsLine } from '../../shared/dust-wave-platform/packages/worker-core/src/icalendar.js';
import { base64Encode } from '../../shared/dust-wave-platform/packages/worker-core/src/crypto.js';
import { sourceCommand, sourceCheckpointEnv, withStoreSource } from './software-source.js';
import { recoveryMode, softwareCaptureCredential } from './software-backup.js';
import { callSoftwareBilling, softwareBillingWatchdog } from './software-billing.js';
import { authorityAdministration } from './software-administration.js';
import { licensingRequest } from './software-service.js';
import { hasSoftware, softwareOrderSnapshot } from './software-offers.js';
import { softwareStripe, objectId as softwareStripeId } from './software-stripe.js';
import { callComplimentaryLicenses, softwareLicensingEnabled } from './software-licenses.js';
import { normalizeProductReportEmails, productReportRecipients, processProductReports } from './product-reports.js';
import { PAY_WHAT_YOU_WANT, normalizeProductPricing } from './product-pricing.js';
/**
 * Store Worker
 *
 * Routes:
 *   GET  /api/store/inventory   - Read the public confirmed-inventory projection
 *   POST /api/cart/validate      - Validate a first-party Store cart
 *   POST /api/checkout/intent    - Create a Store Stripe Checkout intent
 *   GET  /api/orders/:token      - Read Store order details
 *   POST /api/orders/lookup      - Send a customer Store order lookup link
 *   GET  /api/orders/lookup      - Consume a one-time Store order lookup link
 *   POST /shipping/quote         - Quote Store shipping
 *   POST /tax/quote              - Quote Store tax
 *   GET  /abandoned-cart/unsubscribe - Suppress Store checkout reminder emails
 *   GET  /event-followup/unsubscribe - Suppress optional Store promotional emails
 *   POST /event-followup/unsubscribe - One-click suppress optional Store promotional emails
 *   GET  /abandoned-cart/resume  - Restore a signed Store checkout reminder snapshot
 *   POST /webhooks/stripe        - Handle Stripe webhooks
 *   POST /webhooks/resend        - Handle signed Resend delivery events
 *   GET  /admin/session          - Read current browser admin session
 *   GET  /admin/sessions         - Review active and recent admin sessions
 *   POST /admin/sessions/revoke  - Revoke an active admin session
 *   GET  /admin/dashboard/summary - Read Store admin summary
 *   GET  /admin/audit            - Search recent redacted admin audit events
 *   GET  /admin/audit.csv        - Download recent admin mutation audit CSV
 *   GET  /admin/settings         - Read Store settings/config snapshot
 *   POST /admin/settings/preview - Validate admin settings changes
 *   POST /admin/settings/publish - Publish admin settings changes
 *   GET  /admin/store/health     - Read Store launch readiness checks
 *   GET  /admin/plan-usage       - Read provider quota and plan usage
 *   GET  /admin/store/analytics  - Read Store order analytics
 *   GET  /admin/store/marketing/abandoned-checkout/health - Read checkout reminder health
 *   POST /admin/store/marketing/abandoned-checkout/suppression - Suppress checkout reminders
 *   GET  /admin/store/marketing/event-followup/products - List event products available for settings preview
 *   POST /admin/store/marketing/event-followup/preview - Preview an event follow-up from draft settings
 *   GET  /admin/store/orders     - Read Store order fulfillment rows
 *   GET  /admin/store/orders/download-abuse - Read aggregate signed-download abuse diagnostics
 *   GET  /admin/store/orders.csv - Download Store order fulfillment CSV
 *   GET  /admin/store/attendees.csv - Download Store ticket/RSVP attendee CSV
 *   GET  /admin/store/reconciliation.csv - Download Store order reconciliation CSV
 *   POST /admin/store/reconciliation/run - Run bounded read-only Stripe reconciliation
 *   POST /admin/store/orders/import-snipcart - Import legacy Snipcart orders into production
 *   POST /admin/store/orders/download-access - Revoke or refresh Store digital download access
 *   POST /admin/store/orders/check-in - Mark Store ticket/RSVP check-in state
 *   GET  /admin/store/products   - Read Store catalog products and variants
 *   GET  /admin/store/products/media - Browse repository-backed Store product/default/add-on media
 *   POST /admin/store/products/media/optimize - Dispatch changed/all repository media repair
 *   GET  /admin/store/products/address-lookup - Look up a public event address
 *   POST /admin/store/products/preview - Render a Store product editor preview
 *   POST /admin/store/products/publish - Publish Store product catalog edits
 *   POST /admin/store/products/bulk-publish - Publish bulk Store product catalog edits
 *   POST /admin/store/products/order - Publish Store product display order
 *   GET  /admin/store/deployments/status - Track the GitHub deployment for a catalog commit
 *   GET  /admin/store/coupons   - Read Store coupon codes
 *   POST /admin/store/coupons   - Create or update Store coupon codes
 *   POST /admin/store/coupons/delete - Delete Store coupon codes
 *   GET  /admin/store/downloads  - Verify Store digital download readiness
 *   POST /admin/store/downloads/upload - Upload or replace Store download R2 objects
 *   POST /admin/store/downloads/create - Upload a Store download library file
 *   POST /admin/store/downloads/delete - Delete a Store download library file
 *   GET  /admin/store/inventory  - Read Store catalog inventory
 *   POST /admin/store/inventory  - Override or reset Store inventory baselines
 *   POST /admin/store/recovery/inventory-reconciliation - Run reviewed inventory recovery
 *   GET  /admin/add-ons/inventory - Read platform add-on inventory
 *   POST /admin/add-ons/inventory - Override or reset platform add-on inventory
 *   POST /admin/rebuild          - Trigger GitHub Pages rebuild
 *   GET  /admin/cron/status      - Check cron heartbeat status
 */

import { buildStoreEventFollowupEmailMessage, sendAdminUserCreatedEmail, sendStoreAbandonedCartEmail, sendStoreEventFollowupEmail, sendStoreEventReminderEmail, sendStoreOrderAdminNotificationEmail, sendStoreOrderEmail, sendStoreOrderLookupEmail } from './email.js';
import { emailOutboxEnabled, enqueueEmailOutbox, isEmailOutboxRecipientSuppressed, processEmailOutbox, processResendWebhook, suppressPromotionalEmail, verifyResendWebhook } from './email-outbox.js';
import { CHECKOUT_ATTEMPT_PATTERN } from './checkout-policy.js';
import {
  cardStatementFields, cardStatementSettings, guaranteedLength, normalizeCardSuffix, readCardPrefix
} from '../../shared/dust-wave-platform/packages/worker-core/src/card-statement.js';
import { verifyStripeSignature, DEFAULT_STRIPE_API_VERSION } from './stripe.js';
import { createStoreStripeClient, recordStripeProcessorEvent, storeReconciliationBreak } from './payment-integrity.js';
import { reconcileIndexedStorePayments, STORE_PAYMENT_RECONCILIATION_STATE_KEY } from './store-payment-reconciliation.js';
import { getAddOns, getAddOnInventorySnapshot, mutateAddOnInventoryOverride } from './add-ons.js';
import { getStoreCatalogSnapshot, normalizeStoreCatalogSnapshot, validateStoreOrderDraft } from './catalog.js';
import { applyStoreCouponCode, getValidationTaxableSubtotalCents, loadStoreCoupons, saveStoreCoupons, upsertStoreCoupon } from './coupons.js';
import { isStoreOrderFulfillmentReady, buildStoreOrderDraft, getStoreOrderStorageKey, hashStoreOrderDraft, STORE_ORDER_DRAFT_TTL_SECONDS, STORE_ORDER_DRAFT_VERSION, STORE_ORDER_STATUS_CONFIRMED, STORE_ORDER_STATUS_DRAFT, STORE_ORDER_STATUS_PAYMENT_FAILED, STORE_ORDER_STATUS_PAYMENT_PENDING } from './orders.js';
import { normalizeEventRegistrationConfig, normalizeStoredEventRegistration } from './event-registration.js';
import { getGitHubTextFile, getGitHubWorkflowRun, listGitHubDirectory, putGitHubBase64File, putGitHubTextFile, putGitHubTextFiles, triggerMediaOptimization, triggerSiteRebuild } from './github.js';
import { MEDIA_MANIFEST_PATH, classifyMediaPath, mediaPathLabel, mediaPlacementBudget, normalizeMediaManifest } from './media-catalog.js';
import { getScopedConsole } from './logger.js';
import { getStoreTranslator, normalizeStoreLang } from './i18n.js';
import { isValidSlug, isValidEmail, isValidAmount, SECURITY_HEADERS, getAllowedOrigin } from './validation.js';
import { verifyTurnstile } from './turnstile.js';
import {
  DEFAULT_SITE_BASE,
  getCheckoutProvider,
  getCheckoutUiMode,
  getSiteBase,
  getWorkerBase,
} from './provider-config.js';
import { normalizeShippingDestination, quoteStoreShipment } from './shipping.js';
import { normalizeTaxDestination, quoteTax } from './tax.js';
import { checkAddressConsistency } from './address-consistency.js';
import { parseSnipcartOrdersCsv, SNIPCART_IMPORT_MAX_CSV_BYTES } from './snipcart-import.js';
import {
  ADMIN_STORE_ORDER_INDEX_KEY,
  adminStoreOrdersSnapshotIsUnchanged,
  buildAdminStoreOrderIndexSnapshot,
  buildStoreInventorySoldCountsFromOrders,
  compareAdminStoreOrders,
  normalizeAdminStoreOrderIndex,
  normalizeAdminStoreOrdersSince,
  normalizeAdminStoreOrdersWatermark,
  parseReadModelTimestamp as parseTimestampMs
} from './admin-store-read-model.js';
import {
  aggregateStoreInventoryAvailability,
  buildPublicStoreInventoryProjection,
  buildStoreInventoryAvailability
} from './store-inventory-projection.js';
import {
  ADMIN_STORE_READ_CACHE_POLICIES,
  ADMIN_STORE_ORDER_INDEX_CACHE_CONTROL,
  ADMIN_STORE_ORDER_INDEX_CACHE_ENTRYPOINT,
  ADMIN_STORE_ORDER_INDEX_CACHE_PATH,
  ADMIN_STORE_ORDER_INDEX_CACHE_TAGS,
  ADMIN_STORE_READS_CACHE_ENTRYPOINT,
  ADMIN_STORE_READS_CACHE_INTERNAL_ORIGIN,
  ADMIN_STORE_READS_CACHE_LEGACY_ENTRYPOINT,
  ADMIN_STORE_READS_CACHE_PURGE_PATH,
  adminStoreReadCacheBypassReason,
  adminStoreReadCachePoliciesForDomains,
  adminStoreReadCachePolicy,
  adminStoreReadCacheTagsForDomains,
  buildAdminStoreReadCacheProps,
  buildAdminStoreReadCachePurgeProps,
  buildAdminStoreReadCacheRequest,
  buildAdminStoreOrderIndexCacheRequest,
  readAdminStoreReadCacheProps,
  storeReadCacheDomainsForMutation,
  workersCacheGloballyEnabled,
  workersCacheEnabledForAdminStoreRead
} from './workers-cache-policy.js';
import { recordWorkersCacheMetric, workersCacheTelemetryEnabled } from './workers-cache-telemetry.js';
import {
  STORE_INVENTORY_RECONCILIATION_ACKNOWLEDGEMENT,
  buildExpectedStoreRecoveryInventory,
  buildStoreInventoryRecoveryReconciliation,
  compareStoreOrdersToStripePaymentIntents,
  storeStripeRecoveryComparisonGate,
  storeRecoveryFingerprint
} from './store-recovery-reconciliation.js';
import {
  getPlatformDateKey,
  getPlatformTimeZone,
  getTimeZoneOptions,
  isSupportedTimeZone,
} from './timezone.js';
import {
  adminCorsResponse,
  createAdminLoginUrl,
  getEffectiveAdminUsers,
  handleAdminAuthExchange,
  handleAdminAuthStart,
  handleAdminLogout,
  handleAdminSession,
  listAdminSessionReview,
  requireAdminSession,
  revokeAdminSessionById,
  saveStoredAdminUsers,
  verifyAdminAuthStartChallenge
} from './admin-auth.js';
import QRCode from 'qrcode';
export { StoreInventoryCoordinator } from './tier-inventory-do.js';

let console = globalThis.console;

function configureWorkerLogging(env) {
  console = getScopedConsole(env, 'index');
}

function isTruthyWorkerEnv(value) {
  return ['1', 'true', 'yes', 'on'].includes(String(value || '').trim().toLowerCase());
}

function isLocalAdminRepoWritesEnabled(env = {}) {
  return String(env.APP_MODE || '').trim().toLowerCase() === 'test' &&
    isTruthyWorkerEnv(env.ADMIN_LOCAL_REPO_WRITES_ENABLED);
}

function adminRepoMode(env = {}) {
  return isLocalAdminRepoWritesEnabled(env) ? 'local' : 'github';
}

function localAdminRepoServiceBase(env = {}) {
  if (!isLocalAdminRepoWritesEnabled(env)) return '';
  const raw = String(env.ADMIN_LOCAL_REPO_SERVICE || '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw);
    const hostname = url.hostname.toLowerCase();
    if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(hostname)) return '';
    return url.toString().replace(/\/$/, '');
  } catch (_error) {
    return '';
  }
}

async function callLocalAdminRepoService(env, pathname, body = {}) {
  const base = localAdminRepoServiceBase(env);
  if (!base) {
    return {
      ok: false,
      status: 503,
      error: 'Local repository service is not configured. Start dev with ./scripts/dev.sh so local admin edits can write to this checkout.',
      code: 'local_repo_service_not_configured'
    };
  }
  const token = String(env.ADMIN_LOCAL_REPO_TOKEN || env.ADMIN_SECRET || '').trim();
  if (!token) {
    return { ok: false, status: 503, error: 'Local repository token is not configured.', code: 'local_repo_token_missing' };
  }
  let response = null;
  try {
    response = await fetch(`${base}${pathname}`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body)
    });
  } catch (error) {
    return {
      ok: false,
      status: 502,
      error: error?.message || 'Local repository service is unreachable.',
      code: 'local_repo_service_unreachable'
    };
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data?.ok === false) {
    return {
      ok: false,
      status: response.status,
      error: data?.error || `Local repository service error: ${response.status}`,
      code: data?.code || 'local_repo_service_failed'
    };
  }
  return { ok: true, ...data };
}

async function readAdminRepoTextFile(env, filePath) {
  if (isLocalAdminRepoWritesEnabled(env)) {
    return callLocalAdminRepoService(env, '/read', { path: filePath });
  }
  return getGitHubTextFile(env, filePath);
}

async function listAdminRepoDirectory(env, directoryPath, options = {}) {
  if (isLocalAdminRepoWritesEnabled(env)) {
    return callLocalAdminRepoService(env, '/list', { path: directoryPath });
  }
  return listGitHubDirectory(env, directoryPath, options);
}

async function putAdminRepoTextFile(env, filePath, content, message, sha, options = {}) {
  if (isLocalAdminRepoWritesEnabled(env)) {
    return callLocalAdminRepoService(env, '/write', {
      path: filePath,
      content,
      message,
      overwrite: options.overwrite === true || Boolean(sha),
      expectedSha: sha || ''
    });
  }
  return putGitHubTextFile(env, filePath, content, message, sha);
}

async function putAdminRepoTextFiles(env, files, message, options = {}) {
  const normalizedFiles = (Array.isArray(files) ? files : [])
    .map((file) => ({
      path: String(file?.path || file?.filePath || '').trim(),
      content: String(file?.content || ''),
      expectedSha: String(file?.expectedSha || file?.sha || '').trim()
    }))
    .filter((file) => file.path);

  if (normalizedFiles.length === 0) {
    return { ok: true, skipped: true, reason: 'No files to update', paths: [] };
  }

  if (isLocalAdminRepoWritesEnabled(env)) {
    const results = [];
    for (const file of normalizedFiles) {
      const result = await callLocalAdminRepoService(env, '/write', {
        path: file.path,
        content: file.content,
        message,
        overwrite: options.overwrite === true || Boolean(file.expectedSha)
      });
      if (!result.ok) {
        return {
          ok: false,
          status: result.status || 502,
          path: file.path,
          error: result.error || `Unable to write ${file.path}`,
          code: result.code || 'local_repo_batch_write_failed',
          results
        };
      }
      results.push({ path: file.path, ...result });
    }
    return {
      ok: true,
      mode: 'local',
      paths: normalizedFiles.map((file) => file.path),
      results,
      updated: results.length
    };
  }

  return putGitHubTextFiles(env, normalizedFiles, message);
}

async function putAdminRepoBase64File(env, filePath, base64Content, message, sha = undefined, options = {}) {
  if (isLocalAdminRepoWritesEnabled(env)) {
    return callLocalAdminRepoService(env, '/write-base64', {
      path: filePath,
      content: base64Content,
      message,
      overwrite: options.overwrite === true || Boolean(sha),
      expectedSha: sha || ''
    });
  }
  return putGitHubBase64File(env, filePath, base64Content, message, sha);
}

async function triggerAdminRepoRebuild(env, reason = 'manual', commitSha = '') {
  if (isLocalAdminRepoWritesEnabled(env)) {
    const result = await callLocalAdminRepoService(env, '/rebuild');
    return { ...result, triggered: result.ok === true, mode: 'local' };
  }
  return triggerSiteRebuild(env, reason, { commitSha });
}

async function triggerAdminMediaOptimization(env, options = {}) {
  if (isLocalAdminRepoWritesEnabled(env)) {
    return { triggered: false, mode: 'local', reason: 'Local media upload saved. Media optimization runs in the repository workflow.' };
  }
  return triggerMediaOptimization(env, options);
}

function adminRepoDeployNotice(env, githubNotice, localNotice) {
  return isLocalAdminRepoWritesEnabled(env) ? localNotice : githubNotice;
}

function adminRepoDeployment(env, rebuild = {}, commitSha = '') {
  if (isLocalAdminRepoWritesEnabled(env) || rebuild?.triggered !== true) return null;
  const normalizedCommitSha = String(commitSha || rebuild.commitSha || '').trim().toLowerCase();
  if (!/^[a-f0-9]{40}$/u.test(normalizedCommitSha)) return null;
  return {
    state: 'requested',
    commitSha: normalizedCommitSha,
    workflow: String(rebuild.workflow || env.GITHUB_WORKFLOW || 'deploy.yml').trim(),
    requestedAt: String(rebuild.requestedAt || new Date().toISOString())
  };
}

const STRIPE_CUSTOM_UI_MODE_API_VERSION = DEFAULT_STRIPE_API_VERSION;
const PRIVATE_NO_STORE_CACHE_CONTROL = 'private, no-store, max-age=0';
const DEFAULT_I18N_LANG = 'en';
const STORE_ADMIN_SCOPE = 'store';
const STORE_INVENTORY_OVERRIDES_KEY = 'store-inventory-overrides:v1';
const ADMIN_STORE_MARKETING_REFERRALS_KEY = 'admin-store-marketing-referrals:v1';
const ADMIN_STORE_MARKETING_DRAFT_KEY = 'admin-store-marketing-draft:builder';
const ADMIN_STORE_MARKETING_DRAFT_TTL_SECONDS = 7 * 24 * 60 * 60;
const ADMIN_STORE_ORDER_SCAN_CACHE_TTL_MS = 20 * 1000;
const ABANDONED_CART_PREFIX = 'abandoned-cart:';
const ABANDONED_CART_RESUME_PREFIX = 'abandoned-cart-resume:';
const ABANDONED_CART_SENT_PREFIX = 'abandoned-cart-sent:';
const ABANDONED_CART_SUPPRESSED_PREFIX = 'abandoned-cart-suppressed:';
const ABANDONED_CART_QUEUE_STATE_KEY = 'abandoned-cart-queue:v1';
const ABANDONED_CART_HEALTH_KEY = 'abandoned-cart-health:v1';
const ABANDONED_CART_TOKEN_SCOPE_UNSUBSCRIBE = 'abandoned-cart-unsubscribe';
const ABANDONED_CART_TOKEN_SCOPE_RESUME = 'abandoned-cart-resume';
const ABANDONED_CART_TTL_SECONDS = 14 * 24 * 60 * 60;
const ABANDONED_CART_SENT_TTL_SECONDS = 400 * 24 * 60 * 60;
const ABANDONED_CART_SUPPRESSION_TTL_SECONDS = 400 * 24 * 60 * 60;
const ABANDONED_CART_DEFAULT_DELAY_MS = 6 * 60 * 60 * 1000;
const ABANDONED_CART_DEFAULT_BATCH_SIZE = 10;
const STORE_EVENT_REMINDER_PREFIX = 'store-event-reminder:';
const STORE_EVENT_REMINDER_SENT_PREFIX = 'store-event-reminder-sent:';
const STORE_EVENT_REMINDER_QUEUE_STATE_KEY = 'store-event-reminder-queue:v1';
const STORE_EVENT_REMINDER_TTL_SECONDS = 400 * 24 * 60 * 60;
const STORE_EVENT_REMINDER_DEFAULT_BATCH_SIZE = 20;
const STORE_EVENT_REMINDER_OFFSETS = [
  { key: '1w', label: '1 week before', ms: 7 * 24 * 60 * 60 * 1000 },
  { key: '1d', label: '1 day before', ms: 24 * 60 * 60 * 1000 },
  { key: '6h', label: '6 hours before', ms: 6 * 60 * 60 * 1000 },
  { key: '1h', label: '1 hour before', ms: 60 * 60 * 1000 }
];
const STORE_EVENT_FOLLOWUP_PREFIX = 'store-event-followup:v1:';
const STORE_EVENT_FOLLOWUP_SENT_PREFIX = 'store-event-followup-sent:v1:';
const STORE_EVENT_FOLLOWUP_RECONCILED_PREFIX = 'store-event-followup-reconciled:v1:';
const STORE_EVENT_FOLLOWUP_QUEUE_STATE_KEY = 'store-event-followup-queue:v1';
const STORE_EVENT_FOLLOWUP_TTL_SECONDS = 400 * 24 * 60 * 60;
const STORE_EVENT_FOLLOWUP_DEFAULT_DELAY_HOURS = 24;
const STORE_EVENT_FOLLOWUP_DEFAULT_BATCH_SIZE = 20;
const STORE_EVENT_FOLLOWUP_TOKEN_SCOPE_UNSUBSCRIBE = 'store-event-followup-unsubscribe';
const STORE_EVENT_FOLLOWUP_COPY_VERSION = 'store-event-followup-v2';
const IDLE_QUEUE_RECHECK_TTL_SECONDS = 60 * 60;
const ADMIN_STORE_PRODUCT_STATUSES = new Set(['active', 'draft', 'archived', 'sold_out']);
const ADMIN_STORE_TAX_CATEGORIES = new Set(['admission', 'digital', 'exempt', 'standard']);
const ADMIN_STORE_CONTENT_ALLOWED_BLOCK_TYPES = new Set([
  'text',
  'video',
  'image',
  'gallery',
  'audio',
  'embed',
  'divider',
  'quote'
]);
const ADMIN_STORE_CONTENT_ALLOWED_EMBED_PROVIDERS = new Set(['spotify', 'youtube', 'vimeo']);
const ADMIN_STORE_CONTENT_ALLOWED_VIDEO_PROVIDERS = new Set(['youtube', 'vimeo', 'local']);
const ADMIN_STORE_CONTENT_ALLOWED_ALIGNMENTS = new Set(['left', 'center', 'right', 'justify']);
const ADMIN_STORE_CONTENT_ALLOWED_GALLERY_LAYOUTS = new Set(['grid', 'carousel']);
const ADMIN_STORE_CONTENT_ALLOWED_GALLERY_CAPTION_STYLES = new Set(['inline', 'overlay']);
const ADMIN_STORE_CONTENT_MAX_TEXT_LENGTH = 8000;
const ADMIN_STORE_CONTENT_MAX_BLOCKS = 40;
const ADMIN_STORE_CONTENT_MAX_GALLERY_IMAGES = 12;
const PLATFORM_SCHEDULER_CRON = '* * * * *';
const PLATFORM_SCHEDULER_HEARTBEAT_INTERVAL_MINUTES = 60;
const MAX_STANDARD_JSON_BODY_BYTES = 64 * 1024;
const MAX_ADMIN_LOGO_UPLOAD_BODY_BYTES = 1024 * 1024;
const MAX_ADMIN_IMAGE_UPLOAD_BODY_BYTES = 12 * 1024 * 1024;
const MAX_ADMIN_AUDIO_UPLOAD_BODY_BYTES = 36 * 1024 * 1024;
const MAX_ADMIN_VIDEO_UPLOAD_BODY_BYTES = 140 * 1024 * 1024;
const MAX_ADMIN_STORE_DOWNLOAD_UPLOAD_BODY_BYTES = 140 * 1024 * 1024;
const MAX_ADMIN_STORE_DOWNLOAD_FILE_BYTES = 100 * 1024 * 1024;
const MAX_ADMIN_SNIPCART_IMPORT_BODY_BYTES = 2 * 1024 * 1024;
const MAX_STRIPE_WEBHOOK_BODY_BYTES = 256 * 1024;
const STRIPE_EVENT_MARKER_TTL_SECONDS = 35 * 24 * 60 * 60;
const STRIPE_EVENT_PROCESSING_LEASE_MS = 10 * 60 * 1000;
const MAX_FILM_STRIPE_SUMMARY_BODY_BYTES = 16 * 1024;
const FILM_STRIPE_SUMMARY_MAX_REFS = 100;
const RATELIMIT_REQUIRED_ERROR = 'Rate limit storage not configured';
const OBSERVABILITY_RETENTION_SECONDS = 14 * 24 * 60 * 60;
const OBSERVABILITY_RECENT_EVENT_LIMIT = 25;
const OBSERVABILITY_MAX_DAYS = 7;
const DEFAULT_OBSERVABILITY_SAMPLE_RATE = 0.1;
const ADMIN_AUDIT_EVENT_TTL_SECONDS = 400 * 24 * 60 * 60;
const MAX_ADMIN_AUDIT_EXPORT_EVENTS = 2000;
const ADMIN_STORE_ORDER_BULK_READ_LIMIT = 100;
const ADMIN_STORE_ORDER_INDEX_TTL_SECONDS = 7 * 24 * 60 * 60;
const ADMIN_STORE_ORDER_INDEX_MAX_AGE_MS = ADMIN_STORE_ORDER_INDEX_TTL_SECONDS * 1000;
const STORE_RECOVERY_INVENTORY_PLAN_PREFIX = 'store-recovery-approval:inventory:';
const STORE_RECOVERY_INVENTORY_PLAN_TTL_SECONDS = 15 * 60;
const ADMIN_WORKERS_CACHE_PURGE_PATH = '/admin/workers-cache/purge';
const ADMIN_WORKERS_CACHE_EVIDENCE_PATH = '/admin/workers-cache/evidence';
const WORKERS_CACHE_PURGE_FAILURE_KEY = 'workers-cache-purge-failure:recent';
const ADMIN_STORE_ORDERS_WORKERS_CACHE_ENTRYPOINT = ADMIN_STORE_READS_CACHE_ENTRYPOINT;
const ADMIN_STORE_ORDERS_WORKERS_CACHE_POLICY = ADMIN_STORE_READ_CACHE_POLICIES.orders;
const ADMIN_STORE_ORDERS_WORKERS_CACHE_TAGS = ADMIN_STORE_ORDERS_WORKERS_CACHE_POLICY.tags;
const ADMIN_STORE_ORDERS_WORKERS_CACHE_CONTROL = ADMIN_STORE_ORDERS_WORKERS_CACHE_POLICY.cacheControl;

let adminStoreOrderScanCache = null;
let adminStoreOrderIndexCache = null;

function invalidateAdminStoreOrderScanCache(env = null, ctx = null) {
  adminStoreOrderScanCache = null;
  adminStoreOrderIndexCache = null;
  if (env?.STORE_STATE?.delete) {
    queueBackgroundTask(
      ctx,
      env.STORE_STATE.delete(ADMIN_STORE_ORDER_INDEX_KEY),
      'admin Store order index invalidation'
    );
  }
  invalidateStoreReadCaches(env, ctx, storeReadCacheDomainsForMutation('checkout_confirmation'));
}

function workersCacheEnabledForAdminStoreOrders(env = {}) {
  return workersCacheEnabledForAdminStoreRead(env, 'orders');
}

function adminStoreOrdersWorkersCacheBypassReason(request) {
  return adminStoreReadCacheBypassReason(request, 'orders');
}

function buildAdminStoreOrdersCacheRequest(request) {
  return buildAdminStoreReadCacheRequest(request, 'orders');
}

function buildAdminStoreOrdersWorkersCacheProps(auth = {}) {
  return buildAdminStoreReadCacheProps(auth, 'orders');
}

function readAdminStoreOrdersWorkersCacheProps(ctx = null) {
  const props = readAdminStoreReadCacheProps(ctx);
  return props?.routeId === 'orders' ? props : null;
}

function authFromAdminStoreReadWorkersCacheProps(props = {}) {
  return {
    ok: true,
    user: {
      email: '',
      name: '',
      role: props.role === 'super_admin' ? 'super_admin' : 'limited_admin',
      accessScopes: props.role === 'super_admin' ? [] : [STORE_ADMIN_SCOPE]
    }
  };
}

function getAdminStoreReadWorkersCacheBinding(ctx = null, routeId = '') {
  const binding = ctx?.exports?.[ADMIN_STORE_READS_CACHE_ENTRYPOINT]
    || (routeId === 'orders' ? ctx?.exports?.[ADMIN_STORE_READS_CACHE_LEGACY_ENTRYPOINT] : null);
  return binding || null;
}

function getAdminStoreOrderIndexWorkersCacheBinding(ctx = null) {
  return ctx?.exports?.[ADMIN_STORE_ORDER_INDEX_CACHE_ENTRYPOINT] || null;
}

function fetchAdminStoreReadWorkersCache(ctx = null, request, props = {}) {
  const binding = getAdminStoreReadWorkersCacheBinding(ctx, props.routeId);
  if (!binding) return null;
  if (typeof binding === 'function') {
    const scopedBinding = binding({ props });
    if (scopedBinding && typeof scopedBinding.fetch === 'function') {
      return scopedBinding.fetch(request);
    }
  }
  if (typeof binding.fetch === 'function') {
    return binding.fetch(request, { props });
  }
  return null;
}

function fetchAdminStoreOrderIndexWorkersCache(ctx = null, request, props = {}) {
  const binding = getAdminStoreOrderIndexWorkersCacheBinding(ctx);
  if (!binding) return null;
  if (typeof binding === 'function') {
    const scopedBinding = binding({ props });
    if (scopedBinding && typeof scopedBinding.fetch === 'function') return scopedBinding.fetch(request);
  }
  if (typeof binding.fetch === 'function') return binding.fetch(request, { props });
  return null;
}

function fetchAdminStoreOrdersWorkersCache(ctx = null, request, props = {}) {
  return fetchAdminStoreReadWorkersCache(ctx, request, props);
}

function adminStoreReadWorkersCacheMetadata(routeId, response = null, { enabled = true, bypass = '' } = {}) {
  const policy = adminStoreReadCachePolicy(routeId);
  return {
    enabled,
    routeId,
    entrypoint: ADMIN_STORE_READS_CACHE_ENTRYPOINT,
    status: response?.headers?.get?.('Cf-Cache-Status') || (enabled ? 'unavailable' : 'disabled'),
    bypass,
    tags: policy?.tags || [],
    cacheControl: policy?.cacheControl || ''
  };
}

function adminStoreOrdersWorkersCacheMetadata(response = null, options = {}) {
  return adminStoreReadWorkersCacheMetadata('orders', response, options);
}

function attachAdminStoreReadGatewayUser(payload = {}, auth = {}, workersCache = null) {
  const servedFromCache = ['HIT', 'UPDATING'].includes(String(workersCache?.status || '').toUpperCase());
  const nestedWorkersRequests = Math.max(0, Number(payload.writeBudget?.workersRequestsExpected || 0) || 0);
  const writeBudget = {
    ...(payload.writeBudget || adminReadBudget()),
    workersRequestsExpected: workersCache?.enabled && !workersCache?.bypass
      ? (servedFromCache ? 1 : nestedWorkersRequests + 1)
      : nestedWorkersRequests
  };
  if (servedFromCache) {
    for (const key of ['kvReadsExpected', 'kvListExpected', 'r2ReadsExpected', 'r2ListExpected', 'providerCallsExpected']) {
      if (key in writeBudget) writeBudget[key] = 0;
    }
  }
  return {
    ...payload,
    user: auth.user || null,
    workersCache,
    writeBudget,
    page: {
      ...(payload.page || {}),
      cache: {
        ...(payload.page?.cache || {}),
        workers: workersCache
      }
    }
  };
}

function attachAdminStoreOrdersGatewayUser(payload = {}, auth = {}, workersCache = null) {
  return attachAdminStoreReadGatewayUser(payload, auth, workersCache);
}

function jsonByteLength(payload = {}) {
  try {
    return new TextEncoder().encode(JSON.stringify(payload)).byteLength;
  } catch {
    return 0;
  }
}

function privateAdminStoreReadGatewayResponse(payload, auth, workersCache, env, options = {}) {
  const gatewayPayload = attachAdminStoreReadGatewayUser(payload, auth, workersCache);
  if (workersCacheTelemetryEnabled(env)) {
    recordWorkersCacheMetric(env, {
      routeId: options.routeId || workersCache?.routeId,
      status: workersCache?.status,
      bypass: workersCache?.bypass,
      enabled: workersCache?.enabled,
      durationMs: Math.max(0, performance.now() - Number(options.startedAt || performance.now())),
      responseBytes: options.responseBytes ?? jsonByteLength(gatewayPayload),
      writeBudget: gatewayPayload.writeBudget
    });
  }
  return privateJsonResponse(gatewayPayload, options.status || 200, env, options.headers || {});
}

function cacheableAdminStoreReadJsonResponse(payload = {}, routeId, status = 200, env = null) {
  const policy = adminStoreReadCachePolicy(routeId);
  return jsonResponse(payload, status, env, false, {
    'Cache-Control': policy?.cacheControl || 'public, max-age=0',
    'Cache-Tag': (policy?.tags || []).join(',')
  });
}

function cacheableAdminStoreOrdersJsonResponse(payload = {}, status = 200, env = null) {
  return cacheableAdminStoreReadJsonResponse(payload, 'orders', status, env);
}

function noStoreAdminStoreReadCacheResponse(data = {}, status = 200, env = null) {
  return jsonResponse(data, status, env, false, {
    'Cache-Control': PRIVATE_NO_STORE_CACHE_CONTROL
  });
}

function buildAdminStoreOrdersWorkersCachePurgeProps() {
  return buildAdminStoreReadCachePurgeProps('orders');
}

function buildAdminStoreReadWorkersCachePurgeRequest(domains = []) {
  const url = new URL(ADMIN_STORE_READS_CACHE_PURGE_PATH, ADMIN_STORE_READS_CACHE_INTERNAL_ORIGIN);
  const normalizedDomains = Array.from(new Set((Array.isArray(domains) ? domains : [domains])
    .map((domain) => String(domain || '').trim().toLowerCase())
    .filter(Boolean))).sort();
  if (normalizedDomains.length) url.searchParams.set('domains', normalizedDomains.join(','));
  return new Request(url.toString(), {
    method: 'POST',
    headers: {
      Accept: 'application/json'
    }
  });
}

function buildAdminStoreOrdersWorkersCachePurgeRequest() {
  return buildAdminStoreReadWorkersCachePurgeRequest(['orders', 'order-index']);
}

function adminStoreReadWorkersCachePurgeResult(domains = [], overrides = {}) {
  return {
    entrypoint: ADMIN_STORE_READS_CACHE_ENTRYPOINT,
    domains: Array.from(new Set(domains)).sort(),
    tags: adminStoreReadCacheTagsForDomains(domains),
    ok: false,
    status: 0,
    purgedAt: new Date().toISOString(),
    ...overrides
  };
}

async function purgeStoreReadCachesNow(ctx = null, domains = []) {
  const normalizedDomains = Array.from(new Set((Array.isArray(domains) ? domains : [domains])
    .map((domain) => String(domain || '').trim().toLowerCase())
    .filter(Boolean))).sort();
  try {
    const responsePromise = fetchAdminStoreReadWorkersCache(
      ctx,
      buildAdminStoreReadWorkersCachePurgeRequest(normalizedDomains),
      buildAdminStoreOrdersWorkersCachePurgeProps()
    );
    if (!responsePromise) {
      return adminStoreReadWorkersCachePurgeResult(normalizedDomains, {
        error: 'Workers Cache entrypoint unavailable'
      });
    }
    const response = await responsePromise;
    let body = {};
    try {
      body = await response.clone().json();
    } catch {
      body = {};
    }
    const ok = response.ok && body?.ok !== false;
    return adminStoreReadWorkersCachePurgeResult(normalizedDomains, {
      ok,
      status: response.status,
      tags: Array.isArray(body?.tags) ? body.tags : adminStoreReadCacheTagsForDomains(normalizedDomains),
      purgedAt: body?.purgedAt || new Date().toISOString(),
      error: ok ? undefined : body?.error || `Workers Cache purge failed with status ${response.status}`
    });
  } catch (error) {
    return adminStoreReadWorkersCachePurgeResult(normalizedDomains, {
      error: error?.message || 'Workers Cache purge failed'
    });
  }
}

async function purgeAdminStoreOrdersWorkersCacheNow(ctx = null) {
  return purgeStoreReadCachesNow(ctx, ['orders', 'order-index']);
}

async function recordStoreReadCachePurgeFailure(env = null, result = {}) {
  if (!env?.STORE_STATE?.put || result.ok !== false) return;
  await env.STORE_STATE.put(WORKERS_CACHE_PURGE_FAILURE_KEY, JSON.stringify({
    failedAt: new Date().toISOString(),
    entrypoint: ADMIN_STORE_READS_CACHE_ENTRYPOINT,
    domains: Array.isArray(result.domains) ? result.domains.slice(0, 12) : [],
    status: Number(result.status || 0),
    error: String(result.error || 'Workers Cache purge failed').slice(0, 240)
  }), { expirationTtl: 7 * 24 * 60 * 60 });
}

function invalidateStoreReadCaches(env = null, ctx = null, domains = []) {
  if (!adminStoreReadCachePoliciesForDomains(domains).length) return;
  const task = purgeStoreReadCachesNow(ctx, domains).then(async (result) => {
    if (!result.ok) await recordStoreReadCachePurgeFailure(env, result);
    return result;
  });
  queueBackgroundTask(
    ctx,
    task,
    'admin Store read Workers Cache purge'
  );
}

function invalidateStoreReadCachesForMutation(env = null, ctx = null, mutationId = '') {
  invalidateStoreReadCaches(env, ctx, storeReadCacheDomainsForMutation(mutationId));
}





function normalizeSvgText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function estimateSvgTextWidth(value, fontSize = 16, fontWeight = 400) {
  const weightScale = Number(fontWeight) >= 800 ? 1.08 : Number(fontWeight) >= 600 ? 1.04 : 1;
  let units = 0;
  for (const char of Array.from(normalizeSvgText(value))) {
    if (char === ' ') {
      units += 0.33;
    } else if (/["'.,:;!|()[\]{}]/.test(char)) {
      units += 0.28;
    } else if (/[ijlrtf]/.test(char)) {
      units += 0.34;
    } else if (/[MW@#%&]/.test(char)) {
      units += 0.9;
    } else if (/[A-Z0-9]/.test(char)) {
      units += 0.66;
    } else {
      units += 0.56;
    }
  }
  return units * Number(fontSize || 16) * weightScale;
}

function splitSvgLongWord(word, maxWidth, fontSize, fontWeight) {
  const chunks = [];
  let current = '';
  for (const char of Array.from(word)) {
    const candidate = `${current}${char}`;
    if (current && estimateSvgTextWidth(candidate, fontSize, fontWeight) > maxWidth) {
      chunks.push(current);
      current = char;
    } else {
      current = candidate;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

function wrapSvgTextLines(value, { maxWidth = 500, fontSize = 16, fontWeight = 400 } = {}) {
  const text = normalizeSvgText(value);
  if (!text) return [];
  const lines = [];
  let current = '';
  const words = text.split(' ');

  for (const word of words) {
    const chunks = estimateSvgTextWidth(word, fontSize, fontWeight) > maxWidth
      ? splitSvgLongWord(word, maxWidth, fontSize, fontWeight)
      : [word];

    for (const chunk of chunks) {
      const candidate = current ? `${current} ${chunk}` : chunk;
      if (current && estimateSvgTextWidth(candidate, fontSize, fontWeight) > maxWidth) {
        lines.push(current);
        current = chunk;
      } else {
        current = candidate;
      }
    }
  }

  if (current) lines.push(current);
  return lines;
}

function truncateSvgTextToWidth(value, maxWidth, fontSize, fontWeight) {
  const text = normalizeSvgText(value);
  if (!text || estimateSvgTextWidth(text, fontSize, fontWeight) <= maxWidth) return text;
  const chars = Array.from(text);
  let low = 0;
  let high = chars.length;
  let best = '…';
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const candidate = `${chars.slice(0, mid).join('').trimEnd()}…`;
    if (estimateSvgTextWidth(candidate, fontSize, fontWeight) <= maxWidth) {
      best = candidate;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return best;
}

function fitSvgTextLines(value, {
  maxWidth = 500,
  maxLines = 2,
  fontSizes = [32],
  fontWeight = 400
} = {}) {
  const sizes = fontSizes.length ? fontSizes : [32];
  for (const fontSize of sizes) {
    const lines = wrapSvgTextLines(value, { maxWidth, fontSize, fontWeight });
    if (lines.length <= maxLines) {
      return { lines, fontSize, truncated: false };
    }
  }

  const fontSize = sizes[sizes.length - 1];
  const lines = wrapSvgTextLines(value, { maxWidth, fontSize, fontWeight });
  if (lines.length <= maxLines) return { lines, fontSize, truncated: false };
  const visibleLines = lines.slice(0, maxLines);
  const overflow = lines.slice(maxLines).join(' ');
  const lastIndex = Math.max(0, visibleLines.length - 1);
  visibleLines[lastIndex] = truncateSvgTextToWidth(
    `${visibleLines[lastIndex] || ''} ${overflow}`.trim(),
    maxWidth,
    fontSize,
    fontWeight
  );
  return { lines: visibleLines, fontSize, truncated: true };
}

function renderSvgTextBlock(value, {
  x = 0,
  y = 0,
  maxWidth = 500,
  maxLines = 2,
  fontSizes = [24],
  fontWeight = 400,
  fill = '#101215',
  lineHeightFactor = 1.18,
  letterSpacing = ''
} = {}) {
  const fit = fitSvgTextLines(value, { maxWidth, maxLines, fontSizes, fontWeight });
  if (!fit.lines.length) {
    return { markup: '', bottomY: y, lines: [], fontSize: fontSizes[fontSizes.length - 1] || 24 };
  }
  const lineHeight = Math.round(fit.fontSize * lineHeightFactor);
  const letterSpacingAttr = letterSpacing ? ` letter-spacing="${escapeXml(letterSpacing)}"` : '';
  const tspans = fit.lines.map((line, index) => (
    `<tspan x="${x}" y="${y + (index * lineHeight)}">${escapeXml(line)}</tspan>`
  )).join('\n    ');
  return {
    markup: `<text font-family="Inter, Arial, sans-serif" font-size="${fit.fontSize}" font-weight="${fontWeight}" fill="${fill}"${letterSpacingAttr}>\n    ${tspans}\n  </text>`,
    bottomY: y + ((fit.lines.length - 1) * lineHeight),
    lines: fit.lines,
    fontSize: fit.fontSize,
    truncated: fit.truncated
  };
}

















// SEC-006: Timing-safe string comparison to prevent timing attacks
function timingSafeEqual(a, b) {
  if (!a || !b) return false;
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i++) {
    result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return result === 0;
  }

function getSiteOrigin(env) {
  try {
    return new URL(String(env?.SITE_BASE || '')).origin;
  } catch {
    return '';
  }
}

function normalizePreferredLang(value, fallback = DEFAULT_I18N_LANG) {
  return normalizeStoreLang(value, fallback);
}

function getLocalizedPath(path, preferredLang = DEFAULT_I18N_LANG) {
  const lang = normalizePreferredLang(preferredLang);
  const normalizedPath = String(path || '/').startsWith('/') ? String(path || '/') : `/${String(path || '')}`;
  return lang === DEFAULT_I18N_LANG ? normalizedPath : `/${lang}${normalizedPath}`;
}

function getLocalizedSiteUrl(env, path, preferredLang = DEFAULT_I18N_LANG) {
  return `${String(env.SITE_BASE || '').replace(/\/+$/, '')}${getLocalizedPath(path, preferredLang)}`;
}

function isTrustedSiteOriginRequest(request, env) {
  const expectedOrigin = getSiteOrigin(env);
  if (!expectedOrigin) return true;

  const secFetchSite = String(request.headers.get('Sec-Fetch-Site') || '').trim().toLowerCase();
  if (secFetchSite === 'cross-site') {
    return false;
  }

  const origin = String(request.headers.get('Origin') || '').trim();
  if (origin) {
    return timingSafeEqual(origin, expectedOrigin);
  }

  const referer = String(request.headers.get('Referer') || '').trim();
  if (!referer) {
    return true;
  }

  try {
    return timingSafeEqual(new URL(referer).origin, expectedOrigin);
  } catch {
    return false;
  }
}

function requireTrustedSiteOrigin(request, env) {
  if (isTrustedSiteOriginRequest(request, env)) {
    return { ok: true };
  }

  return {
    ok: false,
    response: privateJsonResponse({ error: 'Origin not allowed' }, 403, env)
  };
}

function getAppMode(env = {}) {
  return String(env.APP_MODE || 'live').trim().toLowerCase() === 'test'
    ? 'test'
    : 'live';
}

function isProductionWorkerRequest(request, env = {}) {
  if (getAppMode(env) !== 'live') return false;
  let requestHost = '';
  try {
    requestHost = new URL(request.url).hostname.toLowerCase();
  } catch {
    return false;
  }
  if (!requestHost || requestHost === 'localhost' || requestHost === '127.0.0.1' || requestHost === '::1') {
    return false;
  }
  const configuredBase = String(env.WORKER_BASE || env.CANONICAL_WORKER_BASE || '').trim();
  if (!configuredBase) return true;
  try {
    const configuredHost = new URL(configuredBase).hostname.toLowerCase();
    return configuredHost ? requestHost === configuredHost : true;
  } catch {
    return true;
  }
}

const rateLimitKeyQueues = new Map();

async function withRateLimitKeyLock(key, operation) {
  const previous = rateLimitKeyQueues.get(key) || Promise.resolve();
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const queued = previous.catch(() => undefined).then(() => gate);
  rateLimitKeyQueues.set(key, queued);
  await previous.catch(() => undefined);
  try {
    return await operation();
  } finally {
    release();
    if (rateLimitKeyQueues.get(key) === queued) rateLimitKeyQueues.delete(key);
  }
}

// SEC-005: Rate limiting helper
// Returns { allowed: true } or { allowed: false, response: Response }
async function checkRateLimit(request, env, options = {}) {
  const {
    prefix = 'ratelimit',
    limit = 60,
    windowSeconds = 60,
    keyFn = null,
    privateResponse: usePrivateResponse = false
  } = options;

  const rateLimitResponse = (data, status = 429, headers = {}) => {
    const responseHeaders = {
      ...headers
    };
    return usePrivateResponse
      ? privateJsonResponse(data, status, env, responseHeaders)
      : jsonResponse(data, status, env, false, responseHeaders);
  };
  
  if (!env.RATELIMIT) {
    return {
      allowed: false,
      response: rateLimitResponse({ error: RATELIMIT_REQUIRED_ERROR }, 503)
    };
  }
  
  const ip = request.headers.get('CF-Connecting-IP') || 
             request.headers.get('X-Forwarded-For')?.split(',')[0] || 
             'unknown';
  const key = keyFn ? `${prefix}:${keyFn(request)}` : `${prefix}:${ip}`;

  // Serialize same-isolate updates so concurrent requests cannot overwrite the
  // same KV count. KV remains the shared cross-isolate backing store.
  return withRateLimitKeyLock(key, async () => {
    try {
      const now = Math.floor(Date.now() / 1000);
      const record = await env.RATELIMIT.get(key, { type: 'json' }) || { count: 0, reset: now + windowSeconds };

      // Reset window if expired
      if (now > record.reset) {
        record.count = 0;
        record.reset = now + windowSeconds;
      }

      // Once a client is already over limit inside the current window,
      // fail closed without rewriting the same counter on every blocked hit.
      if (record.count >= limit) {
        const retryAfter = Math.max(0, record.reset - now);
        return {
          allowed: false,
          response: rateLimitResponse({
            error: 'Too many requests',
            retryAfter
          }, 429, {
            'Retry-After': String(retryAfter),
            'X-RateLimit-Limit': String(limit),
            'X-RateLimit-Remaining': '0',
            'X-RateLimit-Reset': String(record.reset)
          })
        };
      }

      record.count++;

      // Store updated count
      await env.RATELIMIT.put(key, JSON.stringify(record), {
        expirationTtl: windowSeconds + 10
      });

      if (record.count > limit) {
        const retryAfter = record.reset - now;
        return {
          allowed: false,
          response: rateLimitResponse({
            error: 'Too many requests',
            retryAfter
          }, 429, {
            'Retry-After': String(retryAfter),
            'X-RateLimit-Limit': String(limit),
            'X-RateLimit-Remaining': '0',
            'X-RateLimit-Reset': String(record.reset)
          })
        };
      }

      return {
        allowed: true,
        remaining: limit - record.count,
        reset: record.reset
      };
    } catch (err) {
      console.error('Rate limit check failed:', err);
      return {
        allowed: false,
        response: rateLimitResponse({ error: 'Rate limiting unavailable' }, 503)
      };
    }
  });
}

function getRequestContentLength(request) {
  const raw = request.headers.get('Content-Length');
  if (!raw) return null;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function requestHasJsonContentType(request) {
  const contentType = String(request.headers.get('Content-Type') || '').trim().toLowerCase();
  return contentType === 'application/json' || contentType.startsWith('application/json;');
}

function requireBodySizeWithinLimit(request, env, maxBytes, { privateResponse: usePrivateResponse = false } = {}) {
  const contentLength = getRequestContentLength(request);
  if (contentLength === null || contentLength <= maxBytes) {
    return { ok: true };
  }

  const response = usePrivateResponse
    ? privateJsonResponse({ error: 'Request body too large' }, 413, env)
    : jsonResponse({ error: 'Request body too large' }, 413, env);

  return {
    ok: false,
    response
  };
}

async function readRequestTextWithinLimit(request, env, maxBytes, { privateResponse: usePrivateResponse = false } = {}) {
  const contentLengthCheck = requireBodySizeWithinLimit(request, env, maxBytes, { privateResponse: usePrivateResponse });
  if (!contentLengthCheck.ok) {
    return contentLengthCheck;
  }

  if (!request.body) {
    return { ok: true, text: '' };
  }

  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let totalBytes = 0;
  let text = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    totalBytes += value.byteLength;
    if (totalBytes > maxBytes) {
      const response = usePrivateResponse
        ? privateJsonResponse({ error: 'Request body too large' }, 413, env)
        : jsonResponse({ error: 'Request body too large' }, 413, env);
      return { ok: false, response };
    }
    text += decoder.decode(value, { stream: true });
  }

  text += decoder.decode();
  return { ok: true, text };
}

async function parseJsonRequestBody(request, env, {
  maxBytes = MAX_STANDARD_JSON_BODY_BYTES,
  privateResponse: usePrivateResponse = false,
  emptyValue = null
} = {}) {
  if (!requestHasJsonContentType(request)) {
    const response = usePrivateResponse
      ? privateJsonResponse({ error: 'Expected application/json request body' }, 415, env)
      : jsonResponse({ error: 'Expected application/json request body' }, 415, env);
    return { ok: false, response };
  }

  const textResult = await readRequestTextWithinLimit(request, env, maxBytes, { privateResponse: usePrivateResponse });
  if (!textResult.ok) {
    return textResult;
  }

  const text = String(textResult.text || '');
  if (text.trim() === '') {
    return { ok: true, body: emptyValue };
  }

  try {
    return { ok: true, body: JSON.parse(text) };
  } catch {
    const response = usePrivateResponse
      ? privateJsonResponse({ error: 'Invalid JSON' }, 400, env)
      : jsonResponse({ error: 'Invalid JSON' }, 400, env);
    return { ok: false, response };
  }
}

async function parseOptionalJsonRequestBody(request, env, {
  maxBytes = MAX_STANDARD_JSON_BODY_BYTES,
  privateResponse: usePrivateResponse = false,
  emptyValue = null
} = {}) {
  const textResult = await readRequestTextWithinLimit(request, env, maxBytes, { privateResponse: usePrivateResponse });
  if (!textResult.ok) {
    return textResult;
  }

  const text = String(textResult.text || '');
  if (text.trim() === '') {
    return { ok: true, body: emptyValue };
  }

  if (!requestHasJsonContentType(request)) {
    const response = usePrivateResponse
      ? privateJsonResponse({ error: 'Expected application/json request body' }, 415, env)
      : jsonResponse({ error: 'Expected application/json request body' }, 415, env);
    return { ok: false, response };
  }

  try {
    return { ok: true, body: JSON.parse(text) };
  } catch {
    const response = usePrivateResponse
      ? privateJsonResponse({ error: 'Invalid JSON' }, 400, env)
      : jsonResponse({ error: 'Invalid JSON' }, 400, env);
    return { ok: false, response };
  }
}

function getObservabilityDateKey(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

function getObservabilitySummaryKey(kind, dateKey = getObservabilityDateKey()) {
  return `observability:${kind}:${dateKey}`;
}

function getObservabilityRecentKey(kind) {
  return `observability:${kind}:recent`;
}

function clampObservabilityDays(value) {
  const parsed = Number.parseInt(String(value || ''), 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return 2;
  return Math.min(OBSERVABILITY_MAX_DAYS, parsed);
}

function getObservabilityDateKeys(days = 2) {
  const clampedDays = clampObservabilityDays(days);
  const keys = [];
  const now = new Date();
  for (let i = 0; i < clampedDays; i++) {
    const date = new Date(now);
    date.setUTCDate(now.getUTCDate() - i);
    keys.push(getObservabilityDateKey(date));
  }
  return keys;
}

function bucketStatusCode(status) {
  const numericStatus = Number.parseInt(String(status || ''), 10);
  if (!Number.isFinite(numericStatus) || numericStatus <= 0) return 'unknown';
  return `${Math.floor(numericStatus / 100)}xx`;
}

function updateDurationStats(target, durationMs) {
  const safeDuration = Math.max(0, Number(durationMs) || 0);
  target.count = (target.count || 0) + 1;
  target.totalMs = (target.totalMs || 0) + safeDuration;
  target.maxMs = Math.max(target.maxMs || 0, safeDuration);
  target.minMs = target.count === 1
    ? safeDuration
    : Math.min(Number(target.minMs ?? safeDuration), safeDuration);
  target.lastMs = safeDuration;
  const bucket = [10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000]
    .find((maximum) => safeDuration <= maximum);
  target.histogram = target.histogram || {};
  const bucketKey = bucket ? String(bucket) : 'inf';
  target.histogram[bucketKey] = Number(target.histogram[bucketKey] || 0) + 1;
}

function durationPercentile(histogram = {}, count = 0, percentile = 0.5, fallback = 0) {
  if (!count || !histogram || typeof histogram !== 'object') return fallback;
  const rank = Math.max(1, Math.ceil(count * percentile));
  let seen = 0;
  for (const boundary of ['10', '25', '50', '100', '250', '500', '1000', '2500', '5000', '10000', 'inf']) {
    seen += Number(histogram[boundary] || 0);
    if (seen >= rank) return boundary === 'inf' ? fallback : Number(boundary);
  }
  return fallback;
}

function finalizeDurationStats(target = {}) {
  const count = Number(target.count || 0);
  const totalMs = Number(target.totalMs || 0);
  return {
    count,
    totalMs,
    avgMs: count > 0 ? Number((totalMs / count).toFixed(2)) : 0,
    minMs: count > 0 ? Number(target.minMs || 0) : 0,
    maxMs: Number(target.maxMs || 0),
    lastMs: Number(target.lastMs || 0),
    p50Ms: durationPercentile(target.histogram, count, 0.5, Number(target.maxMs || 0)),
    p95Ms: durationPercentile(target.histogram, count, 0.95, Number(target.maxMs || 0)),
    p99Ms: durationPercentile(target.histogram, count, 0.99, Number(target.maxMs || 0))
  };
}

function getObservabilitySampleRate(env = {}) {
  const raw = env.OBSERVABILITY_SAMPLE_RATE ?? env.PERFORMANCE_SAMPLE_RATE ?? DEFAULT_OBSERVABILITY_SAMPLE_RATE;
  const parsed = Number.parseFloat(String(raw));
  if (!Number.isFinite(parsed)) return DEFAULT_OBSERVABILITY_SAMPLE_RATE;
  return Math.min(1, Math.max(0, parsed));
}

function truncateObservabilityValue(value, maxLength = 120) {
  const stringValue = String(value ?? '').trim();
  if (!stringValue) return '';
  return stringValue.length > maxLength
    ? `${stringValue.slice(0, maxLength - 1)}…`
    : stringValue;
}

function queueBackgroundTask(ctx, task, label = 'background task') {
  const guardedTask = Promise.resolve(task).catch((err) => {
    console.error(`${label} failed:`, err?.message || err);
  });
  if (ctx && typeof ctx.waitUntil === 'function') {
    ctx.waitUntil(guardedTask);
    return;
  }
  guardedTask.catch(() => {});
}

async function updateObservabilitySummary(env, kind, updateFn) {
  if (!env.STORE_STATE) return null;
  const dateKey = getObservabilityDateKey();
  const key = getObservabilitySummaryKey(kind, dateKey);
  const summary = await env.STORE_STATE.get(key, { type: 'json' }) || {
    kind,
    date: dateKey,
    createdAt: new Date().toISOString(),
    updatedAt: null
  };
  const next = updateFn(summary) || summary;
  next.kind = kind;
  next.date = dateKey;
  next.updatedAt = new Date().toISOString();
  await env.STORE_STATE.put(key, JSON.stringify(next), {
    expirationTtl: OBSERVABILITY_RETENTION_SECONDS
  });
  return next;
}

async function appendObservabilityRecentEvent(env, kind, entry) {
  if (!env.STORE_STATE) return;
  const key = getObservabilityRecentKey(kind);
  const recent = await env.STORE_STATE.get(key, { type: 'json' }) || [];
  const normalizedEntry = {
    recordedAt: new Date().toISOString(),
    ...entry
  };
  const next = [normalizedEntry, ...recent].slice(0, OBSERVABILITY_RECENT_EVENT_LIMIT);
  await env.STORE_STATE.put(key, JSON.stringify(next), {
    expirationTtl: OBSERVABILITY_RETENTION_SECONDS
  });
}

async function recordWebhookObservation(env, observation = {}) {
  if (!env.STORE_STATE) return;
  const {
    outcome = 'unknown',
    eventId = '',
    eventType = 'unknown',
    orderId = '',
    status = 0,
    durationMs = 0
  } = observation;

  await updateObservabilitySummary(env, 'webhook', (summary) => {
    summary.received = Number(summary.received || 0) + 1;
    summary.outcomes = summary.outcomes || {};
    summary.outcomes[outcome] = Number(summary.outcomes[outcome] || 0) + 1;
    summary.statusCounts = summary.statusCounts || {};
    const statusBucket = bucketStatusCode(status);
    summary.statusCounts[statusBucket] = Number(summary.statusCounts[statusBucket] || 0) + 1;
    summary.eventTypes = summary.eventTypes || {};
    const normalizedEventType = truncateObservabilityValue(eventType || 'unknown', 80) || 'unknown';
    const eventTypeSummary = summary.eventTypes[normalizedEventType] || {
      received: 0,
      outcomes: {}
    };
    eventTypeSummary.received += 1;
    eventTypeSummary.outcomes[outcome] = Number(eventTypeSummary.outcomes[outcome] || 0) + 1;
    summary.eventTypes[normalizedEventType] = eventTypeSummary;
    summary.durations = summary.durations || {};
    updateDurationStats(summary.durations, durationMs);
    return summary;
  });

  await appendObservabilityRecentEvent(env, 'webhook', {
    outcome,
    eventId: truncateObservabilityValue(eventId, 80),
    eventType: truncateObservabilityValue(eventType || 'unknown', 80) || 'unknown',
    orderId: truncateObservabilityValue(orderId, 80),
    status: Number(status || 0),
    durationMs: Math.max(0, Number(durationMs) || 0)
  });
}

async function recordPerformanceObservation(env, observation = {}) {
  if (!env.STORE_STATE) return;
  const {
    operation = 'unknown',
    status = 0,
    durationMs = 0
  } = observation;

  await updateObservabilitySummary(env, 'performance', (summary) => {
    summary.sampleRate = getObservabilitySampleRate(env);
    summary.operations = summary.operations || {};
    const normalizedOperation = truncateObservabilityValue(operation || 'unknown', 80) || 'unknown';
    const operationSummary = summary.operations[normalizedOperation] || {
      count: 0,
      totalMs: 0,
      minMs: 0,
      maxMs: 0,
      lastMs: 0,
      statusCounts: {}
    };
    updateDurationStats(operationSummary, durationMs);
    const statusBucket = bucketStatusCode(status);
    operationSummary.statusCounts[statusBucket] = Number(operationSummary.statusCounts[statusBucket] || 0) + 1;
    summary.operations[normalizedOperation] = operationSummary;
    return summary;
  });
}

function maybeRecordPerformanceObservation(env, ctx, operation, startedAt, response) {
  const sampleRate = getObservabilitySampleRate(env);
  if (sampleRate <= 0 || Math.random() > sampleRate) {
    return response;
  }

  queueBackgroundTask(
    ctx,
    recordPerformanceObservation(env, {
      operation,
      status: response?.status || 0,
      durationMs: Date.now() - startedAt
    }),
    `performance observation (${operation})`
  );
  return response;
}

async function withObservedOperation(env, ctx, operation, fn) {
  const startedAt = Date.now();
  const response = await fn();
  return maybeRecordPerformanceObservation(env, ctx, operation, startedAt, response);
}

async function listObservabilitySummaries(env, kind, days = 2) {
  if (!env.STORE_STATE) return [];

  const summaries = [];
  for (const dateKey of getObservabilityDateKeys(days)) {
    const summary = await env.STORE_STATE.get(getObservabilitySummaryKey(kind, dateKey), { type: 'json' });
    if (!summary) continue;

    if (kind === 'performance') {
      const operations = {};
      for (const [operation, entry] of Object.entries(summary.operations || {})) {
        operations[operation] = {
          ...finalizeDurationStats(entry),
          statusCounts: entry?.statusCounts || {}
        };
      }
      summaries.push({
        date: summary.date,
        updatedAt: summary.updatedAt,
        sampleRate: summary.sampleRate ?? getObservabilitySampleRate(env),
        operations
      });
      continue;
    }

    summaries.push({
      date: summary.date,
      updatedAt: summary.updatedAt,
      received: Number(summary.received || 0),
      outcomes: summary.outcomes || {},
      statusCounts: summary.statusCounts || {},
      eventTypes: summary.eventTypes || {},
      durations: finalizeDurationStats(summary.durations || {})
    });
  }

  return summaries;
}

async function getObservabilityRecentEvents(env, kind) {
  if (!env.STORE_STATE) return [];
  return await env.STORE_STATE.get(getObservabilityRecentKey(kind), { type: 'json' }) || [];
}

// Rate limit configurations for different endpoint types
const RATE_LIMITS = {
  start: { prefix: 'rl:start', limit: 40, windowSeconds: 60 },          // 40 checkout starts/min/IP
  cartValidate: { prefix: 'rl:cart-validate', limit: 120, windowSeconds: 60 }, // 120 cart validations/min/IP
  shipping: { prefix: 'rl:shipping', limit: 90, windowSeconds: 60 },    // 90 quote refreshes/min/IP
  tax: { prefix: 'rl:tax', limit: 90, windowSeconds: 60 },              // 90 tax quote refreshes/min/IP
  complete: { prefix: 'rl:complete', limit: 12, windowSeconds: 60 },    // 12 recovery attempts/min/order
  abandon: { prefix: 'rl:abandon', limit: 12, windowSeconds: 60 },      // 12 abandon attempts/min/order
  admin: { prefix: 'rl:admin', limit: 5, windowSeconds: 60 },       // 5 high-risk admin calls/min
  adminProductPreview: { prefix: 'rl:admin-product-preview', limit: 90, windowSeconds: 60 },
  adminProductPublish: { prefix: 'rl:admin-product-publish', limit: 12, windowSeconds: 60 },
  adminAddressLookup: { prefix: 'rl:admin-address-lookup', limit: 30, windowSeconds: 60 },
  workersCacheEvidence: { prefix: 'rl:workers-cache-evidence', limit: 6, windowSeconds: 60 * 60, privateResponse: true },
  filmStripeSummary: { prefix: 'rl:film-stripe-summary', limit: 30, windowSeconds: 60, privateResponse: true },
  orderRead: { prefix: 'rl:order-read', limit: 120, windowSeconds: 60 },   // 120 order reads/min/IP
  orderLookup: { prefix: 'rl:order-lookup', limit: 8, windowSeconds: 60 }   // 8 order lookup requests/min/IP
};

const ADMIN_RATE_LIMIT_OPTIONS = {
  ...RATE_LIMITS.admin,
  privateResponse: true
};

const ADMIN_PRODUCT_PREVIEW_RATE_LIMIT_OPTIONS = {
  ...RATE_LIMITS.adminProductPreview,
  privateResponse: true
};

const ADMIN_PRODUCT_PUBLISH_RATE_LIMIT_OPTIONS = {
  ...RATE_LIMITS.adminProductPublish,
  privateResponse: true
};

const ADMIN_SECRET_SCOPES = {
  maintenance: ['ADMIN_MAINTENANCE_SECRET', 'MAINTENANCE_ADMIN_SECRET']
};

function configuredSecret(value) {
  const secret = String(value || '').trim();
  return secret || '';
}

function getAdminSecretForScope(env, scope = 'default') {
  const scopedKeys = ADMIN_SECRET_SCOPES[scope] || [];
  for (const key of scopedKeys) {
    const secret = configuredSecret(env?.[key]);
    if (secret) {
      return { secret, key, scoped: true };
    }
  }

  const fallbackSecret = configuredSecret(env?.ADMIN_SECRET);
  return fallbackSecret
    ? { secret: fallbackSecret, key: 'ADMIN_SECRET', scoped: false }
    : null;
}

// SEC-006: Admin authentication helper with timing-safe comparison
function requireAdmin(request, env, scope = 'default') {
  const authHeader = request.headers.get('Authorization') || '';
  const adminKey = request.headers.get('x-admin-key') || '';
  const credential = getAdminSecretForScope(env, scope);
  
  if (!credential) {
    console.error(`CRITICAL: admin secret not configured for ${scope} scope`);
    return { ok: false, response: jsonResponse({ error: 'Admin not configured' }, 500) };
  }
  
  // Check Bearer token in Authorization header
  const bearerPrefix = 'Bearer ';
  const bearerToken = authHeader.startsWith(bearerPrefix)
    ? authHeader.slice(bearerPrefix.length)
    : '';
  if (bearerToken && timingSafeEqual(bearerToken, credential.secret)) {
    return { ok: true };
  }
  
  // Check x-admin-key header
  if (adminKey && timingSafeEqual(adminKey, credential.secret)) {
    return { ok: true };
  }
  
  return { ok: false, response: jsonResponse({ error: 'Unauthorized' }, 401) };
}

function bearerTokenFromRequest(request) {
  const authHeader = request.headers.get('Authorization') || '';
  const bearerPrefix = 'Bearer ';
  return authHeader.startsWith(bearerPrefix)
    ? authHeader.slice(bearerPrefix.length)
    : '';
}

async function requireWorkersCachePurgeAccess(request, env) {
  const secret = configuredSecret(env?.WORKERS_CACHE_PURGE_SECRET);
  const bearerToken = bearerTokenFromRequest(request);
  if (secret && bearerToken && timingSafeEqual(bearerToken, secret)) {
    return {
      ok: true,
      source: 'deploy_secret',
      user: {
        email: 'deploy@github-actions',
        name: 'GitHub Actions deploy',
        role: 'super_admin',
        accessScopes: []
      }
    };
  }

  const auth = await requireAdminSession(request, env, 'settings:publish', { requireCsrf: true });
  if (!auth.ok) return auth;
  if (auth.user.role !== 'super_admin') {
    return {
      ok: false,
      response: privateJsonResponse({ error: 'Forbidden' }, 403, env)
    };
  }
  return {
    ok: true,
    source: 'admin_session',
    user: auth.user
  };
}

function requireWorkersCacheEvidenceAccess(request, env) {
  const secret = configuredSecret(env?.WORKERS_CACHE_EVIDENCE_SECRET);
  if (!secret) {
    return {
      ok: false,
      response: privateJsonResponse({ error: 'Workers Cache evidence is not configured' }, 503, env)
    };
  }
  const bearerToken = bearerTokenFromRequest(request);
  if (!bearerToken || !timingSafeEqual(bearerToken, secret)) {
    return {
      ok: false,
      response: privateJsonResponse({ error: 'Unauthorized' }, 401, env)
    };
  }
  return { ok: true };
}

function sanitizedWorkersCacheEvidenceBudget(value = {}) {
  const budget = {};
  for (const key of [
    'workersRequestsExpected',
    'kvReadsExpected',
    'kvWritesExpected',
    'kvListExpected',
    'r2ReadsExpected',
    'r2WritesExpected',
    'r2ListExpected',
    'providerCallsExpected'
  ]) {
    budget[key] = Math.max(0, Number(value[key] || 0));
  }
  return budget;
}

async function collectWorkersCacheRouteEvidence(routeId, routeRequest, env, ctx, auth) {
  const startedAt = performance.now();
  const cached = await tryAdminStoreReadWorkersCache(routeRequest, env, ctx, auth, routeId);
  let response = cached.response;
  if (!response) {
    const built = await buildAdminStoreCachedReadPayload(routeId, routeRequest, env, { ctx, auth });
    if (!built.ok) return { ok: false, response: built.response };
    response = privateAdminStoreReadGatewayResponse(
      built.payload,
      auth,
      cached.metadata,
      env,
      { routeId, startedAt: cached.startedAt || startedAt }
    );
  }
  if (!response.ok) return { ok: false, response };
  const bytes = new Uint8Array(await response.clone().arrayBuffer());
  const payload = JSON.parse(new TextDecoder().decode(bytes));
  const workersCache = payload.workersCache || payload.page?.cache?.workers || cached.metadata || {};
  return {
    ok: true,
    payload,
    summary: {
      status: String(workersCache.status || 'unavailable').toUpperCase(),
      bypass: String(workersCache.bypass || ''),
      durationMs: Number((performance.now() - startedAt).toFixed(2)),
      responseBytes: bytes.byteLength,
      unchanged: payload.unchanged === true,
      writeBudget: sanitizedWorkersCacheEvidenceBudget(payload.writeBudget)
    }
  };
}

async function handleAdminWorkersCacheEvidence(request, env, ctx, body = {}) {
  const access = requireWorkersCacheEvidenceAccess(request, env);
  if (!access.ok) return access.response;
  const rateLimit = await checkRateLimit(request, env, RATE_LIMITS.workersCacheEvidence);
  if (!rateLimit.allowed) return rateLimit.response;

  const routeId = String(body.route || 'orders').trim().toLowerCase();
  const policy = adminStoreReadCachePolicy(routeId);
  if (!policy) {
    return privateJsonResponse({ error: 'Unsupported Workers Cache evidence route' }, 400, env);
  }

  const auth = {
    ok: true,
    user: {
      email: '',
      name: '',
      role: 'super_admin',
      accessScopes: []
    }
  };
  const workerBase = String(env.WORKER_BASE || new URL(request.url).origin).replace(/\/+$/, '');
  const firstUrl = new URL(policy.path, `${workerBase}/`);
  if (routeId === 'orders') {
    firstUrl.searchParams.set('status', 'confirmed');
    firstUrl.searchParams.set('limit', '25');
  }
  const first = await collectWorkersCacheRouteEvidence(
    routeId,
    new Request(firstUrl.toString(), { headers: { Accept: 'application/json' } }),
    env,
    ctx,
    auth
  );
  if (!first.ok) return first.response;

  const repeatUrl = new URL(firstUrl);
  const watermark = String(first.payload.watermark || first.payload.page?.watermark || '');
  if (routeId === 'orders' && watermark) repeatUrl.searchParams.set('watermark', watermark);
  const warmup = await collectWorkersCacheRouteEvidence(
    routeId,
    new Request(repeatUrl.toString(), { headers: { Accept: 'application/json' } }),
    env,
    ctx,
    auth
  );
  if (!warmup.ok) return warmup.response;

  const repeat = await collectWorkersCacheRouteEvidence(
    routeId,
    new Request(repeatUrl.toString(), { headers: { Accept: 'application/json' } }),
    env,
    ctx,
    auth
  );
  if (!repeat.ok) return repeat.response;

  return privateJsonResponse({
    schemaVersion: 1,
    measuredAt: new Date().toISOString(),
    route: routeId,
    containsResponseBodies: false,
    containsCredentials: false,
    containsCustomerData: false,
    probe: first.summary,
    warmup: warmup.summary,
    repeat: repeat.summary,
    requestBudget: {
      probeReads: 3,
      fullLookupReads: 1,
      noChangeWarmupReads: 1,
      noChangeRepeatReads: 1,
      rateLimitKvReadsExpected: 1,
      rateLimitKvWritesExpected: 1
    }
  }, 200, env);
}

function normalizeWorkersCachePurgeTarget(value) {
  const target = String(value || 'admin_orders').trim().toLowerCase().replace(/-/g, '_');
  if (target === 'admin_orders' || target === 'orders') return { ok: true, value: 'admin_orders' };
  if (target === 'analytics' || target === 'admin_analytics') return { ok: true, value: 'admin_analytics' };
  if (target === 'inventory' || target === 'admin_inventory') return { ok: true, value: 'admin_inventory' };
  if (target === 'downloads' || target === 'admin_downloads') return { ok: true, value: 'admin_downloads' };
  if (target === 'all' || target === 'all_known' || target === 'known') return { ok: true, value: 'all_known' };
  return { ok: false, error: 'Unsupported Workers Cache purge target.' };
}

function workersCachePurgeSource(value, fallback = 'dashboard') {
  const text = String(value || fallback)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return text || fallback;
}

async function handleAdminWorkersCachePurge(request, env, ctx, body = {}) {
  const auth = await requireWorkersCachePurgeAccess(request, env);
  if (!auth.ok) return auth.response;

  const target = normalizeWorkersCachePurgeTarget(body.target);
  if (!target.ok) {
    return privateJsonResponse({
      success: false,
      error: target.error,
      writeBudget: adminReadBudget()
    }, 400, env);
  }

  const targetDomains = {
    admin_orders: ['orders', 'order-index'],
    admin_analytics: ['analytics', 'marketing'],
    admin_inventory: ['inventory'],
    admin_downloads: ['downloads'],
    all_known: storeReadCacheDomainsForMutation('deployment')
  };
  const purges = [await purgeStoreReadCachesNow(ctx, targetDomains[target.value] || [])];
  const success = purges.length > 0 && purges.every((purge) => purge.ok);
  const auditKey = await recordAdminAuditEvent(env, {
    action: 'workers_cache:purge',
    adminEmail: auth.user.email,
    adminRole: auth.user.role,
    authSource: auth.source,
    target: target.value,
    purgeSource: workersCachePurgeSource(body.source, auth.source === 'deploy_secret' ? 'deploy' : 'dashboard'),
    purges: purges.map((purge) => ({
      entrypoint: purge.entrypoint,
      ok: purge.ok,
      status: purge.status,
      tags: purge.tags,
      error: purge.error || ''
    }))
  });

  return privateJsonResponse({
    success,
    target: target.value,
    purges,
    auditKey,
    writeBudget: adminWriteBudget({ readOnly: false, kvWritesExpected: auditKey ? 1 : 0 })
  }, success ? 200 : 502, env);
}


function formatUsdCents(cents = 0) {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD'
  }).format((Number(cents || 0) || 0) / 100);
}



function shouldRecordCronHeartbeat(cronExpression = '', date = new Date()) {
  if (cronExpression === PLATFORM_SCHEDULER_CRON) {
    return date.getUTCMinutes() % PLATFORM_SCHEDULER_HEARTBEAT_INTERVAL_MINUTES === 0;
  }
  return true;
}



function sanitizeStoredTaxDetails(taxDetails, fallback = {}) {
  if (!taxDetails || typeof taxDetails !== 'object') {
    return {
      provider: String(fallback.provider || 'flat'),
      source: String(fallback.source || 'flat_rate'),
      effectiveRate: Number(fallback.effectiveRate || 0) || 0,
      locationCode: typeof fallback.locationCode === 'string' && fallback.locationCode.trim() ? fallback.locationCode.trim() : null,
      destination: fallback.destination || null,
      jurisdiction: fallback.jurisdiction || null,
      taxableSubtotalCents: Math.max(0, Number(fallback.taxableSubtotalCents || 0) || 0),
      taxableShippingCents: Math.max(0, Number(fallback.taxableShippingCents || 0) || 0),
      shippingTaxed: fallback.shippingTaxed === true,
      shippingCents: Math.max(0, Number(fallback.shippingCents || 0) || 0),
      breakdown: Array.isArray(fallback.breakdown) ? fallback.breakdown : []
    };
  }

  return {
    provider: String(taxDetails.provider || fallback.provider || 'flat'),
    source: String(taxDetails.source || fallback.source || 'flat_rate'),
    estimated: taxDetails.estimated === true,
    coverage: ['zip_local', 'state_only'].includes(taxDetails.coverage) ? taxDetails.coverage : null,
    dataVersion: typeof taxDetails.dataVersion === 'string' ? taxDetails.dataVersion.slice(0, 120) : null,
    sourceUpdatedAt: typeof taxDetails.sourceUpdatedAt === 'string' ? taxDetails.sourceUpdatedAt.slice(0, 30) : null,
    effectiveRate: Number(taxDetails.effectiveRate ?? fallback.effectiveRate ?? 0) || 0,
    locationCode: typeof (taxDetails.locationCode ?? fallback.locationCode) === 'string' && String(taxDetails.locationCode ?? fallback.locationCode).trim()
      ? String(taxDetails.locationCode ?? fallback.locationCode).trim()
      : null,
    destination: taxDetails.destination || fallback.destination || null,
    jurisdiction: taxDetails.jurisdiction || fallback.jurisdiction || null,
    taxableSubtotalCents: Math.max(0, Number(taxDetails.taxableSubtotalCents ?? fallback.taxableSubtotalCents ?? 0) || 0),
    taxableShippingCents: Math.max(0, Number(taxDetails.taxableShippingCents ?? fallback.taxableShippingCents ?? 0) || 0),
    shippingTaxed: taxDetails.shippingTaxed === true,
    shippingCents: Math.max(0, Number(taxDetails.shippingCents ?? fallback.shippingCents ?? 0) || 0),
    breakdown: Array.isArray(taxDetails.breakdown) ? taxDetails.breakdown : (Array.isArray(fallback.breakdown) ? fallback.breakdown : [])
  };
}





const STRIPE_FINANCIAL_EXPAND = Object.freeze(['latest_charge.balance_transaction']);

function withStripeFinancialExpansion(data = {}) {
  return { ...data, expand: STRIPE_FINANCIAL_EXPAND };
}

function stripeSessionLogContext(session = {}) {
  return {
    id: session?.id || null,
    status: session?.status || null,
    mode: session?.mode || null,
    paymentStatus: session?.payment_status || null
  };
}

function stripeErrorLogContext(err = {}) {
  return {
    type: err?.type || err?.name || 'Error',
    code: err?.code || null,
    statusCode: err?.statusCode || err?.status || null,
    requestId: err?.requestId || err?.request_id || null
  };
}

function stripeObjectId(value) {
  if (!value) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'object') return String(value.id || '');
  return '';
}

function getStripePaymentIntentCharge(paymentIntent = {}) {
  const latestCharge = paymentIntent?.latest_charge;
  if (latestCharge && typeof latestCharge === 'object') return latestCharge;
  const chargeData = paymentIntent?.charges?.data;
  if (Array.isArray(chargeData) && chargeData.length > 0) return chargeData[0];
  return latestCharge ? { id: String(latestCharge) } : null;
}

function getStripeBalanceTransaction(charge = {}) {
  const balanceTransaction = charge?.balance_transaction;
  return balanceTransaction && typeof balanceTransaction === 'object' ? balanceTransaction : null;
}

function normalizeStripeCheckResult(value) {
  const normalized = String(value || '').trim().toLowerCase();
  return ['pass', 'fail', 'unavailable', 'unchecked'].includes(normalized) ? normalized : '';
}

function extractStripePaymentIntentCardChecks(paymentIntent = {}) {
  const charge = getStripePaymentIntentCharge(paymentIntent);
  const card = charge?.payment_method_details?.card;
  if (!card || typeof card !== 'object') return null;

  const checks = card.checks && typeof card.checks === 'object' ? card.checks : {};
  const outcome = charge.outcome && typeof charge.outcome === 'object' ? charge.outcome : {};
  const result = {
    addressLine1Check: normalizeStripeCheckResult(checks.address_line1_check),
    addressPostalCodeCheck: normalizeStripeCheckResult(checks.address_postal_code_check),
    cvcCheck: normalizeStripeCheckResult(checks.cvc_check),
    networkStatus: String(outcome.network_status || '').trim(),
    riskLevel: String(outcome.risk_level || '').trim(),
    outcomeType: String(outcome.type || '').trim()
  };

  return Object.values(result).some(Boolean) ? result : null;
}

function extractStripePaymentIntentFinancials(paymentIntent = {}) {
  const paymentIntentId = stripeObjectId(paymentIntent);
  const charge = getStripePaymentIntentCharge(paymentIntent);
  const chargeId = stripeObjectId(charge);
  const balanceTransaction = getStripeBalanceTransaction(charge);

  if (!balanceTransaction) {
    if (!paymentIntentId && !chargeId) return null;
    return {
      source: 'pending',
      paymentIntentId,
      chargeId,
      balanceTransactionId: stripeObjectId(charge?.balance_transaction)
    };
  }

  const availableOn = Math.trunc(Number(balanceTransaction.available_on || 0) || 0);
  return {
    source: 'actual',
    paymentIntentId,
    chargeId,
    balanceTransactionId: stripeObjectId(balanceTransaction),
    grossAmount: Math.trunc(Number(balanceTransaction.amount || 0) || 0),
    feeAmount: Math.trunc(Number(balanceTransaction.fee || 0) || 0),
    netAmount: Math.trunc(Number(balanceTransaction.net || 0) || 0),
    currency: String(balanceTransaction.currency || paymentIntent?.currency || '').toLowerCase() || 'usd',
    status: String(balanceTransaction.status || ''),
    availableOn: availableOn || null,
    availableAt: availableOn > 0 ? new Date(availableOn * 1000).toISOString() : null,
    reportingCategory: balanceTransaction.reporting_category || null
  };
}

async function retrieveStripePaymentIntentFinancials(stripe, paymentIntentId) {
  if (!stripe?.paymentIntents?.retrieve || !paymentIntentId) return null;
  const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId, {
    expand: STRIPE_FINANCIAL_EXPAND
  });
  return extractStripePaymentIntentFinancials(paymentIntent);
}

async function retrieveStripePaymentIntentForSettlement(stripe, paymentIntentId) {
  if (!stripe?.paymentIntents?.retrieve || !paymentIntentId) return null;
  const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId, {
    expand: STRIPE_FINANCIAL_EXPAND
  });
  if (paymentIntent?.error || stripeObjectId(paymentIntent) !== paymentIntentId) return null;
  return paymentIntent;
}

async function enrichStripePaymentIntentForSettlement(paymentIntent = {}, env = {}) {
  const paymentIntentId = stripeObjectId(paymentIntent);
  if (!paymentIntentId) return paymentIntent;

  const existingFinancials = extractStripePaymentIntentFinancials(paymentIntent);
  const existingChecks = extractStripePaymentIntentCardChecks(paymentIntent);
  if (existingFinancials?.source === 'actual' && existingChecks) return paymentIntent;

  const stripeSecretKey = getStripeKey(env);
  if (!stripeSecretKey) return paymentIntent;

  try {
    const enriched = await retrieveStripePaymentIntentForSettlement(createStoreStripeClient(env, stripeSecretKey, {
      operation: 'payment_intent_enrichment',
      intent: 'read'
    }), paymentIntentId);
    return enriched || paymentIntent;
  } catch (error) {
    console.error('Stripe Store PaymentIntent enrichment failed:', stripeErrorLogContext(error));
    return paymentIntent;
  }
}

function allocateIntegerTotal(totalCents, items = []) {
  const total = Math.trunc(Number(totalCents || 0) || 0);
  const count = Array.isArray(items) ? items.length : 0;
  if (count <= 0) return [];
  if (total === 0) return new Array(count).fill(0);

  const sign = total < 0 ? -1 : 1;
  const absTotal = Math.abs(total);
  const weights = items.map((item) => Math.max(0, Number(item?.amount || 0) || 0));
  const weightTotal = weights.reduce((sum, weight) => sum + weight, 0);
  if (weightTotal <= 0) {
    const allocations = new Array(count).fill(0);
    allocations[0] = total;
    return allocations;
  }

  const rows = weights.map((weight, index) => {
    const exact = (absTotal * weight) / weightTotal;
    const base = Math.floor(exact);
    return { index, base, remainder: exact - base };
  });
  let allocated = rows.reduce((sum, row) => sum + row.base, 0);
  rows.sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (let index = 0; allocated < absTotal; index += 1, allocated += 1) {
    rows[index % rows.length].base += 1;
  }
  rows.sort((a, b) => a.index - b.index);
  return rows.map((row) => row.base * sign);
}

function normalizeTierId(rawTierId) {
  if (typeof rawTierId !== 'string' || rawTierId.length === 0) return null;
  return rawTierId.split('__').pop();
}

function isNonNegativeInteger(value) {
  return Number.isInteger(value) && value >= 0;
}

function isPositiveInteger(value) {
  return Number.isInteger(value) && value > 0;
}

















async function handleGetAddOnInventory(env) {
  const snapshot = await getAddOnInventorySnapshot(env);
  return jsonResponse(snapshot, 200, env, true, {
    'Cache-Control': PRIVATE_NO_STORE_CACHE_CONTROL
  });
}

const STORE_INVENTORY_SCOPE = 'store';
const STORE_INVENTORY_PROJECTION_KEY = `store-inventory:v1:${STORE_INVENTORY_SCOPE}`;
const PUBLIC_STORE_INVENTORY_CACHE_CONTROL = 'public, max-age=15, s-maxage=15';

function getPublicStoreInventoryCacheRequest(request) {
  const url = new URL(request.url);
  url.search = '';
  return new Request(url.toString(), { method: 'GET' });
}

function getPublicStoreInventorySkus(env) {
  const catalog = normalizeStoreCatalogSnapshot(getStoreCatalogSnapshot(env));
  const skus = new Set();
  for (const product of catalog.products || []) {
    const status = String(product?.status || 'active').trim().toLowerCase();
    if (product?.public === false || product?.type === 'archive' || !['active', 'sold_out'].includes(status)) continue;
    if (product?.inventory_tracking !== true) continue;

    const variants = Array.isArray(product?.variants) ? product.variants : [];
    if (variants.length > 0) {
      for (const variant of variants) {
        const sku = String(variant?.sku || product?.sku || product?.id || '').trim();
        if (sku) skus.add(sku);
      }
      continue;
    }

    const sku = String(product?.sku || product?.id || '').trim();
    if (sku) skus.add(sku);
  }
  return skus;
}

async function handleGetPublicStoreInventory(request, env, ctx = null) {
  if (!env?.STORE_STATE?.get) {
    return jsonResponse(buildPublicStoreInventoryProjection(null), 503, env, true, {
      'Cache-Control': 'no-store'
    });
  }

  try {
    const edgeCache = globalThis.caches?.default || null;
    const cacheRequest = edgeCache ? getPublicStoreInventoryCacheRequest(request) : null;
    const cachedResponse = cacheRequest
      ? await edgeCache.match(cacheRequest).catch(() => null)
      : null;
    if (cachedResponse) return cachedResponse;

    const projection = await env.STORE_STATE.get(STORE_INVENTORY_PROJECTION_KEY, { type: 'json' });
    const snapshot = buildPublicStoreInventoryProjection(projection, getPublicStoreInventorySkus(env));
    const response = jsonResponse(snapshot, snapshot.ok ? 200 : 503, env, true, {
      'Cache-Control': snapshot.ok ? PUBLIC_STORE_INVENTORY_CACHE_CONTROL : 'no-store'
    });
    if (snapshot.ok && edgeCache && cacheRequest) {
      const cacheWrite = edgeCache.put(cacheRequest, response.clone()).catch(() => {});
      if (ctx?.waitUntil) ctx.waitUntil(cacheWrite);
      else await cacheWrite;
    }
    return response;
  } catch (_error) {
    return jsonResponse(buildPublicStoreInventoryProjection(null), 503, env, true, {
      'Cache-Control': 'no-store'
    });
  }
}

function hasStoreInventoryCoordinator(env) {
  return !!env?.STORE_INVENTORY_COORDINATOR;
}

function getStoreInventoryCoordinatorStub(env) {
  const id = env.STORE_INVENTORY_COORDINATOR.idFromName(STORE_INVENTORY_SCOPE);
  return env.STORE_INVENTORY_COORDINATOR.get(id);
}

async function callStoreInventoryCoordinator(env, path, payload = {}) {
  if (!hasStoreInventoryCoordinator(env)) {
    throw new Error('Store inventory coordinator unavailable');
  }

  const response = await getStoreInventoryCoordinatorStub(env).fetch(
    `https://store-inventory-coordinator${path}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        scope: STORE_INVENTORY_SCOPE,
        ...payload
      })
    }
  );
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(body?.error || 'Store inventory coordinator request failed');
  }
  return body;
}

function getStoreSkuReservationCounts(items = []) {
  const counts = {};
  for (const item of items || []) {
    if (item?.inventory?.tracking !== true) continue;
    const availableQuantity = Math.trunc(Number(item?.inventory?.quantity || 0) || 0);
    if (availableQuantity <= 0) continue;
    const sku = String(item?.sku || '').trim();
    const quantity = Math.trunc(Number(item?.quantity || 0) || 0);
    if (!sku || quantity <= 0) continue;
    counts[sku] = (counts[sku] || 0) + quantity;
  }
  return counts;
}

function hasStoreSkuReservationCounts(counts = {}) {
  return Object.values(counts || {}).some((qty) => Number(qty || 0) > 0);
}

function getConfiguredStoreInventory(value) {
  if (value === '' || value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : null;
}

function normalizeStoreInventoryOverrides(value = {}) {
  const products = {};
  const sourceProducts = value?.products && typeof value.products === 'object'
    ? value.products
    : {};

  for (const [productId, productOverride] of Object.entries(sourceProducts)) {
    const normalizedProductId = String(productId || '').trim();
    if (!normalizedProductId || !productOverride || typeof productOverride !== 'object') continue;

    const entry = { variants: {} };
    const productInventory = getConfiguredStoreInventory(productOverride.inventory);
    if (productInventory !== null) {
      entry.inventory = productInventory;
    }

    const variantOverrides = productOverride.variants && typeof productOverride.variants === 'object'
      ? productOverride.variants
      : {};
    for (const [variantId, variantOverride] of Object.entries(variantOverrides)) {
      const normalizedVariantId = String(variantId || '').trim();
      const variantInventory = getConfiguredStoreInventory(variantOverride?.inventory);
      if (!normalizedVariantId || variantInventory === null) continue;
      entry.variants[normalizedVariantId] = { inventory: variantInventory };
    }

    if (entry.inventory !== undefined || Object.keys(entry.variants).length > 0) {
      products[normalizedProductId] = entry;
    }
  }

  return {
    products,
    updatedAt: value?.updatedAt || null
  };
}

function hasStoreInventoryOverrides(overrides = {}) {
  return Object.values(overrides.products || {}).some((entry) => (
    entry?.inventory !== undefined ||
    Object.keys(entry?.variants || {}).length > 0
  ));
}

async function getStoreInventoryOverrides(env) {
  if (!env?.STORE_STATE) return normalizeStoreInventoryOverrides({});
  const stored = await env.STORE_STATE.get(STORE_INVENTORY_OVERRIDES_KEY, { type: 'json' });
  return normalizeStoreInventoryOverrides(stored || {});
}

async function persistStoreInventoryOverrides(env, overrides) {
  if (!env?.STORE_STATE) {
    throw new Error('STORE_STATE KV not configured');
  }

  const normalized = normalizeStoreInventoryOverrides({
    ...overrides,
    updatedAt: new Date().toISOString()
  });

  if (!hasStoreInventoryOverrides(normalized)) {
    await env.STORE_STATE.delete(STORE_INVENTORY_OVERRIDES_KEY);
    return { storageWrite: true, overrides: normalizeStoreInventoryOverrides({}) };
  }

  await env.STORE_STATE.put(STORE_INVENTORY_OVERRIDES_KEY, JSON.stringify(normalized));
  return { storageWrite: true, overrides: normalized };
}

function setStoreOverrideInventory(overrides, productId, variantId, inventory) {
  const next = normalizeStoreInventoryOverrides(overrides);
  const productOverride = next.products[productId] || { variants: {} };
  productOverride.variants = productOverride.variants || {};

  if (variantId) {
    productOverride.variants[variantId] = { inventory };
  } else {
    productOverride.inventory = inventory;
  }

  next.products[productId] = productOverride;
  return next;
}

function resetStoreOverrideInventory(overrides, productId, variantId) {
  const next = normalizeStoreInventoryOverrides(overrides);
  const productOverride = next.products[productId];
  if (!productOverride) return next;

  if (variantId) {
    delete productOverride.variants?.[variantId];
  } else {
    delete productOverride.inventory;
  }

  if (productOverride.inventory === undefined && Object.keys(productOverride.variants || {}).length === 0) {
    delete next.products[productId];
  } else {
    next.products[productId] = productOverride;
  }

  return next;
}

function applyStoreInventoryOverridesToSnapshot(snapshot = {}, overrides = {}) {
  const next = JSON.parse(JSON.stringify(snapshot || {}));
  const overrideProducts = normalizeStoreInventoryOverrides(overrides).products || {};

  for (const product of next.products || []) {
    const productId = String(product?.id || '').trim();
    const productOverride = overrideProducts[productId];
    if (!productId || !productOverride) continue;

    const variants = Array.isArray(product.variants) ? product.variants : [];
    if (variants.length > 0) {
      for (const variant of variants) {
        const variantId = String(variant?.id || '').trim();
        const overrideInventory = productOverride.variants?.[variantId]?.inventory;
        if (variantId && overrideInventory !== undefined) {
          variant.inventory = Number(overrideInventory);
        }
      }
    } else if (productOverride.inventory !== undefined) {
      product.inventory = Number(productOverride.inventory);
    }
  }

  return next;
}

async function getEffectiveStoreCatalogSnapshot(env) {
  const overrides = await getStoreInventoryOverrides(env);
  return applyStoreInventoryOverridesToSnapshot(getStoreCatalogSnapshot(env), overrides);
}

async function buildStoreCatalogInventorySnapshot(env) {
  return buildStoreCatalogInventorySnapshotFromCatalog(await getEffectiveStoreCatalogSnapshot(env));
}

function buildStoreCatalogInventorySnapshotFromCatalog(snapshot = {}) {
  const catalog = normalizeStoreCatalogSnapshot(snapshot);
  const inventory = {};

  for (const product of catalog.products || []) {
    if (product?.inventory_tracking !== true) continue;

    const variants = Array.isArray(product?.variants) ? product.variants : [];
    if (variants.length > 0) {
      for (const variant of variants) {
        const entry = buildStoreCatalogInventoryEntry(product, variant);
        if (entry) inventory[entry.sku] = entry.inventory;
      }
      continue;
    }

    const entry = buildStoreCatalogInventoryEntry(product, null);
    if (entry) inventory[entry.sku] = entry.inventory;
  }

  return inventory;
}

async function readStoreInventoryCoordinatorSnapshot(env, catalogInventory = null) {
  if (!hasStoreInventoryCoordinator(env)) {
    return {
      ok: false,
      status: 'unavailable',
      inventory: {},
      reservedCounts: {},
      updatedAt: null
    };
  }

  try {
    const snapshot = await callStoreInventoryCoordinator(env, '/snapshot', {
      inventory: catalogInventory || await buildStoreCatalogInventorySnapshot(env)
    });
    return {
      ok: snapshot?.success === true,
      status: snapshot?.success === true ? 'ready' : 'unavailable',
      inventory: snapshot?.inventory && typeof snapshot.inventory === 'object' ? snapshot.inventory : {},
      reservedCounts: snapshot?.reservedCounts && typeof snapshot.reservedCounts === 'object'
        ? snapshot.reservedCounts
        : {},
      updatedAt: snapshot?.updatedAt || null
    };
  } catch (_error) {
    console.error('Failed to read Store inventory coordinator snapshot');
    return {
      ok: false,
      status: 'unavailable',
      inventory: {},
      reservedCounts: {},
      updatedAt: null
    };
  }
}

function buildStoreCatalogInventoryEntry(product = {}, variant = null) {
  const quantity = Math.trunc(Number(variant?.inventory ?? product.inventory ?? 0) || 0);
  if (quantity <= 0) return null;

  const sku = String(variant?.sku || product.sku || product.id || '').trim();
  if (!sku) return null;

  return {
    sku,
    inventory: {
      limit: quantity,
      claimed: 0,
      productId: String(product.id || '').trim(),
      variantId: String(variant?.id || '').trim(),
      name: String(product.name || product.id || sku).trim(),
      variantLabel: String(variant?.label || '').trim()
    }
  };
}

function buildStoreInventoryReservation(orderToken, counts = {}, status = 'reserved', timestamp = new Date().toISOString()) {
  if (!orderToken || !hasStoreSkuReservationCounts(counts)) return null;
  const reservation = {
    id: orderToken,
    scope: STORE_INVENTORY_SCOPE,
    status,
    counts: { ...counts }
  };
  if (status === 'reserved') reservation.reservedAt = timestamp;
  if (status === 'confirmed') reservation.confirmedAt = timestamp;
  if (status === 'released') reservation.releasedAt = timestamp;
  if (status === 'release_failed') reservation.releaseFailedAt = timestamp;
  return reservation;
}

async function saveStoreInventoryReservation(env, orderToken, items = []) {
  if (getAppMode(env) === 'test') {
    return { success: true, reserved: false, counts: {} };
  }

  const counts = getStoreSkuReservationCounts(items);
  if (!hasStoreSkuReservationCounts(counts)) {
    await releaseStoreInventoryReservationQuietly(env, orderToken, 'empty store inventory reservation');
    return { success: true, reserved: false, counts };
  }

  if (!hasStoreInventoryCoordinator(env)) {
    return { success: false, error: 'Store inventory coordinator unavailable' };
  }

  try {
    const result = await callStoreInventoryCoordinator(env, '/reserve-selection', {
      reservationId: orderToken,
      nextCounts: counts,
      inventory: await buildStoreCatalogInventorySnapshot(env),
      ttlSeconds: STORE_ORDER_DRAFT_TTL_SECONDS
    });
    if (!result?.success) return result;

    return {
      success: true,
      reserved: true,
      counts,
      reservation: buildStoreInventoryReservation(orderToken, counts, 'reserved')
    };
  } catch (err) {
    await releaseStoreInventoryReservationQuietly(env, orderToken, 'failed store inventory reservation');
    throw err;
  }
}

async function confirmOrClaimStoreInventoryReservation(env, orderToken, reservation = null) {
  const counts = reservation?.counts || {};
  if (!hasStoreSkuReservationCounts(counts)) {
    return { success: true, reservation: null };
  }

  if (!hasStoreInventoryCoordinator(env)) {
    return { success: false, error: 'Store inventory coordinator unavailable' };
  }

  const timestamp = new Date().toISOString();
  const inventory = await buildStoreCatalogInventorySnapshot(env);
  const confirmed = await callStoreInventoryCoordinator(env, '/confirm-reservation', {
    reservationId: orderToken,
    inventory
  });
  if (!confirmed?.success) return confirmed;

  if (!confirmed.confirmed) {
    const claimed = await callStoreInventoryCoordinator(env, '/claim-selection', {
      nextCounts: counts,
      inventory
    });
    if (!claimed?.success) return claimed;
  }

  return {
    success: true,
    reservation: buildStoreInventoryReservation(orderToken, counts, 'confirmed', timestamp)
  };
}

async function releaseStoreInventoryReservation(env, orderToken, reservation = null) {
  const counts = reservation?.counts || {};
  if (!hasStoreSkuReservationCounts(counts) || !hasStoreInventoryCoordinator(env)) {
    return {
      success: true,
      reservation: hasStoreSkuReservationCounts(counts)
        ? buildStoreInventoryReservation(orderToken, counts, 'release_failed')
        : null
    };
  }

  const result = await callStoreInventoryCoordinator(env, '/release-reservation', {
    reservationId: orderToken
  });
  if (!result?.success) return result;

  return {
    success: true,
    reservation: buildStoreInventoryReservation(orderToken, counts, 'released')
  };
}

async function releaseStoreInventoryReservationQuietly(env, orderToken, context = 'store inventory reservation', reservation = null) {
  try {
    return await releaseStoreInventoryReservation(env, orderToken, reservation);
  } catch (err) {
    console.error(`Failed to release ${context}:`, err.message);
    return {
      success: false,
      error: err.message,
      reservation: reservation?.counts
        ? buildStoreInventoryReservation(orderToken, reservation.counts, 'release_failed')
        : null
    };
  }
}


function getStripeKey(env) {
  if (getAppMode(env) === 'test' && env.STRIPE_SECRET_KEY_TEST) {
    return env.STRIPE_SECRET_KEY_TEST;
  }
  if (getAppMode(env) === 'live' && env.STRIPE_SECRET_KEY_LIVE) {
    return env.STRIPE_SECRET_KEY_LIVE;
  }
  return env.STRIPE_SECRET_KEY;
}

function getStripeWebhookSecret(env) {
  if (getAppMode(env) === 'test' && env.STRIPE_WEBHOOK_SECRET_TEST) {
    return env.STRIPE_WEBHOOK_SECRET_TEST;
  }
  if (getAppMode(env) === 'live' && env.STRIPE_WEBHOOK_SECRET_LIVE) {
    return env.STRIPE_WEBHOOK_SECRET_LIVE;
  }
  return env.STRIPE_WEBHOOK_SECRET;
}

function getStripePublishableKey(env) {
  if (getAppMode(env) === 'test' && env.STRIPE_PUBLISHABLE_KEY_TEST) {
    return env.STRIPE_PUBLISHABLE_KEY_TEST;
  }
  if (getAppMode(env) === 'live' && env.STRIPE_PUBLISHABLE_KEY_LIVE) {
    return env.STRIPE_PUBLISHABLE_KEY_LIVE;
  }
  return env.STRIPE_PUBLISHABLE_KEY || '';
}

function getStripeSecretKeyMode(key) {
  const value = String(key || '').trim();
  if (/^(?:sk|rk)_live_/i.test(value)) return 'live';
  if (/^(?:sk|rk)_test_/i.test(value)) return 'test';
  return value ? 'unknown' : '';
}

function getStripePublishableKeyMode(key) {
  const value = String(key || '').trim();
  if (/^pk_live_/i.test(value)) return 'live';
  if (/^pk_test_/i.test(value)) return 'test';
  return value ? 'unknown' : '';
}

function validateStripeCheckoutKeyPair(env, secretKey, publishableKey) {
  if (!secretKey || !publishableKey) {
    return {
      ok: false,
      status: 503,
      error: 'Stripe checkout is not configured',
      log: 'Stripe checkout is missing a secret key or publishable key.'
    };
  }

  const secretMode = getStripeSecretKeyMode(secretKey);
  const publishableMode = getStripePublishableKeyMode(publishableKey);
  const appMode = getAppMode(env);
  const publicError = 'Stripe checkout is misconfigured. Contact the shop if you need help completing the order.';

  if (secretMode === 'unknown' || publishableMode === 'unknown') {
    return {
      ok: false,
      status: 503,
      error: publicError,
      log: `Stripe checkout key mode could not be detected for app mode ${appMode}.`
    };
  }

  if (secretMode && publishableMode && secretMode !== publishableMode) {
    return {
      ok: false,
      status: 503,
      error: publicError,
      log: `Stripe checkout key mode mismatch: ${secretMode} secret key with ${publishableMode} publishable key.`
    };
  }

  if (secretMode && secretMode !== appMode) {
    return {
      ok: false,
      status: 503,
      error: publicError,
      log: `Stripe checkout app mode mismatch: ${appMode} Worker mode with ${secretMode} Stripe keys.`
    };
  }

  return { ok: true };
}

function resolveCheckoutUiRuntime(env) {
  const requestedMode = getCheckoutUiMode(env);
  const stripePublishableKey = getStripePublishableKey(env);
  const usingCustomCheckoutUi = requestedMode === 'custom' && Boolean(stripePublishableKey);

  return {
    usingCustomCheckoutUi,
    stripePublishableKey: usingCustomCheckoutUi ? stripePublishableKey : ''
  };
}

function buildAdminStoreInventoryReadPayload(snapshot = {}) {
  return {
    scope: STORE_ADMIN_SCOPE,
    rows: snapshot.rows,
    availability: snapshot.availability,
    overridesUpdatedAt: snapshot.overridesUpdatedAt,
    updatedAt: snapshot.updatedAt,
    page: {
      scanned: snapshot.scanned,
      indexed: snapshot.indexed,
      truncated: snapshot.truncated,
      cache: snapshot.cache || null,
      generatedAt: snapshot.availability?.updatedAt || '',
      latestKnownUpdatedAt: '',
      watermark: ''
    },
    writeBudget: snapshot.writeBudget && typeof snapshot.writeBudget === 'object'
      ? adminReadBudget(snapshot.writeBudget)
      : adminReadBudget({ workersRequestsExpected: snapshot.availability?.status === 'ready' ? 1 : 0 })
  };
}

function buildAdminStoreDownloadsReadPayload(snapshot = {}) {
  return {
    scope: STORE_ADMIN_SCOPE,
    bucketConfigured: snapshot.bucketConfigured,
    rows: snapshot.rows,
    files: snapshot.files,
    totals: snapshot.totals,
    updatedAt: snapshot.updatedAt,
    page: {
      r2Checks: snapshot.r2Checks,
      r2ListCalls: snapshot.r2ListCalls || 0,
      r2HeadCalls: snapshot.r2HeadCalls || 0,
      r2ListComplete: snapshot.r2ListComplete === true
    },
    writeBudget: adminReadBudget({
      kvListExpected: 0,
      r2ListExpected: snapshot.r2ListCalls || 0,
      r2ReadsExpected: snapshot.r2HeadCalls || 0
    })
  };
}

async function readAdminStoreOrderScanThroughWorkersCache(env, ctx, auth) {
  const props = buildAdminStoreReadCacheProps(auth, 'orders');
  const cacheRequest = buildAdminStoreOrderIndexCacheRequest();
  const responsePromise = props
    ? fetchAdminStoreOrderIndexWorkersCache(ctx, cacheRequest, props)
    : null;
  if (!responsePromise) return readAdminStoreOrderScan(env, { ctx });

  try {
    const response = await responsePromise;
    if (!response.ok) return readAdminStoreOrderScan(env, { ctx });
    const payload = await response.json();
    const index = normalizeAdminStoreOrderIndex(payload?.index, {
      maxAgeMs: ADMIN_STORE_ORDER_INDEX_MAX_AGE_MS
    });
    if (!index) return readAdminStoreOrderScan(env, { ctx });
    const status = String(response.headers.get('Cf-Cache-Status') || 'MISS').toUpperCase();
    const hit = ['HIT', 'UPDATING', 'STALE', 'REVALIDATED'].includes(status);
    const sourceBudget = payload?.writeBudget && typeof payload.writeBudget === 'object'
      ? payload.writeBudget
      : adminReadBudget();
    return {
      ok: true,
      ...index,
      writeBudget: adminReadBudget({
        ...sourceBudget,
        workersRequestsExpected: 1,
        ...(hit ? {
          kvReadsExpected: 0,
          kvListExpected: 0,
          r2ReadsExpected: 0,
          r2ListExpected: 0,
          providerCallsExpected: 0
        } : {})
      }),
      cache: {
        hit,
        source: hit ? 'workers_cache_index' : 'workers_cache_index_fill',
        status,
        ageMs: index.ageMs,
        ttlMs: 20 * 1000
      }
    };
  } catch (error) {
    console.warn('Admin Store order index Workers Cache bypassed:', error?.message || String(error));
    return readAdminStoreOrderScan(env, { ctx });
  }
}

async function buildAdminStoreCachedReadPayload(routeId, request, env, options = {}) {
  const auth = options.auth;
  const orderSnapshot = ['orders', 'analytics'].includes(routeId)
    ? await readAdminStoreOrderScanThroughWorkersCache(env, options.ctx || null, auth)
    : null;
  if (routeId === 'orders') {
    return buildAdminStoreOrdersPayload(request, env, {
      ctx: options.ctx || null,
      auth,
      includeUser: false,
      orderSnapshot
    });
  }
  if (routeId === 'analytics') {
    const built = await buildAdminStoreOrdersPayload(request, env, {
      paginate: false,
      ctx: options.ctx || null,
      auth,
      includeUser: false,
      orderSnapshot
    });
    if (!built.ok) return built;
    const payload = buildAdminStoreAnalyticsPayload(built.payload);
    const referralRows = await readAdminStoreMarketingReferrals(env);
    payload.referralLabels = Object.fromEntries(referralRows.map((row) => [
      row.code,
      row.referrer || row.name || row.code
    ]));
    return { ok: true, payload };
  }
  if (routeId === 'inventory') {
    const snapshot = await buildAdminStoreInventorySnapshot(env);
    if (!snapshot.ok) {
      return { ok: false, response: privateJsonResponse({ error: snapshot.error }, snapshot.status || 503, env) };
    }
    return { ok: true, payload: buildAdminStoreInventoryReadPayload(snapshot) };
  }
  if (routeId === 'downloads') {
    const snapshot = await buildAdminStoreDownloadsSnapshot(env);
    return { ok: true, payload: buildAdminStoreDownloadsReadPayload(snapshot) };
  }
  return { ok: false, response: noStoreAdminStoreReadCacheResponse({ error: 'Not found' }, 404, env) };
}

async function tryAdminStoreReadWorkersCache(request, env, ctx, auth, routeId) {
  const startedAt = performance.now();
  const enabled = workersCacheEnabledForAdminStoreRead(env, routeId);
  const bypass = adminStoreReadCacheBypassReason(request, routeId);
  if (enabled && !bypass) {
    const props = buildAdminStoreReadCacheProps(auth, routeId);
    const cacheRequest = buildAdminStoreReadCacheRequest(request, routeId);
    const responsePromise = cacheRequest && props
      ? fetchAdminStoreReadWorkersCache(ctx, cacheRequest, props)
      : null;
    if (responsePromise) {
      try {
        const response = await responsePromise;
        const text = await response.text();
        const payload = text ? JSON.parse(text) : {};
        if (response.ok) {
          const workersCache = adminStoreReadWorkersCacheMetadata(routeId, response);
          return {
            response: privateAdminStoreReadGatewayResponse(payload, auth, workersCache, env, {
              routeId,
              startedAt,
              responseBytes: new TextEncoder().encode(text).byteLength,
              headers: {
                'X-Store-Workers-Cache': workersCache.status,
                'X-Store-Workers-Cache-Entry': ADMIN_STORE_READS_CACHE_ENTRYPOINT,
                'X-Store-Workers-Cache-Route': routeId
              }
            }),
            metadata: workersCache
          };
        }
        if (response.status < 500) {
          return {
            response: privateJsonResponse(payload, response.status || 503, env),
            metadata: adminStoreReadWorkersCacheMetadata(routeId, response)
          };
        }
      } catch (error) {
        console.warn(`Admin Store ${routeId} Workers Cache bypassed:`, error?.message || String(error));
      }
    }
  }
  return {
    response: null,
    startedAt,
    metadata: adminStoreReadWorkersCacheMetadata(routeId, null, {
      enabled,
      bypass: bypass || (enabled ? 'entrypoint_unavailable' : 'disabled')
    })
  };
}

export const CachedAdminStoreOrderIndex = {
  async fetch(request, env, ctx) {
    configureWorkerLogging(env);
    const url = new URL(request.url);
    const props = readAdminStoreReadCacheProps(ctx);
    if (
      request.method !== 'GET' ||
      url.pathname !== ADMIN_STORE_ORDER_INDEX_CACHE_PATH ||
      url.search ||
      !props ||
      props.routeId !== 'orders' ||
      props.accessScope !== STORE_ADMIN_SCOPE
    ) {
      return noStoreAdminStoreReadCacheResponse({ error: 'Forbidden' }, 403, env);
    }

    const scanned = await readAdminStoreOrderScan(env, { ctx });
    if (!scanned.ok) {
      return noStoreAdminStoreReadCacheResponse({ error: scanned.error }, scanned.status || 503, env);
    }
    const index = buildAdminStoreOrderIndexSnapshot(scanned);
    return jsonResponse({
      index,
      writeBudget: adminStoreOrderScanReadBudget(scanned)
    }, 200, env, false, {
      'Cache-Control': ADMIN_STORE_ORDER_INDEX_CACHE_CONTROL,
      'Cache-Tag': ADMIN_STORE_ORDER_INDEX_CACHE_TAGS.join(',')
    });
  }
};

export const CachedAdminStoreReads = {
  async fetch(request, env, ctx) {
    configureWorkerLogging(env);
    const url = new URL(request.url);

    if (url.pathname === ADMIN_STORE_READS_CACHE_PURGE_PATH && request.method === 'POST') {
      const props = readAdminStoreReadCacheProps(ctx);
      if (!props || props.scopeKey !== 'purge') {
        return noStoreAdminStoreReadCacheResponse({ error: 'Forbidden' }, 403, env);
      }
      const domains = String(url.searchParams.get('domains') || '')
        .split(',')
        .map((domain) => domain.trim().toLowerCase())
        .filter(Boolean);
      const knownDomains = new Set(Object.values(ADMIN_STORE_READ_CACHE_POLICIES)
        .flatMap((policy) => policy.domains));
      if (!domains.length || domains.some((domain) => !knownDomains.has(domain))) {
        return noStoreAdminStoreReadCacheResponse({ error: 'Invalid purge domains' }, 400, env);
      }
      const tags = adminStoreReadCacheTagsForDomains(domains);
      if (ctx?.cache && typeof ctx.cache.purge === 'function') {
        await ctx.cache.purge({ tags });
      }
      return noStoreAdminStoreReadCacheResponse({
        ok: true,
        entrypoint: ADMIN_STORE_READS_CACHE_ENTRYPOINT,
        domains,
        tags,
        purgedAt: new Date().toISOString()
      }, 200, env);
    }

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return noStoreAdminStoreReadCacheResponse({ error: 'Method not allowed' }, 405, env);
    }

    const props = readAdminStoreReadCacheProps(ctx);
    const policy = props ? adminStoreReadCachePolicy(props.routeId) : null;
    if (!props || !policy || policy.path !== url.pathname) {
      return noStoreAdminStoreReadCacheResponse({ error: 'Forbidden' }, 403, env);
    }

    const built = await buildAdminStoreCachedReadPayload(props.routeId, request, env, {
      ctx,
      auth: authFromAdminStoreReadWorkersCacheProps(props)
    });
    if (!built.ok) return built.response;

    return cacheableAdminStoreReadJsonResponse(built.payload, props.routeId, 200, env);
  }
};

export const CachedAdminStoreOrders = CachedAdminStoreReads;

export const storeWorker = {
  async fetch(request, env, ctx) {
    configureWorkerLogging(env);
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;

    if (method === 'OPTIONS' && path.startsWith('/admin/')) {
      return adminCorsResponse(env);
    }

    if (method === 'OPTIONS') {
      return corsResponse(env);
    }

    if (!env.RATELIMIT) {
      return jsonResponse({ error: RATELIMIT_REQUIRED_ERROR }, 503, env);
    }

    try {
      if (path === '/admin/store/recovery/source' && method === 'POST') {
        if (!requireAdmin(request, env, 'maintenance').ok) return privateJsonResponse({ error: 'Unauthorized' }, 401, env);
        const parsed = await parseJsonRequestBody(request, env, { maxBytes: 4096, privateResponse: true });
        if (!parsed.ok) return parsed.response;
        const p = parsed.body;
        if (!['status', 'pause', 'resume'].includes(p.action) || p.sourceId !== env.SOFTWARE_RECOVERY_SOURCE_ID) return privateJsonResponse({error:'Invalid source control'},400,env);
        try { return privateJsonResponse(await sourceCommand(env,p),200,env); }
        catch { return privateJsonResponse({error:'Source maintenance rejected'},409,env); }
      }
      if (path === '/admin/store/recovery/software' && method === 'POST') {
        try { env = await sourceCheckpointEnv(env); }
        catch { return privateJsonResponse({error:'Source checkpoint is not drained'},503,env); }
        const reply = (data,status) => privateJsonResponse(data,status,env,{'X-Robots-Tag':'noindex, nofollow, noarchive'});
        if (!recoveryMode(env)) return reply({ error: 'Recovery unavailable' }, 503);
        const readOnly = softwareCaptureCredential(env,bearerTokenFromRequest(request));
        if (!readOnly && !requireAdmin(request, env, 'maintenance').ok) return reply({ error: 'Unauthorized' }, 401);
        const parsed = await parseJsonRequestBody(request, env, { maxBytes: 2 * 1024 * 1024, privateResponse: true });
        if (!parsed.ok) return parsed.response;
        const p = parsed.body;
        if (readOnly && !['info','orders','export'].includes(p.action)) return reply({error:'Read-only backup credential'},403);
        if (p.checkpoint !== env.SOFTWARE_RECOVERY_CHECKPOINT) return reply({error:'Checkpoint mismatch'},409);
        if (p.action === 'info') {
          const { complimentaryKey } = await import('./software-licenses.js');
          const proof = await complimentaryKey(env,p.checkpoint,'recovery');
          return reply({version:1,checkpoint:p.checkpoint,keyProof:proof,previewId:env.SOFTWARE_RECOVERY_PREVIEW_ID || null,target:env.SOFTWARE_RECOVERY_TARGET || null,paidCheckoutEnabled:env.SOFTWARE_CHECKOUT_ENABLED==='true',...(env.SOFTWARE_RECOVERY_SOURCE_STATE ? {source:env.SOFTWARE_RECOVERY_SOURCE_STATE} : {})},200);
        }
        if (p.action === 'orders') {
          const page = await env.STORE_STATE.list({prefix:'orders:',limit:25,...(p.cursor ? {cursor:p.cursor} : {})});
          const records = [];
          for (const {name} of page.keys) {
            const order = await env.STORE_STATE.get(name,{type:'json'});
            if (order?.payment?.billing?.snapshot) records.push([name,order]);
          }
          return reply({version:1,checkpoint:p.checkpoint,records,cursor:page.list_complete ? null : page.cursor},200);
        }
        if (p.owner !== 'software-licenses' && !/^software-billing:store-order-[a-f0-9]{64}$/.test(p.owner || '')) return reply({ error: 'Invalid owner' }, 400);
        const ns = env.STORE_INVENTORY_COORDINATOR;
        const response = await ns.get(ns.idFromName(p.owner)).fetch(new Request('https://inventory/software-recovery', { method: 'POST', body: JSON.stringify(p) }));
        return reply(await response.json(),response.status);
      }
      if (recoveryMode(env)) return privateJsonResponse({ error: 'Recovery maintenance' }, 503, env);

      // SEC-003: Block test endpoints in production mode (unless admin-authenticated)
      if (path.startsWith('/test/') && getAppMode(env) !== 'test') {
        const auth = requireAdmin(request, env);
        if (!auth.ok) {
          return jsonResponse({ error: 'Not found' }, 404);
        }
      }

      if (path === '/admin/auth/start' && method === 'POST') {
        const parsedBody = await parseJsonRequestBody(request, env, {
          maxBytes: MAX_STANDARD_JSON_BODY_BYTES,
          privateResponse: true
        });
        if (!parsedBody.ok) return parsedBody.response;
        const challengeResponse = await verifyAdminAuthStartChallenge(request, env, parsedBody.body || {});
        if (challengeResponse) return challengeResponse;
        const rl = await checkRateLimit(request, env, ADMIN_RATE_LIMIT_OPTIONS);
        if (!rl.allowed) return rl.response;
        return handleAdminAuthStart(request, env, parsedBody.body || {});
      }

      if (path === '/admin/auth/exchange' && method === 'POST') {
        const parsedBody = await parseJsonRequestBody(request, env, {
          maxBytes: MAX_STANDARD_JSON_BODY_BYTES,
          privateResponse: true
        });
        if (!parsedBody.ok) return parsedBody.response;
        const rl = await checkRateLimit(request, env, ADMIN_RATE_LIMIT_OPTIONS);
        if (!rl.allowed) return rl.response;
        return handleAdminAuthExchange(request, env, parsedBody.body || {});
      }

      if (path === '/admin/session' && method === 'GET') {
        return handleAdminSession(request, env);
      }

      if (path === '/admin/sessions' && method === 'GET') {
        return handleAdminSessions(request, env);
      }

      if (path === '/admin/sessions/revoke' && method === 'POST') {
        const parsedBody = await parseJsonRequestBody(request, env, {
          maxBytes: MAX_STANDARD_JSON_BODY_BYTES,
          privateResponse: true
        });
        if (!parsedBody.ok) return parsedBody.response;
        return handleAdminSessionRevoke(request, env, parsedBody.body || {});
      }

      if (path === '/admin/logout' && method === 'POST') {
        const bodyLimit = requireBodySizeWithinLimit(request, env, MAX_STANDARD_JSON_BODY_BYTES, { privateResponse: true });
        if (!bodyLimit.ok) return bodyLimit.response;
        return handleAdminLogout(request, env);
      }

      if (path === '/admin/dashboard/summary' && method === 'GET') {
        return handleAdminDashboardSummary(request, env, ctx);
      }

      if (path === '/admin/audit.csv' && method === 'GET') {
        return handleAdminAuditCsv(request, env);
      }

      if (path === '/admin/audit' && method === 'GET') {
        return handleAdminAudit(request, env);
      }

      if (['/admin/store/licenses/complimentary', '/admin/store/licenses/recover'].includes(path) && method === 'POST') {
        const auth = await requireAdminSession(request, env, 'fulfillment:manage', { accessScope: STORE_ADMIN_SCOPE, requireCsrf: true });
        if (!auth.ok) return auth.response;
        if (!softwareLicensingEnabled(env)) return privateJsonResponse({ error: 'Licensing is not configured' }, 503, env);
        const parsed = await parseJsonRequestBody(request, env, { maxBytes: 16384, privateResponse: true, emptyValue: {} });
        if (!parsed.ok) return parsed.response;
        const rl = await checkRateLimit(request, env, ADMIN_RATE_LIMIT_OPTIONS);
        if (!rl.allowed) return rl.response;
        const result = await callComplimentaryLicenses(env, path.endsWith('/recover') ? 'recover' : 'issue', parsed.body);
        if (!result.error) await recordAdminAuditEvent(env, {
          action: path.endsWith('/recover') ? 'software_license:recover' : 'software_license:issue',
          adminEmail: auth.user.email, adminRole: auth.user.role,
          grantId: result.id, state: result.state, replayed: !!result.replayed
        });
        return privateJsonResponse(result, result.status || (path.endsWith('/recover') || result.replayed ? 200 : 202), env);
      }

      if (['/admin/store/licenses/administration','/admin/store/licenses/releases'].includes(path) && method === 'POST') {
        const auth = await requireAdminSession(request, env, 'fulfillment:manage', { accessScope: STORE_ADMIN_SCOPE, requireCsrf: true });
        if (!auth.ok) return auth.response;
        if (!softwareLicensingEnabled(env)) return privateJsonResponse({error:'Licensing unavailable'},503,env);
        const parsed = await parseJsonRequestBody(request, env, {maxBytes:4096,privateResponse:true});
        if (!parsed.ok) return parsed.response;
        const rate = await checkRateLimit(request,env,ADMIN_RATE_LIMIT_OPTIONS);
        if (!rate.allowed) return rate.response;
        const p={...parsed.body,actorRef:await sha256HexString(auth.user.email)}, releases=path.endsWith('/releases');
        if ((releases || p.orderToken) && auth.user.role!=='super_admin') return privateJsonResponse({error:'Super-admin access required'},403,env);
        try {
          let result;
          if(releases) {
            if(!['releases','withdraw'].includes(p.action)) return privateJsonResponse({error:'Invalid release action'},400,env);
            result=await authorityAdministration(env,{action:p.action,product:'ascii-vj-remix',target:p.releaseId,operation:p.id,cursor:p.cursor,actor:'admin',actorRef:p.actorRef});
          } else result=p.orderToken
            ? await callSoftwareBilling(env,p.orderToken,'administration',{...p,actor:'admin'})
            : await callComplimentaryLicenses(env,'administration',p);
          if(!result.error && !['status','history','releases'].includes(p.action)) await recordAdminAuditEvent(env,{action:`software_license:${p.action}`,adminEmail:auth.user.email,adminRole:auth.user.role,orderToken:p.orderToken,grantId:p.grantId,lineId:p.lineId,releaseId:p.releaseId,requestId:p.id});
          return privateJsonResponse(result,result.status||200,env);
        } catch(error) {return privateJsonResponse({error:error.message},error.status||503,env);}
      }

      if (path === '/admin/store/licenses/config' && method === 'GET') {
        const auth = await requireAdminSession(request, env, 'fulfillment:manage', { accessScope: STORE_ADMIN_SCOPE });
        if (!auth.ok) return auth.response;
        return privateJsonResponse({ enabled: softwareLicensingEnabled(env), paidActions: auth.user.role === 'super_admin' }, 200, env);
      }
      if (path === '/admin/store/licenses/list' && method === 'POST') {
        const auth = await requireAdminSession(request, env, 'fulfillment:manage', { accessScope: STORE_ADMIN_SCOPE, requireCsrf: true });
        if (!auth.ok) return auth.response;
        const parsed = await parseJsonRequestBody(request, env, { maxBytes: 2048, privateResponse: true });
        if (!parsed.ok) return parsed.response;
        const rate = await checkRateLimit(request, env, ADMIN_RATE_LIMIT_OPTIONS);
        if (!rate.allowed) return rate.response;
        const result = await callComplimentaryLicenses(env, 'list', parsed.body);
        return privateJsonResponse(result, result.status || 200, env);
      }

      if (['/admin/store/licenses/billing', '/admin/store/licenses/refunds', '/admin/store/licenses/cancel-renewals', '/admin/store/licenses/paid-recover', '/admin/store/licenses/reconcile', '/admin/store/licenses/history'].includes(path) && method === 'POST') {
        const auth = await requireAdminSession(request, env, 'fulfillment:manage', { accessScope: STORE_ADMIN_SCOPE, requireCsrf: true });
        if (!auth.ok) return auth.response;
        if (auth.user.role !== 'super_admin') return privateJsonResponse({ error: 'Super-admin access required' }, 403, env);
        const parsed = await parseJsonRequestBody(request, env, { maxBytes: 16384, privateResponse: true, emptyValue: {} });
        if (!parsed.ok) return parsed.response;
        const rate = await checkRateLimit(request, env, ADMIN_RATE_LIMIT_OPTIONS);
        if (!rate.allowed) return rate.response;
        const action = { billing: 'status', refunds: 'refund', 'cancel-renewals': 'cancel', 'paid-recover': 'recover', reconcile: 'reconcile', history: 'history' }[path.split('/').at(-1)];
        try {
          const result = await callSoftwareBilling(env, parsed.body.orderToken, action, { ...parsed.body, actor: auth.user.email, settleInitial: action === 'reconcile' });
          if (result.paymentIntent) {
            const settled = await confirmStorePaymentIntentOrder(result.paymentIntent, env, ctx);
            if (!settled.ok) return privateJsonResponse({ error: settled.error }, settled.status || 503, env);
            delete result.paymentIntent;
          }
          await recordAdminAuditEvent(env, { action: `software_billing:${action}`, adminEmail: auth.user.email, adminRole: auth.user.role, orderToken: parsed.body.orderToken, requestId: parsed.body.id });
          return privateJsonResponse(result, action === 'refund' ? 202 : 200, env);
        } catch (error) { return privateJsonResponse({ error: error.message }, error.status || 503, env); }
      }

      if (path === '/admin/store/health' && method === 'GET') {
        return handleAdminStoreHealth(request, env);
      }

      if (path === '/admin/plan-usage' && method === 'GET') {
        return handleAdminPlanUsage(request, env);
      }

      if (path === '/admin/settings' && method === 'GET') {
        return handleAdminSettings(request, env);
      }

      if (path === ADMIN_WORKERS_CACHE_EVIDENCE_PATH && method === 'POST') {
        const parsedBody = await parseJsonRequestBody(request, env, {
          maxBytes: MAX_STANDARD_JSON_BODY_BYTES,
          privateResponse: true,
          emptyValue: {}
        });
        if (!parsedBody.ok) return parsedBody.response;
        return handleAdminWorkersCacheEvidence(request, env, ctx, parsedBody.body || {});
      }

      if (path === ADMIN_WORKERS_CACHE_PURGE_PATH && method === 'POST') {
        const parsedBody = await parseJsonRequestBody(request, env, {
          maxBytes: MAX_STANDARD_JSON_BODY_BYTES,
          privateResponse: true,
          emptyValue: {}
        });
        if (!parsedBody.ok) return parsedBody.response;
        return handleAdminWorkersCachePurge(request, env, ctx, parsedBody.body || {});
      }

      if (path === '/admin/settings/preview' && method === 'POST') {
        const parsedBody = await parseJsonRequestBody(request, env, {
          maxBytes: MAX_STANDARD_JSON_BODY_BYTES,
          privateResponse: true,
          emptyValue: {}
        });
        if (!parsedBody.ok) return parsedBody.response;
        return handleAdminSettingsPreview(request, env, parsedBody.body || {});
      }

      if (path === '/admin/settings/logo-upload' && method === 'POST') {
        return handleAdminLogoUpload(request, env);
      }

      if (path === '/admin/settings/image-upload' && method === 'POST') {
        return handleAdminImageUpload(request, env);
      }

      if (path === '/admin/settings/audio-upload' && method === 'POST') {
        return handleAdminAudioUpload(request, env);
      }

      if (path === '/admin/settings/video-upload' && method === 'POST') {
        return handleAdminVideoUpload(request, env);
      }

      if (path === '/admin/settings/publish' && method === 'POST') {
        return handleAdminSettingsPublish(request, env);
      }

      if (path === '/admin/users' && method === 'POST') {
        const parsedBody = await parseJsonRequestBody(request, env, {
          maxBytes: MAX_STANDARD_JSON_BODY_BYTES,
          privateResponse: true,
          emptyValue: {}
        });
        if (!parsedBody.ok) return parsedBody.response;
        const rl = await checkRateLimit(request, env, ADMIN_RATE_LIMIT_OPTIONS);
        if (!rl.allowed) return rl.response;
        return handleAdminUsersSave(request, env, parsedBody.body || {});
      }

      if (path === '/admin/store/orders' && method === 'GET') {
        return handleAdminStoreOrders(request, env, ctx);
      }

      if (path === '/admin/store/orders/download-abuse' && method === 'GET') {
        return handleAdminStoreDownloadAbuse(request, env);
      }

      if (path === '/admin/store/orders.csv' && method === 'GET') {
        return handleAdminStoreOrdersCsv(request, env, ctx);
      }

      if (path === '/admin/store/orders/import-snipcart' && method === 'POST') {
        const parsedBody = await parseJsonRequestBody(request, env, {
          maxBytes: MAX_ADMIN_SNIPCART_IMPORT_BODY_BYTES,
          privateResponse: true,
          emptyValue: {}
        });
        if (!parsedBody.ok) return parsedBody.response;
        const rl = await checkRateLimit(request, env, ADMIN_RATE_LIMIT_OPTIONS);
        if (!rl.allowed) return rl.response;
        return handleAdminStoreSnipcartOrderImport(request, env, parsedBody.body || {}, ctx);
      }

      if (path === '/admin/store/attendees.csv' && method === 'GET') {
        return handleAdminStoreAttendeesCsv(request, env, ctx);
      }

      if (path === '/admin/store/reconciliation.csv' && method === 'GET') {
        return handleAdminStoreReconciliationCsv(request, env);
      }

      if (path === '/admin/store/reconciliation/run' && method === 'POST') {
        const parsedBody = await parseJsonRequestBody(request, env, {
          maxBytes: MAX_STANDARD_JSON_BODY_BYTES,
          privateResponse: true,
          emptyValue: {}
        });
        if (!parsedBody.ok) return parsedBody.response;
        const rl = await checkRateLimit(request, env, ADMIN_RATE_LIMIT_OPTIONS);
        if (!rl.allowed) return rl.response;
        return handleAdminStorePaymentReconciliation(request, env, parsedBody.body || {});
      }

      if (path === '/admin/store/analytics' && method === 'GET') {
        return handleAdminStoreAnalytics(request, env, ctx);
      }

      if (path === '/film/stripe-summary' && method === 'POST') {
        const bodyLimit = requireBodySizeWithinLimit(request, env, MAX_FILM_STRIPE_SUMMARY_BODY_BYTES, { privateResponse: true });
        if (!bodyLimit.ok) return bodyLimit.response;
        const rl = await checkRateLimit(request, env, RATE_LIMITS.filmStripeSummary);
        if (!rl.allowed) return rl.response;
        return handleFilmStripeSummaryAdapter(request, env, ctx);
      }

      if (path === '/admin/store/marketing/referrals' && method === 'GET') {
        return handleAdminStoreMarketingReferrals(request, env);
      }

      if (path === '/admin/store/marketing/abandoned-checkout/health' && method === 'GET') {
        return handleAdminStoreAbandonedCheckoutHealth(request, env);
      }

      if (path === '/admin/store/marketing/event-followup/products' && method === 'GET') {
        return handleAdminStoreEventFollowupProducts(request, env);
      }

      if (path === '/admin/store/marketing/event-followup/preview' && method === 'POST') {
        const parsedBody = await parseJsonRequestBody(request, env, {
          maxBytes: MAX_STANDARD_JSON_BODY_BYTES,
          privateResponse: true,
          emptyValue: {}
        });
        if (!parsedBody.ok) return parsedBody.response;
        const rl = await checkRateLimit(request, env, ADMIN_RATE_LIMIT_OPTIONS);
        if (!rl.allowed) return rl.response;
        return handleAdminStoreEventFollowupPreview(request, env, parsedBody.body || {});
      }

      if (path === '/admin/store/marketing/abandoned-checkout/suppression' && method === 'POST') {
        const parsedBody = await parseJsonRequestBody(request, env, {
          maxBytes: MAX_STANDARD_JSON_BODY_BYTES,
          privateResponse: true,
          emptyValue: {}
        });
        if (!parsedBody.ok) return parsedBody.response;
        const rl = await checkRateLimit(request, env, ADMIN_RATE_LIMIT_OPTIONS);
        if (!rl.allowed) return rl.response;
        return handleAdminStoreAbandonedCheckoutSuppression(request, env, parsedBody.body || {}, true);
      }

      if (path === '/admin/store/marketing/abandoned-checkout/suppression' && method === 'DELETE') {
        const parsedBody = await parseJsonRequestBody(request, env, {
          maxBytes: MAX_STANDARD_JSON_BODY_BYTES,
          privateResponse: true,
          emptyValue: {}
        });
        if (!parsedBody.ok) return parsedBody.response;
        const rl = await checkRateLimit(request, env, ADMIN_RATE_LIMIT_OPTIONS);
        if (!rl.allowed) return rl.response;
        return handleAdminStoreAbandonedCheckoutSuppression(request, env, parsedBody.body || {}, false);
      }

      if (path === '/admin/store/marketing/referrals' && method === 'POST') {
        const parsedBody = await parseJsonRequestBody(request, env, {
          maxBytes: MAX_STANDARD_JSON_BODY_BYTES,
          privateResponse: true,
          emptyValue: {}
        });
        if (!parsedBody.ok) return parsedBody.response;
        const rl = await checkRateLimit(request, env, ADMIN_RATE_LIMIT_OPTIONS);
        if (!rl.allowed) return rl.response;
        return handleAdminStoreMarketingReferralSave(request, env, parsedBody.body || {}, ctx);
      }

      if (path === '/admin/store/marketing/referrals' && method === 'DELETE') {
        const parsedBody = await parseJsonRequestBody(request, env, {
          maxBytes: MAX_STANDARD_JSON_BODY_BYTES,
          privateResponse: true,
          emptyValue: {}
        });
        if (!parsedBody.ok) return parsedBody.response;
        const rl = await checkRateLimit(request, env, ADMIN_RATE_LIMIT_OPTIONS);
        if (!rl.allowed) return rl.response;
        return handleAdminStoreMarketingReferralDelete(request, env, parsedBody.body || {}, ctx);
      }

      if (path === '/admin/store/marketing/draft' && method === 'GET') {
        return handleAdminStoreMarketingDraftRead(request, env);
      }

      if (path === '/admin/store/marketing/draft' && method === 'POST') {
        const parsedBody = await parseJsonRequestBody(request, env, {
          maxBytes: MAX_STANDARD_JSON_BODY_BYTES,
          privateResponse: true,
          emptyValue: {}
        });
        if (!parsedBody.ok) return parsedBody.response;
        const rl = await checkRateLimit(request, env, ADMIN_RATE_LIMIT_OPTIONS);
        if (!rl.allowed) return rl.response;
        return handleAdminStoreMarketingDraftSave(request, env, parsedBody.body || {});
      }

      if (path === '/admin/store/marketing/draft' && method === 'DELETE') {
        const parsedBody = await parseJsonRequestBody(request, env, {
          maxBytes: MAX_STANDARD_JSON_BODY_BYTES,
          privateResponse: true,
          emptyValue: {}
        });
        if (!parsedBody.ok) return parsedBody.response;
        const rl = await checkRateLimit(request, env, ADMIN_RATE_LIMIT_OPTIONS);
        if (!rl.allowed) return rl.response;
        return handleAdminStoreMarketingDraftDelete(request, env, parsedBody.body || {});
      }

      if (path === '/admin/store/products' && method === 'GET') {
        return handleAdminStoreProducts(request, env);
      }

      if (path === '/admin/store/products/media' && method === 'GET') {
        return handleAdminStoreProductMedia(request, env);
      }

      if (path === '/admin/store/products/media/optimize' && method === 'POST') {
        return handleAdminStoreProductMediaOptimize(request, env);
      }

      if (path === '/admin/store/products/address-lookup' && method === 'GET') {
        const rl = await checkRateLimit(request, env, {
          ...RATE_LIMITS.adminAddressLookup,
          privateResponse: true
        });
        if (!rl.allowed) return rl.response;
        return handleAdminStoreProductAddressLookup(request, env);
      }

      if (path === '/admin/store/products/preview' && method === 'POST') {
        const rl = await checkRateLimit(request, env, ADMIN_PRODUCT_PREVIEW_RATE_LIMIT_OPTIONS);
        if (!rl.allowed) return rl.response;
        return handleAdminStoreProductPreview(request, env);
      }

      if (path === '/admin/store/products/publish' && method === 'POST') {
        const rl = await checkRateLimit(request, env, ADMIN_PRODUCT_PUBLISH_RATE_LIMIT_OPTIONS);
        if (!rl.allowed) return rl.response;
        return handleAdminStoreProductPublish(request, env);
      }

      if (path === '/admin/store/products/bulk-publish' && method === 'POST') {
        const rl = await checkRateLimit(request, env, ADMIN_PRODUCT_PUBLISH_RATE_LIMIT_OPTIONS);
        if (!rl.allowed) return rl.response;
        return handleAdminStoreProductBulkPublish(request, env);
      }

      if (path === '/admin/store/products/order' && method === 'POST') {
        const rl = await checkRateLimit(request, env, ADMIN_PRODUCT_PUBLISH_RATE_LIMIT_OPTIONS);
        if (!rl.allowed) return rl.response;
        return handleAdminStoreProductOrderPublish(request, env);
      }

      if (path === '/admin/store/deployments/status' && method === 'GET') {
        return handleAdminStoreDeploymentStatus(request, env);
      }

      if (path === '/admin/store/coupons' && method === 'GET') {
        return handleAdminStoreCoupons(request, env);
      }

      if (path === '/admin/store/coupons' && method === 'POST') {
        const rl = await checkRateLimit(request, env, ADMIN_RATE_LIMIT_OPTIONS);
        if (!rl.allowed) return rl.response;
        return handleAdminStoreCouponSave(request, env);
      }

      if (path === '/admin/store/coupons/delete' && method === 'POST') {
        const rl = await checkRateLimit(request, env, ADMIN_RATE_LIMIT_OPTIONS);
        if (!rl.allowed) return rl.response;
        return handleAdminStoreCouponDelete(request, env);
      }

      if (path === '/admin/store/downloads' && method === 'GET') {
        return handleAdminStoreDownloads(request, env, ctx);
      }

      if (path === '/admin/store/downloads/upload' && method === 'POST') {
        const rl = await checkRateLimit(request, env, ADMIN_RATE_LIMIT_OPTIONS);
        if (!rl.allowed) return rl.response;
        return handleAdminStoreDownloadUpload(request, env, ctx);
      }

      if (path === '/admin/store/downloads/create' && method === 'POST') {
        const rl = await checkRateLimit(request, env, ADMIN_RATE_LIMIT_OPTIONS);
        if (!rl.allowed) return rl.response;
        return handleAdminStoreDownloadCreate(request, env, ctx);
      }

      if (path === '/admin/store/downloads/delete' && method === 'POST') {
        const rl = await checkRateLimit(request, env, ADMIN_RATE_LIMIT_OPTIONS);
        if (!rl.allowed) return rl.response;
        return handleAdminStoreDownloadDelete(request, env, ctx);
      }

      if (path === '/admin/store/inventory' && method === 'GET') {
        return handleAdminStoreInventory(request, env, ctx);
      }

      if (path === '/admin/store/inventory' && method === 'POST') {
        const rl = await checkRateLimit(request, env, ADMIN_RATE_LIMIT_OPTIONS);
        if (!rl.allowed) return rl.response;
        return handleAdminStoreInventoryMutation(request, env, ctx);
      }

      if (path === '/admin/store/recovery/inventory-reconciliation' && method === 'POST') {
        const parsedBody = await parseJsonRequestBody(request, env, {
          maxBytes: MAX_STANDARD_JSON_BODY_BYTES,
          privateResponse: true,
          emptyValue: {}
        });
        if (!parsedBody.ok) return parsedBody.response;
        const rl = await checkRateLimit(request, env, ADMIN_RATE_LIMIT_OPTIONS);
        if (!rl.allowed) return rl.response;
        return handleAdminStoreInventoryRecoveryReconciliation(request, env, parsedBody.body || {}, ctx);
      }

      if (path === '/admin/store/orders/download-access' && method === 'POST') {
        const parsedBody = await parseJsonRequestBody(request, env, {
          maxBytes: MAX_STANDARD_JSON_BODY_BYTES,
          privateResponse: true,
          emptyValue: {}
        });
        if (!parsedBody.ok) return parsedBody.response;
        const rl = await checkRateLimit(request, env, ADMIN_RATE_LIMIT_OPTIONS);
        if (!rl.allowed) return rl.response;
        return handleAdminStoreOrderDownloadAccess(request, env, parsedBody.body || {}, ctx);
      }

      if (path === '/admin/store/orders/check-in' && method === 'POST') {
        const parsedBody = await parseJsonRequestBody(request, env, {
          maxBytes: MAX_STANDARD_JSON_BODY_BYTES,
          privateResponse: true,
          emptyValue: {}
        });
        if (!parsedBody.ok) return parsedBody.response;
        const rl = await checkRateLimit(request, env, ADMIN_RATE_LIMIT_OPTIONS);
        if (!rl.allowed) return rl.response;
        return handleAdminStoreOrderCheckIn(request, env, parsedBody.body || {}, ctx);
      }

      if (path === '/admin/add-ons/inventory' && method === 'GET') {
        return handleAdminAddOnInventory(request, env);
      }

      if (path === '/admin/add-ons/inventory' && method === 'POST') {
        const rl = await checkRateLimit(request, env, ADMIN_RATE_LIMIT_OPTIONS);
        if (!rl.allowed) return rl.response;
        return handleAdminAddOnInventoryMutation(request, env);
      }

      if ((path === '/api/cart/validate' || path === '/cart/validate') && method === 'POST') {
        const bodyLimit = requireBodySizeWithinLimit(request, env, MAX_STANDARD_JSON_BODY_BYTES, { privateResponse: true });
        if (!bodyLimit.ok) return bodyLimit.response;
        const rl = await checkRateLimit(request, env, {
          ...RATE_LIMITS.cartValidate,
          privateResponse: true
        });
        if (!rl.allowed) return rl.response;
        return withObservedOperation(env, ctx, 'store_cart_validate', () => handleStoreCartValidate(request, env));
      }

      if (path === '/api/store/inventory' && method === 'GET') {
        return handleGetPublicStoreInventory(request, env, ctx);
      }

      if (/^\/api\/checkout\/(hold|status|extend|release)$/.test(path) && method === 'POST') {
        return handleStoreCheckoutHold(request, env, path.split('/').pop());
      }

      if ((path === '/api/checkout/intent' || path === '/checkout/intent') && method === 'POST') {
        const bodyLimit = requireBodySizeWithinLimit(request, env, MAX_STANDARD_JSON_BODY_BYTES, { privateResponse: true });
        if (!bodyLimit.ok) return bodyLimit.response;
        return withObservedOperation(env, ctx, 'store_checkout_intent', () => handleStoreCheckoutIntent(request, env, ctx));
      }

      if (path === '/abandoned-cart/unsubscribe' && method === 'GET') {
        return handleAbandonedCartUnsubscribe(request, env);
      }

      if (path === '/event-followup/unsubscribe' && (method === 'GET' || method === 'POST')) {
        return handleStoreEventFollowupUnsubscribe(request, env);
      }

      if (path === '/abandoned-cart/resume' && method === 'GET') {
        const rl = await checkRateLimit(request, env, {
          ...RATE_LIMITS.orderRead,
          privateResponse: true
        });
        if (!rl.allowed) return rl.response;
        return handleAbandonedCartResume(request, env);
      }

      if (path === '/api/orders/lookup' && method === 'POST') {
        const bodyLimit = requireBodySizeWithinLimit(request, env, MAX_STANDARD_JSON_BODY_BYTES, { privateResponse: true });
        if (!bodyLimit.ok) return bodyLimit.response;
        const rl = await checkRateLimit(request, env, {
          ...RATE_LIMITS.orderLookup,
          privateResponse: true
        });
        if (!rl.allowed) return rl.response;
        return withObservedOperation(env, ctx, 'store_order_lookup_request', () => handleStoreOrderLookupRequest(request, env, ctx));
      }

      if (path === '/api/orders/lookup' && method === 'GET') {
        const rl = await checkRateLimit(request, env, {
          ...RATE_LIMITS.orderLookup,
          privateResponse: true
        });
        if (!rl.allowed) return rl.response;
        return withObservedOperation(env, ctx, 'store_order_lookup_consume', () => handleStoreOrderLookupConsume(request, env));
      }

      const softwareRoute = path.match(/^\/api\/orders\/(store-order-[a-f0-9]{64})\/software\/(status|recover|cancel|card-setup|card-complete|invoice-page|download|administration|invoices)$/);
      if (softwareRoute && ((softwareRoute[2] === 'download' && method === 'GET') || (softwareRoute[2] !== 'download' && method === 'POST'))) {
        return handleStoreSoftwareManagement(request, env, softwareRoute[1], softwareRoute[2]);
      }

      const storeOrderRoute = matchStoreOrderRoute(path);
      if (storeOrderRoute && method === 'GET') {
        const rl = await checkRateLimit(request, env, {
          ...RATE_LIMITS.orderRead,
          privateResponse: true
        });
        if (!rl.allowed) return rl.response;
        return withObservedOperation(env, ctx, 'store_order_fulfillment', () => handleStoreOrderRoute(request, env, storeOrderRoute));
      }

      if (path === '/shipping/quote' && method === 'POST') {
        const bodyLimit = requireBodySizeWithinLimit(request, env, MAX_STANDARD_JSON_BODY_BYTES, { privateResponse: true });
        if (!bodyLimit.ok) return bodyLimit.response;
        return withObservedOperation(env, ctx, 'shipping_quote', () => handleShippingQuote(request, env));
      }

      if (path === '/address/check' && method === 'POST') {
        const bodyLimit = requireBodySizeWithinLimit(request, env, MAX_STANDARD_JSON_BODY_BYTES, { privateResponse: true });
        if (!bodyLimit.ok) return bodyLimit.response;
        const trustedOrigin = requireTrustedSiteOrigin(request, env);
        if (!trustedOrigin.ok) return trustedOrigin.response;
        const rateLimit = await checkRateLimit(request, env, { ...RATE_LIMITS.tax, privateResponse: true });
        if (!rateLimit.allowed) return rateLimit.response;
        const parsed = await parseJsonRequestBody(request, env, { maxBytes: MAX_STANDARD_JSON_BODY_BYTES, privateResponse: true });
        if (!parsed.ok) return parsed.response;
        return privateJsonResponse({
          billing: checkAddressConsistency(parsed.body?.billing),
          shipping: checkAddressConsistency(parsed.body?.shipping)
        }, 200, env);
      }

      if (path === '/tax/quote' && method === 'POST') {
        const bodyLimit = requireBodySizeWithinLimit(request, env, MAX_STANDARD_JSON_BODY_BYTES, { privateResponse: true });
        if (!bodyLimit.ok) return bodyLimit.response;
        return withObservedOperation(env, ctx, 'tax_quote', () => handleTaxQuote(request, env));
      }

      if (path === '/webhooks/stripe' && method === 'POST') {
        const bodyLimit = requireBodySizeWithinLimit(request, env, MAX_STRIPE_WEBHOOK_BODY_BYTES);
        if (!bodyLimit.ok) return bodyLimit.response;
        return handleStripeWebhook(request, env, ctx);
      }

      if (path === '/webhooks/resend' && method === 'POST') {
        const bodyLimit = requireBodySizeWithinLimit(request, env, MAX_STRIPE_WEBHOOK_BODY_BYTES);
        if (!bodyLimit.ok) return bodyLimit.response;
        return handleResendWebhook(request, env);
      }

      if (path === '/admin/rebuild' && method === 'POST') {
        const bodyLimit = requireBodySizeWithinLimit(request, env, MAX_STANDARD_JSON_BODY_BYTES);
        if (!bodyLimit.ok) return bodyLimit.response;
        // SEC-005: Rate limit admin endpoints aggressively
        const rl = await checkRateLimit(request, env, ADMIN_RATE_LIMIT_OPTIONS);
        if (!rl.allowed) return rl.response;
        return handleAdminRebuild(request, env);
      }

      if (path === '/add-ons/inventory' && method === 'GET') {
        return handleGetAddOnInventory(env);
      }

      // Admin: Check cron heartbeat status
      if (path === '/admin/cron/status' && method === 'GET') {
        const rl = await checkRateLimit(request, env, ADMIN_RATE_LIMIT_OPTIONS);
        if (!rl.allowed) return rl.response;
        return handleCronStatus(request, env);
      }

      if (path === '/admin/observability/webhooks' && method === 'GET') {
        const rl = await checkRateLimit(request, env, ADMIN_RATE_LIMIT_OPTIONS);
        if (!rl.allowed) return rl.response;
        return handleWebhookObservability(request, env);
      }

      if (path === '/admin/observability/performance' && method === 'GET') {
        const rl = await checkRateLimit(request, env, ADMIN_RATE_LIMIT_OPTIONS);
        if (!rl.allowed) return rl.response;
        return handlePerformanceObservability(request, env);
      }

      return jsonResponse({ error: 'Not found' }, 404);
    } catch (err) {
      console.error('Worker error:', err);
      return jsonResponse({ error: 'Internal server error' }, 500);
    }
  },

  // Cron trigger:
  // - `* * * * *`: Store background maintenance.
  async scheduled(event, env, ctx) {
    if (recoveryMode(env)) return;
    configureWorkerLogging(env);
    // The scheduled watchdog recovers grant handoffs after alarm retries exhaust.
    if (softwareLicensingEnabled(env)) {
      try { await callComplimentaryLicenses(env, 'drain'); }
      catch { console.error('Software license handoff requires retry'); }
      try { await softwareBillingWatchdog(env, async intent => {
        const result = await confirmStorePaymentIntentOrder(intent, env, ctx);
        if (!result.ok) throw new Error('Software order settlement pending');
      }); }
      catch { console.error('Software billing watchdog requires retry'); }
    }
    const now = new Date();
    const cronExpression = String(event?.cron || '');
    console.log('Scheduled Store task triggered:', now.toISOString());

    if (env.STORE_STATE && shouldRecordCronHeartbeat(cronExpression, now)) {
      await env.STORE_STATE.put('cron:lastRun', now.toISOString(), { expirationTtl: 172800 });
    }

    try {
      const abandonedCartResults = await processAbandonedCartFollowups(env, now);
      if (env.STORE_STATE && abandonedCartResults.attempted) {
        await env.STORE_STATE.put('cron:lastAbandonedCartRun', now.toISOString(), { expirationTtl: 172800 });
      }
      console.log('Store abandoned checkout reminder cron complete:', abandonedCartResults);
    } catch (err) {
      console.error('Store abandoned checkout reminder cron failed:', err);
      if (env.STORE_STATE) {
        await env.STORE_STATE.put('cron:lastError', JSON.stringify({
          at: new Date().toISOString(),
          error: err?.message || String(err)
        }), { expirationTtl: 604800 });
      }
    }

    try {
      const eventReminderResults = await processStoreEventReminders(env, now);
      if (env.STORE_STATE && eventReminderResults.attempted) {
        await env.STORE_STATE.put('cron:lastEventReminderRun', now.toISOString(), { expirationTtl: 172800 });
      }
      console.log('Store event reminder cron complete:', eventReminderResults);
    } catch (err) {
      console.error('Store event reminder cron failed:', err);
      if (env.STORE_STATE) {
        await env.STORE_STATE.put('cron:lastError', JSON.stringify({
          at: new Date().toISOString(),
          error: err?.message || String(err)
        }), { expirationTtl: 604800 });
      }
    }

    try {
      const eventFollowupReconciliation = await reconcileStoreEventFollowupAudiences(env, now);
      const eventFollowupResults = await processStoreEventFollowups(env, now);
      if (env.STORE_STATE && (eventFollowupReconciliation.attempted || eventFollowupResults.attempted)) {
        await env.STORE_STATE.put('cron:lastEventFollowupRun', now.toISOString(), { expirationTtl: 172800 });
      }
      console.log('Store event follow-up cron complete:', {
        reconciliation: eventFollowupReconciliation,
        delivery: eventFollowupResults
      });
    } catch (err) {
      console.error('Store event follow-up cron failed:', err);
      if (env.STORE_STATE) {
        await env.STORE_STATE.put('cron:lastError', JSON.stringify({
          at: new Date().toISOString(),
          error: err?.message || String(err)
        }), { expirationTtl: 604800 });
      }
    }

    if (emailOutboxEnabled(env)) {
      try {
        const reports = await processProductReports(env, now, {
          loadOrders: async () => {
            const listed = await listAdminStoreOrderKeys(env);
            if (!listed.ok || listed.truncated) throw new Error('Product reports require a complete order scan');
            const orders = [];
            for (let offset = 0; offset < listed.keys.length; offset += ADMIN_STORE_ORDER_BULK_READ_LIMIT) {
              const batch = await readAdminStoreOrderBatch(env, listed.keys.slice(offset, offset + ADMIN_STORE_ORDER_BULK_READ_LIMIT));
              if (batch.some((order) => !order)) throw new Error('Product report order read incomplete');
              orders.push(...batch);
            }
            return orders;
          },
          enqueue: enqueueEmailOutbox
        });
        if (reports.attempted) console.log('Store daily product reports queued:', reports);
      } catch (err) {
        console.error('Store daily product reports failed:', err);
        await env.STORE_STATE.put('cron:lastError', JSON.stringify({
          at: now.toISOString(), error: err?.message || String(err)
        }), { expirationTtl: 604800 });
      }
    }

    if (emailOutboxEnabled(env)) {
      try {
        const outboxResults = await processEmailOutbox(env);
        console.log('Store email outbox cron complete:', outboxResults);
      } catch (err) {
        console.error('Store email outbox cron failed:', err);
        if (env.STORE_STATE) {
          await env.STORE_STATE.put('cron:lastError', JSON.stringify({
            at: new Date().toISOString(),
            error: err?.message || String(err)
          }), { expirationTtl: 604800 });
        }
      }
    }

    const paymentReconciliationEnabled = env.PAYMENT_RECONCILIATION_ENABLED === undefined
      ? getAppMode(env) === 'live'
      : String(env.PAYMENT_RECONCILIATION_ENABLED).trim().toLowerCase() === 'true';
    if (paymentReconciliationEnabled && getStripeKey(env)) {
      try {
        const reconciliation = await reconcileIndexedStorePayments(env, {
          now,
          source: 'scheduled',
          stripeSecretKey: getStripeKey(env)
        });
        console.log('Store payment reconciliation cron complete:', reconciliation);
      } catch (err) {
        console.error('Store payment reconciliation cron failed:', err);
        if (env.STORE_STATE) {
          await env.STORE_STATE.put('cron:lastError', JSON.stringify({
            at: new Date().toISOString(),
            error: err?.message || String(err)
          }), { expirationTtl: 604800 });
        }
      }
    }
  }
};

function getStoreOrderEmailSentKey(orderToken) {
  return `store-order-email-sent:${String(orderToken || '').trim()}`;
}

async function buildStoreOrderEmailPayload(env, storedOrder = {}) {
  const orderDraft = storedOrder.orderDraft || {};
  const email = String(orderDraft.customer?.email || '').trim().toLowerCase();
  if (!email || !isValidEmail(email)) return null;
  const attachments = isStoreOrderFulfillmentReady(storedOrder)
    ? await buildStoreOrderEventEmailAttachments(env, storedOrder, { calendarMethod: 'REQUEST' })
    : [];

  return {
    email,
    orderToken: storedOrder.orderToken || orderDraft.orderToken || '',
    orderDraft,
    payment: storedOrder.payment || {},
    preferredLang: orderDraft.preferredLang || storedOrder.preferredLang || DEFAULT_I18N_LANG,
    attachments
  };
}

async function updateStoreOrderEmailDeliveryState(env, orderToken, updates = {}) {
  const normalizedOrderToken = String(orderToken || '').trim();
  if (!env.STORE_STATE || !normalizedOrderToken || !updates || typeof updates !== 'object') return;

  const storageKey = getStoreOrderStorageKey(normalizedOrderToken);
  if (!storageKey) return;

  const storedOrder = await env.STORE_STATE.get(storageKey, { type: 'json' });
  if (!storedOrder) return;

  await env.STORE_STATE.put(storageKey, JSON.stringify({
    ...storedOrder,
    ...updates,
    updatedAt: updates.updatedAt || storedOrder.updatedAt || new Date().toISOString()
  }));
}

async function attemptStoreOrderEmailDelivery(env, storedOrder = {}) {
  const orderToken = String(storedOrder.orderToken || storedOrder.orderDraft?.orderToken || '').trim();
  if (!env?.RESEND_API_KEY && !storeEmailDryRunEnabled(env)) {
    return { ok: true, skipped: 'email_not_configured' };
  }

  const payload = await buildStoreOrderEmailPayload(env, storedOrder);
  if (!orderToken || !payload) {
    return { ok: true, skipped: 'missing_email' };
  }

  const sentKey = getStoreOrderEmailSentKey(orderToken);
  if (env.STORE_STATE && await env.STORE_STATE.get(sentKey)) {
    return { ok: true, skipped: 'already_sent' };
  }

  try {
    const result = emailOutboxEnabled(env)
      ? await enqueueEmailOutbox(env, {
          kind: 'store_order',
          payload,
          dedupeKey: orderToken,
          orderToken
        })
      : await sendStoreOrderEmail(env, payload);
    if (result?.sent === false) {
      throw new Error(result.reason || 'Store order email was not sent');
    }

    const sentAt = new Date().toISOString();
    if (env.STORE_STATE && !result?.queued) {
      await env.STORE_STATE.put(sentKey, 'sent', { expirationTtl: 30 * 24 * 60 * 60 });
    }
    await updateStoreOrderEmailDeliveryState(env, orderToken, {
      emailQueued: result?.queued === true,
      emailSent: result?.queued === true ? false : true,
      emailOutboxJobId: result?.jobId || null,
      emailDryRun: result?.dryRun === true,
      emailError: null,
      ...(result?.queued ? { emailQueuedAt: sentAt } : { emailSentAt: sentAt }),
      updatedAt: sentAt
    });

    return { ok: true, queued: result?.queued === true, jobId: result?.jobId || '' };
  } catch (err) {
    const failedAt = new Date().toISOString();
    const message = err?.message || 'Unknown Store order email error';
    await updateStoreOrderEmailDeliveryState(env, orderToken, {
      emailSent: false,
      emailError: message,
      emailAttemptedAt: failedAt,
      updatedAt: failedAt
    });

    return { ok: false, error: message };
  }
}

function queueStoreOrderEmailDelivery(ctx, env, storedOrder = {}) {
  const orderToken = String(storedOrder.orderToken || storedOrder.orderDraft?.orderToken || '').trim();
  queueBackgroundTask(
    ctx,
    attemptStoreOrderEmailDelivery(env, storedOrder).then((result) => {
      if (result && result.ok === false) {
        console.error('Store order email failed:', {
          orderToken,
          error: result.error
        });
      }
    }),
    `store order email (${orderToken || 'unknown'})`
  );
}

function logStoreOrderEmailDeliveryFailure(label, orderToken, result) {
  if (result && result.ok === false) {
    console.error(`${label} failed:`, {
      orderToken,
      error: result.error
    });
  }
}

function queueStoreOrderEmailDeliveries(ctx, env, storedOrder = {}) {
  const orderToken = String(storedOrder.orderToken || storedOrder.orderDraft?.orderToken || '').trim();
  queueBackgroundTask(
    ctx,
    (async () => {
      const customerResult = await attemptStoreOrderEmailDelivery(env, storedOrder).catch((err) => ({
        ok: false,
        error: err?.message || 'Unknown Store order email error'
      }));
      logStoreOrderEmailDeliveryFailure('Store order email', orderToken, customerResult);

      const adminResult = await attemptStoreOrderAdminNotificationDelivery(env, storedOrder).catch((err) => ({
        ok: false,
        error: err?.message || 'Unknown Store order admin notification error'
      }));
      logStoreOrderEmailDeliveryFailure('Store order admin notification', orderToken, adminResult);
    })(),
    `store order email deliveries (${orderToken || 'unknown'})`
  );
}

function getStoreOrderAdminEmailSentKey(orderToken, emailHash) {
  return `store-order-admin-email-sent:${String(orderToken || '').trim()}:${String(emailHash || '').trim().toLowerCase()}`;
}

async function getStoreOrderSuperAdminRecipients(env) {
  const users = await getEffectiveAdminUsers(env);
  return Array.from(new Set((Array.isArray(users) ? users : [])
    .filter((user) => user?.role === 'super_admin')
    .map((user) => normalizeStoreOrderLookupEmail(user.email))
    .filter(Boolean)));
}

async function buildStoreOrderAdminNotificationPayloads(env, storedOrder = {}) {
  const recipients = await getStoreOrderSuperAdminRecipients(env);
  const orderDraft = storedOrder.orderDraft || {};
  return recipients.map((email) => ({
    email,
    orderToken: storedOrder.orderToken || orderDraft.orderToken || '',
    orderDraft,
    payment: storedOrder.payment || {},
    preferredLang: orderDraft.preferredLang || storedOrder.preferredLang || DEFAULT_I18N_LANG
  }));
}

async function buildAuthenticatedStoreOrderAdminNotificationPayload(env, payload = {}) {
  const adminUrl = await createAdminLoginUrl(env, {
    email: payload.email,
    preferredLang: payload.preferredLang || DEFAULT_I18N_LANG,
    params: { tab: 'store-orders' },
    source: 'store_order_admin_notification'
  });
  if (!adminUrl) {
    throw new Error('Authenticated admin order link could not be created');
  }
  return { ...payload, adminUrl };
}

async function attemptStoreOrderAdminNotificationDelivery(env, storedOrder = {}) {
  const orderToken = String(storedOrder.orderToken || storedOrder.orderDraft?.orderToken || '').trim();
  if (!env?.RESEND_API_KEY && !storeEmailDryRunEnabled(env)) {
    return { ok: true, skipped: 'email_not_configured' };
  }
  if (!orderToken) {
    return { ok: true, skipped: 'missing_order_token' };
  }

  const payloads = await buildStoreOrderAdminNotificationPayloads(env, storedOrder);
  if (!payloads.length) {
    return { ok: true, skipped: 'missing_super_admin_recipients' };
  }

  const sent = [];
  const skipped = [];
  const failed = [];

  for (const payload of payloads) {
    const emailHash = await sha256HexString(payload.email);
    const sentKey = getStoreOrderAdminEmailSentKey(orderToken, emailHash);
    if (env.STORE_STATE && await env.STORE_STATE.get(sentKey)) {
      skipped.push(payload.email);
      continue;
    }

    try {
      const authenticatedPayload = await buildAuthenticatedStoreOrderAdminNotificationPayload(env, payload);
      const result = await sendStoreOrderAdminNotificationEmail(env, authenticatedPayload);
      if (result?.sent === false) {
        throw new Error(result.reason || 'Store order admin notification was not sent');
      }
      if (env.STORE_STATE) {
        await env.STORE_STATE.put(sentKey, 'sent', { expirationTtl: 30 * 24 * 60 * 60 });
      }
      sent.push({
        email: payload.email,
        dryRun: result?.dryRun === true
      });
    } catch (err) {
      failed.push({
        email: payload.email,
        error: err?.message || 'Unknown Store order admin notification error'
      });
    }
  }

  const sentEmails = sent.map((entry) => entry.email);
  const notified = Array.from(new Set([...sentEmails, ...skipped]));
  const now = new Date().toISOString();
  await updateStoreOrderEmailDeliveryState(env, orderToken, {
    adminNotificationEmailSent: notified.length > 0 && failed.length === 0,
    adminNotificationEmailRecipients: notified,
    adminNotificationEmailSkippedRecipients: skipped,
    adminNotificationEmailErrors: failed,
    adminNotificationEmailAttemptedAt: now,
    ...(sent.length ? { adminNotificationEmailDryRun: sent.every((entry) => entry.dryRun === true) } : {}),
    ...(sent.length ? { adminNotificationEmailSentAt: now } : {}),
    updatedAt: now
  });

  if (failed.length) {
    return {
      ok: false,
      error: failed.map((failure) => `${failure.email}: ${failure.error}`).join('; '),
      sent,
      failed
    };
  }

  return { ok: true, sent: sentEmails, skipped };
}

function queueStoreOrderAdminNotificationDelivery(ctx, env, storedOrder = {}) {
  const orderToken = String(storedOrder.orderToken || storedOrder.orderDraft?.orderToken || '').trim();
  queueBackgroundTask(
    ctx,
    attemptStoreOrderAdminNotificationDelivery(env, storedOrder).then((result) => {
      if (result && result.ok === false) {
        console.error('Store order admin notification failed:', {
          orderToken,
          error: result.error
        });
      }
    }),
    `store order admin notification (${orderToken || 'unknown'})`
  );
}

const STORE_ORDER_TOKEN_PATTERN = /^store-order-[a-z0-9_-]+$/i;
const STORE_ORDER_EMAIL_INDEX_TTL_SECONDS = 400 * 24 * 60 * 60;
const STORE_ORDER_EMAIL_INDEX_LIMIT = 50;
const STORE_ORDER_EMAIL_INDEX_PREFIX = 'store-order-email:';
const STORE_ORDER_LOOKUP_TOKEN_PREFIX = 'store-order-lookup:';
const STORE_ORDER_LOOKUP_TOKEN_TTL_SECONDS = 15 * 60;
const STORE_ORDER_LOOKUP_SCOPE = 'store_order_lookup';
const STORE_FULFILLMENT_TOKEN_TTL_SECONDS = 72 * 60 * 60;
const STORE_DOWNLOAD_FAILURE_LIMIT = 10;
const STORE_DOWNLOAD_FAILURE_WINDOW_SECONDS = 15 * 60;
const STORE_DOWNLOAD_SOFT_LOCK_SECONDS = 30 * 60;
const STORE_DOWNLOAD_ABUSE_SUMMARY_TTL_SECONDS = 30 * 24 * 60 * 60;
const STORE_EVENT_ADDRESS_LOOKUP_CACHE_PREFIX = 'store-event-address-lookup:';
const STORE_EVENT_ADDRESS_LOOKUP_CACHE_TTL_SECONDS = 24 * 60 * 60;

function normalizeStoreOrderLookupEmail(value) {
  const email = String(value || '').trim().toLowerCase();
  return email && isValidEmail(email) ? email : '';
}

async function sha256HexString(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(value || '')));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function getStoreOrderEmailIndexKey(emailHash) {
  const normalizedHash = String(emailHash || '').trim().toLowerCase();
  return /^[a-f0-9]{64}$/.test(normalizedHash) ? `${STORE_ORDER_EMAIL_INDEX_PREFIX}${normalizedHash}` : '';
}

async function getStoreOrderEmailHash(email) {
  const normalizedEmail = normalizeStoreOrderLookupEmail(email);
  return normalizedEmail ? sha256HexString(normalizedEmail) : '';
}

function getStoreOrderLookupTokenKey(jti) {
  const normalizedJti = String(jti || '').trim().toLowerCase();
  return /^[a-z0-9_-]{8,96}$/.test(normalizedJti) ? `${STORE_ORDER_LOOKUP_TOKEN_PREFIX}${normalizedJti}` : '';
}

function createStoreOrderLookupJti() {
  if (typeof crypto?.randomUUID === 'function') {
    return crypto.randomUUID().toLowerCase();
  }

  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return base64urlEncodeBytes(bytes).toLowerCase();
}

function getStoreOrderLookupSecret(env = {}) {
  return String(
    env.STORE_ORDER_LOOKUP_SECRET ||
    env.STORE_FULFILLMENT_SECRET ||
    env.MAGIC_LINK_SECRET ||
    env.STORE_DOWNLOAD_SECRET ||
    ''
  ).trim();
}

function getAbandonedCartKey(orderToken) {
  return `${ABANDONED_CART_PREFIX}${String(orderToken || '').trim()}`;
}

function getAbandonedCartResumeKey(orderToken) {
  return `${ABANDONED_CART_RESUME_PREFIX}${String(orderToken || '').trim()}`;
}

function getAbandonedCartSentKey(emailHash, cartHash) {
  return `${ABANDONED_CART_SENT_PREFIX}${String(emailHash || '').trim()}:${String(cartHash || '').trim()}`;
}

function getAbandonedCartSuppressionKey(emailHash) {
  return `${ABANDONED_CART_SUPPRESSED_PREFIX}${String(emailHash || '').trim()}`;
}

function getAbandonedCartTokenSecret(env = {}) {
  return String(
    env.ABANDONED_CART_TOKEN_SECRET ||
    env.CHECKOUT_INTENT_SECRET ||
    env.MAGIC_LINK_SECRET ||
    ''
  ).trim();
}

function getAbandonedCartDelayMs(env = {}) {
  const raw = Number.parseInt(String(env.ABANDONED_CART_DELAY_MS || ''), 10);
  if (Number.isFinite(raw) && raw >= 0) return Math.min(raw, 7 * 24 * 60 * 60 * 1000);
  return ABANDONED_CART_DEFAULT_DELAY_MS;
}

function getAbandonedCartBatchSize(env = {}) {
  const raw = Number.parseInt(String(env.ABANDONED_CART_BATCH_SIZE || ''), 10);
  return Math.max(1, Math.min(100, Number.isFinite(raw) ? raw : ABANDONED_CART_DEFAULT_BATCH_SIZE));
}

function stableJsonStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJsonStringify).join(',')}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJsonStringify(value[key])}`).join(',')}}`;
}

function normalizeAbandonedCartEmail(value) {
  const email = String(value || '').trim().toLowerCase();
  return email && isValidEmail(email) ? email : '';
}

function emptyAbandonedCartHealth() {
  return {
    version: 1,
    updatedAt: '',
    queue: {
      hasPending: false,
      nextDueAt: '',
      updatedAt: ''
    },
    totals: {
      queued: 0,
      pending: 0,
      sent: 0,
      skipped: 0,
      failed: 0,
      suppressed: 0,
      completed: 0,
      alreadySent: 0,
      invalid: 0
    },
    recentOutcomes: []
  };
}

function publicAbandonedCartOutcome(outcome = {}) {
  if (!outcome || typeof outcome !== 'object') return null;
  const type = String(outcome.type || '').trim();
  const reason = String(outcome.reason || '').trim();
  if (!type) return null;
  const publicOutcome = {
    at: String(outcome.at || ''),
    type,
    reason,
    itemCount: Math.max(0, Number(outcome.itemCount || 0) || 0),
    totalCents: Math.max(0, Number(outcome.totalCents || 0) || 0)
  };
  const email = normalizeAbandonedCartEmail(outcome.email);
  const emailHash = String(outcome.emailHash || '').trim().toLowerCase();
  if (type === 'suppressed' && reason === 'admin_suppression' && email) publicOutcome.email = email;
  if (type === 'suppressed' && reason === 'admin_suppression' && /^[a-f0-9]{64}$/.test(emailHash)) {
    publicOutcome.emailHash = emailHash;
  }
  return publicOutcome;
}

function normalizeAbandonedCartHealth(value) {
  const base = emptyAbandonedCartHealth();
  if (!value || typeof value !== 'object') return base;
  const totals = { ...base.totals };
  for (const key of Object.keys(totals)) {
    totals[key] = Math.max(0, Number(value?.totals?.[key] || 0) || 0);
  }
  return {
    version: 1,
    updatedAt: String(value.updatedAt || ''),
    queue: {
      hasPending: value?.queue?.hasPending === true,
      nextDueAt: String(value?.queue?.nextDueAt || ''),
      updatedAt: String(value?.queue?.updatedAt || '')
    },
    totals,
    recentOutcomes: Array.isArray(value.recentOutcomes)
      ? value.recentOutcomes.slice(0, 20).map(publicAbandonedCartOutcome).filter(Boolean)
      : []
  };
}

function incrementAbandonedCartCounter(target, key, delta = 1) {
  if (!target || !Object.prototype.hasOwnProperty.call(target, key)) return;
  target[key] = Math.max(0, Number(target[key] || 0) + delta);
}

function applyAbandonedCartHealthEvent(summary, event = {}) {
  const now = String(event.at || new Date().toISOString());
  const type = String(event.type || '').trim();
  const reason = String(event.reason || '').trim();
  const counter = String(event.counter || '').trim();
  const pendingDelta = Number(event.pendingDelta || 0) || 0;

  summary.updatedAt = now;
  if (event.queue) {
    summary.queue = {
      hasPending: event.queue.hasPending === true,
      nextDueAt: String(event.queue.nextDueAt || ''),
      updatedAt: now
    };
  }
  if (counter) incrementAbandonedCartCounter(summary.totals, counter, 1);
  if (pendingDelta) incrementAbandonedCartCounter(summary.totals, 'pending', pendingDelta);
  if (type) {
    const record = event.record || {};
    const outcome = publicAbandonedCartOutcome({
      at: now,
      type,
      reason,
      email: event.email || record.email || '',
      emailHash: event.emailHash || record.emailHash || '',
      itemCount: event.itemCount ?? record.itemCount,
      totalCents: event.totalCents ?? record.amountCents
    });
    if (outcome) summary.recentOutcomes = [outcome, ...(summary.recentOutcomes || [])].slice(0, 20);
  }
}

async function updateAbandonedCartHealth(env, event = {}) {
  if (!env?.STORE_STATE) return null;
  const summary = normalizeAbandonedCartHealth(
    await env.STORE_STATE.get(ABANDONED_CART_HEALTH_KEY, { type: 'json' })
  );
  for (const item of Array.isArray(event) ? event : [event]) {
    applyAbandonedCartHealthEvent(summary, item || {});
  }
  await env.STORE_STATE.put(ABANDONED_CART_HEALTH_KEY, JSON.stringify(summary), {
    expirationTtl: ABANDONED_CART_SENT_TTL_SECONDS
  });
  return summary;
}

function normalizeAbandonedCartQueueState(value) {
  if (!value || typeof value !== 'object') return null;
  return {
    hasPending: value.hasPending === true,
    nextDueAt: String(value.nextDueAt || '')
  };
}

async function writeAbandonedCartQueueState(env, hasPending, nextDueAt = '') {
  if (!env?.STORE_STATE) return;
  await env.STORE_STATE.put(ABANDONED_CART_QUEUE_STATE_KEY, JSON.stringify({
    version: 1,
    hasPending: hasPending === true,
    nextDueAt: hasPending === true ? String(nextDueAt || '') : '',
    updatedAt: new Date().toISOString()
  }), {
    expirationTtl: hasPending === true ? ABANDONED_CART_TTL_SECONDS : IDLE_QUEUE_RECHECK_TTL_SECONDS
  });
}

function normalizeStoreEventReminderQueueState(value) {
  if (!value || typeof value !== 'object') return null;
  return {
    hasPending: value.hasPending === true,
    nextDueAt: String(value.nextDueAt || '')
  };
}

async function writeStoreEventReminderQueueState(env, hasPending, nextDueAt = '') {
  if (!env?.STORE_STATE) return;
  await env.STORE_STATE.put(STORE_EVENT_REMINDER_QUEUE_STATE_KEY, JSON.stringify({
    version: 1,
    hasPending: hasPending === true,
    nextDueAt: hasPending === true ? String(nextDueAt || '') : '',
    updatedAt: new Date().toISOString()
  }), {
    expirationTtl: hasPending === true ? STORE_EVENT_REMINDER_TTL_SECONDS : IDLE_QUEUE_RECHECK_TTL_SECONDS
  });
}

function getStoreEventReminderBatchSize(env = {}) {
  const raw = Number.parseInt(String(env.STORE_EVENT_REMINDER_BATCH_SIZE || ''), 10);
  return Math.max(1, Math.min(100, Number.isFinite(raw) ? raw : STORE_EVENT_REMINDER_DEFAULT_BATCH_SIZE));
}

function getStoreEventReminderKey(record = {}) {
  const dueMs = parseTimestampMs(record.sendAfter) || 0;
  return `${STORE_EVENT_REMINDER_PREFIX}${String(dueMs).padStart(13, '0')}:${normalizeStoreFulfillmentId(record.orderToken)}:${normalizeStoreFulfillmentId(record.itemId)}:${normalizeStoreFulfillmentId(record.offsetKey)}`;
}

function getStoreEventReminderSentKey(orderToken, itemId, offsetKey) {
  return `${STORE_EVENT_REMINDER_SENT_PREFIX}${normalizeStoreFulfillmentId(orderToken)}:${normalizeStoreFulfillmentId(itemId)}:${normalizeStoreFulfillmentId(offsetKey)}`;
}

function buildStoreOrderSuccessUrl(env = {}, orderToken = '') {
  const siteBase = getSiteBase(env) || getWorkerBase(env) || DEFAULT_SITE_BASE;
  try {
    const url = new URL('/order-success/', siteBase);
    if (orderToken) url.searchParams.set('orderToken', orderToken);
    return url.href;
  } catch {
    return '';
  }
}

function getStoreEventReminderRetryDelayMs(attempts) {
  return Math.min(
    24 * 60 * 60 * 1000,
    Math.max(15 * 60 * 1000, (2 ** Math.min(Number(attempts || 0) || 0, 6)) * 15 * 60 * 1000)
  );
}

async function buildStoreEventReminderRecords(storedOrder = {}, now = new Date()) {
  const orderDraft = storedOrder.orderDraft || {};
  const orderToken = String(storedOrder.orderToken || orderDraft.orderToken || '').trim();
  const email = normalizeAbandonedCartEmail(orderDraft.customer?.email);
  const items = Array.isArray(orderDraft.items) ? orderDraft.items : [];
  const nowMs = now instanceof Date && Number.isFinite(now.getTime()) ? now.getTime() : Date.now();
  if (!orderToken || !email || !isStoreOrderFulfillmentReady(storedOrder)) return [];

  const emailHash = await sha256HexString(email);
  const records = [];
  for (let index = 0; index < items.length; index++) {
    const item = items[index] || {};
    if (!isStoreTicketLikeItem(item)) continue;

    const event = summarizeStoreEventDetails(item.eventDetails);
    const startsAtMs = parseTimestampMs(event?.startsAt);
    if (!Number.isFinite(startsAtMs) || startsAtMs <= nowMs) continue;

    const itemId = getStoreFulfillmentId(item, index);
    for (const offset of STORE_EVENT_REMINDER_OFFSETS) {
      const sendAfterMs = startsAtMs - offset.ms;
      if (sendAfterMs <= nowMs) continue;
      records.push({
        version: 1,
        status: 'pending',
        orderToken,
        itemId,
        email,
        emailHash,
        preferredLang: orderDraft.preferredLang || storedOrder.preferredLang || DEFAULT_I18N_LANG,
        productId: item.productId || '',
        variantId: item.variantId || '',
        sku: item.sku || '',
        eventTitle: item.name || item.sku || 'Store event',
        startsAt: event?.startsAt || '',
        endsAt: event?.endsAt || '',
        venue: event?.venue || '',
        address: event?.address || '',
        quantity: Math.max(1, Number(item.quantity || 1) || 1),
        offsetKey: offset.key,
        offsetLabel: offset.label,
        sendAfter: new Date(sendAfterMs).toISOString(),
        createdAt: new Date(nowMs).toISOString(),
        attempts: 0,
        lastError: ''
      });
    }
  }
  return records;
}

async function queueStoreEventReminders(env, storedOrder = {}, now = new Date()) {
  if (!env?.STORE_STATE) return { queued: 0, skipped: 0 };
  const records = await buildStoreEventReminderRecords(storedOrder, now);
  let queued = 0;
  let skipped = 0;
  let nextDueAt = '';

  for (const record of records) {
    const sentKey = getStoreEventReminderSentKey(record.orderToken, record.itemId, record.offsetKey);
    if (await env.STORE_STATE.get(sentKey)) {
      skipped += 1;
      continue;
    }
    const key = getStoreEventReminderKey(record);
    await env.STORE_STATE.put(key, JSON.stringify(record), { expirationTtl: STORE_EVENT_REMINDER_TTL_SECONDS });
    queued += 1;
    if (!nextDueAt || Date.parse(record.sendAfter) < Date.parse(nextDueAt)) nextDueAt = record.sendAfter;
  }

  if (queued > 0) await writeStoreEventReminderQueueState(env, true, nextDueAt);
  return { queued, skipped, nextDueAt };
}

function queueStoreEventRemindersQuietly(ctx, env, storedOrder = {}) {
  const orderToken = String(storedOrder.orderToken || storedOrder.orderDraft?.orderToken || '').trim();
  queueBackgroundTask(
    ctx,
    queueStoreEventReminders(env, storedOrder).catch((error) => {
      console.error('Store event reminder queue failed:', {
        orderToken,
        error: error?.message || String(error)
      });
    }),
    `store event reminders (${orderToken || 'unknown'})`
  );
}

async function processStoreEventReminders(env, now = new Date()) {
  if (!env?.STORE_STATE) {
    return { attempted: false, sent: 0, skipped: 0, failed: 0, checked: 0, skippedReason: 'storage_not_configured' };
  }
  const queueState = normalizeStoreEventReminderQueueState(
    await env.STORE_STATE.get(STORE_EVENT_REMINDER_QUEUE_STATE_KEY, { type: 'json' })
  );
  if (queueState && !queueState.hasPending) {
    return { attempted: false, sent: 0, skipped: 0, failed: 0, checked: 0, skippedReason: 'idle' };
  }
  const nextDueMs = queueState?.nextDueAt ? Date.parse(queueState.nextDueAt) : 0;
  if (Number.isFinite(nextDueMs) && nextDueMs > now.getTime()) {
    return { attempted: false, sent: 0, skipped: 0, failed: 0, checked: 0, skippedReason: 'not_due', nextDueAt: queueState.nextDueAt };
  }

  const listing = await env.STORE_STATE.list({
    prefix: STORE_EVENT_REMINDER_PREFIX,
    limit: getStoreEventReminderBatchSize(env)
  });
  const keys = Array.isArray(listing?.keys) ? listing.keys : [];
  const results = { attempted: keys.length > 0, sent: 0, skipped: 0, failed: 0, checked: 0 };
  let hasPending = listing?.list_complete === false;
  let nextDueAt = '';

  for (const keyInfo of keys) {
    const key = String(keyInfo?.name || '').trim();
    if (!key) continue;
    const record = await env.STORE_STATE.get(key, { type: 'json' });
    results.checked += 1;

    if (!record?.orderToken || !record?.itemId || !record?.offsetKey || !normalizeAbandonedCartEmail(record.email)) {
      await env.STORE_STATE.delete(key);
      results.skipped += 1;
      continue;
    }

    const sendAfterMs = Date.parse(record.sendAfter || '');
    if (Number.isFinite(sendAfterMs) && sendAfterMs > now.getTime()) {
      hasPending = true;
      if (!nextDueAt || sendAfterMs < Date.parse(nextDueAt)) nextDueAt = new Date(sendAfterMs).toISOString();
      continue;
    }

    const sentKey = getStoreEventReminderSentKey(record.orderToken, record.itemId, record.offsetKey);
    if (await env.STORE_STATE.get(sentKey)) {
      await env.STORE_STATE.delete(key);
      results.skipped += 1;
      continue;
    }

    const storedOrder = await env.STORE_STATE.get(getStoreOrderStorageKey(record.orderToken), { type: 'json' });
    const match = storedOrder ? findStoreFulfillmentItem(storedOrder, record.itemId) : null;
    const item = match?.item || null;
    const event = item ? summarizeStoreEventDetails(item.eventDetails) : null;
    const eventStartMs = parseTimestampMs(event?.startsAt);
    if (!storedOrder || !isStoreOrderFulfillmentReady(storedOrder) || !item || !isStoreTicketLikeItem(item) || !Number.isFinite(eventStartMs) || eventStartMs <= now.getTime()) {
      await env.STORE_STATE.delete(key);
      results.skipped += 1;
      continue;
    }

    try {
      const attachments = await buildStoreEventEmailAttachments(env, storedOrder, item, match.itemId, { calendarMethod: 'REQUEST' });
      const reminderPayload = {
        email: record.email,
        orderToken: record.orderToken,
        orderUrl: buildStoreOrderSuccessUrl(env, record.orderToken),
        eventTitle: item.name || record.eventTitle || 'Store event',
        eventTime: formatStoreEventDisplay(event, env),
        venue: event?.venue || record.venue || '',
        address: event?.address || record.address || '',
        reminderLabel: record.offsetLabel || '',
        preferredLang: record.preferredLang || DEFAULT_I18N_LANG,
        attachments
      };
      const result = emailOutboxEnabled(env)
        ? await enqueueEmailOutbox(env, {
            kind: 'store_event_reminder',
            payload: reminderPayload,
            dedupeKey: `${record.orderToken}:${record.itemId}:${record.offsetKey}`,
            orderToken: record.orderToken,
            expiresAt: event?.startsAt || record.startsAt || ''
          })
        : await sendStoreEventReminderEmail(env, reminderPayload);

      if (!result?.sent) throw new Error(result?.reason || 'Event reminder email was not sent');

      await env.STORE_STATE.put(sentKey, now.toISOString(), { expirationTtl: STORE_EVENT_REMINDER_TTL_SECONDS });
      await env.STORE_STATE.delete(key);
      results.sent += 1;
    } catch (error) {
      const attempts = Number(record.attempts || 0) + 1;
      const retryDelayMs = getStoreEventReminderRetryDelayMs(attempts);
      record.attempts = attempts;
      record.lastError = String(error?.message || 'Event reminder send failed').slice(0, 300);
      record.sendAfter = new Date(now.getTime() + retryDelayMs).toISOString();
      await env.STORE_STATE.delete(key);
      await env.STORE_STATE.put(getStoreEventReminderKey(record), JSON.stringify(record), { expirationTtl: STORE_EVENT_REMINDER_TTL_SECONDS });
      hasPending = true;
      nextDueAt = nextDueAt && Date.parse(nextDueAt) < Date.parse(record.sendAfter) ? nextDueAt : record.sendAfter;
      results.failed += 1;
    }
  }

  if (keys.length === 0 && listing?.list_complete !== false) {
    await writeStoreEventReminderQueueState(env, false);
  } else {
    await writeStoreEventReminderQueueState(env, hasPending, nextDueAt);
  }
  return results;
}

function storeEventFollowupEnabled(eventDetails = null) {
  if (!eventDetails || typeof eventDetails !== 'object') return false;
  const followup = eventDetails.followup && typeof eventDetails.followup === 'object'
    ? eventDetails.followup
    : eventDetails.follow_up && typeof eventDetails.follow_up === 'object'
      ? eventDetails.follow_up
      : null;
  return followup?.enabled === true;
}

function storeEventFollowupEnabledAt(eventDetails = null) {
  if (!eventDetails || typeof eventDetails !== 'object') return '';
  const followup = eventDetails.followup && typeof eventDetails.followup === 'object'
    ? eventDetails.followup
    : eventDetails.follow_up && typeof eventDetails.follow_up === 'object'
      ? eventDetails.follow_up
      : null;
  const value = String(followup?.enabled_at || followup?.enabledAt || '').trim();
  return Number.isFinite(parseTimestampMs(value)) ? new Date(parseTimestampMs(value)).toISOString() : '';
}

function getStoreEventFollowupDelayMs(env = {}) {
  const hours = Number(env.EVENT_FOLLOWUP_DELAY_HOURS || STORE_EVENT_FOLLOWUP_DEFAULT_DELAY_HOURS);
  const normalized = Number.isFinite(hours) ? Math.max(1, Math.min(24 * 30, hours)) : STORE_EVENT_FOLLOWUP_DEFAULT_DELAY_HOURS;
  return normalized * 60 * 60 * 1000;
}

function getStoreEventFollowupBatchSize(env = {}) {
  const raw = Number.parseInt(String(env.STORE_EVENT_FOLLOWUP_BATCH_SIZE || ''), 10);
  return Math.max(1, Math.min(100, Number.isFinite(raw) ? raw : STORE_EVENT_FOLLOWUP_DEFAULT_BATCH_SIZE));
}

function getStoreEventFollowupScheduledAt(env = {}, eventDetails = null) {
  const event = summarizeStoreEventDetails(eventDetails);
  const endsAtMs = parseTimestampMs(event?.endsAt);
  return Number.isFinite(endsAtMs)
    ? new Date(endsAtMs + getStoreEventFollowupDelayMs(env)).toISOString()
    : '';
}

function storeEventFollowupEnabledBeforeScheduledSend(env = {}, eventDetails = null) {
  if (!storeEventFollowupEnabled(eventDetails)) return false;
  const enabledAtMs = parseTimestampMs(storeEventFollowupEnabledAt(eventDetails));
  const scheduledAtMs = parseTimestampMs(getStoreEventFollowupScheduledAt(env, eventDetails));
  return Number.isFinite(enabledAtMs) && Number.isFinite(scheduledAtMs) && enabledAtMs < scheduledAtMs;
}

function getStoreEventFollowupLanguageSelectionTime(order = {}) {
  for (const value of [order.confirmedAt, order.updatedAt, order.createdAt]) {
    const timestamp = parseTimestampMs(value);
    if (Number.isFinite(timestamp)) return new Date(timestamp).toISOString();
  }
  return '';
}

function shouldReplaceStoreEventFollowupLanguage(existingSelectedAt = '', candidateSelectedAt = '') {
  const existingMs = parseTimestampMs(existingSelectedAt);
  const candidateMs = parseTimestampMs(candidateSelectedAt);
  if (!Number.isFinite(candidateMs)) return false;
  return !Number.isFinite(existingMs) || candidateMs > existingMs;
}

function getStoreEventFollowupSettings(env = {}) {
  return {
    mission: String(env.EVENT_FOLLOWUP_MISSION || '').trim(),
    missionEs: String(env.EVENT_FOLLOWUP_MISSION_ES || '').trim(),
    postalAddress: String(env.EVENT_FOLLOWUP_POSTAL_ADDRESS || '').trim(),
    organizationUrl: String(env.EVENT_FOLLOWUP_ORGANIZATION_URL || '').trim(),
    shopUrl: String(env.EVENT_FOLLOWUP_SHOP_URL || env.SITE_BASE || '').trim(),
    projectSupportUrl: String(env.EVENT_FOLLOWUP_PROJECT_SUPPORT_URL || '').trim(),
    projectSupportName: String(env.EVENT_FOLLOWUP_PROJECT_SUPPORT_NAME || '').trim(),
    oneTimeSupportUrl: String(env.EVENT_FOLLOWUP_SUPPORT_ONE_TIME_URL || '').trim(),
    monthlySupportUrl: String(env.EVENT_FOLLOWUP_SUPPORT_MONTHLY_URL || '').trim(),
    newsletterUrl: String(env.EVENT_FOLLOWUP_NEWSLETTER_URL || '').trim(),
    oneTimeSuggestedAmountUsd: Math.max(0, Number(env.EVENT_FOLLOWUP_SUPPORT_ONE_TIME_SUGGESTED_USD || 10) || 0),
    monthlyAmountUsd: Math.max(0, Number(env.EVENT_FOLLOWUP_SUPPORT_MONTHLY_USD || 5) || 0)
  };
}

function storeEventFollowupConfigurationReady(env = {}) {
  const settings = getStoreEventFollowupSettings(env);
  return Boolean(
    settings.postalAddress &&
    (settings.oneTimeSupportUrl || settings.monthlySupportUrl) &&
    getAbandonedCartTokenSecret(env)
  );
}

function getStoreEventFollowupIdentity(productId = '') {
  return normalizeStoreFulfillmentId(productId);
}

function getStoreEventFollowupKey(record = {}) {
  const dueMs = parseTimestampMs(record.sendAfter) || 0;
  return `${STORE_EVENT_FOLLOWUP_PREFIX}${String(dueMs).padStart(13, '0')}:${getStoreEventFollowupIdentity(record.productId)}:${String(record.emailHash || '').trim().toLowerCase()}`;
}

function getStoreEventFollowupSentKey(productId, emailHash) {
  return `${STORE_EVENT_FOLLOWUP_SENT_PREFIX}${getStoreEventFollowupIdentity(productId)}:${String(emailHash || '').trim().toLowerCase()}`;
}

function getStoreEventFollowupReconciledKey(productId, scheduledAt = '') {
  const scheduledMs = parseTimestampMs(scheduledAt) || 0;
  return `${STORE_EVENT_FOLLOWUP_RECONCILED_PREFIX}${getStoreEventFollowupIdentity(productId)}:${String(scheduledMs).padStart(13, '0')}`;
}

async function writeStoreEventFollowupQueueState(env, hasPending, nextDueAt = '') {
  if (!env?.STORE_STATE?.put) return;
  await env.STORE_STATE.put(STORE_EVENT_FOLLOWUP_QUEUE_STATE_KEY, JSON.stringify({
    version: 1,
    hasPending: hasPending === true,
    nextDueAt: hasPending === true ? String(nextDueAt || '') : '',
    updatedAt: new Date().toISOString()
  }), {
    expirationTtl: hasPending === true ? STORE_EVENT_FOLLOWUP_TTL_SECONDS : IDLE_QUEUE_RECHECK_TTL_SECONDS
  });
}

async function buildStoreEventFollowupRecords(storedOrder = {}, now = new Date(), env = {}) {
  const orderDraft = storedOrder.orderDraft || {};
  const orderToken = String(storedOrder.orderToken || orderDraft.orderToken || '').trim();
  const email = normalizeAbandonedCartEmail(orderDraft.customer?.email);
  if (!orderToken || !email || !isStoreOrderFulfillmentReady(storedOrder)) return [];
  if (String(storedOrder.source || orderDraft.source || '').trim().toLowerCase() === 'snipcart') return [];

  const emailHash = await sha256HexString(email);
  const items = Array.isArray(orderDraft.items) ? orderDraft.items : [];
  const nowMs = now instanceof Date && Number.isFinite(now.getTime()) ? now.getTime() : Date.now();
  const recordsByEvent = new Map();
  for (const item of items) {
    if (
      !isStoreTicketLikeItem(item) ||
      item.launchTest === true ||
      !storeEventFollowupEnabledBeforeScheduledSend(env, item.eventDetails)
    ) continue;
    const productId = String(item.productId || '').trim();
    const event = summarizeStoreEventDetails(item.eventDetails);
    const endsAtMs = parseTimestampMs(event?.endsAt);
    if (!productId || !Number.isFinite(endsAtMs)) continue;
    const sendAfterMs = endsAtMs + getStoreEventFollowupDelayMs(env);
    const identity = getStoreEventFollowupIdentity(productId);
    const existing = recordsByEvent.get(identity);
    recordsByEvent.set(identity, {
      version: 1,
      status: 'pending',
      copyVersion: STORE_EVENT_FOLLOWUP_COPY_VERSION,
      productId,
      eventTitle: String(item.name || item.sku || productId || 'Store event').trim(),
      endsAt: event.endsAt,
      email,
      emailHash,
      preferredLang: orderDraft.preferredLang || storedOrder.preferredLang || DEFAULT_I18N_LANG,
      preferredLangSelectedAt: getStoreEventFollowupLanguageSelectionTime({ ...orderDraft, ...storedOrder }) || new Date(nowMs).toISOString(),
      orderToken,
      orderTokens: [orderToken],
      orderCount: Math.max(1, Number(existing?.orderCount || 0) + 1),
      ticketQuantity: Math.max(1, Number(existing?.ticketQuantity || 0) + Math.max(1, Number(item.quantity || 1) || 1)),
      sendAfter: new Date(sendAfterMs).toISOString(),
      createdAt: new Date(nowMs).toISOString(),
      attempts: 0,
      lastError: ''
    });
  }
  return Array.from(recordsByEvent.values());
}

async function queueStoreEventFollowupRecords(env, records = []) {
  if (!env?.STORE_STATE?.put) return { queued: 0, skipped: 0, nextDueAt: '' };
  let queued = 0;
  let skipped = 0;
  let nextDueAt = '';
  for (const record of records) {
    const sentKey = getStoreEventFollowupSentKey(record.productId, record.emailHash);
    if (await env.STORE_STATE.get(sentKey)) {
      skipped += 1;
      continue;
    }
    const key = getStoreEventFollowupKey(record);
    const existing = await env.STORE_STATE.get(key, { type: 'json' });
    if (existing && ['pending', 'retry'].includes(String(existing.status || ''))) {
      const existingTokens = new Set([
        ...(Array.isArray(existing.orderTokens) ? existing.orderTokens : []),
        existing.orderToken
      ].map((token) => String(token || '').trim()).filter(Boolean));
      const submittedTokens = [
        ...(Array.isArray(record.orderTokens) ? record.orderTokens : []),
        record.orderToken
      ].map((token) => String(token || '').trim()).filter(Boolean);
      const newTokens = submittedTokens.filter((token) => !existingTokens.has(token));
      submittedTokens.forEach((token) => existingTokens.add(token));
      if (!newTokens.length) {
        skipped += 1;
        continue;
      }
      record.orderTokens = Array.from(existingTokens);
      record.orderToken = existing.orderToken || record.orderToken;
      record.orderCount = record.orderTokens.length;
      record.ticketQuantity = Math.max(1, Number(existing.ticketQuantity || 0) + Number(record.ticketQuantity || 0));
      record.createdAt = existing.createdAt || record.createdAt;
      if (shouldReplaceStoreEventFollowupLanguage(existing.preferredLangSelectedAt, record.preferredLangSelectedAt)) {
        record.preferredLang = record.preferredLang || existing.preferredLang || DEFAULT_I18N_LANG;
      } else {
        record.preferredLang = existing.preferredLang || record.preferredLang || DEFAULT_I18N_LANG;
        record.preferredLangSelectedAt = existing.preferredLangSelectedAt || record.preferredLangSelectedAt;
      }
    }
    await env.STORE_STATE.put(key, JSON.stringify(record), {
      expirationTtl: STORE_EVENT_FOLLOWUP_TTL_SECONDS
    });
    queued += 1;
    if (!nextDueAt || Date.parse(record.sendAfter) < Date.parse(nextDueAt)) nextDueAt = record.sendAfter;
  }
  if (queued > 0) await writeStoreEventFollowupQueueState(env, true, nextDueAt);
  return { queued, skipped, nextDueAt };
}

async function queueStoreEventFollowups(env, storedOrder = {}, now = new Date()) {
  return queueStoreEventFollowupRecords(env, await buildStoreEventFollowupRecords(storedOrder, now, env));
}

function queueStoreEventFollowupsQuietly(ctx, env, storedOrder = {}) {
  const orderToken = String(storedOrder.orderToken || storedOrder.orderDraft?.orderToken || '').trim();
  queueBackgroundTask(
    ctx,
    queueStoreEventFollowups(env, storedOrder).catch((error) => {
      console.error('Store event follow-up queue failed:', {
        orderToken,
        error: error?.message || String(error)
      });
    }),
    `store event follow-up (${orderToken || 'unknown'})`
  );
}

function getStoreEventFollowupUnsubscribeUrl(env, token) {
  const base = String(getWorkerBase(env) || env.WORKER_BASE || env.SITE_BASE || '').trim() || 'https://checkout.dustwave.xyz';
  const url = new URL('/event-followup/unsubscribe', base);
  url.searchParams.set('t', token);
  return url.toString();
}

function getCurrentStoreEventFollowupProduct(env, productId) {
  const catalog = normalizeStoreCatalogSnapshot(getStoreCatalogSnapshot(env));
  return catalog.productById.get(String(productId || '').trim()) || null;
}

async function reconcileStoreEventFollowupAudiences(env, now = new Date()) {
  const results = {
    attempted: false,
    eligibleProducts: 0,
    reconciledProducts: 0,
    queued: 0,
    skipped: 0,
    failed: 0
  };
  if (!env?.STORE_STATE?.get || !env?.STORE_STATE?.put) return { ...results, skippedReason: 'storage_not_configured' };

  const catalog = normalizeStoreCatalogSnapshot(getStoreCatalogSnapshot(env));
  const candidates = (catalog.products || []).filter((product) => {
    const fulfillmentType = String(product?.fulfillment_type || product?.type || '').trim().toLowerCase();
    const scheduledAtMs = parseTimestampMs(getStoreEventFollowupScheduledAt(env, product?.event_details));
    return isAdminStoreEventFulfillmentType(fulfillmentType) &&
      product?.launch_test !== true &&
      storeEventFollowupEnabledBeforeScheduledSend(env, product?.event_details) &&
      Number.isFinite(scheduledAtMs) &&
      scheduledAtMs <= now.getTime();
  });
  results.eligibleProducts = candidates.length;
  results.attempted = candidates.length > 0;

  for (const product of candidates) {
    const productId = String(product.id || '').trim();
    const scheduledAt = getStoreEventFollowupScheduledAt(env, product.event_details);
    const markerKey = getStoreEventFollowupReconciledKey(productId, scheduledAt);
    if (await env.STORE_STATE.get(markerKey)) {
      results.skipped += 1;
      continue;
    }
    try {
      const built = await buildAdminStoreEventFollowupAudience(env, productId, { forceScan: true, now });
      if (!built.ok) throw new Error(built.error || 'Unable to build the post-event audience.');
      if (built.scan.truncated) throw new Error('The Store order scan was truncated.');
      const records = built.audience.recipients.map((recipient) => ({
        version: 1,
        status: 'pending',
        copyVersion: STORE_EVENT_FOLLOWUP_COPY_VERSION,
        automaticReconciliation: true,
        productId: built.product.productId,
        eventTitle: built.product.name,
        endsAt: built.product.endsAt,
        email: recipient.email,
        emailHash: recipient.emailHash,
        preferredLang: recipient.preferredLang || DEFAULT_I18N_LANG,
        preferredLangSelectedAt: recipient.preferredLangSelectedAt || '',
        orderToken: recipient.orderTokens[0] || '',
        orderTokens: recipient.orderTokens,
        orderCount: recipient.orderCount,
        ticketQuantity: recipient.ticketQuantity,
        sendAfter: now.toISOString(),
        createdAt: now.toISOString(),
        attempts: 0,
        lastError: ''
      }));
      const queued = await queueStoreEventFollowupRecords(env, records);
      await env.STORE_STATE.put(markerKey, JSON.stringify({
        version: 1,
        productId,
        scheduledAt,
        reconciledAt: now.toISOString(),
        recipientCount: built.audience.eligibleRecipientCount,
        queuedCount: queued.queued,
        skippedCount: queued.skipped
      }), { expirationTtl: STORE_EVENT_FOLLOWUP_TTL_SECONDS });
      results.reconciledProducts += 1;
      results.queued += queued.queued;
      results.skipped += queued.skipped;
    } catch (error) {
      results.failed += 1;
      console.error('Store event follow-up audience reconciliation failed:', {
        productId,
        error: error?.message || String(error)
      });
    }
  }
  return results;
}

async function processStoreEventFollowups(env, now = new Date()) {
  const empty = { attempted: false, sent: 0, skipped: 0, suppressed: 0, failed: 0, checked: 0 };
  if (!env?.STORE_STATE?.list) return { ...empty, skippedReason: 'storage_not_configured' };
  const queueState = await env.STORE_STATE.get(STORE_EVENT_FOLLOWUP_QUEUE_STATE_KEY, { type: 'json' });
  if (queueState?.hasPending === false) return { ...empty, skippedReason: 'idle' };
  const nextDueMs = Date.parse(queueState?.nextDueAt || '');
  if (Number.isFinite(nextDueMs) && nextDueMs > now.getTime()) {
    return { ...empty, skippedReason: 'not_due', nextDueAt: queueState.nextDueAt };
  }
  const listing = await env.STORE_STATE.list({
    prefix: STORE_EVENT_FOLLOWUP_PREFIX,
    limit: getStoreEventFollowupBatchSize(env)
  });
  const keys = Array.isArray(listing?.keys) ? listing.keys : [];
  const results = { ...empty, attempted: keys.length > 0 };
  let hasPending = listing?.list_complete === false;
  let nextDueAt = '';

  for (const keyInfo of keys) {
    const key = String(keyInfo?.name || '').trim();
    const record = key ? await env.STORE_STATE.get(key, { type: 'json' }) : null;
    results.checked += 1;
    const email = normalizeAbandonedCartEmail(record?.email);
    if (!record?.productId || !record?.emailHash || !email) {
      if (key) await env.STORE_STATE.delete(key);
      results.skipped += 1;
      continue;
    }
    const sendAfterMs = Date.parse(record.sendAfter || '');
    if (Number.isFinite(sendAfterMs) && sendAfterMs > now.getTime()) {
      hasPending = true;
      if (!nextDueAt || sendAfterMs < Date.parse(nextDueAt)) nextDueAt = new Date(sendAfterMs).toISOString();
      continue;
    }
    const sentKey = getStoreEventFollowupSentKey(record.productId, record.emailHash);
    if (await env.STORE_STATE.get(sentKey)) {
      await env.STORE_STATE.delete(key);
      results.skipped += 1;
      continue;
    }
    const currentProduct = getCurrentStoreEventFollowupProduct(env, record.productId);
    const manualBackfill = record.manualBackfill === true;
    const currentScheduledAt = getStoreEventFollowupScheduledAt(env, currentProduct?.event_details);
    const recordScheduledAt = Number.isFinite(parseTimestampMs(record.endsAt))
      ? new Date(parseTimestampMs(record.endsAt) + getStoreEventFollowupDelayMs(env)).toISOString()
      : '';
    if (
      !currentProduct ||
      currentProduct.launch_test === true ||
      !storeEventFollowupEnabled(currentProduct.event_details) ||
      (!manualBackfill && !storeEventFollowupEnabledBeforeScheduledSend(env, currentProduct.event_details)) ||
      (!manualBackfill && currentScheduledAt !== recordScheduledAt)
    ) {
      await env.STORE_STATE.delete(key);
      results.skipped += 1;
      continue;
    }
    if (await isEmailOutboxRecipientSuppressed(env, 'store_event_followup', email)) {
      await env.STORE_STATE.put(sentKey, JSON.stringify({ status: 'suppressed', at: now.toISOString() }), {
        expirationTtl: STORE_EVENT_FOLLOWUP_TTL_SECONDS
      });
      await env.STORE_STATE.delete(key);
      results.suppressed += 1;
      continue;
    }
    try {
      if (!storeEventFollowupConfigurationReady(env)) throw new Error('Event follow-up configuration is incomplete');
      const unsubscribeToken = await signAbandonedCartToken(env, {
        scope: STORE_EVENT_FOLLOWUP_TOKEN_SCOPE_UNSUBSCRIBE,
        email,
        emailHash: record.emailHash
      }, 60);
      if (!unsubscribeToken) throw new Error('Event follow-up unsubscribe signing is not configured');
      const payload = {
        email,
        eventTitle: record.eventTitle,
        preferredLang: record.preferredLang || DEFAULT_I18N_LANG,
        unsubscribeUrl: getStoreEventFollowupUnsubscribeUrl(env, unsubscribeToken),
        ...getStoreEventFollowupSettings(env)
      };
      const result = emailOutboxEnabled(env)
        ? await enqueueEmailOutbox(env, {
            kind: 'store_event_followup',
            payload,
            dedupeKey: `${getStoreEventFollowupIdentity(record.productId)}:${record.emailHash}:${STORE_EVENT_FOLLOWUP_COPY_VERSION}`,
            orderToken: record.orderToken || '',
            expiresAt: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString()
          })
        : await sendStoreEventFollowupEmail(env, payload);
      if (!result?.sent) throw new Error(result?.reason || 'Event follow-up email was not accepted');
      await env.STORE_STATE.put(sentKey, JSON.stringify({ status: result.queued ? 'queued' : 'sent', at: now.toISOString() }), {
        expirationTtl: STORE_EVENT_FOLLOWUP_TTL_SECONDS
      });
      await env.STORE_STATE.delete(key);
      results.sent += 1;
    } catch (error) {
      const attempts = Number(record.attempts || 0) + 1;
      record.attempts = attempts;
      record.lastError = String(error?.message || 'Event follow-up failed').slice(0, 300);
      record.sendAfter = new Date(now.getTime() + getStoreEventReminderRetryDelayMs(attempts)).toISOString();
      await env.STORE_STATE.delete(key);
      await env.STORE_STATE.put(getStoreEventFollowupKey(record), JSON.stringify(record), {
        expirationTtl: STORE_EVENT_FOLLOWUP_TTL_SECONDS
      });
      hasPending = true;
      if (!nextDueAt || Date.parse(record.sendAfter) < Date.parse(nextDueAt)) nextDueAt = record.sendAfter;
      results.failed += 1;
    }
  }
  await writeStoreEventFollowupQueueState(env, hasPending, nextDueAt);
  return results;
}

async function signAbandonedCartToken(env, payload = {}, ttlDays = 14) {
  const secret = getAbandonedCartTokenSecret(env);
  if (!secret) return '';
  const ttlSeconds = Math.max(60, Math.floor(Number(ttlDays || 14) * 24 * 60 * 60));
  const body = {
    v: 1,
    ...payload,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds
  };
  const payloadB64 = base64urlEncodeString(JSON.stringify(body));
  const signature = await hmacSha256Bytes(secret, payloadB64);
  return `${payloadB64}.${base64urlEncodeBytes(signature)}`;
}

async function verifyAbandonedCartToken(env, token) {
  const secret = getAbandonedCartTokenSecret(env);
  if (!secret) return { ok: false, status: 503, error: 'Reminder link signing is not configured.' };
  const [payloadB64, signatureB64] = String(token || '').split('.');
  if (!payloadB64 || !signatureB64) return { ok: false, status: 400, error: 'Reminder link is invalid or expired.' };
  const expectedSignature = base64urlEncodeBytes(await hmacSha256Bytes(secret, payloadB64));
  if (!timingSafeEqual(signatureB64, expectedSignature)) {
    return { ok: false, status: 400, error: 'Reminder link is invalid or expired.' };
  }
  let payload;
  try {
    payload = JSON.parse(base64urlDecodeToString(payloadB64));
  } catch {
    return { ok: false, status: 400, error: 'Reminder link is invalid or expired.' };
  }
  if (Number(payload.exp || 0) < Math.floor(Date.now() / 1000)) {
    return { ok: false, status: 410, error: 'Reminder link expired.' };
  }
  return { ok: true, payload };
}

function getAbandonedCartUnsubscribeUrl(env, token) {
  const base = String(getWorkerBase(env) || env.WORKER_BASE || env.SITE_BASE || '').trim() || 'https://checkout.dustwave.xyz';
  const url = new URL('/abandoned-cart/unsubscribe', base);
  url.searchParams.set('t', token);
  return url.toString();
}

function getAbandonedCartResumeUrl(env, token) {
  const base = String(getSiteBase(env) || env.SITE_BASE || '').trim() || 'https://shop.dustwave.xyz';
  const url = new URL('/', base);
  url.searchParams.set('checkoutResume', token);
  return url.toString();
}

function abandonedCartHtmlResponse(title, body, status = 200) {
  return new Response(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex">
  <title>${escapeXml(title)}</title>
</head>
	<body class="admin-store-product-preview-body">
  <main>
    <h1>${escapeXml(title)}</h1>
    <p>${escapeXml(body)}</p>
  </main>
</body>
</html>`, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': PRIVATE_NO_STORE_CACHE_CONTROL,
      ...SECURITY_HEADERS
    }
  });
}

function buildAbandonedCartResumeItem(item = {}) {
  const productId = String(item.productId || item.sku || '').trim();
  if (!productId) return null;
  const variantId = String(item.variantId || '').trim();
  const customFields = [
    { name: '_product_id', value: productId },
    { name: '_sku', value: String(item.sku || productId) },
    { name: '_product_type', value: String(item.fulfillmentType || item.category || 'physical') }
  ];
  if (variantId) customFields.push({ name: '_variant_id', value: variantId });
  if (item.variantLabel) customFields.push({ name: '_variant_label', value: String(item.variantLabel || '') });
  if (item.category) customFields.push({ name: '_category', value: String(item.category || '') });
  return {
    id: variantId ? `${productId}__${variantId}` : productId,
    name: String(item.name || productId),
    price: Math.max(0, Number(item.unitPriceCents || 0) || 0) / 100,
    ...(item.pricingMode === PAY_WHAT_YOU_WANT ? { pricingMode: PAY_WHAT_YOU_WANT, customAmountCents: item.unitPriceCents } : {}),
    quantity: Math.max(1, Number(item.quantity || 1) || 1),
    url: String(item.url || '/'),
    description: '',
    imageUrl: String(item.image || ''),
    stackable: true,
    shippable: item.shippable === true,
    maxQuantity: Number.isFinite(Number(item.inventory?.quantity)) && Number(item.inventory?.quantity) > 0
      ? Number(item.inventory.quantity)
      : undefined,
    customFields
  };
}

function buildAbandonedCartResumeSnapshot(orderDraft = {}) {
  const items = Array.isArray(orderDraft.items)
    ? orderDraft.items.map(buildAbandonedCartResumeItem).filter(Boolean)
    : [];
  if (!items.length) return null;
  return {
    cart: {
      tipPercent: Math.max(0, Number(orderDraft.totals?.tipPercent || 0) || 0),
      tipTouched: Math.max(0, Number(orderDraft.totals?.tipPercent || 0) || 0) > 0,
      items
    },
    savedAt: Date.now()
  };
}

function normalizeResumeAddress(address = {}) {
  const source = address && typeof address === 'object' ? address : {};
  return {
    name: String(source.name || '').trim(),
    line1: String(source.line1 || source.address1 || '').trim(),
    line2: String(source.line2 || source.address2 || '').trim(),
    city: String(source.city || '').trim(),
    state: String(source.state || source.province || '').trim(),
    postalCode: String(source.postalCode || source.postal_code || '').trim(),
    country: String(source.country || '').trim().toUpperCase()
  };
}

function buildAbandonedCartResumeDraft(record = {}) {
  const email = normalizeAbandonedCartEmail(record.email);
  const billingAddress = normalizeResumeAddress(record.billingAddress || {});
  const shippingAddress = normalizeResumeAddress(record.shippingAddress || {});
  const shippingDraft = shippingAddress.country || shippingAddress.postalCode || shippingAddress.line1
    ? {
        name: shippingAddress.name || '',
        address: {
          line1: shippingAddress.line1,
          line2: shippingAddress.line2,
          city: shippingAddress.city,
          state: shippingAddress.state,
          postal_code: shippingAddress.postalCode,
          country: shippingAddress.country || 'US'
        }
      }
    : null;
  return {
    email,
    abandonedCartConsent: true,
    billingAddress,
    customer: email ? { email, name: record.customerName || '' } : {},
    shippingDraft
  };
}

async function getAbandonedCartCartHash(orderDraft = {}) {
  const items = Array.isArray(orderDraft.items) ? orderDraft.items : [];
  const input = items.map((item) => ({
    productId: String(item.productId || ''),
    variantId: String(item.variantId || ''),
    sku: String(item.sku || ''),
    quantity: Math.max(1, Number(item.quantity || 1) || 1),
    unitPriceCents: Math.max(0, Number(item.unitPriceCents || 0) || 0)
  }));
  return sha256HexString(stableJsonStringify(input));
}

async function buildAbandonedCartRecord(env, storedOrder = {}) {
  const orderToken = String(storedOrder.orderToken || storedOrder.orderDraft?.orderToken || '').trim();
  const orderDraft = storedOrder.orderDraft || {};
  const consent = storedOrder.abandonedCart || {};
  const email = normalizeAbandonedCartEmail(consent.email || orderDraft.customer?.email);
  if (!STORE_ORDER_TOKEN_PATTERN.test(orderToken) || consent.consent !== true || !email) return null;
  const resumeSnapshot = buildAbandonedCartResumeSnapshot(orderDraft);
  if (!resumeSnapshot) return null;
  const nowMs = Date.now();
  const emailHash = await sha256HexString(email);
  const cartHash = await getAbandonedCartCartHash(orderDraft);
  const itemCount = Math.max(0, Number(orderDraft.totals?.itemCount || orderDraft.items?.length || 0) || 0);
  return {
    version: 1,
    status: 'pending',
    orderToken,
    email,
    emailHash,
    cartHash,
    preferredLang: orderDraft.preferredLang || DEFAULT_I18N_LANG,
    amountCents: Math.max(0, Number(orderDraft.totals?.totalCents || 0) || 0),
    itemCount,
    customerName: String(orderDraft.customer?.name || ''),
    billingAddress: orderDraft.billingAddress || null,
    shippingAddress: orderDraft.shippingAddress || null,
    resumeSnapshot,
    createdAt: new Date(nowMs).toISOString(),
    sendAfter: new Date(nowMs + getAbandonedCartDelayMs(env)).toISOString(),
    attempts: 0,
    lastError: ''
  };
}

async function queueAbandonedCheckoutFollowup(env, storedOrder = {}) {
  if (!env?.STORE_STATE) return { queued: false, reason: 'storage_not_configured' };
  if (!getAbandonedCartTokenSecret(env)) return { queued: false, reason: 'token_secret_not_configured' };
  const record = await buildAbandonedCartRecord(env, storedOrder);
  if (!record) return { queued: false, reason: 'not_consented' };

  const [suppressed, alreadySent] = await Promise.all([
    env.STORE_STATE.get(getAbandonedCartSuppressionKey(record.emailHash)),
    env.STORE_STATE.get(getAbandonedCartSentKey(record.emailHash, record.cartHash))
  ]);
  if (suppressed || alreadySent) {
    const reason = alreadySent ? 'already_sent' : 'suppressed';
    await updateAbandonedCartHealth(env, {
      type: reason === 'already_sent' ? 'skipped' : 'suppressed',
      reason,
      record,
      counter: reason === 'already_sent' ? 'alreadySent' : 'suppressed'
    });
    return { queued: false, reason };
  }

  await env.STORE_STATE.put(getAbandonedCartKey(record.orderToken), JSON.stringify(record), {
    expirationTtl: ABANDONED_CART_TTL_SECONDS
  });
  await writeAbandonedCartQueueState(env, true, record.sendAfter);
  await updateAbandonedCartHealth(env, {
    type: 'queued',
    reason: 'consented',
    record,
    counter: 'queued',
    pendingDelta: 1,
    queue: { hasPending: true, nextDueAt: record.sendAfter }
  });
  return { queued: true, orderToken: record.orderToken, sendAfter: record.sendAfter };
}

function queueAbandonedCheckoutFollowupQuietly(ctx, env, storedOrder = {}) {
  const orderToken = String(storedOrder.orderToken || storedOrder.orderDraft?.orderToken || '').trim();
  queueBackgroundTask(
    ctx,
    queueAbandonedCheckoutFollowup(env, storedOrder).then((result) => {
      if (result && result.queued === false && !['not_consented', 'suppressed', 'already_sent'].includes(result.reason)) {
        console.warn('Store abandoned checkout reminder was not queued:', {
          orderToken,
          reason: result.reason
        });
      }
    }).catch((err) => {
      console.error('Store abandoned checkout queue failed:', {
        orderToken,
        error: err?.message || String(err)
      });
    }),
    `store abandoned checkout reminder (${orderToken || 'unknown'})`
  );
}

async function deleteAbandonedCheckoutFollowup(env, orderToken, options = {}) {
  if (!env?.STORE_STATE || !orderToken) return;
  const key = getAbandonedCartKey(orderToken);
  const record = await env.STORE_STATE.get(key, { type: 'json' });
  await env.STORE_STATE.delete(key);
  if (options.deleteResume !== false) await env.STORE_STATE.delete(getAbandonedCartResumeKey(orderToken));
  if (record?.orderToken) {
    const reason = String(options.reason || 'completed').trim();
    await updateAbandonedCartHealth(env, {
      type: reason === 'unsubscribed' ? 'suppressed' : 'completed',
      reason,
      record,
      counter: reason === 'unsubscribed' ? 'suppressed' : 'completed',
      pendingDelta: -1
    });
  }
}

async function readAbandonedCartHealthSummary(env) {
  const summary = normalizeAbandonedCartHealth(
    await env.STORE_STATE?.get(ABANDONED_CART_HEALTH_KEY, { type: 'json' })
  );
  const queueState = normalizeAbandonedCartQueueState(
    await env.STORE_STATE?.get(ABANDONED_CART_QUEUE_STATE_KEY, { type: 'json' })
  );
  if (queueState) {
    summary.queue = {
      hasPending: queueState.hasPending === true,
      nextDueAt: queueState.nextDueAt || '',
      updatedAt: summary.queue.updatedAt || ''
    };
  }
  return summary;
}

async function handleAdminStoreAbandonedCheckoutHealth(request, env) {
  const auth = await requireAdminSession(request, env, 'store:read', { accessScope: STORE_ADMIN_SCOPE });
  if (!auth.ok) return auth.response;
  if (!env?.STORE_STATE) return privateJsonResponse({ error: 'Store reminder storage unavailable' }, 503, env);
  const summary = await readAbandonedCartHealthSummary(env);
  return privateJsonResponse({
    user: auth.user,
    scope: STORE_ADMIN_SCOPE,
    queue: summary.queue,
    totals: summary.totals,
    recentOutcomes: summary.recentOutcomes,
    writeBudget: adminReadBudget({ kvListExpected: 0 }),
    generatedAt: new Date().toISOString()
  }, 200, env);
}

async function clearAbandonedCartAdminSuppressionHealth(env, emailHash) {
  if (!env?.STORE_STATE) return null;
  const summary = normalizeAbandonedCartHealth(
    await env.STORE_STATE.get(ABANDONED_CART_HEALTH_KEY, { type: 'json' })
  );
  const before = Array.isArray(summary.recentOutcomes) ? summary.recentOutcomes.length : 0;
  summary.recentOutcomes = (summary.recentOutcomes || []).filter((outcome) => {
    return !(outcome.type === 'suppressed' &&
      outcome.reason === 'admin_suppression' &&
      String(outcome.emailHash || '').trim().toLowerCase() === emailHash);
  });
  if (summary.recentOutcomes.length === before) return summary;
  summary.updatedAt = new Date().toISOString();
  await env.STORE_STATE.put(ABANDONED_CART_HEALTH_KEY, JSON.stringify(summary), {
    expirationTtl: ABANDONED_CART_SENT_TTL_SECONDS
  });
  return summary;
}

async function handleAdminStoreAbandonedCheckoutSuppression(request, env, body = {}, suppress = true) {
  const auth = await requireAdminSession(request, env, 'settings:publish', {
    accessScope: STORE_ADMIN_SCOPE,
    requireCsrf: true
  });
  if (!auth.ok) return auth.response;
  if (!env?.STORE_STATE) return privateJsonResponse({ error: 'Store reminder storage unavailable' }, 503, env);

  const bodyEmailHash = String(body.emailHash || '').trim().toLowerCase();
  const canClearByHash = suppress !== true && /^[a-f0-9]{64}$/.test(bodyEmailHash);
  const email = normalizeAbandonedCartEmail(body.email);
  if (!canClearByHash && !email) {
    return privateJsonResponse({ error: 'A valid email is required.' }, 400, env);
  }
  const emailHash = canClearByHash ? bodyEmailHash : await sha256HexString(email);
  const key = getAbandonedCartSuppressionKey(emailHash);
  const now = new Date().toISOString();
  if (suppress) {
    await env.STORE_STATE.put(key, JSON.stringify({
      version: 1,
      email,
      emailHash,
      source: 'admin',
      suppressedAt: now,
      suppressedBy: auth.user.email
    }), { expirationTtl: ABANDONED_CART_SUPPRESSION_TTL_SECONDS });
  } else {
    await env.STORE_STATE.delete(key);
  }

  const auditKey = await recordAdminAuditEvent(env, {
    action: suppress ? 'store_abandoned_checkout:suppression_set' : 'store_abandoned_checkout:suppression_cleared',
    adminEmail: auth.user.email,
    adminRole: auth.user.role,
    emailHash
  });

  if (suppress) {
    await updateAbandonedCartHealth(env, {
      type: 'suppressed',
      reason: 'admin_suppression',
      email,
      emailHash,
      counter: 'suppressed',
      at: now
    });
  } else {
    await clearAbandonedCartAdminSuppressionHealth(env, emailHash);
  }

  return privateJsonResponse({
    success: true,
    suppressed: suppress === true,
    emailHash,
    auditKey,
    writeBudget: adminWriteBudget({ readOnly: false, kvWritesExpected: auditKey ? 3 : 2, kvListExpected: 0 })
  }, 200, env);
}

async function hasCompletedStoreOrderForAbandonedCart(env, record = {}) {
  if (!env?.STORE_STATE || !STORE_ORDER_TOKEN_PATTERN.test(String(record.orderToken || ''))) return false;
  const storedOrder = await env.STORE_STATE.get(getStoreOrderStorageKey(record.orderToken), { type: 'json' });
  return storedOrder?.status === STORE_ORDER_STATUS_CONFIRMED ||
    storedOrder?.orderDraft?.status === STORE_ORDER_STATUS_CONFIRMED ||
    storedOrder?.payment?.status === 'succeeded';
}

async function processAbandonedCartFollowups(env, now = new Date()) {
  if (!env?.STORE_STATE) {
    return { attempted: false, sent: 0, skipped: 0, failed: 0, checked: 0, skippedReason: 'storage_not_configured' };
  }
  const queueState = normalizeAbandonedCartQueueState(
    await env.STORE_STATE.get(ABANDONED_CART_QUEUE_STATE_KEY, { type: 'json' })
  );
  if (queueState && !queueState.hasPending) {
    return { attempted: false, sent: 0, skipped: 0, failed: 0, checked: 0, skippedReason: 'idle' };
  }
  const nextDueMs = queueState?.nextDueAt ? Date.parse(queueState.nextDueAt) : 0;
  if (Number.isFinite(nextDueMs) && nextDueMs > now.getTime()) {
    return { attempted: false, sent: 0, skipped: 0, failed: 0, checked: 0, skippedReason: 'not_due', nextDueAt: queueState.nextDueAt };
  }

  const listing = await env.STORE_STATE.list({
    prefix: ABANDONED_CART_PREFIX,
    limit: getAbandonedCartBatchSize(env)
  });
  const keys = Array.isArray(listing?.keys) ? listing.keys : [];
  const results = { attempted: keys.length > 0, sent: 0, skipped: 0, failed: 0, checked: 0 };
  let hasPending = listing?.list_complete === false;
  let nextDueAt = '';
  const healthEvents = [];

  for (const keyInfo of keys) {
    const key = String(keyInfo?.name || '').trim();
    if (!key) continue;
    const record = await env.STORE_STATE.get(key, { type: 'json' });
    results.checked += 1;

    if (!record?.orderToken || !record.email || !record.emailHash || !record.cartHash) {
      await env.STORE_STATE.delete(key);
      results.skipped += 1;
      healthEvents.push({ type: 'skipped', reason: 'invalid_record', record, counter: 'invalid', pendingDelta: -1 });
      continue;
    }

    const sendAfterMs = Date.parse(record.sendAfter || '');
    if (Number.isFinite(sendAfterMs) && sendAfterMs > now.getTime()) {
      hasPending = true;
      if (!nextDueAt || sendAfterMs < Date.parse(nextDueAt)) nextDueAt = new Date(sendAfterMs).toISOString();
      continue;
    }

    const [suppressed, alreadySent] = await Promise.all([
      env.STORE_STATE.get(getAbandonedCartSuppressionKey(record.emailHash)),
      env.STORE_STATE.get(getAbandonedCartSentKey(record.emailHash, record.cartHash))
    ]);
    const completed = suppressed || alreadySent ? false : await hasCompletedStoreOrderForAbandonedCart(env, record);
    if (suppressed || alreadySent || completed) {
      await env.STORE_STATE.delete(key);
      results.skipped += 1;
      const reason = suppressed ? 'suppressed' : (alreadySent ? 'already_sent' : 'completed');
      healthEvents.push({
        type: reason === 'suppressed' ? 'suppressed' : 'skipped',
        reason,
        record,
        counter: reason === 'suppressed' ? 'suppressed' : (reason === 'already_sent' ? 'alreadySent' : 'completed'),
        pendingDelta: -1
      });
      continue;
    }

    const unsubscribeToken = await signAbandonedCartToken(env, {
      scope: ABANDONED_CART_TOKEN_SCOPE_UNSUBSCRIBE,
      orderToken: record.orderToken,
      emailHash: record.emailHash,
      email: record.email
    }, 30);
    const resumeToken = await signAbandonedCartToken(env, {
      scope: ABANDONED_CART_TOKEN_SCOPE_RESUME,
      orderToken: record.orderToken,
      emailHash: record.emailHash,
      cartHash: record.cartHash
    }, 14);
    if (!unsubscribeToken || !resumeToken) {
      record.attempts = Number(record.attempts || 0) + 1;
      record.lastError = 'Reminder link signing is not configured';
      record.sendAfter = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();
      await env.STORE_STATE.put(key, JSON.stringify(record), { expirationTtl: ABANDONED_CART_TTL_SECONDS });
      hasPending = true;
      nextDueAt = nextDueAt && Date.parse(nextDueAt) < Date.parse(record.sendAfter) ? nextDueAt : record.sendAfter;
      results.failed += 1;
      healthEvents.push({ type: 'failed', reason: 'token_secret_not_configured', record, counter: 'failed', nextDueAt: record.sendAfter });
      continue;
    }

    const abandonedPayload = {
      email: record.email,
      resumeUrl: getAbandonedCartResumeUrl(env, resumeToken),
      amountCents: Number(record.amountCents || 0) || 0,
      itemCount: Number(record.itemCount || 0) || 0,
      unsubscribeUrl: getAbandonedCartUnsubscribeUrl(env, unsubscribeToken),
      preferredLang: record.preferredLang || DEFAULT_I18N_LANG
    };
    const result = emailOutboxEnabled(env)
      ? await enqueueEmailOutbox(env, {
          kind: 'store_abandoned_cart',
          payload: abandonedPayload,
          dedupeKey: `${record.emailHash}:${record.cartHash}`,
          orderToken: record.orderToken,
          expiresAt: new Date(now.getTime() + ABANDONED_CART_TTL_SECONDS * 1000).toISOString()
        })
      : await sendStoreAbandonedCartEmail(env, abandonedPayload);

    if (!result?.sent) {
      const attempts = Number(record.attempts || 0) + 1;
      const retryDelayMs = Math.min(24 * 60 * 60 * 1000, Math.max(15 * 60 * 1000, (2 ** Math.min(attempts, 6)) * 15 * 60 * 1000));
      record.attempts = attempts;
      record.lastError = String(result?.reason || 'Email send failed').slice(0, 300);
      record.sendAfter = new Date(now.getTime() + retryDelayMs).toISOString();
      await env.STORE_STATE.put(key, JSON.stringify(record), { expirationTtl: ABANDONED_CART_TTL_SECONDS });
      hasPending = true;
      nextDueAt = nextDueAt && Date.parse(nextDueAt) < Date.parse(record.sendAfter) ? nextDueAt : record.sendAfter;
      results.failed += 1;
      healthEvents.push({ type: 'failed', reason: 'send_failed', record, counter: 'failed', nextDueAt: record.sendAfter });
      continue;
    }

    await env.STORE_STATE.put(getAbandonedCartSentKey(record.emailHash, record.cartHash), now.toISOString(), {
      expirationTtl: ABANDONED_CART_SENT_TTL_SECONDS
    });
    await env.STORE_STATE.put(getAbandonedCartResumeKey(record.orderToken), JSON.stringify({
      version: 1,
      orderToken: record.orderToken,
      email: record.email,
      emailHash: record.emailHash,
      cartHash: record.cartHash,
      amountCents: record.amountCents || 0,
      itemCount: record.itemCount || 0,
      customerName: record.customerName || '',
      billingAddress: record.billingAddress || null,
      shippingAddress: record.shippingAddress || null,
      resumeSnapshot: record.resumeSnapshot,
      createdAt: record.createdAt || '',
      sentAt: now.toISOString()
    }), {
      expirationTtl: ABANDONED_CART_TTL_SECONDS
    });
    await env.STORE_STATE.delete(key);
    results.sent += 1;
    healthEvents.push({ type: 'sent', reason: 'sent', record, counter: 'sent', pendingDelta: -1 });
  }

  await writeAbandonedCartQueueState(env, hasPending, nextDueAt);
  healthEvents.push({ queue: { hasPending, nextDueAt } });
  await updateAbandonedCartHealth(env, healthEvents);
  return results;
}

async function handleAbandonedCartUnsubscribe(request, env) {
  if (!env?.STORE_STATE) {
    return abandonedCartHtmlResponse('Reminder unavailable', 'Reminder unsubscribe storage is not configured.', 503);
  }
  const url = new URL(request.url);
  const token = String(url.searchParams.get('t') || '').trim();
  const verified = token ? await verifyAbandonedCartToken(env, token) : null;
  if (!verified?.ok || verified.payload?.scope !== ABANDONED_CART_TOKEN_SCOPE_UNSUBSCRIBE || !verified.payload?.emailHash) {
    return abandonedCartHtmlResponse('Reminder link expired', verified?.error || 'This reminder link is invalid or expired.', verified?.status || 400);
  }

  const emailHash = String(verified.payload.emailHash || '').trim().toLowerCase();
  const now = new Date().toISOString();
  await env.STORE_STATE.put(getAbandonedCartSuppressionKey(emailHash), JSON.stringify({
    emailHash,
    suppressedAt: now,
    source: 'unsubscribe'
  }), { expirationTtl: ABANDONED_CART_SUPPRESSION_TTL_SECONDS });

  if (STORE_ORDER_TOKEN_PATTERN.test(String(verified.payload.orderToken || ''))) {
    await deleteAbandonedCheckoutFollowup(env, verified.payload.orderToken, { reason: 'unsubscribed' });
  }

  return abandonedCartHtmlResponse('Reminder unsubscribed', 'You will not receive this checkout reminder.');
}

async function handleStoreEventFollowupUnsubscribe(request, env) {
  if (!env?.STORE_STATE) {
    return abandonedCartHtmlResponse('Preference unavailable', 'Email preference storage is not configured.', 503);
  }
  const url = new URL(request.url);
  const token = String(url.searchParams.get('t') || '').trim();
  const verified = token ? await verifyAbandonedCartToken(env, token) : null;
  if (
    !verified?.ok ||
    verified.payload?.scope !== STORE_EVENT_FOLLOWUP_TOKEN_SCOPE_UNSUBSCRIBE ||
    !verified.payload?.emailHash ||
    !normalizeAbandonedCartEmail(verified.payload?.email)
  ) {
    return abandonedCartHtmlResponse('Preference link expired', verified?.error || 'This preference link is invalid or expired.', verified?.status || 400);
  }
  const result = await suppressPromotionalEmail(env, verified.payload.email, {
    source: 'event_followup_unsubscribe',
    reason: 'recipient_opt_out'
  });
  if (!result.suppressed) {
    return abandonedCartHtmlResponse('Preference unavailable', 'We could not save this email preference.', 503);
  }
  return abandonedCartHtmlResponse(
    'You are opted out',
    'You will not receive optional or promotional Store emails. Receipts, tickets, security messages, and essential order updates are unaffected.'
  );
}

async function handleAbandonedCartResume(request, env) {
  if (!env?.STORE_STATE) {
    return privateJsonResponse({ error: 'Reminder resume storage is not configured.' }, 503, env);
  }
  const url = new URL(request.url);
  const token = String(url.searchParams.get('t') || '').trim();
  const verified = token ? await verifyAbandonedCartToken(env, token) : null;
  const payload = verified?.payload || {};
  const orderToken = String(payload.orderToken || '').trim();
  const emailHash = String(payload.emailHash || '').trim().toLowerCase();
  const cartHash = String(payload.cartHash || '').trim().toLowerCase();
  if (
    !verified?.ok ||
    payload.scope !== ABANDONED_CART_TOKEN_SCOPE_RESUME ||
    !STORE_ORDER_TOKEN_PATTERN.test(orderToken) ||
    !/^[a-f0-9]{64}$/.test(emailHash)
  ) {
    return privateJsonResponse({ error: verified?.error || 'Reminder link is invalid or expired.' }, verified?.status || 400, env);
  }

  const record = await env.STORE_STATE.get(getAbandonedCartResumeKey(orderToken), { type: 'json' }) ||
    await env.STORE_STATE.get(getAbandonedCartKey(orderToken), { type: 'json' });
  const snapshot = record?.resumeSnapshot;
  if (
    !record ||
    String(record.emailHash || '').trim().toLowerCase() !== emailHash ||
    (cartHash && String(record.cartHash || '').trim().toLowerCase() !== cartHash) ||
    !Array.isArray(snapshot?.cart?.items) ||
    snapshot.cart.items.length === 0
  ) {
    return privateJsonResponse({ error: 'Reminder checkout is no longer available.' }, 404, env);
  }

  return privateJsonResponse({
    success: true,
    orderToken,
    snapshot: {
      ...snapshot,
      savedAt: Date.now()
    },
    draft: buildAbandonedCartResumeDraft(record)
  }, 200, env);
}

function buildCompactStoreOrderItems(items = []) {
  return (Array.isArray(items) ? items : []).slice(0, 8).map((item) => ({
    name: String(item?.name || item?.productId || item?.sku || 'Store item').trim(),
    variantLabel: String(item?.variantLabel || '').trim(),
    quantity: Math.max(1, Number(item?.quantity || 1) || 1),
    subtotalCents: Math.max(0, Number(item?.subtotalCents || 0) || 0),
    fulfillmentType: String(item?.fulfillmentType || '').trim().toLowerCase()
  }));
}

function extractStorePaymentIntentCustomer(paymentIntent = {}) {
  const charge = getStripePaymentIntentCharge(paymentIntent) || {};
  const billingDetails = charge?.billing_details && typeof charge.billing_details === 'object'
    ? charge.billing_details
    : {};
  return {
    email: normalizeStoreOrderLookupEmail(
      paymentIntent.receipt_email ||
      billingDetails.email ||
      paymentIntent.metadata?.email ||
      ''
    ),
    name: String(
      billingDetails.name ||
      paymentIntent.shipping?.name ||
      ''
    ).trim()
  };
}

function mergeStoreOrderCustomer(storedOrder = {}, customer = {}) {
  const orderDraft = storedOrder.orderDraft || {};
  const existingCustomer = orderDraft.customer && typeof orderDraft.customer === 'object'
    ? orderDraft.customer
    : {};
  const email = normalizeStoreOrderLookupEmail(existingCustomer.email) ||
    normalizeStoreOrderLookupEmail(customer.email);
  const name = String(existingCustomer.name || customer.name || '').trim();
  const phone = String(existingCustomer.phone || customer.phone || '').trim();
  return {
    ...existingCustomer,
    email,
    name,
    phone
  };
}

async function backfillStoreOrderCustomerFromStripe(env, storedOrder = {}, expectedEmailHash = '', storageKey = '') {
  if (!env?.STORE_STATE || !isStoreOrderFulfillmentReady(storedOrder)) return null;
  if (normalizeStoreOrderLookupEmail(storedOrder.orderDraft?.customer?.email)) return storedOrder;

  const paymentIntentId = String(
    storedOrder.payment?.paymentIntentId ||
    storedOrder.stripePaymentIntentId ||
    ''
  ).trim();
  const stripeSecretKey = getStripeKey(env);
  if (!paymentIntentId || !stripeSecretKey) return null;

  try {
    const stripe = createStoreStripeClient(env, stripeSecretKey, {
      operation: 'order_customer_backfill',
      orderToken: storedOrder.orderToken || storedOrder.orderDraft?.orderToken || '',
      intent: 'read'
    });
    const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId, {
      expand: ['latest_charge']
    });
    if (!paymentIntent || paymentIntent.error) return null;

    const customer = extractStorePaymentIntentCustomer(paymentIntent);
    if (!customer.email) return null;
    if (expectedEmailHash) {
      const paymentEmailHash = await getStoreOrderEmailHash(customer.email);
      if (paymentEmailHash !== expectedEmailHash) return null;
    }

    const updatedAt = new Date().toISOString();
    const updatedOrder = {
      ...storedOrder,
      updatedAt,
      customerBackfilledAt: updatedAt,
      orderDraft: {
        ...(storedOrder.orderDraft || {}),
        customer: mergeStoreOrderCustomer(storedOrder, customer)
      },
      payment: {
        ...(storedOrder.payment || {}),
        receiptEmail: customer.email
      }
    };
    const key = storageKey || getStoreOrderStorageKey(updatedOrder.orderToken || updatedOrder.orderDraft?.orderToken);
    if (key) {
      await env.STORE_STATE.put(key, JSON.stringify(updatedOrder));
      invalidateAdminStoreOrderScanCache(env);
    }
    return updatedOrder;
  } catch (error) {
    console.warn('Store order customer Stripe backfill failed:', {
      orderToken: storedOrder.orderToken || storedOrder.orderDraft?.orderToken || '',
      error: error?.message || String(error)
    });
    return null;
  }
}

function buildStoreOrderLookupIndexEntry(storedOrder = {}) {
  const orderDraft = storedOrder.orderDraft || {};
  const orderToken = String(storedOrder.orderToken || orderDraft.orderToken || '').trim();
  if (!STORE_ORDER_TOKEN_PATTERN.test(orderToken)) return null;
  if (!isStoreOrderFulfillmentReady(storedOrder)) return null;

  const totals = orderDraft.totals || {};
  const items = Array.isArray(orderDraft.items) ? orderDraft.items : [];
  const createdAt = storedOrder.createdAt || orderDraft.createdAt || '';
  const confirmedAt = storedOrder.confirmedAt || orderDraft.confirmedAt || '';

  return {
    orderToken,
    status: storedOrder.status || orderDraft.status || STORE_ORDER_STATUS_DRAFT,
    fulfillmentReady: isStoreOrderFulfillmentReady(storedOrder),
    createdAt,
    confirmedAt,
    updatedAt: storedOrder.updatedAt || confirmedAt || createdAt,
    preferredLang: orderDraft.preferredLang || storedOrder.preferredLang || DEFAULT_I18N_LANG,
    totalCents: Math.max(0, Number(totals.totalCents || storedOrder.payment?.amountCents || 0) || 0),
    currency: orderDraft.currency || storedOrder.payment?.currency || 'USD',
    itemCount: Math.max(0, Number(totals.itemCount || items.length || 0) || 0),
    items: buildCompactStoreOrderItems(items)
  };
}

async function collectStoreOrderLookupEntriesForEmailHash(env, emailHash) {
  if (!env?.STORE_STATE || !getStoreOrderEmailIndexKey(emailHash)) return [];
  const listed = await listAdminStoreOrderKeys(env);
  if (!listed.ok) return [];

  const entries = [];
  let stripeBackfillAttempts = 0;
  for (const key of listed.keys || []) {
    const keyName = String(key?.name || '').trim();
    if (!keyName) continue;

    let storedOrder = await env.STORE_STATE.get(keyName, { type: 'json' });
    if (!storedOrder || typeof storedOrder !== 'object') continue;

    let email = normalizeStoreOrderLookupEmail(storedOrder.orderDraft?.customer?.email);
    const paymentIntentId = String(
      storedOrder.payment?.paymentIntentId ||
      storedOrder.stripePaymentIntentId ||
      ''
    ).trim();
    if (!email && isStoreOrderFulfillmentReady(storedOrder) && paymentIntentId && stripeBackfillAttempts < 25) {
      stripeBackfillAttempts += 1;
      const backfilledOrder = await backfillStoreOrderCustomerFromStripe(env, storedOrder, emailHash, keyName);
      if (backfilledOrder) {
        storedOrder = backfilledOrder;
        email = normalizeStoreOrderLookupEmail(storedOrder.orderDraft?.customer?.email);
      }
    }
    if (!email) continue;

    const storedEmailHash = await getStoreOrderEmailHash(email);
    if (storedEmailHash !== emailHash) continue;

    const entry = buildStoreOrderLookupIndexEntry(storedOrder);
    if (entry) entries.push(entry);
  }

  const ordersByToken = new Map();
  for (const entry of entries) {
    ordersByToken.set(entry.orderToken, entry);
  }

  return Array.from(ordersByToken.values())
    .sort(compareStoreLookupEntries)
    .slice(0, STORE_ORDER_EMAIL_INDEX_LIMIT);
}

async function readStoreOrderEmailIndexOrders(env, emailHash, options = {}) {
  const indexKey = getStoreOrderEmailIndexKey(emailHash);
  if (!env?.STORE_STATE || !indexKey) return [];

  const index = await env.STORE_STATE.get(indexKey, { type: 'json' });
  const indexedOrders = (Array.isArray(index?.orders) ? index.orders : [])
    .filter((order) => {
      if (!STORE_ORDER_TOKEN_PATTERN.test(String(order?.orderToken || ''))) return false;
      if (order?.fulfillmentReady === false) return false;
      const status = String(order?.status || '').trim().toLowerCase();
      return !['draft', 'payment_pending', 'payment_failed'].includes(status);
    });
  if (indexedOrders.length > 0 && options.rebuild !== true) {
    return indexedOrders
      .sort(compareStoreLookupEntries)
      .slice(0, STORE_ORDER_EMAIL_INDEX_LIMIT);
  }

  const rebuiltOrders = await collectStoreOrderLookupEntriesForEmailHash(env, emailHash);
  const ordersByToken = new Map();
  for (const order of indexedOrders) ordersByToken.set(order.orderToken, order);
  for (const order of rebuiltOrders) ordersByToken.set(order.orderToken, order);
  const mergedOrders = Array.from(ordersByToken.values())
    .sort(compareStoreLookupEntries)
    .slice(0, STORE_ORDER_EMAIL_INDEX_LIMIT);

  if (rebuiltOrders.length > 0) {
    const now = new Date().toISOString();
    await env.STORE_STATE.put(indexKey, JSON.stringify({
      version: 1,
      emailHash,
      createdAt: index?.createdAt || now,
      updatedAt: now,
      orders: mergedOrders
    }), {
      expirationTtl: STORE_ORDER_EMAIL_INDEX_TTL_SECONDS
    });
  }

  return mergedOrders;
}

function compareStoreLookupEntries(a = {}, b = {}) {
  const aTime = parseTimestampMs(a.confirmedAt || a.createdAt) || 0;
  const bTime = parseTimestampMs(b.confirmedAt || b.createdAt) || 0;
  return bTime - aTime;
}

async function upsertStoreOrderEmailIndex(env, storedOrder = {}) {
  if (!env.STORE_STATE) return { ok: false, skipped: 'store_state_unavailable' };

  const orderDraft = storedOrder.orderDraft || {};
  const email = normalizeStoreOrderLookupEmail(orderDraft.customer?.email);
  if (!email) return { ok: true, skipped: 'missing_email' };

  const emailHash = await getStoreOrderEmailHash(email);
  const indexKey = getStoreOrderEmailIndexKey(emailHash);
  const entry = buildStoreOrderLookupIndexEntry(storedOrder);
  if (!indexKey || !entry) return { ok: true, skipped: 'invalid_index_entry' };

  const now = new Date().toISOString();
  const existingIndex = await env.STORE_STATE.get(indexKey, { type: 'json' }) || {};
  const existingOrders = Array.isArray(existingIndex.orders) ? existingIndex.orders : [];
  const ordersByToken = new Map();
  for (const existingEntry of existingOrders) {
    const token = String(existingEntry?.orderToken || '').trim();
    if (STORE_ORDER_TOKEN_PATTERN.test(token)) {
      ordersByToken.set(token, existingEntry);
    }
  }
  ordersByToken.set(entry.orderToken, entry);

  const nextIndex = {
    version: 1,
    emailHash,
    createdAt: existingIndex.createdAt || now,
    updatedAt: now,
    orders: Array.from(ordersByToken.values())
      .sort(compareStoreLookupEntries)
      .slice(0, STORE_ORDER_EMAIL_INDEX_LIMIT)
  };

  await env.STORE_STATE.put(indexKey, JSON.stringify(nextIndex), {
    expirationTtl: STORE_ORDER_EMAIL_INDEX_TTL_SECONDS
  });

  return { ok: true, orderCount: nextIndex.orders.length };
}

function queueStoreOrderEmailIndexUpsert(ctx, env, storedOrder = {}) {
  const orderToken = String(storedOrder.orderToken || storedOrder.orderDraft?.orderToken || '').trim();
  queueBackgroundTask(
    ctx,
    upsertStoreOrderEmailIndex(env, storedOrder).then((result) => {
      if (result && result.ok === false) {
        console.error('Store order email index update failed:', {
          orderToken,
          skipped: result.skipped
        });
      }
    }),
    `store order email index (${orderToken || 'unknown'})`
  );
}

async function signStoreOrderLookupToken(env, payload = {}, ttlSeconds = STORE_ORDER_LOOKUP_TOKEN_TTL_SECONDS) {
  const secret = getStoreOrderLookupSecret(env);
  if (!secret) return '';
  const expiresInSeconds = Math.max(60, Math.floor(Number(ttlSeconds) || STORE_ORDER_LOOKUP_TOKEN_TTL_SECONDS));
  const body = {
    v: 1,
    scope: STORE_ORDER_LOOKUP_SCOPE,
    ...payload,
    exp: Math.floor(Date.now() / 1000) + expiresInSeconds
  };
  const payloadB64 = base64urlEncodeString(JSON.stringify(body));
  const signature = await hmacSha256Bytes(secret, payloadB64);
  return `${payloadB64}.${base64urlEncodeBytes(signature)}`;
}

async function verifyStoreOrderLookupToken(env, token) {
  const secret = getStoreOrderLookupSecret(env);
  if (!secret) {
    return { ok: false, status: 503, error: 'Store order lookup signing is not configured' };
  }

  const [payloadB64, signatureB64] = String(token || '').split('.');
  if (!payloadB64 || !signatureB64) {
    return { ok: false, status: 403, error: 'Invalid order lookup link' };
  }

  const expectedSignature = base64urlEncodeBytes(await hmacSha256Bytes(secret, payloadB64));
  if (!timingSafeEqual(signatureB64, expectedSignature)) {
    return { ok: false, status: 403, error: 'Invalid order lookup link' };
  }

  let payload;
  try {
    payload = JSON.parse(base64urlDecodeToString(payloadB64));
  } catch {
    return { ok: false, status: 403, error: 'Invalid order lookup link' };
  }

  const nowSeconds = Math.floor(Date.now() / 1000);
  if (Number(payload.exp || 0) < nowSeconds) {
    return { ok: false, status: 410, error: 'Order lookup link expired' };
  }
  if (payload.scope !== STORE_ORDER_LOOKUP_SCOPE) {
    return { ok: false, status: 403, error: 'Invalid order lookup link' };
  }
  if (!/^[a-f0-9]{64}$/.test(String(payload.emailHash || ''))) {
    return { ok: false, status: 403, error: 'Invalid order lookup link' };
  }
  if (!getStoreOrderLookupTokenKey(payload.jti)) {
    return { ok: false, status: 403, error: 'Invalid order lookup link' };
  }

  return { ok: true, payload };
}

async function createStoreOrderLookupToken(env, emailHash) {
  if (!env.STORE_STATE) return { ok: false, error: 'Order storage unavailable' };
  if (!getStoreOrderEmailIndexKey(emailHash)) return { ok: false, error: 'Invalid lookup email' };

  const jti = createStoreOrderLookupJti();
  const token = await signStoreOrderLookupToken(env, { emailHash, jti });
  if (!token) return { ok: false, error: 'Order lookup signing is not configured' };

  const now = new Date();
  await env.STORE_STATE.put(getStoreOrderLookupTokenKey(jti), JSON.stringify({
    version: 1,
    scope: STORE_ORDER_LOOKUP_SCOPE,
    emailHash,
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + STORE_ORDER_LOOKUP_TOKEN_TTL_SECONDS * 1000).toISOString()
  }), {
    expirationTtl: STORE_ORDER_LOOKUP_TOKEN_TTL_SECONDS
  });

  return { ok: true, token, jti };
}

async function consumeStoreOrderLookupToken(env, token) {
  if (!env.STORE_STATE) {
    return { ok: false, status: 503, error: 'Order storage unavailable' };
  }

  const verified = await verifyStoreOrderLookupToken(env, token);
  if (!verified.ok) return verified;

  const recordKey = getStoreOrderLookupTokenKey(verified.payload.jti);
  const record = await env.STORE_STATE.get(recordKey, { type: 'json' });
  if (!record) {
    return { ok: false, status: 410, error: 'Order lookup link expired' };
  }
  if (record.emailHash !== verified.payload.emailHash) {
    return { ok: false, status: 403, error: 'Invalid order lookup link' };
  }

  const orders = (await readStoreOrderEmailIndexOrders(env, verified.payload.emailHash))
    .sort(compareStoreLookupEntries)
    .slice(0, STORE_ORDER_EMAIL_INDEX_LIMIT)
    .map((order) => {
      const preferredLang = normalizePreferredLang(order.preferredLang);
      return {
        ...order,
        orderUrl: `${getLocalizedPath('/order-success/', preferredLang)}?orderToken=${encodeURIComponent(order.orderToken)}`
      };
    });

  return {
    ok: true,
    emailHash: verified.payload.emailHash,
    orders,
    consumedAt: new Date().toISOString()
  };
}

function getStoreOrderLookupGenericMessage(env = {}) {
  const platformName = normalizeAdminPlainText(env.PLATFORM_NAME || 'Store', 'Platform name', { maxLength: 80 }).value || 'Store';
  return `If that email has ${platformName} orders, a secure lookup link has been sent.`;
}

function queueStoreOrderLookupEmailDelivery(ctx, env, payload = {}) {
  const email = normalizeStoreOrderLookupEmail(payload.email);
  queueBackgroundTask(
    ctx,
    deliverStoreOrderLookupEmail(env, {
      ...payload,
      email
    }).then((result) => {
      if (result?.sent === false) {
        console.error('Store order lookup email skipped:', {
          emailHash: payload.emailHash || '',
          reason: result.reason || 'not sent'
        });
      }
    }),
    `store order lookup email (${email || 'unknown'})`
  );
}

async function deliverStoreOrderLookupEmail(env, payload = {}) {
  const email = normalizeStoreOrderLookupEmail(payload.email);
  return sendStoreOrderLookupEmail(env, {
    ...payload,
    email
  });
}

function shouldDeliverStoreOrderLookupInline(request, env = {}) {
  return getAppMode(env) === 'test' || !isProductionWorkerRequest(request, env);
}

async function handleStoreOrderLookupRequest(request, env, ctx = null) {
  const trustedOrigin = requireTrustedSiteOrigin(request, env);
  if (!trustedOrigin.ok) return trustedOrigin.response;

  const parsedBody = await parseJsonRequestBody(request, env, {
    maxBytes: MAX_STANDARD_JSON_BODY_BYTES,
    privateResponse: true,
    emptyValue: {}
  });
  if (!parsedBody.ok) return parsedBody.response;

  const email = normalizeStoreOrderLookupEmail(parsedBody.body?.email);
  if (!email) {
    return privateJsonResponse({ error: 'Invalid email format' }, 400, env);
  }

  if (!env.STORE_STATE) {
    return privateJsonResponse({ error: 'Order storage unavailable' }, 503, env);
  }

  const emailHash = await getStoreOrderEmailHash(email);
  let orders = await readStoreOrderEmailIndexOrders(env, emailHash);
  if (orders.length === 0) {
    orders = await readStoreOrderEmailIndexOrders(env, emailHash, { rebuild: true });
  }
  const inlineDelivery = shouldDeliverStoreOrderLookupInline(request, env);
  let debug = inlineDelivery
    ? {
        orderLookup: {
          matchedOrders: orders.length,
          deliverySent: null,
          deliveryReason: '',
          deliveryError: '',
          lookupUrl: ''
        }
      }
    : null;

  if (orders.length > 0) {
    const tokenResult = await createStoreOrderLookupToken(env, emailHash);
    if (tokenResult.ok) {
      const preferredLang = normalizePreferredLang(orders[0]?.preferredLang);
      const deliveryPayload = {
        email,
        emailHash,
        lookupUrl: getLocalizedSiteUrl(env, `/orders/?token=${encodeURIComponent(tokenResult.token)}`, preferredLang),
        orderCount: orders.length,
        preferredLang
      };
      if (inlineDelivery) {
        debug.orderLookup.lookupUrl = deliveryPayload.lookupUrl;
        try {
          const deliveryResult = await deliverStoreOrderLookupEmail(env, deliveryPayload);
          debug.orderLookup.deliverySent = deliveryResult?.sent !== false;
          debug.orderLookup.deliveryReason = deliveryResult?.reason || '';
        } catch (error) {
          debug.orderLookup.deliverySent = false;
          debug.orderLookup.deliveryError = error?.message || 'Email delivery failed.';
        }
      } else {
        queueStoreOrderLookupEmailDelivery(ctx, env, deliveryPayload);
      }
    } else {
      if (debug) {
        debug.orderLookup.deliverySent = false;
        debug.orderLookup.deliveryError = tokenResult.error || 'Lookup token was not created.';
      }
      console.error('Store order lookup token not created:', {
        emailHash,
        error: tokenResult.error
      });
    }
  }

  const responseBody = {
    ok: true,
    message: getStoreOrderLookupGenericMessage(env)
  };
  if (debug) responseBody.debug = debug;
  return privateJsonResponse(responseBody, 200, env);
}

async function handleStoreOrderLookupConsume(request, env) {
  const trustedOrigin = requireTrustedSiteOrigin(request, env);
  if (!trustedOrigin.ok) return trustedOrigin.response;

  const token = String(new URL(request.url).searchParams.get('token') || '').trim();
  if (!token) {
    return privateJsonResponse({ error: 'Missing order lookup token' }, 400, env);
  }

  const consumed = await consumeStoreOrderLookupToken(env, token);
  if (!consumed.ok) {
    return privateJsonResponse({ error: consumed.error || 'Unable to load orders' }, consumed.status || 403, env);
  }

  return privateJsonResponse({
    ok: true,
    orders: consumed.orders,
    consumedAt: consumed.consumedAt
  }, 200, env);
}

function matchStoreOrderRoute(path) {
  const parts = String(path || '')
    .split('/')
    .filter(Boolean)
    .map((part) => safeDecodePathSegment(part));
  if (parts[0] !== 'api' || parts[1] !== 'orders') return null;

  const orderToken = String(parts[2] || '').trim();
  if (!orderToken) {
    return { kind: 'invalid', orderToken: '', error: 'Missing Store order token' };
  }
  if (!STORE_ORDER_TOKEN_PATTERN.test(orderToken)) {
    return { kind: 'invalid', orderToken, error: 'Invalid Store order token' };
  }

  if (parts.length === 3 || parts[3] === 'summary') {
    return { kind: 'summary', orderToken };
  }

  const section = String(parts[3] || '').trim();
  const rawItemId = String(parts[4] || '').trim();
  if (!rawItemId) {
    return { kind: 'invalid', orderToken, error: 'Missing Store fulfillment item' };
  }

  if (section === 'downloads') {
    return { kind: 'download', orderToken, itemId: normalizeStoreFulfillmentId(rawItemId) };
  }

  if (section === 'tickets' && rawItemId.endsWith('.svg')) {
    return { kind: 'ticket', orderToken, itemId: normalizeStoreFulfillmentId(rawItemId.replace(/\.svg$/i, '')) };
  }

  if (section === 'calendar' && rawItemId.endsWith('.ics')) {
    return { kind: 'calendar', orderToken, itemId: normalizeStoreFulfillmentId(rawItemId.replace(/\.ics$/i, '')) };
  }

  if (section === 'check-in') {
    return { kind: 'check_in', orderToken, itemId: normalizeStoreFulfillmentId(rawItemId) };
  }

  return null;
}

function safeDecodePathSegment(value) {
  try {
    return decodeURIComponent(String(value || ''));
  } catch {
    return String(value || '');
  }
}

function normalizeStoreFulfillmentId(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 96);
}

function getStoreFulfillmentId(item = {}, index = 0) {
  return normalizeStoreFulfillmentId(
    item.sku ||
    [item.productId, item.variantId].filter(Boolean).join('-') ||
    `item-${index + 1}`
  ) || `item-${index + 1}`;
}

function getStoreFulfillmentType(item = {}) {
  return String(item.fulfillmentType || '').trim().toLowerCase();
}

function isStoreTicketLikeItem(item = {}) {
  const type = getStoreFulfillmentType(item);
  return type === 'ticket' || type === 'rsvp';
}

function isStoreDownloadItem(item = {}) {
  return getStoreFulfillmentType(item) === 'digital';
}

async function loadStoreOrderForRead(env, orderToken) {
  if (!env.STORE_STATE) {
    return { ok: false, status: 503, error: 'Order storage unavailable' };
  }
  const storageKey = getStoreOrderStorageKey(orderToken);
  if (!storageKey) {
    return { ok: false, status: 400, error: 'Missing Store order token' };
  }
  const storedOrder = await env.STORE_STATE.get(storageKey, { type: 'json' });
  if (!storedOrder) {
    return { ok: false, status: 404, error: 'Store order not found' };
  }
  return { ok: true, storedOrder };
}

function findStoreFulfillmentItem(storedOrder = {}, itemId = '') {
  const normalizedItemId = normalizeStoreFulfillmentId(itemId);
  const items = Array.isArray(storedOrder.orderDraft?.items) ? storedOrder.orderDraft.items : [];
  for (let index = 0; index < items.length; index++) {
    const item = items[index] || {};
    const candidates = [
      getStoreFulfillmentId(item, index),
      item.sku,
      item.productId,
      [item.productId, item.variantId].filter(Boolean).join('-'),
      `item-${index + 1}`
    ].map(normalizeStoreFulfillmentId);
    if (candidates.includes(normalizedItemId)) {
      return { item, index, itemId: getStoreFulfillmentId(item, index) };
    }
  }
  return null;
}

function getStoreFulfillmentSecret(env = {}) {
  return String(
    env.STORE_FULFILLMENT_SECRET ||
    env.STORE_DOWNLOAD_SECRET ||
    env.MAGIC_LINK_SECRET ||
    ''
  ).trim();
}

async function signStoreFulfillmentToken(env, payload = {}, ttlSeconds = STORE_FULFILLMENT_TOKEN_TTL_SECONDS) {
  const secret = getStoreFulfillmentSecret(env);
  if (!secret) return '';
  const body = {
    v: 1,
    ...payload,
    exp: Math.floor(Date.now() / 1000) + Math.max(60, Math.floor(Number(ttlSeconds) || STORE_FULFILLMENT_TOKEN_TTL_SECONDS))
  };
  const payloadB64 = base64urlEncodeString(JSON.stringify(body));
  const signature = await hmacSha256Bytes(secret, payloadB64);
  return `${payloadB64}.${base64urlEncodeBytes(signature)}`;
}

async function verifyStoreFulfillmentToken(env, token, expected = {}, options = {}) {
  const secret = getStoreFulfillmentSecret(env);
  if (!secret) {
    return { ok: false, status: 503, error: 'Store fulfillment signing is not configured' };
  }

  const [payloadB64, signatureB64] = String(token || '').split('.');
  if (!payloadB64 || !signatureB64) {
    return { ok: false, status: 403, error: 'Invalid fulfillment link' };
  }

  const expectedSignature = base64urlEncodeBytes(await hmacSha256Bytes(secret, payloadB64));
  if (!timingSafeEqual(signatureB64, expectedSignature)) {
    return { ok: false, status: 403, error: 'Invalid fulfillment link' };
  }

  let payload;
  try {
    payload = JSON.parse(base64urlDecodeToString(payloadB64));
  } catch {
    return { ok: false, status: 403, error: 'Invalid fulfillment link' };
  }

  const nowSeconds = Math.floor(Date.now() / 1000);
  const signedExpiresAt = Number(payload.exp || 0);
  if (!Number.isFinite(signedExpiresAt) || signedExpiresAt <= 0) {
    return { ok: false, status: 403, error: 'Invalid fulfillment link' };
  }
  const legacyEventWindowEndsAt = Math.min(
    Number(options.allowExpiredUntilSeconds || 0) || 0,
    nowSeconds + STORE_EVENT_REMINDER_TTL_SECONDS
  );
  if (signedExpiresAt < nowSeconds && legacyEventWindowEndsAt < nowSeconds) {
    return { ok: false, status: 410, error: 'Fulfillment link expired' };
  }

  for (const key of ['orderToken', 'itemId', 'action']) {
    if (String(payload[key] || '') !== String(expected[key] || '')) {
      return { ok: false, status: 403, error: 'Invalid fulfillment link' };
    }
  }

  return { ok: true, payload };
}

async function storeDownloadAbuseKey(request, env, orderToken = '') {
  const address = String(
    request.headers.get('CF-Connecting-IP') ||
    request.headers.get('X-Forwarded-For')?.split(',')[0] ||
    'unknown'
  ).trim();
  const secret = getStoreFulfillmentSecret(env);
  const fingerprint = secret
    ? base64urlEncodeBytes(await hmacSha256Bytes(secret, `download-abuse:${address}`)).slice(0, 20)
    : 'unconfigured';
  return `download-abuse:${String(orderToken || '').trim()}:${fingerprint}`;
}

function storeDownloadAbuseResponse(env, record = {}) {
  const now = Math.floor(Date.now() / 1000);
  const retryAfter = Math.max(1, Number(record.lockedUntil || 0) - now);
  return privateJsonResponse({
    error: 'Download access is temporarily locked after repeated failed attempts.',
    retryAfter
  }, 429, env, {
    'Retry-After': String(retryAfter)
  });
}

async function checkStoreDownloadAbuseLock(request, env, orderToken = '') {
  if (!env.RATELIMIT) return { allowed: false, response: privateJsonResponse({ error: RATELIMIT_REQUIRED_ERROR }, 503, env) };
  const key = await storeDownloadAbuseKey(request, env, orderToken);
  const record = await env.RATELIMIT.get(key, { type: 'json' }) || {};
  if (Number(record.lockedUntil || 0) > Math.floor(Date.now() / 1000)) {
    return { allowed: false, response: storeDownloadAbuseResponse(env, record), key };
  }
  return { allowed: true, key, record };
}

async function updateStoreDownloadAbuseSummary(env, orderToken = '', record = {}) {
  if (!env.STORE_STATE || !STORE_ORDER_TOKEN_PATTERN.test(String(orderToken || ''))) return;
  const key = `download-abuse-summary:${orderToken}`;
  const summary = await env.STORE_STATE.get(key, { type: 'json' }) || {
    failedAttempts: 0,
    softLocks: 0
  };
  summary.failedAttempts = Number(summary.failedAttempts || 0) + 1;
  if (record.locked === true) summary.softLocks = Number(summary.softLocks || 0) + 1;
  summary.lastFailedAt = new Date().toISOString();
  summary.lastLockedUntil = record.locked === true ? new Date(Number(record.lockedUntil || 0) * 1000).toISOString() : String(summary.lastLockedUntil || '');
  await env.STORE_STATE.put(key, JSON.stringify(summary), { expirationTtl: STORE_DOWNLOAD_ABUSE_SUMMARY_TTL_SECONDS });
}

async function recordStoreDownloadFailure(request, env, orderToken = '', existing = null) {
  const key = existing?.key || await storeDownloadAbuseKey(request, env, orderToken);
  return withRateLimitKeyLock(key, async () => {
    const now = Math.floor(Date.now() / 1000);
    const record = await env.RATELIMIT.get(key, { type: 'json' }) || {};
    if (!Number(record.windowReset || 0) || now >= Number(record.windowReset || 0)) {
      record.count = 0;
      record.windowReset = now + STORE_DOWNLOAD_FAILURE_WINDOW_SECONDS;
    }
    record.count = Number(record.count || 0) + 1;
    record.lastFailedAt = now;
    const newlyLocked = record.count >= STORE_DOWNLOAD_FAILURE_LIMIT && Number(record.lockedUntil || 0) <= now;
    if (newlyLocked) record.lockedUntil = now + STORE_DOWNLOAD_SOFT_LOCK_SECONDS;
    await env.RATELIMIT.put(key, JSON.stringify(record), {
      expirationTtl: Math.max(STORE_DOWNLOAD_FAILURE_WINDOW_SECONDS, STORE_DOWNLOAD_SOFT_LOCK_SECONDS) + 60
    });
    await updateStoreDownloadAbuseSummary(env, orderToken, {
      locked: newlyLocked,
      lockedUntil: record.lockedUntil
    });
    return {
      locked: Number(record.lockedUntil || 0) > now,
      response: Number(record.lockedUntil || 0) > now ? storeDownloadAbuseResponse(env, record) : null
    };
  });
}

async function clearStoreDownloadFailureWindow(request, env, orderToken = '') {
  if (!env.RATELIMIT || typeof env.RATELIMIT.delete !== 'function') return;
  await env.RATELIMIT.delete(await storeDownloadAbuseKey(request, env, orderToken));
}

async function hmacSha256Bytes(secret, data) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(String(secret || '')),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(String(data || '')));
  return new Uint8Array(signature);
}

function base64urlEncodeString(value) {
  return base64urlEncodeBytes(new TextEncoder().encode(String(value || '')));
}

function base64EncodeString(value) {
  return base64Encode(new TextEncoder().encode(String(value || '')));
}

function base64urlEncodeBytes(bytes) {
  let binary = '';
  for (const byte of bytes || []) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64urlDecodeToString(value) {
  let normalized = String(value || '').replace(/-/g, '+').replace(/_/g, '/');
  while (normalized.length % 4) normalized += '=';
  const binary = atob(normalized);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) {
    bytes[index] = binary.charCodeAt(index);
  }
  return new TextDecoder().decode(bytes);
}

function getStoreOrderRouteBaseUrl(request, env) {
  const configured = String(env.WORKER_BASE || env.CANONICAL_WORKER_BASE || '').replace(/\/+$/, '');
  if (configured) return configured;
  try {
    return new URL(request.url).origin;
  } catch {
    return '';
  }
}

function buildStoreFulfillmentUrl(request, env, orderToken, section, itemId, suffix = '', token = '') {
  const path = `/api/orders/${encodeURIComponent(orderToken)}/${section}/${encodeURIComponent(itemId)}${suffix}`;
  const base = getStoreOrderRouteBaseUrl(request, env);
  const url = new URL(path, base || request.url);
  if (token) url.searchParams.set('token', token);
  return url.href;
}

function getStoreFulfillmentPublicBaseUrl(env = {}) {
  const configured = String(getWorkerBase(env) || env.WORKER_BASE || env.CANONICAL_WORKER_BASE || '').replace(/\/+$/, '');
  if (configured) return configured;
  return String(getSiteBase(env) || DEFAULT_SITE_BASE || '').replace(/\/+$/, '');
}

function buildStoreFulfillmentPublicUrl(env, orderToken, section, itemId, suffix = '', token = '') {
  const path = `/api/orders/${encodeURIComponent(orderToken)}/${section}/${encodeURIComponent(itemId)}${suffix}`;
  const base = getStoreFulfillmentPublicBaseUrl(env);
  try {
    const url = new URL(path, base || DEFAULT_SITE_BASE);
    if (token) url.searchParams.set('token', token);
    return url.href;
  } catch {
    return '';
  }
}

function getStoreEventFulfillmentExpiresAtSeconds(event = null) {
  const startsAtMs = parseTimestampMs(event?.startsAt);
  if (!Number.isFinite(startsAtMs)) return 0;
  const endsAtMs = parseTimestampMs(event?.endsAt);
  const safeEndsAtMs = Number.isFinite(endsAtMs) && endsAtMs > startsAtMs
    ? endsAtMs
    : startsAtMs + (2 * 60 * 60 * 1000);
  return Math.floor((safeEndsAtMs + (24 * 60 * 60 * 1000)) / 1000);
}

function getStoreEventFulfillmentTokenTtlSeconds(event = null) {
  const expiresAtSeconds = getStoreEventFulfillmentExpiresAtSeconds(event);
  if (!expiresAtSeconds) return STORE_FULFILLMENT_TOKEN_TTL_SECONDS;
  const ttlSeconds = expiresAtSeconds - Math.floor(Date.now() / 1000);
  return Math.max(60, Math.min(STORE_EVENT_REMINDER_TTL_SECONDS, ttlSeconds));
}

function getStoreCheckInHtmlUrl(value = '') {
  try {
    const url = new URL(String(value || ''));
    url.searchParams.set('format', 'html');
    return url.toString();
  } catch {
    return String(value || '');
  }
}

async function buildStoreCheckInQrSvg(checkInUrl = '') {
  if (!checkInUrl) return '';
  return QRCode.toString(checkInUrl, {
    type: 'svg',
    margin: 1,
    color: {
      dark: '#101215',
      light: '#ffffff'
    }
  });
}

async function buildStoreTicketEmailArtifacts(env, storedOrder = {}, item = {}, itemId = '', options = {}) {
  if (!isStoreTicketLikeItem(item)) return null;
  const orderToken = String(storedOrder.orderToken || storedOrder.orderDraft?.orderToken || '').trim();
  const event = summarizeStoreEventDetails(item.eventDetails);
  const requestedTokenTtlSeconds = Number(options.tokenTtlSeconds || 0);
  const tokenTtlSeconds = Math.max(
    60,
    Math.min(
      STORE_EVENT_REMINDER_TTL_SECONDS,
      Number.isFinite(requestedTokenTtlSeconds) && requestedTokenTtlSeconds > 0
        ? requestedTokenTtlSeconds
        : getStoreEventFulfillmentTokenTtlSeconds(event)
    )
  );
  const checkInToken = await signStoreFulfillmentToken(env, { orderToken, itemId, action: 'check_in' }, tokenTtlSeconds);
  if (!orderToken || !checkInToken) return null;

  const checkInUrl = getStoreCheckInHtmlUrl(
    buildStoreFulfillmentPublicUrl(env, orderToken, 'check-in', itemId, '', checkInToken)
  );
  const qrSvg = await buildStoreCheckInQrSvg(checkInUrl);
  const ticketSvg = buildStoreTicketSvg(env, storedOrder, item, itemId, checkInUrl, qrSvg);
  return { checkInUrl, qrSvg, ticketSvg, tokenTtlSeconds };
}

function getStoreDownloadFileKey(item = {}) {
  return String(item.download?.file_key || item.download?.fileKey || item.download?.key || item.sku || '').trim();
}

function getStoreDownloadFilename(item = {}) {
  return sanitizeDownloadFilename(
    item.download?.filename ||
    item.download?.file_name ||
    `${item.name || item.sku || 'store-download'}`
  );
}

function sanitizeDownloadFilename(value) {
  return String(value || 'store-download')
    .trim()
    .replace(/[^A-Za-z0-9._ -]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120) || 'store-download';
}

function downloadFilenameToFileKey(value) {
  return sanitizeDownloadFilename(value)
    .toLowerCase()
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100) || 'store-download';
}

function getStoreDownloadUrlMap(env = {}) {
  const raw = String(env.STORE_DOWNLOAD_URLS_JSON || '').trim();
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function resolveStoreDownloadUrl(env, item = {}) {
  const direct = String(item.download?.url || item.download?.href || '').trim();
  if (isSafeRedirectUrl(direct)) return direct;

  const fileKey = getStoreDownloadFileKey(item);
  const urlMap = getStoreDownloadUrlMap(env);
  const mapped = String(urlMap[fileKey] || '').trim();
  if (isSafeRedirectUrl(mapped)) return mapped;

  const envKey = `STORE_DOWNLOAD_URL_${fileKey.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}`;
  const envMapped = String(env?.[envKey] || '').trim();
  return isSafeRedirectUrl(envMapped) ? envMapped : '';
}

function isSafeRedirectUrl(value) {
  if (!value) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

function hasStoreDownloadHandler(env, item = {}) {
  return Boolean(
    resolveStoreDownloadUrl(env, item) ||
    (env.STORE_DOWNLOADS && getStoreDownloadFileKey(item))
  );
}

function getStoreDownloadAccessRecords(storedOrder = {}) {
  const records = storedOrder.downloadAccess;
  return records && typeof records === 'object' && !Array.isArray(records) ? records : {};
}

function getStoreDownloadAccessIssueTime(storedOrder = {}, nowIso = '') {
  return String(
    storedOrder.confirmedAt ||
    storedOrder.orderDraft?.confirmedAt ||
    storedOrder.createdAt ||
    storedOrder.orderDraft?.createdAt ||
    nowIso ||
    new Date().toISOString()
  );
}

function getStoreDownloadAccessState(storedOrder = {}, itemId = '', item = {}, now = new Date()) {
  const normalizedItemId = normalizeStoreFulfillmentId(itemId);
  const nowDate = now instanceof Date ? now : new Date(String(now || ''));
  const nowIso = Number.isFinite(nowDate.getTime()) ? nowDate.toISOString() : new Date().toISOString();
  const records = getStoreDownloadAccessRecords(storedOrder);
  const record = records[normalizedItemId] && typeof records[normalizedItemId] === 'object'
    ? records[normalizedItemId]
    : {};
  const issuedAt = String(record.issuedAt || record.reissuedAt || getStoreDownloadAccessIssueTime(storedOrder, nowIso));
  const statusValue = String(record.status || '').trim().toLowerCase();
  const revoked = statusValue === 'revoked' || statusValue === 'expired';
  const revokedAt = String(record.revokedAt || record.expiredAt || (revoked ? record.updatedAt : '') || '');

  return {
    itemId: normalizedItemId,
    status: revoked ? 'revoked' : 'active',
    available: isStoreOrderFulfillmentReady(storedOrder) && !revoked,
    issuedAt,
    expiresAt: '',
    expiresInSeconds: 0,
    expiresHours: 0,
    updatedAt: String(record.updatedAt || ''),
    updatedBy: String(record.updatedBy || ''),
    reissuedAt: String(record.reissuedAt || ''),
    revokedAt,
    expiredAt: revokedAt,
    history: (Array.isArray(record.history) ? record.history : []).slice(-10).map((entry) => ({
      action: String(entry?.action || ''),
      at: String(entry?.at || ''),
      by: String(entry?.by || '')
    }))
  };
}

function summarizeStoreDownloadAccessForBuyer(access = {}) {
  return {
    status: access.status || '',
    available: access.available === true,
    expiresAt: '',
    expiresInSeconds: 0,
    expiresHours: 0,
    revokedAt: access.revokedAt || access.expiredAt || ''
  };
}

function buildStoreDownloadAccessRecord(action, previousRecord = {}, _item = {}, auth = {}, nowIso = new Date().toISOString()) {
  const requestedAction = String(action || '').trim().toLowerCase();
  const normalizedAction = requestedAction === 'expire' ? 'revoke' : requestedAction;
  const previousHistory = Array.isArray(previousRecord.history) ? previousRecord.history : [];
  const updatedBy = String(auth.user?.email || auth.email || '').trim();
  const next = {
    ...previousRecord,
    status: normalizedAction === 'revoke' ? 'revoked' : 'active',
    expiresAt: '',
    expiresHours: 0,
    updatedAt: nowIso,
    updatedBy
  };

  if (normalizedAction === 'revoke') {
    next.revokedAt = nowIso;
    next.expiredAt = nowIso;
  } else {
    next.issuedAt = next.issuedAt || nowIso;
    next.reissuedAt = nowIso;
    next.revokedAt = '';
    next.expiredAt = '';
  }

  next.history = previousHistory.slice(-9).concat([{
    action: normalizedAction,
    at: nowIso,
    by: updatedBy
  }]);
  return next;
}

async function buildStoreSummaryItem(request, env, storedOrder, item = {}, index = 0, fulfillmentReady = false) {
  const orderToken = String(storedOrder.orderToken || storedOrder.orderDraft?.orderToken || '').trim();
  const itemId = getStoreFulfillmentId(item, index);
  const type = getStoreFulfillmentType(item);
  const summary = {
    id: itemId,
    productId: item.productId || '',
    variantId: item.variantId || '',
    sku: item.sku || '',
    name: item.name || '',
    variantLabel: item.variantLabel || '',
    quantity: Math.max(1, Number(item.quantity || 1) || 1),
    unitPriceCents: Math.max(0, Number(item.unitPriceCents || 0) || 0),
    subtotalCents: Math.max(0, Number(item.subtotalCents || 0) || 0),
    currency: item.currency || storedOrder.orderDraft?.currency || 'USD',
    fulfillmentType: type,
    event: summarizeStoreEventDetails(item.eventDetails),
    registration: normalizeStoredEventRegistration(item.registration),
    actions: {}
  };

  if (!fulfillmentReady) return summary;

  if (isStoreDownloadItem(item) && !item.softwareLicense) {
    const access = getStoreDownloadAccessState(storedOrder, itemId, item);
    const fileReady = hasStoreDownloadHandler(env, item);
    if (!access.available || !fileReady) {
      summary.actions.download = {
        label: 'Download',
        available: false,
        reason: access.available ? 'not_configured' : 'revoked',
        message: access.available
          ? 'Download is not available yet.'
          : 'Download access has been revoked. Contact support if this looks wrong.',
        access: summarizeStoreDownloadAccessForBuyer(access)
      };
      return summary;
    }

    const tokenTtlSeconds = STORE_FULFILLMENT_TOKEN_TTL_SECONDS;
    const token = await signStoreFulfillmentToken(env, { orderToken, itemId, action: 'download' }, tokenTtlSeconds);
    if (token) {
      summary.actions.download = {
        href: buildStoreFulfillmentUrl(request, env, orderToken, 'downloads', itemId, '', token),
        label: 'Download',
        available: true,
        expiresInSeconds: tokenTtlSeconds,
        access: summarizeStoreDownloadAccessForBuyer(access)
      };
    }
  }

  if (isStoreTicketLikeItem(item)) {
    const eventTokenTtlSeconds = getStoreEventFulfillmentTokenTtlSeconds(summary.event);
    const ticketToken = await signStoreFulfillmentToken(
      env,
      { orderToken, itemId, action: 'ticket' },
      eventTokenTtlSeconds
    );
    const checkInToken = await signStoreFulfillmentToken(
      env,
      { orderToken, itemId, action: 'check_in' },
      eventTokenTtlSeconds
    );
    if (ticketToken) {
      summary.actions.ticket = {
        href: buildStoreFulfillmentUrl(request, env, orderToken, 'tickets', itemId, '.svg', ticketToken),
        label: type === 'rsvp' ? 'Open RSVP' : 'Open ticket',
        expiresInSeconds: eventTokenTtlSeconds
      };
    }
    if (checkInToken) {
      summary.actions.checkIn = {
        href: buildStoreFulfillmentUrl(request, env, orderToken, 'check-in', itemId, '', checkInToken),
        label: 'Check-in',
        expiresInSeconds: eventTokenTtlSeconds
      };
    }
    if (item.eventDetails?.ics !== false && item.eventDetails?.starts_at) {
      const calendarToken = await signStoreFulfillmentToken(
        env,
        { orderToken, itemId, action: 'calendar' },
        eventTokenTtlSeconds
      );
      if (calendarToken) {
        summary.actions.calendar = {
          href: buildStoreFulfillmentUrl(request, env, orderToken, 'calendar', itemId, '.ics', calendarToken),
          label: 'Add to calendar',
          expiresInSeconds: eventTokenTtlSeconds
        };
      }
    }
  }

  return summary;
}

function summarizeStoreEventDetails(eventDetails = null) {
  if (!eventDetails || typeof eventDetails !== 'object') return null;
  return {
    startsAt: eventDetails.starts_at || eventDetails.startsAt || '',
    endsAt: eventDetails.ends_at || eventDetails.endsAt || '',
    venue: eventDetails.venue || '',
    address: eventDetails.address || '',
    ticketDelivery: eventDetails.ticket_delivery || eventDetails.ticketDelivery || '',
    calendar: eventDetails.ics !== false && Boolean(eventDetails.starts_at || eventDetails.startsAt)
  };
}

function storeEmailDryRunEnabled(env = {}) {
  const storeRaw = String(env.STORE_EMAIL_DRY_RUN || '').trim().toLowerCase();
  const resendRaw = String(env.RESEND_EMAIL_DRY_RUN || '').trim().toLowerCase();
  return storeRaw === '1' || storeRaw === 'true' || resendRaw === '1' || resendRaw === 'true';
}

async function buildStoreOrderSummary(request, env, storedOrder = {}) {
  const orderDraft = storedOrder.orderDraft || {};
  const fulfillmentReady = isStoreOrderFulfillmentReady(storedOrder);
  const items = await Promise.all((Array.isArray(orderDraft.items) ? orderDraft.items : []).map(
    (item, index) => buildStoreSummaryItem(request, env, storedOrder, item, index, fulfillmentReady)
  ));

  const summary = {
    ok: true,
    orderToken: storedOrder.orderToken || orderDraft.orderToken || '',
    status: storedOrder.status || orderDraft.status || STORE_ORDER_STATUS_DRAFT,
    fulfillmentReady,
    createdAt: storedOrder.createdAt || orderDraft.createdAt || '',
    confirmedAt: storedOrder.confirmedAt || orderDraft.confirmedAt || '',
    failedAt: storedOrder.failedAt || orderDraft.failedAt || '',
    expiresAt: storedOrder.expiresAt || orderDraft.expiresAt || '',
    preferredLang: orderDraft.preferredLang || storedOrder.preferredLang || DEFAULT_I18N_LANG,
    customer: {
      email: orderDraft.customer?.email || '',
      name: orderDraft.customer?.name || ''
    },
    totals: {
      ...(orderDraft.totals || {}),
      currency: orderDraft.currency || storedOrder.payment?.currency || 'USD'
    },
    payment: {
      required: storedOrder.payment?.required === true,
      provider: storedOrder.payment?.provider || null,
      status: storedOrder.payment?.status || (orderDraft.totals?.requiresPayment ? 'pending' : 'not_required'),
      amountCents: Math.max(0, Number(storedOrder.payment?.amountCents ?? orderDraft.totals?.totalCents ?? 0) || 0),
      currency: storedOrder.payment?.currency || orderDraft.currency || 'USD'
    },
    items,
    shipping: orderDraft.fulfillment?.requiresShipping || orderDraft.totals?.requiresShipping
      ? {
          required: true,
          option: orderDraft.shippingOption || 'standard',
          address: orderDraft.shippingAddress || null
        }
      : { required: false }
  };

  if (softwareLicensingEnabled(env) && hasSoftware(orderDraft) && fulfillmentReady) {
    summary.software = { token: await signStoreFulfillmentToken(env, { orderToken: summary.orderToken, itemId: 'software', action: 'manage' }, 900) };
  }

  if (storeEmailDryRunEnabled(env)) {
    summary.emailDelivery = {
      customer: {
        sent: storedOrder.emailSent === true,
        dryRun: storedOrder.emailDryRun === true,
        attempted: Boolean(storedOrder.emailSentAt || storedOrder.emailAttemptedAt),
        error: storedOrder.emailError || ''
      },
      admin: {
        sent: storedOrder.adminNotificationEmailSent === true,
        dryRun: storedOrder.adminNotificationEmailDryRun === true,
        attempted: Boolean(storedOrder.adminNotificationEmailSentAt || storedOrder.adminNotificationEmailAttemptedAt),
        recipientCount: Array.isArray(storedOrder.adminNotificationEmailRecipients)
          ? storedOrder.adminNotificationEmailRecipients.length
          : 0,
        errorCount: Array.isArray(storedOrder.adminNotificationEmailErrors)
          ? storedOrder.adminNotificationEmailErrors.length
          : 0
      }
    };
  }

  return summary;
}

async function handleStoreSoftwareManagement(request, env, orderToken, action) {
  if (!softwareLicensingEnabled(env)) return privateJsonResponse({ error: 'Licensing unavailable' }, 404, env);
  const origin = requireTrustedSiteOrigin(request, env);
  if (!origin.ok) return origin.response;
  const rate = await checkRateLimit(request, env, { ...RATE_LIMITS.orderRead, privateResponse: true });
  if (!rate.allowed) return rate.response;
  let payload;
  if (action === 'download') payload = Object.fromEntries(new URL(request.url).searchParams);
  else {
    const parsed = await parseJsonRequestBody(request, env, { maxBytes: 4096, privateResponse: true });
    if (!parsed.ok) return parsed.response;
    payload = parsed.body || {};
  }
  const expected = { orderToken, itemId: action === 'download' ? `${payload.lineId}:${payload.releaseId}` : 'software', action: action === 'download' ? 'software-download' : 'manage' };
  const verified = await verifyStoreFulfillmentToken(env, payload.token, expected);
  if (!verified.ok) return privateJsonResponse({ error: verified.error }, verified.status, env);
  const loaded = await loadStoreOrderForRead(env, orderToken);
  if (!loaded.ok) return privateJsonResponse({ error: loaded.error }, loaded.status, env);
  if (!isStoreOrderFulfillmentReady(loaded.storedOrder) || !hasSoftware(loaded.storedOrder.orderDraft)) return privateJsonResponse({ error: 'Software order unavailable' }, 409, env);
  try {
    if (action === 'download') {
      const grant = await callSoftwareBilling(env, orderToken, 'recover', { lineId: payload.lineId });
      const response = await licensingRequest(env, 'customer-download', { id: grant.id, product: grant.product, release: payload.releaseId }, request.headers.has('Range') ? { Range: request.headers.get('Range') } : {});
      const headers = new Headers(response.headers);
      headers.set('Cache-Control', 'private, no-store'); headers.set('X-Robots-Tag', 'noindex, nofollow'); headers.set('Referrer-Policy', 'no-referrer');
      return new Response(response.body, { status: response.status, headers });
    }
    const returnUrl = new URL(getLocalizedPath('/order-success/', loaded.storedOrder.orderDraft.preferredLang), getSiteBase(env));
    returnUrl.searchParams.set('orderToken', orderToken);
    const result = await callSoftwareBilling(env, orderToken, action === 'status' ? 'customer' : action, {
      lineId: payload.lineId, invoiceId: payload.invoiceId, id: payload.id, sessionId: payload.sessionId, returnUrl: returnUrl.href,
      action:payload.action,generation:payload.generation,installation:payload.installation,revision:payload.revision,cursor:payload.cursor,actor:'customer',actorRef:await sha256HexString(orderToken)
    });
    if (action === 'status') {
      for (const license of result.licenses) for (const release of license.releases) {
        const token = await signStoreFulfillmentToken(env, { orderToken, itemId: `${license.lineId}:${release.id}`, action: 'software-download' }, 900);
        const url = new URL(`/api/orders/${orderToken}/software/download`, request.url);
        url.search = new URLSearchParams({ token, lineId: license.lineId, releaseId: release.id }).toString();
        release.url = url.href;
      }
    }
    // Only explicit key reveal returns a key; never expose internal grant IDs/hashes.
    return privateJsonResponse(action === 'recover' ? { key: result.key } : result, 200, env);
  } catch (error) { return privateJsonResponse({ error: error.message || 'Software management unavailable' }, error.status || 503, env); }
}

async function handleStoreOrderRoute(request, env, route) {
  if (route.kind === 'invalid') {
    return privateJsonResponse({ error: route.error || 'Invalid Store order route' }, 400, env);
  }

  const trustedOrigin = requireTrustedSiteOrigin(request, env);
  if (!trustedOrigin.ok) return trustedOrigin.response;

  const abuse = route.kind === 'download'
    ? await checkStoreDownloadAbuseLock(request, env, route.orderToken)
    : { allowed: true };
  if (!abuse.allowed) return abuse.response;

  const loaded = await loadStoreOrderForRead(env, route.orderToken);
  if (!loaded.ok) {
    return storeFulfillmentErrorResponse(request, env, route, loaded.error, loaded.status || 404);
  }

  if (route.kind === 'summary') {
    return privateJsonResponse(await buildStoreOrderSummary(request, env, loaded.storedOrder), 200, env);
  }

  if (!isStoreOrderFulfillmentReady(loaded.storedOrder)) {
    return storeFulfillmentErrorResponse(
      request,
      env,
      route,
      'Store order is not ready for fulfillment',
      409,
      loaded.storedOrder
    );
  }

  const match = findStoreFulfillmentItem(loaded.storedOrder, route.itemId);
  if (!match) {
    return storeFulfillmentErrorResponse(
      request,
      env,
      route,
      'Store fulfillment item not found',
      404,
      loaded.storedOrder
    );
  }

  const tokenCheck = await verifyStoreFulfillmentToken(env, new URL(request.url).searchParams.get('token'), {
    orderToken: route.orderToken,
    itemId: match.itemId,
    action: route.kind
  }, {
    allowExpiredUntilSeconds: route.kind === 'check_in'
      ? getStoreEventFulfillmentExpiresAtSeconds(summarizeStoreEventDetails(match.item.eventDetails))
      : 0
  });
  if (!tokenCheck.ok) {
    if (route.kind === 'download') {
      const failure = await recordStoreDownloadFailure(request, env, route.orderToken, abuse);
      if (failure.locked) return failure.response;
    }
    return storeFulfillmentErrorResponse(
      request,
      env,
      route,
      tokenCheck.error,
      tokenCheck.status || 403,
      loaded.storedOrder
    );
  }

  if (route.kind === 'download') {
    const access = getStoreDownloadAccessState(loaded.storedOrder, match.itemId, match.item);
    if (!access.available) {
      const failure = await recordStoreDownloadFailure(request, env, route.orderToken, abuse);
      if (failure.locked) return failure.response;
      return privateJsonResponse({ error: 'Store download access revoked' }, 410, env);
    }
    await clearStoreDownloadFailureWindow(request, env, route.orderToken);
    return handleStoreDownload(request, env, loaded.storedOrder, match.item, match.itemId);
  }
  if (route.kind === 'ticket') {
    return handleStoreTicketSvg(request, env, loaded.storedOrder, match.item, match.itemId);
  }
  if (route.kind === 'calendar') {
    return handleStoreCalendar(request, env, loaded.storedOrder, match.item, match.itemId);
  }
  if (route.kind === 'check_in') {
    return handleStoreCheckIn(request, env, loaded.storedOrder, match.item, match.itemId);
  }

  return privateJsonResponse({ error: 'Store fulfillment route not found' }, 404, env);
}

function privateArtifactHeaders(env, contentType, extraHeaders = {}) {
  const origin = getAllowedOrigin(env, false);
  const credentialHeaders = origin && origin !== '*'
    ? { 'Access-Control-Allow-Credentials': 'true' }
    : {};
  return {
    'Content-Type': contentType,
    'Cache-Control': PRIVATE_NO_STORE_CACHE_CONTROL,
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-admin-key, x-store-admin-csrf',
    'Access-Control-Expose-Headers': 'Content-Disposition',
    ...credentialHeaders,
    ...extraHeaders,
    ...SECURITY_HEADERS
  };
}

function isStoreCatalogDownloadProduct(product = {}) {
  const fulfillmentType = String(product.fulfillment_type || product.type || '').trim().toLowerCase();
  if (fulfillmentType === 'digital') return true;
  if (product.download && typeof product.download === 'object') return true;
  return (Array.isArray(product.variants) ? product.variants : []).some((variant) => (
    variant?.download && typeof variant.download === 'object'
  ));
}

function buildStoreCatalogDownloadItem(product = {}, variant = null) {
  const variantId = String(variant?.id || '').trim();
  const download = variant?.download && typeof variant.download === 'object'
    ? variant.download
    : (product.download && typeof product.download === 'object' ? product.download : {});
  return {
    ...product,
    variantId,
    variantLabel: String(variant?.label || ''),
    sku: String(variant?.sku || product.sku || product.id || '').trim(),
    name: String(product.name || product.id || ''),
    download
  };
}

function readR2ObjectContentType(object = null) {
  if (!object) return '';
  const direct = String(object.httpMetadata?.contentType || '').trim();
  if (direct) return direct;

  if (typeof object.writeHttpMetadata === 'function') {
    try {
      const headers = new Headers();
      object.writeHttpMetadata(headers);
      return String(headers.get('Content-Type') || '').trim();
    } catch {
      return '';
    }
  }

  return '';
}

async function inspectStoreDownloadObject(env, fileKey = '') {
  const normalizedFileKey = String(fileKey || '').trim();
  const result = {
    bucketConfigured: Boolean(env.STORE_DOWNLOADS),
    checked: false,
    exists: null,
    contentType: '',
    size: null,
    uploaded: '',
    error: ''
  };

  if (!result.bucketConfigured || !normalizedFileKey) return result;

  result.checked = true;
  try {
    const object = typeof env.STORE_DOWNLOADS.head === 'function'
      ? await env.STORE_DOWNLOADS.head(normalizedFileKey)
      : await env.STORE_DOWNLOADS.get(normalizedFileKey);
    if (!object) {
      result.exists = false;
      return result;
    }

    result.exists = true;
    result.contentType = readR2ObjectContentType(object);
    const size = Number(object.size ?? object.httpMetadata?.contentLength);
    result.size = Number.isFinite(size) && size >= 0 ? Math.round(size) : null;
    result.uploaded = object.uploaded instanceof Date
      ? object.uploaded.toISOString()
      : String(object.uploaded || '');
    return result;
  } catch (error) {
    result.exists = false;
    result.error = error instanceof Error ? error.message : String(error || 'R2 object check failed');
    return result;
  }
}

async function buildAdminStoreDownloadRow(env, product = {}, variant = null, options = {}) {
  const item = buildStoreCatalogDownloadItem(product, variant);
  const productId = String(product.id || '').trim();
  const variantId = String(item.variantId || '').trim();
  const fileKey = getStoreDownloadFileKey(item);
  const filename = getStoreDownloadFilename(item);
  const directUrl = resolveStoreDownloadUrl(env, item);
  const listedFile = options.listedByFileKey?.get(fileKey) || null;
  const object = listedFile
    ? {
      bucketConfigured: true,
      checked: true,
      exists: true,
      contentType: listedFile.contentType || '',
      size: listedFile.size ?? null,
      uploaded: listedFile.uploadedAt || '',
      error: '',
      source: 'list'
    }
    : options.listComplete === true && fileKey
      ? {
        bucketConfigured: true,
        checked: true,
        exists: false,
        contentType: '',
        size: null,
        uploaded: '',
        error: '',
        source: 'list'
      }
      : {
        ...(await inspectStoreDownloadObject(env, fileKey)),
        source: fileKey ? 'head' : 'none'
      };
  const ready = object.exists === true || Boolean(directUrl);
  let status = 'not_configured';
  if (ready) {
    status = object.exists === true ? 'r2_ready' : 'url_ready';
  } else if (fileKey) {
    status = object.bucketConfigured ? 'missing' : 'bucket_missing';
  }

  return {
    productId,
    variantId,
    sku: item.sku,
    label: variantId
      ? `${String(product.name || productId)} (${String(item.variantLabel || variantId)})`
      : String(product.name || productId),
    productName: String(product.name || productId),
    variantLabel: String(item.variantLabel || ''),
    fileKey,
    filename,
    delivery: String(item.download?.delivery || 'signed_link'),
    expiresHours: Number.isFinite(Number(item.download?.expires_hours ?? item.download?.expiresHours))
      ? Math.max(0, Number(item.download?.expires_hours ?? item.download?.expiresHours))
      : null,
    status,
    ready,
    r2: object,
    fallbackUrlConfigured: Boolean(directUrl),
    source: object.exists === true ? 'r2' : (directUrl ? 'url' : '')
  };
}

async function listAdminStoreDownloadLibraryFiles(env) {
  if (!env.STORE_DOWNLOADS || typeof env.STORE_DOWNLOADS.list !== 'function') {
    return { files: [], listCalls: 0, complete: false };
  }
  const files = [];
  let cursor = undefined;
  let truncated = true;
  let listCalls = 0;
  while (truncated && files.length < 500) {
    const page = await env.STORE_DOWNLOADS.list({
      cursor,
      limit: Math.min(100, 500 - files.length)
    });
    listCalls += 1;
    for (const object of page.objects || []) {
      const key = String(object.key || '').trim();
      if (!key) continue;
      files.push({
        fileKey: key,
        filename: sanitizeDownloadFilename(object.customMetadata?.filename || key),
        contentType: readR2ObjectContentType(object),
        size: Number.isFinite(Number(object.size)) ? Number(object.size) : null,
        uploadedAt: object.uploaded instanceof Date
          ? object.uploaded.toISOString()
          : String(object.uploaded || object.customMetadata?.uploaded_at || ''),
        uploadedBy: String(object.customMetadata?.uploaded_by || '').trim(),
        source: 'r2',
        ready: true,
        status: 'r2_ready'
      });
    }
    truncated = page.truncated === true;
    cursor = page.cursor;
  }
  files.sort((a, b) => a.filename.localeCompare(b.filename) || a.fileKey.localeCompare(b.fileKey));
  return { files, listCalls, complete: truncated !== true };
}

async function buildAdminStoreDownloadsSnapshot(env) {
  const catalog = normalizeStoreCatalogSnapshot(getStoreCatalogSnapshot(env));
  const library = await listAdminStoreDownloadLibraryFiles(env);
  const libraryFiles = library.files;
  const listedByFileKey = new Map(libraryFiles.map((file) => [file.fileKey, file]));
  const targets = [];

  for (const product of catalog.products || []) {
    if (!isStoreCatalogDownloadProduct(product)) continue;
    const variants = Array.isArray(product.variants) ? product.variants : [];
    if (variants.length > 0) {
      for (const variant of variants) {
        targets.push([product, variant]);
      }
      continue;
    }
    targets.push([product, null]);
  }

  const rows = await Promise.all(targets.map(([product, variant]) => (
    buildAdminStoreDownloadRow(env, product, variant, {
      listedByFileKey,
      listComplete: library.complete
    })
  )));
  const attachedByFileKey = new Map();
  for (const row of rows) {
    if (!row.fileKey) continue;
    const attached = attachedByFileKey.get(row.fileKey) || [];
    attached.push({
      productId: row.productId,
      variantId: row.variantId,
      label: row.label,
      sku: row.sku
    });
    attachedByFileKey.set(row.fileKey, attached);
  }
  const libraryByFileKey = new Map(libraryFiles.map((file) => [file.fileKey, file]));
  for (const row of rows) {
    if (!row.fileKey || libraryByFileKey.has(row.fileKey)) continue;
    libraryFiles.push({
      fileKey: row.fileKey,
      filename: row.filename || row.fileKey,
      contentType: row.r2?.contentType || '',
      size: row.r2?.size ?? null,
      uploadedAt: row.r2?.uploaded || '',
      uploadedBy: '',
      source: row.source || 'catalog',
      ready: row.ready,
      status: row.status
    });
    libraryByFileKey.set(row.fileKey, libraryFiles[libraryFiles.length - 1]);
  }
  const files = libraryFiles.map((file) => ({
    ...file,
    attachedTo: attachedByFileKey.get(file.fileKey) || []
  })).sort((a, b) => a.filename.localeCompare(b.filename) || a.fileKey.localeCompare(b.fileKey));

  return {
    rows,
    files,
    bucketConfigured: Boolean(env.STORE_DOWNLOADS),
    r2Checks: rows.filter((row) => row.r2?.checked).length,
    r2HeadCalls: rows.filter((row) => row.r2?.source === 'head').length,
    r2ListCalls: library.listCalls,
    r2ListComplete: library.complete,
    totals: {
      count: rows.length,
      ready: rows.filter((row) => row.ready).length,
      missing: rows.filter((row) => !row.ready).length,
      r2Ready: rows.filter((row) => row.status === 'r2_ready').length,
      urlReady: rows.filter((row) => row.status === 'url_ready').length,
      files: files.length
    },
    updatedAt: new Date().toISOString()
  };
}

const BLOCKED_ADMIN_STORE_DOWNLOAD_CONTENT_TYPES = new Set([
  'application/ecmascript',
  'application/javascript',
  'application/x-javascript',
  'application/xhtml+xml',
  'image/svg+xml',
  'text/ecmascript',
  'text/html',
  'text/javascript'
]);

function isBlockedAdminStoreDownloadContentType(contentType = '') {
  const normalized = String(contentType || '').split(';')[0].trim().toLowerCase();
  if (!normalized) return false;
  if (BLOCKED_ADMIN_STORE_DOWNLOAD_CONTENT_TYPES.has(normalized)) return true;
  return normalized.endsWith('/javascript');
}

function adminStoreDownloadBase64ByteLength(base64 = '') {
  const normalized = String(base64 || '').replace(/\s+/g, '');
  const padding = normalized.endsWith('==') ? 2 : normalized.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((normalized.length * 3) / 4) - padding);
}

function decodeAdminStoreDownloadBase64(base64 = '') {
  let normalized = String(base64 || '').replace(/\s+/g, '');
  while (normalized.length % 4) normalized += '=';
  const binary = atob(normalized);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function normalizeAdminStoreDownloadFileKey(value, label = 'Store download file key') {
  const fileKey = String(value || '').trim();
  if (!fileKey) {
    return { ok: false, status: 400, error: `${label} is required.` };
  }
  if (fileKey.length > 512 || /[\x00-\x1F\x7F]/.test(fileKey)) {
    return { ok: false, status: 400, error: `${label} is invalid.` };
  }
  return { ok: true, value: fileKey };
}

function findAdminStoreDownloadUploadTarget(env, body = {}) {
  const productId = String(body.productId || body.product_id || '').trim();
  const variantId = String(body.variantId || body.variant_id || '').trim();
  if (!productId) {
    return { ok: false, status: 400, error: 'Store download upload requires a product ID.' };
  }

  const catalog = normalizeStoreCatalogSnapshot(getStoreCatalogSnapshot(env));
  const product = catalog.productById.get(productId);
  if (!product) {
    return { ok: false, status: 404, error: 'Store download upload references an unknown product.' };
  }

  const variants = Array.isArray(product.variants) ? product.variants : [];
  const variantDownloads = variants.some((variant) => variant?.download && typeof variant.download === 'object');
  if (!variantId && variantDownloads && !(product.download && typeof product.download === 'object')) {
    return { ok: false, status: 400, error: 'Store download upload requires a variant ID for this product.' };
  }

  let variant = null;
  if (variantId) {
    variant = variants.find((candidate) => String(candidate?.id || '').trim() === variantId) || null;
    if (!variant) {
      return { ok: false, status: 404, error: 'Store download upload references an unknown variant.' };
    }
  }

  const item = buildStoreCatalogDownloadItem(product, variant);
  if (!isStoreCatalogDownloadProduct(product)) {
    return { ok: false, status: 400, error: 'Store download upload target is not a digital download product.' };
  }

  const fileKey = getStoreDownloadFileKey(item);
  if (!fileKey) {
    return { ok: false, status: 400, error: 'Store download upload target has no file key.' };
  }
  const normalizedFileKey = normalizeAdminStoreDownloadFileKey(fileKey, 'Store download upload target file key');
  if (!normalizedFileKey.ok) return normalizedFileKey;

  return {
    ok: true,
    product,
    variant,
    item,
    productId,
    variantId,
    sku: item.sku,
    fileKey,
    configuredFilename: getStoreDownloadFilename(item)
  };
}

function normalizeAdminStoreDownloadFilePayload(body = {}, fallbackFilename = 'store-download') {
  const content = String(body.content || body.dataBase64 || '').trim();
  const dataUrlMatch = content.match(/^data:([^;]*);base64,/i);
  const dataUrlContentType = dataUrlMatch ? dataUrlMatch[1].trim().toLowerCase() : '';
  const suppliedContentType = String(body.contentType || body.content_type || '').split(';')[0].trim().toLowerCase();
  if (dataUrlContentType && suppliedContentType && dataUrlContentType !== suppliedContentType) {
    return { ok: false, status: 400, error: 'Store download content type does not match the uploaded file.' };
  }

  const contentType = suppliedContentType || dataUrlContentType || 'application/octet-stream';
  if (isBlockedAdminStoreDownloadContentType(contentType)) {
    return { ok: false, status: 400, error: 'Store download upload type is not allowed.' };
  }

  const base64 = content.replace(/^data:[^;]*;base64,/i, '').replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64) || base64.length % 4 === 1) {
    return { ok: false, status: 400, error: 'Store download content must be base64 encoded.' };
  }

  const estimatedBytes = adminStoreDownloadBase64ByteLength(base64);
  if (estimatedBytes <= 0) {
    return { ok: false, status: 400, error: 'Store download upload is empty.' };
  }
  if (estimatedBytes > MAX_ADMIN_STORE_DOWNLOAD_FILE_BYTES) {
    return { ok: false, status: 413, error: 'Store download upload must be 100 MB or smaller.' };
  }

  const filename = sanitizeDownloadFilename(body.filename || fallbackFilename);
  return {
    ok: true,
    base64,
    estimatedBytes,
    filename,
    contentType
  };
}

function normalizeAdminStoreDownloadUploadBody(body = {}, env) {
  const target = findAdminStoreDownloadUploadTarget(env, body);
  if (!target.ok) return target;

  const payload = normalizeAdminStoreDownloadFilePayload(
    body,
    target.configuredFilename || target.fileKey
  );
  if (!payload.ok) return payload;

  return {
    ok: true,
    ...target,
    ...payload
  };
}

function normalizeAdminStoreDownloadCreateBody(body = {}) {
  const payloadResult = normalizeAdminStoreDownloadFilePayload(
    body,
    body.filename || 'store-download'
  );
  if (!payloadResult.ok) {
    return { ok: false, status: payloadResult.status || 422, errors: [payloadResult.error] };
  }
  const fileKeyResult = normalizeAdminStoreDownloadFileKey(
    body.fileKey || body.file_key || downloadFilenameToFileKey(payloadResult.filename),
    'Download file key'
  );
  if (fileKeyResult.ok && !isValidSlug(fileKeyResult.value)) {
    return { ok: false, status: 422, errors: ['Download file key must be a URL-safe lowercase slug.'] };
  }
  if (!fileKeyResult.ok) {
    return { ok: false, status: fileKeyResult.status || 422, errors: [fileKeyResult.error] };
  }

  return {
    ok: true,
    fileKey: fileKeyResult.value,
    filename: payloadResult.filename,
    contentType: payloadResult.contentType,
    base64: payloadResult.base64,
    estimatedBytes: payloadResult.estimatedBytes
  };
}

async function handleAdminStoreDownloads(request, env, ctx = null) {
  const auth = await requireAdminSession(request, env, 'fulfillment:manage', { accessScope: STORE_ADMIN_SCOPE });
  if (!auth.ok) return auth.response;

  const cached = await tryAdminStoreReadWorkersCache(request, env, ctx, auth, 'downloads');
  if (cached.response) return cached.response;
  const snapshot = await buildAdminStoreDownloadsSnapshot(env);
  return privateAdminStoreReadGatewayResponse(
    buildAdminStoreDownloadsReadPayload(snapshot),
    auth,
    cached.metadata,
    env,
    { routeId: 'downloads', startedAt: cached.startedAt }
  );
}

async function handleAdminStoreDownloadUpload(request, env, ctx = null) {
  const parsedBody = await parseJsonRequestBody(request, env, {
    maxBytes: MAX_ADMIN_STORE_DOWNLOAD_UPLOAD_BODY_BYTES,
    privateResponse: true,
    emptyValue: {}
  });
  if (!parsedBody.ok) return parsedBody.response;

  const auth = await requireAdminSession(request, env, 'fulfillment:manage', {
    accessScope: STORE_ADMIN_SCOPE,
    requireCsrf: true
  });
  if (!auth.ok) return auth.response;

  if (!env.STORE_DOWNLOADS || typeof env.STORE_DOWNLOADS.put !== 'function') {
    return privateJsonResponse({
      error: 'Store downloads bucket is not configured for uploads.',
      code: 'store_downloads_bucket_missing',
      writeBudget: adminWriteBudget({ readOnly: false, kvWritesExpected: 0, kvListExpected: 0, r2WritesExpected: 0 })
    }, 503, env);
  }

  const normalized = normalizeAdminStoreDownloadUploadBody(parsedBody.body || {}, env);
  if (!normalized.ok) {
    return privateJsonResponse({
      error: normalized.error || 'Invalid Store download upload.',
      writeBudget: adminWriteBudget({ readOnly: false, kvWritesExpected: 0, kvListExpected: 0, r2WritesExpected: 0 })
    }, normalized.status || 400, env);
  }

  let bytes;
  try {
    bytes = decodeAdminStoreDownloadBase64(normalized.base64);
  } catch {
    return privateJsonResponse({
      error: 'Store download content must be base64 encoded.',
      writeBudget: adminWriteBudget({ readOnly: false, kvWritesExpected: 0, kvListExpected: 0, r2WritesExpected: 0 })
    }, 400, env);
  }

  if (bytes.byteLength <= 0 || bytes.byteLength > MAX_ADMIN_STORE_DOWNLOAD_FILE_BYTES) {
    return privateJsonResponse({
      error: bytes.byteLength > MAX_ADMIN_STORE_DOWNLOAD_FILE_BYTES
        ? 'Store download upload must be 100 MB or smaller.'
        : 'Store download upload is empty.',
      writeBudget: adminWriteBudget({ readOnly: false, kvWritesExpected: 0, kvListExpected: 0, r2WritesExpected: 0 })
    }, bytes.byteLength > MAX_ADMIN_STORE_DOWNLOAD_FILE_BYTES ? 413 : 400, env);
  }

  const uploadedAt = new Date().toISOString();
  const contentDisposition = `attachment; filename="${normalized.filename}"`;
  await env.STORE_DOWNLOADS.put(normalized.fileKey, bytes, {
    httpMetadata: {
      contentType: normalized.contentType,
      contentDisposition
    },
    customMetadata: {
      filename: normalized.filename,
      product_id: normalized.productId,
      variant_id: normalized.variantId,
      uploaded_by: String(auth.user.email || ''),
      uploaded_at: uploadedAt
    }
  });

  const auditKey = await recordAdminAuditEvent(env, {
    action: 'store_download:upload',
    adminEmail: auth.user.email,
    adminRole: auth.user.role,
    productId: normalized.productId,
    variantId: normalized.variantId,
    sku: normalized.sku,
    fileKey: normalized.fileKey,
    filename: normalized.filename,
    contentType: normalized.contentType,
    bytes: bytes.byteLength
  });
  invalidateStoreReadCachesForMutation(env, ctx, 'download_library');

  return privateJsonResponse({
    success: true,
    scope: STORE_ADMIN_SCOPE,
    productId: normalized.productId,
    variantId: normalized.variantId,
    sku: normalized.sku,
    fileKey: normalized.fileKey,
    filename: normalized.filename,
    contentType: normalized.contentType,
    bytes: bytes.byteLength,
    uploadedAt,
    auditKey,
    writeBudget: adminWriteBudget({
      readOnly: false,
      kvWritesExpected: 1,
      kvListExpected: 0,
      r2WritesExpected: 1
    })
  }, 200, env);
}

async function handleAdminStoreDownloadCreate(request, env, ctx = null) {
  const parsedBody = await parseJsonRequestBody(request, env, {
    maxBytes: MAX_ADMIN_STORE_DOWNLOAD_UPLOAD_BODY_BYTES,
    privateResponse: true,
    emptyValue: {}
  });
  if (!parsedBody.ok) return parsedBody.response;

  const auth = await requireAdminSession(request, env, 'fulfillment:manage', {
    accessScope: STORE_ADMIN_SCOPE,
    requireCsrf: true
  });
  if (!auth.ok) return auth.response;

  if (!env.STORE_DOWNLOADS || typeof env.STORE_DOWNLOADS.put !== 'function') {
    return privateJsonResponse({
      error: 'Store downloads bucket is not configured for uploads.',
      code: 'store_downloads_bucket_missing',
      writeBudget: adminWriteBudget({ readOnly: false, kvWritesExpected: 0, kvListExpected: 0, r2WritesExpected: 0 })
    }, 503, env);
  }

  const normalized = normalizeAdminStoreDownloadCreateBody(parsedBody.body || {});
  if (!normalized.ok) {
    return privateJsonResponse({
      success: false,
      errors: normalized.errors || ['Invalid Store download.'],
      writeBudget: adminWriteBudget({ readOnly: false, kvWritesExpected: 0, kvListExpected: 0, r2WritesExpected: 0 })
    }, normalized.status || 422, env);
  }

  let bytes;
  try {
    bytes = decodeAdminStoreDownloadBase64(normalized.base64);
  } catch {
    return privateJsonResponse({
      error: 'Store download content must be base64 encoded.',
      writeBudget: adminWriteBudget({ readOnly: false, kvWritesExpected: 0, kvListExpected: 0, r2WritesExpected: 0 })
    }, 400, env);
  }

  if (bytes.byteLength <= 0 || bytes.byteLength > MAX_ADMIN_STORE_DOWNLOAD_FILE_BYTES) {
    return privateJsonResponse({
      error: bytes.byteLength > MAX_ADMIN_STORE_DOWNLOAD_FILE_BYTES
        ? 'Store download upload must be 100 MB or smaller.'
        : 'Store download upload is empty.',
      writeBudget: adminWriteBudget({ readOnly: false, kvWritesExpected: 0, kvListExpected: 0, r2WritesExpected: 0 })
    }, bytes.byteLength > MAX_ADMIN_STORE_DOWNLOAD_FILE_BYTES ? 413 : 400, env);
  }

  const uploadedAt = new Date().toISOString();
  await env.STORE_DOWNLOADS.put(normalized.fileKey, bytes, {
    httpMetadata: {
      contentType: normalized.contentType,
      contentDisposition: `attachment; filename="${normalized.filename}"`
    },
    customMetadata: {
      file_key: normalized.fileKey,
      filename: normalized.filename,
      uploaded_by: String(auth.user.email || ''),
      uploaded_at: uploadedAt
    }
  });

  const auditKey = await recordAdminAuditEvent(env, {
    action: 'store_download:create',
    adminEmail: auth.user.email,
    adminRole: auth.user.role,
    fileKey: normalized.fileKey,
    filename: normalized.filename,
    contentType: normalized.contentType,
    bytes: bytes.byteLength
  });
  invalidateStoreReadCachesForMutation(env, ctx, 'download_library');

  return privateJsonResponse({
    success: true,
    scope: STORE_ADMIN_SCOPE,
    uploaded: true,
    fileKey: normalized.fileKey,
    filename: normalized.filename,
    contentType: normalized.contentType,
    bytes: bytes.byteLength,
    uploadedAt,
    auditKey,
    writeBudget: adminWriteBudget({
      readOnly: false,
      kvWritesExpected: 1,
      kvListExpected: 0,
      r2WritesExpected: 1
    })
  }, 200, env);
}

async function handleAdminStoreDownloadDelete(request, env, ctx = null) {
  const parsedBody = await parseJsonRequestBody(request, env, {
    maxBytes: 4096,
    privateResponse: true,
    emptyValue: {}
  });
  if (!parsedBody.ok) return parsedBody.response;

  const auth = await requireAdminSession(request, env, 'fulfillment:manage', {
    accessScope: STORE_ADMIN_SCOPE,
    requireCsrf: true
  });
  if (!auth.ok) return auth.response;

  if (!env.STORE_DOWNLOADS || typeof env.STORE_DOWNLOADS.delete !== 'function') {
    return privateJsonResponse({
      error: 'Store downloads bucket is not configured for deletes.',
      code: 'store_downloads_bucket_missing',
      writeBudget: adminWriteBudget({ readOnly: false, kvWritesExpected: 0, kvListExpected: 0, r2WritesExpected: 0 })
    }, 503, env);
  }

  const fileKeyResult = normalizeAdminStoreDownloadFileKey(
    parsedBody.body?.fileKey || parsedBody.body?.file_key,
    'Download file key'
  );
  if (!fileKeyResult.ok) {
    return privateJsonResponse({
      error: fileKeyResult.error || 'Download file key is invalid.',
      writeBudget: adminWriteBudget({ readOnly: false, kvWritesExpected: 0, kvListExpected: 0, r2WritesExpected: 0 })
    }, fileKeyResult.status || 400, env);
  }

  const fileKey = fileKeyResult.value;
  const filename = sanitizeDownloadFilename(parsedBody.body?.filename || fileKey);
  const existing = await inspectStoreDownloadObject(env, fileKey);
  if (existing.checked && existing.exists === false) {
    return privateJsonResponse({
      error: 'Store download file was not found.',
      fileKey,
      writeBudget: adminWriteBudget({ readOnly: false, kvWritesExpected: 0, kvListExpected: 0, r2WritesExpected: 0 })
    }, 404, env);
  }

  await env.STORE_DOWNLOADS.delete(fileKey);
  const auditKey = await recordAdminAuditEvent(env, {
    action: 'store_download:delete',
    adminEmail: auth.user.email,
    adminRole: auth.user.role,
    fileKey,
    filename,
    contentType: existing.contentType || '',
    bytes: existing.size ?? null
  });
  invalidateStoreReadCachesForMutation(env, ctx, 'download_library');

  return privateJsonResponse({
    success: true,
    scope: STORE_ADMIN_SCOPE,
    deleted: true,
    fileKey,
    filename,
    auditKey,
    writeBudget: adminWriteBudget({
      readOnly: false,
      kvWritesExpected: 1,
      kvListExpected: 0,
      r2WritesExpected: 1
    })
  }, 200, env);
}

async function handleStoreDownload(_request, env, _storedOrder, item = {}, itemId = '') {
  if (!isStoreDownloadItem(item)) {
    return privateJsonResponse({ error: 'Store item is not a digital download' }, 404, env);
  }

  const fileKey = getStoreDownloadFileKey(item);
  const filename = getStoreDownloadFilename(item);
  if (env.STORE_DOWNLOADS && fileKey) {
    const object = await env.STORE_DOWNLOADS.get(fileKey);
    if (object) {
      const headers = privateArtifactHeaders(env, object.httpMetadata?.contentType || 'application/octet-stream', {
        'Content-Disposition': `attachment; filename="${filename}"`
      });
      if (typeof object.writeHttpMetadata === 'function') {
        const metadataHeaders = new Headers();
        object.writeHttpMetadata(metadataHeaders);
        const contentType = metadataHeaders.get('Content-Type');
        if (contentType) headers['Content-Type'] = contentType;
      }
      return new Response(object.body, { status: 200, headers });
    }
  }

  const targetUrl = resolveStoreDownloadUrl(env, item);
  if (targetUrl) {
    return new Response(null, {
      status: 302,
      headers: privateArtifactHeaders(env, 'text/plain; charset=utf-8', {
        Location: targetUrl
      })
    });
  }

  return privateJsonResponse({
    error: 'Store download is not configured yet',
    itemId
  }, 404, env);
}

async function handleStoreTicketSvg(request, env, storedOrder = {}, item = {}, itemId = '') {
  if (!isStoreTicketLikeItem(item)) {
    return privateJsonResponse({ error: 'Store item is not a ticket or RSVP' }, 404, env);
  }

  const orderToken = String(storedOrder.orderToken || storedOrder.orderDraft?.orderToken || '').trim();
  const event = summarizeStoreEventDetails(item.eventDetails);
  const checkInToken = await signStoreFulfillmentToken(
    env,
    { orderToken, itemId, action: 'check_in' },
    getStoreEventFulfillmentTokenTtlSeconds(event)
  );
  const checkInUrl = getStoreCheckInHtmlUrl(
    buildStoreFulfillmentUrl(request, env, orderToken, 'check-in', itemId, '', checkInToken)
  );
  const qrSvg = await buildStoreCheckInQrSvg(checkInUrl);
  const ticketSvg = buildStoreTicketSvg(env, storedOrder, item, itemId, checkInUrl, qrSvg);
  return new Response(ticketSvg, {
    status: 200,
    headers: privateArtifactHeaders(env, 'image/svg+xml; charset=utf-8', {
      'Content-Disposition': `inline; filename="${sanitizeDownloadFilename(`${itemId || 'store-ticket'}.svg`)}"`
    })
  });
}

function buildStoreTicketSvg(env, storedOrder = {}, item = {}, itemId = '', checkInUrl = '', qrSvg = '') {
  const type = getStoreFulfillmentType(item);
  const heading = type === 'rsvp' ? 'RSVP' : 'Ticket';
  const title = item.name || heading;
  const variant = item.variantLabel ? ` (${item.variantLabel})` : '';
  const ticketTitle = `${title}${variant}`;
  const quantity = Math.max(1, Number(item.quantity || 1) || 1);
  const event = summarizeStoreEventDetails(item.eventDetails);
  const eventTime = formatStoreEventDisplay(event, env);
  const holder = storedOrder.orderDraft?.customer?.name || storedOrder.orderDraft?.customer?.email || '';
  const orderToken = String(storedOrder.orderToken || storedOrder.orderDraft?.orderToken || '').trim();
  const orderReference = getStoreOrderDisplayReference(orderToken);
  const qrDataUri = `data:image/svg+xml;base64,${base64EncodeString(qrSvg)}`;
  const contentX = 88;
  const contentWidth = 544;
  const titleBlock = renderSvgTextBlock(ticketTitle, {
    x: contentX,
    y: 210,
    maxWidth: contentWidth,
    maxLines: 3,
    fontSizes: [48, 44, 40, 36],
    fontWeight: 900,
    fill: '#101215',
    lineHeightFactor: 1.12
  });
  const eventTimeBlock = renderSvgTextBlock(eventTime || 'Event details pending', {
    x: contentX,
    y: titleBlock.bottomY + 56,
    maxWidth: contentWidth,
    maxLines: 2,
    fontSizes: [25, 23, 21],
    fontWeight: 400,
    fill: '#252930',
    lineHeightFactor: 1.2
  });
  const venueBlock = renderSvgTextBlock(event?.venue || '', {
    x: contentX,
    y: eventTimeBlock.bottomY + 50,
    maxWidth: contentWidth,
    maxLines: 2,
    fontSizes: [24, 22, 20],
    fontWeight: 400,
    fill: '#252930',
    lineHeightFactor: 1.18
  });
  const addressBlock = renderSvgTextBlock(event?.address || '', {
    x: contentX,
    y: venueBlock.bottomY + 38,
    maxWidth: contentWidth,
    maxLines: 2,
    fontSizes: [20, 18],
    fontWeight: 400,
    fill: '#5d6573',
    lineHeightFactor: 1.24
  });
  const maxQrBottom = 872;
  let qrY = Math.max(430, addressBlock.bottomY + 64);
  let qrSize = Math.min(360, maxQrBottom - qrY);
  if (qrSize < 280) {
    qrSize = 280;
    qrY = Math.min(qrY, maxQrBottom - qrSize);
  }
  const qrX = Math.round((720 - qrSize) / 2);
  const orderBlock = renderSvgTextBlock(`Order: ${orderReference}`, {
    x: contentX,
    y: 908,
    maxWidth: contentWidth,
    maxLines: 2,
    fontSizes: [20, 18, 16],
    fontWeight: 400,
    fill: '#252930',
    lineHeightFactor: 1.18
  });
  const detailsBlock = renderSvgTextBlock(`Qty: ${quantity}${holder ? ` · ${holder}` : ''}`, {
    x: contentX,
    y: Math.min(968, orderBlock.bottomY + 34),
    maxWidth: contentWidth,
    maxLines: 1,
    fontSizes: [20, 18, 16],
    fontWeight: 400,
    fill: '#252930',
    lineHeightFactor: 1.18
  });

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="720" height="1040" viewBox="0 0 720 1040" role="img" aria-label="${escapeXml(`${heading} ${ticketTitle}`)}">
  <desc>${escapeXml(`${heading} ${ticketTitle}. Order ${orderToken}. Quantity ${quantity}.`)}</desc>
  <rect width="720" height="1040" fill="#f0f1ed"/>
  <rect x="44" y="44" width="632" height="952" rx="18" fill="#ffffff" stroke="#101215" stroke-width="4"/>
  <text x="88" y="132" font-family="Inter, Arial, sans-serif" font-size="28" font-weight="800" fill="#252930" letter-spacing="3">${escapeXml(heading.toUpperCase())}</text>
  ${titleBlock.markup}
  ${eventTimeBlock.markup}
  ${venueBlock.markup}
  ${addressBlock.markup}
  <image href="${qrDataUri}" x="${qrX}" y="${qrY}" width="${qrSize}" height="${qrSize}"/>
  ${orderBlock.markup}
  ${detailsBlock.markup}
</svg>`;
}

function formatStoreEventDisplay(event = null, env = {}, preferredLang = DEFAULT_I18N_LANG) {
  if (!event?.startsAt) return '';
  const start = new Date(event.startsAt);
  if (Number.isNaN(start.getTime())) return '';
  try {
    return new Intl.DateTimeFormat(normalizePreferredLang(preferredLang).startsWith('es') ? 'es-US' : 'en-US', {
      timeZone: getPlatformTimeZone(env),
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZoneName: 'short'
    }).format(start);
  } catch {
    return start.toISOString();
  }
}

function getStoreOrderDisplayReference(value = '') {
  const orderToken = String(value || '').trim();
  return orderToken.replace(/^store-order-/i, '') || orderToken;
}

function storeCheckInPrefersHtml(request) {
  const url = new URL(request.url);
  const requestedFormat = String(url.searchParams.get('format') || '').trim().toLowerCase();
  if (requestedFormat === 'json') return false;
  if (requestedFormat === 'html') return true;
  return String(request.headers.get('Accept') || '').toLowerCase().includes('text/html');
}

function getStoreCheckInPreferredLang(request, storedOrder = {}) {
  const storedLang = storedOrder.orderDraft?.preferredLang || storedOrder.preferredLang;
  if (storedLang) return normalizePreferredLang(storedLang);
  const urlLang = new URL(request.url).searchParams.get('lang');
  if (urlLang) return normalizePreferredLang(urlLang);
  const requestedLang = String(request.headers.get('Accept-Language') || '').split(',')[0];
  return normalizePreferredLang(requestedLang);
}

function formatStoreCheckInTimestamp(value, env = {}, preferredLang = DEFAULT_I18N_LANG) {
  const timestamp = new Date(String(value || ''));
  if (Number.isNaN(timestamp.getTime())) return '';
  try {
    return new Intl.DateTimeFormat(normalizePreferredLang(preferredLang).startsWith('es') ? 'es-US' : 'en-US', {
      timeZone: getPlatformTimeZone(env),
      dateStyle: 'medium',
      timeStyle: 'short'
    }).format(timestamp);
  } catch {
    return timestamp.toISOString();
  }
}

function storeCheckInPageStyles() {
  return `
    :root { color-scheme: light; font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
    * { box-sizing: border-box; }
    html { background: #f0f1ed; color: #252930; }
    body { margin: 0; min-width: 0; min-height: 100svh; padding: clamp(1rem, 5vw, 3rem); display: grid; place-items: center; }
    main { width: min(100%, 44rem); min-width: 0; }
    .card { min-width: 0; overflow: hidden; padding: clamp(1.25rem, 5vw, 3rem); background: #fff; border: 3px solid #101215; border-radius: 1rem; box-shadow: 0 1rem 3rem rgba(16, 18, 21, .12); }
    .eyebrow { margin: 0 0 .75rem; color: #5d6573; font-size: .78rem; font-weight: 800; letter-spacing: .14em; text-transform: uppercase; }
    .status { display: inline-flex; max-width: 100%; align-items: center; gap: .45rem; margin: 0 0 1rem; padding: .45rem .7rem; border: 2px solid currentColor; border-radius: 999px; font-size: .9rem; font-weight: 800; overflow-wrap: anywhere; }
    .status--valid { color: #17683a; background: #eef9f2; }
    .status--used { color: #7b4b00; background: #fff7e8; }
    .status--error { color: #9b1c1c; background: #fff0f0; }
    h1 { max-width: 100%; margin: 0; color: #101215; font-size: clamp(2rem, 8vw, 4.5rem); line-height: .98; letter-spacing: -.035em; overflow-wrap: anywhere; }
    .event { max-width: 100%; margin: 1.25rem 0 0; font-size: clamp(1.2rem, 4vw, 1.65rem); font-weight: 800; line-height: 1.15; overflow-wrap: anywhere; }
    .variant { margin: .4rem 0 0; color: #5d6573; font-size: 1rem; overflow-wrap: anywhere; }
    dl { min-width: 0; margin: 2rem 0 0; display: grid; gap: 0; border-top: 1px solid #d2d7df; }
    .detail { min-width: 0; padding: .9rem 0; display: grid; gap: .25rem; border-bottom: 1px solid #d2d7df; }
    dt { color: #5d6573; font-size: .78rem; font-weight: 800; letter-spacing: .08em; text-transform: uppercase; }
    dd { min-width: 0; margin: 0; font-size: 1rem; line-height: 1.45; overflow-wrap: anywhere; word-break: break-word; }
    .reference { font-family: ui-monospace, SFMono-Regular, Consolas, "Liberation Mono", monospace; font-size: .92rem; }
    .notice { max-width: 100%; margin: 1.5rem 0 0; padding: 1rem; background: #f0f1ed; border-radius: .6rem; color: #4d5562; line-height: 1.5; overflow-wrap: anywhere; }
    .actions { margin: 1.5rem 0 0; }
    .actions a { display: inline-flex; max-width: 100%; min-height: 2.75rem; align-items: center; justify-content: center; padding: .7rem 1rem; color: #fff; background: #101215; border: 2px solid #101215; border-radius: .4rem; font-weight: 800; text-align: center; text-decoration: none; overflow-wrap: anywhere; }
    .actions a:hover { color: #101215; background: #fff; }
    .actions a:focus-visible { outline: 3px solid #101215; outline-offset: 3px; }
    @media (min-width: 40rem) {
      .detail { grid-template-columns: minmax(7rem, 9rem) minmax(0, 1fr); align-items: baseline; gap: 1rem; }
    }
  `;
}

function buildStoreCheckInDocument({
  lang = DEFAULT_I18N_LANG,
  pageTitle = '',
  statusLabel = '',
  statusTone = 'error',
  heading = '',
  eventName = '',
  variantLabel = '',
  details = [],
  notice = '',
  returnLabel = '',
  returnUrl = '/'
} = {}) {
  const normalizedTone = ['valid', 'used', 'error'].includes(statusTone) ? statusTone : 'error';
  const detailMarkup = details
    .filter((entry) => entry?.label && entry?.value)
    .map((entry) => `<div class="detail">
      <dt>${escapeXml(entry.label)}</dt>
      <dd${entry.reference ? ' class="reference"' : ''}>${escapeXml(entry.value)}</dd>
    </div>`)
    .join('');

  return `<!doctype html>
<html lang="${escapeXml(lang)}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow, noarchive">
  <title>${escapeXml(pageTitle)}</title>
  <style>${storeCheckInPageStyles()}</style>
</head>
<body>
  <main>
    <section class="card" aria-labelledby="check-in-heading">
      <p class="eyebrow">${escapeXml(pageTitle)}</p>
      <p class="status status--${normalizedTone}">${escapeXml(statusLabel)}</p>
      <h1 id="check-in-heading">${escapeXml(heading)}</h1>
      ${eventName ? `<p class="event">${escapeXml(eventName)}</p>` : ''}
      ${variantLabel ? `<p class="variant">${escapeXml(variantLabel)}</p>` : ''}
      ${detailMarkup ? `<dl>${detailMarkup}</dl>` : ''}
      ${notice ? `<p class="notice">${escapeXml(notice)}</p>` : ''}
      ${returnLabel ? `<p class="actions"><a href="${escapeXml(returnUrl)}">${escapeXml(returnLabel)}</a></p>` : ''}
    </section>
  </main>
</body>
</html>`;
}

function privateStoreHtmlResponse(html, status, env, lang) {
  return new Response(html, {
    status,
    headers: privateArtifactHeaders(env, 'text/html; charset=utf-8', {
      'Content-Language': normalizePreferredLang(lang),
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      'Permissions-Policy': 'camera=(), geolocation=(), microphone=()',
      'X-Robots-Tag': 'noindex, nofollow, noarchive',
      Vary: 'Accept'
    })
  });
}

function getStoreCheckInReturnUrl(env, preferredLang) {
  const siteBase = String(getSiteBase(env) || env.SITE_BASE || DEFAULT_SITE_BASE || '').trim();
  try {
    return new URL(getLocalizedPath('/', preferredLang), siteBase).toString();
  } catch {
    return getLocalizedPath('/', preferredLang);
  }
}

async function storeFulfillmentErrorResponse(request, env, route, error, status = 400, storedOrder = {}) {
  if (route?.kind !== 'check_in' || !storeCheckInPrefersHtml(request)) {
    return privateJsonResponse(
      { error },
      status,
      env,
      route?.kind === 'check_in' ? { Vary: 'Accept' } : {}
    );
  }

  const lang = getStoreCheckInPreferredLang(request, storedOrder);
  const { t } = await getStoreTranslator(env, lang, 'fulfillment');
  const message = status === 410
    ? t('check_in.expired_error', 'This ticket link has expired. Open the latest ticket from the order page.')
    : status === 404
      ? t('check_in.missing_error', 'This ticket could not be found.')
      : status === 409
        ? t('check_in.pending_error', 'This order is not ready for ticket verification yet.')
        : t('check_in.invalid_error', 'This ticket link is invalid. Open the latest ticket from the order page.');
  const pageTitle = t('check_in.error_title', 'Unable to verify ticket');
  const html = buildStoreCheckInDocument({
    lang,
    pageTitle,
    statusLabel: pageTitle,
    statusTone: 'error',
    heading: message,
    returnLabel: t('check_in.return_to_store', 'Return to the store'),
    returnUrl: getStoreCheckInReturnUrl(env, lang)
  });
  return privateStoreHtmlResponse(html, status, env, lang);
}

async function handleStoreCheckIn(request, env, storedOrder = {}, item = {}, itemId = '') {
  if (!isStoreTicketLikeItem(item)) {
    return storeFulfillmentErrorResponse(
      request,
      env,
      { kind: 'check_in' },
      'Store item is not a ticket or RSVP',
      404,
      storedOrder
    );
  }

  const checkIn = getStoreItemCheckInState(storedOrder, itemId, item);
  const event = summarizeStoreEventDetails(item.eventDetails);
  const payload = {
    ok: true,
    valid: true,
    orderToken: storedOrder.orderToken || '',
    itemId,
    status: storedOrder.status || '',
    checkedIn: checkIn.checkedIn,
    checkIn,
    item: {
      sku: item.sku || '',
      name: item.name || '',
      variantLabel: item.variantLabel || '',
      quantity: Math.max(1, Number(item.quantity || 1) || 1),
      fulfillmentType: getStoreFulfillmentType(item)
    },
    customer: {
      name: storedOrder.orderDraft?.customer?.name || '',
      email: storedOrder.orderDraft?.customer?.email || ''
    },
    event,
    launchTest: item.launchTest === true,
    generatedAt: new Date().toISOString()
  };

  if (!storeCheckInPrefersHtml(request)) {
    return privateJsonResponse(payload, 200, env, { Vary: 'Accept' });
  }

  const lang = getStoreCheckInPreferredLang(request, storedOrder);
  const { t } = await getStoreTranslator(env, lang, 'fulfillment');
  const type = getStoreFulfillmentType(item);
  const pageTitle = type === 'rsvp'
    ? t('check_in.rsvp_title', 'RSVP verification')
    : t('check_in.ticket_title', 'Ticket verification');
  const eventTime = formatStoreEventDisplay(event, env, lang) || t('check_in.event_pending', 'Event details pending');
  const eventLocation = [event?.venue, event?.address].filter(Boolean).join(' · ');
  const holder = String(storedOrder.orderDraft?.customer?.name || '').trim();
  const checkedInAt = formatStoreCheckInTimestamp(checkIn.checkedInAt, env, lang);
  const html = buildStoreCheckInDocument({
    lang,
    pageTitle,
    statusLabel: checkIn.checkedIn
      ? t('check_in.checked_in_status', 'Already checked in')
      : t('check_in.valid_status', 'Valid ticket'),
    statusTone: checkIn.checkedIn ? 'used' : 'valid',
    heading: checkIn.checkedIn
      ? t('check_in.checked_in_heading', 'This ticket has already been checked in.')
      : t('check_in.valid_heading', 'This ticket is valid.'),
    eventName: item.name || pageTitle,
    variantLabel: item.variantLabel || '',
    details: [
      { label: t('check_in.when', 'When'), value: eventTime },
      { label: t('check_in.where', 'Where'), value: eventLocation },
      { label: t('check_in.quantity', 'Quantity'), value: String(Math.max(1, Number(item.quantity || 1) || 1)) },
      { label: t('check_in.holder', 'Holder'), value: holder },
      { label: t('check_in.order_email', 'Order email'), value: payload.customer.email },
      {
        label: t('check_in.order_reference', 'Order reference'),
        value: getStoreOrderDisplayReference(storedOrder.orderToken || storedOrder.orderDraft?.orderToken),
        reference: true
      },
      { label: t('check_in.checked_in_at', 'Checked in'), value: checkedInAt }
    ],
    notice: t(
      'check_in.staff_note',
      'This page verifies the ticket. Attendance changes remain available only to authorized staff in the Store admin.'
    ),
    returnLabel: t('check_in.return_to_store', 'Return to the store'),
    returnUrl: getStoreCheckInReturnUrl(env, lang)
  });
  return privateStoreHtmlResponse(html, 200, env, lang);
}

function buildStoreCalendarIcs(env, storedOrder = {}, item = {}, itemId = '', options = {}) {
  if (!isStoreTicketLikeItem(item) || item.eventDetails?.ics === false) {
    return '';
  }

  const event = summarizeStoreEventDetails(item.eventDetails);
  const starts = new Date(event?.startsAt || '');
  if (Number.isNaN(starts.getTime())) {
    return '';
  }
  const ends = event?.endsAt ? new Date(event.endsAt) : new Date(starts.getTime() + (2 * 60 * 60 * 1000));
  const safeEnds = Number.isNaN(ends.getTime()) ? new Date(starts.getTime() + (2 * 60 * 60 * 1000)) : ends;
  const summary = item.name || 'Store event';
  const description = [
    `Order: ${storedOrder.orderToken || ''}`,
    `Item: ${item.name || itemId}`,
    `Quantity: ${Math.max(1, Number(item.quantity || 1) || 1)}`
  ].join('\n');
  const location = [event?.venue, event?.address].filter(Boolean).join(', ');
  const uidHost = getSiteOrigin(env).replace(/^https?:\/\//, '') || 'store.local';
  const method = String(options.method || 'PUBLISH').trim().toUpperCase() === 'REQUEST' ? 'REQUEST' : 'PUBLISH';
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Dust Wave//Store//EN',
    'CALSCALE:GREGORIAN',
    `METHOD:${method}`,
    'BEGIN:VEVENT',
    `UID:${escapeIcsText(`${storedOrder.orderToken || 'store'}-${itemId}@${uidHost}`)}`,
    `DTSTAMP:${formatIcsDate(new Date())}`,
    `DTSTART:${formatIcsDate(starts)}`,
    `DTEND:${formatIcsDate(safeEnds)}`,
    `SUMMARY:${escapeIcsText(summary)}`,
    location ? `LOCATION:${escapeIcsText(location)}` : '',
    `DESCRIPTION:${escapeIcsText(description)}`,
    'STATUS:CONFIRMED',
    'END:VEVENT',
    'END:VCALENDAR'
  ].filter(Boolean).map(foldIcsLine).join('\r\n');
}

function handleStoreCalendar(_request, env, storedOrder = {}, item = {}, itemId = '') {
  if (!isStoreTicketLikeItem(item) || item.eventDetails?.ics === false) {
    return privateJsonResponse({ error: 'Store item does not have calendar fulfillment' }, 404, env);
  }

  const ics = buildStoreCalendarIcs(env, storedOrder, item, itemId, { method: 'PUBLISH' });
  if (!ics) {
    return privateJsonResponse({ error: 'Store event start time is not configured' }, 404, env);
  }

  return new Response(ics, {
    status: 200,
    headers: privateArtifactHeaders(env, 'text/calendar; charset=utf-8', {
      'Content-Disposition': `attachment; filename="${sanitizeDownloadFilename(`${itemId || 'store-event'}.ics`)}"`
    })
  });
}

async function buildStoreEventEmailAttachments(env, storedOrder = {}, item = {}, itemId = '', options = {}) {
  const attachments = [];
  if (!isStoreTicketLikeItem(item)) return attachments;

  const safeItemId = sanitizeDownloadFilename(itemId || item.sku || item.name || 'store-event');
  const calendarMethod = String(options.calendarMethod || 'REQUEST').trim().toUpperCase() === 'PUBLISH' ? 'PUBLISH' : 'REQUEST';
  const ics = buildStoreCalendarIcs(env, storedOrder, item, itemId, { method: calendarMethod });
  if (ics) {
    attachments.push({
      filename: sanitizeDownloadFilename(`${safeItemId}.ics`),
      content: base64EncodeString(ics)
    });
  }

  return attachments;
}

async function buildStoreOrderEventEmailAttachments(env, storedOrder = {}, options = {}) {
  const items = Array.isArray(storedOrder.orderDraft?.items) ? storedOrder.orderDraft.items : [];
  const attachments = [];
  for (let index = 0; index < items.length; index++) {
    const item = items[index] || {};
    if (!isStoreTicketLikeItem(item)) continue;
    const itemId = getStoreFulfillmentId(item, index);
    const itemAttachments = await buildStoreEventEmailAttachments(env, storedOrder, item, itemId, options);
    attachments.push(...itemAttachments);
    if (attachments.length >= 24) break;
  }
  return attachments.slice(0, 24);
}

function getStoreFulfillmentCheckIns(storedOrder = {}) {
  const checkIns = storedOrder.fulfillmentCheckIns;
  return checkIns && typeof checkIns === 'object' && !Array.isArray(checkIns) ? checkIns : {};
}

function getStoreItemQuantity(item = {}) {
  return Math.max(1, Number(item.quantity || 1) || 1);
}

function getStoreRegistrationAttendees(item = {}) {
  const registration = item.registration && typeof item.registration === 'object' && !Array.isArray(item.registration)
    ? item.registration
    : null;
  if (!registration || !Array.isArray(registration.attendees)) return [];
  return registration.attendees.slice(0, getStoreItemQuantity(item)).map((attendee, index) => ({
    id: String(attendee?.id || `attendee-${index + 1}`).trim().slice(0, 80),
    name: String(attendee?.name || '').trim().slice(0, 120),
    answers: Array.isArray(attendee?.answers) ? attendee.answers : []
  }));
}

function normalizeStoreCheckInRecord(record = {}, maxQuantity = 1) {
  const rawQuantity = Number(record.quantity ?? record.count);
  const checkedIn = record.checkedIn === true;
  return {
    checkedIn,
    quantity: checkedIn
      ? Math.max(1, Math.min(maxQuantity, Number.isFinite(rawQuantity) && rawQuantity > 0 ? Math.floor(rawQuantity) : maxQuantity))
      : 0,
    checkedInAt: checkedIn ? String(record.checkedInAt || '') : '',
    checkedInBy: checkedIn ? String(record.checkedInBy || '') : '',
    updatedAt: String(record.updatedAt || ''),
    updatedBy: String(record.updatedBy || ''),
    note: String(record.note || '')
  };
}

function getStoreAttendeeCheckInState(storedOrder = {}, itemId = '', item = {}, attendeeId = '') {
  const normalizedItemId = normalizeStoreFulfillmentId(itemId);
  const checkIns = getStoreFulfillmentCheckIns(storedOrder);
  const itemRecord = checkIns[normalizedItemId] && typeof checkIns[normalizedItemId] === 'object'
    ? checkIns[normalizedItemId]
    : {};
  const attendeeRecords = itemRecord.attendees && typeof itemRecord.attendees === 'object' && !Array.isArray(itemRecord.attendees)
    ? itemRecord.attendees
    : null;
  if (attendeeRecords) {
    const record = attendeeRecords[String(attendeeId || '')];
    return normalizeStoreCheckInRecord(record && typeof record === 'object' ? record : {}, 1);
  }
  // Allocate an item-level record predating attendee check-in in roster order so
  // a partially checked-in legacy party does not become fully checked in.
  const attendees = getStoreRegistrationAttendees(item);
  const attendeeIndex = attendees.findIndex((attendee) => attendee.id === String(attendeeId || ''));
  const legacyState = normalizeStoreCheckInRecord(itemRecord, getStoreItemQuantity(item));
  if (attendeeIndex >= 0 && legacyState.checkedIn && attendeeIndex < legacyState.quantity) {
    return normalizeStoreCheckInRecord({ ...itemRecord, quantity: 1 }, 1);
  }
  return normalizeStoreCheckInRecord({}, 1);
}

function getStoreItemCheckInState(storedOrder = {}, itemId = '', item = {}) {
  const normalizedItemId = normalizeStoreFulfillmentId(itemId);
  const checkIns = getStoreFulfillmentCheckIns(storedOrder);
  const record = checkIns[normalizedItemId] && typeof checkIns[normalizedItemId] === 'object'
    ? checkIns[normalizedItemId]
    : {};
  const itemQuantity = getStoreItemQuantity(item);
  const attendees = getStoreRegistrationAttendees(item);
  if (attendees.length > 0) {
    const attendeeStates = attendees.map((attendee) => getStoreAttendeeCheckInState(
      storedOrder,
      normalizedItemId,
      item,
      attendee.id
    ));
    const checkedAttendees = attendeeStates.filter((state) => state.checkedIn);
    const latestState = checkedAttendees.slice().sort((a, b) => (
      (Date.parse(b.updatedAt || b.checkedInAt || '') || 0) - (Date.parse(a.updatedAt || a.checkedInAt || '') || 0)
    ))[0] || {};
    return {
      checkedIn: checkedAttendees.length === attendees.length,
      quantity: checkedAttendees.length,
      checkedInAt: checkedAttendees.length === attendees.length ? String(latestState.checkedInAt || '') : '',
      checkedInBy: checkedAttendees.length === attendees.length ? String(latestState.checkedInBy || '') : '',
      updatedAt: String(latestState.updatedAt || ''),
      updatedBy: String(latestState.updatedBy || ''),
      note: String(latestState.note || '')
    };
  }

  const normalized = normalizeStoreCheckInRecord(record, itemQuantity);

  return {
    ...normalized
  };
}

function buildAdminStoreFulfillmentItem(storedOrder = {}, item = {}, index = 0) {
  const itemId = getStoreFulfillmentId(item, index);
  const checkIn = getStoreItemCheckInState(storedOrder, itemId, item);
  const fulfillmentType = getStoreFulfillmentType(item) || (item.shippable ? 'physical' : 'digital');
  const downloadAccess = fulfillmentType === 'digital' || isStoreDownloadItem(item)
    ? getStoreDownloadAccessState(storedOrder, itemId, item)
    : null;
  const event = summarizeStoreEventDetails(item.eventDetails);
  const registrationAttendees = getStoreRegistrationAttendees(item).map((attendee) => ({
    ...attendee,
    checkIn: getStoreAttendeeCheckInState(storedOrder, itemId, item, attendee.id)
  }));
  const registration = item.registration && typeof item.registration === 'object' && !Array.isArray(item.registration)
    ? {
        version: Math.max(1, Number(item.registration.version || 1) || 1),
        answers: Array.isArray(item.registration.answers) ? item.registration.answers : [],
        attendees: registrationAttendees
      }
    : null;
  return {
    id: itemId,
    productId: item.productId || '',
    variantId: item.variantId || '',
    sku: item.sku || '',
    name: item.name || '',
    variantLabel: item.variantLabel || '',
    quantity: getStoreItemQuantity(item),
    unitPriceCents: Math.max(0, Number(item.unitPriceCents || 0) || 0),
    subtotalCents: Math.max(0, Number(item.subtotalCents || 0) || 0),
    currency: item.currency || storedOrder.orderDraft?.currency || storedOrder.payment?.currency || 'USD',
    taxCategory: item.taxCategory || '',
    fulfillmentType,
    shippable: item.shippable === true || fulfillmentType === 'physical',
    event,
    registration,
    checkIn,
    checkInAvailable: isStoreTicketLikeItem(item),
    downloadAccess,
    downloadAccessAvailable: downloadAccess?.available === true
  };
}

function normalizeAdminStoreMarketingCode(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

function normalizeAdminStoreOrderAttribution(value = {}) {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  return {
    ref: normalizeAdminStoreMarketingCode(source.ref),
    utmSource: String(source.utmSource || source.utm_source || '').trim().slice(0, 80),
    utmMedium: String(source.utmMedium || source.utm_medium || '').trim().slice(0, 80),
    utmCampaign: String(source.utmCampaign || source.utm_campaign || '').trim().slice(0, 120),
    utmContent: String(source.utmContent || source.utm_content || '').trim().slice(0, 120),
    landingPath: String(source.landingPath || source.landing_path || '').trim().slice(0, 2048),
    capturedAt: String(source.capturedAt || source.captured_at || '').trim().slice(0, 40)
  };
}

function normalizeAdminStorePaymentCardChecks(payment = {}) {
  const source = payment.cardChecks && typeof payment.cardChecks === 'object'
    ? payment.cardChecks
    : {};
  return {
    addressLine1Check: String(source.addressLine1Check || source.address_line1_check || '').trim(),
    addressPostalCodeCheck: String(source.addressPostalCodeCheck || source.address_postal_code_check || '').trim(),
    cvcCheck: String(source.cvcCheck || source.cvc_check || '').trim(),
    networkStatus: String(source.networkStatus || source.network_status || '').trim(),
    riskLevel: String(source.riskLevel || source.risk_level || '').trim(),
    outcomeType: String(source.outcomeType || source.outcome_type || '').trim()
  };
}

function normalizeAdminStorePaymentFinancials(payment = {}) {
  const source = payment.stripeFinancials && typeof payment.stripeFinancials === 'object'
    ? payment.stripeFinancials
    : {};
  const financialSource = String(source.source || payment.stripeFinancialsSource || '').trim();
  if (financialSource !== 'actual') {
    return financialSource === 'pending' ? { source: 'pending' } : null;
  }
  const grossAmount = Number(source.grossAmount ?? payment.stripeGrossAmount ?? payment.amountCents);
  const feeAmount = Number(source.feeAmount ?? payment.stripeFeeAmount);
  const netAmount = Number(source.netAmount ?? payment.stripeNetAmount);
  if (!Number.isFinite(feeAmount) || !Number.isFinite(netAmount)) return null;
  return {
    source: 'actual',
    grossAmount: Number.isFinite(grossAmount) ? Math.max(0, Math.trunc(grossAmount)) : Math.max(0, Math.trunc(feeAmount + netAmount)),
    feeAmount: Math.max(0, Math.trunc(feeAmount)),
    netAmount: Math.max(0, Math.trunc(netAmount))
  };
}

function buildAdminStoreOrderRecord(storedOrder = {}) {
  const orderDraft = storedOrder.orderDraft || {};
  const attribution = normalizeAdminStoreOrderAttribution(orderDraft.attribution || storedOrder.attribution || {});
  const items = (Array.isArray(orderDraft.items) ? orderDraft.items : [])
    .map((item, index) => buildAdminStoreFulfillmentItem(storedOrder, item, index));
  const fulfillmentReady = isStoreOrderFulfillmentReady(storedOrder);
  const ticketItems = items.filter((item) => item.checkInAvailable);
  const checkedInQuantity = ticketItems.reduce((sum, item) => sum + Number(item.checkIn?.quantity || 0), 0);
  const ticketQuantity = ticketItems.reduce((sum, item) => sum + Number(item.quantity || 0), 0);
  const currency = orderDraft.currency || storedOrder.payment?.currency || 'USD';

  return {
    orderToken: storedOrder.orderToken || orderDraft.orderToken || '',
    source: String(storedOrder.source || orderDraft.source || storedOrder.checkoutProvider || orderDraft.checkoutProvider || '').trim(),
    imported: Boolean(storedOrder.importedAt) || String(storedOrder.source || orderDraft.source || '').trim().toLowerCase() === 'snipcart',
    preferredLang: orderDraft.preferredLang || storedOrder.preferredLang || DEFAULT_I18N_LANG,
    status: storedOrder.status || orderDraft.status || STORE_ORDER_STATUS_DRAFT,
    fulfillmentReady,
    createdAt: storedOrder.createdAt || orderDraft.createdAt || '',
    confirmedAt: storedOrder.confirmedAt || orderDraft.confirmedAt || '',
    failedAt: storedOrder.failedAt || orderDraft.failedAt || '',
    updatedAt: storedOrder.updatedAt || '',
    emailSent: storedOrder.emailSent === true,
    customer: {
      email: orderDraft.customer?.email || '',
      name: orderDraft.customer?.name || ''
    },
    totals: {
      subtotalCents: Math.max(0, Number(orderDraft.totals?.subtotalCents || 0) || 0),
      tipPercent: Math.max(0, Number(orderDraft.totals?.tipPercent || 0) || 0),
      tipAmountCents: Math.max(0, Number(orderDraft.totals?.tipAmountCents || 0) || 0),
      shippingCents: Math.max(0, Number(orderDraft.totals?.shippingCents || 0) || 0),
      taxCents: Math.max(0, Number(orderDraft.totals?.taxCents || 0) || 0),
      totalCents: Math.max(0, Number(orderDraft.totals?.totalCents ?? storedOrder.payment?.amountCents ?? 0) || 0),
      itemCount: Math.max(0, Number(orderDraft.totals?.itemCount || 0) || 0),
      currency
    },
    payment: {
      required: storedOrder.payment?.required === true,
      provider: storedOrder.payment?.provider || null,
      status: storedOrder.payment?.status || (orderDraft.totals?.requiresPayment ? 'pending' : 'not_required'),
      amountCents: Math.max(0, Number(storedOrder.payment?.amountCents ?? orderDraft.totals?.totalCents ?? 0) || 0),
      currency: storedOrder.payment?.currency || currency,
      paymentIntentId: storedOrder.payment?.paymentIntentId || storedOrder.stripePaymentIntentId || '',
      chargeId: storedOrder.payment?.chargeId || storedOrder.stripeChargeId || '',
      balanceTransactionId: storedOrder.payment?.balanceTransactionId || storedOrder.stripeBalanceTransactionId || '',
      stripeFinancials: normalizeAdminStorePaymentFinancials(storedOrder.payment || {}),
      cardChecks: normalizeAdminStorePaymentCardChecks(storedOrder.payment || {})
    },
    shipping: {
      required: orderDraft.fulfillment?.requiresShipping === true || orderDraft.totals?.requiresShipping === true,
      address: orderDraft.shippingAddress || null
    },
    attribution,
    counts: {
      fulfillmentRows: items.length,
      physicalItems: items.filter((item) => item.shippable || item.fulfillmentType === 'physical').reduce((sum, item) => sum + item.quantity, 0),
      digitalItems: items.filter((item) => item.fulfillmentType === 'digital').reduce((sum, item) => sum + item.quantity, 0),
      ticketItems: ticketQuantity,
      checkedInItems: checkedInQuantity
    },
    fulfillmentTypes: Array.from(new Set(items.map((item) => item.fulfillmentType).filter(Boolean))).sort(),
    items
  };
}

function adminStoreOrderSearchText(order = {}) {
  return [
    order.orderToken,
    order.status,
    order.customer?.email,
    order.customer?.name,
    order.payment?.status,
    ...(Array.isArray(order.items) ? order.items.flatMap((item) => [
      item.id,
      item.productId,
      item.variantId,
      item.sku,
      item.name,
      item.variantLabel,
      item.fulfillmentType,
      item.event?.startsAt,
      item.event?.venue,
      item.event?.address,
      item.checkIn?.checkedIn ? 'checked in' : 'not checked in',
      item.checkIn?.checkedInBy,
      item.checkIn?.updatedBy,
      item.checkIn?.note,
      ...(Array.isArray(item.registration?.attendees) ? item.registration.attendees.flatMap((attendee) => [
        attendee.id,
        attendee.name,
        ...(Array.isArray(attendee.answers) ? attendee.answers.flatMap((answer) => [
          answer.label,
          ...(Array.isArray(answer.value) ? answer.value : [answer.value]),
          ...(Array.isArray(answer.displayValue) ? answer.displayValue : [answer.displayValue])
        ]) : [])
      ]) : [])
    ]) : [])
  ].filter(Boolean).join(' ').toLowerCase();
}

function adminStoreOrderMatchesFilters(order = {}, filters = {}) {
  if (filters.status && filters.status !== 'all' && String(order.status || '').toLowerCase() !== filters.status) {
    return false;
  }
  if (filters.query && !adminStoreOrderSearchText(order).includes(filters.query)) {
    return false;
  }
  return true;
}

function adminStoreFulfillmentMatchesFilter(item = {}, filters = {}) {
  const productId = String(filters.productId || '').trim();
  if (productId && String(item.productId || '').trim() !== productId) return false;
  const filter = String(filters.fulfillment || 'all').toLowerCase();
  if (!filter || filter === 'all') return true;
  const type = String(item.fulfillmentType || '').toLowerCase();
  if (filter === 'physical') return type === 'physical' || item.shippable === true;
  if (filter === 'digital') return type === 'digital';
  if (filter === 'ticket') return type === 'ticket';
  if (filter === 'rsvp') return type === 'rsvp';
  if (filter === 'event') return type === 'ticket' || type === 'rsvp';
  if (filter === 'shipping') return item.shippable === true;
  if (filter === 'checked_in') return item.checkInAvailable === true && item.checkIn?.checkedIn === true;
  if (filter === 'unchecked') return item.checkInAvailable === true && item.checkIn?.checkedIn !== true;
  return true;
}

function buildAdminStoreProductFilterOptions(orders = [], catalogProducts = []) {
  const products = new Map();
  for (const product of Array.isArray(catalogProducts) ? catalogProducts : []) {
    const productId = String(product?.id || '').trim();
    if (!productId) continue;
    products.set(productId, {
      productId,
      name: String(product?.name || productId).trim() || productId
    });
  }
  for (const order of Array.isArray(orders) ? orders : []) {
    for (const item of Array.isArray(order?.items) ? order.items : []) {
      const productId = String(item?.productId || '').trim();
      if (!productId) continue;
      const name = String(item?.name || productId).trim() || productId;
      const existing = products.get(productId);
      if (!existing || existing.name === productId) products.set(productId, { productId, name });
    }
  }
  return Array.from(products.values()).sort((a, b) => (
    a.name.localeCompare(b.name) || a.productId.localeCompare(b.productId)
  ));
}

function scopeAdminStoreOrderToProduct(order = {}, filters = {}) {
  const productId = String(filters.productId || '').trim();
  if (!productId) return order;
  const items = (Array.isArray(order.items) ? order.items : [])
    .filter((item) => String(item?.productId || '').trim() === productId);
  return {
    ...order,
    counts: {
      ...(order.counts || {}),
      fulfillmentRows: items.length,
      physicalItems: items.filter((item) => item.shippable || item.fulfillmentType === 'physical').reduce((sum, item) => sum + Number(item.quantity || 0), 0),
      digitalItems: items.filter((item) => item.fulfillmentType === 'digital').reduce((sum, item) => sum + Number(item.quantity || 0), 0),
      ticketItems: items.filter((item) => isAdminStoreAnalyticsTicketRow(item)).reduce((sum, item) => sum + Number(item.quantity || 0), 0),
      checkedInItems: items.filter((item) => item.checkInAvailable).reduce((sum, item) => sum + Number(item.checkIn?.quantity || 0), 0)
    },
    fulfillmentTypes: Array.from(new Set(items.map((item) => item.fulfillmentType).filter(Boolean))).sort(),
    items
  };
}

function buildAdminStoreFulfillmentRow(order = {}, item = {}) {
  return {
    orderToken: order.orderToken || '',
    status: order.status || '',
    fulfillmentReady: order.fulfillmentReady === true,
    createdAt: order.createdAt || '',
    confirmedAt: order.confirmedAt || '',
    customerEmail: order.customer?.email || '',
    customerName: order.customer?.name || '',
    totalCents: order.totals?.totalCents || 0,
    discountCents: order.totals?.discountCents || 0,
    couponCode: order.totals?.couponCode || order.totals?.coupon?.code || '',
    currency: order.totals?.currency || order.payment?.currency || 'USD',
    paymentStatus: order.payment?.status || '',
    emailSent: order.emailSent === true,
    shippingRequired: order.shipping?.required === true,
    itemId: item.id || '',
    productId: item.productId || '',
    variantId: item.variantId || '',
    sku: item.sku || '',
    itemName: item.name || '',
    variantLabel: item.variantLabel || '',
    quantity: item.quantity || 0,
    subtotalCents: item.subtotalCents || 0,
    taxCategory: item.taxCategory || '',
    fulfillmentType: item.fulfillmentType || '',
    shippable: item.shippable === true,
    eventStartsAt: item.event?.startsAt || '',
    eventVenue: item.event?.venue || '',
    eventAddress: item.event?.address || '',
    checkInAvailable: order.fulfillmentReady === true && item.checkInAvailable === true,
    checkedIn: item.checkIn?.checkedIn === true,
    checkedInQuantity: item.checkIn?.quantity || 0,
    checkedInAt: item.checkIn?.checkedInAt || '',
    checkedInBy: item.checkIn?.checkedInBy || '',
    checkInUpdatedAt: item.checkIn?.updatedAt || '',
    checkInUpdatedBy: item.checkIn?.updatedBy || '',
    checkInNote: item.checkIn?.note || '',
    registration: item.registration || null,
    downloadAccessManageable: order.fulfillmentReady === true && item.fulfillmentType === 'digital',
    downloadAccess: item.downloadAccess || null,
    downloadAccessStatus: item.downloadAccess?.status || '',
    downloadAccessExpiresAt: item.downloadAccess?.expiresAt || '',
    downloadAccessExpiresHours: item.downloadAccess?.expiresHours || 0,
    downloadAccessRevokedAt: item.downloadAccess?.revokedAt || item.downloadAccess?.expiredAt || '',
    downloadAccessUpdatedAt: item.downloadAccess?.updatedAt || '',
    downloadAccessUpdatedBy: item.downloadAccess?.updatedBy || ''
  };
}

function isAdminStoreAnalyticsTicketRow(row = {}) {
  const fulfillmentType = String(row.fulfillmentType || '').trim().toLowerCase();
  if (fulfillmentType === 'ticket' || fulfillmentType === 'rsvp') return true;
  return fulfillmentType === 'legacy' &&
    String(row.taxCategory || '').trim().toLowerCase() === 'admission' &&
    row.shippable !== true;
}

function isAdminStoreAnalyticsSettledOrder(order = {}) {
  if (String(order.status || '').trim().toLowerCase() !== STORE_ORDER_STATUS_CONFIRMED) return false;
  const payment = order.payment || {};
  const paymentStatus = String(payment.status || '').trim().toLowerCase();
  if (payment.required === true) return paymentStatus === 'succeeded';
  return !paymentStatus || paymentStatus === 'not_required' || paymentStatus === 'succeeded';
}

function adminStoreAttendanceGroupKey(row = {}) {
  return [
    row.productId || row.sku || row.itemId,
    row.variantId || row.variantLabel,
    row.fulfillmentType,
    row.eventStartsAt,
    row.eventVenue,
    row.eventAddress,
    row.itemName
  ].map((part) => String(part || '').trim().toLowerCase()).join('|');
}

function compareAdminStoreAttendanceEvents(a = {}, b = {}) {
  const aTime = Date.parse(a.eventStartsAt || '');
  const bTime = Date.parse(b.eventStartsAt || '');
  const safeATime = Number.isFinite(aTime) ? aTime : Number.MAX_SAFE_INTEGER;
  const safeBTime = Number.isFinite(bTime) ? bTime : Number.MAX_SAFE_INTEGER;
  return safeATime - safeBTime ||
    String(a.eventVenue || '').localeCompare(String(b.eventVenue || '')) ||
    String(a.itemName || '').localeCompare(String(b.itemName || '')) ||
    String(a.variantLabel || '').localeCompare(String(b.variantLabel || ''));
}

function buildAdminStoreAttendanceReport(rows = []) {
  const groups = new Map();
  const orderTokens = new Set();
  for (const row of rows) {
    if (row.checkInAvailable !== true) continue;
    const key = adminStoreAttendanceGroupKey(row);
    const quantity = Math.max(0, Number(row.quantity || 0) || 0);
    const checkedInQuantity = Math.max(0, Number(row.checkedInQuantity || 0) || 0);
    const existing = groups.get(key) || {
      key,
      productId: row.productId || '',
      variantId: row.variantId || '',
      sku: row.sku || '',
      itemName: row.itemName || '',
      variantLabel: row.variantLabel || '',
      fulfillmentType: row.fulfillmentType || '',
      eventStartsAt: row.eventStartsAt || '',
      eventVenue: row.eventVenue || '',
      eventAddress: row.eventAddress || '',
      quantity: 0,
      checkedInQuantity: 0,
      uncheckedQuantity: 0,
      rowCount: 0,
      orderCount: 0,
      orderTokens: new Set()
    };
    existing.quantity += quantity;
    existing.checkedInQuantity += Math.min(quantity, checkedInQuantity);
    existing.rowCount += 1;
    if (row.orderToken) {
      existing.orderTokens.add(row.orderToken);
      orderTokens.add(row.orderToken);
    }
    groups.set(key, existing);
  }

  const events = Array.from(groups.values()).map((group) => {
    const orderCount = group.orderTokens.size;
    const uncheckedQuantity = Math.max(0, group.quantity - group.checkedInQuantity);
    const checkedInRate = group.quantity > 0
      ? Math.round((group.checkedInQuantity / group.quantity) * 100)
      : 0;
    const { orderTokens: _orderTokens, ...summary } = group;
    return {
      ...summary,
      orderCount,
      uncheckedQuantity,
      checkedInRate
    };
  }).sort(compareAdminStoreAttendanceEvents);

  return {
    totals: {
      eventCount: events.length,
      orderCount: orderTokens.size,
      quantity: events.reduce((sum, event) => sum + Number(event.quantity || 0), 0),
      checkedInQuantity: events.reduce((sum, event) => sum + Number(event.checkedInQuantity || 0), 0),
      uncheckedQuantity: events.reduce((sum, event) => sum + Number(event.uncheckedQuantity || 0), 0)
    },
    events
  };
}

async function listAdminStoreOrderKeys(env) {
  if (!env?.STORE_STATE?.list) {
    return { ok: false, status: 503, error: 'Order storage unavailable' };
  }

  const keys = [];
  let cursor = undefined;
  let listCalls = 0;
  let truncated = false;
  do {
    const listing = await env.STORE_STATE.list({
      prefix: 'orders:',
      cursor,
      limit: 1000
    });
    listCalls += 1;
    keys.push(...(Array.isArray(listing?.keys) ? listing.keys : []));
    cursor = listing?.cursor;
    truncated = keys.length >= 5000 || listCalls >= 20;
    if (listing?.list_complete !== false || !cursor || truncated) break;
  } while (true);

  return { ok: true, keys: keys.slice(0, 5000), listCalls, truncated };
}

async function readAdminStoreOrderIndex(env) {
  const storeStateBinding = env?.STORE_STATE || null;
  const memoryIndex = adminStoreOrderIndexCache?.storeState === storeStateBinding
    ? normalizeAdminStoreOrderIndex(adminStoreOrderIndexCache.index, { maxAgeMs: ADMIN_STORE_ORDER_INDEX_MAX_AGE_MS })
    : null;
  if (memoryIndex) {
    return {
      ok: true,
      ...memoryIndex,
      source: 'memory_index'
    };
  }

  if (!env?.STORE_STATE?.get) return { ok: false, skipped: 'store_state_unavailable' };
  const storedIndex = await env.STORE_STATE.get(ADMIN_STORE_ORDER_INDEX_KEY, { type: 'json' });
  const normalized = normalizeAdminStoreOrderIndex(storedIndex, { maxAgeMs: ADMIN_STORE_ORDER_INDEX_MAX_AGE_MS });
  if (!normalized) return { ok: false, skipped: 'missing_or_stale_index' };
  adminStoreOrderIndexCache = {
    storeState: storeStateBinding,
    index: storedIndex
  };
  return {
    ok: true,
    ...normalized,
    source: 'kv_index'
  };
}

async function writeAdminStoreOrderIndex(env, data = {}) {
  if (!env?.STORE_STATE?.put || !Array.isArray(data.orders)) return;
  const index = buildAdminStoreOrderIndexSnapshot(data);
  adminStoreOrderIndexCache = {
    storeState: env?.STORE_STATE || null,
    index
  };
  await env.STORE_STATE.put(ADMIN_STORE_ORDER_INDEX_KEY, JSON.stringify(index), {
    expirationTtl: ADMIN_STORE_ORDER_INDEX_TTL_SECONDS
  });
}

async function readAdminStoreOrderBatch(env, keys = []) {
  const keyNames = keys
    .map((key) => String(key?.name || key || '').trim())
    .filter(Boolean);
  const bulkValues = await env.STORE_STATE.get(keyNames, { type: 'json' });
  if (bulkValues && typeof bulkValues.get === 'function') {
    return keyNames.map((keyName) => bulkValues.get(keyName) ?? null);
  }

  // Keep local/legacy adapters functional without weakening production bulk reads.
  const values = [];
  for (const keyName of keyNames) {
    values.push(await env.STORE_STATE.get(keyName, { type: 'json' }));
  }
  return values;
}

async function readAdminStoreOrderScan(env, options = {}) {
  const nowMs = Date.now();
  const storeStateBinding = env?.STORE_STATE || null;
  if (
    options.force !== true &&
    adminStoreOrderScanCache?.storeState === storeStateBinding &&
    adminStoreOrderScanCache?.expiresAtMs > nowMs &&
    adminStoreOrderScanCache?.data
  ) {
    return {
      ok: true,
      ...adminStoreOrderScanCache.data,
      cache: {
        hit: true,
        ageMs: Math.max(0, nowMs - Number(adminStoreOrderScanCache.createdAtMs || nowMs)),
        ttlMs: ADMIN_STORE_ORDER_SCAN_CACHE_TTL_MS
      }
    };
  }

  if (options.force !== true) {
    const indexed = await readAdminStoreOrderIndex(env);
    if (indexed.ok) {
      return {
        ok: true,
        orders: indexed.orders,
        scanned: indexed.scanned,
        indexed: indexed.indexed,
        listCalls: indexed.listCalls,
        truncated: indexed.truncated,
        generatedAt: indexed.generatedAt,
        latestKnownUpdatedAt: indexed.latestKnownUpdatedAt,
        watermark: indexed.watermark,
        cache: {
          hit: true,
          source: indexed.source,
          ageMs: indexed.ageMs,
          ttlMs: ADMIN_STORE_ORDER_INDEX_MAX_AGE_MS
        }
      };
    }
  }

  const listed = await listAdminStoreOrderKeys(env);
  if (!listed.ok) return listed;

  const orders = [];
  let scanned = 0;
  for (let offset = 0; offset < listed.keys.length; offset += ADMIN_STORE_ORDER_BULK_READ_LIMIT) {
    const batch = listed.keys.slice(offset, offset + ADMIN_STORE_ORDER_BULK_READ_LIMIT);
    const storedOrders = await readAdminStoreOrderBatch(env, batch);
    for (const storedOrder of storedOrders) {
      scanned += 1;
      if (!storedOrder || typeof storedOrder !== 'object') continue;
      const order = buildAdminStoreOrderRecord(storedOrder);
      if (order.orderToken) orders.push(order);
    }
  }
  orders.sort(compareAdminStoreOrders);

  const data = buildAdminStoreOrderIndexSnapshot({
    orders,
    scanned,
    indexed: listed.keys.length,
    listCalls: listed.listCalls || 1,
    truncated: listed.truncated === true,
    generatedAt: new Date().toISOString()
  });
  adminStoreOrderScanCache = {
    storeState: storeStateBinding,
    createdAtMs: nowMs,
    expiresAtMs: Date.now() + ADMIN_STORE_ORDER_SCAN_CACHE_TTL_MS,
    data
  };
  queueBackgroundTask(
    options.ctx,
    writeAdminStoreOrderIndex(env, data),
    'admin Store order index write'
  );

  return {
    ok: true,
    ...data,
    cache: {
      hit: false,
      ageMs: 0,
      ttlMs: ADMIN_STORE_ORDER_SCAN_CACHE_TTL_MS
    }
  };
}

async function buildStoreInventorySoldCounts(env, options = {}) {
  const scanned = options.orderSnapshot?.ok
    ? options.orderSnapshot
    : await readAdminStoreOrderScan(env, { ctx: options.ctx || null });
  if (!scanned.ok) return scanned;
  const counts = buildStoreInventorySoldCountsFromOrders(scanned.orders);
  return {
    ok: true,
    soldBySku: counts.soldBySku,
    scanned: scanned.scanned,
    indexed: scanned.indexed,
    listCalls: scanned.listCalls || 0,
    truncated: scanned.truncated === true,
    cache: scanned.cache || null,
    generatedAt: scanned.generatedAt || '',
    latestKnownUpdatedAt: scanned.latestKnownUpdatedAt || '',
    watermark: scanned.watermark || '',
    writeBudget: scanned.writeBudget || null,
    orders: scanned.orders || []
  };
}

function getStoreInventoryOverrideValue(overrides = {}, productId = '', variantId = '') {
  const productOverride = overrides.products?.[productId] || {};
  if (variantId) return productOverride.variants?.[variantId]?.inventory ?? null;
  return productOverride.inventory ?? null;
}

function buildAdminStoreInventoryRow({
  product = {},
  variant = null,
  effectiveProduct = {},
  effectiveVariant = null,
  overrides = {},
  coordinator = null
} = {}) {
  const productId = String(product.id || '').trim();
  const variantId = String(variant?.id || '').trim();
  const sku = String(variant?.sku || product.sku || product.id || '').trim();
  const configuredInventory = getConfiguredStoreInventory(variant?.inventory ?? product.inventory);
  const inventory = getConfiguredStoreInventory(effectiveVariant?.inventory ?? effectiveProduct.inventory);
  const overrideInventory = getStoreInventoryOverrideValue(overrides, productId, variantId);
  const availability = buildStoreInventoryAvailability({ sku, baseline: inventory, coordinator });
  return {
    productId,
    variantId,
    sku,
    label: variantId
      ? `${String(product.name || productId)} (${String(variant?.label || variantId)})`
      : String(product.name || productId),
    productName: String(product.name || productId),
    variantLabel: String(variant?.label || ''),
    fulfillmentType: String(product.fulfillment_type || product.type || ''),
    configuredInventory,
    inventory,
    overrideInventory,
    hasOverride: overrideInventory !== null,
    ...availability,
    soldOut: availability.available === null ? false : availability.available <= 0,
    inventoryUpdatedAt: coordinator?.updatedAt || null
  };
}

function buildAdminStoreProductRow({
  product = {},
  effectiveProduct = {},
  overrides = {},
  coordinator = null
} = {}) {
  const productId = String(product.id || '').trim();
  const sku = String(product.sku || product.id || '').trim();
  const fulfillmentType = String(product.fulfillment_type || product.type || 'physical').trim() || 'physical';
  const variants = Array.isArray(product.variants) ? product.variants : [];
  const effectiveVariants = Array.isArray(effectiveProduct.variants) ? effectiveProduct.variants : [];
  const effectiveVariantsById = new Map(effectiveVariants.map((variant) => [String(variant?.id || ''), variant]));
  const variantCount = variants.length;
  const configuredInventoryValues = variantCount
    ? variants.map((variant) => getConfiguredStoreInventory(variant?.inventory))
    : [getConfiguredStoreInventory(product.inventory)];
  const inventoryValues = variantCount
    ? variants.map((variant) => {
      const effectiveVariant = effectiveVariantsById.get(String(variant?.id || '')) || variant;
      return getConfiguredStoreInventory(effectiveVariant?.inventory);
    })
    : [getConfiguredStoreInventory(effectiveProduct.inventory)];
  const configuredInventory = configuredInventoryValues.every((value) => value !== null)
    ? configuredInventoryValues.reduce((sum, value) => sum + value, 0)
    : null;
  const inventory = inventoryValues.every((value) => value !== null)
    ? inventoryValues.reduce((sum, value) => sum + value, 0)
    : null;
  const availability = variantCount
    ? aggregateStoreInventoryAvailability(variants.map((variant) => {
      const variantId = String(variant?.id || '');
      const effectiveVariant = effectiveVariantsById.get(variantId) || variant;
      return buildStoreInventoryAvailability({
        sku: String(variant?.sku || product.sku || product.id || '').trim(),
        baseline: getConfiguredStoreInventory(effectiveVariant?.inventory),
        coordinator
      });
    }))
    : buildStoreInventoryAvailability({ sku, baseline: inventory, coordinator });
  const overrideInventory = getStoreInventoryOverrideValue(overrides, productId, '');
  const variantOverrideCount = variants.filter((variant) => (
    getStoreInventoryOverrideValue(overrides, productId, String(variant?.id || '').trim()) !== null
  )).length;
  const variantPrices = variants
    .map((variant) => Math.max(0, Number(variant?.price_cents ?? product.price_cents ?? 0) || 0))
    .filter((price) => Number.isFinite(price));
  const priceCents = variantPrices.length
    ? Math.min(...variantPrices)
    : Math.max(0, Number(product.price_cents ?? 0) || 0);
  const priceMaxCents = variantPrices.length ? Math.max(...variantPrices) : priceCents;
  const status = String(product.status || 'active').trim() || 'active';
  const image = String(product.image || '').trim();
  const url = String(product.url || '').trim();
  const slug = String(product.slug || '').trim();

  return {
    productId,
    variantId: '',
    sku,
    label: String(product.name || productId),
    productName: String(product.name || productId),
    description: String(product.description || '').trim(),
    bodyDescription: String(product.body_description || product.bodyDescription || '').trim(),
    longContent: Array.isArray(product.long_content)
      ? product.long_content
      : Array.isArray(product.longContent)
        ? product.longContent
        : [],
    variantLabel: '',
    slug,
    sourcePath: slug && isValidSlug(slug) ? `_products/${slug}.md` : '',
    status,
    public: product.public !== false,
    launchTest: product.launch_test === true,
    fulfillmentType,
    order: Number.isFinite(Number(product.order)) ? Number(product.order) : null,
    collection: String(product.collection || product.event || '').trim(),
    storefrontCategory: String(product.category || '').trim(),
    priceCents,
    priceMinCents: priceCents,
    priceMaxCents,
    currency: String(product.currency || 'USD').trim() || 'USD',
    inventoryTracking: product.inventory_tracking === true,
    configuredInventory,
    inventory,
    ...availability,
    inventoryUpdatedAt: coordinator?.updatedAt || null,
    overrideInventory,
    hasOverride: overrideInventory !== null || variantOverrideCount > 0,
    variantOverrideCount,
    variantCount,
    shippingPreset: fulfillmentType === 'physical' ? String(product.shipping_preset || '').trim() : '',
    taxCategory: String(product.tax_category || '').trim(),
    pricingMode: product.pricing_mode || 'fixed',
    suggestedAmounts: product.suggested_amounts || [],
    variantOptionName: String(product.variant_option_name || '').trim(),
    image,
    url,
    hasImage: Boolean(image),
    hasUrl: Boolean(url),
    hasDownload: Boolean(product.download || variants.some((variant) => Boolean(variant?.download))),
    hasEventDetails: Boolean(product.event_details),
    turnstileRequired: product.turnstile_required === true
  };
}

function getAdminStoreProductMarkdownPath(product = {}) {
  const slug = String(product?.slug || '').trim();
  if (!slug || !isValidSlug(slug)) return '';
  return `_products/${slug}.md`;
}

function adminStoreProductPriceCents(value = {}) {
  if (value?.price_cents !== undefined) {
    return Math.max(0, Math.round(Number(value.price_cents) || 0));
  }
  if (value?.price !== undefined) {
    return Math.max(0, Math.round((Number(value.price) || 0) * 100));
  }
  return 0;
}

function adminStoreDownloadSummary(source = {}) {
  const download = source?.download && typeof source.download === 'object' ? source.download : {};
  const fileKey = String(download.file_key || download.fileKey || download.key || '').trim();
  return {
    fileKey,
    filename: fileKey ? getStoreDownloadFilename({ ...source, download }) : '',
    delivery: String(download.delivery || 'signed_link').trim() || 'signed_link',
    expiresHours: Number.isFinite(Number(download.expires_hours ?? download.expiresHours))
      ? Math.max(0, Number(download.expires_hours ?? download.expiresHours))
      : 72
  };
}

function adminStoreEventDetailsSummary(source = {}) {
  const event = source?.event_details && typeof source.event_details === 'object'
    ? source.event_details
    : source?.eventDetails && typeof source.eventDetails === 'object'
      ? source.eventDetails
      : {};
  const normalizedRegistration = normalizeEventRegistrationConfig(event);
  return {
    startsAt: String(event.starts_at || event.startsAt || '').trim(),
    endsAt: String(event.ends_at || event.endsAt || '').trim(),
    venue: String(event.venue || '').trim(),
    address: compactAdminStoreEventAddress(event.address || ''),
    ticketDelivery: String(event.ticket_delivery || event.ticketDelivery || '').trim(),
    ics: event.ics !== false,
    followupEnabled: event.followupEnabled === true || storeEventFollowupEnabled(event),
    followupEnabledAt: String(event.followupEnabledAt || storeEventFollowupEnabledAt(event)).trim(),
    registration: normalizedRegistration.configured && normalizedRegistration.errors.length === 0
      ? normalizedRegistration.config
      : null
  };
}

function buildAdminStoreEditableVariant(variant = {}, overrides = {}, productId = '') {
  const variantId = String(variant?.id || '').trim();
  const download = adminStoreDownloadSummary(variant);
  const hasPriceOverride = variant?.price_override === true || (
    variant?.price_override === undefined &&
    (variant?.price_cents !== undefined || variant?.price !== undefined)
  );
  return {
    id: variantId,
    label: String(variant?.label || variantId).trim(),
    sku: String(variant?.sku || '').trim(),
    priceCents: hasPriceOverride ? adminStoreProductPriceCents(variant) : null,
    priceInherited: !hasPriceOverride,
    inventory: getConfiguredStoreInventory(variant?.inventory),
    overrideInventory: getStoreInventoryOverrideValue(overrides, productId, variantId),
    status: String(variant?.status || '').trim(),
    downloadFileKey: download.fileKey,
    downloadFilename: download.filename
  };
}

function buildAdminStoreEditableProduct(product = {}, overrides = {}, env = {}) {
  const productId = String(product?.id || '').trim();
  const slug = String(product?.slug || '').trim();
  const variants = Array.isArray(product?.variants) ? product.variants : [];
  const download = adminStoreDownloadSummary(product);
  const eventDetails = adminStoreEventDetailsSummary(product);
  return {
    productId,
    slug,
    sourcePath: getAdminStoreProductMarkdownPath(product),
    sku: String(product?.sku || '').trim(),
    name: String(product?.name || productId).trim(),
    description: String(product?.description || '').trim(),
    bodyDescription: String(product?.body_description || product?.bodyDescription || '').trim(),
    longContent: Array.isArray(product?.long_content)
      ? product.long_content
      : Array.isArray(product?.longContent)
        ? product.longContent
        : [],
    priceCents: adminStoreProductPriceCents(product),
    pricingMode: product.pricing_mode || 'fixed',
    suggestedAmounts: product.suggested_amounts || [],
    currency: String(product?.currency || 'USD').trim() || 'USD',
    image: String(product?.image || '').trim(),
    url: String(product?.url || '').trim(),
    type: String(product?.type || '').trim(),
    fulfillmentType: String(product?.fulfillment_type || product?.type || 'physical').trim() || 'physical',
    status: String(product?.status || 'active').trim() || 'active',
    public: product?.public !== false,
    launchTest: product?.launch_test === true,
    order: Number.isFinite(Number(product?.order)) ? Number(product.order) : null,
    collection: String(product?.collection || product?.event || '').trim(),
    storefrontCategory: String(product?.category || '').trim(),
    shippingPreset: String(product?.shipping_preset || '').trim(),
    taxCategory: String(product?.tax_category || '').trim(),
    inventoryTracking: product?.inventory_tracking === true,
    inventory: getConfiguredStoreInventory(product?.inventory),
    overrideInventory: getStoreInventoryOverrideValue(overrides, productId, ''),
    variantOptionName: String(product?.variant_option_name || '').trim(),
    variants: variants.map((variant) => buildAdminStoreEditableVariant(variant, overrides, productId)),
    hasDownload: Boolean(product?.download),
    downloadFileKey: download.fileKey,
    downloadFilename: download.filename,
    eventDetails,
    eventStartsAt: eventDetails.startsAt,
    eventEndsAt: eventDetails.endsAt,
    eventVenue: eventDetails.venue,
    eventAddress: eventDetails.address,
    eventIcs: eventDetails.ics,
    dailyReportEmails: productReportRecipients(product),
    eventFollowupEnabled: eventDetails.followupEnabled === true,
    eventFollowupEnabledAt: eventDetails.followupEnabledAt,
    eventFollowupScheduledAt: getStoreEventFollowupScheduledAt(env, product?.event_details),
    eventFollowupLocked: Number.isFinite(parseTimestampMs(getStoreEventFollowupScheduledAt(env, product?.event_details))) &&
      parseTimestampMs(getStoreEventFollowupScheduledAt(env, product?.event_details)) <= Date.now(),
    rsvpRegistrationEnabled: Boolean(eventDetails.registration),
    rsvpRegistrationOpensAt: eventDetails.registration?.opensAt || '',
    rsvpRegistrationClosesAt: eventDetails.registration?.closesAt || '',
    rsvpMaxPartySize: eventDetails.registration?.maxPartySize || 20,
    rsvpRequireContactName: eventDetails.registration?.requireContactName !== false,
    rsvpRequireAttendeeNames: eventDetails.registration?.requireAttendeeNames !== false,
    rsvpQuestions: eventDetails.registration?.questions || [],
    hasEventDetails: Boolean(product?.event_details),
    turnstileRequired: product?.turnstile_required === true
  };
}

function adminStoreProductSortOrder(product = {}) {
  const order = Number(product?.order);
  return Number.isFinite(order) ? order : 1_000_000;
}

function compareAdminStoreProducts(a = {}, b = {}) {
  const orderDelta = adminStoreProductSortOrder(a) - adminStoreProductSortOrder(b);
  if (orderDelta !== 0) return orderDelta;
  return String(a?.name || a?.id || '').localeCompare(String(b?.name || b?.id || ''));
}

function hasAdminStoreProductPatchField(fields, key) {
  return Object.prototype.hasOwnProperty.call(fields || {}, key);
}

function normalizeAdminStoreStringField(value, label, { required = false, max = 240 } = {}) {
  const text = String(value ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (required && !text) return { ok: false, error: `${label} is required.` };
  if (text.length > max) return { ok: false, error: `${label} must be ${max} characters or fewer.` };
  return { ok: true, value: text };
}

function normalizeAdminStoreTokenField(value, label, { required = false, max = 80 } = {}) {
  const normalized = normalizeAdminStoreStringField(value, label, { required, max });
  if (!normalized.ok || !normalized.value) return normalized;
  const text = normalized.value.toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]*$/.test(text)) {
    return { ok: false, error: `${label} must use lowercase letters, numbers, hyphens, or underscores.` };
  }
  return { ok: true, value: text };
}

function normalizeAdminStoreStatusField(value, label, { required = true } = {}) {
  const normalized = normalizeAdminStoreTokenField(value, label, { required, max: 40 });
  if (!normalized.ok) return normalized;
  if (!normalized.value && !required) return normalized;
  if (!ADMIN_STORE_PRODUCT_STATUSES.has(normalized.value)) {
    return {
      ok: false,
      error: `${label} must be one of ${Array.from(ADMIN_STORE_PRODUCT_STATUSES).join(', ')}.`
    };
  }
  return normalized;
}

function normalizeAdminStoreTaxCategoryField(value, label, { required = false } = {}) {
  const normalized = normalizeAdminStoreTokenField(value, label, { required, max: 40 });
  if (!normalized.ok) return normalized;
  if (!normalized.value && !required) return normalized;
  if (!ADMIN_STORE_TAX_CATEGORIES.has(normalized.value)) {
    return {
      ok: false,
      error: `${label} must be one of ${Array.from(ADMIN_STORE_TAX_CATEGORIES).join(', ')}.`
    };
  }
  return normalized;
}

function normalizeAdminStoreBooleanField(value, label) {
  if (value === true || value === false) return { ok: true, value };
  const text = String(value ?? '').trim().toLowerCase();
  if (['true', '1', 'yes', 'on'].includes(text)) return { ok: true, value: true };
  if (['false', '0', 'no', 'off'].includes(text)) return { ok: true, value: false };
  return { ok: false, error: `${label} must be true or false.` };
}

function normalizeAdminStoreIntegerField(value, label) {
  const number = Number.parseInt(String(value ?? '').trim(), 10);
  if (!Number.isFinite(number) || number < 0 || String(value ?? '').trim() === '') {
    return { ok: false, error: `${label} must be 0 or greater.` };
  }
  return { ok: true, value: number };
}

function normalizeAdminStorePriceField(value, label) {
  const text = String(value ?? '').replace(/[$,]/g, '').trim();
  const number = Number(text);
  const cents = Math.round(number * 100);
  if (!Number.isFinite(number) || !isValidAmount(cents) || text === '') {
    return { ok: false, error: `${label} must be between $0 and $1,000,000.` };
  }
  return { ok: true, value: cents };
}

function normalizeAdminStorePriceCentsField(value, label) {
  const number = Number.parseInt(String(value ?? '').trim(), 10);
  if (!isValidAmount(number) || String(value ?? '').trim() === '') {
    return { ok: false, error: `${label} must be between $0 and $1,000,000.` };
  }
  return { ok: true, value: number };
}

function formatAdminStorePriceYaml(cents) {
  const amount = Math.max(0, Math.round(Number(cents) || 0)) / 100;
  if (Number.isInteger(amount)) return String(amount);
  return amount.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}

function adminStoreProductScalarLine(key, value, type = 'string') {
  if (key === 'price') return `${key}: ${formatAdminStorePriceYaml(value)}`;
  return `${key}: ${yamlAdminValue(value, type)}`;
}

function defaultAdminStoreProductType(fulfillmentType = 'physical') {
  const type = String(fulfillmentType || '').trim().toLowerCase();
  if (type === 'digital' || type === 'ticket' || type === 'rsvp' || type === 'service') return type;
  return 'product';
}

function isAdminStoreEventFulfillmentType(fulfillmentType = '') {
  const type = String(fulfillmentType || '').trim().toLowerCase();
  return type === 'ticket' || type === 'rsvp';
}

function yamlBlockAdminString(value, indent = '  ') {
  const text = String(value ?? '');
  if (!text) return '""';
  const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  return `|\n${lines.map((line) => `${indent}${line}`).join('\n')}`;
}

function yamlAdminOptionalScalar(lines, key, value, indent) {
  const text = String(value ?? '');
  if (text) lines.push(`${indent}${key}: ${yamlQuoteAdminString(text)}`);
}

function yamlAdminOptionalStoreContentAlignment(lines, block, indent) {
  const align = normalizeAdminStoreContentAlignment(block?.align);
  if (align !== 'left') lines.push(`${indent}align: ${yamlQuoteAdminString(align)}`);
}

function serializeAdminStoreContentBlockToYaml(block = {}) {
  const lines = [`  - type: ${yamlQuoteAdminString(block.type || '')}`];
  yamlAdminOptionalStoreContentAlignment(lines, block, '    ');
  if (block.type === 'text') {
    lines.push(`    body: ${yamlBlockAdminString(block.body, '      ')}`);
  } else if (block.type === 'video') {
    lines.push(`    provider: ${yamlQuoteAdminString(block.provider || '')}`);
    if (normalizeAdminStoreContentVideoProvider(block.provider) === 'local') {
      lines.push(`    src: ${yamlQuoteAdminString(block.src || '')}`);
      yamlAdminOptionalScalar(lines, 'poster', block.poster, '    ');
    } else {
      lines.push(`    video_id: ${yamlQuoteAdminString(block.video_id || '')}`);
    }
    yamlAdminOptionalScalar(lines, 'caption', block.caption, '    ');
  } else if (block.type === 'image') {
    lines.push(`    src: ${yamlQuoteAdminString(block.src || '')}`);
    lines.push(`    alt: ${yamlQuoteAdminString(block.decorative === true ? '' : block.alt || '')}`);
    if (block.decorative === true) lines.push('    decorative: true');
    yamlAdminOptionalScalar(lines, 'caption', block.caption, '    ');
  } else if (block.type === 'gallery') {
    const layout = normalizeAdminStoreContentGalleryLayout(block.layout);
    const captionStyle = normalizeAdminStoreContentGalleryCaptionStyle(block.caption_style);
    yamlAdminOptionalScalar(lines, 'layout', layout, '    ');
    if (captionStyle !== 'inline') yamlAdminOptionalScalar(lines, 'caption_style', captionStyle, '    ');
    lines.push('    images:');
    for (const image of block.images || []) {
      lines.push(`      - src: ${yamlQuoteAdminString(image.src || '')}`);
      lines.push(`        alt: ${yamlQuoteAdminString(image.decorative === true ? '' : image.alt || '')}`);
      if (image.decorative === true) lines.push('        decorative: true');
      yamlAdminOptionalScalar(lines, 'caption', image.caption, '        ');
    }
    yamlAdminOptionalScalar(lines, 'caption', block.caption, '    ');
  } else if (block.type === 'audio') {
    lines.push(`    src: ${yamlQuoteAdminString(block.src || '')}`);
    yamlAdminOptionalScalar(lines, 'title', block.title, '    ');
    yamlAdminOptionalScalar(lines, 'caption', block.caption, '    ');
  } else if (block.type === 'embed') {
    lines.push(`    provider: ${yamlQuoteAdminString(block.provider || '')}`);
    lines.push(`    src: ${yamlQuoteAdminString(block.src || '')}`);
    yamlAdminOptionalScalar(lines, 'title', block.title, '    ');
    yamlAdminOptionalScalar(lines, 'caption', block.caption, '    ');
  } else if (block.type === 'quote') {
    lines.push(`    text: ${yamlBlockAdminString(block.text, '      ')}`);
    yamlAdminOptionalScalar(lines, 'author', block.author, '    ');
  }
  return lines.join('\n');
}

function serializeAdminStoreLongContentYaml(blocks = []) {
  if (!blocks.length) return 'long_content: []';
  return `long_content:\n${blocks.map(serializeAdminStoreContentBlockToYaml).join('\n')}`;
}

function serializeAdminStoreProductVariantsYaml(variants = []) {
  if (!Array.isArray(variants) || variants.length === 0) return 'variants: []';
  const lines = ['variants:'];
  for (const variant of variants) {
    lines.push(`- id: ${yamlAdminValue(variant.id || '', 'string')}`);
    yamlAdminMaybeLine(lines, 'label', variant.label || '', '  ');
    yamlAdminMaybeLine(lines, 'sku', variant.sku || '', '  ');
    if (variant.priceCents !== null && variant.priceCents !== undefined) {
      lines.push(`  price: ${formatAdminStorePriceYaml(variant.priceCents)}`);
    }
    yamlAdminMaybeLine(lines, 'inventory', variant.inventory, '  ');
    yamlAdminMaybeLine(lines, 'status', variant.status || '', '  ');
    if (variant.downloadFileKey) {
      lines.push('  download:');
      lines.push(`    file_key: ${yamlAdminValue(variant.downloadFileKey, 'string')}`);
      lines.push(`    filename: ${yamlAdminValue(variant.downloadFilename || variant.downloadFileKey, 'string')}`);
      lines.push('    delivery: "signed_link"');
    }
  }
  return lines.join('\n');
}

function serializeAdminStoreDownloadYaml(fileKey = '', filename = '') {
  const normalizedFileKey = String(fileKey || '').trim();
  if (!normalizedFileKey) return 'download: {}';
  return [
    'download:',
    `  file_key: ${yamlAdminValue(normalizedFileKey, 'string')}`,
    `  filename: ${yamlAdminValue(filename || normalizedFileKey, 'string')}`,
    '  delivery: "signed_link"'
  ].join('\n');
}

function serializeAdminStoreEventDetailsYaml(eventDetails = {}) {
  const event = adminStoreEventDetailsSummary({ eventDetails });
  const lines = ['event_details:'];
  yamlAdminMaybeLine(lines, 'starts_at', event.startsAt, '  ');
  yamlAdminMaybeLine(lines, 'ends_at', event.endsAt, '  ');
  yamlAdminMaybeLine(lines, 'venue', event.venue, '  ');
  yamlAdminMaybeLine(lines, 'address', event.address, '  ');
  yamlAdminMaybeLine(lines, 'ticket_delivery', event.ticketDelivery, '  ');
  yamlAdminMaybeLine(lines, 'ics', event.ics, '  ');
  lines.push('  followup:');
  lines.push(`    enabled: ${event.followupEnabled === true ? 'true' : 'false'}`);
  if (event.followupEnabledAt) lines.push(`    enabled_at: ${yamlAdminValue(event.followupEnabledAt, 'string')}`);
  if (event.registration) {
    const registration = event.registration;
    lines.push('  registration:');
    yamlAdminMaybeLine(lines, 'opens_at', registration.opensAt, '    ');
    yamlAdminMaybeLine(lines, 'closes_at', registration.closesAt, '    ');
    yamlAdminMaybeLine(lines, 'max_party_size', registration.maxPartySize, '    ');
    yamlAdminMaybeLine(lines, 'require_contact_name', registration.requireContactName, '    ');
    yamlAdminMaybeLine(lines, 'require_attendee_names', registration.requireAttendeeNames, '    ');
    if (Array.isArray(registration.questions) && registration.questions.length > 0) {
      lines.push('    questions:');
      for (const question of registration.questions) {
        lines.push(`      - id: ${yamlAdminValue(question.id || '', 'string')}`);
        lines.push(`        label: ${yamlAdminValue(question.label || '', 'string')}`);
        lines.push(`        type: ${yamlAdminValue(question.type || 'text', 'string')}`);
        lines.push(`        scope: ${yamlAdminValue(question.scope || 'party', 'string')}`);
        lines.push(`        required: ${question.required === true ? 'true' : 'false'}`);
        if (question.type === 'text' || question.type === 'textarea') {
          lines.push(`        max_length: ${Math.max(1, Number(question.maxLength || 160) || 160)}`);
        }
        if (Array.isArray(question.options) && question.options.length > 0) {
          lines.push('        options:');
          for (const option of question.options) {
            lines.push(`          - value: ${yamlAdminValue(option.value || '', 'string')}`);
            lines.push(`            label: ${yamlAdminValue(option.label || option.value || '', 'string')}`);
          }
        }
      }
    } else {
      lines.push('    questions: []');
    }
  }
  return lines.length > 1 ? lines.join('\n') : 'event_details: {}';
}

function normalizeAdminStoreDownloadSelection(fileKey, filename, label, { required = false } = {}) {
  const rawFileKey = String(fileKey || '').trim();
  if (!rawFileKey) {
    return required
      ? { ok: false, error: `${label} file is required.` }
      : { ok: true, value: '', filename: '' };
  }
  const normalizedFileKey = normalizeAdminStoreDownloadFileKey(rawFileKey, `${label} file`);
  if (!normalizedFileKey.ok) return { ok: false, error: normalizedFileKey.error };
  const normalizedFilename = sanitizeDownloadFilename(filename || rawFileKey);
  return {
    ok: true,
    value: normalizedFileKey.value,
    filename: normalizedFilename
  };
}

function normalizeAdminStoreSubmittedVariant(baseVariant = {}, submitted = {}, errors = [], index = 0) {
  const baseDownload = adminStoreDownloadSummary(baseVariant);
  const variant = {
    id: String(baseVariant?.id || '').trim(),
    label: String(baseVariant?.label || baseVariant?.id || '').trim(),
    sku: String(baseVariant?.sku || '').trim(),
    priceCents: adminStoreProductPriceCents(baseVariant),
    inventory: getConfiguredStoreInventory(baseVariant?.inventory),
    status: String(baseVariant?.status || '').trim(),
    downloadFileKey: baseDownload.fileKey,
    downloadFilename: baseDownload.filename
  };
  const labelPrefix = `Variant ${index + 1}`;

  if (hasAdminStoreProductPatchField(submitted, 'label')) {
    const normalized = normalizeAdminStoreStringField(submitted.label, `${labelPrefix} label`, { required: true, max: 120 });
    if (normalized.ok) variant.label = normalized.value;
    else errors.push(normalized.error);
  }
  if (hasAdminStoreProductPatchField(submitted, 'sku')) {
    const normalized = normalizeAdminStoreStringField(submitted.sku, `${labelPrefix} SKU`, { required: false, max: 120 });
    if (normalized.ok) variant.sku = normalized.value;
    else errors.push(normalized.error);
  }
  if (hasAdminStoreProductPatchField(submitted, 'priceCents')) {
    if (String(submitted.priceCents ?? '').trim() === '') variant.priceCents = null;
    else {
      const normalized = normalizeAdminStorePriceCentsField(submitted.priceCents, `${labelPrefix} price`);
      if (normalized.ok) variant.priceCents = normalized.value;
      else errors.push(normalized.error);
    }
  } else if (hasAdminStoreProductPatchField(submitted, 'price')) {
    if (String(submitted.price ?? '').trim() === '') variant.priceCents = null;
    else {
      const normalized = normalizeAdminStorePriceField(submitted.price, `${labelPrefix} price`);
      if (normalized.ok) variant.priceCents = normalized.value;
      else errors.push(normalized.error);
    }
  }
  if (hasAdminStoreProductPatchField(submitted, 'inventory')) {
    const normalized = normalizeAdminStoreIntegerField(submitted.inventory, `${labelPrefix} inventory`);
    if (normalized.ok) variant.inventory = normalized.value;
    else errors.push(normalized.error);
  }
  if (hasAdminStoreProductPatchField(submitted, 'status')) {
    const normalized = normalizeAdminStoreStatusField(submitted.status, `${labelPrefix} status`, { required: false });
    if (normalized.ok) variant.status = normalized.value;
    else errors.push(normalized.error);
  }
  if (hasAdminStoreProductPatchField(submitted, 'downloadFileKey') || hasAdminStoreProductPatchField(submitted, 'download_file_key')) {
    const normalized = normalizeAdminStoreDownloadSelection(
      hasAdminStoreProductPatchField(submitted, 'downloadFileKey') ? submitted.downloadFileKey : submitted.download_file_key,
      submitted.downloadFilename || submitted.download_filename,
      labelPrefix,
      { required: false }
    );
    if (normalized.ok) {
      variant.downloadFileKey = normalized.value;
      variant.downloadFilename = normalized.filename;
    } else {
      errors.push(normalized.error);
    }
  }

  return variant;
}

function normalizeAdminStoreProductPublishBody(body = {}, env = {}, options = {}) {
  const errors = [];
  const intent = options.intent || 'publish';
  if (body?.intent !== intent) errors.push(`Missing ${intent} intent.`);
  const createProduct = body?.createProduct === true || body?.create_product === true;
  const productId = String(body?.productId || body?.product_id || '').trim();
  if (!productId) errors.push('Product ID is required.');
  const normalizedProductId = normalizeAdminStoreTokenField(productId, 'Product SKU', { required: true, max: 100 });
  if (productId && (!normalizedProductId.ok || !isValidSlug(normalizedProductId.value))) {
    errors.push('Product SKU must be a URL-safe lowercase slug.');
  }

  const catalog = normalizeStoreCatalogSnapshot(getStoreCatalogSnapshot(env));
  let product = productId ? catalog.productById.get(productId) : null;
  if (productId && !product && !createProduct) {
    return { ok: false, status: 404, errors: ['Store product not found.'] };
  }
  if (createProduct && productId && (catalog.productById.has(productId) || catalog.productBySku.has(productId))) {
    return { ok: false, status: 409, errors: ['Store product SKU already exists.'] };
  }
  if (createProduct && normalizedProductId.ok && isValidSlug(normalizedProductId.value)) {
    product = {
      id: normalizedProductId.value,
      slug: normalizedProductId.value,
      sku: normalizedProductId.value,
      name: '',
      description: '',
      long_content: [],
      price_cents: 0,
      currency: 'USD',
      image: '',
      fulfillment_type: 'physical',
      type: 'product',
      status: 'draft',
      shipping_preset: '',
      tax_category: 'standard',
      inventory_tracking: false,
      inventory: 0,
      variants: []
    };
  }

  if (product?.variants?.some(variant => variant.software_license) && body?.fields?.variants !== undefined) {
    errors.push('Software offer variants must be edited in repository source during the test pilot.');
  }

  const sourcePath = createProduct && normalizedProductId.ok
    ? `_products/${normalizedProductId.value}.md`
    : getAdminStoreProductMarkdownPath(product || {});
  if (product && !sourcePath) errors.push('Store product source path is invalid.');

  const fields = body?.fields && typeof body.fields === 'object' ? body.fields : {};
  if (createProduct && !hasAdminStoreProductPatchField(fields, 'name')) {
    errors.push('Product name is required.');
  }
  const frontMatter = [];
  const changedFields = [];
  if (hasAdminStoreProductPatchField(fields, 'dailyReportEmails')) {
    const recipients = normalizeProductReportEmails(fields.dailyReportEmails);
    if (!recipients.ok) errors.push(recipients.error);
    else {
      frontMatter.push({ key: 'daily_report_emails', replacement: `daily_report_emails: ${JSON.stringify(recipients.value)}` });
      changedFields.push('dailyReportEmails');
    }
  }
  let descriptionChanged = false;
  let description = '';

  function addScalarField(fieldKey, yamlKey, label, options = {}) {
    if (!hasAdminStoreProductPatchField(fields, fieldKey)) return;
    const normalized = options.token
      ? normalizeAdminStoreTokenField(fields[fieldKey], label, { required: options.required === true, max: options.max || 80 })
      : normalizeAdminStoreStringField(fields[fieldKey], label, { required: options.required === true, max: options.max || 240 });
    if (!normalized.ok) {
      errors.push(normalized.error);
      return;
    }
    frontMatter.push({
      key: yamlKey,
      replacement: adminStoreProductScalarLine(yamlKey, normalized.value, 'string')
    });
    changedFields.push(fieldKey);
  }

  function addTaxCategoryField(fieldKey) {
    if (!hasAdminStoreProductPatchField(fields, fieldKey)) return;
    const normalized = normalizeAdminStoreTaxCategoryField(fields[fieldKey], 'Tax category', { required: false });
    if (!normalized.ok) {
      errors.push(normalized.error);
      return;
    }
    frontMatter.push({
      key: 'tax_category',
      replacement: adminStoreProductScalarLine('tax_category', normalized.value, 'string')
    });
    changedFields.push(fieldKey);
  }

  addScalarField('name', 'name', 'Product name', { required: true, max: 160 });
  addScalarField('image', 'image', 'Product image', { required: false, max: 320 });
  addScalarField('fulfillmentType', 'fulfillment_type', 'Fulfillment type', { required: true, token: true, max: 40 });
  addScalarField('fulfillment_type', 'fulfillment_type', 'Fulfillment type', { required: true, token: true, max: 40 });
  if (hasAdminStoreProductPatchField(fields, 'status')) {
    const normalized = normalizeAdminStoreStatusField(fields.status, 'Product status');
    if (normalized.ok) {
      frontMatter.push({
        key: 'status',
        replacement: adminStoreProductScalarLine('status', normalized.value, 'string')
      });
      changedFields.push('status');
    } else {
      errors.push(normalized.error);
    }
  }
  addScalarField('event', 'event', 'Event', { required: false, token: true, max: 80 });
  addScalarField('shippingPreset', 'shipping_preset', 'Shipping preset', { required: false, token: true, max: 80 });
  addScalarField('shipping_preset', 'shipping_preset', 'Shipping preset', { required: false, token: true, max: 80 });
  addTaxCategoryField('taxCategory');
  addTaxCategoryField('tax_category');
  addScalarField('variantOptionName', 'variant_option_name', 'Variant option name', { required: false, max: 80 });
  addScalarField('variant_option_name', 'variant_option_name', 'Variant option name', { required: false, max: 80 });
  if (createProduct) {
    const fulfillmentType = hasAdminStoreProductPatchField(fields, 'fulfillmentType')
      ? fields.fulfillmentType
      : hasAdminStoreProductPatchField(fields, 'fulfillment_type')
        ? fields.fulfillment_type
        : 'physical';
    const normalizedType = normalizeAdminStoreTokenField(defaultAdminStoreProductType(fulfillmentType), 'Product type', { required: true, max: 40 });
    if (normalizedType.ok) {
      frontMatter.push({
        key: 'type',
        replacement: adminStoreProductScalarLine('type', normalizedType.value, 'string')
      });
      changedFields.push('type');
    }
  }

  const seoDescriptionField = hasAdminStoreProductPatchField(fields, 'seoDescription')
    ? 'seoDescription'
    : hasAdminStoreProductPatchField(fields, 'seo_description')
      ? 'seo_description'
      : '';
  if (seoDescriptionField) {
    const normalized = normalizeAdminStoreStringField(fields[seoDescriptionField], 'SEO description', { required: false, max: 320 });
    if (normalized.ok) {
      frontMatter.push({
        key: 'description',
        replacement: adminStoreProductScalarLine('description', normalized.value, 'string')
      });
      changedFields.push('seoDescription');
    } else {
      errors.push(normalized.error);
    }
  }

  const bodyDescriptionField = hasAdminStoreProductPatchField(fields, 'bodyDescription')
    ? 'bodyDescription'
    : hasAdminStoreProductPatchField(fields, 'body_description')
      ? 'body_description'
      : hasAdminStoreProductPatchField(fields, 'description')
        ? 'description'
        : '';
  if (bodyDescriptionField) {
    const normalized = normalizeAdminStoreStringField(fields[bodyDescriptionField], 'Product page content', { required: false, max: 8000 });
    if (normalized.ok) {
      descriptionChanged = true;
      description = normalized.value;
      changedFields.push('bodyDescription');
    } else {
      errors.push(normalized.error);
    }
  }

  if (hasAdminStoreProductPatchField(fields, 'longContent') || hasAdminStoreProductPatchField(fields, 'long_content')) {
    const normalized = normalizeAdminStoreLongContent(
      hasAdminStoreProductPatchField(fields, 'longContent') ? fields.longContent : fields.long_content
    );
    if (normalized.ok) {
      frontMatter.push({
        key: 'long_content',
        replacement: serializeAdminStoreLongContentYaml(normalized.value)
      });
      changedFields.push('longContent');
    } else {
      errors.push(...normalized.errors);
    }
  }

  if (hasAdminStoreProductPatchField(fields, 'priceCents')) {
    const normalized = normalizeAdminStorePriceCentsField(fields.priceCents, 'Product price');
    if (normalized.ok) {
      frontMatter.push({ key: 'price', replacement: adminStoreProductScalarLine('price', normalized.value, 'number') });
      changedFields.push('price');
    } else {
      errors.push(normalized.error);
    }
  } else if (hasAdminStoreProductPatchField(fields, 'price')) {
    const normalized = normalizeAdminStorePriceField(fields.price, 'Product price');
    if (normalized.ok) {
      frontMatter.push({ key: 'price', replacement: adminStoreProductScalarLine('price', normalized.value, 'number') });
      changedFields.push('price');
    } else {
      errors.push(normalized.error);
    }
  }

  if (hasAdminStoreProductPatchField(fields, 'inventoryTracking')) {
    const normalized = normalizeAdminStoreBooleanField(fields.inventoryTracking, 'Inventory tracking');
    if (normalized.ok) {
      frontMatter.push({ key: 'inventory_tracking', replacement: adminStoreProductScalarLine('inventory_tracking', normalized.value, 'boolean') });
      changedFields.push('inventoryTracking');
    } else {
      errors.push(normalized.error);
    }
  } else if (hasAdminStoreProductPatchField(fields, 'inventory_tracking')) {
    const normalized = normalizeAdminStoreBooleanField(fields.inventory_tracking, 'Inventory tracking');
    if (normalized.ok) {
      frontMatter.push({ key: 'inventory_tracking', replacement: adminStoreProductScalarLine('inventory_tracking', normalized.value, 'boolean') });
      changedFields.push('inventory_tracking');
    } else {
      errors.push(normalized.error);
    }
  }

  if (hasAdminStoreProductPatchField(fields, 'inventory')) {
    const normalized = normalizeAdminStoreIntegerField(fields.inventory, 'Product inventory');
    if (normalized.ok) {
      frontMatter.push({ key: 'inventory', replacement: adminStoreProductScalarLine('inventory', normalized.value, 'number') });
      changedFields.push('inventory');
    } else {
      errors.push(normalized.error);
    }
  }

  const submittedVariants = Array.isArray(body?.variants)
    ? body.variants
    : Array.isArray(fields?.variants)
      ? fields.variants
      : null;
  const nextFulfillmentType = String(
    hasAdminStoreProductPatchField(fields, 'fulfillmentType')
      ? fields.fulfillmentType
      : hasAdminStoreProductPatchField(fields, 'fulfillment_type')
        ? fields.fulfillment_type
        : product?.fulfillment_type || product?.type || 'physical'
  ).trim().toLowerCase();
  const digitalProduct = nextFulfillmentType === 'digital';
  const eventProduct = isAdminStoreEventFulfillmentType(nextFulfillmentType);
  const registrationFieldKeys = [
    'rsvpRegistrationEnabled',
    'rsvpRegistrationOpensAt',
    'rsvpRegistrationClosesAt',
    'rsvpMaxPartySize',
    'rsvpRequireContactName',
    'rsvpRequireAttendeeNames',
    'rsvpQuestions'
  ];
  const eventFieldKeys = ['eventStartsAt', 'eventEndsAt', 'eventVenue', 'eventAddress', 'eventIcs', 'eventFollowupEnabled', ...registrationFieldKeys];
  const eventFieldsSubmitted = eventFieldKeys.some((fieldKey) => hasAdminStoreProductPatchField(fields, fieldKey));
  if (!eventProduct) {
    if (product?.event_details || eventFieldsSubmitted) {
      frontMatter.push({ key: 'event_details', remove: true });
      changedFields.push('eventDetails');
    }
  } else if (eventFieldsSubmitted || product?.event_details) {
    const originalScheduledAt = getStoreEventFollowupScheduledAt(env, product?.event_details);
    const originalScheduledAtMs = parseTimestampMs(originalScheduledAt);
    const eventDetails = adminStoreEventDetailsSummary(product);
    const updateEventString = (fieldKey, prop, label, max = 240) => {
      if (!hasAdminStoreProductPatchField(fields, fieldKey)) return;
      const normalized = normalizeAdminStoreStringField(fields[fieldKey], label, { required: false, max });
      if (normalized.ok) eventDetails[prop] = normalized.value;
      else errors.push(normalized.error);
    };
    updateEventString('eventStartsAt', 'startsAt', 'Event start', 80);
    updateEventString('eventEndsAt', 'endsAt', 'Event end', 80);
    updateEventString('eventVenue', 'venue', 'Event venue', 160);
    updateEventString('eventAddress', 'address', 'Event address', 320);
    if (hasAdminStoreProductPatchField(fields, 'eventIcs')) {
      const normalized = normalizeAdminStoreBooleanField(fields.eventIcs, 'Calendar file');
      if (normalized.ok) eventDetails.ics = normalized.value;
      else errors.push(normalized.error);
    }
    if (hasAdminStoreProductPatchField(fields, 'eventFollowupEnabled')) {
      const normalized = normalizeAdminStoreBooleanField(fields.eventFollowupEnabled, 'Post-event follow-up');
      if (normalized.ok) {
        const previousEnabled = eventDetails.followupEnabled === true;
        const scheduledAt = getStoreEventFollowupScheduledAt(env, {
          ends_at: eventDetails.endsAt
        });
        const scheduledAtMs = parseTimestampMs(scheduledAt);
        const lockedScheduledAt = Number.isFinite(originalScheduledAtMs) && originalScheduledAtMs <= Date.now()
          ? originalScheduledAt
          : scheduledAt;
        if (
          intent !== 'preview' &&
          normalized.value !== previousEnabled &&
          (
            (Number.isFinite(originalScheduledAtMs) && originalScheduledAtMs <= Date.now()) ||
            (Number.isFinite(scheduledAtMs) && scheduledAtMs <= Date.now())
          )
        ) {
          errors.push(`Post-event follow-up is locked because its scheduled send time was ${lockedScheduledAt}.`);
        } else if (intent !== 'preview' && normalized.value === true && !Number.isFinite(scheduledAtMs)) {
          errors.push('Post-event follow-up needs a valid event end date and time.');
        } else {
          eventDetails.followupEnabled = normalized.value;
          if (normalized.value && !previousEnabled) eventDetails.followupEnabledAt = new Date().toISOString();
          if (!normalized.value) eventDetails.followupEnabledAt = '';
        }
      } else errors.push(normalized.error);
    }
    if (nextFulfillmentType !== 'rsvp') {
      eventDetails.registration = null;
    } else {
      let registrationEnabled = Boolean(eventDetails.registration);
      if (hasAdminStoreProductPatchField(fields, 'rsvpRegistrationEnabled')) {
        const normalized = normalizeAdminStoreBooleanField(fields.rsvpRegistrationEnabled, 'RSVP registration');
        if (normalized.ok) registrationEnabled = normalized.value;
        else errors.push(normalized.error);
      }
      if (!registrationEnabled) {
        eventDetails.registration = null;
      } else {
        const registration = {
          opensAt: eventDetails.registration?.opensAt || '',
          closesAt: eventDetails.registration?.closesAt || '',
          maxPartySize: eventDetails.registration?.maxPartySize || 20,
          requireContactName: eventDetails.registration?.requireContactName !== false,
          requireAttendeeNames: eventDetails.registration?.requireAttendeeNames !== false,
          questions: Array.isArray(eventDetails.registration?.questions) ? eventDetails.registration.questions : []
        };
        if (hasAdminStoreProductPatchField(fields, 'rsvpRegistrationOpensAt')) {
          registration.opensAt = String(fields.rsvpRegistrationOpensAt || '').trim();
        }
        if (hasAdminStoreProductPatchField(fields, 'rsvpRegistrationClosesAt')) {
          registration.closesAt = String(fields.rsvpRegistrationClosesAt || '').trim();
        }
        if (hasAdminStoreProductPatchField(fields, 'rsvpMaxPartySize')) {
          registration.maxPartySize = Number(fields.rsvpMaxPartySize);
        }
        for (const [fieldKey, prop, label] of [
          ['rsvpRequireContactName', 'requireContactName', 'RSVP contact name requirement'],
          ['rsvpRequireAttendeeNames', 'requireAttendeeNames', 'RSVP attendee name requirement']
        ]) {
          if (!hasAdminStoreProductPatchField(fields, fieldKey)) continue;
          const normalized = normalizeAdminStoreBooleanField(fields[fieldKey], label);
          if (normalized.ok) registration[prop] = normalized.value;
          else errors.push(normalized.error);
        }
        if (hasAdminStoreProductPatchField(fields, 'rsvpQuestions')) {
          try {
            const submittedQuestions = typeof fields.rsvpQuestions === 'string'
              ? JSON.parse(fields.rsvpQuestions || '[]')
              : fields.rsvpQuestions;
            if (!Array.isArray(submittedQuestions)) throw new Error('not an array');
            registration.questions = submittedQuestions;
          } catch (_error) {
            errors.push('RSVP questions must be a JSON array.');
          }
        }
        const normalizedRegistration = normalizeEventRegistrationConfig({ registration });
        if (normalizedRegistration.errors.length > 0) {
          errors.push(...normalizedRegistration.errors.map((issue) => issue.message));
        } else {
          eventDetails.registration = normalizedRegistration.config;
        }
      }
    }
    if (eventDetails.ticketDelivery === '') eventDetails.ticketDelivery = 'qr';
    frontMatter.push({
      key: 'event_details',
      replacement: serializeAdminStoreEventDetailsYaml(eventDetails)
    });
    changedFields.push('eventDetails');
  }
  const variantBased = hasAdminStoreProductPatchField(fields, 'variantBased')
    ? fields.variantBased === true || String(fields.variantBased || '').trim().toLowerCase() === 'true'
    : submittedVariants
      ? submittedVariants.length > 0
      : (Array.isArray(product?.variants) && product.variants.length > 0);
  const productDownloadSubmitted = hasAdminStoreProductPatchField(fields, 'downloadFileKey')
    || hasAdminStoreProductPatchField(fields, 'download_file_key');

  if (!digitalProduct) {
    if (product?.download) {
      frontMatter.push({ key: 'download', remove: true });
      changedFields.push('download');
    }
  } else if (variantBased) {
    if (product?.download || productDownloadSubmitted) {
      frontMatter.push({ key: 'download', remove: true });
      changedFields.push('download');
    }
  } else if (productDownloadSubmitted) {
    const normalized = normalizeAdminStoreDownloadSelection(
      hasAdminStoreProductPatchField(fields, 'downloadFileKey') ? fields.downloadFileKey : fields.download_file_key,
      fields.downloadFilename || fields.download_filename,
      'Product',
      { required: intent !== 'preview' }
    );
    if (normalized.ok) {
      frontMatter.push({
        key: 'download',
        replacement: serializeAdminStoreDownloadYaml(normalized.value, normalized.filename)
      });
      changedFields.push('download');
    } else {
      errors.push(normalized.error);
    }
  } else if (digitalProduct && !variantBased && intent !== 'preview' && !adminStoreDownloadSummary(product).fileKey) {
    errors.push('Product file is required for digital products.');
  }

  if (submittedVariants) {
    const baseVariants = Array.isArray(product?.variants) ? product.variants : [];
    const baseById = new Map(baseVariants.map((variant) => [String(variant?.id || '').trim(), variant]));
    const seenIds = new Set();
    const normalizedVariants = [];
    if (variantBased) {
      submittedVariants.forEach((submitted, index) => {
        const idResult = normalizeAdminStoreTokenField(submitted?.id, `Variant ${index + 1} ID`, { required: true, max: 80 });
        if (!idResult.ok) {
          errors.push(idResult.error);
          return;
        }
        if (seenIds.has(idResult.value)) {
          errors.push(`Variant ${idResult.value} is duplicated.`);
          return;
        }
        seenIds.add(idResult.value);
        const baseVariant = baseById.get(idResult.value) || { id: idResult.value };
        const normalizedVariant = normalizeAdminStoreSubmittedVariant(baseVariant, { ...(submitted || {}), id: idResult.value }, errors, index);
        if (!digitalProduct) {
          normalizedVariant.downloadFileKey = '';
          normalizedVariant.downloadFilename = '';
        } else if (submittedVariants.length > 0 && intent !== 'preview' && !normalizedVariant.downloadFileKey) {
          errors.push(`Variant ${index + 1} file is required for digital products.`);
        }
        normalizedVariants.push(normalizedVariant);
      });
      if (digitalProduct && !submittedVariants.length && intent !== 'preview') {
        errors.push('Add at least one variant file for digital variant-based products.');
      }
      frontMatter.push({
        key: 'variants',
        replacement: serializeAdminStoreProductVariantsYaml(normalizedVariants)
      });
    } else {
      frontMatter.push({ key: 'variants', remove: true });
    }
    changedFields.push('variants');
  }

  const pricingProduct = {
    ...product,
    pricing_mode: fields.pricingMode ?? product?.pricing_mode ?? 'fixed',
    suggested_amounts: fields.suggestedAmounts ?? product?.suggested_amounts ?? [],
    fulfillment_type: nextFulfillmentType,
    inventory_tracking: fields.inventoryTracking ?? fields.inventory_tracking ?? product?.inventory_tracking,
    variants: variantBased ? (submittedVariants ?? product?.variants ?? []) : [],
    price_cents: hasAdminStoreProductPatchField(fields, 'priceCents') ? fields.priceCents
      : hasAdminStoreProductPatchField(fields, 'price') ? Math.round(Number(fields.price) * 100) : product?.price_cents
  };
  const pricing = normalizeProductPricing(pricingProduct);
  errors.push(...pricing.errors);
  if (hasAdminStoreProductPatchField(fields, 'pricingMode')) {
    frontMatter.push({ key: 'pricing_mode', replacement: adminStoreProductScalarLine('pricing_mode', pricing.mode, 'string') });
    changedFields.push('pricingMode');
  }
  if (hasAdminStoreProductPatchField(fields, 'suggestedAmounts') || hasAdminStoreProductPatchField(fields, 'pricingMode')) {
    frontMatter.push({ key: 'suggested_amounts', replacement: `suggested_amounts: ${JSON.stringify(pricing.suggestedAmounts)}` });
    changedFields.push('suggestedAmounts');
  }

  if (!changedFields.length && !errors.length && options.requireChanges !== false) {
    errors.push('No product fields were submitted.');
  }

  if (errors.length) {
    return { ok: false, status: 422, errors };
  }

  if (createProduct && normalizedProductId.ok) {
    frontMatter.unshift({
      key: 'sku',
      replacement: adminStoreProductScalarLine('sku', normalizedProductId.value, 'string')
    });
    frontMatter.unshift({
      key: 'identifier',
      replacement: adminStoreProductScalarLine('identifier', normalizedProductId.value, 'string')
    });
    changedFields.push('identifier', 'sku');
  }

  return {
    ok: true,
    product,
    sourcePath,
    createProduct,
    patch: {
      frontMatter,
      descriptionChanged,
      description,
      changedFields: Array.from(new Set(changedFields))
    }
  };
}

function normalizeAdminStoreProductBulkPublishBody(body = {}, env = {}) {
  const errors = [];
  if (body?.intent !== 'bulk_publish') errors.push('Missing bulk publish intent.');

  const rawProductIds = Array.isArray(body?.productIds)
    ? body.productIds
    : Array.isArray(body?.product_ids)
      ? body.product_ids
      : [];
  const seen = new Set();
  const productIds = [];
  for (const rawId of rawProductIds) {
    const productId = String(rawId || '').trim();
    if (!productId || seen.has(productId)) continue;
    seen.add(productId);
    productIds.push(productId);
  }

  if (!productIds.length) errors.push('Select at least one Store product.');
  if (productIds.length > 50) errors.push('Bulk product edits can include at most 50 products.');

  const fields = body?.fields && typeof body.fields === 'object' ? body.fields : {};
  const frontMatter = [];
  const changedFields = [];
  const submittedStatus = hasAdminStoreProductPatchField(fields, 'status') ? fields.status : body?.status;
  if (submittedStatus !== undefined) {
    const normalized = normalizeAdminStoreStatusField(submittedStatus, 'Product status');
    if (normalized.ok) {
      frontMatter.push({
        key: 'status',
        replacement: adminStoreProductScalarLine('status', normalized.value, 'string')
      });
      changedFields.push('status');
    } else {
      errors.push(normalized.error);
    }
  }

  if (!changedFields.length && !errors.length) {
    errors.push('No supported bulk product fields were submitted.');
  }

  const catalog = normalizeStoreCatalogSnapshot(getStoreCatalogSnapshot(env));
  const targets = [];
  for (const productId of productIds) {
    const product = catalog.productById.get(productId);
    if (!product) {
      errors.push(`Store product ${productId} was not found.`);
      continue;
    }
    const sourcePath = getAdminStoreProductMarkdownPath(product);
    if (!sourcePath) {
      errors.push(`Store product ${productId} source path is invalid.`);
      continue;
    }
    targets.push({ product, productId, sourcePath });
  }

  if (errors.length) {
    return { ok: false, status: errors.some((error) => /was not found/.test(error)) ? 404 : 422, errors };
  }

  return {
    ok: true,
    targets,
    patch: {
      frontMatter,
      descriptionChanged: false,
      description: '',
      changedFields: Array.from(new Set(changedFields))
    }
  };
}

function normalizeAdminStoreProductOrderBody(body = {}, env = {}) {
  const errors = [];
  if (body?.intent !== 'order_publish') errors.push('Missing order publish intent.');

  const rawProductIds = Array.isArray(body?.productIds)
    ? body.productIds
    : Array.isArray(body?.product_ids)
      ? body.product_ids
      : [];
  const seen = new Set();
  const productIds = [];
  for (const rawId of rawProductIds) {
    const productId = String(rawId || '').trim();
    if (!productId) continue;
    if (seen.has(productId)) {
      errors.push(`Store product ${productId} was submitted more than once.`);
      continue;
    }
    seen.add(productId);
    productIds.push(productId);
  }

  if (!productIds.length) errors.push('Product order must include at least one Store product.');
  if (productIds.length > 200) errors.push('Product order can include at most 200 products.');

  const catalog = normalizeStoreCatalogSnapshot(getStoreCatalogSnapshot(env));
  const catalogProducts = [...(catalog.products || [])].sort(compareAdminStoreProducts);
  const catalogIds = catalogProducts.map((product) => String(product?.id || '').trim()).filter(Boolean);
  const submitted = new Set(productIds);
  const missing = catalogIds.filter((productId) => !submitted.has(productId));
  const unknown = productIds.filter((productId) => !catalog.productById.has(productId));
  if (missing.length) errors.push(`Product order is missing ${missing.length} Store product${missing.length === 1 ? '' : 's'}.`);
  if (unknown.length) errors.push(`Product order includes unknown Store product${unknown.length === 1 ? '' : 's'}: ${unknown.join(', ')}.`);

  const targets = productIds.map((productId, index) => {
    const product = catalog.productById.get(productId);
    const sourcePath = getAdminStoreProductMarkdownPath(product);
    if (product && !sourcePath) errors.push(`Store product ${productId} source path is invalid.`);
    return {
      product,
      productId,
      sourcePath,
      order: (index + 1) * 10
    };
  }).filter((target) => target.product && target.sourcePath);

  if (errors.length) {
    return { ok: false, status: unknown.length ? 404 : 422, errors };
  }

  return {
    ok: true,
    targets,
    patchForTarget(target) {
      return {
        frontMatter: [{
          key: 'order',
          replacement: adminStoreProductScalarLine('order', target.order, 'number')
        }],
        descriptionChanged: false,
        description: '',
        changedFields: ['order']
      };
    }
  };
}

function applyAdminStoreProductPatchToMarkdown(source, patch = {}) {
  const match = String(source || '').match(/^---\r?\n([\s\S]*?)\r?\n---(\r?\n[\s\S]*)?$/);
  if (!match) {
    return { ok: false, error: 'Product Markdown must contain YAML front matter.' };
  }

  let frontMatter = match[1];
  for (const change of patch.frontMatter || []) {
    frontMatter = change.remove === true
      ? removeAdminFrontMatterBlock(frontMatter, change.key)
      : replaceAdminFrontMatterBlock(frontMatter, change.key, change.replacement);
  }

  const body = patch.descriptionChanged
    ? `\n${String(patch.description || '').replace(/\s+$/, '')}\n`
    : (match[2] || '\n');

  return {
    ok: true,
    content: `---\n${frontMatter.replace(/\s*$/, '')}\n---${body}`
  };
}

function buildAdminStoreNewProductMarkdown(productId, patch = {}) {
  const source = `---
identifier: ${yamlAdminValue(productId, 'string')}
sku: ${yamlAdminValue(productId, 'string')}
name: ""
description: ""
price: 0
image: ""
type: "product"
fulfillment_type: "physical"
status: "draft"
category: "dustwave"
order: 1000
shipping_preset: ""
tax_category: "standard"
inventory_tracking: false
inventory: 0
---
`;
  return applyAdminStoreProductPatchToMarkdown(source, patch);
}

function escapeAdminStorePreviewHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeAdminStorePreviewAttribute(value) {
  return escapeAdminStorePreviewHtml(value).replace(/"/g, '&quot;');
}

function renderAdminStorePreviewAddressHtml(value) {
  return String(value ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((line) => escapeAdminStorePreviewHtml(line))
    .join('<br>');
}

function adminStorePreviewMapsQuery(venue = '', address = '') {
  return [venue, address]
    .map((value) => String(value || '').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function adminStorePreviewSiteBase(env = {}) {
  const raw = String(env?.CANONICAL_SITE_BASE || env?.SITE_BASE || '').trim().replace(/\/+$/, '');
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    return ['http:', 'https:'].includes(parsed.protocol) ? parsed.origin : '';
  } catch {
    return '';
  }
}

function adminStorePreviewUrl(value, env = {}) {
  const normalized = normalizeAdminUrlReference(value, 'Preview URL', { allowRelative: true });
  if (!normalized.ok || !normalized.value) return '';
  if (normalized.value.startsWith('/')) {
    const base = adminStorePreviewSiteBase(env);
    return base ? `${base}${normalized.value}` : normalized.value;
  }
  return normalized.value;
}

function renderAdminStoreProductInlineMarkdownHtml(value) {
  let html = escapeAdminStorePreviewHtml(value);
  html = html.replace(/`([^`\n]+)`/g, '<code>$1</code>');
  html = html.replace(/\*\*_([^_\n]+)_\*\*/g, '<strong><em>$1</em></strong>');
  html = html.replace(/\*\*\*([^*\n]+)\*\*\*/g, '<strong><em>$1</em></strong>');
  html = html.replace(/___([^_\n]+)___/g, '<strong><em>$1</em></strong>');
  html = html.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/(^|[\s(])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  html = html.replace(/(^|[\s(])_([^_\n]+)_/g, '$1<em>$2</em>');
  return html;
}

function renderAdminStoreProductInlineMarkdown(value, env = {}) {
  const placeholders = [];
  const placeholder = (html) => {
    placeholders.push(html);
    return `\u0000${placeholders.length - 1}\u0000`;
  };
  let text = String(value ?? '');
  text = text.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (match, alt, href) => {
    const src = adminStorePreviewUrl(href, env);
    if (!src) return match;
    return placeholder(`<img src="${escapeAdminStorePreviewAttribute(src)}" alt="${escapeAdminStorePreviewAttribute(alt)}">`);
  });
  text = text.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (match, label, href) => {
    const url = adminStorePreviewUrl(href, env);
    if (!url) return match;
    const external = /^https?:\/\//i.test(url) && !url.startsWith(`${adminStorePreviewSiteBase(env)}/`);
    const rel = external ? ' rel="noopener noreferrer" target="_blank"' : '';
    return placeholder(`<a href="${escapeAdminStorePreviewAttribute(url)}"${rel}>${renderAdminStoreProductInlineMarkdownHtml(label)}</a>`);
  });

  let html = renderAdminStoreProductInlineMarkdownHtml(text);
  html = html.replace(/\u0000(\d+)\u0000/g, (_match, index) => placeholders[Number(index)] || '');
  return html;
}

function renderAdminStoreProductMarkdown(value, env = {}) {
  const source = String(value ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (!source) return '<p class="admin-store-product-preview__empty">No description yet.</p>';
  const lines = source.split('\n');
  const html = [];
  let paragraph = [];
  let listType = '';
  let listItems = [];

  function flushParagraph() {
    if (!paragraph.length) return;
    html.push(`<p>${renderAdminStoreProductInlineMarkdown(paragraph.join(' '), env)}</p>`);
    paragraph = [];
  }

  function flushList() {
    if (!listType || !listItems.length) return;
    html.push(`<${listType}>${listItems.map((item) => `<li>${renderAdminStoreProductInlineMarkdown(item, env)}</li>`).join('')}</${listType}>`);
    listType = '';
    listItems = [];
  }

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flushParagraph();
      flushList();
      continue;
    }

    const heading = line.match(/^(#{1,4})\s+(.+)$/);
    if (heading) {
      flushParagraph();
      flushList();
      const level = Math.min(4, heading[1].length + 1);
      html.push(`<h${level}>${renderAdminStoreProductInlineMarkdown(heading[2], env)}</h${level}>`);
      continue;
    }

    if (/^---+$/.test(line)) {
      flushParagraph();
      flushList();
      html.push('<hr>');
      continue;
    }

    const quote = line.match(/^>\s+(.+)$/);
    if (quote) {
      flushParagraph();
      flushList();
      html.push(`<blockquote><p>${renderAdminStoreProductInlineMarkdown(quote[1], env)}</p></blockquote>`);
      continue;
    }

    const unordered = line.match(/^[-*]\s+(.+)$/);
    if (unordered) {
      flushParagraph();
      if (listType && listType !== 'ul') flushList();
      listType = 'ul';
      listItems.push(unordered[1]);
      continue;
    }

    const ordered = line.match(/^\d+\.\s+(.+)$/);
    if (ordered) {
      flushParagraph();
      if (listType && listType !== 'ol') flushList();
      listType = 'ol';
      listItems.push(ordered[1]);
      continue;
    }

    flushList();
    paragraph.push(line);
  }

  flushParagraph();
  flushList();
  return html.join('\n');
}

function formatAdminStorePreviewPrice(cents, currency = 'USD') {
  const amount = Math.max(0, Math.round(Number(cents) || 0)) / 100;
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: String(currency || 'USD').trim() || 'USD',
      maximumFractionDigits: Number.isInteger(amount) ? 0 : 2
    }).format(amount);
  } catch {
    return `$${Number.isInteger(amount) ? amount : amount.toFixed(2)}`;
  }
}

function adminStorePreviewFontHead() {
  return `<link rel="preconnect" href="https://use.typekit.net" crossorigin>
  <link rel="dns-prefetch" href="https://p.typekit.net">
  <link rel="stylesheet" href="https://use.typekit.net/hoj2yet.css">`;
}

function adminStorePreviewSlug(value, fallback = 'preview-product') {
  const slug = String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || fallback;
}

function adminStorePreviewPlainText(value) {
  return String(value ?? '')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    .replace(/[*_`~]/g, '')
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function adminStorePreviewTruncate(value, maxLength = 170) {
  const text = adminStorePreviewPlainText(value);
  const max = Math.max(20, Number(maxLength) || 170);
  if (text.length <= max) return text;
  return `${text.slice(0, max - 3).trimEnd()}...`;
}

function adminStorePreviewSelectedVariant(product = {}) {
  const variants = Array.isArray(product?.variants) ? product.variants : [];
  return variants.find((variant) => !variant?.status || variant.status === 'active') || variants[0] || null;
}

function adminStorePreviewSelectedPriceCents(product = {}, selectedVariant = null) {
  const basePrice = adminStoreProductPriceCents(product);
  if (!selectedVariant) return basePrice;
  if (selectedVariant.price_cents !== undefined || selectedVariant.price !== undefined) {
    return adminStoreProductPriceCents(selectedVariant);
  }
  return basePrice;
}

function adminStorePreviewButtonLabel(product = {}, priceCents = 0) {
  const type = String(product.fulfillment_type || product.type || 'physical').trim().toLowerCase();
  if (type === 'rsvp') return 'RSVP';
  if (type === 'ticket' && priceCents <= 0) return 'RSVP';
  if (type === 'ticket') return 'Add ticket';
  if (type === 'digital') return 'Add download';
  return 'Add to cart';
}

function buildAdminStoreProductPreviewEventHtml(product = {}, env = {}) {
  const type = String(product.fulfillment_type || product.type || '').trim().toLowerCase();
  if (!isAdminStoreEventFulfillmentType(type)) return '';
  const event = summarizeStoreEventDetails(product.event_details || product.eventDetails);
  const eventAddress = compactAdminStoreEventAddress(event?.address || '');
  if (!event?.startsAt && !event?.venue && !eventAddress) return '';
  const lines = [];
  const eventTime = formatStoreEventDisplay(event, env);
  if (eventTime) {
    lines.push(`<p class="store-product-card__event-line store-product-card__event-line--date">${escapeAdminStorePreviewHtml(eventTime)}</p>`);
  }
  if (event?.venue) {
    lines.push(`<p class="store-product-card__event-line store-product-card__event-line--venue">${escapeAdminStorePreviewHtml(event.venue)}</p>`);
  }
  if (eventAddress) {
    const mapsQuery = adminStorePreviewMapsQuery(event.venue, eventAddress);
    const addressHtml = renderAdminStorePreviewAddressHtml(eventAddress);
    lines.push(`<p class="store-product-card__event-line store-product-card__event-line--address"><a class="store-product-card__event-link" href="https://www.google.com/maps/search/?api=1&amp;query=${escapeAdminStorePreviewAttribute(encodeURIComponent(mapsQuery))}" target="_blank" rel="noopener noreferrer">${addressHtml}</a></p>`);
  }
  return lines.length
    ? `<div class="store-product-card__event">${lines.join('')}</div>`
    : '';
}

function buildAdminStoreProductPreviewVariantOptions(product = {}, selectedVariant = null) {
  const variants = Array.isArray(product?.variants) ? product.variants : [];
  const basePrice = adminStoreProductPriceCents(product);
  return variants.map((variant, index) => {
    const id = String(variant?.id || variant?.sku || variant?.label || `variant-${index + 1}`).trim();
    const label = String(variant?.label || variant?.name || id).trim();
    const variantPrice = variant?.price_cents !== undefined || variant?.price !== undefined
      ? adminStoreProductPriceCents(variant)
      : basePrice;
    const priceLabel = variantPrice !== basePrice
      ? ` - ${formatAdminStorePreviewPrice(variantPrice, product.currency || 'USD')}`
      : '';
    const disabled = variant?.status && variant.status !== 'active' ? ' disabled' : '';
    const selected = selectedVariant && String(selectedVariant.id || selectedVariant.sku || selectedVariant.label || '') === id
      ? ' selected'
      : '';
    return `<option value="${escapeAdminStorePreviewAttribute(id)}"${selected}${disabled}>${escapeAdminStorePreviewHtml(label)}${escapeAdminStorePreviewHtml(priceLabel)}</option>`;
  }).join('');
}

function buildAdminStoreProductPreviewProduct(product = {}, body = {}) {
  const fields = body?.fields && typeof body.fields === 'object' ? body.fields : {};
  const preview = { ...product };
  if (hasAdminStoreProductPatchField(fields, 'pricingMode')) preview.pricing_mode = fields.pricingMode;
  if (hasAdminStoreProductPatchField(fields, 'suggestedAmounts')) preview.suggested_amounts = fields.suggestedAmounts;
  if (hasAdminStoreProductPatchField(fields, 'name')) preview.name = String(fields.name || '').trim();
  if (hasAdminStoreProductPatchField(fields, 'seoDescription')) preview.description = String(fields.seoDescription || '').trim();
  else if (hasAdminStoreProductPatchField(fields, 'seo_description')) preview.description = String(fields.seo_description || '').trim();
  if (hasAdminStoreProductPatchField(fields, 'bodyDescription')) preview.body_description = String(fields.bodyDescription || '').trim();
  else if (hasAdminStoreProductPatchField(fields, 'body_description')) preview.body_description = String(fields.body_description || '').trim();
  else if (hasAdminStoreProductPatchField(fields, 'description')) preview.body_description = String(fields.description || '').trim();
  if (hasAdminStoreProductPatchField(fields, 'longContent') || hasAdminStoreProductPatchField(fields, 'long_content')) {
    const normalized = normalizeAdminStoreLongContent(
      hasAdminStoreProductPatchField(fields, 'longContent') ? fields.longContent : fields.long_content
    );
    if (normalized.ok) preview.long_content = normalized.value;
  }
  if (hasAdminStoreProductPatchField(fields, 'image')) preview.image = String(fields.image || '').trim();
  if (hasAdminStoreProductPatchField(fields, 'status')) preview.status = String(fields.status || '').trim();
  if (hasAdminStoreProductPatchField(fields, 'fulfillmentType')) preview.fulfillment_type = String(fields.fulfillmentType || '').trim();
  else if (hasAdminStoreProductPatchField(fields, 'fulfillment_type')) preview.fulfillment_type = String(fields.fulfillment_type || '').trim();
  if (hasAdminStoreProductPatchField(fields, 'variantOptionName')) preview.variant_option_name = String(fields.variantOptionName || '').trim();
  else if (hasAdminStoreProductPatchField(fields, 'variant_option_name')) preview.variant_option_name = String(fields.variant_option_name || '').trim();
  if (hasAdminStoreProductPatchField(fields, 'priceCents')) preview.price_cents = normalizeAdminStorePriceCentsField(fields.priceCents, 'Product price').value;
  else if (hasAdminStoreProductPatchField(fields, 'price')) preview.price_cents = normalizeAdminStorePriceField(fields.price, 'Product price').value;
  if (
    hasAdminStoreProductPatchField(fields, 'eventStartsAt') ||
    hasAdminStoreProductPatchField(fields, 'eventEndsAt') ||
    hasAdminStoreProductPatchField(fields, 'eventVenue') ||
    hasAdminStoreProductPatchField(fields, 'eventAddress') ||
    hasAdminStoreProductPatchField(fields, 'eventIcs') ||
    hasAdminStoreProductPatchField(fields, 'eventFollowupEnabled') ||
    hasAdminStoreProductPatchField(fields, 'rsvpRegistrationEnabled') ||
    hasAdminStoreProductPatchField(fields, 'rsvpRegistrationOpensAt') ||
    hasAdminStoreProductPatchField(fields, 'rsvpRegistrationClosesAt') ||
    hasAdminStoreProductPatchField(fields, 'rsvpMaxPartySize') ||
    hasAdminStoreProductPatchField(fields, 'rsvpRequireContactName') ||
    hasAdminStoreProductPatchField(fields, 'rsvpRequireAttendeeNames') ||
    hasAdminStoreProductPatchField(fields, 'rsvpQuestions')
  ) {
    const eventDetails = adminStoreEventDetailsSummary(preview);
    if (hasAdminStoreProductPatchField(fields, 'eventStartsAt')) eventDetails.startsAt = String(fields.eventStartsAt || '').trim();
    if (hasAdminStoreProductPatchField(fields, 'eventEndsAt')) eventDetails.endsAt = String(fields.eventEndsAt || '').trim();
    if (hasAdminStoreProductPatchField(fields, 'eventVenue')) eventDetails.venue = String(fields.eventVenue || '').trim();
    if (hasAdminStoreProductPatchField(fields, 'eventAddress')) eventDetails.address = compactAdminStoreEventAddress(fields.eventAddress || '');
    if (hasAdminStoreProductPatchField(fields, 'eventIcs')) {
      eventDetails.ics = fields.eventIcs === true || String(fields.eventIcs || '').trim().toLowerCase() === 'true';
    }
    if (hasAdminStoreProductPatchField(fields, 'eventFollowupEnabled')) {
      const previousEnabled = eventDetails.followupEnabled === true;
      eventDetails.followupEnabled = fields.eventFollowupEnabled === true || String(fields.eventFollowupEnabled || '').trim().toLowerCase() === 'true';
      if (eventDetails.followupEnabled && !previousEnabled) eventDetails.followupEnabledAt = new Date().toISOString();
      if (!eventDetails.followupEnabled) eventDetails.followupEnabledAt = '';
    }
    const rsvpProduct = String(preview.fulfillment_type || preview.type || '').trim().toLowerCase() === 'rsvp';
    let registrationEnabled = rsvpProduct && Boolean(eventDetails.registration);
    if (hasAdminStoreProductPatchField(fields, 'rsvpRegistrationEnabled')) {
      registrationEnabled = rsvpProduct && (
        fields.rsvpRegistrationEnabled === true || String(fields.rsvpRegistrationEnabled || '').trim().toLowerCase() === 'true'
      );
    }
    if (registrationEnabled) {
      const registration = {
        opensAt: hasAdminStoreProductPatchField(fields, 'rsvpRegistrationOpensAt')
          ? String(fields.rsvpRegistrationOpensAt || '').trim()
          : eventDetails.registration?.opensAt || '',
        closesAt: hasAdminStoreProductPatchField(fields, 'rsvpRegistrationClosesAt')
          ? String(fields.rsvpRegistrationClosesAt || '').trim()
          : eventDetails.registration?.closesAt || '',
        maxPartySize: hasAdminStoreProductPatchField(fields, 'rsvpMaxPartySize')
          ? Number(fields.rsvpMaxPartySize)
          : eventDetails.registration?.maxPartySize || 20,
        requireContactName: hasAdminStoreProductPatchField(fields, 'rsvpRequireContactName')
          ? fields.rsvpRequireContactName === true || String(fields.rsvpRequireContactName || '').trim().toLowerCase() === 'true'
          : eventDetails.registration?.requireContactName !== false,
        requireAttendeeNames: hasAdminStoreProductPatchField(fields, 'rsvpRequireAttendeeNames')
          ? fields.rsvpRequireAttendeeNames === true || String(fields.rsvpRequireAttendeeNames || '').trim().toLowerCase() === 'true'
          : eventDetails.registration?.requireAttendeeNames !== false,
        questions: eventDetails.registration?.questions || []
      };
      if (hasAdminStoreProductPatchField(fields, 'rsvpQuestions')) {
        try {
          const questions = typeof fields.rsvpQuestions === 'string'
            ? JSON.parse(fields.rsvpQuestions || '[]')
            : fields.rsvpQuestions;
          if (Array.isArray(questions)) registration.questions = questions;
        } catch (_error) {}
      }
      const normalizedRegistration = normalizeEventRegistrationConfig({ registration });
      eventDetails.registration = normalizedRegistration.errors.length === 0
        ? normalizedRegistration.config
        : eventDetails.registration;
    } else {
      eventDetails.registration = null;
    }
    if (eventDetails.ticketDelivery === '') eventDetails.ticketDelivery = 'qr';
    preview.event_details = {
      starts_at: eventDetails.startsAt,
      ends_at: eventDetails.endsAt,
      venue: eventDetails.venue,
      address: eventDetails.address,
      ticket_delivery: eventDetails.ticketDelivery,
      ics: eventDetails.ics,
      followup: {
        enabled: eventDetails.followupEnabled === true,
        ...(eventDetails.followupEnabledAt ? { enabled_at: eventDetails.followupEnabledAt } : {})
      },
      ...(eventDetails.registration ? { registration: eventDetails.registration } : {})
    };
  }

  const submittedVariants = Array.isArray(body?.variants)
    ? body.variants
    : Array.isArray(fields?.variants)
      ? fields.variants
      : null;
  if (submittedVariants) {
    preview.variants = submittedVariants.map((variant, index) => {
      const id = String(variant?.id || `variant-${index + 1}`).trim();
      const next = {
        id,
        label: String(variant?.label || id).trim(),
        sku: String(variant?.sku || '').trim(),
        inventory: getConfiguredStoreInventory(variant?.inventory),
        status: String(variant?.status || 'active').trim() || 'active'
      };
      if (hasAdminStoreProductPatchField(variant, 'priceCents')) {
        if (String(variant.priceCents ?? '').trim() !== '') {
          next.price_cents = normalizeAdminStorePriceCentsField(variant.priceCents, 'Variant price').value;
        }
      } else if (hasAdminStoreProductPatchField(variant, 'price')) {
        if (String(variant.price ?? '').trim() !== '') {
          next.price_cents = normalizeAdminStorePriceField(variant.price, 'Variant price').value;
        }
      }
      return next;
    }).filter((variant) => variant.id);
  }
  return preview;
}

function adminStoreProductPreviewDescriptionSource(product = {}) {
  if (hasAdminStoreProductPatchField(product, 'body_description')) return String(product.body_description || '');
  if (hasAdminStoreProductPatchField(product, 'bodyDescription')) return String(product.bodyDescription || '');
  return String(product.description || '');
}

function buildAdminStoreProductPreviewHtml(product = {}, env = {}) {
  const siteBase = adminStorePreviewSiteBase(env);
  const stylesheet = siteBase ? `${siteBase}/assets/main.css` : '/assets/main.css';
  const name = String(product.name || product.id || 'Untitled product').trim();
  const image = adminStorePreviewUrl(product.image || '', env);
  const productId = adminStorePreviewSlug(product.id || product.slug || name);
  const selectedVariant = adminStorePreviewSelectedVariant(product);
  const selectedVariantLabel = selectedVariant ? String(selectedVariant.label || selectedVariant.name || selectedVariant.id || '').trim() : '';
  const selectedPriceCents = adminStorePreviewSelectedPriceCents(product, selectedVariant);
  const price = formatAdminStorePreviewPrice(selectedPriceCents, product.currency || 'USD');
  const isFree = selectedPriceCents <= 0;
  const descriptionSource = adminStoreProductPreviewDescriptionSource(product);
  const description = renderAdminStoreProductMarkdown(descriptionSource, env);
  const buttonLabel = adminStorePreviewButtonLabel(product, selectedPriceCents);
  const buttonText = isFree ? buttonLabel : `${buttonLabel} - ${price}`;
  const eventHtml = buildAdminStoreProductPreviewEventHtml(product, env);
  const variants = Array.isArray(product.variants) ? product.variants : [];
  const hasVariants = variants.length > 0;
  const contribution = product.pricing_mode === PAY_WHAT_YOU_WANT;
  const controlsClass = contribution ? 'store-product-card__controls--contribution' : hasVariants ? 'store-product-card__controls--with-option' : 'store-product-card__controls--simple';
  const optionLabel = String(product.variant_option_name || 'Option').trim();
  const imageHtml = image
    ? `<img class="store-product-card__image" src="${escapeAdminStorePreviewAttribute(image)}" alt="${escapeAdminStorePreviewAttribute(name)}" loading="eager" decoding="async" fetchpriority="high">`
    : '<div class="admin-store-product-preview__image-placeholder">No image selected</div>';
  const optionHtml = hasVariants
    ? `<div class="store-product-card__field store-product-card__field--option">
          <label class="store-product-card__label" for="${escapeAdminStorePreviewAttribute(productId)}-variant">${escapeAdminStorePreviewHtml(optionLabel)}</label>
          <select class="store-product-card__select" id="${escapeAdminStorePreviewAttribute(productId)}-variant" disabled aria-disabled="true">
            ${buildAdminStoreProductPreviewVariantOptions(product, selectedVariant)}
          </select>
        </div>`
    : '';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  ${siteBase ? `<base href="${escapeAdminStorePreviewAttribute(`${siteBase}/`)}">` : ''}
  ${adminStorePreviewFontHead()}
  <link rel="stylesheet" href="${escapeAdminStorePreviewAttribute(stylesheet)}">
</head>
<body class="admin-store-product-preview-body">
  <section class="storefront storefront--product admin-store-product-preview" data-admin-store-product-preview>
    <div class="storefront__header storefront__header--compact">
      <h1>${escapeAdminStorePreviewHtml(name)}</h1>
    </div>
    <div class="storefront__product-detail">
      <article class="store-product-card store-product-card--purchase-only" id="${escapeAdminStorePreviewAttribute(productId)}" data-store-product-card>
        <a class="store-product-card__media" href="#" tabindex="-1" aria-disabled="true">${imageHtml}</a>
        <div class="store-product-card__body">
          ${eventHtml}
          <div class="store-product-card__purchase">
            <p class="store-product-card__price" data-store-price>${contribution ? 'Pay what you want' : isFree ? 'Free' : escapeAdminStorePreviewHtml(price)}</p>
            <p class="store-product-card__availability" data-store-availability data-store-inventory-state="none"></p>
            <div class="store-product-card__controls ${controlsClass}" data-store-product-controls>
              ${optionHtml}
              ${contribution ? `<div class="store-product-card__contribution">
                <div class="store-product-card__amounts">${(product.suggested_amounts || []).map((amount) => `<button class="store-product-card__amount" type="button" disabled>${escapeAdminStorePreviewHtml(formatAdminStorePreviewPrice(Math.round(amount * 100), 'USD'))}</button>`).join('')}</div>
                <label class="store-product-card__label" for="preview-amount">Your amount (USD)</label>
                <input class="store-product-card__amount-input" id="preview-amount" type="number" value="${selectedPriceCents / 100}" disabled>
                <small>Choose an amount or enter your own. Minimum $0.50. Tax is calculated at checkout.</small>
              </div>` : `<div class="store-product-card__field store-product-card__field--quantity">
                <label class="store-product-card__label" for="${escapeAdminStorePreviewAttribute(productId)}-qty">Quantity</label>
                <div class="store-product-card__stepper">
                  <button class="store-product-card__stepper-button" type="button" disabled aria-disabled="true" aria-label="Decrease quantity">-</button>
                  <input class="store-product-card__qty" id="${escapeAdminStorePreviewAttribute(productId)}-qty" type="number" min="1" value="1" disabled aria-disabled="true">
                  <button class="store-product-card__stepper-button" type="button" disabled aria-disabled="true" aria-label="Increase quantity">+</button>
                </div>
              </div>
              `}
              <button class="store-add-item store-product-card__button" type="button" disabled aria-disabled="true" data-store-button-label="${escapeAdminStorePreviewAttribute(buttonLabel)}">${escapeAdminStorePreviewHtml(buttonText)}</button>
            </div>
          </div>
        </div>
      </article>
      <div class="storefront__product-copy">
        ${description}
        ${selectedVariantLabel ? `<p><strong>Selected option:</strong> ${escapeAdminStorePreviewHtml(selectedVariantLabel)}</p>` : ''}
      </div>
    </div>
  </section>
</body>
</html>`;
}

function collectAdminStoreProductMedia(env = {}, currentProductId = '') {
  const catalog = normalizeStoreCatalogSnapshot(getStoreCatalogSnapshot(env));
  const seen = new Set();
  const media = [];
  const current = String(currentProductId || '').trim();

  function add(path, label, productId) {
    const normalized = normalizeAdminAssetReference(path, 'Media path');
    if (!normalized.ok || !normalized.value) return;
    const key = normalized.value;
    if (seen.has(key)) return;
    seen.add(key);
    media.push({
      path: key,
      label: String(label || key).trim(),
      productId: String(productId || '').trim(),
      currentProduct: current && String(productId || '').trim() === current
    });
  }

  for (const product of catalog.products || []) {
    add(product.image, product.name || product.id, product.id);
  }

  media.sort((a, b) => {
    if (a.currentProduct !== b.currentProduct) return a.currentProduct ? -1 : 1;
    return a.label.localeCompare(b.label);
  });
  return media;
}

async function buildAdminStoreProductsSnapshot(env) {
  const baseSnapshot = getStoreCatalogSnapshot(env);
  const [overrides, downloads] = await Promise.all([
    getStoreInventoryOverrides(env),
    buildAdminStoreDownloadsSnapshot(env)
  ]);
  const effectiveSnapshot = applyStoreInventoryOverridesToSnapshot(baseSnapshot, overrides);
  const coordinator = await readStoreInventoryCoordinatorSnapshot(
    env,
    buildStoreCatalogInventorySnapshotFromCatalog(effectiveSnapshot)
  );
  const baseCatalog = normalizeStoreCatalogSnapshot(baseSnapshot);
  const effectiveCatalog = normalizeStoreCatalogSnapshot(effectiveSnapshot);
  const catalogProducts = [...(baseCatalog.products || [])].sort(compareAdminStoreProducts);
  const rows = [];
  const products = catalogProducts.map((product) => buildAdminStoreEditableProduct(product, overrides, env));
  const productCount = catalogProducts.length;
  let variantRowCount = 0;

  for (const product of catalogProducts) {
    const productId = String(product.id || '').trim();
    const effectiveProduct = effectiveCatalog.productById.get(productId) || {};
    const variants = Array.isArray(product.variants) ? product.variants : [];
    variantRowCount += variants.length;
    rows.push(buildAdminStoreProductRow({
      product,
      effectiveProduct,
      overrides,
      coordinator
    }));
  }

  const fulfillmentCounts = {};
  const statusCounts = {};
  for (const row of rows) {
    const fulfillmentType = row.fulfillmentType || 'physical';
    const status = row.status || 'active';
    fulfillmentCounts[fulfillmentType] = (fulfillmentCounts[fulfillmentType] || 0) + 1;
    statusCounts[status] = (statusCounts[status] || 0) + 1;
  }

  return {
    ok: true,
    products,
    rows,
    totals: {
      products: productCount,
      rows: rows.length,
      variants: variantRowCount,
      trackingInventory: rows.filter((row) => row.inventoryTracking).length,
      active: rows.filter((row) => row.status === 'active').length,
      withOverrides: rows.filter((row) => row.hasOverride).length
    },
    counts: {
      fulfillment: fulfillmentCounts,
      status: statusCounts
    },
    downloads: {
      files: downloads.files || [],
      totals: downloads.totals || null,
      updatedAt: downloads.updatedAt || null
    },
    catalog: {
      version: baseCatalog.version,
      source: baseCatalog.source,
      sourceHash: baseCatalog.sourceHash,
      shippingPresets: Object.keys(baseCatalog.shipping?.presets || {})
    },
    availability: {
      status: coordinator.status,
      updatedAt: coordinator.updatedAt
    },
    overridesUpdatedAt: overrides.updatedAt || null,
    updatedAt: new Date().toISOString()
  };
}

async function handleAdminStoreProducts(request, env) {
  const auth = await requireAdminSession(request, env, 'fulfillment:manage', { accessScope: STORE_ADMIN_SCOPE });
  if (!auth.ok) return auth.response;

  const snapshot = await buildAdminStoreProductsSnapshot(env);
  return privateJsonResponse({
    scope: STORE_ADMIN_SCOPE,
    products: snapshot.products,
    rows: snapshot.rows,
    totals: snapshot.totals,
    counts: snapshot.counts,
    downloads: snapshot.downloads,
    catalog: snapshot.catalog,
    availability: snapshot.availability,
    overridesUpdatedAt: snapshot.overridesUpdatedAt,
    updatedAt: snapshot.updatedAt,
    writeBudget: adminReadBudget({
      kvListExpected: 0,
      workersRequestsExpected: hasStoreInventoryCoordinator(env) ? 1 : 0
    })
  }, 200, env);
}

async function handleAdminStoreDeploymentStatus(request, env) {
  const auth = await requireAdminSession(request, env, 'store:read', { accessScope: STORE_ADMIN_SCOPE });
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  if (isLocalAdminRepoWritesEnabled(env)) {
    const expectedHash = String(url.searchParams.get('sourceHash') || '');
    if (!/^[a-f0-9]{64}$/.test(expectedHash)) {
      return privateJsonResponse({ success: false, error: 'A valid catalog source hash is required.' }, 400, env);
    }
    const sourceHash = normalizeStoreCatalogSnapshot(getStoreCatalogSnapshot(env)).sourceHash;
    const ready = sourceHash === expectedHash;
    return privateJsonResponse({
      success: true,
      deployment: { mode: 'local', sourceHash, status: ready ? 'completed' : 'in_progress', conclusion: ready ? 'success' : null },
      writeBudget: adminReadBudget({ kvListExpected: 0 })
    }, 200, env);
  }
  const result = await getGitHubWorkflowRun(env, {
    commitSha: url.searchParams.get('commitSha') || '',
    runId: url.searchParams.get('runId') || '',
    requestedAt: url.searchParams.get('requestedAt') || '',
    workflow: url.searchParams.get('workflow') || env.GITHUB_WORKFLOW || 'deploy.yml'
  });
  if (!result.ok) {
    return privateJsonResponse({
      success: false,
      error: result.error || 'Unable to read deployment status.',
      code: result.code || 'github_workflow_status_failed',
      writeBudget: adminReadBudget({ kvListExpected: 0 })
    }, result.status || 502, env);
  }

  return privateJsonResponse({
    success: true,
    deployment: result.run,
    writeBudget: adminReadBudget({ kvListExpected: 0 })
  }, 200, env);
}

const ADMIN_STORE_STATE_ABBREVIATIONS = {
  alabama: 'AL',
  alaska: 'AK',
  arizona: 'AZ',
  arkansas: 'AR',
  california: 'CA',
  colorado: 'CO',
  connecticut: 'CT',
  delaware: 'DE',
  florida: 'FL',
  georgia: 'GA',
  hawaii: 'HI',
  idaho: 'ID',
  illinois: 'IL',
  indiana: 'IN',
  iowa: 'IA',
  kansas: 'KS',
  kentucky: 'KY',
  louisiana: 'LA',
  maine: 'ME',
  maryland: 'MD',
  massachusetts: 'MA',
  michigan: 'MI',
  minnesota: 'MN',
  mississippi: 'MS',
  missouri: 'MO',
  montana: 'MT',
  nebraska: 'NE',
  nevada: 'NV',
  'new hampshire': 'NH',
  'new jersey': 'NJ',
  'new mexico': 'NM',
  'new york': 'NY',
  'north carolina': 'NC',
  'north dakota': 'ND',
  ohio: 'OH',
  oklahoma: 'OK',
  oregon: 'OR',
  pennsylvania: 'PA',
  'rhode island': 'RI',
  'south carolina': 'SC',
  'south dakota': 'SD',
  tennessee: 'TN',
  texas: 'TX',
  utah: 'UT',
  vermont: 'VT',
  virginia: 'VA',
  washington: 'WA',
  'west virginia': 'WV',
  wisconsin: 'WI',
  wyoming: 'WY',
  'district of columbia': 'DC'
};

function compactAdminStoreStreetName(value = '') {
  return String(value || '')
    .replace(/\bAvenue\b/gi, 'Ave')
    .replace(/\bStreet\b/gi, 'St')
    .replace(/\bRoad\b/gi, 'Rd')
    .replace(/\bBoulevard\b/gi, 'Blvd')
    .replace(/\bDrive\b/gi, 'Dr')
    .replace(/\bLane\b/gi, 'Ln')
    .replace(/\bCourt\b/gi, 'Ct')
    .replace(/\bNortheast\b/gi, 'NE')
    .replace(/\bNorthwest\b/gi, 'NW')
    .replace(/\bSoutheast\b/gi, 'SE')
    .replace(/\bSouthwest\b/gi, 'SW')
    .replace(/\bNorth\b/gi, 'N')
    .replace(/\bSouth\b/gi, 'S')
    .replace(/\bEast\b/gi, 'E')
    .replace(/\bWest\b/gi, 'W')
    .replace(/\s+/g, ' ')
    .trim();
}

function compactAdminStoreState(value = '') {
  const raw = String(value || '').replace(/\./g, '').trim();
  if (/^[A-Za-z]{2}$/.test(raw)) return raw.toUpperCase();
  return ADMIN_STORE_STATE_ABBREVIATIONS[raw.toLowerCase()] || raw;
}

function compactAdminStorePostalCode(value = '') {
  return String(value || '').trim().match(/\b\d{5}(?:-\d{4})?\b/)?.[0] || String(value || '').trim();
}

function formatAdminStoreCompactAddress({ houseNumber = '', road = '', city = '', state = '', postcode = '' } = {}) {
  const streetName = compactAdminStoreStreetName(road);
  const street = [String(houseNumber || '').trim(), streetName].filter(Boolean).join(' ').trim();
  const region = compactAdminStoreState(state);
  const postal = compactAdminStorePostalCode(postcode);
  const locality = String(city || '').trim();
  const cityRegion = [locality, region].filter(Boolean).join(', ');
  const secondLine = [cityRegion, postal].filter(Boolean).join(' ').trim();
  return [street, secondLine].filter(Boolean).join('\n').trim();
}

function formatAdminStoreCompactAddressFromDisplayName(value = '') {
  const raw = String(value || '').trim();
  if (raw.includes('\n')) return '';
  const compactMatch = raw.match(/^(.+?\d[^,]*),\s*([^,]+),\s*([A-Za-z]{2})(?:\s+(\d{5}(?:-\d{4})?))?$/);
  if (compactMatch) {
    return formatAdminStoreCompactAddress({
      road: compactMatch[1],
      city: compactMatch[2],
      state: compactMatch[3],
      postcode: compactMatch[4] || ''
    });
  }
  const parts = raw.split(',').map((part) => part.trim()).filter(Boolean);
  const houseIndex = parts.findIndex((part) => /^\d+[A-Za-z]?$/.test(part) || /^\d+\s+/.test(part));
  if (houseIndex < 0) return '';
  const houseNumber = parts[houseIndex].match(/^\d+[A-Za-z]?/)?.[0] || '';
  const road = parts[houseIndex].replace(/^\d+[A-Za-z]?\s*/, '').trim() || parts[houseIndex + 1] || '';
  const stateIndex = parts.findIndex((part) => Boolean(compactAdminStoreState(part).match(/^[A-Z]{2}$/)));
  const statePostalIndex = parts.findIndex((part) => /^[A-Za-z]{2}\s+\d{5}(?:-\d{4})?$/.test(part));
  const postcodeIndex = parts.findIndex((part) => /\b\d{5}(?:-\d{4})?\b/.test(part));
  const cityCandidates = parts
    .slice(
      Math.min(houseIndex + 2, parts.length),
      stateIndex >= 0 ? stateIndex : statePostalIndex >= 0 ? statePostalIndex : postcodeIndex >= 0 ? postcodeIndex : parts.length
    )
    .filter((part) => !/\bcounty\b/i.test(part));
  const statePostal = statePostalIndex >= 0 ? parts[statePostalIndex].split(/\s+/) : [];
  return formatAdminStoreCompactAddress({
    houseNumber,
    road,
    city: cityCandidates[cityCandidates.length - 1] || '',
    state: stateIndex >= 0 ? parts[stateIndex] : statePostal[0] || '',
    postcode: postcodeIndex >= 0 ? parts[postcodeIndex] : statePostal[1] || ''
  });
}

function compactAdminStoreEventAddress(value = '') {
  const raw = String(value || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (!raw) return '';
  return formatAdminStoreCompactAddressFromDisplayName(raw) || raw;
}

function formatNominatimAddressResult(result = {}) {
  const address = result?.address && typeof result.address === 'object' ? result.address : {};
  return formatAdminStoreCompactAddress({
    houseNumber: address.house_number || address.housenumber || '',
    road: address.road || address.pedestrian || address.footway || address.street || '',
    city: address.city || address.town || address.village || address.municipality || '',
    state: address.state || '',
    postcode: address.postcode || ''
  }) || formatAdminStoreCompactAddressFromDisplayName(result?.display_name || '');
}

function formatPhotonAddressFeature(feature = {}) {
  const props = feature?.properties && typeof feature.properties === 'object' ? feature.properties : {};
  return formatAdminStoreCompactAddress({
    houseNumber: props.housenumber,
    road: props.street,
    city: props.city || props.locality,
    state: props.state,
    postcode: props.postcode
  });
}

function normalizeAdminStoreAddressLookupQuery(query = '') {
  return String(query || '').replace(/\s+/g, ' ').trim();
}

async function getAdminStoreAddressLookupCacheKey(query = '') {
  const normalized = normalizeAdminStoreAddressLookupQuery(query).toLowerCase();
  if (!normalized) return '';
  return `${STORE_EVENT_ADDRESS_LOOKUP_CACHE_PREFIX}${await sha256HexString(normalized)}`;
}

async function lookupAdminStoreEventAddress(query, env) {
  const cacheKey = env?.STORE_STATE ? await getAdminStoreAddressLookupCacheKey(query) : '';
  if (cacheKey) {
    const cached = await env.STORE_STATE.get(cacheKey, { type: 'json' }).catch(() => null);
    if (cached?.address) {
      const cachedAddress = String(cached.address || '').trim();
      return {
        ok: true,
        address: formatAdminStoreCompactAddressFromDisplayName(cachedAddress) || cachedAddress,
        source: String(cached.source || 'cache').trim() || 'cache',
        latitude: String(cached.latitude || '').trim(),
        longitude: String(cached.longitude || '').trim(),
        cached: true
      };
    }
  }
  const siteHost = (() => {
    try {
      return new URL(String(env?.SITE_BASE || 'https://shop.dustwave.xyz')).hostname;
    } catch {
      return 'shop.dustwave.xyz';
    }
  })();
  const headers = {
    Accept: 'application/json',
    Referer: getSiteOrigin(env) || 'https://shop.dustwave.xyz',
    'User-Agent': `DustWaveStore/1.0 (${siteHost})`
  };
  try {
    const nominatimUrl = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&addressdetails=1&q=${encodeURIComponent(query)}`;
    const response = await fetch(nominatimUrl, { headers });
    const results = await response.json().catch(() => []);
    const first = Array.isArray(results) ? results[0] : null;
    const address = formatNominatimAddressResult(first);
    if (response.ok && address) {
      const result = {
        ok: true,
        address,
        source: 'nominatim',
        latitude: String(first?.lat || '').trim(),
        longitude: String(first?.lon || '').trim()
      };
      if (cacheKey) {
        await env.STORE_STATE.put(cacheKey, JSON.stringify({
          address: result.address,
          source: result.source,
          latitude: result.latitude,
          longitude: result.longitude,
          cachedAt: new Date().toISOString()
        }), { expirationTtl: STORE_EVENT_ADDRESS_LOOKUP_CACHE_TTL_SECONDS }).catch(() => {});
      }
      return result;
    }
  } catch (error) {
    console.warn('Store event address lookup failed with Nominatim:', error?.message || error);
  }

  const photonUrl = `https://photon.komoot.io/api/?limit=1&q=${encodeURIComponent(query)}`;
  const response = await fetch(photonUrl, { headers: { Accept: 'application/json' } });
  const data = await response.json().catch(() => ({}));
  const feature = Array.isArray(data?.features) ? data.features[0] : null;
  const address = formatPhotonAddressFeature(feature);
  if (!response.ok || !address) {
    return { ok: false, error: 'No matching address found.' };
  }
  const coordinates = Array.isArray(feature?.geometry?.coordinates) ? feature.geometry.coordinates : [];
  const result = {
    ok: true,
    address,
    source: 'photon',
    latitude: coordinates[1] !== undefined ? String(coordinates[1]) : '',
    longitude: coordinates[0] !== undefined ? String(coordinates[0]) : ''
  };
  if (cacheKey) {
    await env.STORE_STATE.put(cacheKey, JSON.stringify({
      address: result.address,
      source: result.source,
      latitude: result.latitude,
      longitude: result.longitude,
      cachedAt: new Date().toISOString()
    }), { expirationTtl: STORE_EVENT_ADDRESS_LOOKUP_CACHE_TTL_SECONDS }).catch(() => {});
  }
  return result;
}

async function handleAdminStoreProductAddressLookup(request, env) {
  const auth = await requireAdminSession(request, env, 'fulfillment:manage', { accessScope: STORE_ADMIN_SCOPE });
  if (!auth.ok) return auth.response;

  const query = normalizeAdminStoreAddressLookupQuery(new URL(request.url).searchParams.get('q') || '');
  if (query.length < 3) {
    return privateJsonResponse({ error: 'Enter at least 3 characters to find an address.' }, 400, env);
  }
  if (query.length > 240) {
    return privateJsonResponse({ error: 'Address search must be 240 characters or fewer.' }, 400, env);
  }
  const result = await lookupAdminStoreEventAddress(query, env);
  if (!result.ok) return privateJsonResponse({ error: result.error || 'No matching address found.' }, 404, env);
  return privateJsonResponse({
    ok: true,
    query,
    address: result.address,
    source: result.source,
    latitude: result.latitude,
    longitude: result.longitude,
    cached: result.cached === true
  }, 200, env);
}

function buildAdminStoreCouponProductChoices(env) {
  const catalog = normalizeStoreCatalogSnapshot(getStoreCatalogSnapshot(env));
  return (catalog.products || [])
    .filter((product) => String(product?.id || '').trim())
    .sort(compareAdminStoreProducts)
    .map((product) => ({
      productId: String(product.id || '').trim(),
      name: String(product.name || product.id || '').trim(),
      status: String(product.status || 'active').trim() || 'active',
      fulfillmentType: String(product.fulfillment_type || product.type || 'physical').trim() || 'physical',
      collection: String(product.collection || product.event || '').trim(),
      category: String(product.category || '').trim()
    }));
}

async function handleAdminStoreCoupons(request, env) {
  const auth = await requireAdminSession(request, env, 'fulfillment:manage', { accessScope: STORE_ADMIN_SCOPE });
  if (!auth.ok) return auth.response;

  const loaded = await loadStoreCoupons(env);
  if (!loaded.ok) {
    return privateJsonResponse({
      error: loaded.error || 'Coupon storage unavailable.',
      writeBudget: adminReadBudget({ kvListExpected: 0 })
    }, loaded.status || 503, env);
  }

  return privateJsonResponse({
    scope: STORE_ADMIN_SCOPE,
    coupons: loaded.coupons,
    products: buildAdminStoreCouponProductChoices(env),
    totals: {
      coupons: loaded.coupons.length,
      active: loaded.coupons.filter((coupon) => coupon.status === 'active').length,
      draft: loaded.coupons.filter((coupon) => coupon.status === 'draft').length
    },
    updatedAt: loaded.updatedAt || '',
    writeBudget: adminReadBudget({ kvListExpected: 0 })
  }, 200, env);
}

async function handleAdminStoreCouponSave(request, env) {
  const parsedBody = await parseJsonRequestBody(request, env, {
    maxBytes: MAX_STANDARD_JSON_BODY_BYTES,
    privateResponse: true,
    emptyValue: {}
  });
  if (!parsedBody.ok) return parsedBody.response;

  const auth = await requireAdminSession(request, env, 'fulfillment:manage', {
    accessScope: STORE_ADMIN_SCOPE,
    requireCsrf: true
  });
  if (!auth.ok) return auth.response;

  const loaded = await loadStoreCoupons(env);
  if (!loaded.ok) {
    return privateJsonResponse({
      error: loaded.error || 'Coupon storage unavailable.',
      writeBudget: adminWriteBudget({ readOnly: false, kvWritesExpected: 0 })
    }, loaded.status || 503, env);
  }

  const incoming = parsedBody.body?.coupon || parsedBody.body || {};
  const originalCode = String(parsedBody.body?.originalCode || parsedBody.body?.original_code || '').trim();
  const upserted = upsertStoreCoupon(loaded.coupons, incoming, { originalCode });
  if (!upserted.ok) {
    return privateJsonResponse({
      error: upserted.error || 'Coupon is invalid.',
      errors: upserted.errors || [upserted.error || 'Coupon is invalid.'],
      writeBudget: adminWriteBudget({ readOnly: false, kvWritesExpected: 0 })
    }, upserted.status || 422, env);
  }

  const saved = await saveStoreCoupons(env, upserted.coupons);
  if (!saved.ok) {
    return privateJsonResponse({
      error: saved.error || 'Coupon could not be saved.',
      errors: saved.errors || [],
      writeBudget: adminWriteBudget({ readOnly: false, kvWritesExpected: 0 })
    }, saved.status || 422, env);
  }

  const auditKey = await recordAdminAuditEvent(env, {
    action: upserted.existing ? 'store_coupon:update' : 'store_coupon:create',
    adminEmail: auth.user.email,
    adminRole: auth.user.role,
    couponCode: upserted.coupon.code,
    before: upserted.existing,
    after: upserted.coupon
  });

  return privateJsonResponse({
    success: true,
    coupon: upserted.coupon,
    coupons: saved.coupons,
    products: buildAdminStoreCouponProductChoices(env),
    updatedAt: saved.updatedAt,
    auditKey,
    writeBudget: adminWriteBudget({ readOnly: false, kvWritesExpected: auditKey ? 2 : 1 })
  }, 200, env);
}

async function handleAdminStoreCouponDelete(request, env) {
  const parsedBody = await parseJsonRequestBody(request, env, {
    maxBytes: MAX_STANDARD_JSON_BODY_BYTES,
    privateResponse: true,
    emptyValue: {}
  });
  if (!parsedBody.ok) return parsedBody.response;

  const auth = await requireAdminSession(request, env, 'fulfillment:manage', {
    accessScope: STORE_ADMIN_SCOPE,
    requireCsrf: true
  });
  if (!auth.ok) return auth.response;

  const loaded = await loadStoreCoupons(env);
  if (!loaded.ok) {
    return privateJsonResponse({
      error: loaded.error || 'Coupon storage unavailable.',
      writeBudget: adminWriteBudget({ readOnly: false, kvWritesExpected: 0 })
    }, loaded.status || 503, env);
  }

  const requestedCode = String(parsedBody.body?.code || parsedBody.body?.id || '').trim().toUpperCase();
  const existing = loaded.coupons.find((coupon) => coupon.code === requestedCode || coupon.id === requestedCode.toLowerCase());
  if (!existing) {
    return privateJsonResponse({
      error: 'Coupon code was not found.',
      writeBudget: adminWriteBudget({ readOnly: false, kvWritesExpected: 0 })
    }, 404, env);
  }

  const saved = await saveStoreCoupons(env, loaded.coupons.filter((coupon) => coupon.code !== existing.code));
  if (!saved.ok) {
    return privateJsonResponse({
      error: saved.error || 'Coupon could not be deleted.',
      writeBudget: adminWriteBudget({ readOnly: false, kvWritesExpected: 0 })
    }, saved.status || 422, env);
  }

  const auditKey = await recordAdminAuditEvent(env, {
    action: 'store_coupon:delete',
    adminEmail: auth.user.email,
    adminRole: auth.user.role,
    couponCode: existing.code,
    before: existing
  });

  return privateJsonResponse({
    success: true,
    deleted: existing.code,
    coupons: saved.coupons,
    products: buildAdminStoreCouponProductChoices(env),
    updatedAt: saved.updatedAt,
    auditKey,
    writeBudget: adminWriteBudget({ readOnly: false, kvWritesExpected: auditKey ? 2 : 1 })
  }, 200, env);
}

async function handleAdminStoreProductMedia(request, env) {
  const auth = await requireAdminSession(request, env, 'store:read', { accessScope: STORE_ADMIN_SCOPE });
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const productId = String(url.searchParams.get('productId') || '').trim();
  const requestedType = String(url.searchParams.get('type') || 'all').trim().toLowerCase();
  const requestedScope = String(url.searchParams.get('scope') || 'all').trim().toLowerCase();
  if (!['all', 'image', 'video', 'audio'].includes(requestedType)) {
    return privateJsonResponse({ error: 'Media type must be all, image, video, or audio.' }, 400, env);
  }
  if (!['all', 'product', 'default', 'add_on'].includes(requestedScope)) {
    return privateJsonResponse({ error: 'Media scope must be all, product, default, or add_on.' }, 400, env);
  }
  const search = String(url.searchParams.get('search') || '').trim().toLowerCase().slice(0, 100);
  const sort = String(url.searchParams.get('sort') || 'recent').trim().toLowerCase() === 'name' ? 'name' : 'recent';
  const placement = String(url.searchParams.get('placement') || 'product_detail').trim().toLowerCase();
  const placementBudget = mediaPlacementBudget(placement);
  const manifestFile = await readAdminRepoTextFile(env, MEDIA_MANIFEST_PATH);
  const manifest = (() => {
    if (!manifestFile.ok) return normalizeMediaManifest({});
    try { return normalizeMediaManifest(JSON.parse(manifestFile.content || '{}')); } catch { return normalizeMediaManifest({}); }
  })();
  const directories = [
    'assets/images', 'assets/images/products', 'assets/images/add-ons', 'assets/images/defaults',
    'assets/videos', 'assets/videos/products', 'assets/videos/add-ons', 'assets/videos/defaults',
    'assets/audio', 'assets/audio/products', 'assets/audio/add-ons', 'assets/audio/defaults'
  ];
  const listings = await Promise.all(directories.map((directory) => listAdminRepoDirectory(env, directory, { quiet: true })));
  const listedFiles = new Map();
  for (const listing of listings) {
    if (!listing.ok) continue;
    for (const entry of listing.entries || []) {
      if (entry.type !== 'file') continue;
      listedFiles.set(String(entry.path || '').replace(/^\/+/, ''), String(entry.sha || ''));
    }
  }
  const manifestAssets = new Map((manifest.assets || []).map((asset) => [String(asset.path || ''), asset]));
  const knownPaths = new Set([
    ...listedFiles.keys(),
    ...manifestAssets.keys(),
    ...(manifest.assets || []).flatMap((asset) => (asset.derivatives || []).map((item) => String(item.path || '')))
  ].filter(Boolean));
  const referencedMedia = collectAdminStoreProductMedia(env, productId);
  const referencedByPath = new Map(referencedMedia.map((item) => [String(item.path || '').replace(/^\/+/, ''), item]));
  const sourcePaths = new Set([
    ...manifestAssets.keys(),
    ...Array.from(listedFiles.keys()).filter((pathValue) => classifyMediaPath(pathValue, knownPaths)?.role === 'source')
  ]);
  let media = Array.from(sourcePaths).map((githubPath) => {
    const classified = classifyMediaPath(githubPath, knownPaths);
    if (!classified || classified.role !== 'source') return null;
    const metadata = manifestAssets.get(githubPath) || {};
    const reference = referencedByPath.get(githubPath) || {};
    const warnings = Array.isArray(metadata.warnings) ? [...metadata.warnings] : [];
    if (classified.type === 'image' && Number(metadata.bytes || 0) > placementBudget.maxBytes) {
      warnings.push('placement_over_budget');
    }
    return {
      name: String(metadata.name || githubPath.split('/').pop() || ''),
      label: String(reference.label || metadata.label || mediaPathLabel(githubPath)),
      path: `/${githubPath}`,
      githubPath,
      contentSha: listedFiles.get(githubPath) || '',
      scope: classified.scope,
      type: classified.type,
      role: 'source',
      productId: String(reference.productId || ''),
      currentProduct: reference.currentProduct === true,
      bytes: Number(metadata.bytes || 0) || null,
      width: Number(metadata.width || 0) || null,
      height: Number(metadata.height || 0) || null,
      durationMs: Number(metadata.durationMs || 0) || null,
      optimizationStatus: String(metadata.optimizationStatus || 'pending_manifest'),
      derivatives: Array.isArray(metadata.derivatives) ? metadata.derivatives : [],
      missingDerivatives: Array.isArray(metadata.missingDerivatives) ? metadata.missingDerivatives : [],
      skippedDerivatives: Array.isArray(metadata.skippedDerivatives) ? metadata.skippedDerivatives : [],
      warnings: Array.from(new Set(warnings)),
      references: Array.isArray(metadata.references) ? metadata.references : [],
      recentKey: String(githubPath).match(/-(\d{8}-\d{6})\.[a-z0-9]+$/i)?.[1] || ''
    };
  }).filter(Boolean);
  if (!media.length) {
    media = referencedMedia.map((item) => ({
      ...item,
      githubPath: String(item.path || '').replace(/^\/+/, ''),
      type: 'image',
      scope: 'product',
      role: 'source',
      optimizationStatus: 'manifest_unavailable',
      derivatives: [],
      missingDerivatives: [],
      warnings: [],
      references: []
    }));
  }
  media = media.filter((item) => (
    (requestedType === 'all' || item.type === requestedType) &&
    (requestedScope === 'all' || item.scope === requestedScope) &&
    (!search || `${item.label} ${item.name} ${item.githubPath}`.toLowerCase().includes(search))
  ));
  media.sort((a, b) => {
    if (a.currentProduct !== b.currentProduct) return a.currentProduct ? -1 : 1;
    if (sort === 'name') return a.label.localeCompare(b.label) || a.githubPath.localeCompare(b.githubPath);
    return String(b.recentKey || '').localeCompare(String(a.recentKey || '')) || a.label.localeCompare(b.label);
  });
  const brokenReferences = [
    ...(manifest.brokenReferences || []).map((item) => ({
      path: String(item.publicPath || `/${item.path || ''}`),
      githubPath: String(item.path || '').replace(/^\/+/, ''),
      reason: 'missing_file',
      references: Array.isArray(item.references) ? item.references : []
    })),
    ...referencedMedia
    .map((item) => String(item.path || '').replace(/^\/+/, ''))
    .filter((githubPath) => !knownPaths.has(githubPath))
    .map((githubPath) => ({ path: `/${githubPath}`, githubPath, reason: 'missing_file', references: [] }))
  ].filter((item, index, rows) => item.githubPath && rows.findIndex((candidate) => candidate.githubPath === item.githubPath) === index);
  return privateJsonResponse({
    scope: STORE_ADMIN_SCOPE,
    productId,
    media,
    images: media.filter((item) => item.type === 'image'),
    filters: { type: requestedType, scope: requestedScope, search, sort, placement },
    placementBudget,
    manifest: { version: manifest.version, available: (manifest.assets || []).length > 0 },
    brokenReferences,
    totals: {
      media: media.length,
      images: media.filter((item) => item.type === 'image').length,
      videos: media.filter((item) => item.type === 'video').length,
      audio: media.filter((item) => item.type === 'audio').length,
      brokenReferences: brokenReferences.length
    },
    writeBudget: adminReadBudget({ kvListExpected: 0 })
  }, 200, env);
}

async function handleAdminStoreProductMediaOptimize(request, env) {
  const parsedBody = await parseJsonRequestBody(request, env, {
    maxBytes: MAX_STANDARD_JSON_BODY_BYTES,
    privateResponse: true,
    emptyValue: {}
  });
  if (!parsedBody.ok) return parsedBody.response;
  const scope = String(parsedBody.body?.scope || 'changed').trim().toLowerCase();
  if (!['changed', 'all'].includes(scope)) {
    return privateJsonResponse({ error: 'Optimization scope must be changed or all.' }, 400, env);
  }
  const auth = await requireAdminSession(request, env, scope === 'all' ? 'settings:publish' : 'fulfillment:manage', {
    requireCsrf: true,
    ...(scope === 'changed' ? { accessScope: STORE_ADMIN_SCOPE } : {})
  });
  if (!auth.ok) return auth.response;
  if (scope === 'all' && auth.user.role !== 'super_admin') {
    return privateJsonResponse({ error: 'Only super admins can request a full media optimization run.' }, 403, env);
  }
  const optimization = await triggerAdminMediaOptimization(env, { scope });
  if (!optimization.triggered && adminRepoMode(env) !== 'local') {
    return privateJsonResponse({ error: optimization.reason || 'Unable to dispatch media optimization.', optimization }, 502, env);
  }
  const auditKey = await recordAdminAuditEvent(env, {
    action: 'store_media:optimize',
    adminEmail: auth.user.email,
    adminRole: auth.user.role,
    scope
  });
  return privateJsonResponse({
    success: true,
    optimization,
    auditKey,
    writeBudget: adminWriteBudget({ readOnly: false, kvWritesExpected: auditKey ? 1 : 0 })
  }, 202, env);
}

async function handleAdminStoreProductPreview(request, env) {
  const parsedBody = await parseJsonRequestBody(request, env, {
    maxBytes: MAX_STANDARD_JSON_BODY_BYTES,
    privateResponse: true,
    emptyValue: {}
  });
  if (!parsedBody.ok) return parsedBody.response;

  const auth = await requireAdminSession(request, env, 'fulfillment:manage', {
    accessScope: STORE_ADMIN_SCOPE,
    requireCsrf: true
  });
  if (!auth.ok) return auth.response;

  const normalized = normalizeAdminStoreProductPublishBody(parsedBody.body || {}, env, {
    intent: 'preview',
    requireChanges: false
  });
  if (!normalized.ok) {
    return privateJsonResponse({
      success: false,
      errors: normalized.errors || ['Invalid Store product preview.'],
      writeBudget: adminReadBudget({ kvListExpected: 0 })
    }, normalized.status || 422, env);
  }

  const previewProduct = buildAdminStoreProductPreviewProduct(normalized.product, parsedBody.body || {});
  return privateJsonResponse({
    success: true,
    scope: STORE_ADMIN_SCOPE,
    productId: String(previewProduct.id || normalized.product.id || ''),
    preview: {
      html: buildAdminStoreProductPreviewHtml(previewProduct, env),
      generatedAt: new Date().toISOString()
    },
    writeBudget: adminReadBudget({ kvListExpected: 0 })
  }, 200, env);
}

async function handleAdminStoreProductPublish(request, env) {
  const parsedBody = await parseJsonRequestBody(request, env, {
    maxBytes: MAX_STANDARD_JSON_BODY_BYTES,
    privateResponse: true,
    emptyValue: {}
  });
  if (!parsedBody.ok) return parsedBody.response;

  const auth = await requireAdminSession(request, env, 'fulfillment:manage', {
    accessScope: STORE_ADMIN_SCOPE,
    requireCsrf: true
  });
  if (!auth.ok) return auth.response;

  const normalized = normalizeAdminStoreProductPublishBody(parsedBody.body || {}, env, {
    requireChanges: parsedBody.body?.prepareMedia !== true
  });
  if (!normalized.ok) {
    return privateJsonResponse({
      success: false,
      errors: normalized.errors || ['Invalid Store product edit.'],
      writeBudget: adminWriteBudget({ readOnly: false, kvWritesExpected: 0, kvListExpected: 0 })
    }, normalized.status || 422, env);
  }

  let existing = null;
  if (!normalized.createProduct) {
    existing = await readAdminRepoTextFile(env, normalized.sourcePath);
    if (!existing.ok) {
      return privateJsonResponse({
        error: existing.error || 'Unable to load product Markdown from repository',
        code: existing.code || 'repo_load_failed'
      }, existing.status || 502, env);
    }
  }

  const nextMarkdown = normalized.createProduct
    ? buildAdminStoreNewProductMarkdown(normalized.product.id, normalized.patch)
    : applyAdminStoreProductPatchToMarkdown(existing.content, normalized.patch);
  if (!nextMarkdown.ok) {
    return privateJsonResponse({ error: nextMarkdown.error }, 422, env);
  }

  const contentChanged = normalized.createProduct || nextMarkdown.content !== existing.content;
  if (!contentChanged && parsedBody.body?.prepareMedia !== true) {
    return privateJsonResponse({
      success: true,
      published: false,
      productId: normalized.product.id,
      githubPath: normalized.sourcePath,
      message: 'No product changes to publish.',
      rebuild: { triggered: false, reason: 'No changes' },
      changedFields: normalized.patch.changedFields,
      writeBudget: adminWriteBudget({ readOnly: false, kvWritesExpected: 0, kvListExpected: 0 })
    }, 200, env);
  }

  const commitMessage = String(parsedBody.body?.message || '').trim()
    || `${normalized.createProduct ? 'Create' : 'Update'} Store product ${normalized.product.id}`;
  const committed = contentChanged ? await putAdminRepoTextFile(env, normalized.sourcePath, nextMarkdown.content, commitMessage, existing?.sha, {
    overwrite: !normalized.createProduct
  }) : { ok: true, commitSha: '', commitUrl: '' };
  if (!committed.ok) {
    return privateJsonResponse({
      error: committed.error || 'Unable to publish Store product',
      code: committed.code || 'repo_write_failed'
    }, committed.status || 502, env);
  }

  const rebuild = await triggerAdminRepoRebuild(env, `${normalized.createProduct ? 'admin-store-product-create' : 'admin-store-product-publish'}:${normalized.product.id}`, committed.commitSha);
  const auditKey = await recordAdminAuditEvent(env, {
    action: normalized.createProduct ? 'store_product:create' : 'store_product:publish',
    adminEmail: auth.user.email,
    adminRole: auth.user.role,
    productId: normalized.product.id,
    sku: normalized.product.sku || normalized.product.id,
    githubPath: normalized.sourcePath,
    commitSha: committed.commitSha,
    repositoryMode: adminRepoMode(env),
    changedFields: normalized.patch.changedFields,
    rebuildTriggered: rebuild.triggered === true
  });

  return privateJsonResponse({
    success: true,
    published: true,
    created: normalized.createProduct === true,
    productId: normalized.product.id,
    githubPath: normalized.sourcePath,
    commitSha: committed.commitSha,
    commitUrl: committed.commitUrl,
    repositoryMode: adminRepoMode(env),
    rebuild,
    deployment: adminRepoDeployment(env, rebuild, committed.commitSha),
    auditKey,
    changedFields: normalized.patch.changedFields,
    deployNotice: normalized.createProduct
      ? adminRepoDeployNotice(
        env,
        'Product created in GitHub and deploy started. Changes may take a few minutes to appear.',
        'Product created locally. Jekyll will rebuild in local dev.'
      )
      : adminRepoDeployNotice(
        env,
        'Publishing commits changes to GitHub and starts a deploy. Changes may take a few minutes to appear.',
        'Product saved locally. Jekyll will rebuild in local dev.'
      ),
    writeBudget: adminWriteBudget({ readOnly: false, kvWritesExpected: 1, kvListExpected: 0 })
  }, 200, env);
}

async function handleAdminStoreProductBulkPublish(request, env) {
  const parsedBody = await parseJsonRequestBody(request, env, {
    maxBytes: MAX_STANDARD_JSON_BODY_BYTES,
    privateResponse: true,
    emptyValue: {}
  });
  if (!parsedBody.ok) return parsedBody.response;

  const auth = await requireAdminSession(request, env, 'fulfillment:manage', {
    accessScope: STORE_ADMIN_SCOPE,
    requireCsrf: true
  });
  if (!auth.ok) return auth.response;

  const normalized = normalizeAdminStoreProductBulkPublishBody(parsedBody.body || {}, env);
  if (!normalized.ok) {
    return privateJsonResponse({
      success: false,
      errors: normalized.errors || ['Invalid Store product bulk edit.'],
      writeBudget: adminWriteBudget({ readOnly: false, kvWritesExpected: 0, kvListExpected: 0 })
    }, normalized.status || 422, env);
  }

  const results = [];
  const committedProducts = [];
  const pendingWrites = [];
  const commitMessage = String(parsedBody.body?.message || '').trim()
    || `Bulk update Store products (${normalized.targets.length})`;

  for (const target of normalized.targets) {
    const existing = await readAdminRepoTextFile(env, target.sourcePath);
    if (!existing.ok) {
      return privateJsonResponse({
        error: existing.error || `Unable to load ${target.sourcePath} from repository`,
        code: existing.code || 'repo_load_failed',
        productId: target.productId,
        results
      }, existing.status || 502, env);
    }

    const nextMarkdown = applyAdminStoreProductPatchToMarkdown(existing.content, normalized.patch);
    if (!nextMarkdown.ok) {
      return privateJsonResponse({
        error: nextMarkdown.error,
        productId: target.productId,
        results
      }, 422, env);
    }

    if (nextMarkdown.content === existing.content) {
      results.push({
        productId: target.productId,
        githubPath: target.sourcePath,
        published: false,
        reason: 'No changes'
      });
      continue;
    }

    const result = {
      productId: target.productId,
      githubPath: target.sourcePath,
      published: true
    };
    results.push(result);
    pendingWrites.push({
      result,
      path: target.sourcePath,
      content: nextMarkdown.content,
      expectedSha: existing.sha
    });
  }

  if (pendingWrites.length > 0) {
    const committed = await putAdminRepoTextFiles(env, pendingWrites, commitMessage, {
      overwrite: true
    });
    if (!committed.ok) {
      return privateJsonResponse({
        error: committed.error || 'Unable to publish Store product changes',
        code: committed.code || 'repo_write_failed',
        path: committed.path,
        results
      }, committed.status || 502, env);
    }

    for (const pending of pendingWrites) {
      pending.result.commitSha = committed.commitSha || '';
      pending.result.commitUrl = committed.commitUrl || '';
      committedProducts.push(pending.result);
    }
  }

  const rebuild = committedProducts.length > 0
    ? await triggerAdminRepoRebuild(env, `admin-store-products-bulk-publish:${committedProducts.length}`, committedProducts[0]?.commitSha)
    : { triggered: false, reason: 'No changes' };
  const auditKey = committedProducts.length > 0
    ? await recordAdminAuditEvent(env, {
      action: 'store_product:bulk_publish',
      adminEmail: auth.user.email,
      adminRole: auth.user.role,
      productIds: committedProducts.map((product) => product.productId),
      githubPaths: committedProducts.map((product) => product.githubPath),
      changedFields: normalized.patch.changedFields,
      repositoryMode: adminRepoMode(env),
      rebuildTriggered: rebuild.triggered === true
    })
    : null;

  return privateJsonResponse({
    success: true,
    published: committedProducts.length > 0,
    updated: committedProducts.length,
    skipped: results.length - committedProducts.length,
    productIds: normalized.targets.map((target) => target.productId),
    results,
    rebuild,
    deployment: adminRepoDeployment(env, rebuild, committedProducts[0]?.commitSha),
    auditKey,
    repositoryMode: adminRepoMode(env),
    changedFields: normalized.patch.changedFields,
    deployNotice: committedProducts.length > 0
      ? adminRepoDeployNotice(
        env,
        'Bulk product publish committed changes to GitHub and started a deploy. Changes may take a few minutes to appear.',
        'Bulk product edits saved locally. Jekyll will rebuild in local dev.'
      )
      : 'No product changes to publish.',
    writeBudget: adminWriteBudget({
      readOnly: false,
      kvWritesExpected: committedProducts.length > 0 ? 1 : 0,
      kvListExpected: 0
    })
  }, 200, env);
}

async function handleAdminStoreProductOrderPublish(request, env) {
  const parsedBody = await parseJsonRequestBody(request, env, {
    maxBytes: MAX_STANDARD_JSON_BODY_BYTES,
    privateResponse: true,
    emptyValue: {}
  });
  if (!parsedBody.ok) return parsedBody.response;

  const auth = await requireAdminSession(request, env, 'fulfillment:manage', {
    accessScope: STORE_ADMIN_SCOPE,
    requireCsrf: true
  });
  if (!auth.ok) return auth.response;

  const normalized = normalizeAdminStoreProductOrderBody(parsedBody.body || {}, env);
  if (!normalized.ok) {
    return privateJsonResponse({
      success: false,
      errors: normalized.errors || ['Invalid Store product order.'],
      writeBudget: adminWriteBudget({ readOnly: false, kvWritesExpected: 0, kvListExpected: 0 })
    }, normalized.status || 422, env);
  }

  const results = [];
  const committedProducts = [];
  const pendingWrites = [];
  const commitMessage = String(parsedBody.body?.message || '').trim()
    || 'Update Store product display order';

  for (const target of normalized.targets) {
    const existing = await readAdminRepoTextFile(env, target.sourcePath);
    if (!existing.ok) {
      return privateJsonResponse({
        error: existing.error || `Unable to load ${target.sourcePath} from repository`,
        code: existing.code || 'repo_load_failed',
        productId: target.productId,
        results
      }, existing.status || 502, env);
    }

    const nextMarkdown = applyAdminStoreProductPatchToMarkdown(existing.content, normalized.patchForTarget(target));
    if (!nextMarkdown.ok) {
      return privateJsonResponse({
        error: nextMarkdown.error,
        productId: target.productId,
        results
      }, 422, env);
    }

    if (nextMarkdown.content === existing.content) {
      results.push({
        productId: target.productId,
        githubPath: target.sourcePath,
        order: target.order,
        published: false,
        reason: 'No changes'
      });
      continue;
    }

    const result = {
      productId: target.productId,
      githubPath: target.sourcePath,
      order: target.order,
      published: true
    };
    results.push(result);
    pendingWrites.push({
      result,
      path: target.sourcePath,
      content: nextMarkdown.content,
      expectedSha: existing.sha
    });
  }

  if (pendingWrites.length > 0) {
    const committed = await putAdminRepoTextFiles(env, pendingWrites, commitMessage, {
      overwrite: true
    });
    if (!committed.ok) {
      return privateJsonResponse({
        error: committed.error || 'Unable to publish product order changes',
        code: committed.code || 'repo_write_failed',
        path: committed.path,
        results
      }, committed.status || 502, env);
    }

    for (const pending of pendingWrites) {
      pending.result.commitSha = committed.commitSha || '';
      pending.result.commitUrl = committed.commitUrl || '';
      committedProducts.push(pending.result);
    }
  }

  const rebuild = committedProducts.length > 0
    ? await triggerAdminRepoRebuild(env, `admin-store-products-order:${committedProducts.length}`, committedProducts[0]?.commitSha)
    : { triggered: false, reason: 'No changes' };
  const auditKey = committedProducts.length > 0
    ? await recordAdminAuditEvent(env, {
      action: 'store_product:order_publish',
      adminEmail: auth.user.email,
      adminRole: auth.user.role,
      productIds: normalized.targets.map((target) => target.productId),
      githubPaths: committedProducts.map((product) => product.githubPath),
      changedFields: ['order'],
      repositoryMode: adminRepoMode(env),
      rebuildTriggered: rebuild.triggered === true
    })
    : null;

  return privateJsonResponse({
    success: true,
    published: committedProducts.length > 0,
    updated: committedProducts.length,
    skipped: results.length - committedProducts.length,
    productIds: normalized.targets.map((target) => target.productId),
    order: normalized.targets.map((target) => ({
      productId: target.productId,
      order: target.order
    })),
    results,
    rebuild,
    deployment: adminRepoDeployment(env, rebuild, committedProducts[0]?.commitSha),
    auditKey,
    repositoryMode: adminRepoMode(env),
    changedFields: ['order'],
    deployNotice: committedProducts.length > 0
      ? adminRepoDeployNotice(
        env,
        'Product order saved in GitHub and deploy started. Changes may take a few minutes to appear.',
        'Product order saved locally. Jekyll will rebuild in local dev.'
      )
      : 'Product order already matches the saved order.',
    writeBudget: adminWriteBudget({
      readOnly: false,
      kvWritesExpected: committedProducts.length > 0 ? 1 : 0,
      kvListExpected: 0
    })
  }, 200, env);
}

async function buildAdminStoreInventorySnapshot(env) {
  const baseSnapshot = getStoreCatalogSnapshot(env);
  const overrides = await getStoreInventoryOverrides(env);
  const effectiveSnapshot = applyStoreInventoryOverridesToSnapshot(baseSnapshot, overrides);
  const baseCatalog = normalizeStoreCatalogSnapshot(baseSnapshot);
  const effectiveCatalog = normalizeStoreCatalogSnapshot(effectiveSnapshot);
  const coordinator = await readStoreInventoryCoordinatorSnapshot(
    env,
    buildStoreCatalogInventorySnapshotFromCatalog(effectiveSnapshot)
  );

  const rows = [];
  for (const product of baseCatalog.products || []) {
    if (product?.inventory_tracking !== true) continue;
    const productId = String(product.id || '').trim();
    const effectiveProduct = effectiveCatalog.productById.get(productId) || {};
    const variants = Array.isArray(product.variants) ? product.variants : [];
    if (variants.length > 0) {
      const effectiveVariants = new Map((Array.isArray(effectiveProduct.variants) ? effectiveProduct.variants : [])
        .map((variant) => [String(variant?.id || ''), variant]));
      for (const variant of variants) {
        rows.push(buildAdminStoreInventoryRow({
          product,
          variant,
          effectiveProduct,
          effectiveVariant: effectiveVariants.get(String(variant?.id || '')) || null,
          overrides,
          coordinator
        }));
      }
      continue;
    }

    rows.push(buildAdminStoreInventoryRow({
      product,
      effectiveProduct,
      overrides,
      coordinator
    }));
  }

  return {
    ok: true,
    rows,
    availability: {
      status: coordinator.status,
      updatedAt: coordinator.updatedAt
    },
    overridesUpdatedAt: overrides.updatedAt || null,
    updatedAt: new Date().toISOString(),
    scanned: 0,
    indexed: 0,
    listCalls: 0,
    truncated: false,
    cache: null,
    writeBudget: adminReadBudget({
      kvListExpected: 0,
      workersRequestsExpected: hasStoreInventoryCoordinator(env) ? 1 : 0
    })
  };
}

function sanitizeStoreInventoryMutationInteger(value, fieldName, { allowZero = true } = {}) {
  const parsed = Number(value);
  const minimum = allowZero ? 0 : 1;
  if (!Number.isFinite(parsed) || parsed < minimum || Math.floor(parsed) !== parsed) {
    throw new Error(`${fieldName} must be ${allowZero ? 'a non-negative' : 'a positive'} integer`);
  }
  return parsed;
}

function findStoreInventoryTarget(env, productId, variantId = '') {
  const catalog = normalizeStoreCatalogSnapshot(getStoreCatalogSnapshot(env));
  const product = catalog.productById.get(String(productId || '').trim());
  if (!product) throw new Error('Store product not found');
  if (product.inventory_tracking !== true) throw new Error('Store product does not track inventory');

  const variants = Array.isArray(product.variants) ? product.variants : [];
  if (variants.length > 0) {
    const variant = variants.find((entry) => String(entry?.id || '') === String(variantId || ''));
    if (!variant) throw new Error('A valid Store product variant is required');
    return {
      productId: String(product.id || ''),
      variantId: String(variant.id || ''),
      label: `${String(product.name || product.id)} (${String(variant.label || variant.id)})`
    };
  }

  return {
    productId: String(product.id || ''),
    variantId: '',
    label: String(product.name || product.id)
  };
}

function findStoreInventorySnapshotRow(snapshot = {}, productId = '', variantId = '') {
  return (snapshot.rows || []).find((row) => (
    row.productId === productId &&
    String(row.variantId || '') === String(variantId || '')
  )) || null;
}

async function mutateStoreInventoryOverride(env, mutation = {}) {
  if (!env?.STORE_STATE) {
    throw new Error('STORE_STATE KV not configured');
  }

  const action = String(mutation.action || '').trim().toLowerCase();
  if (!['set', 'restock', 'reset'].includes(action)) {
    throw new Error('Unsupported inventory action');
  }

  const target = findStoreInventoryTarget(env, mutation.productId, mutation.variantId);
  const beforeSnapshot = await buildAdminStoreInventorySnapshot(env);
  if (!beforeSnapshot.ok) throw new Error(beforeSnapshot.error || 'Store inventory unavailable');
  const before = findStoreInventorySnapshotRow(beforeSnapshot, target.productId, target.variantId);
  if (!before) throw new Error('Store inventory target not found');

  const currentInventory = before.inventory === null || before.inventory === undefined
    ? null
    : sanitizeStoreInventoryMutationInteger(before.inventory, 'Current inventory');
  const configuredInventory = before.configuredInventory === null || before.configuredInventory === undefined
    ? null
    : sanitizeStoreInventoryMutationInteger(before.configuredInventory, 'Configured inventory');
  let nextInventory = configuredInventory;

  if (action === 'set') {
    nextInventory = sanitizeStoreInventoryMutationInteger(mutation.inventory, 'Inventory');
  } else if (action === 'restock') {
    if (currentInventory === null) {
      throw new Error('Unlimited inventory cannot be restocked');
    }
    nextInventory = currentInventory + sanitizeStoreInventoryMutationInteger(mutation.quantity, 'Restock quantity', { allowZero: false });
  }

  const overrides = await getStoreInventoryOverrides(env);
  const nextOverrides = action === 'reset' || nextInventory === configuredInventory
    ? resetStoreOverrideInventory(overrides, target.productId, target.variantId)
    : setStoreOverrideInventory(overrides, target.productId, target.variantId, nextInventory);

  const persistResult = await persistStoreInventoryOverrides(env, nextOverrides);
  const afterSnapshot = await buildAdminStoreInventorySnapshot(env);
  if (!afterSnapshot.ok) throw new Error(afterSnapshot.error || 'Store inventory unavailable');
  const after = findStoreInventorySnapshotRow(afterSnapshot, target.productId, target.variantId);

  return {
    action,
    productId: target.productId,
    variantId: target.variantId,
    label: target.label,
    before: {
      configuredInventory: before.configuredInventory,
      inventory: before.inventory,
      overrideInventory: before.overrideInventory,
      claimed: before.claimed,
      reserved: before.reserved,
      available: before.available,
      hasOverride: Boolean(before.hasOverride)
    },
    after: {
      configuredInventory: after?.configuredInventory ?? null,
      inventory: after?.inventory ?? null,
      overrideInventory: after?.overrideInventory ?? null,
      claimed: after?.claimed ?? null,
      reserved: after?.reserved ?? null,
      available: after?.available ?? null,
      hasOverride: Boolean(after?.hasOverride)
    },
    storageWrite: persistResult.storageWrite,
    overridesUpdatedAt: afterSnapshot.overridesUpdatedAt || null
  };
}

async function handleAdminStoreInventory(request, env, ctx = null) {
  const auth = await requireAdminSession(request, env, 'fulfillment:manage', { accessScope: STORE_ADMIN_SCOPE });
  if (!auth.ok) return auth.response;

  const cached = await tryAdminStoreReadWorkersCache(request, env, ctx, auth, 'inventory');
  if (cached.response) return cached.response;
  const snapshot = await buildAdminStoreInventorySnapshot(env);
  if (!snapshot.ok) {
    return privateJsonResponse({ error: snapshot.error }, snapshot.status || 503, env);
  }

  return privateAdminStoreReadGatewayResponse(
    buildAdminStoreInventoryReadPayload(snapshot),
    auth,
    cached.metadata,
    env,
    { routeId: 'inventory', startedAt: cached.startedAt }
  );
}

async function handleAdminStoreInventoryMutation(request, env, ctx = null) {
  const parsedBody = await parseJsonRequestBody(request, env, {
    maxBytes: MAX_STANDARD_JSON_BODY_BYTES,
    privateResponse: true,
    emptyValue: {}
  });
  if (!parsedBody.ok) return parsedBody.response;

  const auth = await requireAdminSession(request, env, 'fulfillment:manage', {
    accessScope: STORE_ADMIN_SCOPE,
    requireCsrf: true
  });
  if (!auth.ok) return auth.response;

  try {
    const mutation = await mutateStoreInventoryOverride(env, parsedBody.body || {});
    const auditKey = await recordAdminAuditEvent(env, {
      action: 'store_inventory:manage',
      adminEmail: auth.user.email,
      adminRole: auth.user.role,
      productId: mutation.productId,
      variantId: mutation.variantId,
      inventoryAction: mutation.action,
      before: mutation.before,
      after: mutation.after
    });
    invalidateStoreReadCachesForMutation(env, ctx, 'inventory_override');

    return privateJsonResponse({
      success: true,
      mutation,
      auditKey,
      writeBudget: adminWriteBudget({
        readOnly: false,
        kvWritesExpected: mutation.storageWrite ? 2 : 1,
        kvListExpected: 0,
        workersRequestsExpected: hasStoreInventoryCoordinator(env) ? 2 : 0
      })
    }, 200, env);
  } catch (error) {
    return privateJsonResponse({
      error: error instanceof Error ? error.message : String(error || 'Store inventory mutation failed')
    }, 400, env);
  }
}

function storeRecoveryPlanId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(24)), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function normalizedStoreRecoveryPlanId(value) {
  const planId = String(value || '').trim().toLowerCase();
  return /^[a-f0-9]{48}$/.test(planId) ? planId : '';
}

function storeRecoveryInventoryPlanKey(planId) {
  const normalized = normalizedStoreRecoveryPlanId(planId);
  return normalized ? `${STORE_RECOVERY_INVENTORY_PLAN_PREFIX}${normalized}` : '';
}

async function buildStoreInventoryRecoveryState(env, ctx = null) {
  if (!env?.STORE_STATE || !hasStoreInventoryCoordinator(env)) {
    throw new Error('Store recovery inventory bindings are unavailable');
  }
  const catalogInventory = await buildStoreCatalogInventorySnapshot(env);
  const sold = await buildStoreInventorySoldCounts(env, { ctx });
  if (!sold.ok) throw new Error(sold.error || 'Store order inventory counts are unavailable');
  const expected = buildExpectedStoreRecoveryInventory(catalogInventory, sold.soldBySku);
  const current = await callStoreInventoryCoordinator(env, '/snapshot', { inventory: catalogInventory });
  const reconciliation = buildStoreInventoryRecoveryReconciliation(current, expected);
  const stripe = await compareStoreOrdersToStripePaymentIntents(sold.orders || [], {
    mode: 'required',
    expectedCredentialMode: getAppMode(env),
    secretKey: getStripeKey(env),
    maximumRequests: 50,
    requestTimeoutMs: 10000,
    concurrency: 4
  });
  const fingerprint = await storeRecoveryFingerprint({
    expectedInventory: expected.inventory,
    currentInventory: current.inventory || {},
    reservedCounts: current.reservedCounts || {},
    orderWatermark: sold.watermark || '',
    orphanedSoldSkus: expected.orphanedSoldSkus,
    overLimitSkus: expected.overLimitSkus,
    stripe
  });
  return { expected, reconciliation, stripe, fingerprint };
}

async function readStoreRecoveryInventoryPlan(env, planId) {
  const key = storeRecoveryInventoryPlanKey(planId);
  if (!key || !env?.STORE_STATE?.get) return null;
  const plan = await env.STORE_STATE.get(key, { type: 'json' });
  if (!plan || Date.parse(String(plan.expiresAt || '')) <= Date.now()) return null;
  return { key, plan };
}

function storeRecoveryPlanPublicResult(planId, plan, reconciliation, stripe) {
  return {
    planId,
    expiresAt: plan.expiresAt,
    requestedBy: plan.requestedBy,
    approved: Boolean(plan.approvedBy),
    approvedBy: plan.approvedBy || '',
    requiresSecondOperator: true,
    fingerprint: String(plan.fingerprint || '').slice(0, 16),
    reconciliation,
    stripe
  };
}

async function handleAdminStoreInventoryRecoveryReconciliation(request, env, body = {}, ctx = null) {
  const auth = await requireAdminSession(request, env, 'fulfillment:manage', {
    accessScope: STORE_ADMIN_SCOPE,
    requireCsrf: true
  });
  if (!auth.ok) return auth.response;
  if (auth.user.role !== 'super_admin') {
    return privateJsonResponse({ error: 'Super-admin access required' }, 403, env);
  }
  const action = String(body.action || 'plan').trim().toLowerCase();
  if (!['plan', 'approve', 'execute'].includes(action)) {
    return privateJsonResponse({ error: 'Unsupported recovery reconciliation action' }, 400, env);
  }

  try {
    const currentState = await buildStoreInventoryRecoveryState(env, ctx);
    if (action === 'plan') {
      const planId = storeRecoveryPlanId();
      const key = storeRecoveryInventoryPlanKey(planId);
      const now = new Date();
      const plan = {
        schemaVersion: 1,
        type: 'store_inventory_reconciliation',
        requestedBy: auth.user.email,
        requestedAt: now.toISOString(),
        expiresAt: new Date(now.getTime() + STORE_RECOVERY_INVENTORY_PLAN_TTL_SECONDS * 1000).toISOString(),
        fingerprint: currentState.fingerprint,
        expectedInventory: currentState.expected.inventory,
        approvedBy: '',
        approvedAt: ''
      };
      await env.STORE_STATE.put(key, JSON.stringify(plan), { expirationTtl: STORE_RECOVERY_INVENTORY_PLAN_TTL_SECONDS });
      const auditKey = await recordAdminAuditEvent(env, {
        action: 'store_recovery_inventory:plan',
        adminEmail: auth.user.email,
        adminRole: auth.user.role,
        planFingerprint: plan.fingerprint.slice(0, 16),
        reconciliation: currentState.reconciliation.totals,
        stripeComparison: {
          state: currentState.stripe.state,
          compared: currentState.stripe.compared,
          mismatches: currentState.stripe.mismatches
        }
      });
      return privateJsonResponse({
        success: true,
        action,
        ...storeRecoveryPlanPublicResult(planId, plan, currentState.reconciliation, currentState.stripe),
        auditKey,
        writeBudget: adminWriteBudget({
          readOnly: false,
          kvWritesExpected: 2,
          kvReadsExpected: 2,
          providerCallsExpected: currentState.stripe.compared
        })
      }, 200, env);
    }

    const planId = normalizedStoreRecoveryPlanId(body.planId);
    const loaded = await readStoreRecoveryInventoryPlan(env, planId);
    if (!loaded) return privateJsonResponse({ error: 'Recovery reconciliation plan not found or expired' }, 404, env);
    const { key, plan } = loaded;
    if (plan.fingerprint !== currentState.fingerprint) {
      return privateJsonResponse({ error: 'Recovery reconciliation plan is stale; create a new plan' }, 409, env);
    }

    if (action === 'approve') {
      if (String(plan.requestedBy || '').toLowerCase() === auth.user.email.toLowerCase()) {
        return privateJsonResponse({ error: 'A different super-admin must approve this recovery plan' }, 409, env);
      }
      const remainingTtl = Math.max(60, Math.ceil((Date.parse(plan.expiresAt) - Date.now()) / 1000));
      const approved = { ...plan, approvedBy: auth.user.email, approvedAt: new Date().toISOString() };
      await env.STORE_STATE.put(key, JSON.stringify(approved), { expirationTtl: remainingTtl });
      const auditKey = await recordAdminAuditEvent(env, {
        action: 'store_recovery_inventory:approve',
        adminEmail: auth.user.email,
        adminRole: auth.user.role,
        requestedBy: plan.requestedBy,
        planFingerprint: plan.fingerprint.slice(0, 16)
      });
      return privateJsonResponse({
        success: true,
        action,
        ...storeRecoveryPlanPublicResult(planId, approved, currentState.reconciliation, currentState.stripe),
        auditKey,
        writeBudget: adminWriteBudget({
          readOnly: false,
          kvWritesExpected: 2,
          kvReadsExpected: 3,
          providerCallsExpected: currentState.stripe.compared
        })
      }, 200, env);
    }

    if (String(plan.requestedBy || '').toLowerCase() !== auth.user.email.toLowerCase()) {
      return privateJsonResponse({ error: 'The requesting super-admin must execute this recovery plan' }, 403, env);
    }
    if (!plan.approvedBy || String(plan.approvedBy).toLowerCase() === auth.user.email.toLowerCase()) {
      return privateJsonResponse({ error: 'A different super-admin must approve this recovery plan before execution' }, 409, env);
    }
    const missingAcknowledgements = [];
    if (body.acknowledgement !== STORE_INVENTORY_RECONCILIATION_ACKNOWLEDGEMENT) missingAcknowledgements.push('exact reconciliation acknowledgement');
    if (body.maintenanceConfirmed !== true) missingAcknowledgements.push('maintenance confirmation');
    if (body.stripeWebhooksPaused !== true) missingAcknowledgements.push('Stripe webhook pause confirmation');
    if (body.inventoryReservationsReviewed !== true) missingAcknowledgements.push('inventory reservation review');
    if (currentState.expected.totals.orphanedSoldSkus > 0) missingAcknowledgements.push('orphaned sold SKU resolution');
    if (currentState.expected.totals.overLimitSkus > 0) missingAcknowledgements.push('over-limit SKU resolution');
    if (!storeStripeRecoveryComparisonGate(currentState.stripe, 'required').passed) {
      missingAcknowledgements.push('complete matching Stripe recovery comparison');
    }
    if (missingAcknowledgements.length) {
      return privateJsonResponse({ error: 'Recovery reconciliation execution blocked', missing: missingAcknowledgements }, 409, env);
    }

    const replacement = await callStoreInventoryCoordinator(env, '/replace', { inventory: plan.expectedInventory });
    if (!replacement.success) return privateJsonResponse({ error: replacement.error || 'Inventory replacement blocked' }, 409, env);
    await env.STORE_STATE.delete(key);
    invalidateStoreReadCachesForMutation(env, ctx, 'inventory_override');
    const auditKey = await recordAdminAuditEvent(env, {
      action: 'store_recovery_inventory:execute',
      adminEmail: auth.user.email,
      adminRole: auth.user.role,
      approvedBy: plan.approvedBy,
      planFingerprint: plan.fingerprint.slice(0, 16),
      reconciliation: currentState.reconciliation.totals,
      stripeComparison: {
        state: currentState.stripe.state,
        compared: currentState.stripe.compared,
        mismatches: currentState.stripe.mismatches
      }
    });
    return privateJsonResponse({
      success: true,
      action,
      executed: true,
      approvedBy: plan.approvedBy,
      reconciliation: currentState.reconciliation,
      stripe: currentState.stripe,
      auditKey,
      writeBudget: adminWriteBudget({
        readOnly: false,
        kvWritesExpected: 3,
        kvReadsExpected: 3,
        providerCallsExpected: currentState.stripe.compared
      })
    }, 200, env);
  } catch (error) {
    return privateJsonResponse({
      error: error instanceof Error ? error.message : String(error || 'Store recovery inventory reconciliation failed')
    }, 409, env);
  }
}

function normalizeAdminStoreOrderProductId(value) {
  const productId = String(value || '').trim();
  return /^[a-z0-9][a-z0-9._:-]{0,159}$/i.test(productId) ? productId : '';
}

function storeAdminOrderFiltersFromUrl(url) {
  return {
    status: String(url.searchParams.get('status') || 'all').trim().toLowerCase(),
    fulfillment: String(url.searchParams.get('fulfillment') || 'all').trim().toLowerCase(),
    productId: normalizeAdminStoreOrderProductId(url.searchParams.get('product')),
    query: String(url.searchParams.get('q') || '').trim().toLowerCase()
  };
}

function adminStoreOrderScanReadBudget(scannedOrders = {}) {
  if (scannedOrders.writeBudget && typeof scannedOrders.writeBudget === 'object') {
    return adminReadBudget(scannedOrders.writeBudget);
  }
  const scanCache = scannedOrders.cache || null;
  return adminReadBudget({
    kvListExpected: scanCache?.hit ? 0 : (scannedOrders.listCalls || 1),
    kvReadsExpected: scanCache?.hit
      ? (scanCache.source === 'kv_index' ? 1 : 0)
      : scannedOrders.scanned
  });
}

async function buildAdminStoreOrdersPayload(request, env, options = {}) {
  const auth = options.auth?.ok
    ? options.auth
    : await requireAdminSession(request, env, 'fulfillment:manage', { accessScope: STORE_ADMIN_SCOPE });
  if (!auth.ok) return { ok: false, response: auth.response };

  const scannedOrders = options.orderSnapshot?.ok
    ? options.orderSnapshot
    : await readAdminStoreOrderScan(env, {
      force: options.forceScan === true,
      ctx: options.ctx || null
    });
  if (!scannedOrders.ok) {
    return { ok: false, response: privateJsonResponse({ error: scannedOrders.error }, scannedOrders.status || 503, env) };
  }

  const url = new URL(request.url);
  const filters = storeAdminOrderFiltersFromUrl(url);
  const catalog = normalizeStoreCatalogSnapshot(getStoreCatalogSnapshot(env));
  const filterOptions = {
    products: buildAdminStoreProductFilterOptions(scannedOrders.orders, catalog.products)
  };
  const requestState = {
    since: url.searchParams.get('since'),
    watermark: url.searchParams.get('watermark')
  };
  const cursorOffset = options.paginate === false
    ? 0
    : Math.max(0, Number.parseInt(String(url.searchParams.get('cursor') || '0'), 10) || 0);
  if (
    options.paginate !== false &&
    cursorOffset === 0 &&
    !filters.query &&
    adminStoreOrdersSnapshotIsUnchanged(scannedOrders, requestState)
  ) {
    const scanCache = scannedOrders.cache || null;
    return {
      ok: true,
      payload: {
        user: options.includeUser === false ? null : auth.user,
        scope: STORE_ADMIN_SCOPE,
        unchanged: true,
        latestKnownUpdatedAt: scannedOrders.latestKnownUpdatedAt || '',
        watermark: scannedOrders.watermark || '',
        page: {
          scanned: scannedOrders.scanned,
          indexed: scannedOrders.indexed,
          truncated: scannedOrders.truncated === true,
          cache: scanCache,
          generatedAt: scannedOrders.generatedAt || '',
          latestKnownUpdatedAt: scannedOrders.latestKnownUpdatedAt || '',
          watermark: scannedOrders.watermark || ''
        },
        filters,
        filterOptions,
        writeBudget: adminStoreOrderScanReadBudget(scannedOrders),
        generatedAt: new Date().toISOString()
      }
    };
  }
  const orders = scannedOrders.orders.filter((order) => adminStoreOrderMatchesFilters(order, filters));

  const allFulfillmentRows = orders.flatMap((order) => (
    order.items
      .filter((item) => adminStoreFulfillmentMatchesFilter(item, filters))
      .map((item) => buildAdminStoreFulfillmentRow(order, item))
  ));
  const attendance = buildAdminStoreAttendanceReport(allFulfillmentRows);
  const matchedOrderTokens = new Set(allFulfillmentRows.map((row) => row.orderToken));
  const matchedOrders = orders.filter((order) => matchedOrderTokens.has(order.orderToken));
  const paginate = options.paginate !== false;
  const limit = paginate ? clampAdminPageLimit(url.searchParams.get('limit')) : matchedOrders.length || 0;
  const unscopedPageOrders = paginate
    ? matchedOrders.slice(cursorOffset, cursorOffset + limit)
    : matchedOrders;
  const pageOrders = unscopedPageOrders.map((order) => scopeAdminStoreOrderToProduct(order, filters));
  const pageOrderTokens = new Set(pageOrders.map((order) => order.orderToken));
  const fulfillmentRows = paginate
    ? allFulfillmentRows.filter((row) => pageOrderTokens.has(row.orderToken))
    : allFulfillmentRows;
  const nextCursor = paginate && matchedOrders.length > cursorOffset + pageOrders.length
    ? cursorOffset + pageOrders.length
    : null;

  const scanCache = scannedOrders.cache || null;
  return {
    ok: true,
    payload: {
      user: options.includeUser === false ? null : auth.user,
      scope: STORE_ADMIN_SCOPE,
      unchanged: false,
      latestKnownUpdatedAt: scannedOrders.latestKnownUpdatedAt || '',
      watermark: scannedOrders.watermark || '',
      orders: pageOrders,
      fulfillments: fulfillmentRows,
      totals: {
        orders: matchedOrders.length,
        fulfillmentRows: allFulfillmentRows.length,
        totalCents: filters.productId
          ? allFulfillmentRows.reduce((sum, row) => sum + Number(row.subtotalCents || 0), 0)
          : matchedOrders.reduce((sum, order) => sum + Number(order.totals?.totalCents || 0), 0),
        ticketQuantity: allFulfillmentRows.filter(isAdminStoreAnalyticsTicketRow).reduce((sum, row) => sum + Number(row.quantity || 0), 0),
        checkedInQuantity: allFulfillmentRows.filter((row) => row.checkInAvailable).reduce((sum, row) => sum + Number(row.checkedInQuantity || 0), 0),
        physicalQuantity: allFulfillmentRows.filter((row) => row.shippable || row.fulfillmentType === 'physical').reduce((sum, row) => sum + Number(row.quantity || 0), 0),
        digitalQuantity: allFulfillmentRows.filter((row) => row.fulfillmentType === 'digital').reduce((sum, row) => sum + Number(row.quantity || 0), 0)
      },
      attendance,
      page: {
        limit,
        cursor: cursorOffset,
        nextCursor,
        returned: pageOrders.length,
        matched: allFulfillmentRows.length,
        matchedOrders: matchedOrders.length,
        scanned: scannedOrders.scanned,
        indexed: scannedOrders.indexed,
        truncated: scannedOrders.truncated === true,
        cache: scannedOrders.cache || null,
        generatedAt: scannedOrders.generatedAt || '',
        latestKnownUpdatedAt: scannedOrders.latestKnownUpdatedAt || '',
        watermark: scannedOrders.watermark || ''
      },
      filters,
      filterOptions,
      writeBudget: adminStoreOrderScanReadBudget(scannedOrders),
      generatedAt: new Date().toISOString()
    }
  };
}

async function handleAdminStoreSnipcartOrderImport(request, env, body = {}, ctx = null) {
  const auth = await requireAdminSession(request, env, 'fulfillment:manage', {
    accessScope: STORE_ADMIN_SCOPE,
    requireCsrf: true
  });
  if (!auth.ok) return auth.response;

  if (!isProductionWorkerRequest(request, env)) {
    return privateJsonResponse({
      success: false,
      error: 'Snipcart order imports can only run against the production Worker.',
      code: 'production_only',
      writeBudget: adminWriteBudget({ readOnly: true, kvWritesExpected: 0, kvListExpected: 0 })
    }, 409, env);
  }

  if (!env?.STORE_STATE) {
    return privateJsonResponse({ error: 'Order storage unavailable' }, 503, env);
  }

  const csv = String(body.csv || body.content || '');
  const filename = String(body.filename || 'snipcart-orders.csv').trim().slice(0, 160) || 'snipcart-orders.csv';
  if (!csv.trim()) {
    return privateJsonResponse({ error: 'Choose a Snipcart CSV file before importing.' }, 400, env);
  }

  const csvBytes = new TextEncoder().encode(csv).byteLength;
  if (csvBytes > SNIPCART_IMPORT_MAX_CSV_BYTES) {
    return privateJsonResponse({
      error: 'Snipcart CSV must be 1 MB or smaller.'
    }, 413, env);
  }

  const importedAt = new Date().toISOString();
  const parsed = parseSnipcartOrdersCsv(csv, { importedAt });
  if (!parsed.ok) {
    return privateJsonResponse({
      success: false,
      error: parsed.error || 'Snipcart CSV could not be imported.',
      missingHeaders: parsed.missingHeaders || [],
      errors: parsed.errors || [],
      warnings: parsed.warnings || [],
      writeBudget: adminWriteBudget({ readOnly: true, kvWritesExpected: 0, kvListExpected: 0 })
    }, parsed.status || 422, env);
  }

  const listed = await listAdminStoreOrderKeys(env);
  if (!listed.ok) {
    return privateJsonResponse({ error: listed.error }, listed.status || 503, env);
  }
  const existingKeys = new Set((listed.keys || []).map((key) => String(key?.name || '').trim()).filter(Boolean));
  const importedOrders = [];
  const lookupIndexedOrders = [];
  const skippedOrders = [];
  const failures = [];

  for (const order of parsed.orders) {
    const storageKey = getStoreOrderStorageKey(order.orderToken);
    if (!storageKey) {
      failures.push({ orderToken: order.orderToken || '', error: 'Invalid Store order token.' });
      continue;
    }
    if (existingKeys.has(storageKey)) {
      skippedOrders.push(order.orderToken);
      const existingOrder = await env.STORE_STATE.get(storageKey, { type: 'json' });
      const indexResult = existingOrder ? await upsertStoreOrderEmailIndex(env, existingOrder) : null;
      if (indexResult?.ok) lookupIndexedOrders.push(order.orderToken);
      continue;
    }

    try {
      const orderHash = await hashStoreOrderDraft(order.orderDraft || {});
      const storedOrder = {
        ...order,
        orderHash,
        orderDraft: {
          ...(order.orderDraft || {}),
          orderHash
        },
        emailSent: false
      };
      await env.STORE_STATE.put(storageKey, JSON.stringify(storedOrder));
      const indexResult = await upsertStoreOrderEmailIndex(env, storedOrder);
      if (indexResult?.ok) lookupIndexedOrders.push(storedOrder.orderToken);
      existingKeys.add(storageKey);
      importedOrders.push(storedOrder.orderToken);
    } catch (error) {
      failures.push({
        orderToken: order.orderToken || '',
        error: error?.message || 'Failed to write imported order.'
      });
    }
  }
  if (importedOrders.length > 0) invalidateAdminStoreOrderScanCache(env, ctx);

  const auditKey = await recordAdminAuditEvent(env, {
    action: 'store_orders:snipcart_import',
    adminEmail: auth.user.email,
    adminRole: auth.user.role,
    filename,
    rowCount: parsed.rowCount,
    parsedOrderCount: parsed.orderCount,
    importedOrderCount: importedOrders.length,
    lookupIndexedOrderCount: lookupIndexedOrders.length,
    skippedOrderCount: skippedOrders.length,
    failedOrderCount: failures.length
  });

  const message = [
    `Imported ${importedOrders.length} Snipcart order${importedOrders.length === 1 ? '' : 's'}.`,
    skippedOrders.length ? `Skipped ${skippedOrders.length} existing order${skippedOrders.length === 1 ? '' : 's'}.` : '',
    failures.length ? `${failures.length} order${failures.length === 1 ? '' : 's'} failed.` : ''
  ].filter(Boolean).join(' ');

  return privateJsonResponse({
    success: failures.length === 0,
    message,
    scope: STORE_ADMIN_SCOPE,
    filename,
    rowCount: parsed.rowCount,
    parsedOrderCount: parsed.orderCount,
    importedOrderCount: importedOrders.length,
    lookupIndexedOrderCount: lookupIndexedOrders.length,
    skippedOrderCount: skippedOrders.length,
    failedOrderCount: failures.length,
    importedOrderTokens: importedOrders.slice(0, 50),
    lookupIndexedOrderTokens: lookupIndexedOrders.slice(0, 50),
    skippedOrderTokens: skippedOrders.slice(0, 50),
    failures: failures.slice(0, 20),
    warnings: (parsed.warnings || []).slice(0, 20),
    auditKey,
    writeBudget: adminWriteBudget({
      readOnly: false,
      kvWritesExpected: importedOrders.length + lookupIndexedOrders.length + (auditKey ? 1 : 0),
      kvListExpected: listed.listCalls || 1
    })
  }, failures.length ? 207 : 200, env);
}

async function handleAdminStoreOrders(request, env, ctx = null) {
  const auth = await requireAdminSession(request, env, 'fulfillment:manage', { accessScope: STORE_ADMIN_SCOPE });
  if (!auth.ok) return auth.response;

  const cached = await tryAdminStoreReadWorkersCache(request, env, ctx, auth, 'orders');
  if (cached.response) return cached.response;

  const built = await buildAdminStoreOrdersPayload(request, env, { ctx, auth });
  if (!built.ok) return built.response;
  return privateAdminStoreReadGatewayResponse(
    built.payload,
    auth,
    cached.metadata,
    env,
    { routeId: 'orders', startedAt: cached.startedAt }
  );
}

function normalizeAdminStoreEventFollowupProductId(value) {
  const productId = String(value || '').trim();
  return /^[a-z0-9][a-z0-9._-]{0,119}$/i.test(productId) ? productId : '';
}

async function buildAdminStoreEventFollowupAudience(env, productId, { ctx = null, forceScan = true, now = new Date() } = {}) {
  const normalizedProductId = normalizeAdminStoreEventFollowupProductId(productId);
  if (!normalizedProductId) return { ok: false, status: 400, error: 'Choose a valid event product.' };
  const product = getCurrentStoreEventFollowupProduct(env, normalizedProductId);
  if (!product) return { ok: false, status: 404, error: 'Event product not found in the current Store catalog.' };
  const fulfillmentType = String(product.fulfillment_type || product.type || '').trim().toLowerCase();
  if (!isAdminStoreEventFulfillmentType(fulfillmentType)) {
    return { ok: false, status: 422, error: 'Post-event follow-up is available only for ticket and RSVP products.' };
  }
  const event = summarizeStoreEventDetails(product.event_details);
  const endsAtMs = parseTimestampMs(event?.endsAt);
  if (!Number.isFinite(endsAtMs)) return { ok: false, status: 422, error: 'The event needs a valid end date and time.' };
  if (!storeEventFollowupEnabled(product.event_details)) {
    return { ok: false, status: 409, error: 'Enable the post-event email on this product before previewing or queueing it.' };
  }
  if (product.launch_test === true) {
    return { ok: false, status: 409, error: 'Launch-test products cannot queue customer post-event email.' };
  }

  const scanned = await readAdminStoreOrderScan(env, { force: forceScan === true, ctx });
  if (!scanned.ok) return { ok: false, status: scanned.status || 503, error: scanned.error || 'Unable to read Store orders.' };
  const grouped = new Map();
  const exclusions = {
    unconfirmedOrders: 0,
    importedOrders: 0,
    testOrders: 0,
    invalidEmailOrders: 0,
    suppressedRecipients: 0,
    alreadyProcessedRecipients: 0
  };
  let matchingOrders = 0;
  let matchingTicketQuantity = 0;
  for (const order of scanned.orders || []) {
    const matchingItems = (Array.isArray(order.items) ? order.items : []).filter((item) => (
      String(item.productId || '').trim() === normalizedProductId &&
      isAdminStoreEventFulfillmentType(item.fulfillmentType)
    ));
    if (!matchingItems.length) continue;
    matchingOrders += 1;
    const quantity = matchingItems.reduce((sum, item) => sum + Math.max(1, Number(item.quantity || 1) || 1), 0);
    matchingTicketQuantity += quantity;
    if (order.fulfillmentReady !== true || String(order.status || '').trim().toLowerCase() !== STORE_ORDER_STATUS_CONFIRMED) {
      exclusions.unconfirmedOrders += 1;
      continue;
    }
    if (order.imported === true || String(order.source || '').trim().toLowerCase() === 'snipcart') {
      exclusions.importedOrders += 1;
      continue;
    }
    if (matchingItems.some((item) => item.launchTest === true)) {
      exclusions.testOrders += 1;
      continue;
    }
    const email = normalizeAbandonedCartEmail(order.customer?.email);
    if (!email) {
      exclusions.invalidEmailOrders += 1;
      continue;
    }
    const languageSelectedAt = getStoreEventFollowupLanguageSelectionTime(order);
    const existing = grouped.get(email) || {
      email,
      preferredLang: order.preferredLang || DEFAULT_I18N_LANG,
      preferredLangSelectedAt: languageSelectedAt,
      orderTokens: [],
      orderCount: 0,
      ticketQuantity: 0
    };
    if (shouldReplaceStoreEventFollowupLanguage(existing.preferredLangSelectedAt, languageSelectedAt)) {
      existing.preferredLang = order.preferredLang || DEFAULT_I18N_LANG;
      existing.preferredLangSelectedAt = languageSelectedAt;
    }
    existing.orderTokens.push(order.orderToken);
    existing.orderCount += 1;
    existing.ticketQuantity += quantity;
    grouped.set(email, existing);
  }

  const recipients = [];
  const suppressed = [];
  const alreadyProcessed = [];
  for (const recipient of grouped.values()) {
    const emailHash = await sha256HexString(recipient.email);
    if (await isEmailOutboxRecipientSuppressed(env, 'store_event_followup', recipient.email)) {
      exclusions.suppressedRecipients += 1;
      suppressed.push({ ...recipient, emailHash });
      continue;
    }
    if (await env.STORE_STATE.get(getStoreEventFollowupSentKey(normalizedProductId, emailHash))) {
      exclusions.alreadyProcessedRecipients += 1;
      alreadyProcessed.push({ ...recipient, emailHash });
      continue;
    }
    recipients.push({ ...recipient, emailHash });
  }
  recipients.sort((a, b) => a.email.localeCompare(b.email));
  const settings = getStoreEventFollowupSettings(env);
  const eligibleAt = new Date(endsAtMs + getStoreEventFollowupDelayMs(env)).toISOString();
  const digest = await sha256HexString(stableJsonStringify({
    copyVersion: STORE_EVENT_FOLLOWUP_COPY_VERSION,
    productId: normalizedProductId,
    eventTitle: product.name || normalizedProductId,
    endsAt: event.endsAt,
    eligibleAt,
    recipients: recipients.map((recipient) => ({
      emailHash: recipient.emailHash,
      orderTokens: recipient.orderTokens.slice().sort(),
      preferredLang: recipient.preferredLang,
      ticketQuantity: recipient.ticketQuantity
    })),
    settings
  }));
  const previewUnsubscribeUrl = getStoreEventFollowupUnsubscribeUrl(env, 'recipient-specific-token');
  const message = await buildStoreEventFollowupEmailMessage(env, {
    email: recipients[0]?.email || 'preview@example.invalid',
    eventTitle: product.name || normalizedProductId,
    preferredLang: recipients[0]?.preferredLang || DEFAULT_I18N_LANG,
    unsubscribeUrl: previewUnsubscribeUrl,
    ...settings
  });
  return {
    ok: true,
    product: {
      productId: normalizedProductId,
      name: String(product.name || normalizedProductId),
      status: String(product.status || ''),
      fulfillmentType,
      endsAt: event.endsAt,
      eligibleAt,
      eligibleNow: now.getTime() >= Date.parse(eligibleAt)
    },
    audience: {
      matchingOrders,
      matchingTicketQuantity,
      uniquePurchasersBeforeSuppression: grouped.size,
      duplicatePurchasersCollapsed: Math.max(0, Array.from(grouped.values()).reduce((sum, recipient) => sum + recipient.orderCount, 0) - grouped.size),
      eligibleRecipientCount: recipients.length,
      recipients,
      suppressed,
      alreadyProcessed,
      exclusions
    },
    preview: {
      copyVersion: STORE_EVENT_FOLLOWUP_COPY_VERSION,
      digest,
      from: message.from,
      subject: message.subject,
      html: message.html,
      text: message.text,
      configurationReady: message.valid && storeEventFollowupConfigurationReady(env)
    },
    scan: {
      scanned: scanned.scanned,
      indexed: scanned.indexed,
      truncated: scanned.truncated === true,
      generatedAt: scanned.generatedAt || '',
      watermark: scanned.watermark || ''
    }
  };
}

async function requireSuperAdminEventFollowup(request, env, { requireCsrf = false } = {}) {
  const auth = await requireAdminSession(request, env, 'settings:publish', {
    accessScope: STORE_ADMIN_SCOPE,
    requireCsrf
  });
  if (!auth.ok) return auth;
  if (auth.user.role !== 'super_admin') {
    return { ok: false, response: privateJsonResponse({ error: 'Forbidden' }, 403, env) };
  }
  return auth;
}

function buildAdminStoreEventFollowupPreviewProducts(env, now = Date.now()) {
  const catalog = normalizeStoreCatalogSnapshot(getStoreCatalogSnapshot(env));
  return catalog.products.flatMap((product) => {
    const fulfillmentType = String(product.fulfillment_type || product.type || '').trim().toLowerCase();
    if (!isAdminStoreEventFulfillmentType(fulfillmentType)) return [];
    if (!storeEventFollowupEnabled(product.event_details) || product.launch_test === true) return [];
    const event = summarizeStoreEventDetails(product.event_details);
    if (!event?.endsAt) return [];
    return [{
      productId: String(product.id || ''),
      name: String(product.name || product.id || ''),
      status: String(product.status || ''),
      fulfillmentType,
      eventEndsAt: event.endsAt,
      eventFollowupScheduledAt: getStoreEventFollowupScheduledAt(env, product.event_details),
      eventFollowupEnabled: storeEventFollowupEnabled(product.event_details),
      eventFollowupLocked: Number.isFinite(parseTimestampMs(getStoreEventFollowupScheduledAt(env, product.event_details))) &&
        parseTimestampMs(getStoreEventFollowupScheduledAt(env, product.event_details)) <= now,
      launchTest: product.launch_test === true
    }];
  });
}

async function handleAdminStoreEventFollowupProducts(request, env) {
  const auth = await requireSuperAdminEventFollowup(request, env);
  if (!auth.ok) return auth.response;
  const products = buildAdminStoreEventFollowupPreviewProducts(env);
  return privateJsonResponse({
    success: true,
    scope: STORE_ADMIN_SCOPE,
    products,
    writeBudget: adminReadBudget({ kvListExpected: 0 })
  }, 200, env);
}

function normalizeAdminStoreEventFollowupPreviewSettings(env, draft = {}) {
  const defaults = getStoreEventFollowupSettings(env);
  const text = (key, fallback, max = 2000) => String(draft?.[key] ?? fallback ?? '').trim().slice(0, max);
  const url = (key, fallback) => {
    const value = text(key, fallback, 2048);
    if (!value) return '';
    try {
      const parsed = new URL(value);
      return ['http:', 'https:'].includes(parsed.protocol) ? parsed.toString() : '';
    } catch {
      return '';
    }
  };
  const amount = (key, fallback) => Math.max(0, Math.min(1000000, Number(draft?.[key] ?? fallback) || 0));
  return {
    mission: text('mission', defaults.mission),
    missionEs: text('missionEs', defaults.missionEs),
    postalAddress: text('postalAddress', defaults.postalAddress, 500),
    organizationUrl: url('organizationUrl', defaults.organizationUrl),
    shopUrl: url('shopUrl', defaults.shopUrl),
    projectSupportUrl: url('projectSupportUrl', defaults.projectSupportUrl),
    projectSupportName: text('projectSupportName', defaults.projectSupportName, 160),
    oneTimeSupportUrl: url('oneTimeSupportUrl', defaults.oneTimeSupportUrl),
    monthlySupportUrl: url('monthlySupportUrl', defaults.monthlySupportUrl),
    newsletterUrl: url('newsletterUrl', defaults.newsletterUrl),
    oneTimeSuggestedAmountUsd: amount('oneTimeSuggestedAmountUsd', defaults.oneTimeSuggestedAmountUsd),
    monthlyAmountUsd: amount('monthlyAmountUsd', defaults.monthlyAmountUsd)
  };
}

async function handleAdminStoreEventFollowupPreview(request, env, body = {}) {
  const auth = await requireSuperAdminEventFollowup(request, env, { requireCsrf: true });
  if (!auth.ok) return auth.response;
  const productId = normalizeAdminStoreEventFollowupProductId(body.productId);
  const product = getCurrentStoreEventFollowupProduct(env, productId);
  if (!product) return privateJsonResponse({ success: false, error: 'Choose a valid event product.' }, 404, env);
  const fulfillmentType = String(product.fulfillment_type || product.type || '').trim().toLowerCase();
  if (!isAdminStoreEventFulfillmentType(fulfillmentType)) {
    return privateJsonResponse({ success: false, error: 'Choose a ticket or RSVP product.' }, 422, env);
  }
  if (!storeEventFollowupEnabled(product.event_details) || product.launch_test === true) {
    return privateJsonResponse({ success: false, error: 'Choose an event product with automatic post-event email enabled.' }, 409, env);
  }
  const settings = normalizeAdminStoreEventFollowupPreviewSettings(env, body.settings);
  const message = await buildStoreEventFollowupEmailMessage(env, {
    email: 'preview@example.invalid',
    eventTitle: String(product.name || productId || 'Store event').trim(),
    preferredLang: normalizePreferredLang(body.preferredLang),
    unsubscribeUrl: getStoreEventFollowupUnsubscribeUrl(env, 'recipient-specific-token'),
    ...settings
  });
  return privateJsonResponse({
    success: true,
    scope: STORE_ADMIN_SCOPE,
    product: {
      productId,
      name: String(product.name || productId),
      fulfillmentType
    },
    preview: {
      copyVersion: STORE_EVENT_FOLLOWUP_COPY_VERSION,
      from: message.from,
      subject: message.subject,
      html: message.html,
      text: message.text,
      configurationReady: message.valid && Boolean(
        settings.postalAddress &&
        (settings.oneTimeSupportUrl || settings.monthlySupportUrl) &&
        getAbandonedCartTokenSecret(env)
      )
    },
    writeBudget: adminReadBudget({ kvListExpected: 0 })
  }, 200, env);
}

function incrementStoreAnalyticsBreakdown(map, key, quantity = 1, revenueCents = 0) {
  const normalizedKey = String(key || 'Unknown').trim() || 'Unknown';
  const existing = map.get(normalizedKey) || {
    key: normalizedKey,
    count: 0,
    quantity: 0,
    revenueCents: 0
  };
  existing.count += 1;
  existing.quantity += Math.max(0, Number(quantity || 0) || 0);
  existing.revenueCents += Math.max(0, Number(revenueCents || 0) || 0);
  map.set(normalizedKey, existing);
}

function storeAnalyticsBreakdownRows(map, limit = 20) {
  return Array.from(map.values())
    .sort((a, b) => Number(b.revenueCents || 0) - Number(a.revenueCents || 0) ||
      Number(b.quantity || 0) - Number(a.quantity || 0) ||
      String(a.key || '').localeCompare(String(b.key || '')))
    .slice(0, limit);
}

function buildAdminStoreAnalyticsPayload(ordersPayload = {}) {
  const allOrders = Array.isArray(ordersPayload.orders) ? ordersPayload.orders : [];
  const orders = allOrders.filter(isAdminStoreAnalyticsSettledOrder);
  const settledOrderTokens = new Set(orders.map((order) => String(order.orderToken || '')).filter(Boolean));
  const rows = (Array.isArray(ordersPayload.fulfillments) ? ordersPayload.fulfillments : [])
    .filter((row) => settledOrderTokens.has(String(row.orderToken || '')));
  const fulfillmentBreakdown = new Map();
  const productBreakdown = new Map();
  const statusBreakdown = new Map();
  const paymentBreakdown = new Map();
  const referralBreakdown = new Map();
  const utmSourceBreakdown = new Map();
  const channelBreakdown = new Map();
  const utmMediumBreakdown = new Map();
  const utmCampaignBreakdown = new Map();
  const utmContentBreakdown = new Map();
  const itemSubtotalCents = rows.reduce((sum, row) => sum + Math.max(0, Number(row.subtotalCents || 0) || 0), 0);
  const productFiltered = Boolean(String(ordersPayload.filters?.productId || '').trim());
  const rowRevenueByOrder = rows.reduce((map, row) => {
    const token = String(row.orderToken || '');
    map.set(token, (map.get(token) || 0) + Math.max(0, Number(row.subtotalCents || 0) || 0));
    return map;
  }, new Map());
  const orderRevenueCents = (order) => productFiltered
    ? (rowRevenueByOrder.get(String(order?.orderToken || '')) || 0)
    : Math.max(0, Number(order?.totals?.totalCents || 0) || 0);
  const revenueCents = orders.reduce((sum, order) => sum + orderRevenueCents(order), 0);
  const orderTipRevenueCents = (order) => {
    const tipAmountCents = Math.max(0, Number(order?.totals?.tipAmountCents || 0) || 0);
    if (!productFiltered || tipAmountCents === 0) return tipAmountCents;
    const orderSubtotalCents = Math.max(0, Number(order?.totals?.subtotalCents || 0) || 0);
    const selectedSubtotalCents = rowRevenueByOrder.get(String(order?.orderToken || '')) || 0;
    if (orderSubtotalCents === 0 || selectedSubtotalCents === 0) return 0;
    return Math.round(tipAmountCents * Math.min(selectedSubtotalCents, orderSubtotalCents) / orderSubtotalCents);
  };
  const tipRevenueCents = orders.reduce((sum, order) => sum + orderTipRevenueCents(order), 0);
  const itemQuantity = rows.reduce((sum, row) => sum + Math.max(0, Number(row.quantity || 0) || 0), 0);
  const ticketRows = rows.filter(isAdminStoreAnalyticsTicketRow);
  const ticketQuantity = ticketRows.reduce((sum, row) => sum + Math.max(0, Number(row.quantity || 0) || 0), 0);
  const checkedInQuantity = ticketRows.reduce((sum, row) => sum + Math.max(0, Number(row.checkedInQuantity || 0) || 0), 0);

  orders.forEach((order) => {
    const orderRevenue = orderRevenueCents(order);
    incrementStoreAnalyticsBreakdown(statusBreakdown, order.status || 'unknown', 1, orderRevenue);
    incrementStoreAnalyticsBreakdown(paymentBreakdown, order.payment?.status || 'unknown', 1, orderRevenue);
    const attribution = normalizeAdminStoreOrderAttribution(order.attribution || {});
    incrementStoreAnalyticsBreakdown(referralBreakdown, attribution.ref || 'direct', 1, orderRevenue);
    incrementStoreAnalyticsBreakdown(utmSourceBreakdown, attribution.utmSource || 'none', 1, orderRevenue);
    incrementStoreAnalyticsBreakdown(channelBreakdown, campaignChannel(attribution.utmMedium), 1, orderRevenue);
    incrementStoreAnalyticsBreakdown(utmMediumBreakdown, attribution.utmMedium || 'none', 1, orderRevenue);
    incrementStoreAnalyticsBreakdown(utmCampaignBreakdown, attribution.utmCampaign || 'none', 1, orderRevenue);
    incrementStoreAnalyticsBreakdown(utmContentBreakdown, attribution.utmContent || 'none', 1, orderRevenue);
  });

  rows.forEach((row) => {
    const quantity = Math.max(0, Number(row.quantity || 0) || 0);
    const subtotal = Math.max(0, Number(row.subtotalCents || 0) || 0);
    const fulfillmentType = row.fulfillmentType || (row.shippable ? 'physical' : 'other');
    const productLabel = [row.itemName, row.variantLabel].filter(Boolean).join(' - ') || row.productId || row.sku || 'Unknown product';
    incrementStoreAnalyticsBreakdown(fulfillmentBreakdown, fulfillmentType, quantity, subtotal);
    incrementStoreAnalyticsBreakdown(productBreakdown, productLabel, quantity, subtotal);
  });

  return {
    user: ordersPayload.user || null,
    scope: STORE_ADMIN_SCOPE,
    totals: {
      orders: orders.length,
      fulfillmentRows: rows.length,
      itemQuantity,
      revenueCents,
      tipRevenueCents,
      itemSubtotalCents,
      averageOrderCents: orders.length ? Math.round(revenueCents / orders.length) : 0,
      physicalQuantity: rows.filter((row) => row.shippable || row.fulfillmentType === 'physical').reduce((sum, row) => sum + Number(row.quantity || 0), 0),
      digitalQuantity: rows.filter((row) => row.fulfillmentType === 'digital').reduce((sum, row) => sum + Number(row.quantity || 0), 0),
      ticketQuantity,
      checkedInQuantity,
      uncheckedQuantity: Math.max(0, ticketQuantity - checkedInQuantity),
      checkedInRate: ticketQuantity > 0 ? Math.round((checkedInQuantity / ticketQuantity) * 100) : 0
    },
    breakdowns: {
      fulfillment: storeAnalyticsBreakdownRows(fulfillmentBreakdown),
      products: storeAnalyticsBreakdownRows(productBreakdown, productBreakdown.size),
      status: storeAnalyticsBreakdownRows(statusBreakdown),
      payment: storeAnalyticsBreakdownRows(paymentBreakdown),
      referral: storeAnalyticsBreakdownRows(referralBreakdown),
      utmSource: storeAnalyticsBreakdownRows(utmSourceBreakdown),
      channel: storeAnalyticsBreakdownRows(channelBreakdown),
      utmMedium: storeAnalyticsBreakdownRows(utmMediumBreakdown),
      utmCampaign: storeAnalyticsBreakdownRows(utmCampaignBreakdown),
      utmContent: storeAnalyticsBreakdownRows(utmContentBreakdown)
    },
    page: ordersPayload.page || null,
    filters: ordersPayload.filters || {},
    filterOptions: ordersPayload.filterOptions || { products: [] },
    excluded: {
      unsettledOrders: Math.max(0, allOrders.length - orders.length)
    },
    generatedAt: new Date().toISOString(),
    writeBudget: ordersPayload.writeBudget || adminReadBudget()
  };
}

async function handleAdminStoreAnalytics(request, env, ctx = null) {
  const auth = await requireAdminSession(request, env, 'fulfillment:manage', { accessScope: STORE_ADMIN_SCOPE });
  if (!auth.ok) return auth.response;

  const cached = await tryAdminStoreReadWorkersCache(request, env, ctx, auth, 'analytics');
  if (cached.response) return cached.response;
  const built = await buildAdminStoreCachedReadPayload('analytics', request, env, { ctx, auth });
  if (!built.ok) return built.response;
  return privateAdminStoreReadGatewayResponse(
    built.payload,
    auth,
    cached.metadata,
    env,
    { routeId: 'analytics', startedAt: cached.startedAt }
  );
}

function filmStripeSummaryAdapterSecret(env = {}) {
  return configuredSecret(env.FILM_STRIPE_SUMMARY_ADAPTER_SECRET || env.STRIPE_SUMMARY_ADAPTER_SECRET);
}

function requireFilmStripeSummaryAdapterAuth(request, env) {
  const secret = filmStripeSummaryAdapterSecret(env);
  if (!secret) {
    return {
      ok: false,
      response: privateJsonResponse({ error: 'Film Stripe summary adapter is not configured' }, 503, env)
    };
  }

  const authHeader = request.headers.get('Authorization') || '';
  const bearerPrefix = 'Bearer ';
  const bearerToken = authHeader.startsWith(bearerPrefix)
    ? authHeader.slice(bearerPrefix.length)
    : '';
  if (!bearerToken || !timingSafeEqual(bearerToken, secret)) {
    return {
      ok: false,
      response: privateJsonResponse({ error: 'Unauthorized' }, 401, env)
    };
  }

  return { ok: true };
}

function normalizeFilmStripeSummaryId(value, maxLength = 160) {
  return String(value || '')
    .trim()
    .replace(/[^\w.:-]+/g, '_')
    .slice(0, maxLength);
}

function normalizeFilmStripeStoreRefs(value) {
  const refs = Array.isArray(value) ? value : [];
  const normalizedRefs = [];
  const seen = new Set();
  for (const item of refs) {
    const ref = String(item || '').trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9._:-]{0,159}$/.test(ref) || seen.has(ref)) continue;
    seen.add(ref);
    normalizedRefs.push(ref);
    if (normalizedRefs.length >= FILM_STRIPE_SUMMARY_MAX_REFS) break;
  }
  return normalizedRefs;
}

function addFilmStripeStoreRef(refs, value) {
  const ref = String(value || '').trim().toLowerCase();
  if (/^[a-z0-9][a-z0-9._:-]{0,159}$/.test(ref)) refs.add(ref);
}

function collectFilmStripeStoreOrderRefs(order = {}) {
  const refs = new Set();
  addFilmStripeStoreRef(refs, order.orderToken);
  addFilmStripeStoreRef(refs, order.attribution?.ref);
  addFilmStripeStoreRef(refs, order.attribution?.utmCampaign);
  for (const item of Array.isArray(order.items) ? order.items : []) {
    addFilmStripeStoreRef(refs, item.id);
    addFilmStripeStoreRef(refs, item.itemId);
    addFilmStripeStoreRef(refs, item.productId);
    addFilmStripeStoreRef(refs, item.variantId);
    addFilmStripeStoreRef(refs, item.sku);
  }
  return refs;
}

function filmStripeStoreOrderMatchedRefs(order = {}, refSet = new Set()) {
  const refs = collectFilmStripeStoreOrderRefs(order);
  return Array.from(refs).filter((ref) => refSet.has(ref));
}

function emptyFilmStripeStoreSummary(mappedRefCount = 0, generatedAt = new Date().toISOString()) {
  return {
    source: 'store',
    status: 'empty',
    generatedAt,
    currency: 'USD',
    dataBoundary: 'summary_only',
    mappedRefCount,
    matchedRefCount: 0,
    missingRefCount: mappedRefCount,
    matchedOrderCount: 0,
    totals: {
      grossAmountCents: 0,
      feeAmountCents: 0,
      netAmountCents: 0,
      pledgedAmountCents: 0,
      chargedAmountCents: 0,
      orderRevenueCents: 0,
      paymentFailedAmountCents: 0,
      refundedAmountCents: 0,
      disputedAmountCents: 0
    },
    counts: {
      paymentCount: 0,
      paymentFailedCount: 0,
      refundCount: 0,
      disputeCount: 0,
      invoiceCount: 0,
      payoutCount: 0
    }
  };
}

function addFilmStripeStoreOrderToSummary(summary, order = {}) {
  const totalCents = Math.max(0, Number(order.totals?.totalCents ?? order.payment?.amountCents ?? 0) || 0);
  const paymentStatus = String(order.payment?.status || '').trim().toLowerCase();
  const orderStatus = String(order.status || '').trim().toLowerCase();

  if (isAdminStoreAnalyticsSettledOrder(order)) {
    summary.totals.orderRevenueCents += totalCents;
    if (order.payment?.required === true) {
      const financials = order.payment?.stripeFinancials || null;
      const hasActualFinancials = financials?.source === 'actual';
      const grossAmount = hasActualFinancials
        ? Number(financials.grossAmount || 0)
        : Number(order.payment?.amountCents ?? totalCents);
      const feeAmount = hasActualFinancials ? Number(financials.feeAmount || 0) : 0;
      const netAmount = hasActualFinancials
        ? Number(financials.netAmount || 0)
        : Math.max(0, Number(grossAmount || 0) - Number(feeAmount || 0));
      summary.totals.grossAmountCents += Math.max(0, Math.trunc(grossAmount || 0));
      summary.totals.feeAmountCents += Math.max(0, Math.trunc(feeAmount || 0));
      summary.totals.netAmountCents += Math.max(0, Math.trunc(netAmount || 0));
      summary.totals.chargedAmountCents += Math.max(0, Math.trunc(grossAmount || 0));
      summary.counts.paymentCount += 1;
    }
  }

  if (orderStatus === STORE_ORDER_STATUS_PAYMENT_FAILED || paymentStatus === STORE_ORDER_STATUS_PAYMENT_FAILED) {
    summary.totals.paymentFailedAmountCents += Math.max(0, Number(order.payment?.amountCents ?? totalCents) || 0);
    summary.counts.paymentFailedCount += 1;
  }
}

function filmStripeStoreSummaryHasMetrics(summary) {
  return Object.values(summary.totals).some((value) => Number(value || 0) > 0) ||
    Object.values(summary.counts).some((value) => Number(value || 0) > 0);
}

async function buildFilmStripeStoreSummary(env, mappedRefs = [], ctx = null) {
  const generatedAt = new Date().toISOString();
  const summary = emptyFilmStripeStoreSummary(mappedRefs.length, generatedAt);
  if (!mappedRefs.length) return summary;

  const scanned = await readAdminStoreOrderScan(env, { ctx });
  if (!scanned.ok) {
    return {
      ...summary,
      status: 'failed',
      errorCode: scanned.error || 'store_order_scan_failed'
    };
  }

  const refSet = new Set(mappedRefs);
  const matchedRefs = new Set();
  for (const order of scanned.orders || []) {
    const orderMatches = filmStripeStoreOrderMatchedRefs(order, refSet);
    if (orderMatches.length === 0) continue;
    orderMatches.forEach((ref) => matchedRefs.add(ref));
    summary.matchedOrderCount += 1;
    addFilmStripeStoreOrderToSummary(summary, order);
  }

  summary.matchedRefCount = matchedRefs.size;
  summary.missingRefCount = Math.max(0, summary.mappedRefCount - summary.matchedRefCount);
  summary.status = filmStripeStoreSummaryHasMetrics(summary) ? 'available' : 'empty';
  return summary;
}

async function handleFilmStripeSummaryAdapter(request, env, ctx = null) {
  const auth = requireFilmStripeSummaryAdapterAuth(request, env);
  if (!auth.ok) return auth.response;

  const parsedBody = await parseJsonRequestBody(request, env, {
    maxBytes: MAX_FILM_STRIPE_SUMMARY_BODY_BYTES,
    privateResponse: true,
    emptyValue: {}
  });
  if (!parsedBody.ok) return parsedBody.response;

  const body = parsedBody.body || {};
  if (String(body.source || '').trim().toLowerCase() !== 'store') {
    return privateJsonResponse({ error: 'Invalid summary source' }, 400, env);
  }
  if (String(body.dataBoundary || '').trim() !== 'summary_only') {
    return privateJsonResponse({ error: 'Invalid data boundary' }, 400, env);
  }

  const workspaceId = normalizeFilmStripeSummaryId(body.workspaceId);
  const projectId = normalizeFilmStripeSummaryId(body.projectId);
  const mappedRefs = normalizeFilmStripeStoreRefs(body.mappedRefs);
  if (!workspaceId || !projectId || mappedRefs.length === 0) {
    return privateJsonResponse({ error: 'workspaceId, projectId, and mappedRefs are required' }, 400, env);
  }

  const summary = await buildFilmStripeStoreSummary(env, mappedRefs, ctx);
  await recordAdminAuditEvent(env, {
    action: 'film_stripe_summary_adapter:read',
    source: 'store',
    workspaceId,
    projectId,
    dataBoundary: 'summary_only',
    mappedRefCount: summary.mappedRefCount,
    matchedRefCount: summary.matchedRefCount,
    missingRefCount: summary.missingRefCount,
    matchedOrderCount: summary.matchedOrderCount,
    status: summary.status
  });

  return privateJsonResponse(summary, summary.status === 'failed' ? 503 : 200, env);
}

function adminStoreMarketingAllowedOrigins(env) {
  return [env?.SITE_BASE, env?.CANONICAL_SITE_BASE, getSiteOrigin(env)]
    .map((value) => {
      try {
        return value ? new URL(String(value)).origin : '';
      } catch {
        return '';
      }
    })
    .filter(Boolean);
}

function normalizeAdminStoreMarketingUrl(value, env) {
  const raw = String(value || '').trim().slice(0, 2048);
  if (!raw) return '';
  try {
    const url = new URL(raw);
    if (!['http:', 'https:'].includes(url.protocol)) return '';
    const allowedOrigins = adminStoreMarketingAllowedOrigins(env);
    if (allowedOrigins.length > 0 && !allowedOrigins.includes(url.origin)) return '';
    return url.toString();
  } catch {
    return '';
  }
}

function publicAdminStoreMarketingReferral(record = {}) {
  const referrer = String(record.referrer || record.name || '');
  const url = String(record.url || '');
  return {
    code: normalizeAdminStoreMarketingCode(record.code),
    name: referrer,
    referrer,
    url,
    path: String(record.path || ''),
    utmSource: String(record.utmSource || ''),
    utmMedium: String(record.utmMedium || ''),
    utmCampaign: String(record.utmCampaign || ''),
    utmContent: String(record.utmContent || ''),
    qrCode: url ? { format: 'qr-code', url } : null,
    createdAt: record.createdAt || null,
    updatedAt: record.updatedAt || null,
    createdBy: String(record.createdBy || '')
  };
}

async function readAdminStoreMarketingReferrals(env) {
  if (!env?.STORE_STATE) return [];
  const rows = await env.STORE_STATE.get(ADMIN_STORE_MARKETING_REFERRALS_KEY, { type: 'json' });
  return Array.isArray(rows)
    ? rows.map(publicAdminStoreMarketingReferral).filter((row) => row.code)
    : [];
}

async function handleAdminStoreMarketingReferrals(request, env) {
  const auth = await requireAdminSession(request, env, 'store:read', { accessScope: STORE_ADMIN_SCOPE });
  if (!auth.ok) return auth.response;

  const referrals = await readAdminStoreMarketingReferrals(env);
  return privateJsonResponse({
    user: auth.user,
    scope: STORE_ADMIN_SCOPE,
    referrals,
    writeBudget: adminReadBudget({ kvListExpected: 0 })
  }, 200, env);
}

async function handleAdminStoreMarketingReferralSave(request, env, body = {}, ctx = null) {
  const auth = await requireAdminSession(request, env, 'settings:publish', {
    accessScope: STORE_ADMIN_SCOPE,
    requireCsrf: true
  });
  if (!auth.ok) return auth.response;
  if (!env?.STORE_STATE) {
    return privateJsonResponse({ error: 'Store marketing storage unavailable' }, 503, env);
  }

  const code = normalizeAdminStoreMarketingCode(body.code);
  const originalCode = normalizeAdminStoreMarketingCode(body.originalCode);
  const normalizedReferrer = normalizeAdminPlainText(body.referrer || body.name || '', 'Referrer name', { maxLength: 120 });
  if (!normalizedReferrer.ok) {
    return privateJsonResponse({ error: normalizedReferrer.error }, 400, env);
  }
  const url = normalizeAdminStoreMarketingUrl(body.url, env);
  if (!code || !normalizedReferrer.value || !url) {
    return privateJsonResponse({ error: 'Referral code, referrer name, and Store URL are required.' }, 400, env);
  }

  const normalizeOptional = (value, label, maxLength = 120) => {
    const normalized = normalizeAdminPlainText(value || '', label, { maxLength });
    return normalized.ok ? normalized.value : '';
  };
  const now = new Date().toISOString();
  const referrals = await readAdminStoreMarketingReferrals(env);
  const originalIndex = originalCode ? referrals.findIndex((row) => row.code === originalCode) : -1;
  const codeIndex = referrals.findIndex((row) => row.code === code);
  if (originalIndex >= 0 && codeIndex >= 0 && codeIndex !== originalIndex) {
    return privateJsonResponse({ error: 'That referral code is already saved.' }, 409, env);
  }

  const existingIndex = originalIndex >= 0 ? originalIndex : codeIndex;
  const nextRecord = {
    code,
    name: normalizedReferrer.value,
    referrer: normalizedReferrer.value,
    url,
    path: normalizeOptional(body.path, 'Destination path', 2048),
    utmSource: normalizeOptional(body.utmSource, 'UTM source', 80),
    utmMedium: normalizeOptional(body.utmMedium, 'UTM medium', 80),
    utmCampaign: normalizeOptional(body.utmCampaign, 'UTM campaign', 120),
    utmContent: normalizeOptional(body.utmContent, 'UTM content', 120),
    qrCode: { format: 'qr-code', url },
    createdAt: existingIndex >= 0 ? referrals[existingIndex].createdAt || now : now,
    updatedAt: now,
    createdBy: existingIndex >= 0 ? referrals[existingIndex].createdBy || auth.user.email : auth.user.email
  };
  if (existingIndex >= 0) {
    referrals[existingIndex] = nextRecord;
  } else {
    referrals.unshift(nextRecord);
  }
  referrals.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  const publicRows = referrals.map(publicAdminStoreMarketingReferral);
  await env.STORE_STATE.put(ADMIN_STORE_MARKETING_REFERRALS_KEY, JSON.stringify(publicRows));
  const auditKey = await recordAdminAuditEvent(env, {
    action: 'store_marketing:referral_save',
    adminEmail: auth.user.email,
    adminRole: auth.user.role,
    code,
    referrer: normalizedReferrer.value,
    url
  });
  invalidateStoreReadCachesForMutation(env, ctx, 'marketing_referrals');

  return privateJsonResponse({
    success: true,
    user: auth.user,
    scope: STORE_ADMIN_SCOPE,
    referral: publicAdminStoreMarketingReferral(nextRecord),
    referrals: publicRows,
    auditKey,
    writeBudget: adminWriteBudget({ readOnly: false, kvWritesExpected: auditKey ? 2 : 1, kvListExpected: 0 })
  }, 200, env);
}

async function handleAdminStoreMarketingReferralDelete(request, env, body = {}, ctx = null) {
  const auth = await requireAdminSession(request, env, 'settings:publish', {
    accessScope: STORE_ADMIN_SCOPE,
    requireCsrf: true
  });
  if (!auth.ok) return auth.response;
  if (!env?.STORE_STATE) {
    return privateJsonResponse({ error: 'Store marketing storage unavailable' }, 503, env);
  }

  const code = normalizeAdminStoreMarketingCode(body.code);
  if (!code) {
    return privateJsonResponse({ error: 'Referral code is required.' }, 400, env);
  }

  const referrals = await readAdminStoreMarketingReferrals(env);
  const nextReferrals = referrals.filter((row) => row.code !== code);
  if (nextReferrals.length === referrals.length) {
    return privateJsonResponse({ error: 'Referral code not found.' }, 404, env);
  }
  if (nextReferrals.length === 0) {
    await env.STORE_STATE.delete(ADMIN_STORE_MARKETING_REFERRALS_KEY);
  } else {
    await env.STORE_STATE.put(ADMIN_STORE_MARKETING_REFERRALS_KEY, JSON.stringify(nextReferrals.map(publicAdminStoreMarketingReferral)));
  }
  const auditKey = await recordAdminAuditEvent(env, {
    action: 'store_marketing:referral_delete',
    adminEmail: auth.user.email,
    adminRole: auth.user.role,
    code
  });
  invalidateStoreReadCachesForMutation(env, ctx, 'marketing_referrals');

  return privateJsonResponse({
    success: true,
    user: auth.user,
    scope: STORE_ADMIN_SCOPE,
    deletedCode: code,
    referrals: nextReferrals.map(publicAdminStoreMarketingReferral),
    auditKey,
    writeBudget: adminWriteBudget({ readOnly: false, kvWritesExpected: auditKey ? 2 : 1, kvListExpected: 0 })
  }, 200, env);
}

function publicAdminStoreMarketingDraft(record = null) {
  if (!record || typeof record !== 'object') return null;
  return {
    draft: record.draft || {},
    revision: String(record.revision || ''),
    updatedAt: String(record.updatedAt || ''),
    updatedBy: String(record.updatedBy || ''),
    expiresAt: String(record.expiresAt || '')
  };
}

function normalizeAdminStoreMarketingDraft(draft = {}) {
  const source = draft && typeof draft === 'object' && !Array.isArray(draft) ? draft : {};
  const normalizeOptional = (value, label, maxLength = 120) => {
    const normalized = normalizeAdminPlainText(value || '', label, { maxLength });
    return normalized.ok ? normalized.value : '';
  };
  const referrer = normalizeAdminPlainText(source.referrer || source.name || '', 'Referrer name', { maxLength: 120 });
  if (!referrer.ok) return referrer;
  const normalized = {
    path: normalizeOptional(source.path || '/', 'Destination path', 2048) || '/',
    referrer: referrer.value,
    ref: normalizeAdminStoreMarketingCode(source.ref || source.code || referrer.value),
    source: normalizeOptional(source.source || source.utmSource, 'UTM source', 80),
    medium: normalizeOptional(source.medium || source.utmMedium, 'UTM medium', 80),
    campaign: normalizeOptional(source.campaign || source.utmCampaign, 'UTM campaign', 120),
    content: normalizeOptional(source.content || source.utmContent, 'UTM content', 120)
  };
  return { ok: true, value: normalized };
}

async function adminStoreMarketingDraftRevision(draft = {}) {
  return sha256HexString(JSON.stringify(draft));
}

async function handleAdminStoreMarketingDraftRead(request, env) {
  const auth = await requireAdminSession(request, env, 'store:read', { accessScope: STORE_ADMIN_SCOPE });
  if (!auth.ok) return auth.response;
  if (!env?.STORE_STATE) {
    return privateJsonResponse({ error: 'Store marketing storage unavailable' }, 503, env);
  }

  const draft = publicAdminStoreMarketingDraft(await env.STORE_STATE.get(ADMIN_STORE_MARKETING_DRAFT_KEY, { type: 'json' }));
  return privateJsonResponse({
    user: auth.user,
    scope: STORE_ADMIN_SCOPE,
    draft,
    ttlSeconds: ADMIN_STORE_MARKETING_DRAFT_TTL_SECONDS,
    writeBudget: adminReadBudget({ kvListExpected: 0 })
  }, 200, env);
}

async function handleAdminStoreMarketingDraftSave(request, env, body = {}) {
  const auth = await requireAdminSession(request, env, 'settings:publish', {
    accessScope: STORE_ADMIN_SCOPE,
    requireCsrf: true
  });
  if (!auth.ok) return auth.response;
  if (!env?.STORE_STATE) {
    return privateJsonResponse({ error: 'Store marketing storage unavailable' }, 503, env);
  }

  const normalized = normalizeAdminStoreMarketingDraft(body.draft || {});
  if (!normalized.ok) {
    return privateJsonResponse({ error: normalized.error }, 400, env);
  }
  const existing = publicAdminStoreMarketingDraft(await env.STORE_STATE.get(ADMIN_STORE_MARKETING_DRAFT_KEY, { type: 'json' }));
  const baseRevision = String(body.baseRevision || '').trim();
  if (existing?.revision && existing.revision !== baseRevision) {
    return privateJsonResponse({
      error: 'Shared draft changed since you loaded it.',
      code: 'draft_conflict',
      currentDraft: existing,
      writeBudget: adminReadBudget({ kvListExpected: 0 })
    }, 409, env);
  }

  const now = new Date().toISOString();
  const expiresAt = new Date(Date.now() + ADMIN_STORE_MARKETING_DRAFT_TTL_SECONDS * 1000).toISOString();
  const record = {
    version: 1,
    draft: normalized.value,
    revision: await adminStoreMarketingDraftRevision(normalized.value),
    updatedAt: now,
    updatedBy: auth.user.email,
    expiresAt
  };
  await env.STORE_STATE.put(ADMIN_STORE_MARKETING_DRAFT_KEY, JSON.stringify(record), {
    expirationTtl: ADMIN_STORE_MARKETING_DRAFT_TTL_SECONDS
  });
  const auditKey = await recordAdminAuditEvent(env, {
    action: 'store_marketing:draft_save',
    adminEmail: auth.user.email,
    adminRole: auth.user.role
  });

  return privateJsonResponse({
    success: true,
    user: auth.user,
    scope: STORE_ADMIN_SCOPE,
    draft: publicAdminStoreMarketingDraft(record),
    auditKey,
    writeBudget: adminWriteBudget({ readOnly: false, kvWritesExpected: auditKey ? 2 : 1, kvListExpected: 0 })
  }, 200, env);
}

async function handleAdminStoreMarketingDraftDelete(request, env) {
  const auth = await requireAdminSession(request, env, 'settings:publish', {
    accessScope: STORE_ADMIN_SCOPE,
    requireCsrf: true
  });
  if (!auth.ok) return auth.response;
  if (!env?.STORE_STATE) {
    return privateJsonResponse({ error: 'Store marketing storage unavailable' }, 503, env);
  }

  await env.STORE_STATE.delete(ADMIN_STORE_MARKETING_DRAFT_KEY);
  const auditKey = await recordAdminAuditEvent(env, {
    action: 'store_marketing:draft_delete',
    adminEmail: auth.user.email,
    adminRole: auth.user.role
  });

  return privateJsonResponse({
    success: true,
    user: auth.user,
    scope: STORE_ADMIN_SCOPE,
    draft: null,
    auditKey,
    writeBudget: adminWriteBudget({ readOnly: false, kvWritesExpected: auditKey ? 2 : 1, kvListExpected: 0 })
  }, 200, env);
}

function escapeCsvValue(value) {
  const text = String(value ?? '');
  return /[",\r\n]/.test(text)
    ? `"${text.replace(/"/g, '""')}"`
    : text;
}

function rebuildCsvReport(report = {}) {
  const header = Array.isArray(report.header) ? report.header : [];
  const rows = Array.isArray(report.rows) ? report.rows : [];
  const csvRows = [header, ...rows]
    .map((row) => (Array.isArray(row) ? row : []).map(escapeCsvValue).join(','));
  return {
    header,
    rows,
    csv: `${csvRows.join('\n')}\n`
  };
}

function storeFulfillmentRowsCsv(rows = []) {
  const header = [
    'order_token',
    'status',
    'created_at',
    'confirmed_at',
    'customer_email',
    'customer_name',
    'total_cents',
    'currency',
    'payment_status',
    'email_sent',
    'item_id',
    'sku',
    'item_name',
    'variant',
    'quantity',
    'subtotal_cents',
    'fulfillment_type',
    'shipping_required',
    'event_starts_at',
    'event_venue',
    'event_address',
    'check_in_available',
    'checked_in',
    'checked_in_quantity',
    'checked_in_at',
    'checked_in_by',
    'download_access_status',
    'download_access_expires_at',
    'download_access_expires_hours',
    'download_access_revoked_at',
    'download_access_updated_at',
    'download_access_updated_by'
  ];
  const csvRows = rows.map((row) => [
    row.orderToken,
    row.status,
    row.createdAt,
    row.confirmedAt,
    row.customerEmail,
    row.customerName,
    row.totalCents,
    row.currency,
    row.paymentStatus,
    row.emailSent ? 'yes' : 'no',
    row.itemId,
    row.sku,
    row.itemName,
    row.variantLabel,
    row.quantity,
    row.subtotalCents,
    row.fulfillmentType,
    row.shippingRequired ? 'yes' : 'no',
    row.eventStartsAt,
    row.eventVenue,
    row.eventAddress,
    row.checkInAvailable ? 'yes' : 'no',
    row.checkedIn ? 'yes' : 'no',
    row.checkedInQuantity,
    row.checkedInAt,
    row.checkedInBy,
    row.downloadAccessStatus,
    row.downloadAccessExpiresAt,
    row.downloadAccessExpiresHours,
    row.downloadAccessRevokedAt,
    row.downloadAccessUpdatedAt,
    row.downloadAccessUpdatedBy
  ]);
  return rebuildCsvReport({ header, rows: csvRows }).csv;
}

function storeAttendeeRowsCsv(rows = []) {
  const attendeeRows = rows.filter((row) => row.checkInAvailable === true);
  const header = [
    'event_starts_at',
    'event_venue',
    'event_address',
    'item_name',
    'variant',
    'order_token',
    'customer_name',
    'customer_email',
    'attendee_id',
    'attendee_name',
    'registration_answers',
    'attendee_answers',
    'quantity',
    'checked_in_quantity',
    'unchecked_quantity',
    'checked_in',
    'checked_in_at',
    'checked_in_by',
    'check_in_updated_at',
    'check_in_updated_by',
    'check_in_note'
  ];
  const formatAnswers = (answers) => (Array.isArray(answers) ? answers : []).map((answer) => ({
    id: String(answer?.id || ''),
    label: String(answer?.label || ''),
    value: answer?.value ?? '',
    ...(answer?.displayValue !== undefined ? { displayValue: answer.displayValue } : {})
  }));
  const csvRows = attendeeRows.flatMap((row) => {
    const quantity = Math.max(0, Number(row.quantity || 0) || 0);
    const checkedInQuantity = Math.max(0, Number(row.checkedInQuantity || 0) || 0);
    const attendees = Array.isArray(row.registration?.attendees) ? row.registration.attendees : [];
    const buildRow = (attendee = null) => {
      const attendeeCheckIn = attendee?.checkIn || {};
      const effectiveQuantity = attendee ? 1 : quantity;
      const effectiveCheckedQuantity = attendee ? (attendeeCheckIn.checkedIn === true ? 1 : 0) : checkedInQuantity;
      return [
      row.eventStartsAt,
      row.eventVenue,
      row.eventAddress,
      row.itemName,
      row.variantLabel,
      row.orderToken,
      row.customerName,
      row.customerEmail,
      attendee?.id || '',
      attendee?.name || '',
      JSON.stringify(formatAnswers(row.registration?.answers)),
      JSON.stringify(formatAnswers(attendee?.answers)),
      effectiveQuantity,
      Math.min(effectiveQuantity, effectiveCheckedQuantity),
      Math.max(0, effectiveQuantity - effectiveCheckedQuantity),
      (attendee ? attendeeCheckIn.checkedIn === true : row.checkedIn) ? 'yes' : 'no',
      attendee ? attendeeCheckIn.checkedInAt || '' : row.checkedInAt,
      attendee ? attendeeCheckIn.checkedInBy || '' : row.checkedInBy,
      attendee ? attendeeCheckIn.updatedAt || '' : row.checkInUpdatedAt,
      attendee ? attendeeCheckIn.updatedBy || '' : row.checkInUpdatedBy,
      attendee ? attendeeCheckIn.note || '' : row.checkInNote
      ];
    };
    return attendees.length > 0 ? attendees.map(buildRow) : [buildRow()];
  });
  return rebuildCsvReport({ header, rows: csvRows }).csv;
}

async function handleAdminStoreOrdersCsv(request, env, ctx = null) {
  const built = await buildAdminStoreOrdersPayload(request, env, { paginate: false, ctx });
  if (!built.ok) return built.response;
  const dateKey = getPlatformDateKey(env, new Date());
  return csvResponse(storeFulfillmentRowsCsv(built.payload.fulfillments), `store-orders-${dateKey}.csv`, env);
}

async function handleAdminStoreAttendeesCsv(request, env, ctx = null) {
  const built = await buildAdminStoreOrdersPayload(request, env, { paginate: false, ctx });
  if (!built.ok) return built.response;
  const dateKey = getPlatformDateKey(env, new Date());
  return csvResponse(storeAttendeeRowsCsv(built.payload.fulfillments), `store-attendees-${dateKey}.csv`, env);
}

function storeOrderReconciliationReview(order = {}) {
  const reasons = [];
  const orderStatus = String(order.status || '').trim();
  const payment = order.payment || {};
  const paymentRequired = payment.required === true;
  const totalCents = Math.max(0, Number(order.totals?.totalCents || 0) || 0);
  const paymentAmountCents = Math.max(0, Number(payment.amountCents || 0) || 0);
  const orderCurrency = String(order.totals?.currency || '').trim().toUpperCase();
  const paymentCurrency = String(payment.currency || '').trim().toUpperCase();
  const paymentStatus = String(payment.status || '').trim();

  if (totalCents !== paymentAmountCents) reasons.push('amount_mismatch');
  if (orderCurrency && paymentCurrency && orderCurrency !== paymentCurrency) reasons.push('currency_mismatch');
  if (paymentRequired && orderStatus === STORE_ORDER_STATUS_CONFIRMED && paymentStatus !== 'succeeded') reasons.push('confirmed_without_succeeded_payment');
  if (paymentRequired && paymentStatus === 'succeeded' && orderStatus !== STORE_ORDER_STATUS_CONFIRMED) reasons.push('succeeded_payment_without_confirmed_order');
  if (!paymentRequired && totalCents > 0) reasons.push('free_order_has_total');
  if (!paymentRequired && paymentStatus && paymentStatus !== 'not_required') reasons.push('free_order_payment_status_unexpected');
  if (orderStatus === STORE_ORDER_STATUS_PAYMENT_FAILED && paymentStatus !== STORE_ORDER_STATUS_PAYMENT_FAILED) reasons.push('failed_order_payment_status_mismatch');
  if (orderStatus === STORE_ORDER_STATUS_PAYMENT_PENDING && paymentRequired) reasons.push('payment_pending');

  return {
    needsReview: reasons.length > 0,
    reasons
  };
}

function storeOrderReconciliationRowsCsv(orders = []) {
  const header = [
    'order_token',
    'status',
    'created_at',
    'confirmed_at',
    'failed_at',
    'customer_email',
    'customer_name',
    'total_cents',
    'payment_amount_cents',
    'amount_match',
    'currency',
    'payment_currency',
    'currency_match',
    'payment_required',
    'payment_provider',
    'payment_status',
    'payment_intent_id',
    'charge_id',
    'balance_transaction_id',
    'card_address_line1_check',
    'card_address_postal_code_check',
    'card_cvc_check',
    'card_network_status',
    'card_risk_level',
    'card_outcome_type',
    'email_sent',
    'fulfillment_types',
    'physical_quantity',
    'digital_quantity',
    'ticket_quantity',
    'checked_in_quantity',
    'needs_review',
    'review_reason'
  ];
  const csvRows = orders.map((order) => {
    const payment = order.payment || {};
    const totalCents = Math.max(0, Number(order.totals?.totalCents || 0) || 0);
    const paymentAmountCents = Math.max(0, Number(payment.amountCents || 0) || 0);
    const currency = String(order.totals?.currency || '').trim().toUpperCase();
    const paymentCurrency = String(payment.currency || '').trim().toUpperCase();
    const review = storeOrderReconciliationReview(order);
    return [
      order.orderToken,
      order.status,
      order.createdAt,
      order.confirmedAt,
      order.failedAt,
      order.customer?.email,
      order.customer?.name,
      totalCents,
      paymentAmountCents,
      totalCents === paymentAmountCents ? 'yes' : 'no',
      currency,
      paymentCurrency,
      !currency || !paymentCurrency || currency === paymentCurrency ? 'yes' : 'no',
      payment.required === true ? 'yes' : 'no',
      payment.provider,
      payment.status,
      payment.paymentIntentId,
      payment.chargeId,
      payment.balanceTransactionId,
      payment.cardChecks?.addressLine1Check || '',
      payment.cardChecks?.addressPostalCodeCheck || '',
      payment.cardChecks?.cvcCheck || '',
      payment.cardChecks?.networkStatus || '',
      payment.cardChecks?.riskLevel || '',
      payment.cardChecks?.outcomeType || '',
      order.emailSent ? 'yes' : 'no',
      Array.isArray(order.fulfillmentTypes) ? order.fulfillmentTypes.join('|') : '',
      order.counts?.physicalItems || 0,
      order.counts?.digitalItems || 0,
      order.counts?.ticketItems || 0,
      order.counts?.checkedInItems || 0,
      review.needsReview ? 'yes' : 'no',
      review.reasons.join('|')
    ];
  });
  return rebuildCsvReport({ header, rows: csvRows }).csv;
}

async function handleAdminStoreReconciliationCsv(request, env) {
  const built = await buildAdminStoreOrdersPayload(request, env, { paginate: false });
  if (!built.ok) return built.response;
  const dateKey = getPlatformDateKey(env, new Date());
  return csvResponse(storeOrderReconciliationRowsCsv(built.payload.orders), `store-reconciliation-${dateKey}.csv`, env);
}

async function handleAdminStorePaymentReconciliation(request, env, body = {}) {
  const auth = await requireAdminSession(request, env, 'store:read', {
    accessScope: STORE_ADMIN_SCOPE,
    requireCsrf: true
  });
  if (!auth.ok) return auth.response;
  if (auth.user.role !== 'super_admin') {
    return privateJsonResponse({ error: 'Super-admin access required' }, 403, env);
  }
  const stripeSecretKey = getStripeKey(env);
  if (!stripeSecretKey) {
    return privateJsonResponse({ error: 'Stripe reconciliation is not configured' }, 503, env);
  }
  const batchSize = Math.max(1, Math.min(100, Math.trunc(Number(body.batchSize || 20) || 20)));
  const result = await reconcileIndexedStorePayments(env, {
    source: 'super_admin',
    force: true,
    batchSize,
    stripeSecretKey
  });
  const auditKey = await recordAdminAuditEvent(env, {
    action: 'store_payment_reconciliation:run',
    adminEmail: auth.user.email,
    adminRole: auth.user.role,
    scope: STORE_ADMIN_SCOPE,
    changedFields: [
      `processed:${Number(result.processed || 0)}`,
      `open:${Number(result.open || 0)}`,
      `resolved:${Number(result.resolved || 0)}`
    ]
  });
  return privateJsonResponse({
    success: result.attempted === true,
    result,
    stateKey: STORE_PAYMENT_RECONCILIATION_STATE_KEY,
    auditKey,
    readOnlyProcessorOperation: true
  }, result.skipped === 'processing_in_progress' ? 409 : 200, env);
}

function normalizeAdminAuditDate(value = '') {
  const text = String(value || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : '';
}

function adminAuditExportPrefix(request) {
  const url = new URL(request.url);
  const date = normalizeAdminAuditDate(url.searchParams.get('date'));
  return date ? `store-admin-audit:${date}:` : 'store-admin-audit:';
}

async function listAdminAuditEventKeys(env, prefix = 'store-admin-audit:') {
  if (!env?.STORE_STATE?.list) {
    return { ok: false, status: 503, error: 'Audit storage unavailable' };
  }

  const keys = [];
  let cursor = undefined;
  let listCalls = 0;
  let truncated = false;
  do {
    const listing = await env.STORE_STATE.list({
      prefix,
      cursor,
      limit: 1000
    });
    listCalls += 1;
    keys.push(...(Array.isArray(listing?.keys) ? listing.keys : []));
    cursor = listing?.cursor;
    truncated = keys.length >= MAX_ADMIN_AUDIT_EXPORT_EVENTS || listCalls >= 20;
    if (listing?.list_complete !== false || !cursor || truncated) break;
  } while (true);

  return { ok: true, keys: keys.slice(0, MAX_ADMIN_AUDIT_EXPORT_EVENTS), listCalls, truncated };
}

function adminAuditStringList(value) {
  return Array.isArray(value)
    ? value.map((entry) => String(entry || '').trim()).filter(Boolean).join('|')
    : String(value || '');
}

function adminAuditDetailsJson(event = {}) {
  const detail = { ...event };
  [
    'action',
    'createdAt',
    'adminEmail',
    'adminRole',
    'productId',
    'productIds',
    'variantId',
    'sku',
    'orderToken',
    'itemId',
    'fileKey',
    'githubPath',
    'githubPaths',
    'commitSha',
    'changedFields',
    'inventoryAction',
    'mutation',
    'rebuildTriggered',
    'expiresAt',
    'expiresHours',
    'checkedIn',
    'quantity'
  ].forEach((key) => {
    delete detail[key];
  });
  return Object.keys(detail).length ? JSON.stringify(detail) : '';
}

function adminAuditRowsCsv(rows = []) {
  const header = [
    'key',
    'created_at',
    'action',
    'admin_email',
    'admin_role',
    'product_id',
    'product_ids',
    'variant_id',
    'sku',
    'order_token',
    'item_id',
    'file_key',
    'github_path',
    'github_paths',
    'commit_sha',
    'changed_fields',
    'inventory_action',
    'mutation',
    'rebuild_triggered',
    'expires_at',
    'expires_hours',
    'checked_in',
    'quantity',
    'details_json'
  ];
  const csvRows = rows.map((row) => [
    row.key,
    row.createdAt,
    row.action,
    row.adminEmail,
    row.adminRole,
    row.productId,
    adminAuditStringList(row.productIds),
    row.variantId,
    row.sku,
    row.orderToken,
    row.itemId,
    row.fileKey,
    row.githubPath,
    adminAuditStringList(row.githubPaths),
    row.commitSha,
    adminAuditStringList(row.changedFields),
    row.inventoryAction,
    row.mutation,
    row.rebuildTriggered === true ? 'yes' : row.rebuildTriggered === false ? 'no' : '',
    row.expiresAt,
    row.expiresHours,
    row.checkedIn === true ? 'yes' : row.checkedIn === false ? 'no' : '',
    row.quantity,
    row.detailsJson
  ]);
  return rebuildCsvReport({ header, rows: csvRows }).csv;
}

async function buildAdminAuditExportRows(request, env) {
  const listed = await listAdminAuditEventKeys(env, adminAuditExportPrefix(request));
  if (!listed.ok) return listed;

  const rows = [];
  for (const key of listed.keys) {
    const keyName = String(key?.name || '').trim();
    if (!keyName) continue;
    const event = await env.STORE_STATE.get(keyName, { type: 'json' });
    if (!event || typeof event !== 'object') continue;
    rows.push({
      key: keyName,
      ...event,
      detailsJson: adminAuditDetailsJson(event)
    });
  }

  rows.sort((a, b) => {
    const byDate = String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    return byDate || String(b.key || '').localeCompare(String(a.key || ''));
  });

  return { ok: true, rows, page: { listed: listed.keys.length, returned: rows.length, listCalls: listed.listCalls, truncated: listed.truncated } };
}

async function buildAdminAuditSearchRows(request, env) {
  const listed = await listAdminAuditEventKeys(env, adminAuditExportPrefix(request));
  if (!listed.ok) return listed;

  const rows = [];
  let valueReads = 0;
  for (const key of listed.keys) {
    const keyName = String(key?.name || '').trim();
    if (!keyName) continue;
    const metadata = key?.metadata;
    if (metadata && typeof metadata === 'object' && metadata.createdAt && metadata.action) {
      rows.push({ ...metadata, key: keyName });
      continue;
    }
    const event = await env.STORE_STATE.get(keyName, { type: 'json' });
    valueReads += 1;
    if (!event || typeof event !== 'object') continue;
    rows.push(publicAdminAuditRow({ key: keyName, ...event }));
  }

  rows.sort((a, b) => {
    const byDate = String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    return byDate || String(b.key || '').localeCompare(String(a.key || ''));
  });

  return {
    ok: true,
    rows,
    page: {
      listed: listed.keys.length,
      returned: rows.length,
      listCalls: listed.listCalls,
      valueReads,
      truncated: listed.truncated
    }
  };
}

function adminAuditSearchValue(row = {}) {
  return [
    row.action,
    row.adminEmail,
    row.adminRole,
    row.productId,
    adminAuditStringList(row.productIds),
    row.variantId,
    row.sku,
    row.orderToken,
    row.itemId,
    row.fileKey,
    row.githubPath,
    row.commitSha,
    row.mutation
  ].map((value) => String(value || '').toLowerCase()).join(' ');
}

function publicAdminAuditRow(row = {}) {
  return {
    key: String(row.key || ''),
    createdAt: String(row.createdAt || ''),
    action: String(row.action || ''),
    adminEmail: String(row.adminEmail || ''),
    adminRole: String(row.adminRole || ''),
    productId: String(row.productId || ''),
    orderToken: String(row.orderToken || ''),
    itemId: String(row.itemId || ''),
    fileKey: String(row.fileKey || ''),
    mutation: String(row.mutation || ''),
    changedFields: Array.isArray(row.changedFields) ? row.changedFields.map(String).slice(0, 50) : []
  };
}

function adminAuditFiltersFromRequest(request) {
  const url = new URL(request.url);
  return {
    action: String(url.searchParams.get('action') || '').trim().toLowerCase().slice(0, 120),
    email: String(url.searchParams.get('email') || '').trim().toLowerCase().slice(0, 254),
    query: String(url.searchParams.get('q') || '').trim().toLowerCase().slice(0, 120)
  };
}

function filterAdminAuditRows(rows = [], filters = {}) {
  return rows.filter((row) => {
    if (filters.action && !String(row.action || '').toLowerCase().includes(filters.action)) return false;
    if (filters.email && String(row.adminEmail || '').toLowerCase() !== filters.email) return false;
    if (filters.query && !adminAuditSearchValue(row).includes(filters.query)) return false;
    return true;
  });
}

async function handleAdminAudit(request, env) {
  const auth = await requireAdminSession(request, env, 'store:read', { accessScope: STORE_ADMIN_SCOPE });
  if (!auth.ok) return auth.response;
  if (auth.user.role !== 'super_admin') {
    return privateJsonResponse({ error: 'Forbidden' }, 403, env);
  }
  const built = await buildAdminAuditSearchRows(request, env);
  if (!built.ok) {
    return privateJsonResponse({ error: built.error || 'Audit search unavailable' }, built.status || 503, env);
  }
  const url = new URL(request.url);
  const filters = adminAuditFiltersFromRequest(request);
  const size = url.searchParams.get('limit');
  const requestedLimit = Number.parseInt(size, 10);
  const limit = size === 'all' ? MAX_ADMIN_AUDIT_EXPORT_EVENTS
    : Math.max(1, Math.min(250, Number.isFinite(requestedLimit) ? requestedLimit : 100));
  const filtered = filterAdminAuditRows(built.rows, filters);
  return privateJsonResponse({
    rows: filtered.slice(0, limit).map(publicAdminAuditRow),
    page: {
      ...built.page,
      matched: filtered.length,
      returned: Math.min(filtered.length, limit),
      limit
    },
    filters,
    writeBudget: adminReadBudget({ kvListExpected: built.page.listCalls, kvReadsExpected: built.page.valueReads }),
    generatedAt: new Date().toISOString()
  }, 200, env);
}

async function handleAdminSessions(request, env) {
  const auth = await requireAdminSession(request, env, 'store:read', { accessScope: STORE_ADMIN_SCOPE });
  if (!auth.ok) return auth.response;
  if (auth.user.role !== 'super_admin') {
    return privateJsonResponse({ error: 'Forbidden' }, 403, env);
  }
  const sessions = await listAdminSessionReview(env);
  return privateJsonResponse({
    ...sessions,
    active: sessions.active.map((session) => ({
      ...session,
      current: session.id === auth.sessionId
    })),
    privacy: {
      storesFullIp: false,
      storesFullUserAgent: false,
      storesPreciseLocation: false,
      networkIdentifier: 'keyed fingerprint'
    },
    generatedAt: new Date().toISOString()
  }, 200, env);
}

async function handleAdminSessionRevoke(request, env, body = {}) {
  const auth = await requireAdminSession(request, env, 'settings:publish', {
    accessScope: STORE_ADMIN_SCOPE,
    requireCsrf: true
  });
  if (!auth.ok) return auth.response;
  if (auth.user.role !== 'super_admin') {
    return privateJsonResponse({ error: 'Forbidden' }, 403, env);
  }
  const revoked = await revokeAdminSessionById(env, body.id);
  if (!revoked.ok) {
    return privateJsonResponse({ error: revoked.error }, revoked.status || 400, env);
  }
  const auditKey = await recordAdminAuditEvent(env, {
    action: 'admin_session:revoke',
    adminEmail: auth.user.email,
    adminRole: auth.user.role,
    revokedAdminEmail: revoked.session.email,
    revokedSessionId: revoked.session.id.slice(0, 12),
    revokedSessionCreatedAt: revoked.session.createdAt
  });
  return privateJsonResponse({
    success: true,
    revoked: {
      email: revoked.session.email,
      id: revoked.session.id,
      createdAt: revoked.session.createdAt
    },
    auditKey,
    writeBudget: adminWriteBudget({ readOnly: false, kvWritesExpected: auditKey ? 1 : 0 })
  }, 200, env);
}

async function handleAdminAuditCsv(request, env) {
  const auth = await requireAdminSession(request, env, 'store:read', { accessScope: STORE_ADMIN_SCOPE });
  if (!auth.ok) return auth.response;
  if (auth.user.role !== 'super_admin') {
    return privateJsonResponse({ error: 'Forbidden' }, 403, env);
  }

  const built = await buildAdminAuditExportRows(request, env);
  if (!built.ok) {
    return privateJsonResponse({ error: built.error || 'Audit export unavailable' }, built.status || 503, env);
  }

  const dateKey = getPlatformDateKey(env, new Date());
  const rows = filterAdminAuditRows(built.rows, adminAuditFiltersFromRequest(request));
  return csvResponse(adminAuditRowsCsv(rows), `admin-audit-${dateKey}.csv`, env);
}

function normalizeAdminStoreCheckInIntent(body = {}, item = {}) {
  const action = String(body.action || '').trim().toLowerCase();
  const checkedIn = body.checkedIn === false || ['undo', 'reset', 'check_out', 'check-out', 'unchecked'].includes(action)
    ? false
    : true;
  const itemQuantity = getStoreItemQuantity(item);
  const parsedQuantity = Number.parseInt(String(body.quantity ?? itemQuantity), 10);
  const quantity = checkedIn
    ? Math.max(1, Math.min(itemQuantity, Number.isFinite(parsedQuantity) ? parsedQuantity : itemQuantity))
    : 0;
  return {
    checkedIn,
    quantity,
    note: String(body.note || '').trim().slice(0, 240)
  };
}

function normalizeAdminStoreDownloadAccessIntent(body = {}, _item = {}) {
  const requestedAction = String(body.action || '').trim().toLowerCase();
  const action = requestedAction === 'expire' ? 'revoke' : requestedAction;
  if (action !== 'revoke' && action !== 'reissue') {
    return { ok: false, error: 'Invalid download access action' };
  }
  return {
    ok: true,
    action
  };
}

async function handleAdminStoreDownloadAbuse(request, env) {
  const auth = await requireAdminSession(request, env, 'store:read', { accessScope: STORE_ADMIN_SCOPE });
  if (!auth.ok) return auth.response;
  const orderToken = String(new URL(request.url).searchParams.get('orderToken') || '').trim();
  if (!STORE_ORDER_TOKEN_PATTERN.test(orderToken)) {
    return privateJsonResponse({ error: 'Invalid Store order token' }, 400, env);
  }
  const summary = await env.STORE_STATE?.get(`download-abuse-summary:${orderToken}`, { type: 'json' }) || {};
  return privateJsonResponse({
    orderToken,
    failedAttempts: Math.max(0, Number(summary.failedAttempts || 0)),
    softLocks: Math.max(0, Number(summary.softLocks || 0)),
    lastFailedAt: String(summary.lastFailedAt || ''),
    lastLockedUntil: String(summary.lastLockedUntil || ''),
    policy: {
      failedAttemptLimit: STORE_DOWNLOAD_FAILURE_LIMIT,
      windowMinutes: STORE_DOWNLOAD_FAILURE_WINDOW_SECONDS / 60,
      softLockMinutes: STORE_DOWNLOAD_SOFT_LOCK_SECONDS / 60
    },
    privacy: {
      storesSignedUrls: false,
      storesRawIp: false,
      aggregateOnly: true
    },
    writeBudget: adminReadBudget({ kvReadsExpected: 1 })
  }, 200, env);
}

async function handleAdminStoreOrderDownloadAccess(request, env, body = {}, ctx = null) {
  const auth = await requireAdminSession(request, env, 'fulfillment:manage', {
    accessScope: STORE_ADMIN_SCOPE,
    requireCsrf: true
  });
  if (!auth.ok) return auth.response;

  const orderToken = String(body.orderToken || '').trim();
  if (!STORE_ORDER_TOKEN_PATTERN.test(orderToken)) {
    return privateJsonResponse({ error: 'Invalid Store order token' }, 400, env);
  }
  const loaded = await loadStoreOrderForRead(env, orderToken);
  if (!loaded.ok) {
    return privateJsonResponse({ error: loaded.error }, loaded.status || 404, env);
  }
  if (!isStoreOrderFulfillmentReady(loaded.storedOrder)) {
    return privateJsonResponse({ error: 'Store order is not ready for fulfillment' }, 409, env);
  }

  const match = findStoreFulfillmentItem(loaded.storedOrder, body.itemId || '');
  if (!match || !isStoreDownloadItem(match.item)) {
    return privateJsonResponse({ error: 'Store digital download item not found' }, 404, env);
  }

  const intent = normalizeAdminStoreDownloadAccessIntent(body, match.item);
  if (!intent.ok) {
    return privateJsonResponse({ error: intent.error }, 400, env);
  }

  const now = new Date().toISOString();
  const previousRecords = getStoreDownloadAccessRecords(loaded.storedOrder);
  const previousRecord = previousRecords[match.itemId] && typeof previousRecords[match.itemId] === 'object'
    ? previousRecords[match.itemId]
    : {};
  const nextRecord = {
    ...buildStoreDownloadAccessRecord(intent.action, previousRecord, match.item, auth, now),
    itemId: match.itemId
  };
  const updatedOrder = {
    ...loaded.storedOrder,
    downloadAccess: {
      ...previousRecords,
      [match.itemId]: nextRecord
    },
    updatedAt: now
  };
  const storageKey = getStoreOrderStorageKey(orderToken);
  await env.STORE_STATE.put(storageKey, JSON.stringify(updatedOrder));
  invalidateAdminStoreOrderScanCache(env, ctx);
  const auditKey = await recordAdminAuditEvent(env, {
    action: 'store_order:download_access',
    adminEmail: auth.user.email,
    adminRole: auth.user.role,
    orderToken,
    itemId: match.itemId,
    mutation: intent.action,
    revokedAt: nextRecord.revokedAt || '',
    linkTtlSeconds: STORE_FULFILLMENT_TOKEN_TTL_SECONDS
  });

  const order = buildAdminStoreOrderRecord(updatedOrder);
  const item = order.items.find((entry) => entry.id === match.itemId) || null;
  return privateJsonResponse({
    success: true,
    message: intent.action === 'revoke' ? 'Download access revoked.' : 'Download access refreshed.',
    order,
    fulfillment: item ? buildAdminStoreFulfillmentRow(order, item) : null,
    mutation: {
      orderToken,
      itemId: match.itemId,
      action: intent.action,
      revokedAt: nextRecord.revokedAt || '',
      linkTtlSeconds: STORE_FULFILLMENT_TOKEN_TTL_SECONDS
    },
    auditKey,
    writeBudget: adminWriteBudget({ readOnly: false, kvWritesExpected: 2 })
  }, 200, env);
}

async function handleAdminStoreOrderCheckIn(request, env, body = {}, ctx = null) {
  const auth = await requireAdminSession(request, env, 'fulfillment:manage', {
    accessScope: STORE_ADMIN_SCOPE,
    requireCsrf: true
  });
  if (!auth.ok) return auth.response;

  const orderToken = String(body.orderToken || '').trim();
  if (!STORE_ORDER_TOKEN_PATTERN.test(orderToken)) {
    return privateJsonResponse({ error: 'Invalid Store order token' }, 400, env);
  }
  const loaded = await loadStoreOrderForRead(env, orderToken);
  if (!loaded.ok) {
    return privateJsonResponse({ error: loaded.error }, loaded.status || 404, env);
  }
  if (!isStoreOrderFulfillmentReady(loaded.storedOrder)) {
    return privateJsonResponse({ error: 'Store order is not ready for fulfillment' }, 409, env);
  }

  const match = findStoreFulfillmentItem(loaded.storedOrder, body.itemId || '');
  if (!match || !isStoreTicketLikeItem(match.item)) {
    return privateJsonResponse({ error: 'Store ticket or RSVP item not found' }, 404, env);
  }

  const intent = normalizeAdminStoreCheckInIntent(body, match.item);
  const registrationAttendees = getStoreRegistrationAttendees(match.item);
  const requestedAttendeeId = String(body.attendeeId || '').trim();
  if (requestedAttendeeId && !registrationAttendees.some((attendee) => attendee.id === requestedAttendeeId)) {
    return privateJsonResponse({ error: 'Store RSVP attendee not found' }, 404, env);
  }
  const now = new Date().toISOString();
  const previousCheckIns = getStoreFulfillmentCheckIns(loaded.storedOrder);
  const previousRecord = previousCheckIns[match.itemId] && typeof previousCheckIns[match.itemId] === 'object'
    ? previousCheckIns[match.itemId]
    : {};
  const buildCheckInRecord = (previous = {}, attendeeId = '') => {
    const history = (Array.isArray(previous.history) ? previous.history : [])
      .slice(-9)
      .concat([{
        checkedIn: intent.checkedIn,
        quantity: intent.checkedIn ? 1 : 0,
        at: now,
        by: auth.user.email
      }]);
    return intent.checkedIn
      ? {
          ...previous,
          ...(attendeeId ? { attendeeId } : {}),
          checkedIn: true,
          quantity: 1,
          checkedInAt: previous.checkedInAt || now,
          checkedInBy: previous.checkedInBy || auth.user.email,
          checkedOutAt: '',
          checkedOutBy: '',
          updatedAt: now,
          updatedBy: auth.user.email,
          note: intent.note,
          history
        }
      : {
          ...previous,
          ...(attendeeId ? { attendeeId } : {}),
          checkedIn: false,
          quantity: 0,
          checkedInAt: '',
          checkedInBy: '',
          checkedOutAt: now,
          checkedOutBy: auth.user.email,
          updatedAt: now,
          updatedBy: auth.user.email,
          note: intent.note,
          history
        };
  };
  let nextRecord;
  if (registrationAttendees.length > 0) {
    const previousAttendeeRecords = previousRecord.attendees && typeof previousRecord.attendees === 'object' && !Array.isArray(previousRecord.attendees)
      ? previousRecord.attendees
      : {};
    const targetIds = requestedAttendeeId
      ? [requestedAttendeeId]
      : registrationAttendees.map((attendee) => attendee.id);
    const nextAttendeeRecords = {};
    const legacyState = normalizeStoreCheckInRecord(previousRecord, getStoreItemQuantity(match.item));
    registrationAttendees.forEach((attendee, attendeeIndex) => {
      const legacyAttendeeRecord = legacyState.checkedIn && attendeeIndex < legacyState.quantity
        ? { ...previousRecord, checkedIn: true, quantity: 1 }
        : {};
      const prior = previousAttendeeRecords[attendee.id] && typeof previousAttendeeRecords[attendee.id] === 'object'
        ? previousAttendeeRecords[attendee.id]
        : (Object.keys(previousAttendeeRecords).length === 0 ? legacyAttendeeRecord : {});
      nextAttendeeRecords[attendee.id] = targetIds.includes(attendee.id)
        ? buildCheckInRecord(prior, attendee.id)
        : { ...prior, attendeeId: attendee.id };
    });
    const checkedInQuantity = Object.values(nextAttendeeRecords).filter((record) => record.checkedIn === true).length;
    const history = (Array.isArray(previousRecord.history) ? previousRecord.history : [])
      .slice(-9)
      .concat([{
        checkedIn: intent.checkedIn,
        quantity: checkedInQuantity,
        attendeeId: requestedAttendeeId,
        at: now,
        by: auth.user.email
      }]);
    nextRecord = {
      ...previousRecord,
      itemId: match.itemId,
      attendees: nextAttendeeRecords,
      checkedIn: checkedInQuantity === registrationAttendees.length,
      quantity: checkedInQuantity,
      checkedInAt: checkedInQuantity === registrationAttendees.length ? (previousRecord.checkedInAt || now) : '',
      checkedInBy: checkedInQuantity === registrationAttendees.length ? (previousRecord.checkedInBy || auth.user.email) : '',
      updatedAt: now,
      updatedBy: auth.user.email,
      note: intent.note,
      history
    };
  } else {
    const itemRecord = buildCheckInRecord(previousRecord);
    nextRecord = {
      ...itemRecord,
      itemId: match.itemId,
      quantity: intent.checkedIn ? intent.quantity : 0
    };
  }
  const updatedOrder = {
    ...loaded.storedOrder,
    fulfillmentCheckIns: {
      ...previousCheckIns,
      [match.itemId]: nextRecord
    },
    updatedAt: now
  };
  const storageKey = getStoreOrderStorageKey(orderToken);
  await env.STORE_STATE.put(storageKey, JSON.stringify(updatedOrder));
  invalidateAdminStoreOrderScanCache(env, ctx);
  const auditKey = await recordAdminAuditEvent(env, {
    action: 'store_order:check_in',
    adminEmail: auth.user.email,
    adminRole: auth.user.role,
    orderToken,
    itemId: match.itemId,
    attendeeId: requestedAttendeeId,
    checkedIn: intent.checkedIn,
    quantity: requestedAttendeeId ? 1 : intent.quantity
  });

  const order = buildAdminStoreOrderRecord(updatedOrder);
  const item = order.items.find((entry) => entry.id === match.itemId) || null;
  return privateJsonResponse({
    success: true,
    order,
    fulfillment: item ? buildAdminStoreFulfillmentRow(order, item) : null,
    mutation: {
      orderToken,
      itemId: match.itemId,
      attendeeId: requestedAttendeeId,
      checkedIn: intent.checkedIn,
      quantity: requestedAttendeeId ? 1 : intent.quantity
    },
    auditKey,
    writeBudget: adminWriteBudget({ readOnly: false, kvWritesExpected: 2 })
  }, 200, env);
}

function formatIcsDate(date) {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function createCheckoutNonce() {
  if (typeof crypto?.randomUUID === 'function') {
    return crypto.randomUUID();
  }

  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function handleStoreCartValidate(request, env) {
  const parsedBody = await parseJsonRequestBody(request, env, {
    maxBytes: MAX_STANDARD_JSON_BODY_BYTES,
    privateResponse: true,
    emptyValue: {}
  });
  if (!parsedBody.ok) return parsedBody.response;

  const snapshot = await getEffectiveStoreCatalogSnapshot(env);
  const validation = validateStoreOrderDraft(parsedBody.body || {}, {
    env,
    snapshot,
    enforceSubmittedPrices: true,
    enforceInventory: false
  });
  let responseValidation = validation;
  let couponResult = { ok: true, coupon: null, discountCents: 0 };
  const couponCode = String(parsedBody.body?.couponCode || parsedBody.body?.coupon_code || '').trim();
  if (validation.valid && couponCode) {
    couponResult = await applyStoreCouponCode(env, couponCode, validation);
    if (couponResult.ok) {
      responseValidation = couponResult.validation;
    } else {
      responseValidation = {
        ...validation,
        valid: false,
        errors: [
          ...(validation.errors || []),
          {
            code: couponResult.code || 'coupon_invalid',
            message: couponResult.error || 'Coupon code is invalid.',
            couponCode: couponResult.couponCode || couponCode
          }
        ]
      };
    }
  }
  const status = responseValidation.valid ? 200 : (couponResult.status || 422);

  return privateJsonResponse({
    ok: responseValidation.valid,
    coupon: couponResult.ok ? couponResult.coupon : null,
    ...responseValidation
  }, status, env);
}

function buildStorePaymentIntentParams(orderDraft, orderToken, orderHash, env) {
  return {
    ...cardStatementFields(env.CARD_STATEMENT_NAME),
    amount: orderDraft.totals.totalCents,
    currency: orderDraft.currency.toLowerCase(),
    automatic_payment_methods: {
      enabled: true
    },
    metadata: {
      orderToken,
      orderHash,
      checkoutProvider: 'first_party',
      storeOrderVersion: String(STORE_ORDER_DRAFT_VERSION),
      email: orderDraft.customer.email || '',
      itemCount: String(orderDraft.totals.itemCount),
      couponCode: String(orderDraft.totals.couponCode || ''),
      discountCents: String(orderDraft.totals.discountCents || 0),
      tipPercent: String(orderDraft.totals.tipPercent || 0),
      tipAmountCents: String(orderDraft.totals.tipAmountCents || 0),
      requiresShipping: orderDraft.totals.requiresShipping ? 'true' : 'false',
      requiresTurnstile: orderDraft.totals.requiresTurnstile ? 'true' : 'false'
    }
  };
}

async function storeCheckoutSelection(items) {
  const selection = items.map((item) => [item.productId, item.sku, item.variantId || '', item.quantity, item.unitPriceCents])
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(selection)));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function handleStoreCheckoutHold(request, env, action) {
  if (getCheckoutProvider(env) !== 'first_party') return privateJsonResponse({ error: 'Not found' }, 404, env);
  const origin = requireTrustedSiteOrigin(request, env);
  if (!origin.ok) return origin.response;
  const rate = await checkRateLimit(request, env, { ...(action === 'hold' ? RATE_LIMITS.start : RATE_LIMITS.cartValidate), privateResponse: true });
  if (!rate.allowed) return rate.response;
  const parsed = await parseJsonRequestBody(request, env, { maxBytes: MAX_STANDARD_JSON_BODY_BYTES, privateResponse: true, emptyValue: {} });
  if (!parsed.ok) return parsed.response;
  const body = parsed.body || {};
  if (!CHECKOUT_ATTEMPT_PATTERN.test(body.attemptId || '')) return privateJsonResponse({ error: 'Invalid checkout attempt.' }, 400, env);
  if (!hasStoreInventoryCoordinator(env)) return privateJsonResponse({ error: 'Checkout inventory is unavailable.' }, 503, env);
  const payload = { attemptId: body.attemptId };
  if (action === 'hold') {
    const snapshot = await getEffectiveStoreCatalogSnapshot(env);
    const validation = validateStoreOrderDraft(body, { env, snapshot, enforceSubmittedPrices: true, enforceInventory: true, enforceEventRegistration: false });
    if (!validation.valid) return privateJsonResponse({ error: 'Your cart needs attention.', ...validation }, 422, env);
    // Only finite tickets are held while the buyer fills out contact/tax details.
    payload.counts = getStoreSkuReservationCounts(validation.items.filter((item) => item.fulfillmentType === 'ticket'));
    payload.selection = await storeCheckoutSelection(validation.items);
    payload.inventory = await buildStoreCatalogInventorySnapshot(env);
    payload.items = validation.items.map(({ productId, eventDetails }) => ({ productId, eventDetails }));
  }
  const result = await callStoreInventoryCoordinator(env, `/checkout-${action}`, payload);
  return privateJsonResponse({ ...result, ...(result.success && payload.items ? { items: payload.items } : {}) }, result.success ? 200 : result.status || 409, env);
}

async function handleStoreCheckoutIntent(request, env, ctx = null) {
  if (getCheckoutProvider(env) !== 'first_party') {
    return jsonResponse({ error: 'Not found' }, 404);
  }

  const trustedOrigin = requireTrustedSiteOrigin(request, env);
  if (!trustedOrigin.ok) return trustedOrigin.response;

  const rateLimit = await checkRateLimit(request, env, {
    ...RATE_LIMITS.start,
    privateResponse: true
  });
  if (!rateLimit.allowed) return rateLimit.response;

  const parsedBody = await parseJsonRequestBody(request, env, {
    maxBytes: MAX_STANDARD_JSON_BODY_BYTES,
    privateResponse: true,
    emptyValue: {}
  });
  if (!parsedBody.ok) return parsedBody.response;
  const body = parsedBody.body || {};

  const email = String(body?.customer?.email || body?.email || '').trim();
  if (email && !isValidEmail(email)) {
    return privateJsonResponse({ error: 'Invalid email format' }, 400, env);
  }
  const wantsAbandonedCartReminder = body.abandonedCartConsent === true ||
    String(body.abandonedCartConsent || '').trim().toLowerCase() === 'true';
  const abandonedCartEmail = normalizeAbandonedCartEmail(email);
  if (wantsAbandonedCartReminder && !abandonedCartEmail) {
    return privateJsonResponse({ error: 'Email is required for a checkout reminder.' }, 400, env);
  }

  const normalizedPreferredLang = normalizePreferredLang(body.preferredLang || body.lang);
  const normalizedShippingAddress = body.shippingAddress
    ? normalizeShippingDestination(body.shippingAddress)
    : { valid: false, destination: null };
  if (body.shippingAddress && !normalizedShippingAddress.valid) {
    return privateJsonResponse({ error: normalizedShippingAddress.error }, 400, env);
  }

  const normalizedBillingAddress = body.billingAddress
    ? normalizeTaxDestination(body.billingAddress)
    : { valid: false, destination: null };
  if (body.billingAddress && !normalizedBillingAddress.valid) {
    return privateJsonResponse({ error: normalizedBillingAddress.error }, 400, env);
  }

  if (!env.STORE_STATE) {
    return privateJsonResponse({ error: 'Order storage unavailable' }, 503, env);
  }

  const attemptId = String(body.attemptId || '');
  if (attemptId && !CHECKOUT_ATTEMPT_PATTERN.test(attemptId)) return privateJsonResponse({ error: 'Invalid checkout attempt.' }, 400, env);
  if (attemptId && !hasStoreInventoryCoordinator(env)) return privateJsonResponse({ error: 'Checkout inventory is unavailable.' }, 503, env);
  const orderToken = `store-order-${attemptId || createCheckoutNonce()}`;
  const storeCatalogSnapshot = await getEffectiveStoreCatalogSnapshot(env);
  let validation = validateStoreOrderDraft(body, {
    env,
    snapshot: storeCatalogSnapshot,
    enforceSubmittedPrices: true,
    enforceInventory: Boolean(attemptId),
    enforceEventRegistration: true
  });
  const couponCode = String(body.couponCode || body.coupon_code || '').trim();
  if (validation.valid && couponCode) {
    const couponResult = await applyStoreCouponCode(env, couponCode, validation);
    if (!couponResult.ok) {
      return privateJsonResponse({
        ok: false,
        code: couponResult.code || 'coupon_invalid',
        error: couponResult.error || 'Coupon code is invalid.',
        couponCode: couponResult.couponCode || couponCode
      }, couponResult.status || 422, env);
    }
    validation = couponResult.validation;
  }
  const softwareCheckout = hasSoftware(validation);
  if (softwareCheckout && (!attemptId || !email || !softwareLicensingEnabled(env) || !env.LICENSING_SERVICE || !env.LICENSING_ADMIN_SECRET || String(env.LICENSING_KEY_SECRET || '').length < 32)) return privateJsonResponse({ error: 'Software checkout is unavailable or requires an email and checkout attempt.' }, 422, env);
  let submittedShippingCents = Math.max(0, Number(body.shippingCents) || 0);
  if (softwareCheckout) {
    submittedShippingCents = 0;
    if (validation.totals.requiresShipping) {
      if (!normalizedShippingAddress.valid) return privateJsonResponse({ error: 'Shipping address required.' }, 422, env);
      const shipping = await quoteStoreShipment(env, buildStoreShippingTierSelection(validation), normalizedShippingAddress.destination, [], body.shippingOption || 'standard', []);
      if (!shipping.valid) return privateJsonResponse({ error: shipping.error }, 422, env);
      if (shipping.selectedOption !== (body.shippingOption || 'standard')) {
        return privateJsonResponse({ code: 'shipping_option_changed', error: 'Delivery options changed. Review shipping and retry.' }, 409, env);
      }
      submittedShippingCents = shipping.quote.shippingCents;
    }
  }
  const validatedTaxableSubtotalCents = getValidationTaxableSubtotalCents(validation);
  const normalizedShippingTaxAddress = body.shippingAddress
    ? normalizeTaxDestination(body.shippingAddress)
    : { valid: false, destination: null };
  const taxDestination = normalizedBillingAddress.valid
    ? normalizedBillingAddress.destination
    : (normalizedShippingTaxAddress.valid ? normalizedShippingTaxAddress.destination : null);
  let computedTaxCents = softwareCheckout ? 0 : Math.max(0, Number(body.taxCents) || 0);
  let computedTaxDetails = null;
  if ((taxDestination || softwareCheckout) && validatedTaxableSubtotalCents > 0) {
    try {
      const taxQuote = await quoteTax(env, {
        subtotalCents: validatedTaxableSubtotalCents,
        shippingCents: submittedShippingCents,
        destination: taxDestination
      });
      computedTaxCents = Math.max(0, Number(taxQuote.taxCents) || 0);
      computedTaxDetails = sanitizeStoredTaxDetails(taxQuote);
    } catch (error) {
      return privateJsonResponse({
        error: error instanceof Error ? error.message : 'Tax quote failed'
      }, 503, env);
    }
  }
  const draftResult = buildStoreOrderDraft(body, {
    env,
    validation,
    orderToken,
    preferredLang: normalizedPreferredLang,
    email,
    shippingAddress: body.shippingAddress || normalizedShippingAddress.destination,
    billingAddress: normalizedBillingAddress.valid ? normalizedBillingAddress.destination : null,
    shippingCents: submittedShippingCents,
    taxCents: computedTaxCents,
    tipPercent: body.tipPercent,
    shippingOption: body.shippingOption || 'standard',
    enforceSubmittedPrices: true,
    enforceInventory: false
  });

  if (!draftResult.ok) {
    return privateJsonResponse({
      ok: false,
      error: draftResult.error,
      ...draftResult.validation
    }, draftResult.status || 422, env);
  }

  const orderHash = await hashStoreOrderDraft(draftResult.orderDraft);
  const orderDraft = {
    ...draftResult.orderDraft,
    taxDetails: computedTaxDetails,
    orderHash
  };
  if (softwareCheckout) {
    try { softwareOrderSnapshot(orderDraft); }
    catch (error) { return privateJsonResponse({ error: error.message }, 422, env); }
  }
  const challenge = orderDraft.totals.requiresTurnstile
    ? await verifyTurnstile(request, env, body.turnstileToken || body['cf-turnstile-response'], {
        action: 'store_order',
        secretEnvNames: ['STORE_ORDER_TURNSTILE_SECRET_KEY', 'TURNSTILE_SECRET_KEY'],
        requiredEnvName: 'STORE_ORDER_TURNSTILE_REQUIRED',
        bypassEnvName: 'STORE_ORDER_TURNSTILE_BYPASS'
      })
    : { ok: true };
  if (!challenge.ok) {
    return privateJsonResponse({
      ok: false,
      code: challenge.code,
      error: challenge.error
    }, challenge.status || 400, env);
  }

  const storeOrderStorageKey = getStoreOrderStorageKey(orderToken);
  const buildStoredOrderBase = (inventoryReservationResult = null) => {
    const base = {
      version: STORE_ORDER_DRAFT_VERSION,
      orderToken,
      orderHash,
      checkoutProvider: 'first_party',
      ...(attemptId ? { checkoutAttemptId: attemptId } : {}),
      createdAt: orderDraft.createdAt,
      expiresAt: orderDraft.expiresAt,
      validationWarnings: draftResult.validation.warnings || []
    };
    if (inventoryReservationResult?.reservation) {
      base.inventoryReservation = inventoryReservationResult.reservation;
    }
    return base;
  };
  const abandonedCartReminder = wantsAbandonedCartReminder ? {
    consent: true,
    email: abandonedCartEmail,
    preferredLang: normalizedPreferredLang,
    amountCents: orderDraft.totals.totalCents,
    itemCount: orderDraft.totals.itemCount
  } : null;

  if (attemptId && orderDraft.totals.requiresPayment) {
    const publishableKey = getStripePublishableKey(env);
    const config = validateStripeCheckoutKeyPair(env, getStripeKey(env), publishableKey);
    if (!config.ok) return privateJsonResponse({ error: config.error }, config.status || 503, env);
    const counts = getStoreSkuReservationCounts(draftResult.validation.items);
    const order = { ...buildStoredOrderBase(), status: STORE_ORDER_STATUS_DRAFT, orderDraft,
      inventoryReservation: buildStoreInventoryReservation(orderToken, counts),
      ...(abandonedCartReminder ? { abandonedCart: abandonedCartReminder } : {}),
      payment: { required: true, provider: 'stripe', status: 'not_created', amountCents: orderDraft.totals.totalCents, currency: orderDraft.currency } };
    const result = await callStoreInventoryCoordinator(env, '/checkout-pay', {
      attemptId, order, counts, inventory: await buildStoreCatalogInventorySnapshot(env),
      selection: await storeCheckoutSelection(draftResult.validation.items), publishableKey,
      params: buildStorePaymentIntentParams(orderDraft, orderToken, orderHash, env)
    });
    if (result.success && abandonedCartReminder) queueAbandonedCheckoutFollowupQuietly(ctx, env, { ...order, status: STORE_ORDER_STATUS_PAYMENT_PENDING });
    invalidateAdminStoreOrderScanCache(env, ctx);
    return privateJsonResponse({ ok: result.success, checkoutProvider: 'first_party', ...result }, result.success ? 200 : result.status || 409, env);
  }

  if (!orderDraft.totals.requiresPayment) {
    const inventoryReservationResult = attemptId
      ? { success: true, reservation: buildStoreInventoryReservation(orderToken, getStoreSkuReservationCounts(draftResult.validation.items)) }
      : await saveStoreInventoryReservation(env, orderToken, draftResult.validation.items);
    if (!inventoryReservationResult?.success) {
      return privateJsonResponse({
        error: inventoryReservationResult?.error || 'Store inventory reservation failed',
        remaining: inventoryReservationResult?.remaining
      }, inventoryReservationResult?.status || 409, env);
    }

    const confirmedAt = new Date().toISOString();
    const inventoryCommit = attemptId ? { success: true } : await confirmOrClaimStoreInventoryReservation(
      env,
      orderToken,
      inventoryReservationResult.reservation
    );
    if (!inventoryCommit?.success) {
      await releaseStoreInventoryReservationQuietly(
        env,
        orderToken,
        'failed free Store order inventory commit',
        inventoryReservationResult.reservation
      );
      return privateJsonResponse({
        error: inventoryCommit?.error || 'Store inventory commit failed',
        remaining: inventoryCommit?.remaining
      }, inventoryCommit?.status || 409, env);
    }

    const storedOrderBase = buildStoredOrderBase(inventoryReservationResult);
    if (inventoryCommit.reservation) {
      storedOrderBase.inventoryReservation = inventoryCommit.reservation;
    }
    const confirmedOrderDraft = {
      ...orderDraft,
      status: STORE_ORDER_STATUS_CONFIRMED,
      confirmedAt
    };
    let storedOrder = {
      ...storedOrderBase,
      status: STORE_ORDER_STATUS_CONFIRMED,
      confirmedAt,
      orderDraft: confirmedOrderDraft,
      ...(abandonedCartReminder ? { abandonedCart: abandonedCartReminder } : {}),
      payment: {
        required: false,
        provider: null,
        status: 'not_required',
        valueTime: confirmedOrderDraft.valueTime || confirmedOrderDraft.createdAt,
        bookedAt: confirmedAt
      }
    };

    if (attemptId) {
      storedOrder.inventoryReservation = buildStoreInventoryReservation(orderToken, getStoreSkuReservationCounts(draftResult.validation.items), 'confirmed', confirmedAt);
      const result = await callStoreInventoryCoordinator(env, '/checkout-free', {
        attemptId, order: storedOrder, counts: getStoreSkuReservationCounts(draftResult.validation.items),
        inventory: await buildStoreCatalogInventorySnapshot(env), selection: await storeCheckoutSelection(draftResult.validation.items)
      });
      if (!result.success) return privateJsonResponse(result, result.status || 409, env);
      storedOrder = result.order;
    }

    await env.STORE_STATE.put(
      storeOrderStorageKey,
      JSON.stringify(storedOrder)
    );
    invalidateAdminStoreOrderScanCache(env, ctx);
    queueStoreOrderEmailIndexUpsert(ctx, env, storedOrder);
    queueStoreOrderEmailDeliveries(ctx, env, storedOrder);
    queueStoreEventRemindersQuietly(ctx, env, storedOrder);
    queueStoreEventFollowupsQuietly(ctx, env, storedOrder);

    return privateJsonResponse({
      ok: true,
      checkoutProvider: 'first_party',
      orderToken,
      orderHash,
      orderDraft: confirmedOrderDraft,
      totals: confirmedOrderDraft.totals,
      requiresPayment: false,
      requiresShipping: confirmedOrderDraft.totals.requiresShipping,
      requiresTurnstile: confirmedOrderDraft.totals.requiresTurnstile,
      nextAction: 'order_confirmed',
      payment: storedOrder.payment,
      warnings: draftResult.validation.warnings,
      expiresAt: confirmedOrderDraft.expiresAt
    }, 200, env);
  }

  const stripeSecretKey = getStripeKey(env);
  const stripePublishableKey = getStripePublishableKey(env);
  const stripeKeyValidation = validateStripeCheckoutKeyPair(env, stripeSecretKey, stripePublishableKey);
  if (!stripeKeyValidation.ok) {
    console.error('Stripe Store checkout configuration error:', stripeKeyValidation.log);
    return privateJsonResponse({
      error: stripeKeyValidation.error || 'Stripe checkout is not configured'
    }, stripeKeyValidation.status || 503, env);
  }

  const inventoryReservationResult = await saveStoreInventoryReservation(env, orderToken, draftResult.validation.items);
  if (!inventoryReservationResult?.success) {
    return privateJsonResponse({
      error: inventoryReservationResult?.error || 'Store inventory reservation failed',
      remaining: inventoryReservationResult?.remaining
    }, inventoryReservationResult?.status || 409, env);
  }

  const pendingOrderDraft = {
    ...orderDraft,
    status: STORE_ORDER_STATUS_PAYMENT_PENDING
  };
  const storedOrderBase = buildStoredOrderBase(inventoryReservationResult);
  const pendingStoredOrder = {
    ...storedOrderBase,
    status: STORE_ORDER_STATUS_DRAFT,
    orderDraft,
    ...(abandonedCartReminder ? { abandonedCart: abandonedCartReminder } : {}),
    payment: {
      required: true,
      provider: 'stripe',
      status: 'not_created',
      amountCents: orderDraft.totals.totalCents,
      currency: orderDraft.currency,
      valueTime: orderDraft.valueTime || orderDraft.createdAt,
      bookedAt: new Date().toISOString()
    }
  };

  await env.STORE_STATE.put(
    storeOrderStorageKey,
    JSON.stringify(pendingStoredOrder),
    { expirationTtl: STORE_ORDER_DRAFT_TTL_SECONDS }
  );

  const stripe = createStoreStripeClient(env, stripeSecretKey, {
    operation: 'checkout_payment_intent',
    orderToken,
    intent: 'create',
    valueTime: pendingOrderDraft.valueTime || pendingOrderDraft.createdAt
  });
  const paymentIntentParams = buildStorePaymentIntentParams(orderDraft, orderToken, orderHash, env);
  let paymentIntent;
  try {
    paymentIntent = await stripe.paymentIntents.create(paymentIntentParams, {
      idempotencyKey: `store-order:${orderToken}`
    });
  } catch (stripeErr) {
    await env.STORE_STATE.delete(storeOrderStorageKey);
    await releaseStoreInventoryReservationQuietly(
      env,
      orderToken,
      'Stripe Store PaymentIntent creation failure',
      inventoryReservationResult.reservation
    );
    console.error('Stripe Store PaymentIntent error:', stripeErrorLogContext(stripeErr));
    return privateJsonResponse({ error: 'Failed to create payment intent' }, 500, env);
  }

  if (paymentIntent?.error || !paymentIntent?.id || !paymentIntent?.client_secret) {
    await env.STORE_STATE.delete(storeOrderStorageKey);
    await releaseStoreInventoryReservationQuietly(
      env,
      orderToken,
      'invalid Stripe Store PaymentIntent response',
      inventoryReservationResult.reservation
    );
    console.error('Stripe Store PaymentIntent error:', stripeErrorLogContext(paymentIntent?.error || paymentIntent));
    return privateJsonResponse({ error: 'Failed to create payment intent' }, 500, env);
  }

  const storedOrder = {
    ...storedOrderBase,
    status: STORE_ORDER_STATUS_PAYMENT_PENDING,
    orderDraft: pendingOrderDraft,
    ...(abandonedCartReminder ? { abandonedCart: abandonedCartReminder } : {}),
    payment: {
      required: true,
      provider: 'stripe',
      status: String(paymentIntent.status || 'requires_payment_method'),
      paymentIntentId: paymentIntent.id,
      amountCents: pendingOrderDraft.totals.totalCents,
      currency: pendingOrderDraft.currency,
      valueTime: stripeTimestampIso(paymentIntent.created, pendingOrderDraft.valueTime || pendingOrderDraft.createdAt),
      bookedAt: new Date().toISOString(),
      ...(Number(paymentIntent.created) > 0
        ? { processorCreatedAt: stripeTimestampIso(paymentIntent.created) }
        : {})
    }
  };

  await env.STORE_STATE.put(
    storeOrderStorageKey,
    JSON.stringify(storedOrder),
    { expirationTtl: STORE_ORDER_DRAFT_TTL_SECONDS }
  );
  invalidateAdminStoreOrderScanCache(env, ctx);
  if (abandonedCartReminder) {
    queueAbandonedCheckoutFollowupQuietly(ctx, env, storedOrder);
  }

  return privateJsonResponse({
    ok: true,
    checkoutProvider: 'first_party',
    checkoutUiMode: 'payment_intent',
    orderToken,
    orderHash,
    orderDraft: pendingOrderDraft,
    totals: pendingOrderDraft.totals,
    requiresPayment: true,
    requiresShipping: pendingOrderDraft.totals.requiresShipping,
    requiresTurnstile: pendingOrderDraft.totals.requiresTurnstile,
    nextAction: 'confirm_payment',
    paymentIntentId: paymentIntent.id,
    clientSecret: paymentIntent.client_secret,
    publishableKey: stripePublishableKey,
    payment: storedOrder.payment,
    warnings: draftResult.validation.warnings,
    expiresAt: pendingOrderDraft.expiresAt
  }, 200, env);
}

function buildStoreShippingTierSelection(validation = {}) {
  return {
    selectedTiers: (validation.items || [])
      .filter((item) => item.shippable === true)
      .map((item) => ({
        qty: Number(item.quantity || 0) || 0,
        tier: {
          id: item.sku || item.variantId || item.productId || 'store-item',
          category: 'physical',
          shipping: item.shipping || null
        }
      }))
  };
}

function getStorePaymentIntentMetadata(paymentIntent = {}) {
  const metadata = paymentIntent?.metadata && typeof paymentIntent.metadata === 'object'
    ? paymentIntent.metadata
    : {};

  return {
    orderToken: String(metadata.orderToken || '').trim(),
    orderHash: String(metadata.orderHash || '').trim(),
    checkoutProvider: String(metadata.checkoutProvider || '').trim(),
    storeOrderVersion: String(metadata.storeOrderVersion || '').trim(),
    email: String(metadata.email || '').trim()
  };
}

function isStorePaymentIntent(paymentIntent = {}) {
  const metadata = getStorePaymentIntentMetadata(paymentIntent);
  return metadata.checkoutProvider === 'first_party' && metadata.orderToken.startsWith('store-order-');
}

function storePaymentIntentAmountCents(paymentIntent = {}) {
  return Math.trunc(Number(paymentIntent?.amount ?? 0) || 0);
}

function storePaymentIntentCurrency(paymentIntent = {}) {
  return String(paymentIntent?.currency || '').trim().toUpperCase();
}

function getStorePaymentFailureMessage(paymentIntent = {}) {
  const error = paymentIntent?.last_payment_error;
  if (!error) return 'Payment failed';
  return String(error.message || error.code || error.type || 'Payment failed').trim() || 'Payment failed';
}

function storeOrderSettlementError(error, status = 409, outcome = 'store_order_rejected', orderToken = '') {
  return {
    ok: false,
    status,
    error,
    outcome,
    orderToken
  };
}

async function loadStorePaymentOrder(env, orderToken) {
  if (!env.STORE_STATE) {
    return storeOrderSettlementError('Order storage unavailable', 503, 'store_order_storage_unavailable', orderToken);
  }

  const storageKey = getStoreOrderStorageKey(orderToken);
  if (!storageKey) {
    return storeOrderSettlementError('Missing Store order token', 400, 'store_order_rejected', orderToken);
  }

  let storedOrder = await env.STORE_STATE.get(storageKey, { type: 'json' });
  if (!storedOrder) {
    return storeOrderSettlementError('Store order not found', 404, 'store_order_not_found', orderToken);
  }

  // KV can serve the pre-provider checkpoint for up to its cache TTL. Resolve
  // only a missing identity from the existing checkout authority, then apply
  // the same strict webhook checks. A conflicting nonempty identity still fails.
  if (!storedOrder.payment?.paymentIntentId && storedOrder.status !== STORE_ORDER_STATUS_CONFIRMED &&
      storedOrder.checkoutAttemptId && orderToken === `store-order-${storedOrder.checkoutAttemptId}`) {
    const current = await callStoreInventoryCoordinator(env,'/checkout-payment',{attemptId:storedOrder.checkoutAttemptId});
    if (!current.success || !current.order || current.order.orderToken !== orderToken || current.order.orderHash !== storedOrder.orderHash) {
      return storeOrderSettlementError('Store payment checkpoint unavailable',503,'store_order_pending_resolution',orderToken);
    }
    storedOrder=current.order;
  }
  return {
    ok: true,
    storageKey,
    storedOrder
  };
}

function validateStorePaymentIntentForOrder(paymentIntent = {}, storedOrder = {}, metadata = {}) {
  const orderToken = metadata.orderToken;
  if (metadata.storeOrderVersion && metadata.storeOrderVersion !== String(STORE_ORDER_DRAFT_VERSION)) {
    return storeOrderSettlementError('Store order version mismatch', 409, 'store_order_rejected', orderToken);
  }

  if (storedOrder.checkoutProvider !== 'first_party') {
    return storeOrderSettlementError('Store order provider mismatch', 409, 'store_order_rejected', orderToken);
  }

  if (String(storedOrder.orderToken || '') !== orderToken) {
    return storeOrderSettlementError('Store order token mismatch', 409, 'store_order_rejected', orderToken);
  }

  if (metadata.orderHash && String(storedOrder.orderHash || '') !== metadata.orderHash) {
    return storeOrderSettlementError('Store order hash mismatch', 409, 'store_order_rejected', orderToken);
  }

  if (metadata.orderHash && String(storedOrder.orderDraft?.orderHash || '') !== metadata.orderHash) {
    return storeOrderSettlementError('Store order draft hash mismatch', 409, 'store_order_rejected', orderToken);
  }

  const expectedPaymentIntentId = String(storedOrder.payment?.paymentIntentId || '').trim();
  const actualPaymentIntentId = stripeObjectId(paymentIntent);
  if (!expectedPaymentIntentId || !actualPaymentIntentId || expectedPaymentIntentId !== actualPaymentIntentId) {
    return storeOrderSettlementError('Store PaymentIntent mismatch', 409, 'store_order_rejected', orderToken);
  }

  const expectedAmountCents = Math.trunc(Number(
    storedOrder.payment?.amountCents ?? storedOrder.orderDraft?.totals?.totalCents ?? 0
  ) || 0);
  const actualAmountCents = storePaymentIntentAmountCents(paymentIntent);
  if (expectedAmountCents !== actualAmountCents) {
    return storeOrderSettlementError('Store PaymentIntent amount mismatch', 409, 'store_order_rejected', orderToken);
  }

  const expectedCurrency = String(storedOrder.payment?.currency || storedOrder.orderDraft?.currency || '').trim().toUpperCase();
  const actualCurrency = storePaymentIntentCurrency(paymentIntent);
  if (expectedCurrency && actualCurrency && expectedCurrency !== actualCurrency) {
    return storeOrderSettlementError('Store PaymentIntent currency mismatch', 409, 'store_order_rejected', orderToken);
  }

  return { ok: true };
}

function stripeTimestampIso(value, fallback = '') {
  const epochSeconds = Math.trunc(Number(value || 0) || 0);
  return epochSeconds > 0 ? new Date(epochSeconds * 1000).toISOString() : fallback;
}

function buildStorePaymentSnapshot(storedOrder = {}, paymentIntent = {}, status, settledAt) {
  const financials = extractStripePaymentIntentFinancials(paymentIntent);
  const cardChecks = extractStripePaymentIntentCardChecks(paymentIntent);
  const processorCreatedAt = stripeTimestampIso(paymentIntent?.created, storedOrder.payment?.processorCreatedAt || '');
  const valueTime = processorCreatedAt || storedOrder.payment?.valueTime || storedOrder.orderDraft?.valueTime || storedOrder.createdAt || settledAt;
  const payment = {
    ...(storedOrder.payment || {}),
    required: true,
    provider: 'stripe',
    status,
    paymentIntentId: stripeObjectId(paymentIntent),
    amountCents: storePaymentIntentAmountCents(paymentIntent),
    currency: storePaymentIntentCurrency(paymentIntent) || storedOrder.payment?.currency || storedOrder.orderDraft?.currency || 'USD',
    valueTime,
    bookedAt: settledAt,
    webhookSettledAt: settledAt,
    ...(processorCreatedAt ? { processorCreatedAt } : {})
  };

  if (status === 'succeeded') {
    payment.confirmedAt = settledAt;
    delete payment.failedAt;
    delete payment.lastPaymentError;
  }
  if (status === 'payment_failed') {
    payment.failedAt = settledAt;
    payment.lastPaymentError = getStorePaymentFailureMessage(paymentIntent);
    delete payment.confirmedAt;
  }
  if (financials) {
    payment.stripeFinancials = financials;
    if (financials.chargeId) payment.chargeId = financials.chargeId;
    if (financials.balanceTransactionId) payment.balanceTransactionId = financials.balanceTransactionId;
    if (financials.availableAt) payment.processorAvailabilityAt = financials.availableAt;
  }
  if (cardChecks) {
    payment.cardChecks = cardChecks;
  }

  return {
    payment,
    financials
  };
}

async function confirmStorePaymentIntentOrder(paymentIntent, env, ctx = null) {
  const metadata = getStorePaymentIntentMetadata(paymentIntent);
  const loaded = await loadStorePaymentOrder(env, metadata.orderToken);
  if (!loaded.ok) return loaded;

  const validation = validateStorePaymentIntentForOrder(paymentIntent, loaded.storedOrder, metadata);
  if (!validation.ok) return validation;

  if (String(paymentIntent?.status || '') !== 'succeeded') {
    return storeOrderSettlementError('Store PaymentIntent has not succeeded', 409, 'store_order_rejected', metadata.orderToken);
  }

  if (hasSoftware(loaded.storedOrder.orderDraft)) {
    try {
      const verified = await callSoftwareBilling(env, metadata.orderToken, 'payment');
      if (!verified.paymentIntent) return storeOrderSettlementError('Software payment is not settled', 409, 'software_payment_pending', metadata.orderToken);
      paymentIntent = verified.paymentIntent;
    } catch (error) { return storeOrderSettlementError(error.message, error.status || 503, 'software_fulfillment_pending', metadata.orderToken); }
  }

  const alreadyConfirmed = loaded.storedOrder.status === STORE_ORDER_STATUS_CONFIRMED;
  const confirmedAt = loaded.storedOrder.confirmedAt || new Date().toISOString();
  const inventoryCommit = alreadyConfirmed
    ? { success: true, reservation: loaded.storedOrder.inventoryReservation || null }
    : loaded.storedOrder.checkoutAttemptId
      ? await callStoreInventoryCoordinator(env, '/checkout-confirm', { attemptId: loaded.storedOrder.checkoutAttemptId })
      : await confirmOrClaimStoreInventoryReservation(
        env,
        metadata.orderToken,
        loaded.storedOrder.inventoryReservation
      );
  if (!inventoryCommit?.success) {
    return storeOrderSettlementError(
      inventoryCommit?.error || 'Store inventory commit failed',
      inventoryCommit?.status || 409,
      'store_order_inventory_rejected',
      metadata.orderToken
    );
  }

  const settlementPaymentIntent = await enrichStripePaymentIntentForSettlement(paymentIntent, env);
  const snapshot = buildStorePaymentSnapshot(loaded.storedOrder, settlementPaymentIntent, 'succeeded', confirmedAt);
  const paymentCustomer = extractStorePaymentIntentCustomer(settlementPaymentIntent);
  const updatedOrder = {
    ...loaded.storedOrder,
    status: STORE_ORDER_STATUS_CONFIRMED,
    confirmedAt,
    updatedAt: new Date().toISOString(),
    orderDraft: {
      ...(loaded.storedOrder.orderDraft || {}),
      customer: mergeStoreOrderCustomer(loaded.storedOrder, paymentCustomer),
      status: STORE_ORDER_STATUS_CONFIRMED,
      confirmedAt
    },
    payment: snapshot.payment,
    stripePaymentIntentId: snapshot.payment.paymentIntentId
  };
  if (snapshot.financials?.chargeId) updatedOrder.stripeChargeId = snapshot.financials.chargeId;
  if (snapshot.financials?.balanceTransactionId) updatedOrder.stripeBalanceTransactionId = snapshot.financials.balanceTransactionId;
  if (inventoryCommit.reservation) updatedOrder.inventoryReservation = inventoryCommit.reservation;
  else if (loaded.storedOrder.checkoutAttemptId && loaded.storedOrder.inventoryReservation) {
    updatedOrder.inventoryReservation = buildStoreInventoryReservation(metadata.orderToken, loaded.storedOrder.inventoryReservation.counts, 'confirmed', confirmedAt);
  }
  delete updatedOrder.failedAt;
  delete updatedOrder.orderDraft.failedAt;

  await env.STORE_STATE.put(loaded.storageKey, JSON.stringify(updatedOrder));
  invalidateAdminStoreOrderScanCache(env, ctx);
  await deleteAbandonedCheckoutFollowup(env, metadata.orderToken, { reason: 'completed' });
  queueStoreOrderEmailIndexUpsert(ctx, env, updatedOrder);
  queueStoreOrderEmailDeliveries(ctx, env, updatedOrder);
  queueStoreEventRemindersQuietly(ctx, env, updatedOrder);
  queueStoreEventFollowupsQuietly(ctx, env, updatedOrder);

  return {
    ok: true,
    status: 200,
    outcome: alreadyConfirmed ? 'store_order_already_confirmed' : 'store_order_confirmed',
    orderToken: metadata.orderToken,
    response: {
      received: true,
      storeOrder: 'confirmed'
    }
  };
}

async function failStorePaymentIntentOrder(paymentIntent, env, ctx = null) {
  const metadata = getStorePaymentIntentMetadata(paymentIntent);
  const loaded = await loadStorePaymentOrder(env, metadata.orderToken);
  if (!loaded.ok) return loaded;

  const validation = validateStorePaymentIntentForOrder(paymentIntent, loaded.storedOrder, metadata);
  if (!validation.ok) return validation;

  if (loaded.storedOrder.status === STORE_ORDER_STATUS_CONFIRMED) {
    return {
      ok: true,
      status: 200,
      outcome: 'store_order_already_confirmed',
      orderToken: metadata.orderToken,
      response: {
        received: true,
        storeOrder: 'confirmed'
      }
    };
  }

  if (loaded.storedOrder.checkoutAttemptId) {
    if (paymentIntent.status !== 'canceled') {
      // A declined PaymentIntent remains payable. Keep its capacity and let the
      // buyer retry the existing Element until expiry/cancellation.
      return { ok: true, status: 200, outcome: 'store_order_payment_retryable', orderToken: metadata.orderToken, response: { received: true } };
    }
    const result = await callStoreInventoryCoordinator(env, '/checkout-release', { attemptId: loaded.storedOrder.checkoutAttemptId });
    if (!result.success) return storeOrderSettlementError(result.error, 409, 'store_order_pending_resolution', metadata.orderToken);
    await deleteAbandonedCheckoutFollowup(env, metadata.orderToken, { reason: 'canceled' });
    return { ok: true, status: 200, outcome: 'store_order_payment_canceled', orderToken: metadata.orderToken, response: { received: true } };
  }

  const failedAt = new Date().toISOString();
  const inventoryRelease = await releaseStoreInventoryReservationQuietly(
    env,
    metadata.orderToken,
    'failed Store payment inventory reservation',
    loaded.storedOrder.inventoryReservation
  );
  const settlementPaymentIntent = await enrichStripePaymentIntentForSettlement(paymentIntent, env);
  const snapshot = buildStorePaymentSnapshot(loaded.storedOrder, settlementPaymentIntent, 'payment_failed', failedAt);
  const updatedOrder = {
    ...loaded.storedOrder,
    status: STORE_ORDER_STATUS_PAYMENT_FAILED,
    failedAt,
    updatedAt: failedAt,
    orderDraft: {
      ...(loaded.storedOrder.orderDraft || {}),
      status: STORE_ORDER_STATUS_PAYMENT_FAILED,
      failedAt
    },
    payment: snapshot.payment,
    stripePaymentIntentId: snapshot.payment.paymentIntentId
  };
  if (snapshot.financials?.chargeId) updatedOrder.stripeChargeId = snapshot.financials.chargeId;
  if (snapshot.financials?.balanceTransactionId) updatedOrder.stripeBalanceTransactionId = snapshot.financials.balanceTransactionId;
  if (inventoryRelease?.reservation) updatedOrder.inventoryReservation = inventoryRelease.reservation;

  await env.STORE_STATE.put(
    loaded.storageKey,
    JSON.stringify(updatedOrder),
    { expirationTtl: STORE_ORDER_DRAFT_TTL_SECONDS }
  );
  invalidateAdminStoreOrderScanCache(env, ctx);

  return {
    ok: true,
    status: 200,
    outcome: 'store_order_payment_failed',
    orderToken: metadata.orderToken,
    response: {
      received: true,
      storeOrder: 'payment_failed'
    }
  };
}

async function handleShippingQuote(request, env) {
  const trustedOrigin = requireTrustedSiteOrigin(request, env);
  if (!trustedOrigin.ok) return trustedOrigin.response;

  const rateLimit = await checkRateLimit(request, env, RATE_LIMITS.shipping);
  if (!rateLimit.allowed) return rateLimit.response;

  const parsedBody = await parseJsonRequestBody(request, env, {
    maxBytes: MAX_STANDARD_JSON_BODY_BYTES,
    privateResponse: true
  });
  if (!parsedBody.ok) return parsedBody.response;
  const body = parsedBody.body;

  const normalizedDestination = normalizeShippingDestination(
    body?.shippingAddress || body?.destination || body?.address || {}
  );
  if (!normalizedDestination.valid) {
    return privateJsonResponse({ error: normalizedDestination.error }, 400, env);
  }

  const storeCatalogSnapshot = await getEffectiveStoreCatalogSnapshot(env);
  const validation = validateStoreOrderDraft(body || {}, {
    env,
    snapshot: storeCatalogSnapshot,
    enforceSubmittedPrices: true,
    enforceInventory: false
  });
  if (!validation.valid) {
    return privateJsonResponse({
      ok: false,
      error: 'Store cart is invalid.',
      validation
    }, 422, env);
  }

  if (!validation.totals.requiresShipping) {
    return privateJsonResponse({
      quotes: [],
      totalShippingCents: 0,
      shippingAddress: normalizedDestination.destination
    }, 200, env);
  }

  const quote = await quoteStoreShipment(
    env,
    buildStoreShippingTierSelection(validation),
    normalizedDestination.destination,
    [],
    body?.shippingOption || 'standard',
    []
  );
  if (!quote.valid) {
    return privateJsonResponse({ error: quote.error }, 400, env);
  }

  const quotes = [{
    scope: 'store',
    shippingCents: quote.quote.shippingCents,
    source: quote.quote.source,
    carrier: quote.quote.carrier,
    service: quote.quote.service,
    domestic: quote.quote.domestic,
    availableOptions: quote.availableOptions,
    defaultOption: quote.defaultOption,
    selectedOption: quote.selectedOption,
    shipment: quote.shipment
  }];

  return privateJsonResponse({
    quotes,
    totalShippingCents: quotes.reduce((sum, quote) => sum + (Number(quote.shippingCents) || 0), 0),
    shippingAddress: normalizedDestination.destination
  }, 200, env);
}

async function handleTaxQuote(request, env) {
  const trustedOrigin = requireTrustedSiteOrigin(request, env);
  if (!trustedOrigin.ok) return trustedOrigin.response;

  const rateLimit = await checkRateLimit(request, env, RATE_LIMITS.tax);
  if (!rateLimit.allowed) return rateLimit.response;

  const parsedBody = await parseJsonRequestBody(request, env, {
    maxBytes: MAX_STANDARD_JSON_BODY_BYTES,
    privateResponse: true
  });
  if (!parsedBody.ok) return parsedBody.response;

  const body = parsedBody.body || {};
  const subtotalCents = Math.max(0, Number(body.subtotalCents) || 0);
  const shippingCents = Math.max(0, Number(body.shippingCents) || 0);

  if (!Number.isFinite(subtotalCents) || subtotalCents <= 0) {
    return privateJsonResponse({ error: 'Subtotal is required' }, 400, env);
  }

  const normalizedBillingAddress = body.billingAddress
    ? normalizeTaxDestination(body.billingAddress)
    : { valid: false, destination: null };
  if (body.billingAddress && !normalizedBillingAddress.valid) {
    return privateJsonResponse({ error: normalizedBillingAddress.error }, 400, env);
  }

  const normalizedShippingTaxAddress = body.shippingAddress
    ? normalizeTaxDestination(body.shippingAddress)
    : { valid: false, destination: null };
  if (body.shippingAddress && !normalizedShippingTaxAddress.valid) {
    return privateJsonResponse({ error: normalizedShippingTaxAddress.error }, 400, env);
  }

  const taxDestination = normalizedBillingAddress.valid
    ? normalizedBillingAddress.destination
    : (normalizedShippingTaxAddress.valid ? normalizedShippingTaxAddress.destination : null);
  if (!taxDestination) {
    return privateJsonResponse({ error: 'Billing or shipping address is required to calculate tax' }, 400, env);
  }

  try {
    const taxQuote = await quoteTax(env, {
      subtotalCents,
      shippingCents,
      destination: taxDestination
    });

    return privateJsonResponse({
      subtotalCents,
      shippingCents,
      taxCents: taxQuote.taxCents,
      taxDetails: sanitizeStoredTaxDetails(taxQuote, {
        destination: taxDestination,
        taxableSubtotalCents: subtotalCents,
        taxableShippingCents: 0,
        shippingTaxed: false,
        shippingCents
      }),
      destination: taxDestination
    }, 200, env);
  } catch (error) {
    return privateJsonResponse({
      error: error instanceof Error ? error.message : 'Tax quote failed'
    }, 503, env);
  }
}

async function handleResendWebhook(request, env) {
  const secret = String(env.RESEND_WEBHOOK_SECRET || '').trim();
  if (!secret) return jsonResponse({ error: 'Resend webhook is not configured' }, 503);
  const bodyRead = await readRequestTextWithinLimit(request, env, MAX_STRIPE_WEBHOOK_BODY_BYTES);
  if (!bodyRead.ok) return bodyRead.response;
  const headers = {
    id: request.headers.get('svix-id'),
    timestamp: request.headers.get('svix-timestamp'),
    signature: request.headers.get('svix-signature')
  };
  const verified = await verifyResendWebhook(bodyRead.text, headers, secret);
  if (!verified.valid) return jsonResponse({ error: 'Invalid signature' }, 401);
  let event;
  try { event = JSON.parse(bodyRead.text); } catch { return jsonResponse({ error: 'Invalid payload' }, 400); }
  const result = await processResendWebhook(env, event, verified.id);
  return jsonResponse({ received: true, duplicate: result.duplicate === true });
}

async function handleStripeWebhook(request, env, ctx) {
  console.log('📨 Stripe webhook received');
  const startedAt = Date.now();
  const body = await request.text();
  const sig = request.headers.get('stripe-signature');
  let observedEventId = '';
  let observedEventType = 'unknown';
  let observedOrderId = '';
  let eventKey = '';
  let eventLeaseId = '';
  const releaseStripeEventLease = async () => {
    if (!env.STORE_STATE || !eventKey || !eventLeaseId) return;
    const markerRaw = await env.STORE_STATE.get(eventKey);
    let marker = markerRaw;
    try { marker = markerRaw ? JSON.parse(markerRaw) : null; } catch {}
    if (marker?.status === 'processing' && marker?.leaseId === eventLeaseId) {
      await env.STORE_STATE.delete(eventKey);
    }
  };
  const finishWebhook = (response, outcome, extra = {}) => {
    queueBackgroundTask(
      ctx,
      recordWebhookObservation(env, {
        outcome,
        eventId: extra.eventId ?? observedEventId,
        eventType: extra.eventType ?? observedEventType,
        orderId: extra.orderId ?? observedOrderId,
        status: response?.status || 0,
        durationMs: Date.now() - startedAt
      }),
      `webhook observation (${outcome})`
    );
    const journalEventId = extra.eventId ?? observedEventId;
    if (journalEventId) {
      queueBackgroundTask(
        ctx,
        recordStripeProcessorEvent(env, {
          method: 'POST',
          path: '/webhooks/stripe',
          status: response?.status || 0,
          success: (response?.status || 0) < 400,
          eventId: journalEventId,
          eventType: extra.eventType ?? observedEventType,
          valueTime: extra.valueTime || null,
          objectId: extra.objectId || '',
          objectType: extra.eventType ?? observedEventType
        }, {
          kind: 'webhook',
          operation: 'stripe_webhook',
          intent: outcome,
          orderToken: extra.orderId ?? observedOrderId,
          mode: getAppMode(env)
        }),
        `processor journal (${outcome})`
      );
    }
    if (response?.status >= 400 && outcome !== 'processing_in_progress') {
      queueBackgroundTask(ctx, releaseStripeEventLease(), `release webhook lease (${outcome})`);
    }
    return response;
  };

  // SEC-002: Webhooks must fail closed when signing secrets are missing. The
  // event mode is untrusted until after this signature verification succeeds.
  const webhookSecret = getStripeWebhookSecret(env);
  if (!webhookSecret) {
    console.error('Stripe webhook secret not configured for this mode; rejecting webhook');
    return finishWebhook(
      jsonResponse({ error: 'Webhook secret not configured' }, 500),
      'secret_missing'
    );
  }

  const { valid, error } = await verifyStripeSignature(body, sig, webhookSecret);
  if (!valid) {
    console.error('Webhook signature verification failed:', error);
    return finishWebhook(jsonResponse({ error: 'Invalid signature' }, 401), 'invalid_signature');
  }

  let event;
  try {
    event = JSON.parse(body);
  } catch {
    return finishWebhook(jsonResponse({ error: 'Invalid payload' }, 400), 'invalid_payload');
  }
  observedEventId = String(event?.id || '').trim();
  observedEventType = String(event?.type || 'unknown').trim() || 'unknown';
  const eventValueTime = stripeTimestampIso(event?.created);
  console.log('📨 Event type:', event.type);

  const isLiveEvent = event.livemode === true;
  const isLiveMode = getAppMode(env) === 'live';
  if (isLiveEvent !== isLiveMode) {
    console.log('📨 Skipping signed event (mode mismatch):', {
      eventId: observedEventId,
      eventType: observedEventType,
      isLiveEvent,
      isLiveMode
    });
    return finishWebhook(
      jsonResponse({ received: true, skipped: 'mode mismatch' }, 200),
      'mode_mismatch',
      { eventId: observedEventId, eventType: observedEventType, valueTime: eventValueTime }
    );
  }

  eventKey = env.STORE_STATE ? `stripe-event:${event.id}` : '';
  eventLeaseId = crypto.randomUUID();
  const markStripeEventProcessed = async () => {
    if (env.STORE_STATE && eventKey) {
      const markerRaw = await env.STORE_STATE.get(eventKey);
      let marker = markerRaw;
      try { marker = markerRaw ? JSON.parse(markerRaw) : null; } catch {}
      if (marker?.status === 'processing' && marker?.leaseId !== eventLeaseId) return false;
      await env.STORE_STATE.put(eventKey, JSON.stringify({
        status: 'processed',
        eventId: event.id,
        eventType: event.type,
        processedAt: new Date().toISOString()
      }), { expirationTtl: STRIPE_EVENT_MARKER_TTL_SECONDS });
      return true;
    }
    return false;
  };

  // Idempotency: skip if we've already processed this event
  if (env.STORE_STATE && eventKey) {
    const markerRaw = await env.STORE_STATE.get(eventKey);
    let marker = markerRaw;
    try { marker = markerRaw ? JSON.parse(markerRaw) : null; } catch {}
    if (marker === 'processed' || marker?.status === 'processed') {
      console.log('📨 Skipping duplicate event:', event.id);
      return finishWebhook(jsonResponse({ received: true }), 'duplicate_event');
    }
    const leaseAgeMs = marker?.startedAt ? Date.now() - Date.parse(marker.startedAt) : Number.POSITIVE_INFINITY;
    if (marker?.status === 'processing' && Number.isFinite(leaseAgeMs) && leaseAgeMs < STRIPE_EVENT_PROCESSING_LEASE_MS) {
      return finishWebhook(jsonResponse({ error: 'Webhook event is already processing' }, 409), 'processing_in_progress');
    }
    await env.STORE_STATE.put(eventKey, JSON.stringify({
      status: 'processing',
      eventId: event.id,
      eventType: event.type,
      leaseId: eventLeaseId,
      startedAt: new Date().toISOString()
    }), { expirationTtl: STRIPE_EVENT_MARKER_TTL_SECONDS });
  }

  if (softwareLicensingEnabled(env) && (event.type.startsWith('invoice.') || ['checkout.session.completed', 'refund.created', 'refund.updated', 'refund.failed', 'customer.subscription.updated', 'customer.subscription.deleted'].includes(event.type))) {
    try {
      const stripe = softwareStripe(env);
      let orderToken, result;
      const reconcile = async (action, payload) => {
        if (!orderToken) return;
        const loaded = await loadStoreOrderForRead(env, orderToken);
        if (!loaded.ok) throw new Error('Billing order not yet available');
        if (!loaded.storedOrder.payment?.billing?.snapshot) return;
        return callSoftwareBilling(env, orderToken, action, payload);
      };
      if (event.type === 'checkout.session.completed') {
        const session = await stripe.checkout.sessions.retrieve(event.data.object.id);
        if (session.mode === 'setup') {
          orderToken = session.metadata?.orderToken;
          result = await reconcile('card-complete-event', { sessionId: session.id });
        }
      } else if (event.type.startsWith('invoice.')) {
        const invoice = await stripe.invoices.retrieve(event.data.object.id);
        const subscriptionId = softwareStripeId(invoice.parent?.subscription_details?.subscription);
        if (subscriptionId) {
          const subscription = await stripe.subscriptions.retrieve(subscriptionId);
          orderToken = subscription.metadata?.orderToken;
          result = await reconcile('invoice', { invoiceId: invoice.id, eventId: event.id });
        }
      } else if (event.type.startsWith('customer.subscription.')) {
        const subscription = await stripe.subscriptions.retrieve(event.data.object.id);
        orderToken = subscription.metadata?.orderToken;
        result = await reconcile('subscription', { subscriptionId: subscription.id });
      } else {
        const refund = await stripe.refunds.retrieve(event.data.object.id);
        const intent = await stripe.paymentIntents.retrieve(softwareStripeId(refund.payment_intent));
        orderToken = refund.metadata?.orderToken || intent.metadata?.orderToken;
        result = await reconcile('refund-event', { refundId: refund.id });
      }
      if (result?.paymentIntent) {
        const settled = await confirmStorePaymentIntentOrder(result.paymentIntent, env, ctx);
        if (!settled.ok) return finishWebhook(jsonResponse({ error: settled.error }, settled.status || 503), 'software_order_pending');
      }
      await markStripeEventProcessed();
      return finishWebhook(jsonResponse({ received: true, reconciled: !!result }), 'software_billing_reconciled', { orderId: orderToken });
    } catch (error) { return finishWebhook(jsonResponse({ error: 'Software billing reconciliation pending' }, error.status || 503), 'software_billing_pending'); }
  }

  if (event.type === 'payment_intent.succeeded' || event.type === 'payment_intent.payment_failed' || event.type === 'payment_intent.canceled') {
    const paymentIntent = event.data.object;
    if (isStorePaymentIntent(paymentIntent)) {
      const metadata = getStorePaymentIntentMetadata(paymentIntent);
      observedOrderId = metadata.orderToken;
      const result = event.type === 'payment_intent.succeeded'
        ? await confirmStorePaymentIntentOrder(paymentIntent, env, ctx)
        : await failStorePaymentIntentOrder(paymentIntent, env, ctx);

      if (!result.ok) {
        console.error('Store PaymentIntent webhook rejected:', {
          eventId: event.id,
          eventType: event.type,
          orderToken: result.orderToken || metadata.orderToken,
          error: result.error
        });
        return finishWebhook(
          jsonResponse({ error: result.error }, result.status || 409),
          result.outcome || 'store_order_rejected',
          {
            orderId: result.orderToken || metadata.orderToken,
            objectId: stripeObjectId(paymentIntent),
            eventType: event.type,
            valueTime: eventValueTime
          }
        );
      }

      await markStripeEventProcessed();
      return finishWebhook(
        jsonResponse(result.response || { received: true }),
        result.outcome,
        {
          orderId: result.orderToken || metadata.orderToken,
          objectId: stripeObjectId(paymentIntent),
          eventType: event.type,
          valueTime: eventValueTime
        }
      );
    }
  }

  await markStripeEventProcessed();
  return finishWebhook(jsonResponse({ received: true, skipped: 'unsupported_event' }), 'ignored_event_type', {
    eventType: event.type,
    objectId: stripeObjectId(event.data?.object),
    valueTime: eventValueTime
  });
}


async function handleCronStatus(request, env) {
  const auth = requireAdmin(request, env);
  if (!auth.ok) return auth.response;

  const lastRun = await env.STORE_STATE?.get('cron:lastRun');
  const lastError = await env.STORE_STATE?.get('cron:lastError', { type: 'json' });

  return privateJsonResponse({
    lastRun,
    lastError,
    now: new Date().toISOString()
  });
}

async function handleWebhookObservability(request, env) {
  const auth = requireAdmin(request, env);
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const days = clampObservabilityDays(url.searchParams.get('days'));
  const summaries = await listObservabilitySummaries(env, 'webhook', days);
  const recent = await getObservabilityRecentEvents(env, 'webhook');

  return privateJsonResponse({
    success: true,
    days,
    now: new Date().toISOString(),
    summaries,
    recent
  }, 200, env);
}

async function handlePerformanceObservability(request, env) {
  let auth = await requireAdminSession(request, env, 'store:read', { accessScope: STORE_ADMIN_SCOPE });
  if (!auth.ok) auth = requireAdmin(request, env);
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const days = clampObservabilityDays(url.searchParams.get('days'));
  const summaries = await listObservabilitySummaries(env, 'performance', days);
  const slowRoutes = summaries.flatMap((summary) => Object.entries(summary.operations || {}).map(([operation, metrics]) => ({
    date: summary.date,
    operation,
    ...metrics
  }))).sort((a, b) => Number(b.p95Ms || b.maxMs || 0) - Number(a.p95Ms || a.maxMs || 0)).slice(0, 20);

  return privateJsonResponse({
    success: true,
    days,
    sampleRate: getObservabilitySampleRate(env),
    now: new Date().toISOString(),
    summaries,
    slowRoutes
  }, 200, env);
}





async function handleAdminRebuild(request, env) {
  const auth = requireAdmin(request, env);
  if (!auth.ok) return auth.response;

  let reason = 'admin-triggered';
  const parsedBody = await parseOptionalJsonRequestBody(request, env, {
    maxBytes: MAX_STANDARD_JSON_BODY_BYTES,
    emptyValue: {}
  });
  if (!parsedBody.ok) return parsedBody.response;
  const body = parsedBody.body || {};
  if (body.reason) reason = body.reason;

  const result = await triggerAdminRepoRebuild(env, reason);
  
  if (result.triggered || result.mode === 'local') {
    return jsonResponse({
      success: true,
      message: result.mode === 'local' ? 'Local dev rebuild is handled by Jekyll.' : 'Site rebuild triggered',
      rebuild: result
    });
  }
  
  return jsonResponse({ 
    success: false, 
    error: result.reason || 'Failed to trigger rebuild' 
  }, 500);
}

function storeHealthCheck(key, label, status, detail, meta = {}) {
  return {
    key,
    label,
    status,
    detail,
    meta
  };
}

function storeHealthSecretStatus(status = '') {
  const normalized = String(status || '').trim().toLowerCase();
  if (!normalized) return 'info';
  if (normalized.includes('missing')) return 'action';
  if (normalized.includes('configured') || normalized.includes('github secret')) return 'ok';
  if (normalized.includes('optional')) return 'info';
  return 'info';
}

function summarizeStoreHealthStatus(checks = []) {
  if (checks.some((check) => check.status === 'action')) return 'action';
  if (checks.some((check) => check.status === 'warning')) return 'warning';
  if (checks.some((check) => check.status === 'ok')) return 'ok';
  return 'info';
}

function storeHealthTotals(checks = []) {
  return checks.reduce((totals, check) => {
    const status = check.status || 'info';
    totals[status] = Number(totals[status] || 0) + 1;
    totals.total += 1;
    return totals;
  }, { total: 0, ok: 0, warning: 0, action: 0, info: 0 });
}

function newestIsoDate(values = []) {
  let newest = '';
  for (const value of values) {
    const text = String(value || '').trim();
    if (!text) continue;
    if (!newest || new Date(text).getTime() > new Date(newest).getTime()) newest = text;
  }
  return newest;
}

function summarizeWebhookHealth(summaries = [], recent = []) {
  const received = summaries.reduce((sum, summary) => sum + Number(summary?.received || 0), 0);
  const errorCount = summaries.reduce((sum, summary) => {
    const statusCounts = summary?.statusCounts || {};
    return sum + Number(statusCounts['4xx'] || 0) + Number(statusCounts['5xx'] || 0);
  }, 0);
  const latest = newestIsoDate([
    ...summaries.map((summary) => summary?.updatedAt),
    ...recent.map((entry) => entry?.recordedAt)
  ]);
  if (!received && !recent.length) {
    return storeHealthCheck(
      'webhook-observability',
      'Webhook activity',
      'info',
      'No Stripe webhook activity has been recorded in the last 2 days.',
      { received, errorCount, updatedAt: latest }
    );
  }
  const observed = received || recent.length;
  return storeHealthCheck(
    'webhook-observability',
    'Webhook activity',
    errorCount > 0 ? 'warning' : 'ok',
    `${observed} webhook event${observed === 1 ? '' : 's'} observed in the last 2 days.`,
    { received, errorCount, updatedAt: latest }
  );
}

function summarizeCatalogHealth(products = null) {
  const totals = products?.totals || {};
  const catalog = products?.catalog || {};
  const productCount = Number(totals.products || 0);
  const rowCount = Number(totals.rows || 0);
  const sourceHash = String(catalog.sourceHash || '').trim();
  if (!products) {
    return storeHealthCheck('catalog-snapshot', 'Catalog snapshot', 'action', 'Store catalog totals are unavailable.');
  }
  if (!productCount) {
    return storeHealthCheck('catalog-snapshot', 'Catalog snapshot', 'action', 'No active Store products were found in the generated catalog snapshot.');
  }
  return storeHealthCheck(
    'catalog-snapshot',
    'Catalog snapshot',
    sourceHash ? 'ok' : 'warning',
    `${productCount} product${productCount === 1 ? '' : 's'} and ${rowCount} sellable row${rowCount === 1 ? '' : 's'} loaded from ${catalog.source || '_products'}.`,
    {
      products: productCount,
      rows: rowCount,
      source: catalog.source || '',
      sourceHash,
      updatedAt: products.updatedAt || ''
    }
  );
}

function summarizeDownloadHealth(downloads = null) {
  const totals = downloads?.totals || {};
  const count = Number(totals.count || 0);
  const missing = Number(totals.missing || 0);
  const ready = Number(totals.ready || 0);
  const r2Ready = Number(totals.r2Ready || 0);
  const urlReady = Number(totals.urlReady || 0);
  if (!downloads) {
    return storeHealthCheck('download-readiness', 'Download readiness', 'action', 'Store download readiness is unavailable.');
  }
  if (!downloads.bucketConfigured) {
    return storeHealthCheck('download-readiness', 'Download readiness', 'action', 'STORE_DOWNLOADS is not configured for this Worker environment.', {
      count,
      ready,
      missing,
      r2Ready,
      urlReady,
      updatedAt: downloads.updatedAt || ''
    });
  }
  if (!count) {
    return storeHealthCheck('download-readiness', 'Download readiness', 'info', 'No digital download products are currently configured.', {
      count,
      ready,
      missing,
      r2Ready,
      urlReady,
      updatedAt: downloads.updatedAt || ''
    });
  }
  if (missing > 0) {
    return storeHealthCheck('download-readiness', 'Download readiness', 'action', `${missing} of ${count} configured download file${count === 1 ? '' : 's'} are missing.`, {
      count,
      ready,
      missing,
      r2Ready,
      urlReady,
      updatedAt: downloads.updatedAt || ''
    });
  }
  if (r2Ready < count && urlReady > 0) {
    return storeHealthCheck('download-readiness', 'Download readiness', 'warning', `${urlReady} download file${urlReady === 1 ? '' : 's'} rely on fallback URLs instead of R2.`, {
      count,
      ready,
      missing,
      r2Ready,
      urlReady,
      updatedAt: downloads.updatedAt || ''
    });
  }
  return storeHealthCheck('download-readiness', 'Download readiness', 'ok', `${ready} of ${count} download file${count === 1 ? '' : 's'} are ready in R2.`, {
    count,
    ready,
    missing,
    r2Ready,
    urlReady,
    updatedAt: downloads.updatedAt || ''
  });
}

function summarizeInventoryHealth(inventory = null) {
  if (!inventory) {
    return storeHealthCheck('inventory-baselines', 'Inventory baselines', 'action', 'Store inventory totals are unavailable.');
  }
  const rows = Array.isArray(inventory.rows) ? inventory.rows : [];
  const lowRows = rows.filter((row) => Number.isFinite(Number(row.remaining)) && Number(row.remaining) <= 5);
  if (inventory.truncated === true) {
    return storeHealthCheck('inventory-baselines', 'Inventory baselines', 'warning', 'Inventory scan was truncated before all orders were counted.', {
      rows: rows.length,
      lowRows: lowRows.length,
      updatedAt: inventory.updatedAt || '',
      overridesUpdatedAt: inventory.overridesUpdatedAt || ''
    });
  }
  if (!rows.length) {
    return storeHealthCheck('inventory-baselines', 'Inventory baselines', 'info', 'No inventory-tracked Store products are currently active.', {
      rows: 0,
      lowRows: 0,
      updatedAt: inventory.updatedAt || '',
      overridesUpdatedAt: inventory.overridesUpdatedAt || ''
    });
  }
  return storeHealthCheck(
    'inventory-baselines',
    'Inventory baselines',
    lowRows.length > 0 ? 'warning' : 'ok',
    lowRows.length > 0
      ? `${lowRows.length} inventory row${lowRows.length === 1 ? '' : 's'} are at or below the launch warning threshold.`
      : `${rows.length} inventory-tracked row${rows.length === 1 ? '' : 's'} have readable baselines.`,
    {
      rows: rows.length,
      lowRows: lowRows.length,
      updatedAt: inventory.updatedAt || '',
      overridesUpdatedAt: inventory.overridesUpdatedAt || ''
    }
  );
}

function summarizeCronHealth(lastRun = '', lastError = null) {
  if (lastError) {
    return storeHealthCheck('cron-heartbeat', 'Cron heartbeat', 'warning', 'The last cron heartbeat recorded an error.', {
      lastRun,
      lastError
    });
  }
  if (!lastRun) {
    return storeHealthCheck('cron-heartbeat', 'Cron heartbeat', 'info', 'No cron heartbeat has been recorded yet for this environment.', {
      lastRun: ''
    });
  }
  return storeHealthCheck('cron-heartbeat', 'Cron heartbeat', 'ok', `Last cron heartbeat was ${lastRun}.`, {
    lastRun
  });
}

function buildSecretHealthChecks(env) {
  return adminSecretStatusRows(env).map(([label, status]) => storeHealthCheck(
    `secret-${String(label || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')}`,
    label,
    storeHealthSecretStatus(status),
    String(status || 'Not configured')
  ));
}

function configuredHttpsOrigin(value = '') {
  try {
    const url = new URL(String(value || '').trim());
    return url.protocol === 'https:' && url.origin === url.href.replace(/\/$/, '');
  } catch {
    return false;
  }
}

function buildRuntimeSecurityHealthChecks(env, adminUsers = []) {
  const live = getAppMode(env) === 'live';
  const corsOrigin = String(env.CORS_ALLOWED_ORIGIN || '').trim();
  const siteBase = String(env.CANONICAL_SITE_BASE || env.SITE_BASE || '').trim().replace(/\/$/, '');
  const superAdmins = adminUsers.filter((user) => user?.role === 'super_admin');
  const turnstileConfigured = Boolean(env.TURNSTILE_SECRET_KEY || env.ADMIN_TURNSTILE_SECRET_KEY);
  const turnstileRequired = isTruthyWorkerEnv(env.ADMIN_TURNSTILE_REQUIRED);
  const orderLookupConfigured = Boolean(env.STORE_ORDER_LOOKUP_SECRET || env.MAGIC_LINK_SECRET || env.CHECKOUT_INTENT_SECRET);
  const fulfillmentConfigured = Boolean(getStoreFulfillmentSecret(env));
  const outboxConfigured = emailOutboxEnabled(env) && Boolean(env.RESEND_API_KEY);
  const resendWebhookConfigured = Boolean(env.RESEND_WEBHOOK_SECRET);
  const reconciliationEnabled = env.PAYMENT_RECONCILIATION_ENABLED === undefined
    ? live
    : String(env.PAYMENT_RECONCILIATION_ENABLED).trim().toLowerCase() === 'true';
  const reconciliationConfigured = reconciliationEnabled && Boolean(env.STORE_STATE) && Boolean(getStripeKey(env));
  return [
    storeHealthCheck('runtime-production-mode', 'Production mode', live ? 'ok' : 'warning', live ? 'Worker APP_MODE is live.' : 'Worker APP_MODE is test.'),
    storeHealthCheck('runtime-cors-origin', 'Allowed browser origin', configuredHttpsOrigin(corsOrigin) && corsOrigin.replace(/\/$/, '') === siteBase ? 'ok' : 'action', configuredHttpsOrigin(corsOrigin) ? corsOrigin : 'CORS_ALLOWED_ORIGIN must be one explicit HTTPS origin.'),
    storeHealthCheck('runtime-rate-limit-binding', 'Rate-limit posture', env.RATELIMIT ? 'ok' : 'action', env.RATELIMIT ? 'RATELIMIT storage is configured and required fail-closed.' : RATELIMIT_REQUIRED_ERROR),
    storeHealthCheck('runtime-state-binding', 'Store state binding', env.STORE_STATE ? 'ok' : 'action', env.STORE_STATE ? 'STORE_STATE is configured.' : 'STORE_STATE is missing.'),
    storeHealthCheck('runtime-admin-users', 'Admin user posture', superAdmins.length > 0 ? 'ok' : 'action', `${adminUsers.length} admin user${adminUsers.length === 1 ? '' : 's'} configured; ${superAdmins.length} super-admin${superAdmins.length === 1 ? '' : 's'}.`),
    storeHealthCheck('runtime-turnstile', 'Admin Turnstile', turnstileConfigured && (!live || turnstileRequired) ? 'ok' : live ? 'warning' : 'info', turnstileConfigured ? (turnstileRequired ? 'Configured and required.' : 'Configured but not explicitly required.') : 'Not configured.'),
    storeHealthCheck('runtime-order-lookup', 'Order lookup tokens', orderLookupConfigured ? 'ok' : 'action', orderLookupConfigured ? 'Dedicated or approved shared signing secret is available.' : 'Order lookup token signing is unavailable.'),
    storeHealthCheck('runtime-signed-downloads', 'Signed downloads', fulfillmentConfigured && env.RATELIMIT ? 'ok' : 'action', fulfillmentConfigured ? 'Fulfillment signing and failed-attempt soft locks are configured.' : 'Fulfillment signing is unavailable.'),
    storeHealthCheck('runtime-coupons', 'Coupon storage', env.STORE_STATE ? 'ok' : 'action', env.STORE_STATE ? 'Coupons use the canonical Store state binding.' : 'Coupon persistence is unavailable.'),
    storeHealthCheck('runtime-email-outbox', 'Durable email delivery', outboxConfigured ? (resendWebhookConfigured ? 'ok' : 'warning') : (live ? 'action' : 'info'), outboxConfigured ? (resendWebhookConfigured ? 'Email outbox and signed delivery webhook evidence are configured.' : 'Email outbox is configured; add RESEND_WEBHOOK_SECRET for signed delivery, bounce, complaint, and suppression evidence.') : 'Enable EMAIL_OUTBOX_ENABLED and configure RESEND_API_KEY before production email delivery.'),
    storeHealthCheck('runtime-reminders', 'Reminder delivery', env.RESEND_API_KEY && getAbandonedCartTokenSecret(env) ? 'ok' : 'warning', env.RESEND_API_KEY ? 'Reminder delivery and signed resume/unsubscribe links are configured.' : 'Reminder email delivery is not configured.'),
    storeHealthCheck('runtime-payment-reconciliation', 'Payment reconciliation', reconciliationConfigured ? 'ok' : (live ? 'action' : 'info'), reconciliationConfigured ? 'Bounded read-only Stripe reconciliation is enabled against the canonical order index.' : 'Enable PAYMENT_RECONCILIATION_ENABLED with STORE_STATE and the active Stripe secret before production reconciliation.'),
    storeHealthCheck('runtime-admin-csp', 'Admin CSP', 'ok', 'The admin shell uses the versioned first-party CSP template; deploy smoke verifies the rendered policy.')
  ];
}

async function handleAdminStoreHealth(request, env) {
  const auth = await requireAdminSession(request, env, 'store:read', { accessScope: STORE_ADMIN_SCOPE });
  if (!auth.ok) return auth.response;

  const [
    productsResult,
    downloadsResult,
    inventoryResult,
    webhookSummariesResult,
    webhookRecentResult,
    cronLastRunResult,
    cronLastErrorResult,
    adminUsersResult
  ] = await Promise.allSettled([
    buildAdminStoreProductsSnapshot(env),
    buildAdminStoreDownloadsSnapshot(env),
    buildAdminStoreInventorySnapshot(env),
    listObservabilitySummaries(env, 'webhook', 2),
    getObservabilityRecentEvents(env, 'webhook'),
    env.STORE_STATE?.get('cron:lastRun') || Promise.resolve(''),
    env.STORE_STATE?.get('cron:lastError', { type: 'json' }) || Promise.resolve(null),
    getEffectiveAdminUsers(env)
  ]);

  const products = productsResult.status === 'fulfilled' && productsResult.value?.ok ? productsResult.value : null;
  const downloads = downloadsResult.status === 'fulfilled' ? downloadsResult.value : null;
  const inventory = inventoryResult.status === 'fulfilled' && inventoryResult.value?.ok ? inventoryResult.value : null;
  const webhookSummaries = webhookSummariesResult.status === 'fulfilled' && Array.isArray(webhookSummariesResult.value)
    ? webhookSummariesResult.value
    : [];
  const webhookRecent = webhookRecentResult.status === 'fulfilled' && Array.isArray(webhookRecentResult.value)
    ? webhookRecentResult.value
    : [];
  const lastRun = cronLastRunResult.status === 'fulfilled' ? String(cronLastRunResult.value || '') : '';
  const lastError = cronLastErrorResult.status === 'fulfilled' ? cronLastErrorResult.value : null;
  const adminUsers = adminUsersResult.status === 'fulfilled' && Array.isArray(adminUsersResult.value) ? adminUsersResult.value : [];

  const checks = [
    summarizeCatalogHealth(products),
    summarizeDownloadHealth(downloads),
    summarizeInventoryHealth(inventory),
    summarizeWebhookHealth(webhookSummaries, webhookRecent),
    summarizeCronHealth(lastRun, lastError)
  ];
  if (auth.user.role === 'super_admin') {
    checks.push(...buildRuntimeSecurityHealthChecks(env, adminUsers));
    checks.push(...buildSecretHealthChecks(env));
  }
  const totals = storeHealthTotals(checks);

  return privateJsonResponse({
    user: auth.user,
    scope: STORE_ADMIN_SCOPE,
    overallStatus: summarizeStoreHealthStatus(checks),
    totals,
    checks,
    store: {
      catalog: products ? {
        totals: products.totals,
        catalog: products.catalog,
        updatedAt: products.updatedAt
      } : null,
      downloads: downloads ? {
        bucketConfigured: downloads.bucketConfigured,
        totals: downloads.totals,
        updatedAt: downloads.updatedAt
      } : null,
      inventory: inventory ? {
        rows: Array.isArray(inventory.rows) ? inventory.rows.length : 0,
        scanned: inventory.scanned,
        indexed: inventory.indexed,
        truncated: inventory.truncated === true,
        overridesUpdatedAt: inventory.overridesUpdatedAt || null,
        updatedAt: inventory.updatedAt
      } : null,
      webhooks: {
        summaries: webhookSummaries,
        recent: webhookRecent.slice(0, 5)
      },
      cron: {
        lastRun,
        lastError
      }
    },
    writeBudget: adminReadBudget({ kvListExpected: 0 }),
    generatedAt: new Date().toISOString()
  }, 200, env);
}

async function handleAdminDashboardSummary(request, env, ctx = null) {
  const auth = await requireAdminSession(request, env, 'store:read', { accessScope: STORE_ADMIN_SCOPE });
  if (!auth.ok) return auth.response;

  const [ordersResult, productsResult, inventoryResult, downloadsResult] = await Promise.allSettled([
    buildAdminStoreOrdersPayload(request, env, { paginate: false, ctx, auth }),
    buildAdminStoreProductsSnapshot(env),
    buildAdminStoreInventorySnapshot(env, { ctx }),
    buildAdminStoreDownloadsSnapshot(env)
  ]);
  const ordersPayload = ordersResult.status === 'fulfilled' && ordersResult.value?.ok
    ? ordersResult.value.payload
    : null;
  const products = productsResult.status === 'fulfilled' && productsResult.value?.ok
    ? productsResult.value
    : null;
  const inventory = inventoryResult.status === 'fulfilled' && inventoryResult.value?.ok
    ? inventoryResult.value
    : null;
  const downloads = downloadsResult.status === 'fulfilled'
    ? downloadsResult.value
    : null;
  const accessIssues = [];
  if (!ordersPayload) accessIssues.push({ scope: 'orders', error: 'Store order totals are unavailable.' });
  if (!products) accessIssues.push({ scope: 'products', error: 'Store product totals are unavailable.' });
  if (!inventory) accessIssues.push({ scope: 'inventory', error: 'Store inventory totals are unavailable.' });
  if (!downloads) accessIssues.push({ scope: 'downloads', error: 'Store download totals are unavailable.' });

  return privateJsonResponse({
    user: auth.user,
    scope: STORE_ADMIN_SCOPE,
    totals: {
      orders: Number(ordersPayload?.totals?.orders || 0),
      orderRevenueCents: Number(ordersPayload?.totals?.totalCents || 0),
      fulfillmentRows: Number(ordersPayload?.totals?.fulfillmentRows || 0),
      ticketQuantity: Number(ordersPayload?.totals?.ticketQuantity || 0),
      checkedInQuantity: Number(ordersPayload?.totals?.checkedInQuantity || 0),
      products: Number(products?.totals?.products || 0),
      productRows: Number(products?.totals?.rows || 0),
      activeProducts: Number(products?.totals?.active || 0),
      inventoryRows: Array.isArray(inventory?.rows) ? inventory.rows.length : 0,
      lowInventoryRows: Array.isArray(inventory?.rows)
        ? inventory.rows.filter((row) => Number.isFinite(Number(row.remaining)) && Number(row.remaining) <= 5).length
        : 0,
      downloads: Number(downloads?.totals?.count || 0),
      downloadsReady: Number(downloads?.totals?.ready || 0),
      downloadsMissing: Number(downloads?.totals?.missing || 0)
    },
    store: {
      orders: ordersPayload?.totals || null,
      products: products?.totals || null,
      inventory: inventory ? {
        rows: inventory.rows.length,
        scanned: inventory.scanned,
        indexed: inventory.indexed,
        truncated: inventory.truncated === true
      } : null,
      downloads: downloads?.totals || null
    },
    accessIssues,
    writeBudget: adminWriteBudget({ readOnly: true, kvWritesExpected: 0 }),
    generatedAt: new Date().toISOString()
  }, 200, env);
}

function stringifyAdminSettingValue(value) {
  if (value === undefined || value === null || value === '') return 'Not configured';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value)) return value.length ? value.join(', ') : 'None';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function adminSettingsSection(title, entries, lang = DEFAULT_I18N_LANG) {
  return {
    title: localizedAdminSectionTitle(title, lang),
    rows: entries.map(([label, value, options = {}]) => ({
      label: options.label || label,
      value: stringifyAdminSettingValue(value),
      rawValue: value ?? '',
      editable: Boolean(options.editable),
      path: options.path || '',
      type: options.type || 'string',
      input: options.input || options.type || 'text',
      min: options.min,
      max: options.max,
      step: options.step,
      displayMultiplier: options.displayMultiplier,
      submitDivisor: options.submitDivisor,
      placeholder: options.placeholder || '',
      options: Array.isArray(options.options) ? options.options : [],
      accessOptions: Array.isArray(options.accessOptions) ? options.accessOptions : [],
      currentUserEmail: options.currentUserEmail || '',
      timeParts: options.timeParts && typeof options.timeParts === 'object' ? options.timeParts : null,
      visibleWhen: options.visibleWhen && typeof options.visibleWhen === 'object' ? options.visibleWhen : null,
      layoutGroup: options.layoutGroup || '',
      hideLabel: Boolean(options.hideLabel),
      help: options.help || ''
    }))
  };
}

const ADMIN_SETTING_LOCALIZATIONS = {
  es: {
    sections: {
      'Brand & SEO': 'Marca y SEO',
      'Admin sessions': 'Sesiones de administración',
      'Audit log': 'Registro de auditoría'
    },
    fields: {
      'payments.statement_descriptor_suffix': {
        label: 'Nombre en el estado de cuenta',
        help: 'Un nombre para todos los pedidos con tarjeta. Déjalo en blanco para usar el nombre de la cuenta de Stripe. El banco puede acortarlo.'
      },
      'platform.favicon_path': {
        label: 'Favicon',
        help: 'Icono pequeno que aparece en la pestana del navegador. Usa una imagen cuadrada simple para mejor compatibilidad.'
      },
      'platform.default_social_image_path': {
        label: 'Imagen social predeterminada',
        help: 'Imagen de respaldo para tarjetas sociales cuando una pagina o producto no tiene su propia imagen.'
      },
      'seo.x_handle': {
        label: 'Usuario de X'
      },
      'seo.default_social_image_alt': {
        label: 'Texto alternativo de imagen social'
      },
      'seo.same_as': {
        label: 'Enlaces same-as'
      },
      'seo.merchant_return_policy.applicable_country': {
        label: 'Pais de politica de devoluciones',
        help: 'Codigo de pais de dos letras para la politica de devoluciones en los datos estructurados de producto.'
      },
      'seo.merchant_return_policy.return_policy_category': {
        label: 'Tipo de politica de devoluciones',
        help: 'Categoria de politica de devoluciones de Google Merchant emitida en el JSON-LD de Organization.'
      },
      'seo.merchant_return_policy.merchant_return_days': {
        label: 'Dias para devoluciones',
        help: 'Obligatorio cuando el tipo de politica usa una ventana de devolucion finita.'
      },
      'seo.merchant_return_policy.return_fees': {
        label: 'Costos de devolucion',
        help: 'Como se representan los costos de envio de devolucion en los datos estructurados cuando se permiten devoluciones.'
      },
      'seo.merchant_return_policy.return_method': {
        label: 'Metodo de devolucion',
        help: 'Metodo de devolucion representado en los datos estructurados cuando se permiten devoluciones.'
      }
    },
    options: {
      US: 'Estados Unidos',
      CA: 'Canada',
      GB: 'Reino Unido',
      AU: 'Australia',
      NZ: 'Nueva Zelanda',
      MX: 'Mexico',
      FR: 'Francia',
      DE: 'Alemania',
      ES: 'Espana',
      IT: 'Italia',
      NL: 'Paises Bajos',
      SE: 'Suecia',
      'https://schema.org/MerchantReturnFiniteReturnWindow': 'Ventana de devolucion finita',
      'https://schema.org/MerchantReturnUnlimitedWindow': 'Ventana de devolucion ilimitada',
      'https://schema.org/MerchantReturnNotPermitted': 'No se permiten devoluciones',
      'https://schema.org/ReturnFeesCustomerResponsibility': 'Cliente cubre envio de devolucion',
      'https://schema.org/FreeReturn': 'Devoluciones gratis',
      'https://schema.org/ReturnShippingFees': 'Comercio cobra envio de devolucion',
      'https://schema.org/ReturnByMail': 'Devolucion por correo',
      'https://schema.org/ReturnInStore': 'Devolucion en tienda',
      'https://schema.org/ReturnAtKiosk': 'Devolucion en kiosco'
    }
  }
};

function adminLocaleKey(lang = DEFAULT_I18N_LANG) {
  return normalizePreferredLang(lang).split('-')[0];
}

function localizedAdminOptions(options = [], lang = DEFAULT_I18N_LANG) {
  const localization = ADMIN_SETTING_LOCALIZATIONS[adminLocaleKey(lang)];
  if (!localization?.options || !Array.isArray(options)) return options;
  return options.map((option) => ({
    ...option,
    label: localization.options[String(option.value)] || option.label
  }));
}

function localizedAdminSettingSchema(path, schema, lang = DEFAULT_I18N_LANG) {
  if (!schema) return schema;
  const localization = ADMIN_SETTING_LOCALIZATIONS[adminLocaleKey(lang)];
  const field = localization?.fields?.[path] || {};
  return {
    ...schema,
    ...field,
    options: localizedAdminOptions(schema.options, lang)
  };
}

function localizedAdminSectionTitle(title, lang = DEFAULT_I18N_LANG) {
  return ADMIN_SETTING_LOCALIZATIONS[adminLocaleKey(lang)]?.sections?.[title] || title;
}

function preferredAdminSettingsLang(request) {
  try {
    const url = new URL(request.url);
    return normalizePreferredLang(url.searchParams.get('preferredLang') || url.searchParams.get('lang'));
  } catch {
    return DEFAULT_I18N_LANG;
  }
}

const ADMIN_TAX_PROVIDER_OPTIONS = [
  { value: 'flat', label: 'Flat rate' },
  { value: 'offline_rules', label: 'Offline rules' },
  { value: 'nm_grt', label: 'New Mexico GRT' },
  { value: 'zip_tax', label: 'ZIP.TAX' },
  { value: 'external', label: 'External/custom' }
];

const ADMIN_ORIGIN_COUNTRY_OPTIONS = [
  { value: 'US', label: 'United States' },
  { value: 'CA', label: 'Canada' },
  { value: 'GB', label: 'United Kingdom' },
  { value: 'AU', label: 'Australia' },
  { value: 'NZ', label: 'New Zealand' },
  { value: 'MX', label: 'Mexico' },
  { value: 'FR', label: 'France' },
  { value: 'DE', label: 'Germany' },
  { value: 'ES', label: 'Spain' },
  { value: 'IT', label: 'Italy' },
  { value: 'NL', label: 'Netherlands' },
  { value: 'SE', label: 'Sweden' }
];

const ADMIN_SHIPPING_DEFAULT_OPTION_OPTIONS = [
  { value: 'standard', label: 'Standard' },
  { value: 'signature_required', label: 'Signature required' },
  { value: 'adult_signature_required', label: 'Adult signature required' }
];

const ADMIN_RETURN_POLICY_CATEGORY_OPTIONS = [
  { value: 'https://schema.org/MerchantReturnFiniteReturnWindow', label: 'Finite return window' },
  { value: 'https://schema.org/MerchantReturnUnlimitedWindow', label: 'Unlimited return window' },
  { value: 'https://schema.org/MerchantReturnNotPermitted', label: 'Returns not permitted' }
];

const ADMIN_RETURN_FEES_OPTIONS = [
  { value: 'https://schema.org/ReturnFeesCustomerResponsibility', label: 'Customer handles return shipping' },
  { value: 'https://schema.org/FreeReturn', label: 'Free returns' },
  { value: 'https://schema.org/ReturnShippingFees', label: 'Merchant charges return shipping fee' }
];

const ADMIN_RETURN_METHOD_OPTIONS = [
  { value: 'https://schema.org/ReturnByMail', label: 'Return by mail' },
  { value: 'https://schema.org/ReturnInStore', label: 'Return in store' },
  { value: 'https://schema.org/ReturnAtKiosk', label: 'Return at kiosk' }
];

const ADMIN_TIME_ZONE_OPTIONS = getTimeZoneOptions();

const ADMIN_PLATFORM_SETTING_SCHEMA = new Map([
  ['title', { label: 'Site title', layoutGroup: 'platform-identity' }],
  ['platform.name', { label: 'Name', layoutGroup: 'platform-identity' }],
  ['platform.company_name', { label: 'Company', layoutGroup: 'platform-identity' }],
  ['author', { label: 'Site author', layoutGroup: 'platform-identity' }],
  ['platform.default_creator_name', { label: 'Default creator name', layoutGroup: 'platform-defaults' }],
  ['platform.timezone', { label: 'Default timezone', input: 'select', options: ADMIN_TIME_ZONE_OPTIONS, layoutGroup: 'platform-defaults' }],
  ['platform.support_email', { label: 'Support email', input: 'email', layoutGroup: 'platform-email' }],
  ['description', { label: 'Site description', input: 'textarea' }],
  ['platform.orders_email_from', { label: 'Orders email from', input: 'email-sender', layoutGroup: 'platform-email-from' }],
  ['platform.updates_email_from', { label: 'Updates email from', input: 'email-sender', layoutGroup: 'platform-email-from' }],
  ['email.event_followup.delay_hours', { label: 'Post-event delay hours', type: 'number', input: 'integer', min: 1, max: 720, step: 1, layoutGroup: 'event-followup-timing-compliance', help: 'Delay after the configured event end before the one-time follow-up is eligible to send.' }],
  ['email.event_followup.mission', { label: 'Post-event mission statement (English)', input: 'rich-text', layoutGroup: 'event-followup-missions', help: 'English brand mission used in the thank-you email. The editor supports bold, italic, underline, and links without requiring Markdown.' }],
  ['email.event_followup.mission_es', { label: 'Post-event mission statement (Spanish)', input: 'rich-text', layoutGroup: 'event-followup-missions', help: 'Spanish brand mission used when the purchaser checked out in Spanish. The editor supports bold, italic, underline, and links. Store does not translate this field automatically.' }],
  ['email.event_followup.postal_address', { label: 'Commercial email postal address', input: 'textarea', layoutGroup: 'event-followup-timing-compliance', help: 'Physical postal address shown in the footer of the post-event commercial email.' }],
  ['email.event_followup.organization_url', { label: 'Organization URL', input: 'url', layoutGroup: 'event-followup-brand-links', help: 'Public organization site used by the post-event logo and organization-name link.' }],
  ['email.event_followup.shop_url', { label: 'Merch shop URL', input: 'url', layoutGroup: 'event-followup-brand-links' }],
  ['email.event_followup.project_support_url', { label: 'Project-support URL', input: 'url', layoutGroup: 'event-followup-project-link' }],
  ['email.event_followup.project_support_name', { label: 'Project-support name', layoutGroup: 'event-followup-project-link' }],
  ['email.event_followup.support_one_time_url', { label: 'One-time support URL', input: 'url', layoutGroup: 'event-followup-one-time' }],
  ['email.event_followup.support_one_time_suggested_usd', { label: 'Suggested amount (USD)', type: 'number', min: 0, step: 1, layoutGroup: 'event-followup-one-time' }],
  ['email.event_followup.support_monthly_url', { label: 'Monthly support URL', input: 'url', layoutGroup: 'event-followup-monthly' }],
  ['email.event_followup.support_monthly_usd', { label: 'Monthly amount (USD)', type: 'number', min: 0, step: 1, layoutGroup: 'event-followup-monthly' }],
  ['email.event_followup.newsletter_url', { label: 'Newsletter opt-in URL', input: 'url', help: 'Separate opt-in destination for recipients who are not ready to provide financial support.' }],
  ['platform.logo_path', { label: 'Logo', input: 'image-upload', layoutGroup: 'brand-logo-footer-logo', help: 'Logo image used in the site header and platform emails. Upload a square PNG, JPEG, or WebP under 512 KB, or paste an existing asset path.' }],
  ['platform.footer_logo_path', { label: 'Footer logo', input: 'image-upload', layoutGroup: 'brand-logo-footer-logo', help: 'Logo image used in the site footer. Upload an image or paste an existing asset path.' }],
  ['platform.favicon_path', { label: 'Favicon', input: 'image-upload', layoutGroup: 'brand-favicon-social-image', help: 'Small browser-tab icon for the site. Use a simple square image for the most reliable display.' }],
  ['platform.default_social_image_path', { label: 'Default social image', input: 'image-upload', layoutGroup: 'brand-favicon-social-image', help: 'Fallback image used for social share cards when a page or product does not provide its own image.' }],
  ['seo.x_handle', { label: 'X handle', layoutGroup: 'brand-x-social-alt' }],
  ['seo.default_social_image_alt', { label: 'Default social image alt', layoutGroup: 'brand-x-social-alt' }],
  ['seo.same_as', { label: 'Same-as links', type: 'list', input: 'url-list' }],
  ['seo.merchant_return_policy.applicable_country', { label: 'Return policy country', input: 'select', options: ADMIN_ORIGIN_COUNTRY_OPTIONS, layoutGroup: 'brand-return-policy', help: 'Two-letter country code for the merchant return policy in product structured data.' }],
  ['seo.merchant_return_policy.return_policy_category', { label: 'Return policy type', input: 'select', options: ADMIN_RETURN_POLICY_CATEGORY_OPTIONS, layoutGroup: 'brand-return-policy', help: 'Google merchant-listing return policy category emitted under Organization JSON-LD.' }],
  ['seo.merchant_return_policy.merchant_return_days', { label: 'Return window days', type: 'number', input: 'integer', min: 1, max: 3650, step: 1, layoutGroup: 'brand-return-policy', visibleWhen: { path: 'seo.merchant_return_policy.return_policy_category', value: 'https://schema.org/MerchantReturnFiniteReturnWindow' }, help: 'Required when the return policy type is a finite return window.' }],
  ['seo.merchant_return_policy.return_fees', { label: 'Return fees', input: 'select', options: ADMIN_RETURN_FEES_OPTIONS, layoutGroup: 'brand-return-policy', visibleWhen: { path: 'seo.merchant_return_policy.return_policy_category', value: 'https://schema.org/MerchantReturnFiniteReturnWindow' }, help: 'How return shipping costs are represented in merchant listing structured data when returns are permitted.' }],
  ['seo.merchant_return_policy.return_method', { label: 'Return method', input: 'select', options: ADMIN_RETURN_METHOD_OPTIONS, layoutGroup: 'brand-return-policy', visibleWhen: { path: 'seo.merchant_return_policy.return_policy_category', value: 'https://schema.org/MerchantReturnFiniteReturnWindow' }, help: 'Return method represented in merchant listing structured data when returns are permitted.' }],
  ['platform.site_url', { label: 'Production site URL', input: 'url', layoutGroup: 'canonical-urls' }],
  ['platform.worker_url', { label: 'Production Worker URL', input: 'url', layoutGroup: 'canonical-urls' }],
  ['payments.statement_descriptor_suffix', {
    label: 'Card statement name', input: 'card-statement',
    help: 'One name for all card orders. Leave blank to use the Stripe account default. Banks may shorten the preview.'
  }],
  ['checkout.stripe_publishable_key', { label: 'Stripe publishable key', input: 'stripe-publishable-key' }],
  ['pricing.sales_tax_rate', { label: 'Sales Tax Rate', type: 'number', input: 'percent', min: 0, step: 0.0001, displayMultiplier: 100, submitDivisor: 100, layoutGroup: 'pricing-percentages' }],
  ['pricing.default_tip_percent', { label: 'Default Platform Tip Percent', type: 'number', input: 'percent', min: 0, step: 1, layoutGroup: 'pricing-percentages' }],
  ['pricing.max_tip_percent', { label: 'Max Platform Tip Percent', type: 'number', input: 'percent', min: 0, step: 1, layoutGroup: 'pricing-percentages' }],
  ['tax.provider', { label: 'Provider', input: 'select', options: ADMIN_TAX_PROVIDER_OPTIONS, layoutGroup: 'tax-core' }],
  ['tax.origin_country', { label: 'Origin country', input: 'select', options: ADMIN_ORIGIN_COUNTRY_OPTIONS, layoutGroup: 'tax-core' }],
  ['tax.use_regional_origin', { label: 'Use regional origin', type: 'boolean', layoutGroup: 'tax-core' }],
  ['tax.nm_grt_api_base', { label: 'New Mexico GRT API base' }],
  ['tax.zip_tax_api_base', { label: 'ZIP.TAX API base' }],
  ['shipping.origin_zip', { label: 'Origin postal code', layoutGroup: 'shipping-origin' }],
  ['shipping.origin_country', { label: 'Origin country', input: 'select', options: ADMIN_ORIGIN_COUNTRY_OPTIONS, layoutGroup: 'shipping-origin' }],
  ['shipping.fallback_flat_rate', { label: 'Fallback Shipping Fee (USD)', type: 'number', min: 0, layoutGroup: 'shipping-defaults' }],
  ['shipping.free_shipping_default', { label: 'Free shipping default', type: 'boolean', layoutGroup: 'shipping-defaults' }],
  ['shipping.default_option', { label: 'Default shipping option', input: 'select', options: ADMIN_SHIPPING_DEFAULT_OPTION_OPTIONS, layoutGroup: 'shipping-defaults' }],
  ['shipping.usps.enabled', { label: 'USPS enabled', type: 'boolean', layoutGroup: 'shipping-usps' }],
  ['shipping.usps.client_id', { label: 'USPS client ID', layoutGroup: 'shipping-usps' }],
  ['shipping.usps.api_base', { label: 'USPS API base', input: 'url', layoutGroup: 'shipping-usps' }],
  ['shipping.usps.timeout_ms', { label: 'USPS timeout ms', type: 'number', input: 'integer', min: 0, layoutGroup: 'shipping-usps-tuning' }],
  ['shipping.usps.quote_cache_ttl_seconds', { label: 'USPS quote cache TTL seconds', type: 'number', input: 'integer', min: 0, layoutGroup: 'shipping-usps-tuning' }],
  ['shipping.usps.failure_cooldown_seconds', { label: 'USPS failure cooldown seconds', type: 'number', input: 'integer', min: 0, layoutGroup: 'shipping-usps-tuning' }],
  ['shipping.usps.rate_limit_cooldown_seconds', { label: 'USPS rate limit cooldown seconds', type: 'number', input: 'integer', min: 0, layoutGroup: 'shipping-usps-tuning' }],
  ['marketing.default_utm_source', { label: 'Default UTM source', layoutGroup: 'marketing-utm-defaults', help: 'Default utm_source value used by the Store marketing URL builder.' }],
  ['marketing.default_utm_medium', { label: 'Default UTM medium', layoutGroup: 'marketing-utm-defaults', help: 'Default utm_medium value used by the Store marketing URL builder.' }],
  ['marketing.default_utm_campaign', { label: 'Default UTM campaign', layoutGroup: 'marketing-utm-defaults', help: 'Default utm_campaign value used by the Store marketing URL builder.' }],
  ['marketing.default_utm_content', { label: 'Default UTM content', layoutGroup: 'marketing-utm-defaults', help: 'Optional default utm_content value for distinguishing creative variants.' }],
  ['marketing.default_ref', { label: 'Default referral code', layoutGroup: 'marketing-link-defaults', help: 'Optional default referral code appended as ref= when building Store marketing links.' }],
  ['marketing.landing_page_path', { label: 'Landing page path', input: 'url', layoutGroup: 'marketing-link-defaults', help: 'Default Store path or URL used by the marketing link builder.' }],
  ['marketing.share_title', { label: 'Share title', layoutGroup: 'marketing-share-copy', help: 'Default title used for generated marketing snippets.' }],
  ['marketing.share_text', { label: 'Share text', input: 'textarea', help: 'Default short copy used in generated social and email snippets.' }],
  ['design.layout_max_width', { label: 'Layout max width', layoutGroup: 'design-layout', help: 'Maximum width for public page, header, and footer content. Use a CSS length such as 1000px.' }],
  ['design.font_body', { label: 'Body font', layoutGroup: 'design-fonts' }],
  ['design.font_display', { label: 'Heading font', layoutGroup: 'design-fonts' }],
  ['design.color_text', { label: 'Text Color', input: 'color', layoutGroup: 'design-colors', help: 'Main body-copy color used across public pages, admin screens, and Store emails.' }],
  ['design.color_text_muted', { label: 'Muted Color', input: 'color', layoutGroup: 'design-colors', help: 'Lower-emphasis text color used for descriptions, metadata, helper text, and labels.' }],
  ['design.color_surface_subtle', { label: 'Surface Color', input: 'color', layoutGroup: 'design-colors', help: 'Subtle panel background color used for grouped controls, cards, and admin surfaces.' }],
  ['design.color_border', { label: 'Border Color', input: 'color', layoutGroup: 'design-colors', help: 'Control-border and divider color used across storefront and admin UI.' }],
  ['design.color_primary', { label: 'Primary Color', input: 'color', layoutGroup: 'design-colors', help: 'Primary action and strong brand color for buttons, selected tabs, and highlights.' }],
  ['design.radius_lg', { label: 'Button Radius', layoutGroup: 'design-layout' }],
  ['admin.users', { label: 'Users', type: 'admin_users', input: 'admin-users' }],
  ['add_ons.enabled', { label: 'Add-ons Enabled', type: 'boolean', layoutGroup: 'platform-addons', help: 'Controls whether the cart suggests same-type add-on products.' }],
  ['add_ons.product_count', { label: 'Add-on product count', type: 'number', input: 'integer', min: 1, max: 5, step: 1, layoutGroup: 'platform-addons', help: 'Maximum number of same-type product suggestions shown in the cart. The cart shows fewer when fewer matching products exist.' }],
  ['performance.intent_prefetch_enabled', { label: 'Intent prefetch enabled', type: 'boolean', layoutGroup: 'performance' }],
  ['performance.intent_prefetch_delay_ms', { label: 'Intent prefetch delay ms', type: 'number', input: 'integer', min: 0, layoutGroup: 'performance' }],
  ['performance.intent_prefetch_limit', { label: 'Intent prefetch limit', type: 'number', input: 'integer', min: 0, layoutGroup: 'performance' }],
  ['cache.live_inventory_ttl_seconds', { label: 'Live inventory cache TTL seconds', type: 'number', input: 'integer', min: 0, layoutGroup: 'performance' }],
  ['cache.workers_enabled', { label: 'Workers Cache enabled', type: 'boolean', layoutGroup: 'performance', help: 'Global kill switch for every authenticated Store admin Workers Cache route.' }],
  ['cache.workers_telemetry_enabled', { label: 'Workers Cache telemetry enabled', type: 'boolean', layoutGroup: 'performance', help: 'Controls sanitized Analytics Engine cache status, latency, response-size, and operation-budget evidence without customer or order identifiers.' }],
  ['cache.workers_admin_orders_enabled', { label: 'Workers Cache admin Orders enabled', type: 'boolean', layoutGroup: 'performance', help: 'Controls the route-level Workers Cache gateway for non-search admin Orders list reads.' }],
  ['cache.workers_admin_analytics_enabled', { label: 'Workers Cache admin Analytics enabled', type: 'boolean', layoutGroup: 'performance', help: 'Controls cached order-derived Analytics reads.' }],
  ['cache.workers_admin_inventory_enabled', { label: 'Workers Cache admin Inventory enabled', type: 'boolean', layoutGroup: 'performance', help: 'Controls cached coordinator-backed inventory summary reads.' }],
  ['cache.workers_admin_downloads_enabled', { label: 'Workers Cache admin Downloads enabled', type: 'boolean', layoutGroup: 'performance', help: 'Controls cached R2-backed download readiness reads.' }],
  ['debug.console_logging_enabled', { label: 'Console logging enabled', type: 'boolean', layoutGroup: 'debug' }],
  ['debug.verbose_console_logging', { label: 'Verbose console logging', type: 'boolean', layoutGroup: 'debug' }]
]);

function editableAdminSetting(path, type = 'string', lang = DEFAULT_I18N_LANG) {
  const schema = localizedAdminSettingSchema(path, ADMIN_PLATFORM_SETTING_SCHEMA.get(path), lang);
  return {
    label: schema?.label,
    editable: true,
    path,
    type: schema?.type || type,
    input: schema?.input || type || 'text',
    min: schema?.min,
    max: schema?.max,
    step: schema?.step,
    displayMultiplier: schema?.displayMultiplier,
    submitDivisor: schema?.submitDivisor,
    placeholder: schema?.placeholder || '',
    options: schema?.options || [],
    visibleWhen: schema?.visibleWhen || null,
    layoutGroup: schema?.layoutGroup || '',
    help: schema?.help || ''
  };
}

function readOnlyAdminSettingHelp(help, layoutGroup = '') {
  return { help, layoutGroup };
}

function readOnlyConditionalAdminSettingHelp(help, visibleWhen) {
  return { help, visibleWhen };
}



function parseAdminDelimitedList(value) {
  return String(value || '')
    .split(/[\n,]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function normalizeAdminAccessScopes(value) {
  const source = Array.isArray(value)
    ? value
    : String(value || '').split(',');
  return Array.from(new Set(source
    .map((item) => String(item || '').trim())
    .filter(Boolean)));
}

function adminUserCanAccessScope(user = {}, accessScope = '') {
  const scope = String(accessScope || '').trim();
  if (!scope) return user?.role === 'super_admin';
  return user?.role === 'super_admin' || (
    Array.isArray(user?.accessScopes) &&
    user.accessScopes.includes(scope)
  );
}

async function adminUserSettingsRows(env) {
  const users = await getEffectiveAdminUsers(env);
  return users.map((user) => ({
    name: user.name || '',
    email: user.email,
    role: user.role === 'super_admin' ? 'super_admin' : 'limited_admin',
    accessScopes: user.role === 'super_admin' ? [] : normalizeAdminAccessScopes(user.accessScopes || [])
  }));
}

function adminAccessOptions() {
  return [{
    label: 'Store',
    value: STORE_ADMIN_SCOPE
  }];
}

function adminSecretStatusRows(env) {
  const isConfigured = (value) => String(value || '').trim().length > 0;
  const status = (value, required = true) => {
    if (isConfigured(value)) return 'Configured';
    return required ? 'Missing' : 'Optional / not configured';
  };
  const activeStripeSecret = getStripeKey(env);
  const activeStripeWebhookSecret = getStripeWebhookSecret(env);
  const uspsRequired = String(env.USPS_ENABLED || '').toLowerCase() === 'true';
  const zipTaxRequired = String(env.TAX_PROVIDER || '').toLowerCase() === 'zip_tax';
  const turnstileRequired = ['1', 'true', 'yes', 'on'].includes(String(env.ADMIN_TURNSTILE_REQUIRED || '').toLowerCase());
  const secretStatusHelp = (help) => readOnlyAdminSettingHelp(help, 'secrets-credentials');
  const abandonedCartSecretStatus = isConfigured(env.ABANDONED_CART_TOKEN_SECRET)
    ? 'Configured'
    : (getAbandonedCartTokenSecret(env) ? 'Using shared secret' : 'Optional / not configured');

  return [
    ['Stripe secret key', status(activeStripeSecret), secretStatusHelp('Secret Stripe API key for the current Worker mode. Store it in Worker secrets for production or worker/.dev.vars for local development.')],
    ['Stripe webhook secret', status(activeStripeWebhookSecret), secretStatusHelp('Stripe webhook signing secret for the current Worker mode. This must stay outside site config and admin setting drafts.')],
    ['Checkout intent secret', status(env.CHECKOUT_INTENT_SECRET), secretStatusHelp('Signing secret for first-party checkout intent payloads and order draft recovery. Generate a unique value per environment.')],
    ['Magic link secret', status(env.MAGIC_LINK_SECRET), secretStatusHelp('Signing secret used by Store admin and order access flows. Generate a unique value per environment.')],
    ['Abandoned checkout token secret', abandonedCartSecretStatus, secretStatusHelp('Optional dedicated signing secret for reminder resume and unsubscribe links. If unset, Store uses the checkout intent or magic link secret.')],
    ['Admin session secret', status(env.ADMIN_SESSION_SECRET, false), secretStatusHelp('Dedicated signing secret for browser admin sessions. Optional in development because the Worker has fallbacks, but production should set it explicitly.')],
    ['Admin recovery secret', status(env.ADMIN_SECRET), secretStatusHelp('Bearer secret used by protected admin automation and recovery endpoints. Keep this in Worker or GitHub secrets only.')],
    ['Workers Cache purge secret', status(env.WORKERS_CACHE_PURGE_SECRET, false), secretStatusHelp('Optional dedicated bearer used only for reviewed deploy-time or incident cache purge targets. Keep the matching value in Worker and GitHub secrets.')],
    ['Workers Cache evidence secret', status(env.WORKERS_CACHE_EVIDENCE_SECRET, false), secretStatusHelp('Optional dedicated bearer used only by the rate-limited read-only cache metrics probe. Never reuse the purge or admin recovery secret.')],
    ['Admin Turnstile secret', status(env.TURNSTILE_SECRET_KEY || env.ADMIN_TURNSTILE_SECRET_KEY, turnstileRequired), secretStatusHelp('Cloudflare Turnstile secret used to verify admin email sign-in challenges. Required when the admin Turnstile widget is enabled.')],
    ['Resend API key', status(env.RESEND_API_KEY), secretStatusHelp('Email provider API key used for admin magic links and Store order emails. Never store it in _config.yml.')],
    ['Resend webhook secret', status(env.RESEND_WEBHOOK_SECRET, false), secretStatusHelp('Optional Resend/Svix signing secret for delivery, bounce, complaint, and suppression evidence. Production should configure it after creating /webhooks/resend.')],
    ['USPS client secret', status(env.USPS_CLIENT_SECRET, uspsRequired), secretStatusHelp('USPS OAuth client secret for live shipping quotes. Required only when USPS is enabled; the client ID remains non-secret config.')],
    ['ZIP.TAX API key', status(env.ZIP_TAX_API_KEY || env.TAX_API_KEY, zipTaxRequired), secretStatusHelp('ZIP.TAX API key for jurisdiction-level tax lookup. Required only when the ZIP.TAX provider is selected.')],
    ['Cloudflare usage analytics token', status(env.CLOUDFLARE_USAGE_API_TOKEN || env.CLOUDFLARE_ANALYTICS_API_TOKEN, false), secretStatusHelp('Optional read-only Cloudflare GraphQL Analytics token for the admin plan usage tracker. Keep deploy tokens separate from usage tokens.')],
    ['Cloudflare deploy credentials', 'GitHub secret / local shell only', secretStatusHelp('Cloudflare API tokens are not visible to the Worker runtime. Store deploy credentials in GitHub repository secrets or ignored local env files.')]
  ];
}

const ADMIN_PLAN_USAGE_SOURCE_URLS = {
  cloudflareWorkers: 'https://developers.cloudflare.com/analytics/graphql-api/tutorials/querying-workers-metrics/',
  cloudflareKv: 'https://developers.cloudflare.com/kv/observability/metrics-analytics/',
  resendUsage: 'https://resend.com/settings/usage',
  resendRateLimit: 'https://resend.com/docs/api-reference/rate-limit',
  resendPricing: 'https://resend.com/pricing'
};

const ADMIN_CLOUDFLARE_PLAN_CATALOG = {
  unknown: {
    label: 'Plan not detected',
    upgradeUrl: 'https://dash.cloudflare.com/?to=/:account/workers/plans'
  },
  free: {
    label: 'Free',
    upgradeUrl: 'https://dash.cloudflare.com/?to=/:account/workers/plans',
    workerRequestsDaily: 100000,
    kvReadsDaily: 100000,
    kvWritesDaily: 1000,
    kvDeletesDaily: 1000,
    kvListsDaily: 1000
  },
  standard: {
    label: 'Workers Paid',
    upgradeUrl: 'https://dash.cloudflare.com/?to=/:account/workers/plans',
    workerRequestsMonthly: 10000000,
    kvReadsMonthly: 10000000,
    kvWritesMonthly: 1000000,
    kvDeletesMonthly: 1000000,
    kvListsMonthly: 1000000
  }
};

const ADMIN_RESEND_PLAN_CATALOG = {
  unknown: {
    label: 'Plan not detected',
    upgradeUrl: 'https://resend.com/settings/billing',
    emailsDaily: null,
    emailsMonthly: null
  },
  paid: {
    label: 'Paid plan',
    upgradeUrl: 'https://resend.com/settings/billing',
    emailsDaily: null,
    emailsMonthly: null
  },
  free: {
    label: 'Free',
    upgradeUrl: 'https://resend.com/settings/billing',
    emailsDaily: 100,
    emailsMonthly: 3000
  },
  pro: {
    label: 'Pro',
    upgradeUrl: 'https://resend.com/settings/billing',
    emailsDaily: null,
    emailsMonthly: 50000
  },
  scale: {
    label: 'Scale',
    upgradeUrl: 'https://resend.com/settings/billing',
    emailsDaily: null,
    emailsMonthly: 100000
  }
};

function normalizeAdminPlanKey(value, fallback = 'free') {
  return String(value || fallback || 'free')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '') || fallback;
}

function normalizeCloudflarePlanKey(value, fallback = 'unknown') {
  const key = normalizeAdminPlanKey(value, fallback);
  if (['paid', 'workers_paid', 'standard_paid', 'standard'].includes(key)) return 'standard';
  return ADMIN_CLOUDFLARE_PLAN_CATALOG[key] ? key : fallback;
}

function normalizeResendPlanKey(value, fallback = 'unknown') {
  const key = normalizeAdminPlanKey(value, fallback);
  if (['transactional_pro', 'email_pro'].includes(key)) return 'pro';
  if (['transactional_scale', 'email_scale'].includes(key)) return 'scale';
  return ADMIN_RESEND_PLAN_CATALOG[key] ? key : fallback;
}

function adminUsageNumber(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function adminPlanUsagePercent(value, fallback) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.max(1, Math.min(100, parsed));
}

function adminPlanUsageThresholds(env) {
  const warning = adminPlanUsagePercent(env.PLAN_USAGE_WARNING_PERCENT || env.ADMIN_PLAN_USAGE_WARNING_PERCENT, 80);
  const critical = adminPlanUsagePercent(env.PLAN_USAGE_CRITICAL_PERCENT || env.ADMIN_PLAN_USAGE_CRITICAL_PERCENT, 95);
  return {
    warning,
    critical: Math.max(warning, critical)
  };
}

function adminPlanLimit(env, name, fallback) {
  const override = adminUsageNumber(env[name]);
  if (override !== null && override >= 0) return override;
  return fallback === null || fallback === undefined ? null : Number(fallback || 0);
}

function adminPlanMetric(config, thresholds) {
  if (config.unlimited === true) {
    return {
      id: config.id,
      label: config.label,
      period: config.period || 'monthly',
      used: null,
      limit: null,
      unit: config.unit || 'count',
      percent: null,
      severity: 'ok',
      unlimited: true,
      source: config.source || '',
      help: config.help || ''
    };
  }
  const used = adminUsageNumber(config.used);
  const limit = adminUsageNumber(config.limit);
  const hasLimit = limit !== null && limit > 0;
  const percent = used !== null && hasLimit ? (used / limit) * 100 : null;
  let severity = 'unknown';
  if (percent !== null) {
    severity = percent >= thresholds.critical ? 'critical' : percent >= thresholds.warning ? 'warning' : 'ok';
  }
  return {
    id: config.id,
    label: config.label,
    period: config.period || 'monthly',
    used,
    limit: hasLimit ? limit : null,
    unit: config.unit || 'count',
    percent,
    severity,
    source: config.source || '',
    help: config.help || ''
  };
}

function adminConfiguredCloudflarePlanKey(env) {
  const raw = String(env.PLAN_USAGE_CLOUDFLARE_PLAN || env.CLOUDFLARE_PLAN || env.CLOUDFLARE_WORKERS_PLAN || '').trim();
  return raw ? normalizeCloudflarePlanKey(raw, 'unknown') : '';
}

function adminConfiguredResendPlanKey(env) {
  const raw = String(env.PLAN_USAGE_RESEND_PLAN || env.RESEND_PLAN || '').trim();
  return raw ? normalizeResendPlanKey(raw, 'unknown') : '';
}

function adminUtcDateString(date) {
  return date.toISOString().slice(0, 10);
}

function adminUtcStartOfDay(date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

function adminUtcStartOfMonth(date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
}

function sumAdminWorkersUsageRows(rows = []) {
  return (Array.isArray(rows) ? rows : []).reduce((totals, row) => {
    totals.requests += Number(row?.sum?.requests || 0) || 0;
    totals.subrequests += Number(row?.sum?.subrequests || 0) || 0;
    totals.errors += Number(row?.sum?.errors || 0) || 0;
    return totals;
  }, { requests: 0, subrequests: 0, errors: 0 });
}

function sumAdminKvUsageRows(rows = []) {
  return (Array.isArray(rows) ? rows : []).reduce((totals, row) => {
    const action = String(row?.dimensions?.actionType || '').trim().toLowerCase();
    const requests = Number(row?.sum?.requests || 0) || 0;
    if (action === 'read') totals.reads += requests;
    else if (action === 'write') totals.writes += requests;
    else if (action === 'delete') totals.deletes += requests;
    else if (action === 'list') totals.lists += requests;
    else totals.other += requests;
    return totals;
  }, { reads: 0, writes: 0, deletes: 0, lists: 0, other: 0 });
}

async function fetchAdminCloudflareGraphql(token, query, variables) {
  const response = await fetch('https://api.cloudflare.com/client/v4/graphql', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ query, variables })
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || (Array.isArray(body?.errors) && body.errors.length > 0)) {
    throw new Error('cloudflare_graphql_failed');
  }
  return body?.data || {};
}

async function fetchAdminCloudflareWorkersUsage(token, accountTag, scriptName, now = new Date()) {
  const dayStart = adminUtcStartOfDay(now);
  const monthStart = adminUtcStartOfMonth(now);
  const scriptVariable = scriptName ? ', $scriptName: string' : '';
  const scriptFilter = scriptName ? 'scriptName: $scriptName,' : '';
  const query = `
    query AdminWorkersPlanUsage($accountTag: string!, $dayStart: string, $dayEnd: string, $monthStart: string, $monthEnd: string${scriptVariable}) {
      viewer {
        accounts(filter: { accountTag: $accountTag }) {
          day: workersInvocationsAdaptive(limit: 10000, filter: { ${scriptFilter} datetime_geq: $dayStart, datetime_leq: $dayEnd }) {
            sum { requests subrequests errors }
          }
          month: workersInvocationsAdaptive(limit: 10000, filter: { ${scriptFilter} datetime_geq: $monthStart, datetime_leq: $monthEnd }) {
            sum { requests subrequests errors }
          }
        }
      }
    }
  `;
  const variables = {
    accountTag,
    dayStart: dayStart.toISOString(),
    dayEnd: now.toISOString(),
    monthStart: monthStart.toISOString(),
    monthEnd: now.toISOString()
  };
  if (scriptName) variables.scriptName = scriptName;
  const data = await fetchAdminCloudflareGraphql(token, query, variables);
  const account = data?.viewer?.accounts?.[0] || {};
  return {
    day: sumAdminWorkersUsageRows(account.day || []),
    month: sumAdminWorkersUsageRows(account.month || [])
  };
}

async function fetchAdminCloudflareKvUsage(token, accountTag, now = new Date()) {
  const dayStart = adminUtcDateString(adminUtcStartOfDay(now));
  const monthStart = adminUtcDateString(adminUtcStartOfMonth(now));
  const today = adminUtcDateString(now);
  const query = `
    query AdminKvPlanUsage($accountTag: string!, $dayStart: Date, $monthStart: Date, $today: Date) {
      viewer {
        accounts(filter: { accountTag: $accountTag }) {
          day: kvOperationsAdaptiveGroups(filter: { date_geq: $dayStart, date_leq: $today }, limit: 10000) {
            sum { requests }
            dimensions { actionType }
          }
          month: kvOperationsAdaptiveGroups(filter: { date_geq: $monthStart, date_leq: $today }, limit: 10000) {
            sum { requests }
            dimensions { actionType }
          }
        }
      }
    }
  `;
  const data = await fetchAdminCloudflareGraphql(token, query, { accountTag, dayStart, monthStart, today });
  const account = data?.viewer?.accounts?.[0] || {};
  return {
    day: sumAdminKvUsageRows(account.day || []),
    month: sumAdminKvUsageRows(account.month || [])
  };
}

async function fetchAdminCloudflareSubscriptions(token, accountTag) {
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountTag)}/subscriptions`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json'
    }
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body?.success === false) {
    throw new Error('cloudflare_subscriptions_failed');
  }
  return Array.isArray(body?.result) ? body.result : [];
}

function isActiveAdminCloudflareSubscription(subscription = {}) {
  const state = String(subscription?.state || '').trim().toLowerCase();
  return !['cancelled', 'failed', 'expired'].includes(state);
}

function adminCloudflareSubscriptionText(subscription = {}) {
  const plan = subscription?.rate_plan || {};
  return [
    subscription?.id,
    subscription?.price,
    plan?.id,
    plan?.public_name,
    plan?.scope,
    ...(Array.isArray(plan?.sets) ? plan.sets : [])
  ].map((value) => String(value || '').toLowerCase()).join(' ');
}

function adminCloudflareSubscriptionMatchesWorkers(subscription = {}) {
  return /\bworkers?\b/.test(adminCloudflareSubscriptionText(subscription));
}

function detectAdminCloudflarePlanFromSubscriptions(subscriptions = []) {
  const activeSubscriptions = (Array.isArray(subscriptions) ? subscriptions : [])
    .filter(isActiveAdminCloudflareSubscription);
  const workerSubscription = activeSubscriptions.find(adminCloudflareSubscriptionMatchesWorkers);
  if (!workerSubscription) return { planKey: 'free', planSource: 'cloudflare-subscriptions' };
  const text = adminCloudflareSubscriptionText(workerSubscription);
  const price = Number(workerSubscription?.price);
  if (/\b(free|workers_free)\b/.test(text)) return { planKey: 'free', planSource: 'cloudflare-subscriptions' };
  if (/\b(paid|standard|workers_paid)\b/.test(text) || (Number.isFinite(price) && price > 0)) {
    return { planKey: 'standard', planSource: 'cloudflare-subscriptions' };
  }
  return { planKey: 'unknown', planSource: 'cloudflare-subscriptions' };
}

async function detectAdminCloudflarePlan(token, accountTag, configuredPlanKey) {
  if (configuredPlanKey && configuredPlanKey !== 'unknown') {
    return { planKey: configuredPlanKey, planSource: 'configured' };
  }
  try {
    return detectAdminCloudflarePlanFromSubscriptions(await fetchAdminCloudflareSubscriptions(token, accountTag));
  } catch (_error) {
    return { planKey: configuredPlanKey || 'unknown', planSource: 'unavailable' };
  }
}

function adminCloudflarePlanMetrics(env, planKey, usage, thresholds) {
  const plan = ADMIN_CLOUDFLARE_PLAN_CATALOG[planKey] || ADMIN_CLOUDFLARE_PLAN_CATALOG.unknown;
  const paidPlan = planKey === 'standard';
  const period = paidPlan ? 'monthly' : 'daily';
  const workersUsage = paidPlan ? usage?.workers?.month : usage?.workers?.day;
  const kvUsage = paidPlan ? usage?.kv?.month : usage?.kv?.day;
  const suffix = paidPlan ? 'MONTHLY' : 'DAILY';
  const labelSuffix = paidPlan ? 'this month' : 'today';

  return [
    adminPlanMetric({
      id: 'cloudflare-workers-requests',
      label: 'Workers requests',
      period,
      used: workersUsage?.requests,
      limit: adminPlanLimit(env, `CLOUDFLARE_WORKERS_REQUESTS_${suffix}_LIMIT`, paidPlan ? plan.workerRequestsMonthly : plan.workerRequestsDaily),
      unit: 'requests',
      source: 'Cloudflare GraphQL Analytics',
      help: `Worker invocation requests ${labelSuffix}.`
    }, thresholds),
    adminPlanMetric({
      id: 'cloudflare-kv-reads',
      label: 'KV reads',
      period,
      used: kvUsage?.reads,
      limit: adminPlanLimit(env, `CLOUDFLARE_KV_READS_${suffix}_LIMIT`, paidPlan ? plan.kvReadsMonthly : plan.kvReadsDaily),
      unit: 'operations',
      source: 'Cloudflare GraphQL Analytics',
      help: `Workers KV read operations ${labelSuffix}.`
    }, thresholds),
    adminPlanMetric({
      id: 'cloudflare-kv-writes',
      label: 'KV writes',
      period,
      used: kvUsage?.writes,
      limit: adminPlanLimit(env, `CLOUDFLARE_KV_WRITES_${suffix}_LIMIT`, paidPlan ? plan.kvWritesMonthly : plan.kvWritesDaily),
      unit: 'operations',
      source: 'Cloudflare GraphQL Analytics',
      help: `Workers KV write operations ${labelSuffix}.`
    }, thresholds),
    adminPlanMetric({
      id: 'cloudflare-kv-deletes',
      label: 'KV deletes',
      period,
      used: kvUsage?.deletes,
      limit: adminPlanLimit(env, `CLOUDFLARE_KV_DELETES_${suffix}_LIMIT`, paidPlan ? plan.kvDeletesMonthly : plan.kvDeletesDaily),
      unit: 'operations',
      source: 'Cloudflare GraphQL Analytics',
      help: `Workers KV delete operations ${labelSuffix}.`
    }, thresholds),
    adminPlanMetric({
      id: 'cloudflare-kv-lists',
      label: 'KV list operations',
      period,
      used: kvUsage?.lists,
      limit: adminPlanLimit(env, `CLOUDFLARE_KV_LISTS_${suffix}_LIMIT`, paidPlan ? plan.kvListsMonthly : plan.kvListsDaily),
      unit: 'operations',
      source: 'Cloudflare GraphQL Analytics',
      help: `Workers KV list operations ${labelSuffix}.`
    }, thresholds)
  ];
}

async function buildAdminCloudflarePlanUsage(env, thresholds) {
  const configuredPlanKey = adminConfiguredCloudflarePlanKey(env);
  const token = String(env.CLOUDFLARE_USAGE_API_TOKEN || env.CLOUDFLARE_ANALYTICS_API_TOKEN || '').trim();
  const accountTag = String(env.CLOUDFLARE_ACCOUNT_ID || '').trim();
  const scriptName = String(env.CLOUDFLARE_WORKER_SCRIPT_NAME || env.WORKER_SCRIPT_NAME || '').trim();
  let planKey = configuredPlanKey || 'unknown';
  let planSource = configuredPlanKey ? 'configured' : 'unknown';
  let status = 'ok';
  let statusMessage = 'Usage refreshed from Cloudflare GraphQL Analytics.';
  let usage = null;

  if (!token || !accountTag) {
    status = 'missing_credentials';
    statusMessage = 'Add CLOUDFLARE_USAGE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID to refresh Cloudflare usage.';
  } else {
    try {
      const [workers, kv, detectedPlan] = await Promise.all([
        fetchAdminCloudflareWorkersUsage(token, accountTag, scriptName),
        fetchAdminCloudflareKvUsage(token, accountTag),
        detectAdminCloudflarePlan(token, accountTag, configuredPlanKey)
      ]);
      usage = { workers, kv };
      planKey = detectedPlan?.planKey || planKey;
      planSource = detectedPlan?.planSource || planSource;
    } catch (_error) {
      status = 'unavailable';
      statusMessage = 'Cloudflare usage could not be refreshed. Check the read-only analytics token and account scope.';
    }
  }
  const plan = ADMIN_CLOUDFLARE_PLAN_CATALOG[planKey] || ADMIN_CLOUDFLARE_PLAN_CATALOG.unknown;

  return {
    id: 'cloudflare',
    name: 'Cloudflare',
    planName: plan.label,
    planKey,
    planSource,
    status,
    statusMessage,
    upgradeUrl: plan.upgradeUrl,
    scope: scriptName ? `Worker script: ${scriptName}` : 'Account-wide Workers and KV usage',
    metrics: adminCloudflarePlanMetrics(env, planKey, usage, thresholds),
    sources: [ADMIN_PLAN_USAGE_SOURCE_URLS.cloudflareWorkers, ADMIN_PLAN_USAGE_SOURCE_URLS.cloudflareKv]
  };
}

function parseResendQuotaHeader(value) {
  const numbers = String(value || '').match(/[\d,]+/g);
  if (!numbers || !numbers.length) return null;
  const used = Number(String(numbers[0] || '').replace(/,/g, ''));
  const limit = numbers.length > 1 ? Number(String(numbers[1] || '').replace(/,/g, '')) : null;
  return {
    used: Number.isFinite(used) ? used : null,
    limit: Number.isFinite(limit) ? limit : null
  };
}

function formatAdminPlanInteger(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number.toLocaleString('en-US') : String(value || '');
}

function detectAdminResendPlanFromMonthlyLimit(limit, planSource) {
  const monthlyLimit = adminUsageNumber(limit);
  if (monthlyLimit === null || monthlyLimit <= 0) return null;
  const matchingPlanEntry = Object.entries(ADMIN_RESEND_PLAN_CATALOG)
    .find(([, plan]) => plan.emailsMonthly === monthlyLimit);
  if (matchingPlanEntry) {
    return {
      planKey: matchingPlanEntry[0],
      planName: matchingPlanEntry[1].label,
      planSource
    };
  }
  return {
    planKey: 'paid',
    planName: `${formatAdminPlanInteger(monthlyLimit)} emails / mo`,
    planSource
  };
}

function detectAdminResendPlan(env, usage) {
  const configuredPlanKey = adminConfiguredResendPlanKey(env);
  if (configuredPlanKey && configuredPlanKey !== 'unknown') {
    const configuredPlan = ADMIN_RESEND_PLAN_CATALOG[configuredPlanKey] || ADMIN_RESEND_PLAN_CATALOG.unknown;
    return { planKey: configuredPlanKey, planName: configuredPlan.label, planSource: 'configured' };
  }
  const monthlyHeader = parseResendQuotaHeader(usage?.monthlyQuota);
  const dailyHeader = parseResendQuotaHeader(usage?.dailyQuota);
  if (dailyHeader && dailyHeader.used !== null) {
    return { planKey: 'free', planName: ADMIN_RESEND_PLAN_CATALOG.free.label, planSource: 'resend-quota-headers' };
  }
  if (monthlyHeader && monthlyHeader.limit !== null) {
    return detectAdminResendPlanFromMonthlyLimit(monthlyHeader.limit, 'resend-quota-headers');
  }
  const configuredMonthlyPlan = detectAdminResendPlanFromMonthlyLimit(env.RESEND_EMAILS_MONTHLY_LIMIT, 'configured-limit');
  if (configuredMonthlyPlan) {
    return configuredMonthlyPlan;
  }
  if (monthlyHeader && monthlyHeader.used !== null) {
    return { planKey: 'paid', planName: ADMIN_RESEND_PLAN_CATALOG.paid.label, planSource: 'resend-quota-headers' };
  }
  return {
    planKey: configuredPlanKey || 'unknown',
    planName: (ADMIN_RESEND_PLAN_CATALOG[configuredPlanKey] || ADMIN_RESEND_PLAN_CATALOG.unknown).label,
    planSource: configuredPlanKey ? 'configured' : 'unknown'
  };
}

function adminResendPlanMetrics(env, planKey, usage, thresholds) {
  const plan = ADMIN_RESEND_PLAN_CATALOG[planKey] || ADMIN_RESEND_PLAN_CATALOG.unknown;
  const monthlyHeader = parseResendQuotaHeader(usage?.monthlyQuota);
  const dailyHeader = parseResendQuotaHeader(usage?.dailyQuota);
  const rateLimit = adminUsageNumber(usage?.rateLimit);
  const rateRemaining = adminUsageNumber(usage?.rateRemaining);
  const metrics = [
    adminPlanMetric({
      id: 'resend-monthly-emails',
      label: 'Monthly emails',
      period: 'monthly',
      used: monthlyHeader?.used,
      limit: adminPlanLimit(env, 'RESEND_EMAILS_MONTHLY_LIMIT', monthlyHeader?.limit ?? plan.emailsMonthly),
      unit: 'emails',
      source: 'Resend quota headers',
      help: 'Sent and received emails counted against the current monthly quota.'
    }, thresholds)
  ];

  if (dailyHeader && dailyHeader.used !== null) {
    metrics.push(adminPlanMetric({
      id: 'resend-daily-emails',
      label: 'Daily emails',
      period: 'daily',
      used: dailyHeader?.used,
      limit: adminPlanLimit(env, 'RESEND_EMAILS_DAILY_LIMIT', dailyHeader?.limit ?? plan.emailsDaily),
      unit: 'emails',
      source: 'Resend quota headers',
      help: 'Daily email quota usage. Resend only sends this header for free-plan accounts.'
    }, thresholds));
  } else if (['paid', 'pro', 'scale'].includes(planKey)) {
    metrics.push(adminPlanMetric({
      id: 'resend-daily-emails',
      label: 'Daily emails',
      period: 'daily',
      unlimited: true,
      unit: 'emails',
      source: 'Resend quota headers',
      help: 'Paid Resend transactional plans do not have a daily email quota.'
    }, thresholds));
  }

  if (rateLimit !== null && rateLimit > 0) {
    metrics.push(adminPlanMetric({
      id: 'resend-api-rate-window',
      label: 'API rate window',
      period: 'rate_limit',
      used: rateRemaining === null ? null : Math.max(0, rateLimit - rateRemaining),
      limit: rateLimit,
      unit: 'requests',
      source: 'Resend rate-limit headers',
      help: usage?.rateReset ? `Current API rate-limit window. Resets at ${usage.rateReset}.` : 'Current API rate-limit window.'
    }, thresholds));
  }

  return metrics;
}

async function fetchAdminResendUsage(apiKey) {
  const response = await fetch('https://api.resend.com/emails?limit=1', {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Accept: 'application/json'
    }
  });
  if (!response.ok && response.status !== 429) {
    throw new Error('resend_usage_failed');
  }
  return {
    dailyQuota: response.headers.get('x-resend-daily-quota') || '',
    monthlyQuota: response.headers.get('x-resend-monthly-quota') || '',
    rateLimit: response.headers.get('ratelimit-limit') || '',
    rateRemaining: response.headers.get('ratelimit-remaining') || '',
    rateReset: response.headers.get('ratelimit-reset') || response.headers.get('retry-after') || ''
  };
}

async function buildAdminResendPlanUsage(env, thresholds) {
  let detectedPlan = detectAdminResendPlan(env, null);
  const apiKey = String(env.RESEND_API_KEY || '').trim();
  let status = 'ok';
  let statusMessage = 'Usage refreshed from Resend response headers.';
  let usage = null;

  if (!apiKey) {
    status = 'missing_credentials';
    statusMessage = 'Add RESEND_API_KEY to refresh Resend usage.';
  } else {
    try {
      usage = await fetchAdminResendUsage(apiKey);
      detectedPlan = detectAdminResendPlan(env, usage);
    } catch (_error) {
      status = 'unavailable';
      statusMessage = 'Resend usage could not be refreshed. Check the API key and rate limits.';
    }
  }

  return {
    id: 'resend',
    name: 'Resend',
    planName: detectedPlan.planName,
    planKey: detectedPlan.planKey,
    planSource: detectedPlan.planSource,
    status,
    statusMessage,
    upgradeUrl: (ADMIN_RESEND_PLAN_CATALOG[detectedPlan.planKey] || ADMIN_RESEND_PLAN_CATALOG.paid).upgradeUrl,
    links: [{
      label: 'Usage',
      url: ADMIN_PLAN_USAGE_SOURCE_URLS.resendUsage
    }],
    scope: 'Team email quota',
    metrics: adminResendPlanMetrics(env, detectedPlan.planKey, usage, thresholds),
    sources: [ADMIN_PLAN_USAGE_SOURCE_URLS.resendRateLimit, ADMIN_PLAN_USAGE_SOURCE_URLS.resendPricing]
  };
}

async function handleAdminPlanUsage(request, env) {
  const auth = await requireAdminSession(request, env, 'settings:publish');
  if (!auth.ok) return auth.response;
  const thresholds = adminPlanUsageThresholds(env);
  const [cloudflare, resend] = await Promise.all([
    buildAdminCloudflarePlanUsage(env, thresholds),
    buildAdminResendPlanUsage(env, thresholds)
  ]);
  return privateJsonResponse({
    user: auth.user,
    thresholds,
    providers: [cloudflare, resend],
    writeBudget: adminReadBudget(),
    generatedAt: new Date().toISOString()
  }, 200, env);
}

async function adminCardStatementSettings(env) {
  const secret = getStripeKey(env);
  const prefix = /^sk_(?:test|live)_smoke$/i.test(secret) ? ''
    : await readCardPrefix(secret, { stripeVersion: DEFAULT_STRIPE_API_VERSION });
  return cardStatementSettings(prefix);
}

async function handleAdminSettings(request, env) {
  const auth = await requireAdminSession(request, env, 'settings:read');
  if (!auth.ok) return auth.response;

  const sections = [];
  const adminLang = preferredAdminSettingsLang(request);
  const canonicalSiteBase = env.CANONICAL_SITE_BASE || env.SITE_BASE;
  const canonicalWorkerBase = env.CANONICAL_WORKER_BASE || env.WORKER_BASE;
  const seoSameAs = parseAdminDelimitedList(env.SEO_SAME_AS);
  const platformLogoPath = env.EMAIL_LOGO_PATH || '/assets/images/defaults/dust-wave-square.png';
  const platformFooterLogoPath = env.PLATFORM_FOOTER_LOGO_PATH || platformLogoPath;
  const platformFaviconPath = env.PLATFORM_FAVICON_PATH || '/assets/icons/favicon.png';
  const platformDefaultSocialImagePath = env.PLATFORM_DEFAULT_SOCIAL_IMAGE_PATH || platformLogoPath;
  const seoReturnPolicyCountry = env.SEO_RETURN_POLICY_APPLICABLE_COUNTRY || env.SHIPPING_ORIGIN_COUNTRY || 'US';
  const seoReturnPolicyCategory = env.SEO_RETURN_POLICY_CATEGORY || 'https://schema.org/MerchantReturnNotPermitted';
  const seoMerchantReturnDays = Number.parseInt(String(env.SEO_MERCHANT_RETURN_DAYS || '14'), 10) || 14;
  const seoReturnFees = env.SEO_RETURN_FEES || 'https://schema.org/ReturnFeesCustomerResponsibility';
  const seoReturnMethod = env.SEO_RETURN_METHOD || 'https://schema.org/ReturnByMail';
  const defaultMarketingShareTitle = env.MARKETING_SHARE_TITLE || env.PLATFORM_NAME || env.SITE_TITLE || 'Store';
  const defaultMarketingShareText = env.MARKETING_SHARE_TEXT || env.SITE_DESCRIPTION || '';
  const addOnsEnabled = String(env.ADD_ONS_ENABLED ?? 'true').toLowerCase() !== 'false';
  const addOnProductCount = Math.max(1, Math.min(5, Number.parseInt(String(env.ADD_ON_PRODUCT_COUNT || '3'), 10) || 3));

  if (auth.user.role === 'super_admin') {
    sections.push(
      adminSettingsSection('Platform', [
        ['Site title', env.SITE_TITLE || env.PLATFORM_NAME, editableAdminSetting('title')],
        ['Name', env.PLATFORM_NAME, editableAdminSetting('platform.name')],
        ['Company', env.PLATFORM_COMPANY_NAME, editableAdminSetting('platform.company_name')],
        ['Site author', env.PLATFORM_AUTHOR, editableAdminSetting('author')],
        ['Default creator name', env.PLATFORM_DEFAULT_CREATOR_NAME || env.PLATFORM_COMPANY_NAME || env.PLATFORM_AUTHOR, editableAdminSetting('platform.default_creator_name')],
        ['Default timezone', getPlatformTimeZone(env), editableAdminSetting('platform.timezone')],
        ['Support email', env.SUPPORT_EMAIL, editableAdminSetting('platform.support_email')],
        ['Site description', env.SITE_DESCRIPTION, editableAdminSetting('description')],
        ['Orders email from', env.ORDERS_EMAIL_FROM, editableAdminSetting('platform.orders_email_from')],
        ['Updates email from', env.UPDATES_EMAIL_FROM, editableAdminSetting('platform.updates_email_from')],
        ['Add-ons Enabled', addOnsEnabled, editableAdminSetting('add_ons.enabled', 'boolean')],
        ['Add-on product count', addOnProductCount, editableAdminSetting('add_ons.product_count', 'number')],
        ['App mode', env.APP_MODE, readOnlyAdminSettingHelp('The runtime environment mode currently used by the Worker, such as live or test.')]
      ]),
      adminSettingsSection('Post-event email', [
        ['Commercial email postal address', env.EVENT_FOLLOWUP_POSTAL_ADDRESS || '', editableAdminSetting('email.event_followup.postal_address')],
        ['Post-event delay hours', Number(env.EVENT_FOLLOWUP_DELAY_HOURS || 24), editableAdminSetting('email.event_followup.delay_hours', 'number')],
        ['Post-event mission statement (English)', env.EVENT_FOLLOWUP_MISSION || '', editableAdminSetting('email.event_followup.mission')],
        ['Post-event mission statement (Spanish)', env.EVENT_FOLLOWUP_MISSION_ES || '', editableAdminSetting('email.event_followup.mission_es')],
        ['Organization URL', env.EVENT_FOLLOWUP_ORGANIZATION_URL || '', editableAdminSetting('email.event_followup.organization_url')],
        ['Merch shop URL', env.EVENT_FOLLOWUP_SHOP_URL || env.SITE_BASE || '', editableAdminSetting('email.event_followup.shop_url')],
        ['Project-support URL', env.EVENT_FOLLOWUP_PROJECT_SUPPORT_URL || '', editableAdminSetting('email.event_followup.project_support_url')],
        ['Project-support name', env.EVENT_FOLLOWUP_PROJECT_SUPPORT_NAME || '', editableAdminSetting('email.event_followup.project_support_name')],
        ['One-time support URL', env.EVENT_FOLLOWUP_SUPPORT_ONE_TIME_URL || '', editableAdminSetting('email.event_followup.support_one_time_url')],
        ['Suggested amount (USD)', Number(env.EVENT_FOLLOWUP_SUPPORT_ONE_TIME_SUGGESTED_USD || 10), editableAdminSetting('email.event_followup.support_one_time_suggested_usd', 'number')],
        ['Monthly support URL', env.EVENT_FOLLOWUP_SUPPORT_MONTHLY_URL || '', editableAdminSetting('email.event_followup.support_monthly_url')],
        ['Monthly amount (USD)', Number(env.EVENT_FOLLOWUP_SUPPORT_MONTHLY_USD || 5), editableAdminSetting('email.event_followup.support_monthly_usd', 'number')],
        ['Newsletter opt-in URL', env.EVENT_FOLLOWUP_NEWSLETTER_URL || '', editableAdminSetting('email.event_followup.newsletter_url')],
        ['Email preview', '', { input: 'event-followup-preview', hideLabel: true }]
      ]),
      adminSettingsSection('Brand & SEO', [
        ['Logo', platformLogoPath, editableAdminSetting('platform.logo_path')],
        ['Footer logo', platformFooterLogoPath, editableAdminSetting('platform.footer_logo_path')],
        ['Favicon', platformFaviconPath, editableAdminSetting('platform.favicon_path', 'string', adminLang)],
        ['Default social image', platformDefaultSocialImagePath, editableAdminSetting('platform.default_social_image_path', 'string', adminLang)],
        ['X handle', env.SEO_X_HANDLE, editableAdminSetting('seo.x_handle', 'string', adminLang)],
        ['Default social image alt', env.SEO_DEFAULT_SOCIAL_IMAGE_ALT || env.PLATFORM_NAME, editableAdminSetting('seo.default_social_image_alt', 'string', adminLang)],
        ['Same-as links', seoSameAs, editableAdminSetting('seo.same_as', 'list', adminLang)],
        ['Return policy country', seoReturnPolicyCountry, editableAdminSetting('seo.merchant_return_policy.applicable_country', 'string', adminLang)],
        ['Return policy type', seoReturnPolicyCategory, editableAdminSetting('seo.merchant_return_policy.return_policy_category', 'string', adminLang)],
        ['Return window days', seoMerchantReturnDays, editableAdminSetting('seo.merchant_return_policy.merchant_return_days', 'number', adminLang)],
        ['Return fees', seoReturnFees, editableAdminSetting('seo.merchant_return_policy.return_fees', 'string', adminLang)],
        ['Return method', seoReturnMethod, editableAdminSetting('seo.merchant_return_policy.return_method', 'string', adminLang)]
      ], adminLang),
      adminSettingsSection('Canonical URLs', [
        ['Production site URL', canonicalSiteBase, editableAdminSetting('platform.site_url')],
        ['Production Worker URL', canonicalWorkerBase, editableAdminSetting('platform.worker_url')]
      ]),
      adminSettingsSection('Checkout', [
        ['Stripe publishable key', env.STRIPE_PUBLISHABLE_KEY || '', editableAdminSetting('checkout.stripe_publishable_key')],
        ['Card statement name', env.CARD_STATEMENT_NAME || '', editableAdminSetting('payments.statement_descriptor_suffix', 'string', adminLang)]
      ]),
      adminSettingsSection('Pricing', [
        ['Sales Tax Rate', env.SALES_TAX_RATE, editableAdminSetting('pricing.sales_tax_rate', 'number')],
        ['Default Platform Tip Percent', env.DEFAULT_PLATFORM_TIP_PERCENT, editableAdminSetting('pricing.default_tip_percent', 'number')],
        ['Max Platform Tip Percent', env.MAX_PLATFORM_TIP_PERCENT, editableAdminSetting('pricing.max_tip_percent', 'number')]
      ]),
      adminSettingsSection('Tax', [
        ['Provider', env.TAX_PROVIDER, editableAdminSetting('tax.provider')],
        ['Origin country', env.TAX_ORIGIN_COUNTRY, editableAdminSetting('tax.origin_country')],
        ['Use regional origin', env.TAX_USE_REGIONAL_ORIGIN, editableAdminSetting('tax.use_regional_origin', 'boolean')],
        ['New Mexico GRT API base', env.NM_GRT_API_BASE, editableAdminSetting('tax.nm_grt_api_base')],
        ['ZIP.TAX API base', env.ZIP_TAX_API_BASE, editableAdminSetting('tax.zip_tax_api_base')]
      ]),
      adminSettingsSection('Shipping', [
        ['Origin postal code', env.SHIPPING_ORIGIN_ZIP, editableAdminSetting('shipping.origin_zip')],
        ['Origin country', env.SHIPPING_ORIGIN_COUNTRY, editableAdminSetting('shipping.origin_country')],
        ['Fallback Shipping Fee (USD)', env.SHIPPING_FALLBACK_FLAT_RATE, editableAdminSetting('shipping.fallback_flat_rate', 'number')],
        ['Free shipping default', env.FREE_SHIPPING_DEFAULT, editableAdminSetting('shipping.free_shipping_default', 'boolean')],
        ['Default shipping option', env.SHIPPING_DEFAULT_OPTION || 'standard', editableAdminSetting('shipping.default_option')],
        ['USPS enabled', env.USPS_ENABLED, editableAdminSetting('shipping.usps.enabled', 'boolean')],
        ['USPS client ID', env.USPS_CLIENT_ID, editableAdminSetting('shipping.usps.client_id')],
        ['USPS API base', env.USPS_API_BASE, editableAdminSetting('shipping.usps.api_base')],
        ['USPS timeout ms', env.USPS_TIMEOUT_MS, editableAdminSetting('shipping.usps.timeout_ms', 'number')],
        ['USPS quote cache TTL seconds', env.USPS_QUOTE_CACHE_TTL_SECONDS, editableAdminSetting('shipping.usps.quote_cache_ttl_seconds', 'number')],
        ['USPS failure cooldown seconds', env.USPS_FAILURE_COOLDOWN_SECONDS, editableAdminSetting('shipping.usps.failure_cooldown_seconds', 'number')],
        ['USPS rate limit cooldown seconds', env.USPS_RATE_LIMIT_COOLDOWN_SECONDS, editableAdminSetting('shipping.usps.rate_limit_cooldown_seconds', 'number')]
      ]),
      adminSettingsSection('Marketing', [
        ['Default UTM source', env.MARKETING_DEFAULT_UTM_SOURCE || 'dustwave', editableAdminSetting('marketing.default_utm_source')],
        ['Default UTM medium', env.MARKETING_DEFAULT_UTM_MEDIUM || 'social', editableAdminSetting('marketing.default_utm_medium')],
        ['Default UTM campaign', env.MARKETING_DEFAULT_UTM_CAMPAIGN || 'shop', editableAdminSetting('marketing.default_utm_campaign')],
        ['Default UTM content', env.MARKETING_DEFAULT_UTM_CONTENT || '', editableAdminSetting('marketing.default_utm_content')],
        ['Default referral code', env.MARKETING_DEFAULT_REF || '', editableAdminSetting('marketing.default_ref')],
        ['Landing page path', env.MARKETING_LANDING_PAGE_PATH || '/', editableAdminSetting('marketing.landing_page_path')],
        ['Share title', defaultMarketingShareTitle, editableAdminSetting('marketing.share_title')],
        ['Share text', defaultMarketingShareText, editableAdminSetting('marketing.share_text')]
      ]),
      adminSettingsSection('Design', [
        ['Layout max width', env.DESIGN_LAYOUT_MAX_WIDTH || '1000px', editableAdminSetting('design.layout_max_width')],
        ['Body font', env.EMAIL_FONT_FAMILY, editableAdminSetting('design.font_body')],
        ['Heading font', env.EMAIL_HEADING_FONT_FAMILY, editableAdminSetting('design.font_display')],
        ['Text Color', env.EMAIL_COLOR_TEXT, editableAdminSetting('design.color_text')],
        ['Muted Color', env.EMAIL_COLOR_MUTED, editableAdminSetting('design.color_text_muted')],
        ['Surface Color', env.EMAIL_COLOR_SURFACE, editableAdminSetting('design.color_surface_subtle')],
        ['Border Color', env.EMAIL_COLOR_BORDER, editableAdminSetting('design.color_border')],
        ['Primary Color', env.EMAIL_COLOR_PRIMARY, editableAdminSetting('design.color_primary')],
        ['Button Radius', env.EMAIL_BUTTON_RADIUS, editableAdminSetting('design.radius_lg')]
      ]),
      adminSettingsSection('Users', [
        ['Users', await adminUserSettingsRows(env), {
          ...editableAdminSetting('admin.users', 'admin_users'),
          accessOptions: adminAccessOptions(),
          currentUserEmail: auth.user.email
        }]
      ]),
      adminSettingsSection('Admin sessions', [
        ['Admin sessions', '', {
          input: 'admin-session-review',
          hideLabel: true
        }]
      ]),
      adminSettingsSection('Audit log', [
        ['Audit log', '', {
          input: 'admin-audit-review',
          hideLabel: true
        }]
      ]),
      adminSettingsSection('Store readiness', [
        ['Store readiness', '', {
          input: 'store-readiness',
          hideLabel: true
        }]
      ]),
      adminSettingsSection('Plan usage', [
        ['Plan usage', '', {
          input: 'plan-usage',
          hideLabel: true
        }]
      ]),
      adminSettingsSection('Advanced performance', [
        ['Intent prefetch enabled', env.INTENT_PREFETCH_ENABLED ?? 'true', editableAdminSetting('performance.intent_prefetch_enabled', 'boolean')],
        ['Intent prefetch delay ms', env.INTENT_PREFETCH_DELAY_MS || '90', editableAdminSetting('performance.intent_prefetch_delay_ms', 'number')],
        ['Intent prefetch limit', env.INTENT_PREFETCH_LIMIT || '3', editableAdminSetting('performance.intent_prefetch_limit', 'number')],
        ['Live inventory cache TTL seconds', env.LIVE_INVENTORY_CACHE_TTL_SECONDS || '300', editableAdminSetting('cache.live_inventory_ttl_seconds', 'number')],
        ['Workers Cache enabled', workersCacheGloballyEnabled(env), editableAdminSetting('cache.workers_enabled', 'boolean')],
        ['Workers Cache telemetry enabled', String(env.WORKERS_CACHE_TELEMETRY_ENABLED || 'true').trim().toLowerCase() !== 'false', editableAdminSetting('cache.workers_telemetry_enabled', 'boolean')],
        ['Workers Cache admin Orders enabled', workersCacheEnabledForAdminStoreRead(env, 'orders'), editableAdminSetting('cache.workers_admin_orders_enabled', 'boolean')],
        ['Workers Cache admin Analytics enabled', workersCacheEnabledForAdminStoreRead(env, 'analytics'), editableAdminSetting('cache.workers_admin_analytics_enabled', 'boolean')],
        ['Workers Cache admin Inventory enabled', workersCacheEnabledForAdminStoreRead(env, 'inventory'), editableAdminSetting('cache.workers_admin_inventory_enabled', 'boolean')],
        ['Workers Cache admin Downloads enabled', workersCacheEnabledForAdminStoreRead(env, 'downloads'), editableAdminSetting('cache.workers_admin_downloads_enabled', 'boolean')]
      ]),
      adminSettingsSection('Debug', [
        ['Console logging enabled', env.DEBUG_CONSOLE_LOGGING_ENABLED, editableAdminSetting('debug.console_logging_enabled', 'boolean')],
        ['Verbose console logging', env.DEBUG_VERBOSE_CONSOLE_LOGGING, editableAdminSetting('debug.verbose_console_logging', 'boolean')]
      ]),
      adminSettingsSection('Secrets & credentials', adminSecretStatusRows(env)),
      adminSettingsSection('Runtime diagnostics', [
        ['Current site base', env.SITE_BASE, readOnlyAdminSettingHelp('The site origin the current Worker runtime is configured to trust for browser requests.')],
        ['Current Worker base', env.WORKER_BASE, readOnlyAdminSettingHelp('The Worker API base URL used by the current runtime environment.')],
        ['CORS allowed origin', env.CORS_ALLOWED_ORIGIN, readOnlyAdminSettingHelp('The browser origin allowed to make credentialed admin and checkout requests to the Worker.')],
        ['Workers Cache gateway', 'disabled', readOnlyAdminSettingHelp('The default Worker entrypoint stays uncached so authentication, CSRF, routing, and mutations always run.')],
        ...Object.values(ADMIN_STORE_READ_CACHE_POLICIES).map((policy) => [
          `Workers Cache ${policy.label}`,
          workersCacheEnabledForAdminStoreRead(env, policy.routeId) ? 'enabled' : 'disabled',
          readOnlyAdminSettingHelp(`${policy.path} can use ${ADMIN_STORE_READS_CACHE_ENTRYPOINT} with ${policy.cacheControl}.`)
        ]),
        ['Performance observations', '', {
          input: 'performance-observability',
          hideLabel: true
        }],
        ['Workers Cache controls', '', {
          input: 'workers-cache-controls',
          hideLabel: true
        }]
      ])
    );
  }

  return privateJsonResponse({
    user: auth.user,
    ...(auth.user.role === 'super_admin' && { cardStatement: await adminCardStatementSettings(env) }),
    scope: auth.user.role === 'super_admin' ? 'platform' : 'store',
    sections,
    writeBudget: adminReadBudget(),
    generatedAt: new Date().toISOString()
  }, 200, env);
}

const ADMIN_TEXT_DEFAULT_MAX_LENGTH = 500;
const ADMIN_URL_MAX_LENGTH = 2048;
const ADMIN_FONT_STACK_MAX_LENGTH = 200;
const ADMIN_CSS_LENGTH_MAX_LENGTH = 50;
const ADMIN_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const ADMIN_DATE_TIME_REGEX = /^\d{4}-\d{2}-\d{2}(?:[T ][0-2]\d:[0-5]\d(?::[0-5]\d)?(?:Z|[+-][0-2]\d:[0-5]\d)?)?$/;
const ADMIN_SAFE_SLUG_VALUES = /^[a-z0-9_-]+$/;

function stripAdminControlCharacters(value, { allowNewlines = false } = {}) {
  const text = String(value ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  return allowNewlines
    ? text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    : text.replace(/[\u0000-\u001F\u007F]/g, '');
}

function hasAdminRawHtml(value) {
  const text = String(value || '');
  return /<!--|<\?|<\s*\/?\s*[a-z][^>]*>/i.test(text);
}

function normalizeAdminPlainText(value, label = 'Value', {
  maxLength = ADMIN_TEXT_DEFAULT_MAX_LENGTH,
  allowNewlines = false,
  allowRawHtml = false
} = {}) {
  const text = stripAdminControlCharacters(value, { allowNewlines }).trim();
  if (text.length > maxLength) return { ok: false, error: `${label} is too long.` };
  if (!allowRawHtml && hasAdminRawHtml(text)) {
    return { ok: false, error: `${label} cannot include raw HTML.` };
  }
  return { ok: true, value: text };
}

function normalizeAdminSlugValue(value, label = 'ID', { required = true } = {}) {
  const text = stripAdminControlCharacters(value).trim().toLowerCase();
  if (!text && !required) return { ok: true, value: '' };
  if (!isValidSlug(text)) return { ok: false, error: `${label} must use lowercase letters, numbers, and hyphens only.` };
  return { ok: true, value: text };
}

function slugifyAdminId(value, fallback = 'item') {
  return String(value || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || fallback;
}

function uniqueAdminId(base, usedIds) {
  const safeBase = slugifyAdminId(base, 'item');
  let candidate = safeBase;
  let suffix = 2;
  while (usedIds.has(candidate)) {
    candidate = `${safeBase}-${suffix}`;
    suffix += 1;
  }
  usedIds.add(candidate);
  return candidate;
}

function normalizeAdminSafeToken(value, label = 'Value', { maxLength = 80, required = false } = {}) {
  const text = stripAdminControlCharacters(value).trim().toLowerCase();
  if (!text && !required) return { ok: true, value: '' };
  if (!text || text.length > maxLength || !ADMIN_SAFE_SLUG_VALUES.test(text)) {
    return { ok: false, error: `${label} must use letters, numbers, hyphens, or underscores only.` };
  }
  return { ok: true, value: text };
}

function isSafeAdminRootRelativePath(value) {
  const text = String(value || '').trim();
  if (!text.startsWith('/') || text.startsWith('//') || text.includes('\\')) return false;
  if (/[\u0000-\u001F\u007F<>"'`\s]/.test(text)) return false;
  const pathOnly = text.split(/[?#]/)[0];
  let decoded = pathOnly;
  try {
    decoded = decodeURIComponent(pathOnly);
  } catch {
    return false;
  }
  return !decoded.split('/').some((segment) => segment === '..');
}

function normalizeAdminUrlReference(value, label = 'URL', {
  allowRelative = true,
  requireAbsolute = false
} = {}) {
  const text = stripAdminControlCharacters(value).trim();
  if (!text) return { ok: true, value: '' };
  if (text.length > ADMIN_URL_MAX_LENGTH) return { ok: false, error: `${label} is too long.` };
  if (/[\u0000-\u001F\u007F<>"'`\s]/.test(text)) return { ok: false, error: `${label} contains unsafe characters.` };
  if (text.startsWith('/')) {
    if (requireAbsolute || !allowRelative) return { ok: false, error: `${label} must be an absolute http or https URL.` };
    if (!isSafeAdminRootRelativePath(text)) return { ok: false, error: `${label} must be a safe root-relative path.` };
    return { ok: true, value: text };
  }
  try {
    const parsed = new URL(text);
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      return { ok: false, error: `${label} must use http or https.` };
    }
    if (parsed.username || parsed.password) {
      return { ok: false, error: `${label} cannot include embedded credentials.` };
    }
    return { ok: true, value: parsed.toString() };
  } catch {
    return { ok: false, error: `${label} must be a valid URL.` };
  }
}

function normalizeAdminAssetReference(value, label = 'Asset') {
  return normalizeAdminUrlReference(value, label, { allowRelative: true });
}

function parseAdminExternalVideoReference(value) {
  try {
    const parsed = new URL(String(value || '').trim());
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (host === 'youtu.be') {
      const id = parts[0] || '';
      return /^[A-Za-z0-9_-]+$/.test(id) ? { provider: 'youtube', id } : null;
    }
    if (['youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtube-nocookie.com'].includes(host)) {
      let id = parsed.pathname === '/watch' ? parsed.searchParams.get('v') || '' : '';
      if (!id && ['embed', 'shorts', 'live'].includes(parts[0])) id = parts[1] || '';
      return /^[A-Za-z0-9_-]+$/.test(id) ? { provider: 'youtube', id } : null;
    }
    if (host === 'vimeo.com' || host.endsWith('.vimeo.com')) {
      const videoIndex = parts.indexOf('video');
      const id = videoIndex >= 0 && /^\d+$/.test(parts[videoIndex + 1] || '')
        ? parts[videoIndex + 1]
        : parts.find((part) => /^\d+$/.test(part));
      return id ? { provider: 'vimeo', id } : null;
    }
  } catch {
    return null;
  }
  return null;
}

function normalizeAdminHeroVideoReference(value, label = 'Hero video') {
  const normalized = normalizeAdminAssetReference(value, label);
  if (!normalized.ok || !normalized.value) return normalized;
  if (parseAdminExternalVideoReference(normalized.value)) return normalized;
  const path = normalized.value.startsWith('/')
    ? normalized.value.split(/[?#]/)[0]
    : new URL(normalized.value).pathname;
  if (/\.(mp4|webm|mov)$/i.test(path)) return normalized;
  return {
    ok: false,
    error: `${label} must be an uploaded MP4, WebM, or MOV video path, or a YouTube or Vimeo URL.`
  };
}

const ADMIN_MEDIA_CLEANUP_IMAGE_EXTENSIONS = new Set(['.gif', '.jpg', '.jpeg', '.png', '.webp']);
const ADMIN_MEDIA_CLEANUP_RESPONSIVE_IMAGE_EXTENSIONS = new Set(['.gif', '.jpg', '.jpeg', '.png']);
const ADMIN_MEDIA_CLEANUP_VIDEO_EXTENSIONS = new Set(['.m4v', '.mov', '.mp4', '.webm']);
const ADMIN_MEDIA_CLEANUP_SOURCE_VIDEO_EXTENSIONS = ['.m4v', '.mov', '.mp4'];
const ADMIN_MEDIA_CLEANUP_AUDIO_EXTENSIONS = new Set(['.aac', '.m4a', '.mp3', '.ogg', '.wav', '.webm']);
const ADMIN_MEDIA_CLEANUP_RESPONSIVE_WIDTHS = [320, 480, 640, 960, 1600];

function adminMediaPathExtension(repoPath) {
  const match = String(repoPath || '').toLowerCase().match(/\.[a-z0-9]+$/);
  return match ? match[0] : '';
}

function adminMediaCleanupCompanionPaths(repoPath) {
  const paths = new Set([repoPath]);
  const extension = adminMediaPathExtension(repoPath);
  const base = extension ? repoPath.slice(0, -extension.length) : repoPath;
  if (repoPath.startsWith('assets/images/') && ADMIN_MEDIA_CLEANUP_RESPONSIVE_IMAGE_EXTENSIONS.has(extension)) {
    ADMIN_MEDIA_CLEANUP_RESPONSIVE_WIDTHS.forEach((width) => paths.add(`${base}-${width}.webp`));
  }
  if (repoPath.startsWith('assets/videos/')) {
    if (ADMIN_MEDIA_CLEANUP_SOURCE_VIDEO_EXTENSIONS.includes(extension)) {
      paths.add(`${base}.webm`);
    } else if (extension === '.webm') {
      ADMIN_MEDIA_CLEANUP_SOURCE_VIDEO_EXTENSIONS.forEach((sourceExtension) => paths.add(`${base}${sourceExtension}`));
    }
  }
  return paths;
}

function isAdminPreviewAllowedLink(href) {
  const normalized = String(href || '').trim();
  if (!normalized || normalized.startsWith('../')) return false;
  if (normalized.startsWith('#') || normalized.startsWith('/') || normalized.startsWith('?') || normalized.startsWith('./')) {
    return true;
  }
  try {
    const parsed = new URL(normalized);
    return ['http:', 'https:', 'mailto:'].includes(parsed.protocol);
  } catch {
    return false;
  }
}

function collectAdminRichTextErrors(value, fieldName, { maxLength = 8000 } = {}) {
  const text = stripAdminControlCharacters(value, { allowNewlines: true }).trim();
  const errors = [];
  if (text.length > maxLength) errors.push(`${fieldName} is too long.`);
  if (/\bstyle\s*=\s*["']/i.test(text)) errors.push(`${fieldName} includes inline style attributes, which are not allowed.`);
  if (/<script\b/i.test(text)) errors.push(`${fieldName} includes raw <script> HTML, which is not allowed.`);
  const inlineEvents = text.match(/\son[a-z]+\s*=\s*["']/ig) || [];
  for (const match of inlineEvents) {
    errors.push(`${fieldName} includes an inline event handler (${match.trim()}).`);
  }
  if (/<iframe\b/i.test(text)) errors.push(`${fieldName} includes raw <iframe> HTML, which is not allowed.`);
  text.replace(/<\s*\/?\s*([a-z0-9]+)(?:\s[^>]*)?>/ig, (_match, tagName) => {
    const tag = String(tagName || '').toLowerCase();
    if (!ADMIN_CONTENT_ALLOWED_INLINE_TAGS.has(tag)) {
      errors.push(`${fieldName} includes raw <${tag}> HTML; use Markdown or approved content blocks instead.`);
    }
    return '';
  });
  text.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_match, _label, href) => {
    if (!isAdminPreviewAllowedLink(href)) errors.push(`${fieldName} includes an unsafe link URL.`);
    return '';
  });
  return { text, errors };
}

function normalizeAdminRichTextStorageValue(value, label = 'Text', { maxLength = 8000, required = false } = {}) {
  const normalized = collectAdminRichTextErrors(value, label, { maxLength });
  if (required && !normalized.text) return { ok: false, error: `${label} is required.` };
  if (normalized.errors.length) return { ok: false, error: normalized.errors.join(' ') };
  return { ok: true, value: normalized.text };
}

function normalizeAdminStoreContentAlignment(value) {
  const align = String(value || '').trim().toLowerCase();
  return ADMIN_STORE_CONTENT_ALLOWED_ALIGNMENTS.has(align) ? align : 'left';
}

function normalizeAdminStoreContentGalleryLayout(value) {
  const layout = String(value || '').trim().toLowerCase();
  return ADMIN_STORE_CONTENT_ALLOWED_GALLERY_LAYOUTS.has(layout) ? layout : 'grid';
}

function normalizeAdminStoreContentGalleryCaptionStyle(value) {
  const style = String(value || '').trim().toLowerCase();
  return ADMIN_STORE_CONTENT_ALLOWED_GALLERY_CAPTION_STYLES.has(style) ? style : 'inline';
}

function normalizeAdminStoreContentVideoProvider(value) {
  const provider = String(value || '').trim().toLowerCase();
  return ADMIN_STORE_CONTENT_ALLOWED_VIDEO_PROVIDERS.has(provider) ? provider : 'youtube';
}

function normalizeAdminStoreContentRichText(value, fieldName, errors, { required = false, maxLength = ADMIN_STORE_CONTENT_MAX_TEXT_LENGTH } = {}) {
  const normalized = normalizeAdminRichTextStorageValue(value, fieldName, { required, maxLength });
  if (!normalized.ok) {
    errors.push(normalized.error);
    return stripAdminControlCharacters(value, { allowNewlines: true }).trim();
  }
  return normalized.value;
}

function normalizeAdminStoreContentPlainText(value, fieldName, errors, { required = false, maxLength = 500 } = {}) {
  const normalized = normalizeAdminPlainText(value, fieldName, { maxLength });
  if (!normalized.ok) {
    errors.push(normalized.error);
    return stripAdminControlCharacters(value).trim();
  }
  if (required && !normalized.value) errors.push(`${fieldName} is required.`);
  return normalized.value;
}

function normalizeAdminStoreContentAsset(value, fieldName, errors, { required = false } = {}) {
  const normalized = normalizeAdminAssetReference(value, fieldName);
  if (!normalized.ok) {
    errors.push(normalized.error);
    return stripAdminControlCharacters(value).trim();
  }
  if (required && !normalized.value) errors.push(`${fieldName} is required.`);
  return normalized.value;
}

function isApprovedAdminStoreEmbedSrc(provider, src) {
  try {
    const parsed = new URL(String(src || '').trim());
    if (parsed.protocol !== 'https:') return false;
    if (provider === 'spotify') return parsed.host === 'open.spotify.com' && parsed.pathname.startsWith('/embed/');
    if (provider === 'youtube') {
      return (parsed.host === 'www.youtube.com' || parsed.host === 'www.youtube-nocookie.com') && parsed.pathname.startsWith('/embed/');
    }
    if (provider === 'vimeo') return parsed.host === 'player.vimeo.com' && parsed.pathname.startsWith('/video/');
  } catch {
    return false;
  }
  return false;
}

function validateAdminStoreContentBlock(block, index, errors, warnings) {
  const path = `longContent[${index}]`;
  if (!block || typeof block !== 'object' || Array.isArray(block)) {
    errors.push(`${path} must be an object.`);
    return null;
  }

  const type = String(block.type || '').trim();
  if (!ADMIN_STORE_CONTENT_ALLOWED_BLOCK_TYPES.has(type)) {
    errors.push(`${path}.type is not supported.`);
    return null;
  }

  if (Object.prototype.hasOwnProperty.call(block, 'html')) {
    errors.push(`${path}.html is not allowed; use structured blocks instead.`);
  }

  if (type === 'text') {
    return {
      type,
      body: normalizeAdminStoreContentRichText(block.body || '', `${path}.body`, errors, { required: true }),
      align: normalizeAdminStoreContentAlignment(block.align)
    };
  }

  if (type === 'video') {
    const provider = String(block.provider || '').trim().toLowerCase();
    if (!ADMIN_STORE_CONTENT_ALLOWED_VIDEO_PROVIDERS.has(provider)) errors.push(`${path}.provider must be youtube, vimeo, or local.`);
    const normalizedProvider = normalizeAdminStoreContentVideoProvider(provider);
    const videoId = normalizedProvider === 'local' ? '' : stripAdminControlCharacters(block.video_id || '').trim();
    if (normalizedProvider !== 'local' && !videoId) errors.push(`${path}.video_id is required.`);
    if (videoId && !/^[A-Za-z0-9_-]{3,128}$/.test(videoId)) errors.push(`${path}.video_id contains unsafe characters.`);
    const src = normalizedProvider === 'local'
      ? normalizeAdminStoreContentAsset(block.src || '', `${path}.src`, errors, { required: true })
      : '';
    const poster = normalizedProvider === 'local' && block.poster
      ? normalizeAdminStoreContentAsset(block.poster || '', `${path}.poster`, errors)
      : '';
    return {
      type,
      provider: normalizedProvider,
      ...(normalizedProvider === 'local' ? { src, ...(poster ? { poster } : {}) } : { video_id: videoId }),
      caption: normalizeAdminStoreContentRichText(block.caption || '', `${path}.caption`, errors, { maxLength: 1000 }),
      align: normalizeAdminStoreContentAlignment(block.align)
    };
  }

  if (type === 'image') {
    const src = normalizeAdminStoreContentAsset(block.src || '', `${path}.src`, errors, { required: true });
    const decorative = block.decorative === true || String(block.decorative || '').trim().toLowerCase() === 'true';
    const alt = decorative ? '' : normalizeAdminStoreContentPlainText(block.alt || '', `${path}.alt`, errors, { maxLength: 300 });
    if (!decorative && !alt.trim()) errors.push(`${path}.alt is required unless the image is explicitly decorative.`);
    return {
      type,
      src,
      alt,
      ...(decorative ? { decorative: true } : {}),
      caption: normalizeAdminStoreContentRichText(block.caption || '', `${path}.caption`, errors, { maxLength: 1000 }),
      align: normalizeAdminStoreContentAlignment(block.align)
    };
  }

  if (type === 'gallery') {
    const images = Array.isArray(block.images) ? block.images.slice(0, ADMIN_STORE_CONTENT_MAX_GALLERY_IMAGES) : [];
    if (!Array.isArray(block.images) || block.images.length === 0) errors.push(`${path}.images must include at least one image.`);
    if (Array.isArray(block.images) && block.images.length > ADMIN_STORE_CONTENT_MAX_GALLERY_IMAGES) {
      warnings.push(`${path}.images was limited to ${ADMIN_STORE_CONTENT_MAX_GALLERY_IMAGES} images.`);
    }
    return {
      type,
      layout: normalizeAdminStoreContentGalleryLayout(block.layout),
      caption_style: normalizeAdminStoreContentGalleryCaptionStyle(block.caption_style),
      images: images.map((image, imageIndex) => {
        const decorative = image?.decorative === true || String(image?.decorative || '').trim().toLowerCase() === 'true';
        const alt = decorative ? '' : normalizeAdminStoreContentPlainText(image?.alt || '', `${path}.images[${imageIndex}].alt`, errors, { maxLength: 300 });
        if (!decorative && !alt.trim()) errors.push(`${path}.images[${imageIndex}].alt is required unless the image is explicitly decorative.`);
        return {
          src: normalizeAdminStoreContentAsset(image?.src || '', `${path}.images[${imageIndex}].src`, errors, { required: true }),
          alt,
          ...(decorative ? { decorative: true } : {}),
          caption: normalizeAdminStoreContentRichText(image?.caption || '', `${path}.images[${imageIndex}].caption`, errors, { maxLength: 1000 })
        };
      }),
      caption: normalizeAdminStoreContentRichText(block.caption || '', `${path}.caption`, errors, { maxLength: 1000 }),
      align: normalizeAdminStoreContentAlignment(block.align)
    };
  }

  if (type === 'audio') {
    const src = normalizeAdminStoreContentAsset(block.src || '', `${path}.src`, errors, { required: true });
    const title = normalizeAdminStoreContentPlainText(block.title || '', `${path}.title`, errors, { maxLength: 200 });
    if (!title.trim()) warnings.push(`${path}.title helps make audio previews accessible.`);
    return {
      type,
      src,
      title,
      caption: normalizeAdminStoreContentRichText(block.caption || '', `${path}.caption`, errors, { maxLength: 1000 }),
      align: normalizeAdminStoreContentAlignment(block.align)
    };
  }

  if (type === 'embed') {
    const provider = String(block.provider || '').trim().toLowerCase();
    if (!ADMIN_STORE_CONTENT_ALLOWED_EMBED_PROVIDERS.has(provider)) {
      errors.push(`${path}.provider is not approved.`);
    }
    if (!isApprovedAdminStoreEmbedSrc(provider, block.src)) {
      errors.push(`${path}.src must be an approved ${provider || 'embed'} URL.`);
    }
    return {
      type,
      provider,
      src: String(block.src || '').trim(),
      title: normalizeAdminStoreContentPlainText(block.title || '', `${path}.title`, errors, { maxLength: 200 }),
      caption: normalizeAdminStoreContentRichText(block.caption || '', `${path}.caption`, errors, { maxLength: 1000 }),
      align: normalizeAdminStoreContentAlignment(block.align)
    };
  }

  if (type === 'quote') {
    return {
      type,
      text: normalizeAdminStoreContentRichText(block.text || '', `${path}.text`, errors, { required: true }),
      author: normalizeAdminStoreContentPlainText(block.author || '', `${path}.author`, errors, { maxLength: 200 }),
      align: normalizeAdminStoreContentAlignment(block.align)
    };
  }

  return { type, align: normalizeAdminStoreContentAlignment(block.align) };
}

function parseAdminStoreLongContent(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function normalizeAdminStoreLongContent(value) {
  const rawBlocks = parseAdminStoreLongContent(value);
  const errors = [];
  const warnings = [];
  if (rawBlocks.length > ADMIN_STORE_CONTENT_MAX_BLOCKS) {
    warnings.push(`longContent was limited to ${ADMIN_STORE_CONTENT_MAX_BLOCKS} blocks.`);
  }
  const blocks = rawBlocks
    .slice(0, ADMIN_STORE_CONTENT_MAX_BLOCKS)
    .map((block, index) => validateAdminStoreContentBlock(block, index, errors, warnings))
    .filter(Boolean);
  return { ok: errors.length === 0, value: blocks, errors, warnings };
}

function normalizeAdminCssFontStack(value, label = 'Font') {
  const normalized = normalizeAdminPlainText(value, label, { maxLength: ADMIN_FONT_STACK_MAX_LENGTH });
  if (!normalized.ok || !normalized.value) return normalized;
  if (/[;{}()<>\\]/.test(normalized.value) || /\b(?:url|expression)\s*\(/i.test(normalized.value) || !/^[A-Za-z0-9\s'",._-]+$/.test(normalized.value)) {
    return { ok: false, error: `${label} must be a simple CSS font stack without CSS functions or declarations.` };
  }
  return normalized;
}

function normalizeAdminCssLength(value, label = 'CSS length') {
  const normalized = normalizeAdminPlainText(value, label, { maxLength: ADMIN_CSS_LENGTH_MAX_LENGTH });
  if (!normalized.ok || !normalized.value) return normalized;
  if (!/^(?:0|[0-9]+(?:\.[0-9]+)?(?:px|rem|em|%)?)$/.test(normalized.value)) {
    return { ok: false, error: `${label} must be a CSS length like 6px, 0.5rem, or 50%.` };
  }
  return normalized;
}

function normalizeAdminUsers(value, schema = {}) {
  let users;
  try {
    users = Array.isArray(value) ? value : JSON.parse(String(value || '[]'));
  } catch {
    return { ok: false, error: `${schema.label || 'Users'} must be valid user JSON.` };
  }
  if (!Array.isArray(users)) return { ok: false, error: `${schema.label || 'Users'} must be a list.` };
  if (users.length > 100) return { ok: false, error: `${schema.label || 'Users'} can include at most 100 users.` };

  const availableAccessScopes = new Set((schema.availableAccessScopes || []).map((scope) => String(scope || '').trim()).filter(Boolean));
  const currentUserEmail = String(schema.currentUserEmail || '').trim().toLowerCase();
  const seenEmails = new Set();
  const superAdminEmails = new Set();
  const normalized = [];

  for (const [index, user] of users.entries()) {
    if (!user || typeof user !== 'object' || Array.isArray(user)) {
      return { ok: false, error: `User ${index + 1} must be an object.` };
    }
    const normalizedName = normalizeAdminPlainText(user.name || '', `User ${index + 1} name`, { maxLength: 100 });
    if (!normalizedName.ok) return normalizedName;
    const name = normalizedName.value;
    const email = String(user.email || '').trim().toLowerCase();
    if (!isValidEmail(email)) return { ok: false, error: `User ${index + 1} needs a valid email address.` };
    if (seenEmails.has(email)) return { ok: false, error: `User email "${email}" is duplicated.` };
    seenEmails.add(email);

    const role = String(user.role || '').trim() === 'super_admin' ? 'super_admin' : 'limited_admin';
    const accessScopes = role === 'super_admin'
      ? []
      : normalizeAdminAccessScopes(user.accessScopes ?? user.access_scopes);
    if (role === 'limited_admin' && !accessScopes.length) {
      return { ok: false, error: `Limited admin "${email}" needs at least one access area.` };
    }
    const invalidScope = accessScopes.find((scope) => !isValidSlug(scope));
    if (invalidScope) return { ok: false, error: `User "${email}" references an invalid access area "${invalidScope}".` };
    const unknownScope = accessScopes.find((scope) => availableAccessScopes.size && !availableAccessScopes.has(scope));
    if (unknownScope) return { ok: false, error: `User "${email}" references unknown access area "${unknownScope}".` };
    if (role === 'super_admin') superAdminEmails.add(email);

    normalized.push({ name, email, role, accessScopes });
  }

  if (!superAdminEmails.size) return { ok: false, error: 'Users must include at least one super admin.' };
  if (currentUserEmail && !superAdminEmails.has(currentUserEmail)) {
    return { ok: false, error: 'Your account must stay a super admin before publishing user changes.' };
  }

  return { ok: true, value: normalized };
}

function normalizeAdminSettingsValue(value, schema = {}) {
  const label = schema.label || 'Value';
  if (schema.input === 'card-statement') {
    const suffix = normalizeCardSuffix(value);
    return suffix === null
      ? { ok: false, error: `${label} must contain a letter and use only A–Z, numbers, spaces and hyphens.` }
      : { ok: true, value: suffix };
  }
  if (schema.type === 'boolean') {
    if (value === true || value === 'true') return { ok: true, value: true };
    if (value === false || value === 'false') return { ok: true, value: false };
    return { ok: false, error: `${label} must be true or false.` };
  }
  if (schema.type === 'admin_users') {
    return normalizeAdminUsers(value, schema);
  }
  if (schema.type === 'add_on_products') {
    return normalizeAdminAddOnProducts(value, schema);
  }
  if (schema.type === 'number') {
    const number = Number(value);
    if (!Number.isFinite(number)) return { ok: false, error: `${label} must be a number.` };
    if (schema.input === 'integer' && !Number.isInteger(number)) return { ok: false, error: `${label} must be a whole number.` };
    if (schema.min !== undefined && number < schema.min) return { ok: false, error: `${label} must be at least ${schema.min}.` };
    if (schema.max !== undefined && number > schema.max) return { ok: false, error: `${label} must be no more than ${schema.max}.` };
    return { ok: true, value: number };
  }
  if (schema.path === 'platform.timezone') {
    const text = stripAdminControlCharacters(value).trim();
    if (!isSupportedTimeZone(text)) {
      return { ok: false, error: `${label} must be a supported IANA timezone.` };
    }
    return { ok: true, value: text };
  }
  if (schema.input === 'select' && Array.isArray(schema.options) && schema.options.length > 0) {
    const text = String(value ?? '').trim();
    const allowed = new Set(schema.options.map((option) => String(option?.value ?? '').trim()));
    if (!allowed.has(text)) {
      return { ok: false, error: `${label} must be one of the available options.` };
    }
    return { ok: true, value: text };
  }
  if (schema.input === 'rich-text' || schema.input === 'rich-text-inline') {
    return normalizeAdminRichTextStorageValue(value, label, { maxLength: 2000 });
  }
  if (schema.type === 'list') {
    const items = Array.isArray(value)
      ? value
      : String(value || '').split(/[\n,]+/);
    let normalizedItems = items.map((item) => stripAdminControlCharacters(item).trim()).filter(Boolean);
    if (Array.isArray(schema.options) && schema.options.length > 0) {
      const allowed = new Set(schema.options.map((option) => String(option?.value ?? '').trim()).filter(Boolean));
      const invalid = normalizedItems.find((item) => !allowed.has(item));
      if (invalid) return { ok: false, error: `${label} contains an unavailable option.` };
    }
    if (schema.input === 'email-list') {
      normalizedItems = normalizedItems.map((item) => item.toLowerCase());
      const invalid = normalizedItems.find((item) => !isValidEmail(item));
      if (invalid) return { ok: false, error: `${label} contains an invalid email address.` };
    }
    if (schema.input === 'url-list') {
      const normalizedUrls = [];
      for (const item of normalizedItems) {
        const normalizedUrl = normalizeAdminUrlReference(item, label, { allowRelative: false, requireAbsolute: true });
        if (!normalizedUrl.ok) return { ok: false, error: `${label} contains an invalid URL.` };
        normalizedUrls.push(normalizedUrl.value);
      }
      normalizedItems = normalizedUrls;
    } else {
      const invalid = normalizedItems.find((item) => hasAdminRawHtml(item));
      if (invalid) return { ok: false, error: `${label} cannot include raw HTML.` };
    }
    return {
      ok: true,
      value: normalizedItems
    };
  }
  const text = stripAdminControlCharacters(value, { allowNewlines: schema.input === 'textarea' }).trim();
  if (schema.input === 'date' && text && !ADMIN_DATE_REGEX.test(text)) {
    return { ok: false, error: `${label} must use YYYY-MM-DD.` };
  }
  if (schema.input === 'slug' && !isValidSlug(text)) {
    return { ok: false, error: `${label} must use lowercase letters, numbers, and hyphens only.` };
  }
  if (schema.input === 'color' && text && !/^#[0-9a-f]{6}$/i.test(text)) {
    return { ok: false, error: `${label} must use a hex color like #101215.` };
  }
  if (schema.input === 'url') {
    const requireAbsolute = [
      'platform.site_url',
      'platform.worker_url',
      'tax.nm_grt_api_base',
      'tax.zip_tax_api_base',
      'shipping.usps.api_base'
    ].includes(schema.path);
    return normalizeAdminUrlReference(text, label, { allowRelative: !requireAbsolute, requireAbsolute });
  }
  if (schema.input === 'video-upload' && schema.path === 'hero_video') {
    return normalizeAdminHeroVideoReference(text, label);
  }
  if (schema.input === 'image-upload' || schema.input === 'video-upload') {
    return normalizeAdminAssetReference(text, label);
  }
  if (schema.input === 'email' && text && !isValidEmail(text)) {
    return { ok: false, error: `${label} must be a valid email address.` };
  }
  if (schema.input === 'email') {
    return { ok: true, value: text };
  }
  if (schema.input === 'email-sender' && text) {
    if (text.length > 200 || /[\n\r]/.test(text) || /<\s*\/?\s*[a-z][^>]*>/i.test(text.replace(/<[^<>]+>$/, ''))) {
      return { ok: false, error: `${label} must be a single sender identity.` };
    }
    const senderEmail = text.match(/<([^<>]+)>$/)?.[1] || text;
    if (!isValidEmail(senderEmail.trim())) {
      return { ok: false, error: `${label} must be an email address or Name <email@example.com>.` };
    }
  }
  if (schema.input === 'email-sender') {
    return { ok: true, value: text };
  }
  if (schema.input === 'stripe-publishable-key' && text && !/^pk_(test|live)_[A-Za-z0-9_]+$/.test(text)) {
    return { ok: false, error: `${label} must start with pk_test_ or pk_live_.` };
  }
  if (schema.input === 'stripe-publishable-key') {
    return { ok: true, value: text };
  }
  if (schema.path === 'design.font_body' || schema.path === 'design.font_display') {
    return normalizeAdminCssFontStack(text, label);
  }
  if (schema.path === 'design.radius_lg' || schema.path === 'design.layout_max_width') {
    return normalizeAdminCssLength(text, label);
  }
  const maxLength = schema.input === 'textarea' ? 1000 : 500;
  const normalized = normalizeAdminPlainText(text, label, {
    maxLength,
    allowNewlines: schema.input === 'textarea'
  });
  if (!normalized.ok) {
    return normalized;
  }
  return { ok: true, value: normalized.value };
}

function normalizeAdminAddOnProducts(value, schema = {}) {
  let products;
  try {
    products = Array.isArray(value) ? value : JSON.parse(String(value || '[]'));
  } catch {
    return { ok: false, error: `${schema.label || 'Products'} must be valid product JSON.` };
  }
  if (!Array.isArray(products)) {
    return { ok: false, error: `${schema.label || 'Products'} must be a list.` };
  }
  if (products.length > 50) {
    return { ok: false, error: `${schema.label || 'Products'} can include at most 50 products.` };
  }

  const seen = new Set();
  const normalized = [];
  for (const [index, product] of products.entries()) {
    if (!product || typeof product !== 'object' || Array.isArray(product)) {
      return { ok: false, error: `Product ${index + 1} must be an object.` };
    }
    const idResult = normalizeAdminSlugValue(product.id || '', `Product ${index + 1} id`);
    if (!idResult.ok) return idResult;
    const id = idResult.value;
    if (seen.has(id)) return { ok: false, error: `Product id "${id}" is duplicated.` };
    seen.add(id);

    const normalizedName = normalizeAdminPlainText(product.name || '', `Product "${id}" name`, { maxLength: 120 });
    if (!normalizedName.ok) return normalizedName;
    const name = normalizedName.value;
    if (!name) return { ok: false, error: `Product "${id}" needs a name.` };
    const category = String(product.category || 'physical').trim().toLowerCase();
    if (!['physical', 'digital'].includes(category)) return { ok: false, error: `Product "${id}" category must be physical or digital.` };
    const price = Number(product.price);
    if (!Number.isFinite(price) || price < 0) return { ok: false, error: `Product "${id}" needs a non-negative price.` };
    const description = normalizeAdminRichTextStorageValue(product.description || '', `Product "${id}" description`, { maxLength: 2000 });
    if (!description.ok) return description;
    const imageUrl = normalizeAdminAssetReference(product.image_url || product.imageUrl || '', `Product "${id}" image`);
    if (!imageUrl.ok) return imageUrl;

    const normalizedProduct = {
      id,
      name,
      description: description.value,
      image_url: imageUrl.value,
      price: Number(price.toFixed(2)),
      category
    };
    const shippingPresetResult = normalizeAdminSafeToken(product.shipping_preset || product.shippingPreset || '', `Product "${id}" shipping preset`);
    if (!shippingPresetResult.ok) return shippingPresetResult;
    const shippingPreset = shippingPresetResult.value;
    if (category === 'physical' && shippingPreset) {
      normalizedProduct.shipping_preset = shippingPreset;
    } else if (category === 'physical') {
      const shipping = normalizeAdminShippingPackage(product.shipping, `Product "${id}"`);
      if (!shipping.ok) return shipping;
      normalizedProduct.shipping = shipping.value;
    }
    const sourceUrlResult = normalizeAdminUrlReference(product.source_url || product.sourceUrl || '', `Product "${id}" source URL`, { allowRelative: true });
    if (!sourceUrlResult.ok) return sourceUrlResult;
    const sourceUrl = sourceUrlResult.value;
    if (sourceUrl) normalizedProduct.source_url = sourceUrl;
    const variantOptionNameResult = normalizeAdminPlainText(product.variant_option_name || product.variantOptionName || '', `Product "${id}" variant option name`, { maxLength: 80 });
    if (!variantOptionNameResult.ok) return variantOptionNameResult;
    const variantOptionName = variantOptionNameResult.value;
    if (variantOptionName) normalizedProduct.variant_option_name = variantOptionName;
    const inventory = product.inventory === '' || product.inventory === undefined || product.inventory === null
      ? null
      : Number(product.inventory);
    if (inventory !== null) {
      if (!Number.isInteger(inventory) || inventory < 0) return { ok: false, error: `Product "${id}" inventory must be a non-negative whole number.` };
      normalizedProduct.inventory = inventory;
    }

    const variants = Array.isArray(product.variants) ? product.variants : [];
    if (variants.length > 30) return { ok: false, error: `Product "${id}" can include at most 30 variants.` };
    const seenVariants = new Set();
    normalizedProduct.variants = [];
    for (const [variantIndex, variant] of variants.entries()) {
      const variantIdResult = normalizeAdminSlugValue(variant?.id || '', `Variant ${variantIndex + 1} for "${id}" id`);
      if (!variantIdResult.ok) return variantIdResult;
      const variantId = variantIdResult.value;
      if (seenVariants.has(variantId)) return { ok: false, error: `Variant id "${variantId}" is duplicated for "${id}".` };
      seenVariants.add(variantId);
      const normalizedLabel = normalizeAdminPlainText(variant?.label || '', `Variant "${variantId}" label`, { maxLength: 120 });
      if (!normalizedLabel.ok) return normalizedLabel;
      const label = normalizedLabel.value;
      if (!label) return { ok: false, error: `Variant "${variantId}" for "${id}" needs a label.` };
      const variantInventory = variant.inventory === '' || variant.inventory === undefined || variant.inventory === null
        ? null
        : Number(variant.inventory);
      const normalizedVariant = { id: variantId, label };
      if (variantInventory !== null) {
        if (!Number.isInteger(variantInventory) || variantInventory < 0) return { ok: false, error: `Variant "${variantId}" inventory must be a non-negative whole number.` };
        normalizedVariant.inventory = variantInventory;
      }
      normalizedProduct.variants.push(normalizedVariant);
    }
    normalized.push(normalizedProduct);
  }
  return { ok: true, value: normalized };
}

const ADMIN_SHIPPING_PACKAGE_FIELDS = [
  ['weight_oz', 'weight', true],
  ['packaging_weight_oz', 'packaging weight', false],
  ['length_in', 'length', true],
  ['width_in', 'width', true],
  ['height_in', 'height', true],
  ['stack_height_in', 'stack height', false]
];

function normalizeAdminShippingPackage(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, error: `${label} needs package weight and dimensions when Shipping preset is None.` };
  }
  const normalized = {};
  for (const [key, fieldLabel, required] of ADMIN_SHIPPING_PACKAGE_FIELDS) {
    const raw = value[key];
    if (raw === '' || raw === undefined || raw === null) {
      if (required) return { ok: false, error: `${label} needs package ${fieldLabel}.` };
      continue;
    }
    const number = Number(raw);
    if (!Number.isFinite(number) || number < 0 || (required && number <= 0)) {
      return { ok: false, error: `${label} package ${fieldLabel} must be ${required ? 'greater than 0' : '0 or greater'}.` };
    }
    normalized[key] = Number(number.toFixed(3));
  }
  return { ok: true, value: normalized };
}

function parseAdminJsonArray(value, label) {
  try {
    const parsed = Array.isArray(value) ? value : JSON.parse(String(value || '[]'));
    if (!Array.isArray(parsed)) return { ok: false, error: `${label} must be a list.` };
    return { ok: true, value: parsed };
  } catch {
    return { ok: false, error: `${label} must be valid JSON.` };
  }
}

function optionalAdminNumber(value, field, { integer = false } = {}) {
  if (value === '' || value === undefined || value === null) return { ok: true, value: undefined };
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || (integer && !Number.isInteger(number))) {
    return { ok: false, error: `${field} must be a non-negative ${integer ? 'whole ' : ''}number.` };
  }
  return { ok: true, value: number };
}

async function validateAdminSettingsChanges(request, env, body = {}, options = {}) {
  const auth = await requireAdminSession(request, env, 'settings:read', options);
  if (!auth.ok) return { ok: false, response: auth.response };

  const changes = Array.isArray(body?.changes) ? body.changes : [];
  if (changes.length > 80) {
    return { ok: false, response: privateJsonResponse({ error: 'Too many settings changes.' }, 400, env) };
  }

  const normalized = [];
  const errors = [];
  const warnings = [];

  changes.forEach((change, index) => {
    const path = String(change?.path || '').trim();
    const schema = ADMIN_PLATFORM_SETTING_SCHEMA.get(path);

    if (!schema) {
      errors.push(`changes[${index}] is not an editable setting.`);
      return;
    }
    if (auth.user.role !== 'super_admin') {
      errors.push(`changes[${index}] requires super admin access.`);
      return;
    }
    if (path === 'admin.users') {
      errors.push(`changes[${index}] must be saved from the Users section.`);
      return;
    }
    const normalizedValue = normalizeAdminSettingsValue(change?.value, { ...schema, path });
    if (!normalizedValue.ok) {
      errors.push(`changes[${index}]: ${normalizedValue.error}`);
      return;
    }
    normalized.push({
      path,
      label: schema.label,
      type: schema.type,
      value: normalizedValue.value
    });
  });

  const longer = normalized.filter(change =>
    change.path === 'payments.statement_descriptor_suffix' && change.value.length > guaranteedLength);
  if (longer.length) {
    const { maxLength } = await adminCardStatementSettings(env);
    if (longer.some(change => change.value.length > maxLength)) {
      errors.push(`Card statement name must be at most ${maxLength} characters.`);
    }
  }

  return {
    ok: errors.length === 0,
    auth,
    changes: normalized,
    errors,
    warnings: normalized.length
      ? Array.from(new Set(['Publishing commits changes to GitHub and starts a deploy. Changes may take a few minutes to appear.', ...warnings]))
      : []
  };
}

async function handleAdminSettingsPreview(request, env, body = {}) {
  const result = await validateAdminSettingsChanges(request, env, body);
  if (!result.ok && result.response) return result.response;
  return privateJsonResponse({
    user: result.auth.user,
    dryRun: true,
    valid: result.errors.length === 0,
    changeCount: result.changes.length,
    changes: result.changes.map((change) => ({
      path: change.path,
      label: change.label
    })),
    errors: result.errors,
    warnings: result.warnings,
    writeBudget: adminReadBudget()
  }, result.errors.length ? 422 : 200, env);
}

function accessNamesForAdminUser(user = {}) {
  if (user.role === 'super_admin') return [];
  const accessNames = new Map([[STORE_ADMIN_SCOPE, 'Store']]);
  return normalizeAdminAccessScopes(user.accessScopes || [])
    .map((scope) => accessNames.get(String(scope || '')) || String(scope || '').trim())
    .filter(Boolean);
}

async function notifyNewAdminUsers(env, users = [], previousUsers = [], options = {}) {
  const previousEmails = new Set((previousUsers || [])
    .map((user) => String(user?.email || '').trim().toLowerCase())
    .filter(Boolean));
  const newUsers = (users || []).filter((user) => user?.email && !previousEmails.has(String(user.email).trim().toLowerCase()));
  const results = [];

  for (const user of newUsers) {
    const loginUrl = await createAdminLoginUrl(env, {
      email: user.email,
      preferredLang: options.lang || 'en',
      params: { tab: 'store-orders' },
      source: 'admin_user_invitation'
    });
    if (!loginUrl) {
      results.push({
        email: user.email,
        sent: false,
        reason: 'Admin login link could not be created'
      });
      continue;
    }
    const result = await sendAdminUserCreatedEmail(env, {
      email: user.email,
      loginUrl,
      name: user.name || '',
      role: user.role,
      accessNames: accessNamesForAdminUser(user),
      createdBy: options.createdBy || '',
      lang: options.lang || 'en'
    });
    results.push({
      email: user.email,
      sent: result.sent !== false,
      reason: result.sent === false ? result.reason || 'Email unavailable' : undefined
    });
  }

  return {
    newUserEmails: newUsers.map((user) => user.email),
    sent: results.filter((result) => result.sent).map((result) => result.email),
    failed: results.filter((result) => !result.sent).map((result) => ({
      email: result.email,
      reason: result.reason
    }))
  };
}

async function handleAdminUsersSave(request, env, body = {}) {
  const auth = await requireAdminSession(request, env, 'settings:publish', { requireCsrf: true });
  if (!auth.ok) return auth.response;
  if (auth.user.role !== 'super_admin') {
    return privateJsonResponse({ error: 'Forbidden' }, 403, env);
  }

  const previousUsers = await getEffectiveAdminUsers(env);
  const normalized = normalizeAdminUsers(body.users ?? body.value ?? [], {
    label: 'Users',
    availableAccessScopes: [STORE_ADMIN_SCOPE],
    currentUserEmail: auth.user.email
  });
  if (!normalized.ok) {
    return privateJsonResponse({
      valid: false,
      error: normalized.error,
      errors: [normalized.error],
      writeBudget: adminReadBudget()
    }, 422, env);
  }

  const saved = await saveStoredAdminUsers(env, normalized.value, { updatedBy: auth.user.email });
  if (!saved.ok) {
    return privateJsonResponse({ error: saved.error }, saved.status || 500, env);
  }
  const notifications = await notifyNewAdminUsers(env, saved.users, previousUsers || [], {
    createdBy: auth.user.email,
    lang: body.preferredLang
  });

  return privateJsonResponse({
    success: true,
    users: saved.users.map((user) => ({
      name: user.name || '',
      email: user.email,
      role: user.role === 'super_admin' ? 'super_admin' : 'limited_admin',
      accessScopes: user.role === 'super_admin' ? [] : normalizeAdminAccessScopes(user.accessScopes || [])
    })),
    notifications,
    writeBudget: adminWriteBudget({ readOnly: false, kvWritesExpected: 1 })
  }, 200, env);
}

function yamlAdminValue(value, type = 'string') {
  if (type === 'boolean') return value ? 'true' : 'false';
  if (type === 'number') return Number(value).toString();
  return yamlQuoteAdminString(value);
}

function yamlAdminInlineObject(entry = {}) {
  return `{ ${Object.entries(entry).map(([key, value]) => `${key}: ${yamlAdminValue(value, typeof value === 'number' ? 'number' : 'string')}`).join(', ')} }`;
}

function appendAdminShippingPackageYaml(lines, shipping, indent) {
  if (!shipping || typeof shipping !== 'object') return;
  lines.push(`${indent}shipping:`);
  for (const [field] of ADMIN_SHIPPING_PACKAGE_FIELDS) {
    yamlAdminMaybeLine(lines, field, shipping[field], `${indent}  `);
  }
}

function serializeAdminAddOnProductsYaml(products = [], indent = '  ') {
  if (!Array.isArray(products) || !products.length) return `${indent}products: []`;
  const lines = [`${indent}products:`];
  for (const product of products) {
    lines.push(`${indent}  - id: ${yamlQuoteAdminString(product.id)}`);
    lines.push(`${indent}    name: ${yamlQuoteAdminString(product.name)}`);
    lines.push(`${indent}    description: ${yamlQuoteAdminString(product.description || '')}`);
    lines.push(`${indent}    image_url: ${yamlQuoteAdminString(product.image_url || '')}`);
    lines.push(`${indent}    price: ${Number(product.price).toFixed(2)}`);
    lines.push(`${indent}    category: ${yamlQuoteAdminString(product.category || 'physical')}`);
    if (product.shipping_preset) lines.push(`${indent}    shipping_preset: ${yamlQuoteAdminString(product.shipping_preset)}`);
    appendAdminShippingPackageYaml(lines, product.shipping, `${indent}    `);
    if (product.inventory !== undefined) lines.push(`${indent}    inventory: ${Number(product.inventory)}`);
    if (product.source_url) lines.push(`${indent}    source_url: ${yamlQuoteAdminString(product.source_url)}`);
    if (product.variant_option_name) lines.push(`${indent}    variant_option_name: ${yamlQuoteAdminString(product.variant_option_name)}`);
    if (Array.isArray(product.variants) && product.variants.length) {
      lines.push(`${indent}    variants:`);
      for (const variant of product.variants) {
        const entry = { id: variant.id, label: variant.label };
        if (variant.price !== undefined && variant.price !== null && String(variant.price).trim() !== '') {
          entry.price = Number(variant.price);
        }
        if (variant.inventory !== undefined) entry.inventory = Number(variant.inventory);
        lines.push(`${indent}      - ${yamlAdminInlineObject(entry)}`);
      }
    } else {
      lines.push(`${indent}    variants: []`);
    }
  }
  return lines.join('\n');
}

function replaceYamlBlockAtPath(source, path, replacement) {
  const parts = String(path || '').split('.').filter(Boolean);
  if (!parts.length) return { ok: false, error: 'Missing settings path.' };
  const lines = String(source || '').split(/\r?\n/);
  let start = 0;
  let end = lines.length;
  let indent = 0;

  for (let index = 0; index < parts.length - 1; index += 1) {
    const key = parts[index];
    const pattern = new RegExp(`^ {${indent}}${key}:\\s*(?:#.*)?$`);
    const sectionStart = lines.findIndex((line, lineIndex) => lineIndex >= start && lineIndex < end && pattern.test(line));
    if (sectionStart < 0) return { ok: false, error: `Missing settings section: ${parts.slice(0, index + 1).join('.')}` };
    start = sectionStart + 1;
    indent += 2;
    end = lines.findIndex((line, lineIndex) => (
      lineIndex >= start &&
      line.trim() &&
      !line.startsWith(' '.repeat(indent))
    ));
    if (end < 0) end = lines.length;
  }

  const key = parts[parts.length - 1];
  const keyPattern = new RegExp(`^ {${indent}}${key}:`);
  const lineIndex = lines.findIndex((line, index) => index >= start && index < end && keyPattern.test(line));
  const indentedReplacement = String(replacement || '')
    .split('\n')
    .map((line) => line ? `${' '.repeat(indent)}${line}` : line)
    .join('\n');
  if (lineIndex < 0) {
    lines.splice(end, 0, indentedReplacement);
    return { ok: true, content: lines.join('\n') };
  }
  let blockEnd = lineIndex + 1;
  while (blockEnd < lines.length && (!lines[blockEnd].trim() || lines[blockEnd].startsWith(' '.repeat(indent + 2)))) {
    blockEnd += 1;
  }
  lines.splice(lineIndex, blockEnd - lineIndex, indentedReplacement);
  return { ok: true, content: lines.join('\n') };
}

function replaceYamlScalarAtPath(source, path, value, type = 'string') {
  const parts = String(path || '').split('.').filter(Boolean);
  if (!parts.length) return source;
  const lines = String(source || '').split(/\r?\n/);
  let start = 0;
  let end = lines.length;
  let indent = 0;

  for (let index = 0; index < parts.length - 1; index += 1) {
    const key = parts[index];
    const pattern = new RegExp(`^ {${indent}}${key}:\\s*(?:#.*)?$`);
    const sectionStart = lines.findIndex((line, lineIndex) => lineIndex >= start && lineIndex < end && pattern.test(line));
    if (sectionStart < 0) return { ok: false, error: `Missing settings section: ${parts.slice(0, index + 1).join('.')}` };
    start = sectionStart + 1;
    indent += 2;
    end = lines.findIndex((line, lineIndex) => (
      lineIndex >= start &&
      line.trim() &&
      !line.startsWith(' '.repeat(indent))
    ));
    if (end < 0) end = lines.length;
  }

  const key = parts[parts.length - 1];
  const keyPattern = new RegExp(`^ {${indent}}${key}:`);
  const lineIndex = lines.findIndex((line, index) => index >= start && index < end && keyPattern.test(line));
  const replacement = `${' '.repeat(indent)}${key}: ${yamlAdminValue(value, type)}`;
  if (lineIndex >= 0) {
    lines[lineIndex] = replacement;
  } else {
    lines.splice(end, 0, replacement);
  }
  return { ok: true, content: lines.join('\n') };
}

function yamlAdminListLine(key, values = []) {
  if (!Array.isArray(values) || !values.length) return `${key}: []`;
  return `${key}:\n${values.map((value) => `  - ${yamlQuoteAdminString(value)}`).join('\n')}`;
}

function yamlAdminMaybeLine(lines, key, value, indent = '    ') {
  if (value === '' || value === undefined || value === null) return;
  lines.push(`${indent}${key}: ${yamlAdminValue(value, typeof value === 'number' ? 'number' : typeof value === 'boolean' ? 'boolean' : 'string')}`);
}

function yamlAdminBlockLine(lines, key, value, indent = '    ') {
  const text = String(value || '').trim();
  if (!text) return;
  lines.push(`${indent}${key}: |`);
  text.split(/\r?\n/).forEach((line) => lines.push(`${indent}  ${line}`));
}

function adminUploadSlug(value, fallback = 'upload') {
  const slug = String(value || '')
    .trim()
    .toLowerCase()
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return slug || fallback;
}

function adminUploadTimestamp() {
  return new Date().toISOString()
    .replace(/\.\d{3}Z$/, '')
    .replace(/[-:]/g, '')
    .replace('T', '-');
}

function adminUploadBaseName(body = {}, extension = '') {
  const kind = String(body.kind || '').trim().toLowerCase();
  const fieldPath = String(body.fieldPath || '').trim();
  const contextName = body.filenameBase || body.contextName || body.name || body.title || body.label || '';
  const contextSlug = adminUploadSlug(contextName || body.filename || 'upload');
  const fieldMap = new Map([
    ['platform.logo_path', 'logo'],
    ['platform.footer_logo_path', 'footer-logo'],
    ['platform.favicon_path', 'favicon'],
    ['platform.default_social_image_path', 'default-social-image']
  ]);
  if (fieldMap.has(fieldPath)) return fieldMap.get(fieldPath);
  if (kind === 'store-product') return `product-${contextSlug}`;
  if (kind === 'add-on') return `add-on-${contextSlug}`;
  if (kind.includes('video') && extension === 'webm') return `video-${contextSlug}`;
  return contextSlug;
}

function adminUploadDirectory(body = {}, options = {}) {
  const kind = String(body.kind || '').trim().toLowerCase();
  const contentType = String(body.contentType || '').trim().toLowerCase();
  if (contentType.startsWith('video/')) {
    if (kind === 'store-product') return 'assets/videos/products';
    if (kind === 'add-on') return 'assets/videos/add-ons';
    return 'assets/videos/defaults';
  }
  if (contentType.startsWith('audio/')) {
    if (kind === 'store-product') return 'assets/audio/products';
    if (kind === 'add-on') return 'assets/audio/add-ons';
    return 'assets/audio/defaults';
  }
  if (kind === 'add-on') {
    return 'assets/images/add-ons';
  }
  if (kind === 'store-product') return 'assets/images/products';
  if (kind === 'logo' || kind === 'admin') return 'assets/images/defaults';
  return String(options.directory || 'assets/images/defaults').replace(/\/+$/, '');
}

function adminUploadProcessingSummary(contentType, extension) {
  const isImage = String(contentType || '').startsWith('image/');
  const isVideo = String(contentType || '').startsWith('video/');
  return {
    imageOptimization: isImage ? 'source-preserved' : 'not-image',
    videoTranscoding: isVideo
      ? (extension === 'webm' ? 'already-webm' : 'source-preserved')
      : 'not-video'
  };
}

function shouldTriggerAdminMediaOptimization(filePath = '', contentType = '') {
  const normalizedPath = String(filePath || '').replace(/^\/+/, '');
  const type = String(contentType || '').toLowerCase();
  return (
    (type.startsWith('image/') && normalizedPath.startsWith('assets/images/')) ||
    (type.startsWith('video/') && normalizedPath.startsWith('assets/videos/'))
  );
}

function adminMediaUploadScope(body = {}) {
  const kind = String(body.kind || '').trim().toLowerCase();
  if (kind === 'store-product') {
    const productId = String(body.productId || body.product_id || '').trim();
    if (!productId) {
      return { ok: false, error: 'Store product media uploads require a product ID.' };
    }
    return {
      ok: true,
      permission: 'fulfillment:manage',
      accessScope: STORE_ADMIN_SCOPE,
      scope: 'store',
      productId
    };
  }
  const platformKinds = new Set(['', 'admin', 'add-on', 'logo']);
  if (!platformKinds.has(kind)) {
    return { ok: false, error: 'Unsupported Store media upload scope.' };
  }
  return { ok: true, permission: 'settings:publish', accessScope: '', scope: 'platform' };
}

function normalizeAdminMediaUpload(body = {}, options = {}) {
  const label = options.label || 'Media upload';
  const filename = String(body.filename || options.defaultFilename || 'upload').trim().toLowerCase();
  const contentType = String(body.contentType || '').trim().toLowerCase();
  const content = String(body.content || body.dataBase64 || '').trim();
  const allowedTypes = options.allowedTypes || new Map();
  const extension = allowedTypes.get(contentType);
  if (!extension) {
    return { ok: false, error: options.typeError || `${label} uses an unsupported file type.` };
  }
  const dataUrlMatch = content.match(/^data:([^;]+);base64,/i);
  if (dataUrlMatch && dataUrlMatch[1].toLowerCase() !== contentType) {
    return { ok: false, error: `${label} content type does not match the uploaded file.` };
  }
  const base64 = content.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) {
    return { ok: false, error: `${label} content must be base64 encoded.` };
  }
  const estimatedBytes = Math.floor((base64.length * 3) / 4);
  if (estimatedBytes <= 0) {
    return { ok: false, error: `${label} is empty.` };
  }
  if (estimatedBytes > options.maxFileBytes) {
    return { ok: false, error: options.sizeError || `${label} is too large.` };
  }
  const uploadBaseBody = options.forceDefaultFilename
    ? { ...body, filename, filenameBase: options.defaultFilename || filename }
    : { ...body, filename };
  const safeBase = adminUploadSlug(adminUploadBaseName(uploadBaseBody, extension), options.defaultFilename || 'upload');
  const directory = adminUploadDirectory({ ...body, contentType }, options);
  const requestedReplacement = String(body.replaceGithubPath || '').trim().replace(/^\/+/, '');
  const replaceSha = String(body.replaceSha || '').trim();
  let filePath = `${directory}/${safeBase}-${adminUploadTimestamp()}.${extension}`;
  if (requestedReplacement) {
    const normalizedReplacement = requestedReplacement.replace(/\\/g, '/').replace(/\/{2,}/g, '/');
    if (
      normalizedReplacement.split('/').some((part) => part === '..') ||
      !normalizedReplacement.startsWith(`${directory}/`)
    ) {
      return { ok: false, error: `${label} replacement must be an existing file in the selected Store media scope.` };
    }
    if (normalizedReplacement.split('.').pop()?.toLowerCase() !== extension) {
      return { ok: false, error: `${label} replacement must keep the existing file type.` };
    }
    if (!/^[a-f0-9]{40,64}$/i.test(replaceSha)) {
      return { ok: false, error: `${label} replacement requires the current repository revision.` };
    }
    filePath = normalizedReplacement;
  }
  return {
    ok: true,
    base64,
    filePath,
    publicPath: `/${filePath}`,
    estimatedBytes,
    contentType,
    processing: adminUploadProcessingSummary(contentType, extension),
    replaceSha: requestedReplacement ? replaceSha : undefined
  };
}

async function handleAdminMediaUpload(request, env, options = {}) {
  const parsedBody = await parseJsonRequestBody(request, env, {
    maxBytes: options.maxBodyBytes || MAX_ADMIN_LOGO_UPLOAD_BODY_BYTES,
    privateResponse: true,
    emptyValue: {}
  });
  if (!parsedBody.ok) return parsedBody.response;

  const body = parsedBody.body || {};
  const uploadScope = adminMediaUploadScope(body);
  const authPermission = uploadScope.ok ? uploadScope.permission : 'store:read';
  const auth = await requireAdminSession(request, env, authPermission, {
    requireCsrf: true,
    ...(uploadScope.ok && uploadScope.accessScope ? { accessScope: uploadScope.accessScope } : {})
  });
  if (!auth.ok) return auth.response;
  if (!uploadScope.ok) {
    return privateJsonResponse({ error: uploadScope.error }, 400, env);
  }
  if (uploadScope.scope === 'store') {
    const catalog = normalizeStoreCatalogSnapshot(getStoreCatalogSnapshot(env));
    const creatingProduct = body.createProduct === true || body.create_product === true;
    if (creatingProduct && !isValidSlug(uploadScope.productId)) {
      return privateJsonResponse({ error: 'Store product media upload uses an invalid product ID.' }, 422, env);
    }
    if (!creatingProduct && !catalog.productById.has(uploadScope.productId)) {
      return privateJsonResponse({ error: 'Store product media upload references an unknown product.' }, 404, env);
    }
  }

  const normalized = normalizeAdminMediaUpload(body, options);
  if (!normalized.ok) {
    return privateJsonResponse({ error: normalized.error }, 400, env);
  }

  const uploaded = await putAdminRepoBase64File(
    env,
    normalized.filePath,
    normalized.base64,
    `${normalized.replaceSha ? 'Replace' : 'Upload'} ${options.commitLabel || 'admin media'} ${normalized.filePath}`,
    normalized.replaceSha
  );
  if (!uploaded.ok) {
    return privateJsonResponse({
      error: uploaded.error || 'Unable to upload media',
      code: uploaded.code || 'repo_upload_failed'
    }, uploaded.status || 502, env);
  }

  const mediaOptimization = uploadScope.scope === 'store'
    ? { triggered: false, state: 'pending_publish', reason: 'Product publishing prepares media before deployment.' }
    : shouldTriggerAdminMediaOptimization(normalized.filePath, normalized.contentType)
    ? await triggerAdminMediaOptimization(env, { scope: 'changed' })
    : { triggered: false, reason: 'Media optimization is not configured for this upload type.' };

  return privateJsonResponse({
    success: true,
    path: normalized.publicPath,
    githubPath: normalized.filePath,
    contentSha: uploaded.contentSha || '',
    commitSha: uploaded.commitSha,
    commitUrl: uploaded.commitUrl,
    repositoryMode: adminRepoMode(env),
    contentType: normalized.contentType,
    bytes: normalized.estimatedBytes,
    processing: normalized.processing,
    mediaOptimization,
    writeBudget: adminWriteBudget({ readOnly: false, kvWritesExpected: 0 })
  }, 200, env);
}

function handleAdminLogoUpload(request, env) {
  return handleAdminMediaUpload(request, env, {
    label: 'Logo upload',
    defaultFilename: 'logo',
    forceDefaultFilename: true,
    directory: 'assets/images/defaults',
    maxBodyBytes: MAX_ADMIN_LOGO_UPLOAD_BODY_BYTES,
    maxFileBytes: 512 * 1024,
    allowedTypes: new Map([
      ['image/png', 'png'],
      ['image/jpeg', 'jpg'],
      ['image/webp', 'webp']
    ]),
    typeError: 'Logo upload must be a PNG, JPEG, or WebP image.',
    sizeError: 'Logo upload must be 512 KB or smaller.',
    commitLabel: 'admin logo'
  });
}

function handleAdminImageUpload(request, env) {
  return handleAdminMediaUpload(request, env, {
    label: 'Image upload',
    defaultFilename: 'image',
    directory: 'assets/images/defaults',
    maxBodyBytes: MAX_ADMIN_IMAGE_UPLOAD_BODY_BYTES,
    maxFileBytes: 8 * 1024 * 1024,
    allowedTypes: new Map([
      ['image/png', 'png'],
      ['image/jpeg', 'jpg'],
      ['image/webp', 'webp'],
      ['image/gif', 'gif']
    ]),
    typeError: 'Image upload must be a PNG, JPEG, WebP, or GIF image.',
    sizeError: 'Image upload must be 8 MB or smaller.',
    commitLabel: 'admin image'
  });
}

function handleAdminAudioUpload(request, env) {
  return handleAdminMediaUpload(request, env, {
    label: 'Audio upload',
    defaultFilename: 'audio',
    directory: 'assets/audio/defaults',
    maxBodyBytes: MAX_ADMIN_AUDIO_UPLOAD_BODY_BYTES,
    maxFileBytes: 25 * 1024 * 1024,
    allowedTypes: new Map([
      ['audio/mpeg', 'mp3'],
      ['audio/mp3', 'mp3'],
      ['audio/mp4', 'm4a'],
      ['audio/aac', 'aac'],
      ['audio/ogg', 'ogg'],
      ['audio/wav', 'wav'],
      ['audio/x-wav', 'wav'],
      ['audio/webm', 'webm']
    ]),
    typeError: 'Audio upload must be an MP3, M4A, WAV, OGG, AAC, or WebM audio file.',
    sizeError: 'Audio upload must be 25 MB or smaller.',
    commitLabel: 'admin audio'
  });
}

function handleAdminVideoUpload(request, env) {
  return handleAdminMediaUpload(request, env, {
    label: 'Video upload',
    defaultFilename: 'hero-video',
    directory: 'assets/videos/defaults',
    maxBodyBytes: MAX_ADMIN_VIDEO_UPLOAD_BODY_BYTES,
    maxFileBytes: 100 * 1024 * 1024,
    allowedTypes: new Map([
      ['video/mp4', 'mp4'],
      ['video/webm', 'webm'],
      ['video/quicktime', 'mov']
    ]),
    typeError: 'Video upload must be an MP4, WebM, or MOV file.',
    sizeError: 'Video upload must be 100 MB or smaller.',
    commitLabel: 'admin video'
  });
}

async function handleAdminSettingsPublish(request, env) {
  const parsedBody = await parseJsonRequestBody(request, env, {
    maxBytes: MAX_STANDARD_JSON_BODY_BYTES,
    privateResponse: true,
    emptyValue: {}
  });
  if (!parsedBody.ok) return parsedBody.response;

  const result = await validateAdminSettingsChanges(request, env, parsedBody.body || {}, { requireCsrf: true });
  if (!result.ok && result.response) return result.response;
  if (result.errors.length) {
    return privateJsonResponse({
      valid: false,
      errors: result.errors,
      warnings: result.warnings,
      writeBudget: adminReadBudget()
    }, 422, env);
  }
  if (!result.changes.length) {
    return privateJsonResponse({
      success: true,
      published: false,
      message: 'No settings changes to publish.',
      rebuild: { triggered: false, reason: 'No changes' },
      writeBudget: adminWriteBudget({ readOnly: false, kvWritesExpected: 0 })
    }, 200, env);
  }

  const commits = [];
  const platformChanges = result.changes;
  if (platformChanges.length) {
    const repoFile = await readAdminRepoTextFile(env, '_config.yml');
    if (!repoFile.ok) {
      return privateJsonResponse({ error: repoFile.error, code: repoFile.code || 'repo_error' }, repoFile.status || 502, env);
    }
    let content = repoFile.content;
    for (const change of platformChanges) {
      const applied = change.type === 'add_on_products'
        ? replaceYamlBlockAtPath(content, change.path, serializeAdminAddOnProductsYaml(change.value, ''))
        : change.type === 'list'
          ? replaceYamlBlockAtPath(content, change.path, yamlAdminListLine(change.path.split('.').pop(), change.value))
        : replaceYamlScalarAtPath(content, change.path, change.value, change.type);
      if (!applied.ok) return privateJsonResponse({ error: applied.error }, 422, env);
      content = applied.content;
    }
    const saved = await putAdminRepoTextFile(env, '_config.yml', content, `Update admin platform settings (${platformChanges.length})`, repoFile.sha, {
      overwrite: true
    });
    if (!saved.ok) return privateJsonResponse({ error: saved.error, code: saved.code || 'repo_error' }, saved.status || 502, env);
    commits.push(saved);
  }

  const rebuild = await triggerAdminRepoRebuild(env, 'admin-settings-publish');
  return privateJsonResponse({
    success: true,
    published: true,
    changeCount: result.changes.length,
    commits,
    rebuild,
    repositoryMode: adminRepoMode(env),
    deployNotice: adminRepoDeployNotice(
      env,
      'Publishing commits changes to GitHub and starts a deploy. Changes may take a few minutes to appear.',
      'Settings saved locally. Jekyll will rebuild in local dev.'
    ),
    writeBudget: adminWriteBudget({ readOnly: false, kvWritesExpected: 0 })
  }, 200, env);
}

function adminWriteBudget({
  readOnly = true,
  kvReadsExpected,
  kvWritesExpected = 0,
  kvListExpected,
  r2ReadsExpected,
  r2ListExpected,
  r2WritesExpected,
  workersRequestsExpected,
  providerCallsExpected
} = {}) {
  const budget = {
    readOnly: Boolean(readOnly),
    kvWritesExpected: Number(kvWritesExpected || 0)
  };
  if (kvReadsExpected !== undefined) {
    budget.kvReadsExpected = Number(kvReadsExpected || 0);
  }
  if (kvListExpected !== undefined) {
    budget.kvListExpected = Number(kvListExpected || 0);
  }
  if (r2WritesExpected !== undefined) {
    budget.r2WritesExpected = Number(r2WritesExpected || 0);
  }
  if (r2ReadsExpected !== undefined) {
    budget.r2ReadsExpected = Number(r2ReadsExpected || 0);
  }
  if (r2ListExpected !== undefined) {
    budget.r2ListExpected = Number(r2ListExpected || 0);
  }
  if (workersRequestsExpected !== undefined) {
    budget.workersRequestsExpected = Number(workersRequestsExpected || 0);
  }
  if (providerCallsExpected !== undefined) {
    budget.providerCallsExpected = Number(providerCallsExpected || 0);
  }
  return budget;
}

function adminReadBudget(options = {}) {
  return adminWriteBudget({ ...options, readOnly: true, kvWritesExpected: 0 });
}


function clampAdminPageLimit(value) {
  const parsed = Number.parseInt(String(value || ''), 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return 25;
  return Math.min(parsed, 100);
}






















const ADMIN_CONTENT_ALLOWED_INLINE_TAGS = new Set(['b', 'br', 'em', 'i', 'strong', 'u']);

function yamlQuoteAdminString(value) {
  return JSON.stringify(String(value ?? ''));
}





function replaceAdminFrontMatterBlock(frontMatter, key, replacement) {
  const lines = String(frontMatter || '').split(/\r?\n/);
  const start = lines.findIndex((line) => new RegExp(`^${key}:`).test(line));
  if (start < 0) {
    return `${frontMatter.replace(/\s*$/, '')}\n${replacement}`;
  }
  let end = start + 1;
  while (end < lines.length && !/^[A-Za-z0-9_-]+:/.test(lines[end])) {
    end += 1;
  }
  lines.splice(start, end - start, ...replacement.split('\n'));
  return lines.join('\n');
}

function removeAdminFrontMatterBlock(frontMatter, key) {
  const lines = String(frontMatter || '').split(/\r?\n/);
  const start = lines.findIndex((line) => new RegExp(`^${key}:`).test(line));
  if (start < 0) return frontMatter;
  let end = start + 1;
  while (end < lines.length && !/^[A-Za-z0-9_-]+:/.test(lines[end])) {
    end += 1;
  }
  lines.splice(start, end - start);
  return lines.join('\n').replace(/\n{3,}/g, '\n\n');
}

function csvResponse(csv, filename, env = null) {
  const defaultFilename = 'store-report.csv';
  const safeFilename = String(filename || defaultFilename)
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '') || defaultFilename;
  return new Response(String(csv || ''), {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${safeFilename}"`,
      'Cache-Control': PRIVATE_NO_STORE_CACHE_CONTROL,
      'Access-Control-Allow-Origin': getAllowedOrigin(env, false),
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-admin-key, x-store-admin-csrf',
      'Access-Control-Expose-Headers': 'Content-Disposition',
      ...SECURITY_HEADERS
    }
  });
}

function getAdminAuditEventKey(action, now = new Date()) {
  const dateKey = now.toISOString().slice(0, 10);
  const safeAction = String(action || 'admin_event')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9:_-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'admin_event';
  const id = typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}-${Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
  return `store-admin-audit:${dateKey}:${safeAction}:${id}`;
}

async function recordAdminAuditEvent(env, event = {}) {
  if (!env?.STORE_STATE) return null;
  const now = new Date();
  const action = String(event.action || 'admin_event').trim() || 'admin_event';
  const key = getAdminAuditEventKey(action, now);
  const record = {
    ...event,
    action,
    createdAt: now.toISOString()
  };
  await env.STORE_STATE.put(key, JSON.stringify(record), {
    expirationTtl: ADMIN_AUDIT_EVENT_TTL_SECONDS,
    metadata: publicAdminAuditRow({ key, ...record })
  });
  return key;
}

function flattenAdminAddOnInventory(snapshot = {}, catalog = {}) {
  const products = new Map((catalog.products || []).map((product) => [String(product?.id || ''), product]));
  const rows = [];

  for (const [productId, productState] of Object.entries(snapshot.products || {})) {
    const product = products.get(productId) || {};

    const variants = Array.isArray(product?.variants) ? product.variants : [];
    if (variants.length > 0) {
      for (const variant of variants) {
        const variantId = String(variant?.id || '');
        const variantState = productState.variants?.[variantId] || {};
        rows.push({
          productId,
          variantId,
          label: `${String(product?.name || productId)} (${String(variant?.label || variantId)})`,
          productName: String(product?.name || productId),
          variantLabel: String(variant?.label || variantId),
          category: String(product?.category || 'digital'),
          configuredInventory: variantState.configuredInventory ?? null,
          inventory: variantState.inventory ?? null,
          overrideInventory: variantState.overrideInventory ?? null,
          hasOverride: Boolean(variantState.hasOverride),
          sold: Number(variantState.sold || 0),
          remaining: variantState.remaining ?? null,
          soldOut: Boolean(variantState.soldOut)
        });
      }
      continue;
    }

    rows.push({
      productId,
      variantId: '',
      label: String(product?.name || productId),
      productName: String(product?.name || productId),
      variantLabel: '',
      category: String(product?.category || 'digital'),
      configuredInventory: productState.configuredInventory ?? null,
      inventory: productState.inventory ?? null,
      overrideInventory: productState.overrideInventory ?? null,
      hasOverride: Boolean(productState.hasOverride),
      sold: Number(productState.sold || 0),
      remaining: productState.remaining ?? null,
      soldOut: Boolean(productState.soldOut)
    });
  }

  rows.sort((a, b) => a.productName.localeCompare(b.productName) || a.variantLabel.localeCompare(b.variantLabel));
  return rows;
}

async function handleAdminAddOnInventory(request, env) {
  const auth = await requireAdminSession(request, env, 'platform_inventory:manage');
  if (!auth.ok) return auth.response;

  const [catalog, snapshot] = await Promise.all([
    getAddOns(env),
    getAddOnInventorySnapshot(env, {
      force: true,
      persistProjectionOnRebuild: false
    })
  ]);

  return privateJsonResponse({
    rows: flattenAdminAddOnInventory(snapshot, catalog),
    lowStockThreshold: snapshot.lowStockThreshold ?? catalog.low_stock_threshold ?? 5,
    overridesUpdatedAt: snapshot.overridesUpdatedAt || null,
    updatedAt: snapshot.updatedAt,
    writeBudget: adminReadBudget({ kvListExpected: 1 })
  }, 200, env);
}

async function handleAdminAddOnInventoryMutation(request, env) {
  const parsedBody = await parseJsonRequestBody(request, env, {
    maxBytes: MAX_STANDARD_JSON_BODY_BYTES,
    privateResponse: true,
    emptyValue: {}
  });
  if (!parsedBody.ok) return parsedBody.response;

  const body = parsedBody.body || {};
  const auth = await requireAdminSession(request, env, 'platform_inventory:manage', {
    requireCsrf: true
  });
  if (!auth.ok) return auth.response;

  try {
    const mutation = await mutateAddOnInventoryOverride(env, {
      action: body.action,
      productId: body.productId,
      variantId: body.variantId,
      inventory: body.inventory,
      quantity: body.quantity
    });

    const auditKey = await recordAdminAuditEvent(env, {
      action: 'platform_inventory:manage',
      adminEmail: auth.user.email,
      adminRole: auth.user.role,
      productId: mutation.productId,
      variantId: mutation.variantId,
      inventoryAction: mutation.action,
      before: mutation.before,
      after: mutation.after
    });

    return privateJsonResponse({
      success: true,
      mutation,
      auditKey,
      writeBudget: adminWriteBudget({ readOnly: false, kvWritesExpected: mutation.storageWrite ? 2 : 1, kvListExpected: 2 })
    }, 200, env);
  } catch (error) {
    return privateJsonResponse({
      error: error instanceof Error ? error.message : String(error || 'Inventory mutation failed')
    }, 400, env);
  }
}

// SEC-004 & SEC-012: Response helpers use imported getAllowedOrigin and SECURITY_HEADERS from validation.js

const PUBLIC_READ_CACHE_CONTROL = 'public, max-age=30, stale-while-revalidate=300';

function jsonResponse(data, status = 200, env = null, isPublic = false, extraHeaders = {}) {
  const origin = getAllowedOrigin(env, isPublic);
  const credentialHeaders = origin && origin !== '*'
    ? { 'Access-Control-Allow-Credentials': 'true' }
    : {};
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-admin-key, x-store-admin-csrf',
      ...credentialHeaders,
      ...extraHeaders,
      ...SECURITY_HEADERS
    }
  });
}

function privateJsonResponse(data, status = 200, env = null, extraHeaders = {}) {
  return jsonResponse(data, status, env, false, {
    'Cache-Control': PRIVATE_NO_STORE_CACHE_CONTROL,
    ...extraHeaders
  });
}

function cacheablePublicJsonResponse(data, status = 200, env = null) {
  return jsonResponse(data, status, env, true, {
    'Cache-Control': PUBLIC_READ_CACHE_CONTROL
  });
}

function corsResponse(env = null, isPublic = false) {
  const origin = getAllowedOrigin(env, isPublic);
  const credentialHeaders = origin && origin !== '*'
    ? { 'Access-Control-Allow-Credentials': 'true' }
    : {};
  return new Response(null, {
    headers: {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-admin-key, x-store-admin-csrf',
      ...credentialHeaders,
      ...SECURITY_HEADERS
    }
  });
}

export {
  adminStoreFulfillmentMatchesFilter,
  adminStoreEventDetailsSummary,
  applyAdminStoreProductPatchToMarkdown,
  attemptStoreOrderAdminNotificationDelivery,
  buildAdminStoreAnalyticsPayload,
  buildAdminStoreProductFilterOptions,
  buildAdminStoreEventFollowupAudience,
  buildAdminStoreEventFollowupPreviewProducts,
  buildAdminStoreFulfillmentRow,
  buildAdminStoreOrderRecord,
  buildAdminStoreOrdersCacheRequest,
  buildAdminStoreOrdersWorkersCachePurgeProps,
  buildAdminStoreOrdersWorkersCachePurgeRequest,
  buildAdminStoreOrdersWorkersCacheProps,
  buildAdminStoreProductPreviewHtml,
  buildStoreCheckInDocument,
  buildStoreTicketEmailArtifacts,
  buildStoreTicketSvg,
  buildStoreOrderAdminNotificationPayloads,
  buildStoreOrderEmailPayload,
  buildStoreOrderEventEmailAttachments,
  adminStoreOrdersWorkersCacheBypassReason,
  cacheableAdminStoreOrdersJsonResponse,
  fetchAdminStoreOrdersWorkersCache,
  purgeAdminStoreOrdersWorkersCacheNow,
  readAdminStoreOrdersWorkersCacheProps,
  normalizeAdminStoreProductPublishBody,
  serializeAdminStoreEventDetailsYaml,
  scopeAdminStoreOrderToProduct,
  storeAttendeeRowsCsv,
  workersCacheEnabledForAdminStoreOrders,
  storeOrderReconciliationRowsCsv,
  processStoreEventReminders,
  processStoreEventFollowups,
  reconcileStoreEventFollowupAudiences,
  queueStoreEventFollowups,
  queueStoreEventReminders,
  signStoreFulfillmentToken
};

export default withStoreSource(storeWorker);
