// Run with: node scripts/check_product_images.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const context = {
    window: { VERDULERIA_CONFIG: { SUPABASE_URL: 'https://catalog.example' }, setTimeout, clearTimeout },
    document: { getElementById: () => ({}), addEventListener() {} },
    URLSearchParams,
    URL,
};
vm.createContext(context);
vm.runInContext(fs.readFileSync(process.env.VERDULERIA_APP_PATH || path.join(root, 'docs/static/app.js'), 'utf8'), context);

const cases = [
    ['Chirimoya Kg', 'Chirimoya.jpg', 'chirimoya.webp'],
    ['Durazno Plátano Kg', 'Durazno platano.jpg', 'durazno-platano.webp'],
    ['Plátanos Kg', 'Platanos.jpg', 'platanos.webp'],
    ['Sandía x Trozo (Precio x Kg)', 'Sandia por trozo.jpg', 'sandia-por-trozo.webp'],
    ['Mandarinas', 'Mandarinas.jpg', 'mandarinas.webp'],
    ['Melón Tuna', 'Melon Tuna.jpg', 'melon-tuna.webp'],
    ['Uva sin pepa', 'Uvas sin pepa.jpg', 'uvas-sin-pepa.webp'],
    ['Coliflor Unidad', 'Coliflor.jpg', 'coliflor.webp'],
    ['Alcachofa', 'Alcachofa.jpg', 'alcachofa.webp'],
    ['Mermelada 420 grs. Frutilla', '', 'mermelada-de-frutilla.webp'],
    ['Alfajor Frambuesa Manjar', 'Alfajor Frambuesa Manjar.jpg', 'alfajor-frambuesa-manjar.webp'],
    ['Bolsas de basura Municipal 10 Unidades', 'Bolsas de basura municipal.jpg', 'bolsas-de-basura-municipal.webp'],
    ['Mongoliana (Dientes de dragon, Cebollín, Pimentón y Champiñon)', 'Mongoliana.jpg', 'mongoliana.webp'],
    ['Cereza', 'Cereza.jpeg', 'cereza-actual.webp'],
    ['Hinojo', 'Hinojo Unidad.png', 'hinojo-unidad.webp'],
];
for (const [name, storage, local] of cases) {
    const product = { name, category: 'frutas' };
    assert.equal(context.productCatalogStorageImageUrl(product), storage ? `https://catalog.example/storage/v1/object/public/product-images/${encodeURIComponent(storage)}` : '', name);
    assert.equal(context.productLocalImageSrc(product), local ? `./static/product-images/${local}` : '', name);
}

// Sales presentation must not collapse peeled pineapple into the whole fruit.
const peeled = { name: 'Piña Pelada', display_name: 'Piña', presentation: 'Pelada' };
assert.ok(context.productLocalImageSrc(peeled).endsWith('/pina-pelada.webp'));
assert.ok(!context.productImageCandidates(peeled).some(url => /\/(?:Pi%C3%B1a|pina)\./.test(url)));
assert.equal(context.productImageCandidates({ name: 'Producto nuevo' }).length, 1, 'An unknown name must not trigger speculative requests');

// An explicit administrator photo overrides the catalog; failed downloads stay on this product.
const custom = { name: 'Chirimoya Kg', image_url: 'https://photos.example/custom.jpg' };
const candidates = context.productImageCandidates(custom);
assert.equal(candidates[0], custom.image_url);
assert.equal(candidates[1], './static/product-images/chirimoya.webp');
assert.equal(candidates[2], 'https://catalog.example/storage/v1/object/public/product-images/Chirimoya.jpg');
assert.ok(!candidates.some(url => /Pears|Orange|Banana|themealdb/.test(url)));
const image = { dataset: { fallbacks: candidates.slice(1).join('|') }, onerror() {} };
for (const expected of candidates.slice(1)) {
    context.swapProductImageFallback(image);
    assert.equal(image.src, expected);
}
context.swapProductImageFallback(image);
assert.equal(image.onerror, null);
assert.equal(image.src, './static/product-images/image-unavailable.svg');

// Keywords embedded in an unknown product never select an ingredient photo.
for (const category of ['frutas', 'verduras_hortalizas', 'pescados_mariscos']) {
    for (const name of ['Producto nuevo', 'Postre de durazno plátano', 'Mezcla con frutilla y mango']) {
        assert.equal(context.productLocalImageSrc({ name, category }), '');
        assert.equal(context.productFallbackImageSrc({ name, category }), './static/product-images/image-unavailable.svg');
    }
}

