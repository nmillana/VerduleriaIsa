-- Permanent catalog deletion by approved administrators.
-- Active: visible to clients. Inactive: kept in products, hidden from clients.
-- Deleting a product preserves every order line and its saved name/prices/totals.
begin;

alter table public.order_items
    alter column product_id drop not null;

-- Use the actual foreign-key name, including projects where it was renamed.
do $$
declare
    product_column smallint;
    product_fk record;
    found_fk boolean := false;
begin
    select attnum into strict product_column
    from pg_attribute
    where attrelid = 'public.order_items'::regclass
      and attname = 'product_id'
      and not attisdropped;

    for product_fk in
        select conname, confdeltype
        from pg_constraint
        where contype = 'f'
          and conrelid = 'public.order_items'::regclass
          and confrelid = 'public.products'::regclass
          and conkey = array[product_column]::smallint[]
    loop
        found_fk := true;
        if product_fk.confdeltype <> 'n' then
            execute format('alter table public.order_items drop constraint %I', product_fk.conname);
            execute format(
                'alter table public.order_items add constraint %I foreign key (product_id) references public.products(id) on delete set null',
                product_fk.conname
            );
        end if;
    end loop;

    if not found_fk then
        alter table public.order_items
            add constraint order_items_product_id_fkey
            foreign key (product_id) references public.products(id) on delete set null;
    end if;
end;
$$;

alter table public.products enable row level security;
revoke delete on public.products from public, anon;
grant delete on public.products to authenticated;

drop policy if exists products_admin_delete on public.products;
create policy products_admin_delete
on public.products
for delete
to authenticated
using ((select private.is_admin_user()));

create or replace function public.delete_catalog_product(p_product_id bigint)
returns bigint
language plpgsql
security invoker
set search_path = ''
as $$
declare
    deleted_id bigint;
begin
    if not coalesce((select private.is_admin_user()), false) then
        raise exception 'Solo las administradoras pueden eliminar productos.' using errcode = '42501';
    end if;
    if p_product_id is null or p_product_id <= 0 then
        raise exception 'Producto inválido.' using errcode = '22023';
    end if;

    delete from public.products
    where id = p_product_id
    returning id into deleted_id;

    if deleted_id is null then
        raise exception 'El producto ya no existe o no tienes permiso para eliminarlo.' using errcode = 'P0002';
    end if;
    return deleted_id;
end;
$$;

revoke all on function public.delete_catalog_product(bigint) from public, anon;
grant execute on function public.delete_catalog_product(bigint) to authenticated;

comment on column public.order_items.product_id
is 'Catalog product; null for manual lines or a deleted product. Historical name, quantity, prices and totals are retained.';

comment on function public.delete_catalog_product(bigint)
is 'Approved administrators can permanently delete a catalog product without deleting its historical order lines.';

commit;
