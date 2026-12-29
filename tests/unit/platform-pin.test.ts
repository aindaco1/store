import { assertConsumerPin } from '../../shared/dust-wave-platform/packages/test-core/src/consumer-pin.js';
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const repositoryRoot = process.cwd();
const platformRoot = `${repositoryRoot}/shared/dust-wave-platform`;
const expectedCommit = '0d6d2ac462bf639745e735b52ab001e6f3ae45f6';
const packages = {
  "admin-shell": "0.35.0",
  "build-core": "0.3.0",
  "coupon-core": "0.1.0",
  "design-core": "0.4.0",
  "document-core": "0.2.0",
  "inventory-core": "0.1.0",
  "media-core": "0.7.1",
  "node-core": "0.1.0",
  "product-video-core": "0.1.0",
  "release-core": "0.7.2",
  "shipping-core": "0.2.1",
  "site-shell": "0.11.0",
  "tax-core": "0.6.0",
  "test-core": "0.9.0",
  "timed-text": "0.12.0",
  "worker-core": "0.29.0"
};

function readJson(relativePath: string) {
  return JSON.parse(readFileSync(`${repositoryRoot}/${relativePath}`, 'utf8'));
}

describe('shared platform pin', () => {
  it('uses the reviewed immutable checkout, gitlink, remote and package versions', () => {
    assertConsumerPin({ root: repositoryRoot, expectedCommit, packages });
    expect(readJson('shared/dust-wave-platform/package.json').version).toBe('0.99.0');
    expect(readFileSync('.gitmodules', 'utf8')).not.toMatch(/^\s*branch\s*=/m);
  });

  it('retains every shared browser and Worker source consumed by Store', () => {
    const consumedPaths = [
      'packages/coupon-core/src/index.js',
      'packages/site-shell/src/share-bar-browser.js',
      'packages/site-shell/src/share-bar.css',
      'packages/site-shell/src/share-icons.svg',
      'packages/site-shell/src/share-links-browser.js',
      'packages/site-shell/src/checkout-utils-browser.js',
      'packages/site-shell/src/checkout-utils.js',
      'packages/tax-core/src/address-consistency.js',
      'packages/tax-core/src/open-us-tax.js',
      'packages/tax-core/data/us-postal.json',
      'packages/tax-core/data/open-us-tax.json',
      'packages/tax-core/data/state-rates.json',
      'packages/tax-core/src/state-rates.js',
      'packages/worker-core/src/card-statement.js',
      'packages/worker-core/src/card-statement-browser.js',
      'packages/admin-shell/src/card-statement-browser.js',
      'packages/admin-shell/src/_card-statement.scss',
      'packages/admin-shell/src/field-help-browser.js',
      'packages/admin-shell/src/table-rows-browser.js',
      'packages/admin-shell/src/multi-item-input-browser.js',
      'packages/admin-shell/src/tabs-browser.js',
      'packages/admin-shell/src/dirty-controls-browser.js',
      'packages/admin-shell/src/editor-media-browser.js',
      'packages/admin-shell/src/block-editor-browser.js',
      'packages/admin-shell/src/turnstile-browser.js',
      'packages/admin-shell/src/vendor/qrcode-generator.js',
      'packages/admin-shell/src/credentialed-download.js',
      'packages/document-core/src/csv.js',
      'packages/build-core/bin/minify-site-assets.mjs',
      'packages/build-core/src/site-assets.js',
      'packages/design-core/styles/_base.scss',
      'packages/design-core/styles/_buttons.scss',
      'packages/design-core/styles/_content-blocks.scss',
      'packages/design-core/styles/_forms.scss',
      'packages/design-core/styles/_layout.scss',
      'packages/design-core/styles/_mixins.scss',
      'packages/design-core/styles/_modal.scss',
      'packages/design-core/styles/_utilities.scss',
      'packages/inventory-core/src/index.js',
      'packages/media-core/src/site-catalog.js',
      'packages/media-core/src/frame-hash.js',
      'packages/site-shell/src/a11y-live-browser.js',
      'packages/site-shell/src/video-first-frame-poster-browser.js',
      'packages/site-shell/src/cart-icon-browser.js',
      'packages/site-shell/src/deferred-stylesheets-browser.js',
      'packages/site-shell/src/form-control-identity-browser.js',
      'packages/site-shell/src/header-nav-browser.js',
      'packages/site-shell/src/shipping-option-utils-browser.js',
      'packages/site-shell/src/script-loader-browser.js',
      'packages/node-core/bin/node-runtime.sh',
      'packages/node-core/src/server-drain.js',
      'packages/tax-core/src/index.js',
      'packages/tax-core/src/nm-grt-starter.js',
      'packages/tax-core/src/provider.js',
      'packages/test-core/src/index.js',
      'packages/test-core/src/jev.js',
      'packages/worker-core/src/date-time.js',
      'packages/worker-core/src/http.js',
      'packages/worker-core/src/github.js',
      'packages/worker-core/src/logger.js',
      'packages/worker-core/src/outbox.js',
      'packages/worker-core/src/resend.js',
      'packages/worker-core/src/session-security.js',
      'packages/worker-core/src/stripe.js',
      'packages/worker-core/src/turnstile.js',
      'packages/worker-core/src/timezones.js',
      'packages/release-core/src/command-result.js',
      'packages/release-core/src/cache-policy.js',
      'packages/release-core/src/cloudflare-admin-response-rule.js',
      'packages/release-core/src/file-integrity.js',
      'packages/release-core/src/backup-planning.js',
      'packages/release-core/src/backup-receipts.js',
      'packages/release-core/src/kv-backup-records.js',
      'packages/release-core/src/provider-evidence.js',
      'packages/release-core/src/screen-reader-evidence.js',
      'packages/release-core/src/wrangler-config.js',
      'packages/shipping-core/src/index.js',
      'packages/shipping-core/src/usps.js',
      'packages/shipping-core/data/shipping-countries.yml',
      'scripts/scan-tracked-secrets.mjs'
    ];

    expect(consumedPaths.filter((path) => !existsSync(`${platformRoot}/${path}`)))
      .toEqual([]);
  });

  it('resolves shared Sass without retaining local duplicate partials', () => {
    const config = readFileSync(`${repositoryRoot}/_config.yml`, 'utf8');
    const localDuplicates = [
      '_base.scss',
      '_buttons.scss',
      '_content-blocks.scss',
      '_forms.scss',
      '_layout.scss',
      '_mixins.scss',
      '_modal.scss',
      '_utilities.scss'
    ];

    expect(config).toContain(
      'shared/dust-wave-platform/packages/design-core/styles'
    );
    expect(localDuplicates.filter((name) =>
      existsSync(`${repositoryRoot}/assets/partials/${name}`)
    )).toEqual([]);
  });

  it('injects the reviewed Store compile-time layout policy', () => {
    const mainStyles = readFileSync(`${repositoryRoot}/assets/main.scss`, 'utf8');
    const adminStyles = readFileSync(`${repositoryRoot}/assets/admin.scss`, 'utf8');

    expect(mainStyles).toContain('$dustwave-fit-layout-gutter-mode: width;');
    expect(mainStyles).toContain('$dustwave-brand-title-animation-name: store-brand-shimmer;');
    expect(mainStyles).toContain('$dustwave-brand-title-xsm-font-size: clamp(22px, 7vw, 30px);');
    expect(mainStyles).toContain('@import "mixins";');
    expect(mainStyles).toContain('@import "layout";');
    expect(mainStyles).toContain('@import "forms";');
    expect(adminStyles).toContain('$dustwave-fit-layout-gutter-mode: width;');
    expect(adminStyles).toContain('@import "mixins";');
  });

  it('keeps the Jekyll shipping-country snapshot byte-identical to Platform', () => {
    expect(readFileSync(`${repositoryRoot}/_data/shipping_countries.yml`, 'utf8'))
      .toBe(readFileSync(
        `${platformRoot}/packages/shipping-core/data/shipping-countries.yml`,
        'utf8'
      ));
  });

  it('runs shared Node tooling with its exact reviewed dependencies', () => {
    const rootPackage = readJson('package.json');
    const rootLock = readJson('package-lock.json');
    const buildCore = readJson(
      'shared/dust-wave-platform/packages/build-core/package.json'
    );
    const releaseCore = readJson(
      'shared/dust-wave-platform/packages/release-core/package.json'
    );

    const sharedDependencies = {
      ...buildCore.dependencies,
      ...releaseCore.dependencies
    };
    for (const [name, version] of Object.entries(sharedDependencies)) {
      expect(rootPackage.devDependencies[name]).toBe(version);
      expect(rootLock.packages[''].devDependencies[name]).toBe(version);
      expect(rootLock.packages[`node_modules/${name}`].version).toBe(version);
    }
  });
});
