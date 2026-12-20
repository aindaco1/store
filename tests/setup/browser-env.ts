import '../../assets/js/store-admin-fields.js';
import '../../shared/dust-wave-platform/packages/admin-shell/src/multi-item-input-browser.js';
import '../../shared/dust-wave-platform/packages/admin-shell/src/field-help-browser.js';
import '../../shared/dust-wave-platform/packages/admin-shell/src/block-editor-browser.js';
import '../../shared/dust-wave-platform/packages/site-shell/src/checkout-utils-browser.js';
import { beforeEach } from 'vitest';
import { syncBrowserStorageGlobals } from '../../shared/dust-wave-platform/packages/test-core/src/index.js';

syncBrowserStorageGlobals();
beforeEach(syncBrowserStorageGlobals);
