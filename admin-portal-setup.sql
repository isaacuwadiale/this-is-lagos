-- This Is Lagos: Admin Portal and secure wallet voucher system
-- Run this AFTER vehicle-dealership-setup.sql in the Supabase SQL Editor.

create table if not exists public.til_wallet_vouchers (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  amount_kobo bigint not null check (amount_kobo > 0),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  redeemed_by uuid references auth.users(id) on delete set null,
  redeemed_at timestamptz
);
create unique index if not exists til_wallet_vouchers_code_upper_idx on public.til_wallet_vouchers (upper(code));
create index if not exists til_wallet_vouchers_created_idx on public.til_wallet_vouchers (created_at desc);
create index if not exists til_wallet_vouchers_redeemed_idx on public.til_wallet_vouchers (redeemed_at desc);

create table if not exists public.til_admin_activity_logs (
  id uuid primary key default gen_random_uuid(),
  actor_user_id uuid references auth.users(id) on delete set null,
  actor_email text,
  action text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists til_admin_activity_logs_created_idx on public.til_admin_activity_logs (created_at desc);

alter table public.til_wallet_vouchers enable row level security;
alter table public.til_admin_activity_logs enable row level security;
drop policy if exists "admins manage wallet vouchers" on public.til_wallet_vouchers;
create policy "admins manage wallet vouchers" on public.til_wallet_vouchers
  for all to authenticated
  using (exists(select 1 from public.til_admin_users a where a.user_id = auth.uid()))
  with check (exists(select 1 from public.til_admin_users a where a.user_id = auth.uid()));
drop policy if exists "admins read activity logs" on public.til_admin_activity_logs;
create policy "admins read activity logs" on public.til_admin_activity_logs
  for select to authenticated
  using (exists(select 1 from public.til_admin_users a where a.user_id = auth.uid()));
drop policy if exists "admins add activity logs" on public.til_admin_activity_logs;
create policy "admins add activity logs" on public.til_admin_activity_logs
  for insert to authenticated
  with check (actor_user_id = auth.uid() and exists(select 1 from public.til_admin_users a where a.user_id = auth.uid()));
grant select, insert, delete on public.til_wallet_vouchers to authenticated;
grant select, insert on public.til_admin_activity_logs to authenticated;

-- Dashboard data is returned by a SECURITY DEFINER function so the admin page
-- can show counts without granting players broad access to other players' rows.
create or replace function public.til_admin_dashboard_stats()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_total_accounts bigint := 0;
  v_vehicle_models bigint := 0;
  v_vehicle_stock bigint := 0;
  v_vehicles_sold bigint := 0;
  v_total_vouchers bigint := 0;
  v_vouchers_redeemed bigint := 0;
  v_vouchers_unused bigint := 0;
  v_voucher_value_redeemed_kobo bigint := 0;
  v_vehicle_purchases bigint := 0;
begin
  if not exists(select 1 from public.til_admin_users where user_id = auth.uid()) then
    raise exception 'Administrator access required.';
  end if;
  select count(*) into v_total_accounts from public.profiles;
  select count(*), coalesce(sum(total_stock),0), coalesce(sum(sold_count),0)
    into v_vehicle_models, v_vehicle_stock, v_vehicles_sold from public.til_vehicle_catalog;
  select count(*), count(*) filter(where redeemed_at is not null),
         count(*) filter(where redeemed_at is null and (expires_at is null or expires_at > now())),
         coalesce(sum(amount_kobo) filter(where redeemed_at is not null),0)
    into v_total_vouchers, v_vouchers_redeemed, v_vouchers_unused, v_voucher_value_redeemed_kobo
    from public.til_wallet_vouchers;
  select count(*) into v_vehicle_purchases from public.til_vehicle_purchases;
  return jsonb_build_object(
    'total_accounts',v_total_accounts,
    'vehicle_models',v_vehicle_models,
    'vehicle_stock',v_vehicle_stock,
    'vehicles_sold',v_vehicles_sold,
    'total_vouchers',v_total_vouchers,
    'vouchers_redeemed',v_vouchers_redeemed,
    'vouchers_unused',v_vouchers_unused,
    'voucher_value_redeemed_kobo',v_voucher_value_redeemed_kobo,
    'vehicle_purchases',v_vehicle_purchases
  );
end;
$$;
revoke all on function public.til_admin_dashboard_stats() from public;
grant execute on function public.til_admin_dashboard_stats() to authenticated;

-- Players redeem through this RPC. A row lock guarantees one-time redemption.
-- The wallet is credited to deposited_available_kobo, the balance displayed
-- by the existing Account / Profile wallet card.
create or replace function public.redeem_wallet_voucher(p_voucher_code text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_voucher public.til_wallet_vouchers%rowtype;
  v_amount_ngn numeric;
  v_updated integer;
begin
  if v_user is null then raise exception 'Please sign in before redeeming a voucher.'; end if;
  select * into v_voucher
    from public.til_wallet_vouchers
    where upper(code) = upper(trim(p_voucher_code))
    for update;
  if not found then raise exception 'Voucher code is invalid.'; end if;
  if v_voucher.redeemed_at is not null then raise exception 'This voucher has already been redeemed.'; end if;
  if v_voucher.expires_at is not null and v_voucher.expires_at <= now() then raise exception 'This voucher has expired.'; end if;
  update public.wallet_accounts
    set deposited_available_kobo = coalesce(deposited_available_kobo,0) + v_voucher.amount_kobo
    where user_id = v_user;
  get diagnostics v_updated = row_count;
  if v_updated = 0 then raise exception 'Your wallet account is not ready yet. Please contact game support.'; end if;
  update public.til_wallet_vouchers
    set redeemed_by = v_user, redeemed_at = now()
    where id = v_voucher.id;
  v_amount_ngn := v_voucher.amount_kobo::numeric / 100;
  return jsonb_build_object('success',true,'amount_ngn',v_amount_ngn,
    'message','Voucher redeemed successfully. ' || '₦' || to_char(v_amount_ngn,'FM999,999,999,990.00') || ' has been added to your wallet.');
end;
$$;
revoke all on function public.redeem_wallet_voucher(text) from public;
grant execute on function public.redeem_wallet_voucher(text) to authenticated;

-- Quick verification after running this file:
-- select count(*) from public.til_wallet_vouchers;
-- select public.til_admin_dashboard_stats();