const entries = vm.runInContext('Object.entries(PRODUCT_IMAGE_CATALOG)', context);
for (const [alias, entry] of entries) {
    assert.equal(alias, context.productImageSlug(alias), `Alias must be normalized: ${alias}`);
    if (entry.file) {
        assert.ok(fs.existsSync(path.join(root, 'docs/static/product-images', entry.file)), `Missing photo: ${entry.file}`);
    }
}
assert.ok(fs.existsSync(path.join(root, 'docs/static/product-images/image-unavailable.svg')));
async function checkUploadAssociation() {
    context.prepareProductCatalogImage = async () => ({ type: 'image/webp', size: 30 });
    const uploads = [];
    const writes = [];
    let uploadError = null;
    context.mockClient = {
        storage: {
            from(bucket) {
                assert.equal(bucket, 'product-images');
                return {
                    async upload(uploadPath, file, options) {
                        assert.equal(options.upsert, false);
                        assert.equal(options.cacheControl, '31536000');
                        uploads.push({ path: uploadPath, file });
                        return { error: uploadError };
                    },
                };
            },
        },
        from(table) {
            assert.equal(table, 'products');
            return {
                update(payload) {
                    return {
                        eq(column, id) {
                            assert.equal(column, 'id');
                            writes.push({ id, payload });
                            return { select: () => Promise.resolve({ data: [{ id }] }) };
                        },
                    };
                },
                insert(payload) {
                    writes.push({ id: 900, payload });
                    return { select: () => Promise.resolve({ data: [{ id: 900 }] }) };
                },
            };
        },
    };
    vm.runInContext('state.client = mockClient', context);
    const id = await context.saveProduct({ display_name: 'Piña', presentation: 'Pelada', category: 'frutas', estimated_price: 1000, is_active: true });
    assert.equal(id, 900, 'New product id must reach image upload');
    const file = { name: 'foto.jpg', type: 'image/jpeg', size: 100 };
    await context.uploadProductImage(file, { id, display_name: 'Piña' });
    await context.uploadProductImage(file, { id: 901, display_name: 'Piña' });
    assert.equal(uploads.length, 4);
    assert.match(uploads[0].path, /^900\/original-[a-z0-9-]+\.jpg$/);
    assert.match(uploads[1].path, /^900\/catalog-[a-z0-9-]+\.webp$/);
    assert.match(uploads[2].path, /^901\/original-[a-z0-9-]+\.jpg$/);
    assert.match(uploads[3].path, /^901\/catalog-[a-z0-9-]+\.webp$/);
    assert.equal(uploads[0].file, file, 'Backup must retain the original file');
    assert.notEqual(uploads[1].file, file, 'Catalog must use the optimized copy');
    await context.uploadProductImage(file, { id, display_name: 'Piña' });
    assert.notEqual(uploads[1].path, uploads[5].path, 'A replacement photo gets a new cache URL');
    assert.equal(writes[1].id, 900);
    assert.match(writes[1].payload.image_url, /\/900\/catalog-[a-z0-9-]+\.webp$/);
    assert.equal(writes[2].id, 901);
    assert.match(writes[2].payload.image_url, /\/901\/catalog-[a-z0-9-]+\.webp$/);
    const productFormValues = { id: 901, name: 'Piña', display_name: 'Piña', image_file: file };
    context.readProductFormValues = () => ({ ...productFormValues });
    context.renderCurrentRoute = async () => {};
    await context.submitProductsBulkSave({ querySelectorAll: () => [{}] });
    assert.equal(writes.at(-1).id, 901, 'Editing an existing product also persists its uploaded photo');
    assert.match(writes.at(-1).payload.image_url, /\/901\/catalog-/);
    const writesBeforeFailure = writes.length;
    uploadError = new Error('Storage unavailable');
    await assert.rejects(context.uploadProductImage(file, { id, display_name: 'Piña' }), /Storage unavailable/);
    assert.equal(writes.length, writesBeforeFailure, 'Failed uploads must keep the existing image link');
    assert.throws(() => context.validateProductImageFile({name: 'photo.jpg', type: 'text/html', size: 10}), /JPG/);
}

checkUploadAssociation().then(() => {
    console.log(`OK: ${cases.length} product regressions, variants, fallback chain, ${entries.length} catalog aliases and uploads linked to the exact product id.`);
}).catch(error => {
    console.error(error);
    process.exitCode = 1;
});
