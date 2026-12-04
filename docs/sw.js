const PRODUCT_IMAGE_CACHE = 'verduleria-isa-product-images-v20261204-storage-refresh';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
    const cleanup = caches.keys().then((keys) => Promise.all(keys
        .filter((key) => key.startsWith('verduleria-isa-product-images-') && key !== PRODUCT_IMAGE_CACHE)
        .map((key) => caches.delete(key)))).catch(() => {});
    event.waitUntil(Promise.all([cleanup, self.clients.claim()]));
});

self.addEventListener('fetch', (event) => {
    if (event.request.method !== 'GET') {
        return;
    }
    const url = new URL(event.request.url);
    const storageImage = url.hostname === 'keqqojqcnqporvgsaqby.supabase.co'
        && url.pathname.startsWith('/storage/v1/object/public/product-images/');
    const localImage = url.origin === self.location.origin
        && url.pathname.startsWith(new URL('./static/product-images/', self.location).pathname);
    if (!storageImage && !localImage) {
        return;
    }
    const immutable = localImage || /\/\d+\/catalog-[a-z0-9-]+\.(?:webp|png|jpg)$/i.test(url.pathname);
    event.respondWith((async () => {
        let cache;
        let cached;
        try {
            cache = await caches.open(PRODUCT_IMAGE_CACHE);
            cached = await cache.match(event.request);
            if (cached && immutable) {
                return cached;
            }
        } catch {}
        try {
            const response = await fetch(event.request, {
                cache: immutable ? 'default' : 'no-cache',
                ...(storageImage ? { mode: 'cors', credentials: 'omit' } : {}),
            });
            if (response.ok && cache) {
                await cache.put(event.request, response.clone()).catch(() => {});
            }
            return !response.ok && cached ? cached : response;
        } catch (error) {
            if (cached) return cached;
            throw error;
        }
    })());
});
