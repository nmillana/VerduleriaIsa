const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const handlers = {};
const items = new Map();
let networkCalls = 0;
let cacheUnavailable = false;
let networkStatus = 200;
const context = {
    URL,
    self: {
        location: new URL('https://shop.example/VerduleriaIsa/sw.js'),
        addEventListener: (name, handler) => { handlers[name] = handler; },
        skipWaiting() {},
        clients: { claim() {} },
    },
    caches: {
        async open() {
            if (cacheUnavailable) throw new Error('Cache unavailable');
            return {
                async match(request) { return items.get(request.url)?.clone(); },
                async put(request, response) { items.set(request.url, response.clone()); },
            };
        },
    },
    async fetch() {
        networkCalls++;
        return new Response('photo', { status: networkStatus });
    },
};
vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(__dirname, '../docs/sw.js'), 'utf8'), context);

async function request(url, method = 'GET') {
    let intercepted;
    handlers.fetch({ request: new Request(url, { method }), respondWith: promise => { intercepted = promise; } });
    return intercepted;
}

(async () => {
    const imageUrl = 'https://keqqojqcnqporvgsaqby.supabase.co/storage/v1/object/public/product-images/4/catalog-v1.webp';
    assert.equal((await request(imageUrl)).status, 200);
    assert.equal((await request(imageUrl)).status, 200);
    assert.equal(networkCalls, 1, 'The same photo must not download twice');
    await request(imageUrl.replace('catalog-v1', 'catalog-v2'));
    assert.equal(networkCalls, 2, 'A replaced photo uses its new version immediately');
    for (const url of ['https://shop.example/VerduleriaIsa/', 'https://keqqojqcnqporvgsaqby.supabase.co/auth/v1/user', 'https://keqqojqcnqporvgsaqby.supabase.co/rest/v1/products']) {
        assert.equal(await request(url), undefined, 'App, auth and catalog responses must bypass the image cache');
    }
    assert.equal(await request(imageUrl, 'POST'), undefined);
    cacheUnavailable = true;
    assert.equal((await request(imageUrl)).status, 200, 'Storage-restricted browsers still fetch photos');
    cacheUnavailable = false;
    networkStatus = 404;
    const missing = 'https://shop.example/VerduleriaIsa/static/product-images/missing.webp';
    await request(missing);
    assert.ok(!items.has(missing), 'Failed images must not enter the cache');
    console.log('OK: photo cache, new versions, restricted browsers and uncached authentication/catalog.');
})().catch(error => { console.error(error); process.exitCode = 1; });
