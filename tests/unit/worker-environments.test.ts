import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseWranglerConfig } from '../../scripts/lib/wrangler-config.mjs';

const root = path.resolve(__dirname, '..', '..');
const config = parseWranglerConfig(fs.readFileSync(path.join(root, 'worker', 'wrangler.toml'), 'utf8'));
describe('Store Worker environments', () => {
  it('ships only production and keeps development on loopback with test payments', () => {
    expect(Object.keys(config.env)).toEqual(['dev']);
    expect(config.vars.APP_MODE).toBe('live');
    expect(config.workers_dev).toBe(false);
    expect(config.preview_urls).toBe(false);
    expect(config.env.dev.vars).toMatchObject({
      APP_MODE: 'test',
      EMAIL_OUTBOX_ENABLED: 'false',
      PAYMENT_RECONCILIATION_ENABLED: 'false'
    });
    for (const key of ['SITE_BASE', 'WORKER_BASE']) {
      expect(config.env.dev.vars[key]).not.toBe(config.vars[key]);
      expect(config.env.dev.vars['CANONICAL_' + key]).toBe(config.vars[key]);
      expect(['127.0.0.1', 'localhost', '[::1]']).toContain(new URL(config.env.dev.vars[key]).hostname);
    }
    for (const vars of [config.vars, config.env.dev.vars]) {
      expect(Object.keys(vars).filter(key => /^STRIPE_(SECRET_KEY|WEBHOOK_SECRET)/.test(key))).toEqual([]);
    }
  });

  it('mirrors the statement name without unused analytics text bindings', () => {
    for (const vars of [config.vars, config.env.dev.vars]) {
      expect(typeof vars.CARD_STATEMENT_NAME).toBe('string');
      expect(Object.keys(vars).filter(key => key.startsWith('ANALYTICS_'))).toEqual([]);
    }
  });

  it('does not spoof Cloudflare-owned client headers during remote smoke checks', () => {
    const paymentSmoke = fs.readFileSync(path.join(root, 'scripts', 'release-payment-smoke.mjs'), 'utf8');
    const workerSmoke = fs.readFileSync(path.join(root, 'scripts', 'test-worker.sh'), 'utf8');
    expect(paymentSmoke).toContain('...localSyntheticClientHeaders(workerUrl)');
    expect(paymentSmoke).not.toContain("Origin: siteUrl,\n      'CF-Connecting-IP'");
    expect(workerSmoke).toContain('case "$WORKER_URL" in');
    expect(workerSmoke).toContain('http://127.0.0.1:*');
    expect(workerSmoke).toContain('https://localhost:*)\n    ruby ./scripts/sync-worker-config.rb');
  });
});
