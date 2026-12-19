// Use the localized catalog metadata, never a cart, session or variant URL.
(() => {
  const host = document.querySelector('.store-share');
  const url = document.querySelector('link[rel="canonical"]')?.href;
  const title = document.querySelector('meta[property="og:title"]')?.content;
  if (!host || !url || !title || window.top !== window) return;
  window.DustWaveShareBar?.mount(host, { title, url }, {
    image: { brand: 'Dust Wave Store', background: '#101010', ink: '#ffffff' }, icons: host.dataset.icons,
    labels: JSON.parse(host.dataset.labels)
  });
})();
