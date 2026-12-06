-- This Is Lagos: selling a car to another player WITH A PRICE (invoice, buyer approval, confirmation mails)
-- Run ONCE in the Supabase SQL Editor, AFTER vehicle-units-resale-setup.sql. Safe to run again.
--
-- How a sale works:
--   1. The owner enters the buyer's Player ID, the Car ID, the car's start PIN and the agreed amount, then sends the invoice.
--   2. The buyer gets the invoice as a mail and sees it under Account / Profile > My Vehicles > Vehicle invoices,
--      next to his own balance. He taps OK (only possible if his balance is enough) and then confirms again.
--   3. Only then does the transaction happen, in ONE step: the amount moves from the buyer to the seller, the car is
--      registered to the buyer with a new start PIN, and BOTH players receive an automatic confirmation mail.
-- The older "free transfer" function is removed so a car can only change hands through an invoice.

drop function if exists public.til_transfer_vehicle(text, text, text);

create table if not exists public.til_vehicle_sales (
  id uuid primary key default gen_random_uuid(),
  owned_vehicle_id uuid not null references public.til_owned_vehicles(id) on delete cascade,
  unit_id text not null,
  vehicle_name text not null,
  color text,
  seller_user_id uuid not null references auth.users(id) on delete cascade,
  buyer_user_id uuid not null references auth.users(id) on delete cascade,
  amount_ngn bigint not null check (amount_ngn between 1 and 10000000000),
  status text not null default 'pending' check (status in ('pending','completed','declined','cancelled','expired')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '48 hours'),
  decided_at timestamptz,
  check (seller_user_id <> buyer_user_id)
);
create unique index if not exists til_vehicle_sales_one_pending_idx on public.til_vehicle_sales (owned_vehicle_id) where status = 'pending';
create index if not exists til_vehicle_sales_buyer_idx on public.til_vehicle_sales (buyer_user_id, status);
create index if not exists til_vehicle_sales_seller_idx on public.til_vehicle_sales (seller_user_id, status);
alter table public.til_vehicle_sales enable row level security;   -- no policies: players only use the functions below

alter table public.til_vehicle_transfers add column if not exists price_ngn bigint;
alter table public.til_vehicle_transfers add column if not exists sale_id uuid;

create or replace function public.til_ngn(n bigint)
returns text language sql immutable as $$ select '₦' || to_char(n, 'FM999,999,999,999,999'); $$;

-- Checks the car's start PIN (5 wrong tries lock it for 10 minutes). Returns NULL when the PIN is right, otherwise the error.
create or replace function public.til_vehicle_pin_gate(p_owned_id uuid, p_pin text)
returns text language plpgsql security definer set search_path = public as $$
declare v_car public.til_owned_vehicles%rowtype; v_fail integer;
begin
  select * into v_car from public.til_owned_vehicles where id = p_owned_id for update;
  if v_car.pin_locked_until is not null and v_car.pin_locked_until > now() then
    return 'Too many wrong PIN tries. Try again in ' || greatest(1, ceil(extract(epoch from (v_car.pin_locked_until - now())) / 60))::int || ' minute(s).';
  end if;
  if btrim(coalesce(p_pin, '')) is distinct from v_car.start_pin then
    v_fail := v_car.pin_failures + 1;
    update public.til_owned_vehicles
       set pin_failures = case when v_fail >= 5 then 0 else v_fail end,
           pin_locked_until = case when v_fail >= 5 then now() + interval '10 minutes' else pin_locked_until end
     where id = p_owned_id;
    return case when v_fail >= 5 then 'Wrong start PIN. Too many tries: locked for 10 minutes.' else 'Wrong start PIN.' end;
  end if;
  if v_car.pin_failures > 0 then update public.til_owned_vehicles set pin_failures = 0 where id = p_owned_id; end if;
  return null;
end;
$$;
revoke all on function public.til_vehicle_pin_gate(uuid, text) from public;

