'use strict';
// Store admin UI shared by the dashboard and offline catalog editors.
// Consumers supply their help labels, field policy and media URL resolution.
globalThis.createStoreAdminFields = function({ mediaPreviewUrl, productField, createStoreProductFieldLabel, createStoreCouponFieldLabel }) {
  const $ = (selector, root) => root.querySelector(selector);

  function createElement(tag, className, text) {
    var element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined && text !== null) element.textContent = String(text);
    return element;
  }

  function moneyFromCents(cents) {
    var amount = Math.round(Number(cents) || 0) / 100;
    return '$' + (Number.isInteger(amount) ? amount.toString() : amount.toFixed(2));
  }

  function storeProductRowImage(row) {
    return String(row && (row.image || row.imageUrl || row.productImage) || '').trim();
  }

  function renderStoreProductIdentityCell(row) {
    var cell = document.createElement('td');
    var identity = createElement('div', 'admin-store-products__identity');
    var thumb = createElement('span', 'admin-store-products__thumb');
    var imagePath = storeProductRowImage(row);
    if (imagePath) {
      var image = document.createElement('img');
      image.src = mediaPreviewUrl(imagePath);
      image.alt = '';
      image.loading = 'lazy';
      image.decoding = 'async';
      thumb.appendChild(image);
    } else {
      thumb.classList.add('admin-store-products__thumb--empty');
      thumb.setAttribute('aria-hidden', 'true');
      thumb.textContent = 'No image';
    }
    var text = createElement('span', 'admin-store-products__identity-text');
    text.appendChild(createElement('strong', '', row.label || row.productId || 'Product'));
    var variantText = Number(row.variantCount || 0) > 0
      ? Number(row.variantCount || 0) + ' variant' + (Number(row.variantCount || 0) === 1 ? '' : 's')
      : row.variantLabel;
    var meta = [row.sku, variantText].filter(Boolean).join(' / ');
    if (meta) text.appendChild(createElement('small', '', meta));
    identity.appendChild(thumb);
    identity.appendChild(text);
    cell.appendChild(identity);
    return cell;
  }

  function renderStoreProductPriceCell(row) {
    var cell = document.createElement('td');
    var min = Number(row.priceMinCents ?? row.priceCents ?? 0);
    var max = Number(row.priceMaxCents ?? row.priceCents ?? min);
    var price = createElement('div', 'admin-store-products__price');
    if (max > min) {
      var range = createElement('strong', '', moneyFromCents(min) + '-');
      range.appendChild(document.createElement('wbr'));
      range.appendChild(document.createTextNode(moneyFromCents(max)));
      price.appendChild(range);
    } else {
      price.appendChild(createElement('strong', '', moneyFromCents(min)));
    }
    if (Number(row.variantCount || 0) > 0) {
      price.appendChild(createElement('small', '', 'Variant pricing'));
    }
    cell.appendChild(price);
    return cell;
  }

  function createStoreProductReadonlyField(labelText, field, value) {
    var label = createElement('label', 'admin-store-products__field admin-store-products__field--readonly');
    label.dataset.storeProductFieldWrapper = field;
    var input = document.createElement('input');
    input.className = 'admin-settings__input admin-settings__input--readonly';
    input.type = 'text';
    input.value = String(value || '');
    input.readOnly = true;
    input.dataset.storeProductReadonlyField = field;
    input.setAttribute('aria-readonly', 'true');
    label.appendChild(createStoreProductFieldLabel(labelText, field, input));
    label.appendChild(input);
    return label;
  }

  function createStoreProductSeoDescriptionField(product) {
    var field = productField('SEO description', 'seoDescription', product.description || '', 'textarea', {
      rows: 3,
      maxLength: 320
    });
    field.classList.add('admin-store-products__field--seo-description');
    return field;
  }

  function slugifyStoreProductValue(value, fallback) {
    return String(value || '')
      .toLowerCase()
      .replace(/&/g, ' and ')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || fallback || 'new-variant';
  }

  function derivedStoreVariantId(label, fallback) {
    return slugifyStoreProductValue(label, fallback || 'new-variant');
  }

  function derivedStoreVariantSku(product, label, fallback) {
    var productId = slugifyStoreProductValue(product && product.productId || product && product.name || '', 'product');
    return productId + '-' + derivedStoreVariantId(label, fallback);
  }

  function renderStoreProductStatusCell(row) {
    var cell = document.createElement('td');
    var state = createElement('div', 'admin-store-products__status');
    var isTest = row.launchTest === true || row.launch_test === true || row.testOnly === true;
    var isPrivate = row.public === false || row.isPublic === false;
    var label = isTest ? 'Test fixture' : isPrivate ? 'Private' : (row.status || 'active');
    state.appendChild(createElement('strong', 'admin-store-products__status-label', label));
    var details = [];
    if (isTest || isPrivate) {
      if (row.status) details.push(row.status);
      if (isPrivate) details.push('not public');
    }
    if (details.length) state.appendChild(createElement('small', '', details.join(' / ')));
    cell.appendChild(state);
    return cell;
  }

  function applyStoreProductVariantColumnMetadata(element, column) {
    if (!element) return;
    element.dataset.storeVariantColumn = column;
    if (column === 'inventory') element.dataset.storeProductVariantInventoryCell = 'true';
    if (column === 'downloadFileKey') element.dataset.storeProductVariantDownloadCell = 'true';
  }

  function createStoreProductVariantDerivedField(field, value) {
    var output = createElement('output', 'admin-store-products__variant-derived', value || '');
    var hidden = document.createElement('input');
    hidden.type = 'hidden';
    hidden.dataset.storeVariantField = field;
    hidden.dataset.storeVariantDerivedInput = field;
    hidden.value = value || '';
    output.dataset.storeVariantDerivedOutput = field;
    return { output: output, hidden: hidden };
  }

  function updateStoreProductVariantDerivedFields(row, product) {
    if (!row) return;
    var labelInput = $('[data-store-variant-field="label"]', row);
    var label = labelInput ? labelInput.value : '';
    var id = derivedStoreVariantId(label, row.dataset.storeProductVariant || 'variant');
    var sku = derivedStoreVariantSku(product || {}, label, id);
    row.dataset.storeProductVariant = id;
    [['id', id], ['sku', sku]].forEach(function(pair) {
      var output = $('[data-store-variant-derived-output="' + pair[0] + '"]', row);
      var hidden = $('[data-store-variant-derived-input="' + pair[0] + '"]', row);
      if (output) output.textContent = pair[1];
      if (hidden) hidden.value = pair[1];
    });
  }

  function normalizeStoreCouponCode(value) {
    return String(value || '').trim().replace(/\s+/g, '').toUpperCase();
  }

  function formatStoreCouponDiscount(coupon) {
    if (!coupon) return '';
    if (coupon.discountType === 'amount') return moneyFromCents(coupon.amountOffCents || 0) + ' off';
    return String(Number(coupon.percentOff || 0)) + '% off';
  }

  function formatStoreCouponScope(coupon) {
    if (!coupon || coupon.appliesTo !== 'products') return 'Whole cart';
    var ids = Array.isArray(coupon.productIds) ? coupon.productIds : [];
    if (!ids.length) return 'Specific products';
    return ids.length === 1 ? '1 product' : ids.length + ' products';
  }

  function createStoreCouponInputField(labelText, field, control, options) {
    var opts = options || {};
    var wrap = createElement(opts.block ? 'div' : 'label', 'admin-store-coupons__field');
    wrap.dataset.storeCouponFieldWrapper = field;
    if (opts.full) wrap.classList.add('admin-store-coupons__field--full');
    control.dataset.storeCouponField = field;
    if (!control.classList.contains('admin-settings__input')) {
      control.classList.add('admin-settings__input');
    }
    wrap.appendChild(createStoreCouponFieldLabel(labelText, field, control));
    wrap.appendChild(control);
    return wrap;
  }

  function createStoreCouponSelect(options, value) {
    var select = document.createElement('select');
    options.forEach(function(pair) {
      var option = document.createElement('option');
      option.value = pair[0];
      option.textContent = pair[1];
      select.appendChild(option);
    });
    select.value = String(value || options[0][0]);
    return select;
  }

  function createStoreCouponDraft() {
    return {
      id: '',
      code: '',
      description: '',
      status: 'draft',
      discountType: 'percent',
      percentOff: 10,
      amountOffCents: 500,
      appliesTo: 'cart',
      productIds: [],
      isNew: true
    };
  }

  function renderStoreCouponActions(coupon) {
    var actions = createElement('div', 'admin-store-coupons__actions');
    var edit = createElement('button', 'btn btn--secondary btn--small', 'Edit');
    edit.type = 'button';
    edit.dataset.storeCouponEdit = coupon.code || '';
    var deleteButton = createElement('button', 'btn btn--secondary btn--small', 'Delete');
    deleteButton.type = 'button';
    deleteButton.dataset.storeCouponDelete = coupon.code || '';
    actions.appendChild(edit);
    actions.appendChild(deleteButton);
    return actions;
  }

  return {
    createElement, moneyFromCents, storeProductRowImage,
    renderStoreProductIdentityCell, renderStoreProductPriceCell, createStoreProductReadonlyField,
    createStoreProductSeoDescriptionField, slugifyStoreProductValue, derivedStoreVariantId,
    derivedStoreVariantSku, renderStoreProductStatusCell, applyStoreProductVariantColumnMetadata,
    createStoreProductVariantDerivedField, updateStoreProductVariantDerivedFields, normalizeStoreCouponCode,
    formatStoreCouponDiscount, formatStoreCouponScope, createStoreCouponInputField,
    createStoreCouponSelect, createStoreCouponDraft, renderStoreCouponActions
  };
};
