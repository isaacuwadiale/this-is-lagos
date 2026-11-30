-- This Is Lagos: shared Grand Garage inventory and secure vehicle purchases
-- Run in Supabase SQL Editor. Then add your administrator UUID using the INSERT below.

create table if not exists public.til_admin_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.til_vehicle_catalog (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  vehicle_type text not null default 'Car',
  price_ngn bigint not null check (price_ngn >= 0),
  top_speed integer not null default 160,
  acceleration numeric(5,2) not null default 12,
  handling integer not null default 55 check (handling between 0 and 100),
  braking integer not null default 50 check (braking between 0 and 100),
  power_hp integer not null default 110,
  total_stock integer not null default 0 check (total_stock >= 0),
  sold_count integer not null default 0 check (sold_count >= 0 and sold_count <= total_stock),
  active boolean not null default true,
  model_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.til_owned_vehicles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  catalog_vehicle_id uuid not null references public.til_vehicle_catalog(id),
  vehicle_name text not null,
  vehicle_type text not null,
  purchase_price_ngn bigint not null,
  purchased_at timestamptz not null default now(),
  status text not null default 'owned',
  created_at timestamptz not null default now()
);

create table if not exists public.til_vehicle_purchases (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  owned_vehicle_id uuid not null references public.til_owned_vehicles(id),
  catalog_vehicle_id uuid not null references public.til_vehicle_catalog(id),
  price_ngn bigint not null,
  purchased_at timestamptz not null default now()
);

alter table public.til_admin_users enable row level security;
alter table public.til_vehicle_catalog enable row level security;
alter table public.til_owned_vehicles enable row level security;
alter table public.til_vehicle_purchases enable row level security;

drop policy if exists "admins can read own admin status" on public.til_admin_users;
create policy "admins can read own admin status" on public.til_admin_users
  for select to authenticated using (user_id = auth.uid());

drop policy if exists "players can read active vehicle catalogue" on public.til_vehicle_catalog;
create policy "players can read active vehicle catalogue" on public.til_vehicle_catalog
  for select to authenticated using (active = true and total_stock > sold_count);

drop policy if exists "admins manage vehicle catalogue" on public.til_vehicle_catalog;
create policy "admins manage vehicle catalogue" on public.til_vehicle_catalog
  for all to authenticated using (exists(select 1 from public.til_admin_users a where a.user_id = auth.uid()))
  with check (exists(select 1 from public.til_admin_users a where a.user_id = auth.uid()));

drop policy if exists "players read own vehicles" on public.til_owned_vehicles;
create policy "players read own vehicles" on public.til_owned_vehicles
  for select to authenticated using (user_id = auth.uid());
drop policy if exists "players read own purchases" on public.til_vehicle_purchases;
create policy "players read own purchases" on public.til_vehicle_purchases
  for select to authenticated using (user_id = auth.uid());

-- A purchase is one database transaction. Row locks prevent two players buying the final unit.
-- Existing player_finances.cash_balance_kobo is the in-game cash balance used by the account screen.
create or replace function public.til_purchase_vehicle(p_vehicle_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_vehicle public.til_vehicle_catalog%rowtype;
  v_cash bigint;
  v_owned public.til_owned_vehicles%rowtype;
  v_cost bigint;
begin
  if v_user is null then raise exception 'Please sign in before purchasing a vehicle.'; end if;
  select * into v_vehicle from public.til_vehicle_catalog where id = p_vehicle_id for update;
  if not found or not v_vehicle.active then raise exception 'This vehicle is not available for sale.'; end if;
  if v_vehicle.total_stock <= v_vehicle.sold_count then raise exception 'This vehicle is sold out.'; end if;
  v_cost := v_vehicle.price_ngn * 100;
  select cash_balance_kobo into v_cash from public.player_finances where user_id = v_user for update;
  if not found then raise exception 'Your game cash account is not ready yet.'; end if;
  if coalesce(v_cash, 0) < v_cost then raise exception 'You do not have enough game cash for this vehicle.'; end if;
  update public.player_finances set cash_balance_kobo = cash_balance_kobo - v_cost where user_id = v_user;
  update public.til_vehicle_catalog set sold_count = sold_count + 1, updated_at = now() where id = p_vehicle_id;
  insert into public.til_owned_vehicles(user_id, catalog_vehicle_id, vehicle_name, vehicle_type, purchase_price_ngn)
    values(v_user, v_vehicle.id, v_vehicle.name, v_vehicle.vehicle_type, v_vehicle.price_ngn) returning * into v_owned;
  insert into public.til_vehicle_purchases(user_id, owned_vehicle_id, catalog_vehicle_id, price_ngn)
    values(v_user, v_owned.id, v_vehicle.id, v_vehicle.price_ngn);
  return jsonb_build_object('success', true, 'owned_vehicle_id', v_owned.id, 'vehicle_name', v_vehicle.name,
    'remaining_stock', v_vehicle.total_stock - v_vehicle.sold_count - 1, 'price_ngn', v_vehicle.price_ngn);
end;
$$;
revoke all on function public.til_purchase_vehicle(uuid) from public;
grant execute on function public.til_purchase_vehicle(uuid) to authenticated;

-- Add the UUID of your signed-in admin account after creating/signing into that account:
-- insert into public.til_admin_users(user_id) values ('YOUR-AUTH-USER-UUID');
-- To find the administrator UUID after creating the account, run:
-- select id, email from auth.users order by created_at desc;

grant select on public.til_admin_users to authenticated;
grant select, insert, update, delete on public.til_vehicle_catalog to authenticated;
grant select on public.til_owned_vehicles to authenticated;
grant select on public.til_vehicle_purchases to authenticated;
