const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const context = {
    window: { setTimeout, clearTimeout, confirm: () => true },
    document: { getElementById: () => ({}), addEventListener() {} },
    URLSearchParams,
};
vm.createContext(context);
vm.runInContext(fs.readFileSync(process.env.VERDULERIA_APP_PATH || path.join(__dirname, '../docs/static/app.js'), 'utf8'), context);

(async () => {
    let calls = 0;
    let result = { data: 3, error: null };
    context.mockClient = { rpc(name, args) {
        calls++;
        assert.equal(name, 'delete_catalog_product');
        assert.equal(args.p_product_id, 3);
        return Promise.resolve(result);
    } };
    vm.runInContext(`state.client = mockClient; state.role = 'client';`, context);
    await assert.rejects(context.deleteCatalogProduct(3), /administradoras/);
    assert.equal(calls, 0);
    vm.runInContext(`state.role = 'admin';`, context);
    await assert.rejects(context.deleteCatalogProduct(0), /identificar/);
    assert.equal(calls, 0);

    let removed = false;
    const status = { textContent: '', classList: { toggle() {} } };
    const row = { remove() { removed = true; } };
    const unrelated = { value: 'Un cambio pendiente' };
    const form = { dataset: {}, querySelector: () => status, unrelated };
    const button = { dataset: { productId: '3', productName: 'Producto discontinuado' }, textContent: 'Eliminar', disabled: false, closest: selector => selector === 'form' ? form : row };
    context.window.confirm = () => false;
    await context.confirmCatalogProductDeletion(button);
    assert.equal(calls, 0);
    assert.equal(removed, false);
    context.window.confirm = () => true;
    form.dataset.busy = '1';
    await context.confirmCatalogProductDeletion(button);
    assert.equal(calls, 0, 'Cannot delete while a bulk save is running');
    form.dataset.busy = '';
    result = { data: null, error: { code: 'PGRST202', message: 'RPC missing' } };
    await context.confirmCatalogProductDeletion(button);
    assert.equal(removed, false, 'Missing backend must never look like a successful deletion');
    assert.match(status.textContent, /aún no está habilitada/);
    assert.equal(button.disabled, false);
    result = { data: 999, error: null };
    await context.confirmCatalogProductDeletion(button);
    assert.equal(removed, false);
    result = { data: 3, error: null };
    await context.confirmCatalogProductDeletion(button);
    assert.equal(removed, true);
    assert.equal(form.unrelated.value, 'Un cambio pendiente', 'Other unsaved product edits must survive deletion');
    assert.equal(form.dataset.busy, '');
    assert.match(status.textContent, /pedidos anteriores se conservaron/);
    const selections = context.buildRepeatSelections({ items: [{ product_id: null, quantity: 2, requested_unit: 'kg' }, { product_id: 8, quantity: 1, requested_unit: 'unidad' }] });
    assert.deepEqual(Object.keys(selections), ['8'], 'Repeating an old order must skip permanently deleted products');
    const html = context.renderAdminProductsPage([{ id: 3, name: 'Producto discontinuado', category: 'frutas', is_active: false, estimated_price: 1000 }]);
    assert.match(html, /data-action="delete-catalog-product"/);
    assert.match(html, /value="0" selected>Inactivo/);
    console.log('OK: admin guard, confirmation, busy form, missing backend, exact deletion, retained unsaved edits and historical repeats.');
})().catch(error => { console.error(error); process.exitCode = 1; });
