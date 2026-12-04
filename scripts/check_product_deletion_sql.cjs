// Install @electric-sql/pglite in a test directory, then point PGLITE_MODULE_PATH at it.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require(process.env.PGLITE_MODULE_PATH || '@electric-sql/pglite');

(async () => {
    const db = new PGlite();
    try {
        await db.exec(`
            create role anon;
            create role authenticated;
            create schema private;
            create function private.is_admin_user() returns boolean language sql stable
                as $$ select coalesce(current_setting('test.is_admin', true), '') = 'on' $$;
            grant usage on schema private to authenticated;
            grant execute on function private.is_admin_user() to authenticated;
            create table products (id bigint primary key, name text not null, is_active boolean not null);
            create table orders (id bigint primary key, estimated_total integer, actual_total integer);
            create table order_items (
                id bigint primary key, order_id bigint references orders(id),
                product_id bigint not null,
                constraint custom_product_history_fk foreign key (product_id) references products(id) on delete restrict,
                product_name text, quantity numeric, estimated_price integer, estimated_total integer,
                actual_price integer, actual_total integer
            );
            insert into products values (1, 'Durazno', true), (2, 'Pera', true), (3, 'Discontinuado', false);
            insert into orders values (10, 4000, 4500), (11, 2000, 2200);
            insert into order_items values
                (20, 10, 1, 'Durazno original', 2, 1000, 2000, 1100, 2200),
                (21, 11, 1, 'Durazno original', 1, 2000, 2000, 2200, 2200),
                (22, 10, 2, 'Pera original', 1, 2000, 2000, 2300, 2300);
            alter table products enable row level security;
            alter table order_items enable row level security;
            grant select on products to anon, authenticated;
            grant update on products to authenticated;
            create policy products_public_select on products for select to anon, authenticated using (is_active);
            create policy products_admin_select on products for select to authenticated using (private.is_admin_user());
            create policy products_admin_update on products for update to authenticated using (private.is_admin_user());
        `);
        const beforeOrders = (await db.query('select * from orders order by id')).rows;
        const beforeItems = (await db.query('select * from order_items order by id')).rows;
        const migration = fs.readFileSync(path.join(__dirname, '../supabase/sql/023_product_deletion.sql'), 'utf8');
        await db.exec(migration);
        await db.exec(migration);
        const fk = (await db.query(`select conname, confdeltype from pg_constraint where conrelid = 'order_items'::regclass and confrelid = 'products'::regclass`)).rows;
        assert.deepEqual(fk, [{ conname: 'custom_product_history_fk', confdeltype: 'n' }]);
        await db.exec(`set role authenticated; set test.is_admin = 'off';`);
        assert.equal((await db.query('select * from products')).rows.length, 2, 'Inactive products stay hidden from clients');
        await assert.rejects(db.query('select delete_catalog_product(1)'), error => error.code === '42501');
        assert.equal((await db.query('delete from products where id = 1 returning id')).rows.length, 0, 'RLS must also deny direct deletion');
        await db.exec('reset role; set role anon;');
        await assert.rejects(db.query('select delete_catalog_product(1)'), error => error.code === '42501');
        await assert.rejects(db.query('delete from products where id = 1'), error => error.code === '42501');
        await db.exec(`reset role; set role authenticated; set test.is_admin = 'on';`);
        assert.equal((await db.query('select * from products')).rows.length, 3, 'Admin retains inactive products');
        assert.equal((await db.query('select delete_catalog_product(3) as id')).rows[0].id, 3);
        assert.equal((await db.query('select delete_catalog_product(1) as id')).rows[0].id, 1, 'Referenced products may be removed from the catalog');
        await assert.rejects(db.query('select delete_catalog_product(1)'), error => error.code === 'P0002');
        await assert.rejects(db.query('select delete_catalog_product(0)'), error => error.code === '22023');
        await db.query('update products set is_active = false where id = 2');
        await db.exec(`set test.is_admin = 'off';`);
        assert.equal((await db.query('select * from products')).rows.length, 0);
        await db.exec('reset role;');
        assert.deepEqual((await db.query('select * from products')).rows, [{ id: 2, name: 'Pera', is_active: false }]);
        assert.deepEqual((await db.query('select * from orders order by id')).rows, beforeOrders, 'Order totals/history must remain intact');
        const afterItems = (await db.query('select * from order_items order by id')).rows;
        assert.deepEqual(afterItems, beforeItems.map(item => ({ ...item, product_id: item.product_id === 1 ? null : item.product_id })), 'Only the deleted product reference may change');
        console.log('OK: PostgreSQL migration twice, actual FK name, admin deletion, anonymous/client denial, active/inactive visibility and preserved order history.');
    } finally {
        await db.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
