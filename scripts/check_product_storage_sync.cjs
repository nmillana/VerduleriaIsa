const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const base = 'https://catalog.example/storage/v1/object/public/product-images/';
const context = {
    window: { VERDULERIA_CONFIG: { SUPABASE_URL: 'https://catalog.example' }, setTimeout, clearTimeout },
    document: { getElementById: () => ({}), addEventListener() {} },
    URL, URLSearchParams,
};
vm.createContext(context);
vm.runInContext(fs.readFileSync(process.env.VERDULERIA_APP_PATH || path.join(__dirname, '../docs/static/app.js'), 'utf8'), context);
const files = [
    { id: 'a', name: 'Cereza.jpg', updated_at: '2026-11-06T14:25:13Z' },
    { id: 'b', name: 'Cereza.jpeg', updated_at: '2026-12-04T16:24:49Z' },
    { id: 'c', name: 'Repollo morado.jpg', updated_at: '2026-07-30T16:33:28Z' },
    { id: 'd', name: 'Repollo morado Mitad.jpeg', updated_at: '2026-12-04T16:21:44Z' },
    { id: 'e', name: 'Choclo Temporada.jpeg', updated_at: '2026-12-04T16:27:25Z' },
];
const cherry = { id: 168, name: 'Cereza', display_name: 'Cereza', image_url: base + 'Cereza.jpg', estimated_price: 2500, is_active: true, updated_at: '2026-12-04T16:52:00Z' };
const cabbage = { id: 101, name: 'Repollo Morado', display_name: 'Repollo morado Mitad', image_url: base + 'Repollo%20morado.jpg' };
const version = Date.parse('2026-12-04T16:51:08Z').toString(36);
const corn = { id: 173, name: 'Choclo Temporada', display_name: 'Choclo Temporada', image_url: base + `173/catalog-${version}-new.webp` };
assert.match(context.newestStorageProductImage(cherry, files), /Cereza\.jpeg\?v=\d+$/);
assert.match(context.newestStorageProductImage(cabbage, files), /Repollo%20morado%20Mitad\.jpeg\?v=\d+$/);
assert.equal(context.newestStorageProductImage(corn, files), '', 'A newer app upload must stay authoritative');
assert.match(context.newestStorageProductImage(corn, [...files, { id: 'f', name: 'Choclo Temporada.jpeg', updated_at: '2026-12-04T17:30:00Z' }]), /Choclo%20Temporada\.jpeg\?v=/);
assert.equal(context.newestStorageProductImage({ ...cherry, image_url: 'https://photos.example/custom.jpg' }, files), '');
assert.equal(context.newestStorageProductImage({ ...cherry, image_url: base + '168/custom.jpg' }, files), '');
assert.equal(context.newestStorageProductImage({ id: 900, name: 'Postre de cereza', image_url: '' }, files), '', 'No ingredient keyword matching');
assert.ok(context.productImageSrc(cherry).endsWith('/Cereza.jpeg'), 'Clients see the verified replacement even before admin synchronization');
assert.equal(context.productImageSrc({ ...cherry, image_url: cherry.image_url + '?v=1796409000000' }), cherry.image_url + '?v=1796409000000', 'A versioned link set by synchronization must not be replaced by the static legacy repair');
assert.ok(context.productImageSrc(cabbage).endsWith('/Repollo%20morado%20Mitad.jpeg'));
assert.equal(context.productImageSrc(corn), corn.image_url);
const html = context.renderAdminProductsPage([cherry]);
assert.match(html, /data-action="refresh-product-images"/);
assert.ok(!html.includes('name="image_url"'), 'Bulk price saves must not write stale photo links');

(async () => {
    let listCalls = 0;
    const writes = [];
    context.mockClient = {
        storage: { from(bucket) {
            assert.equal(bucket, 'product-images');
            return { async list() { listCalls++; return { data: files, error: null }; } };
        } },
        from(table) {
            assert.equal(table, 'products');
            return { update(patch) {
                assert.deepEqual(Object.keys(patch), ['image_url'], 'Synchronization only changes the image link');
                const conditions = [];
                const query = {
                    eq(column, value) { conditions.push([column, value]); return query; },
                    is(column, value) { conditions.push([column, value]); return query; },
                    async select() {
                        const id = conditions.find(([column]) => column === 'id')[1];
                        writes.push({ id, patch, conditions });
                        return { data: [{ id }], error: null };
                    },
                };
                return query;
            } };
        },
    };
    vm.runInContext(`state.client = mockClient; state.role = 'client';`, context);
    await context.syncStorageProductImages([cherry]);
    assert.equal(listCalls, 0, 'Clients must never list private Storage metadata');
    vm.runInContext(`state.role = 'admin';`, context);
    const products = [{ ...cherry }, { ...cabbage }, { ...corn }];
    await context.syncStorageProductImages(products);
    assert.deepEqual(writes.map(write => write.id).sort((a, b) => a - b), [101, 168]);
    assert.ok(writes.every(write => write.conditions.some(([column]) => column === 'image_url')), 'Concurrent app uploads must be protected by checking the previous image URL');
    assert.equal(products[0].estimated_price, 2500);
    assert.equal(products[0].is_active, true);
    await context.syncStorageProductImages(products);
    assert.equal(listCalls, 1, 'Metadata is loaded once, never once per image');
    assert.equal(writes.length, 2, 'Unchanged links are not rewritten');
    console.log('OK: JPEG replacements, half-cabbage specificity, newer uploads, admin-only listing, exact link updates and no stale bulk writes.');
})().catch(error => { console.error(error); process.exitCode = 1; });
