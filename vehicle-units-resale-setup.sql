-- This Is Lagos: unique Car IDs, admin batches with a colour, resale between players, start-PIN change
-- Run ONCE in the Supabase SQL Editor, AFTER vehicle-dealership-setup.sql, mail-notifications-setup.sql and
-- vehicle-pin-performance-setup.sql. Safe to run again.
--
--  * Every single car gets its own Car ID (CAR-000001, CAR-000002 ...). When the admin adds a batch of 20 cars,
--    20 different IDs are created. The ID stays with the car through every sale and appears wherever the car is listed.
--  * The admin chooses a colour for each batch.
--  * An owner can sell/transfer a car to another player (buyer's Player ID + Car ID + start PIN) and can change the
--    start PIN (Car ID + current PIN + new PIN). Both are done from My Vehicles in Account / Profile.

create sequence if not exists public.til_vehicle_unit_seq start 1;

create or replace function public.til_vehicle_unit_code(n bigint)
returns text language sql immutable as $$
  select 'CAR-' || case when n < 1000000 then lpad(n::text, 6, '0') else n::text end;
$$;

create table if not exists public.til_vehicle_batches (
  id uuid primary key default gen_random_uuid(),
  catalog_vehicle_id uuid references public.til_vehicle_catalog(id) on delete cascade,
  quantity integer not null check (quantity between 1 and 500),
  color text not null check (color ~ '^#[0-9a-fA-F]{6}$'),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.til_vehicle_units (
  unit_id text primary key,
  catalog_vehicle_id uuid references public.til_vehicle_catalog(id) on delete set null,
  batch_id uuid references public.til_vehicle_batches(id) on delete set null,
  color text not null default '#234f83' check (color ~ '^#[0-9a-fA-F]{6}$'),
  status text not null default 'in_stock' check (status in ('in_stock','sold')),
  created_at timestamptz not null default now()
);
create index if not exists til_vehicle_units_stock_idx on public.til_vehicle_units (catalog_vehicle_id, status);

create table if not exists public.til_vehicle_transfers (
  id uuid primary key default gen_random_uuid(),
  unit_id text not null,
  from_user uuid references auth.users(id) on delete set null,
  to_user uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

alter table public.til_vehicle_batches enable row level security;
alter table public.til_vehicle_units enable row level security;
alter table public.til_vehicle_transfers enable row level security;   -- no policies: only the functions below touch them

alter table public.til_vehicle_catalog add column if not exists display_color text;
alter table public.til_owned_vehicles
  add column if not exists unit_id text,
  add column if not exists color text,
  add column if not exists pin_failures integer not null default 0,
  add column if not exists pin_locked_until timestamptz;
create unique index if not exists til_owned_vehicles_unit_idx on public.til_owned_vehicles (unit_id) where unit_id is not null;

-- ---------------------------------------------------------------- backfill existing data
do $$
declare r record; v_code text; n integer;
begin
  -- every car players already own gets a Car ID
  for r in select o.id, o.catalog_vehicle_id from public.til_owned_vehicles o where o.unit_id is null order by o.purchased_at nulls first loop
    v_code := public.til_vehicle_unit_code(nextval('public.til_vehicle_unit_seq'));
    insert into public.til_vehicle_units (unit_id, catalog_vehicle_id, color, status)
      values (v_code, r.catalog_vehicle_id, '#234f83', 'sold');
    update public.til_owned_vehicles set unit_id = v_code, color = coalesce(color, '#234f83') where id = r.id;
  end loop;
  -- every car still on sale gets a Car ID
  for r in select c.id, c.display_color,
                  greatest(0, c.total_stock - c.sold_count)
                  - (select count(*) from public.til_vehicle_units u where u.catalog_vehicle_id = c.id and u.status = 'in_stock') as need
           from public.til_vehicle_catalog c loop
    for n in 1..greatest(0, r.need) loop
      insert into public.til_vehicle_units (unit_id, catalog_vehicle_id, color, status)
        values (public.til_vehicle_unit_code(nextval('public.til_vehicle_unit_seq')), r.id,
                case when r.display_color ~ '^#[0-9a-fA-F]{6}$' then r.display_color else '#234f83' end, 'in_stock');
    end loop;
  end loop;
end $$;

-- ---------------------------------------------------------------- helpers
create or replace function public.til_vehicle_require_admin()
returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.til_admin_users a where a.user_id = auth.uid()) then
    raise exception 'Administrator access required.';
  end if;
end;
$$;
revoke all on function public.til_vehicle_require_admin() from public;

create or replace function public.til_vehicle_send_mail(p_user uuid, p_subject text, p_body text)
returns void language plpgsql security definer set search_path = public as $$
declare v_msg uuid;
begin
  insert into public.til_messages (kind, subject, body, audience, sent_by, recipient_count)
  values ('mail', p_subject, p_body, 'player', null, 1) returning id into v_msg;
  insert into public.til_message_recipients (message_id, user_id) values (v_msg, p_user);
exception when others then null;   -- never let a mail problem block a purchase or transfer
end;
$$;
revoke all on function public.til_vehicle_send_mail(uuid, text, text) from public;

-- ---------------------------------------------------------------- admin: add a batch of cars
create or replace function public.til_admin_add_vehicle_batch(p_catalog_id uuid, p_quantity integer, p_color text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_batch uuid; v_first text; v_last text; v_had boolean;
begin
  perform public.til_vehicle_require_admin();
  if p_quantity is null or p_quantity < 1 or p_quantity > 500 then raise exception 'A batch must have between 1 and 500 cars.'; end if;
  if p_color is null or p_color !~ '^#[0-9a-fA-F]{6}$' then raise exception 'Choose a valid colour for the batch.'; end if;
  perform 1 from public.til_vehicle_catalog c where c.id = p_catalog_id for update;
  if not found then raise exception 'Vehicle model not found.'; end if;

  select exists (select 1 from public.til_vehicle_units u where u.catalog_vehicle_id = p_catalog_id and u.status = 'in_stock') into v_had;
  insert into public.til_vehicle_batches (catalog_vehicle_id, quantity, color, created_by)
    values (p_catalog_id, p_quantity, lower(p_color), auth.uid()) returning id into v_batch;
  insert into public.til_vehicle_units (unit_id, catalog_vehicle_id, batch_id, color)
    select public.til_vehicle_unit_code(nextval('public.til_vehicle_unit_seq')), p_catalog_id, v_batch, lower(p_color)
    from generate_series(1, p_quantity);
  update public.til_vehicle_catalog c
     set total_stock = c.total_stock + p_quantity,
         display_color = case when v_had and c.display_color is not null then c.display_color else lower(p_color) end,   -- the showroom shows the colour of the next car to be sold
         updated_at = now()
   where c.id = p_catalog_id;
  select min(u.unit_id), max(u.unit_id) into v_first, v_last from public.til_vehicle_units u where u.batch_id = v_batch;

  insert into public.til_admin_activity_logs (actor_user_id, actor_email, action, details)
  values (auth.uid(), (select u.email::text from auth.users u where u.id = auth.uid()), 'vehicle_batch_created',
          jsonb_build_object('catalog_vehicle_id', p_catalog_id, 'quantity', p_quantity, 'color', lower(p_color), 'first_id', v_first, 'last_id', v_last));
  return jsonb_build_object('success', true, 'batch_id', v_batch, 'quantity', p_quantity, 'first_id', v_first, 'last_id', v_last);
end;
$$;

-- admin: every car of a model with its Car ID, colour, status and current owner
create or replace function public.til_admin_vehicle_units(p_catalog_id uuid)
returns table (unit_id text, color text, status text, batch_created_at timestamptz, owner_player_id text, owner_name text, owned_since timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.til_vehicle_require_admin();
  return query
  select u.unit_id, u.color, u.status, b.created_at, p.player_id::text, p.display_name::text, o.purchased_at
  from public.til_vehicle_units u
  left join public.til_vehicle_batches b on b.id = u.batch_id
  left join public.til_owned_vehicles o on o.unit_id = u.unit_id
  left join public.profiles p on p.user_id = o.user_id
  where u.catalog_vehicle_id = p_catalog_id
  order by u.unit_id
  limit 2000;
end;
$$;

-- ---------------------------------------------------------------- purchase (now hands over one specific Car ID)
create or replace function public.til_purchase_vehicle(p_vehicle_id uuid, p_dealer_name text default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
  v_vehicle public.til_vehicle_catalog%rowtype;
  v_cash bigint;
  v_owned public.til_owned_vehicles%rowtype;
  v_cost bigint;
  v_pin text := lpad((floor(random() * 100000))::int::text, 5, '0');
  v_garage text := 'Grand Garage';
  v_unit text;
  v_color text;
begin
  if v_user is null then raise exception 'Please sign in before purchasing a vehicle.'; end if;
  select * into v_vehicle from public.til_vehicle_catalog where id = p_vehicle_id for update;
  if not found or not v_vehicle.active then raise exception 'This vehicle is not available for sale.'; end if;
  if v_vehicle.total_stock <= v_vehicle.sold_count then raise exception 'This vehicle is sold out.'; end if;

  select u.unit_id, u.color into v_unit, v_color from public.til_vehicle_units u
   where u.catalog_vehicle_id = p_vehicle_id and u.status = 'in_stock' order by u.unit_id limit 1 for update skip locked;
  if v_unit is null then raise exception 'This vehicle is sold out.'; end if;

  v_cost := v_vehicle.price_ngn * 100;
  select cash_balance_kobo into v_cash from public.player_finances where user_id = v_user for update;
  if not found then raise exception 'Your game cash account is not ready yet.'; end if;
  if coalesce(v_cash, 0) < v_cost then raise exception 'You do not have enough game cash for this vehicle.'; end if;

  update public.player_finances set cash_balance_kobo = cash_balance_kobo - v_cost where user_id = v_user;
  update public.til_vehicle_catalog set sold_count = sold_count + 1, updated_at = now() where id = p_vehicle_id;
  update public.til_vehicle_units set status = 'sold' where unit_id = v_unit;
  update public.til_vehicle_catalog c set display_color = coalesce((select u.color from public.til_vehicle_units u where u.catalog_vehicle_id = p_vehicle_id and u.status = 'in_stock' order by u.unit_id limit 1), c.display_color) where c.id = p_vehicle_id;
  insert into public.til_owned_vehicles (user_id, catalog_vehicle_id, vehicle_name, vehicle_type, purchase_price_ngn, start_pin, unit_id, color)
    values (v_user, v_vehicle.id, v_vehicle.name, v_vehicle.vehicle_type, v_vehicle.price_ngn, v_pin, v_unit, v_color) returning * into v_owned;
  insert into public.til_vehicle_purchases (user_id, owned_vehicle_id, catalog_vehicle_id, price_ngn)
    values (v_user, v_owned.id, v_vehicle.id, v_vehicle.price_ngn);

  if p_dealer_name ~ '^Grand Garage [0-9]{1,2}$' then
    v_garage := 'Grand Garage ' || (substring(p_dealer_name from '[0-9]+$'))::int::text;
  end if;

  perform public.til_vehicle_send_mail(v_user, 'Thank you for purchasing the ' || v_vehicle.name,
    'Thank you for purchasing the ' || v_vehicle.name || '.' || E'\n\n' ||
    'Thank you for your patronage from ' || v_garage || '. We hope to see you next time.' || E'\n\n' ||
    'Car ID: ' || v_unit || E'\n' ||
    'Here is your car start PIN: ' || v_pin || E'\n\n' ||
    'Get in your car and enter this PIN to start the engine. Keep your Car ID and PIN safe: you need both to sell the car or change the PIN.');

  return jsonb_build_object('success', true, 'owned_vehicle_id', v_owned.id, 'vehicle_name', v_vehicle.name,
    'remaining_stock', v_vehicle.total_stock - v_vehicle.sold_count - 1, 'price_ngn', v_vehicle.price_ngn,
    'start_pin', v_pin, 'catalog_vehicle_id', v_vehicle.id, 'car_id', v_unit, 'color', v_color);
end;
$$;
revoke all on function public.til_purchase_vehicle(uuid, text) from public;
grant execute on function public.til_purchase_vehicle(uuid, text) to authenticated;

-- ---------------------------------------------------------------- owner: sell / transfer a car
-- The owner gives the buyer's Player ID, the Car ID and the car's start PIN. The car moves to the buyer's vehicles and
-- the buyer receives a NEW start PIN by mail (so the old owner can no longer start it).
create or replace function public.til_transfer_vehicle(p_buyer_player_id text, p_car_id text, p_pin text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
  v_code text := upper(btrim(coalesce(p_car_id, '')));
  v_bpid text := upper(btrim(coalesce(p_buyer_player_id, '')));
  v_car public.til_owned_vehicles%rowtype;
  v_buyer uuid; v_buyer_pid text;
  v_new_pin text := lpad((floor(random() * 100000))::int::text, 5, '0');
  v_failures integer;
begin
  if v_user is null then raise exception 'Please sign in first.'; end if;
  if v_code = '' or v_bpid = '' or btrim(coalesce(p_pin, '')) = '' then
    return jsonb_build_object('success', false, 'error', 'Enter the buyer''s Player ID, the Car ID and the start PIN.');
  end if;
  select * into v_car from public.til_owned_vehicles where unit_id = v_code and user_id = v_user for update;
  if not found then return jsonb_build_object('success', false, 'error', 'No car with this Car ID is registered to you.'); end if;
  if v_car.pin_locked_until is not null and v_car.pin_locked_until > now() then
    return jsonb_build_object('success', false, 'error', 'Too many wrong PIN tries. Try again in ' || greatest(1, ceil(extract(epoch from (v_car.pin_locked_until - now())) / 60))::int || ' minute(s).');
  end if;
  if btrim(p_pin) is distinct from v_car.start_pin then
    v_failures := v_car.pin_failures + 1;
    update public.til_owned_vehicles set pin_failures = case when v_failures >= 5 then 0 else v_failures end,
           pin_locked_until = case when v_failures >= 5 then now() + interval '10 minutes' else pin_locked_until end where id = v_car.id;
    return jsonb_build_object('success', false, 'error', case when v_failures >= 5 then 'Wrong start PIN. Too many tries: locked for 10 minutes.' else 'Wrong start PIN.' end);
  end if;
  select p.user_id, p.player_id::text into v_buyer, v_buyer_pid from public.profiles p where upper(p.player_id::text) = v_bpid;
  if v_buyer is null then return jsonb_build_object('success', false, 'error', 'No player has this Player ID.'); end if;
  if v_buyer = v_user then return jsonb_build_object('success', false, 'error', 'You cannot transfer a car to yourself.'); end if;

  update public.til_owned_vehicles set user_id = v_buyer, start_pin = v_new_pin, pin_failures = 0, pin_locked_until = null where id = v_car.id;
  insert into public.til_vehicle_transfers (unit_id, from_user, to_user) values (v_code, v_user, v_buyer);

  perform public.til_vehicle_send_mail(v_buyer, 'A ' || v_car.vehicle_name || ' is now registered to you',
    'The ' || v_car.vehicle_name || ' (Car ID ' || v_code || ') has been registered to you.' || E'\n\n' ||
    'Here is your car start PIN: ' || v_new_pin || E'\n\n' ||
    'Find it under My Vehicles in your Account / Profile, then get in and enter the PIN to start the engine.');
  perform public.til_vehicle_send_mail(v_user, 'You transferred the ' || v_car.vehicle_name,
    'The ' || v_car.vehicle_name || ' (Car ID ' || v_code || ') is no longer registered to you. It now belongs to player ' || v_buyer_pid || '.');

  return jsonb_build_object('success', true, 'car_id', v_code, 'vehicle_name', v_car.vehicle_name, 'owned_vehicle_id', v_car.id, 'to_player_id', v_buyer_pid);
end;
$$;

-- ---------------------------------------------------------------- owner: change the start PIN
create or replace function public.til_change_vehicle_pin(p_car_id text, p_current_pin text, p_new_pin text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
  v_code text := upper(btrim(coalesce(p_car_id, '')));
  v_car public.til_owned_vehicles%rowtype;
  v_failures integer;
begin
  if v_user is null then raise exception 'Please sign in first.'; end if;
  if v_code = '' or btrim(coalesce(p_current_pin, '')) = '' then
    return jsonb_build_object('success', false, 'error', 'Enter the Car ID and the current start PIN.');
  end if;
  if btrim(coalesce(p_new_pin, '')) !~ '^[0-9]{5}$' then
    return jsonb_build_object('success', false, 'error', 'The new PIN must be exactly 5 digits.');
  end if;
  select * into v_car from public.til_owned_vehicles where unit_id = v_code and user_id = v_user for update;
  if not found then return jsonb_build_object('success', false, 'error', 'No car with this Car ID is registered to you.'); end if;
  if v_car.pin_locked_until is not null and v_car.pin_locked_until > now() then
    return jsonb_build_object('success', false, 'error', 'Too many wrong PIN tries. Try again in ' || greatest(1, ceil(extract(epoch from (v_car.pin_locked_until - now())) / 60))::int || ' minute(s).');
  end if;
  if btrim(p_current_pin) is distinct from v_car.start_pin then
    v_failures := v_car.pin_failures + 1;
    update public.til_owned_vehicles set pin_failures = case when v_failures >= 5 then 0 else v_failures end,
           pin_locked_until = case when v_failures >= 5 then now() + interval '10 minutes' else pin_locked_until end where id = v_car.id;
    return jsonb_build_object('success', false, 'error', case when v_failures >= 5 then 'Wrong current PIN. Too many tries: locked for 10 minutes.' else 'The current start PIN is wrong.' end);
  end if;

  update public.til_owned_vehicles set start_pin = btrim(p_new_pin), pin_failures = 0, pin_locked_until = null where id = v_car.id;
  perform public.til_vehicle_send_mail(v_user, 'Start PIN changed for ' || v_car.vehicle_name,
    'The start PIN of your ' || v_car.vehicle_name || ' (Car ID ' || v_code || ') was changed. If this was not you, change it again under My Vehicles.');
  return jsonb_build_object('success', true, 'car_id', v_code, 'owned_vehicle_id', v_car.id, 'start_pin', btrim(p_new_pin));
end;
$$;

-- ---------------------------------------------------------------- permissions
revoke all on function public.til_admin_add_vehicle_batch(uuid, integer, text) from public;
revoke all on function public.til_admin_vehicle_units(uuid) from public;
revoke all on function public.til_transfer_vehicle(text, text, text) from public;
revoke all on function public.til_change_vehicle_pin(text, text, text) from public;
grant execute on function public.til_admin_add_vehicle_batch(uuid, integer, text) to authenticated;
grant execute on function public.til_admin_vehicle_units(uuid) to authenticated;
grant execute on function public.til_transfer_vehicle(text, text, text) to authenticated;
grant execute on function public.til_change_vehicle_pin(text, text, text) to authenticated;
