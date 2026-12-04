const PRODUCT_IMAGE_CACHE = 'verduleria-isa-product-images-v20261204';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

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
    event.respondWith((async () => {
        let cache;
        try {
            cache = await caches.open(PRODUCT_IMAGE_CACHE);
            const cached = await cache.match(event.request);
            if (cached) {
                return cached;
            }
        } catch {}
        const response = await fetch(event.request);
        if (cache && (response.ok || response.type === 'opaque')) {
            await cache.put(event.request, response.clone()).catch(() => {});
        }
        return response;
    })());
});