-- ---------------------------------------------------------------- 1. seller sends the invoice
create or replace function public.til_create_vehicle_sale(p_buyer_player_id text, p_car_id text, p_pin text, p_amount_ngn bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
  v_code text := upper(btrim(coalesce(p_car_id, '')));
  v_bpid text := upper(btrim(coalesce(p_buyer_player_id, '')));
  v_car public.til_owned_vehicles%rowtype;
  v_buyer uuid; v_buyer_pid text; v_seller_pid text; v_err text; v_sale uuid;
begin
  if v_user is null then raise exception 'Please sign in first.'; end if;
  if v_code = '' or v_bpid = '' or btrim(coalesce(p_pin, '')) = '' or p_amount_ngn is null then
    return jsonb_build_object('success', false, 'error', 'Enter the buyer''s Player ID, the Car ID, the start PIN and the agreed amount.');
  end if;
  if p_amount_ngn < 1 or p_amount_ngn > 10000000000 then
    return jsonb_build_object('success', false, 'error', 'The agreed amount must be between ₦1 and ₦10,000,000,000.');
  end if;
  select * into v_car from public.til_owned_vehicles where unit_id = v_code and user_id = v_user for update;
  if not found then return jsonb_build_object('success', false, 'error', 'No car with this Car ID is registered to you.'); end if;
  v_err := public.til_vehicle_pin_gate(v_car.id, p_pin);
  if v_err is not null then return jsonb_build_object('success', false, 'error', v_err); end if;

  select p.user_id, p.player_id::text into v_buyer, v_buyer_pid from public.profiles p where upper(p.player_id::text) = v_bpid;
  if v_buyer is null then return jsonb_build_object('success', false, 'error', 'No player has this Player ID.'); end if;
  if v_buyer = v_user then return jsonb_build_object('success', false, 'error', 'You cannot sell a car to yourself.'); end if;

  update public.til_vehicle_sales set status = 'expired', decided_at = now()
   where owned_vehicle_id = v_car.id and status = 'pending' and expires_at <= now();
  if exists (select 1 from public.til_vehicle_sales s where s.owned_vehicle_id = v_car.id and s.status = 'pending') then
    return jsonb_build_object('success', false, 'error', 'This car already has an invoice waiting. Cancel it first to send a new one.');
  end if;

  insert into public.til_vehicle_sales (owned_vehicle_id, unit_id, vehicle_name, color, seller_user_id, buyer_user_id, amount_ngn)
  values (v_car.id, v_code, v_car.vehicle_name, v_car.color, v_user, v_buyer, p_amount_ngn) returning id into v_sale;
  select p.player_id::text into v_seller_pid from public.profiles p where p.user_id = v_user;

  perform public.til_vehicle_send_mail(v_buyer, 'Invoice: ' || v_car.vehicle_name || ' for ' || public.til_ngn(p_amount_ngn),
    'INVOICE' || E'\n\n' ||
    'Player ' || coalesce(v_seller_pid, 'unknown') || ' wants to sell you a car.' || E'\n\n' ||
    'Car: ' || v_car.vehicle_name || E'\n' ||
    'Car ID: ' || v_code || E'\n' ||
    'Agreed amount: ' || public.til_ngn(p_amount_ngn) || E'\n\n' ||
    'To review it against your balance, open Account / Profile > My Vehicles > Vehicle invoices. Tap OK and then confirm to buy the car, or Decline. ' ||
    'Nothing is paid and no car moves until you accept and confirm. This invoice expires in 48 hours.');
  perform public.til_vehicle_send_mail(v_user, 'Invoice sent for ' || v_car.vehicle_name,
    'Your invoice of ' || public.til_ngn(p_amount_ngn) || ' for the ' || v_car.vehicle_name || ' (Car ID ' || v_code || ') was sent to player ' || v_buyer_pid || '.' || E'\n\n' ||
    'The car stays yours until they accept and confirm. You will get a confirmation mail when the sale is done. You can cancel the invoice under My Vehicles.');

  return jsonb_build_object('success', true, 'sale_id', v_sale, 'car_id', v_code, 'vehicle_name', v_car.vehicle_name,
                            'to_player_id', v_buyer_pid, 'amount_ngn', p_amount_ngn);
end;
$$;

-- ---------------------------------------------------------------- 2. list my open invoices (incoming = I am the buyer)
create or replace function public.til_my_vehicle_invoices()
returns table (sale_id uuid, direction text, vehicle_name text, car_id text, color text, amount_ngn bigint,
               other_player_id text, other_name text, created_at timestamptz, expires_at timestamptz)
language sql stable security definer set search_path = public as $$
  select s.id,
         case when s.buyer_user_id = auth.uid() then 'incoming' else 'outgoing' end,
         s.vehicle_name, s.unit_id, s.color, s.amount_ngn,
         p.player_id::text, p.display_name::text, s.created_at, s.expires_at
  from public.til_vehicle_sales s
  left join public.profiles p on p.user_id = case when s.buyer_user_id = auth.uid() then s.seller_user_id else s.buyer_user_id end
  where s.status = 'pending' and s.expires_at > now() and auth.uid() in (s.buyer_user_id, s.seller_user_id)
  order by s.created_at desc;
$$;

-- ---------------------------------------------------------------- 3. buyer accepts (after OK + confirm in the game)
create or replace function public.til_accept_vehicle_sale(p_sale_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
  v_sale public.til_vehicle_sales%rowtype;
  v_car public.til_owned_vehicles%rowtype;
  v_cost bigint; v_cash bigint;
  v_pin text := lpad((floor(random() * 100000))::int::text, 5, '0');
  v_seller_pid text; v_buyer_pid text;
begin
  if v_user is null then raise exception 'Please sign in first.'; end if;
  select * into v_sale from public.til_vehicle_sales where id = p_sale_id for update;
  if not found or v_sale.buyer_user_id <> v_user then return jsonb_build_object('success', false, 'error', 'Invoice not found.'); end if;
  if v_sale.status <> 'pending' then return jsonb_build_object('success', false, 'error', 'This invoice is no longer open.'); end if;
  if v_sale.expires_at <= now() then
    update public.til_vehicle_sales set status = 'expired', decided_at = now() where id = v_sale.id;
    return jsonb_build_object('success', false, 'error', 'This invoice has expired.');
  end if;
  select * into v_car from public.til_owned_vehicles where id = v_sale.owned_vehicle_id for update;
  if not found or v_car.user_id <> v_sale.seller_user_id then
    update public.til_vehicle_sales set status = 'cancelled', decided_at = now() where id = v_sale.id;
    return jsonb_build_object('success', false, 'error', 'The seller no longer owns this car.');
  end if;

  v_cost := v_sale.amount_ngn * 100;
  perform 1 from public.player_finances f where f.user_id in (v_sale.seller_user_id, v_user) order by f.user_id for update;
  select f.cash_balance_kobo into v_cash from public.player_finances f where f.user_id = v_user;
  if coalesce(v_cash, 0) < v_cost then
    return jsonb_build_object('success', false, 'error', 'You do not have enough balance. The invoice is ' || public.til_ngn(v_sale.amount_ngn) || ' and your balance is ' || public.til_ngn((coalesce(v_cash, 0) / 100)::bigint) || '.');
  end if;
  if not exists (select 1 from public.player_finances f where f.user_id = v_sale.seller_user_id) then
    return jsonb_build_object('success', false, 'error', 'The seller''s account is not ready to receive money yet.');
  end if;

  update public.player_finances set cash_balance_kobo = cash_balance_kobo - v_cost where user_id = v_user;
  update public.player_finances set cash_balance_kobo = cash_balance_kobo + v_cost where user_id = v_sale.seller_user_id;
  update public.til_owned_vehicles set user_id = v_user, start_pin = v_pin, pin_failures = 0, pin_locked_until = null where id = v_car.id;
  update public.til_vehicle_sales set status = 'completed', decided_at = now() where id = v_sale.id;
  insert into public.til_vehicle_transfers (unit_id, from_user, to_user, price_ngn, sale_id)
  values (v_sale.unit_id, v_sale.seller_user_id, v_user, v_sale.amount_ngn, v_sale.id);

  select p.player_id::text into v_seller_pid from public.profiles p where p.user_id = v_sale.seller_user_id;
  select p.player_id::text into v_buyer_pid from public.profiles p where p.user_id = v_user;

  perform public.til_vehicle_send_mail(v_user, 'Purchase confirmed: ' || v_sale.vehicle_name,
    'Your purchase is complete.' || E'\n\n' ||
    'Car: ' || v_sale.vehicle_name || E'\n' || 'Car ID: ' || v_sale.unit_id || E'\n' ||
    'Bought from player: ' || coalesce(v_seller_pid, 'unknown') || E'\n' ||
    'Amount paid: ' || public.til_ngn(v_sale.amount_ngn) || ' (deducted from your balance)' || E'\n\n' ||
    'Here is your car start PIN: ' || v_pin || E'\n\n' ||
    'The car is now under My Vehicles in Account / Profile. Keep your Car ID and PIN safe.');
  perform public.til_vehicle_send_mail(v_sale.seller_user_id, 'Sale confirmed: ' || v_sale.vehicle_name,
    'Your sale is complete.' || E'\n\n' ||
    'Car: ' || v_sale.vehicle_name || E'\n' || 'Car ID: ' || v_sale.unit_id || E'\n' ||
    'Sold to player: ' || coalesce(v_buyer_pid, 'unknown') || E'\n' ||
    'Amount received: ' || public.til_ngn(v_sale.amount_ngn) || ' (added to your balance)' || E'\n\n' ||
    'The car is no longer registered to you.');

  return jsonb_build_object('success', true, 'sale_id', v_sale.id, 'car_id', v_sale.unit_id, 'vehicle_name', v_sale.vehicle_name,
                            'amount_ngn', v_sale.amount_ngn, 'owned_vehicle_id', v_car.id);
end;
$$;

-- ---------------------------------------------------------------- 4. buyer declines / seller cancels
create or replace function public.til_decline_vehicle_sale(p_sale_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_sale public.til_vehicle_sales%rowtype; v_buyer_pid text;
begin
  if auth.uid() is null then raise exception 'Please sign in first.'; end if;
  select * into v_sale from public.til_vehicle_sales where id = p_sale_id and buyer_user_id = auth.uid() and status = 'pending' for update;
  if not found then return jsonb_build_object('success', false, 'error', 'Invoice not found or no longer open.'); end if;
  update public.til_vehicle_sales set status = 'declined', decided_at = now() where id = v_sale.id;
  select p.player_id::text into v_buyer_pid from public.profiles p where p.user_id = v_sale.buyer_user_id;
  perform public.til_vehicle_send_mail(v_sale.seller_user_id, 'Invoice declined: ' || v_sale.vehicle_name,
    'Player ' || coalesce(v_buyer_pid, 'unknown') || ' declined your invoice of ' || public.til_ngn(v_sale.amount_ngn) || ' for the ' || v_sale.vehicle_name || ' (Car ID ' || v_sale.unit_id || '). The car is still yours.');
  return jsonb_build_object('success', true);
end;
$$;

create or replace function public.til_cancel_vehicle_sale(p_sale_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_sale public.til_vehicle_sales%rowtype;
begin
  if auth.uid() is null then raise exception 'Please sign in first.'; end if;
  select * into v_sale from public.til_vehicle_sales where id = p_sale_id and seller_user_id = auth.uid() and status = 'pending' for update;
  if not found then return jsonb_build_object('success', false, 'error', 'Invoice not found or no longer open.'); end if;
  update public.til_vehicle_sales set status = 'cancelled', decided_at = now() where id = v_sale.id;
  perform public.til_vehicle_send_mail(v_sale.buyer_user_id, 'Invoice cancelled: ' || v_sale.vehicle_name,
    'The seller cancelled the invoice of ' || public.til_ngn(v_sale.amount_ngn) || ' for the ' || v_sale.vehicle_name || ' (Car ID ' || v_sale.unit_id || '). Nothing was paid.');
  return jsonb_build_object('success', true);
end;
$$;

-- ---------------------------------------------------------------- permissions
revoke all on function public.til_create_vehicle_sale(text, text, text, bigint) from public;
revoke all on function public.til_my_vehicle_invoices() from public;
revoke all on function public.til_accept_vehicle_sale(uuid) from public;
revoke all on function public.til_decline_vehicle_sale(uuid) from public;
revoke all on function public.til_cancel_vehicle_sale(uuid) from public;
grant execute on function public.til_create_vehicle_sale(text, text, text, bigint) to authenticated;
grant execute on function public.til_my_vehicle_invoices() to authenticated;
grant execute on function public.til_accept_vehicle_sale(uuid) to authenticated;
grant execute on function public.til_decline_vehicle_sale(uuid) to authenticated;
grant execute on function public.til_cancel_vehicle_sale(uuid) to authenticated;
