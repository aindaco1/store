// Use the localized catalog metadata, never a cart, session or variant URL.
(() => {
  const host = document.querySelector('.store-share');
  const url = document.querySelector('link[rel="canonical"]')?.href;
  const title = document.querySelector('meta[property="og:title"]')?.content;
  if (!host || !url || !title || window.top !== window) return;
  window.DustWaveShareBar?.mount(host, { title, url }, {
    image: {
      brand: 'Dust Wave Store', title: title.replace(/ · Dust Wave (?:Shop|Store)$/, ''),
      background: '#f7f7f4', ink: '#252930', layout: 'center',
      src: new URL(url).pathname.includes('/products/') ? document.querySelector('.store-product-card__image')?.src : undefined
    },
    icons: host.dataset.icons,
    labels: JSON.parse(host.dataset.labels)
  });
})();
