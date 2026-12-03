-- This Is Lagos: show the identity of the player who redeemed each voucher.
-- Run this migration in Supabase SQL Editor after the Admin Portal setup.
-- It is read-only with respect to game/voucher data; it creates an admin-only RPC.

create or replace function public.til_admin_voucher_records()
returns table (
  id uuid,
  code text,
  amount_kobo bigint,
  created_at timestamptz,
  expires_at timestamptz,
  redeemed_by uuid,
  redeemed_at timestamptz,
  player_id text,
  display_name text,
  email text
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if not exists (
    select 1
    from public.til_admin_users a
    where a.user_id = auth.uid()
  ) then
    raise exception 'Administrator access required.';
  end if;

  return query
  select
    v.id,
    v.code,
    v.amount_kobo,
    v.created_at,
    v.expires_at,
    v.redeemed_by,
    v.redeemed_at,
    p.player_id,
    p.display_name,
    u.email::text
  from public.til_wallet_vouchers v
  left join public.profiles p on p.user_id = v.redeemed_by
  left join auth.users u on u.id = v.redeemed_by
  order by v.created_at desc;
end;
$function$;

revoke all on function public.til_admin_voucher_records() from public;
grant execute on function public.til_admin_voucher_records() to authenticated;
