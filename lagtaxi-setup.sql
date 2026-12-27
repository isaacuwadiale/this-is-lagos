-- This Is Lagos: Phone messaging + LagTaxi booking/payment backend.
-- Run once in the Supabase SQL Editor for the project configured in supabase-config.js.
-- Uses the existing public.profiles and public.wallet_accounts tables.

create table if not exists public.til_phone_messages (
  id uuid primary key default gen_random_uuid(),
  sender_user_id uuid not null references auth.users(id) on delete cascade,
  recipient_user_id uuid not null references auth.users(id) on delete cascade,
  sender_player_id text not null,
  recipient_player_id text not null,
  body text not null check (char_length(body) between 1 and 4000),
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index if not exists til_phone_messages_sender_created on public.til_phone_messages(sender_user_id, created_at desc);
create index if not exists til_phone_messages_recipient_created on public.til_phone_messages(recipient_user_id, created_at desc);
alter table public.til_phone_messages enable row level security;
drop policy if exists "phone messages participants can read" on public.til_phone_messages;
create policy "phone messages participants can read" on public.til_phone_messages for select to authenticated
using (auth.uid() = sender_user_id or auth.uid() = recipient_user_id);
drop policy if exists "phone recipients can mark read" on public.til_phone_messages;
create policy "phone recipients can mark read" on public.til_phone_messages for update to authenticated
using (auth.uid() = recipient_user_id) with check (auth.uid() = recipient_user_id);
grant select, update on public.til_phone_messages to authenticated;

create or replace function public.til_phone_send_message(p_recipient_player_id text, p_body text)
returns uuid language plpgsql security definer set search_path = public, auth as $$
declare v_recipient uuid; v_id uuid; v_sender_player text; v_recipient_player text; v_body text := btrim(coalesce(p_body,''));
begin
  if auth.uid() is null then raise exception 'Sign in to send messages.'; end if;
  if char_length(v_body) < 1 or char_length(v_body) > 4000 then raise exception 'Message must contain 1 to 4000 characters.'; end if;
  select p.player_id::text into v_sender_player from public.profiles p where p.user_id=auth.uid() limit 1;
  select p.user_id, p.player_id::text into v_recipient, v_recipient_player from public.profiles p where upper(p.player_id::text) = upper(btrim(p_recipient_player_id)) limit 1;
  if v_recipient is null then raise exception 'Player ID not found.'; end if;
  if v_recipient = auth.uid() then raise exception 'You cannot send a message to yourself.'; end if;
  insert into public.til_phone_messages(sender_user_id, recipient_user_id, sender_player_id, recipient_player_id, body)
  values(auth.uid(), v_recipient, coalesce(v_sender_player,'UNKNOWN'), coalesce(v_recipient_player,'UNKNOWN'), v_body) returning id into v_id;
  return v_id;
end; $$;
revoke all on function public.til_phone_send_message(text,text) from public;
grant execute on function public.til_phone_send_message(text,text) to authenticated;

create table if not exists public.til_lagtaxi_bookings (
  booking_id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  from_x double precision not null,
  from_z double precision not null,
  to_x double precision not null,
  to_z double precision not null,
  destination_label text not null,
  fare_kobo integer not null default 5000 check (fare_kobo = 5000),
  status text not null default 'paid' check (status in ('paid','dispatched','arrived','passenger','completed','cancelled')),
  created_at timestamptz not null default now(),
  completed_at timestamptz
);
create index if not exists til_lagtaxi_bookings_user_created on public.til_lagtaxi_bookings(user_id, created_at desc);
alter table public.til_lagtaxi_bookings enable row level security;
drop policy if exists "players read own taxi bookings" on public.til_lagtaxi_bookings;
create policy "players read own taxi bookings" on public.til_lagtaxi_bookings for select to authenticated using (auth.uid() = user_id);
grant select on public.til_lagtaxi_bookings to authenticated;

create or replace function public.til_lagtaxi_book(
  p_to_label text, p_to_x double precision, p_to_z double precision,
  p_from_x double precision, p_from_z double precision
) returns table(booking_id uuid, fare_kobo integer)
language plpgsql security definer set search_path = public, auth as $$
declare v_wallet public.wallet_accounts%rowtype; v_earned integer; v_deposited integer; v_id uuid;
begin
  if auth.uid() is null then raise exception 'Sign in before booking a taxi.'; end if;
  if p_to_label is null or char_length(btrim(p_to_label)) = 0 or char_length(p_to_label) > 240 then raise exception 'Choose a valid destination.'; end if;
  if p_to_x is null or p_to_z is null or p_from_x is null or p_from_z is null then raise exception 'Pickup or destination coordinates are missing.'; end if;
  select * into v_wallet from public.wallet_accounts where user_id = auth.uid() for update;
  if not found then raise exception 'Your game wallet is not available.'; end if;
  v_earned := greatest(0, coalesce(v_wallet.earned_available_kobo,0));
  v_deposited := greatest(0, coalesce(v_wallet.deposited_available_kobo,0));
  if v_earned + v_deposited < 5000 then raise exception 'Insufficient wallet balance. LagTaxi costs ₦50.'; end if;
  -- Deduct earned balance first, then deposited balance. The entire transaction is atomic.
  update public.wallet_accounts set
    earned_available_kobo = v_earned - least(v_earned,5000),
    deposited_available_kobo = v_deposited - greatest(0,5000-v_earned)
  where user_id = auth.uid();
  insert into public.til_lagtaxi_bookings(user_id,from_x,from_z,to_x,to_z,destination_label,fare_kobo,status)
  values(auth.uid(),p_from_x,p_from_z,p_to_x,p_to_z,btrim(p_to_label),5000,'paid') returning til_lagtaxi_bookings.booking_id into v_id;
  return query select v_id,5000;
end; $$;
revoke all on function public.til_lagtaxi_book(text,double precision,double precision,double precision,double precision) from public;
grant execute on function public.til_lagtaxi_book(text,double precision,double precision,double precision,double precision) to authenticated;

-- Enable realtime delivery for the phone inbox if the standard publication exists.
do $$ begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime') then
    begin alter publication supabase_realtime add table public.til_phone_messages; exception when duplicate_object then null; when others then null; end;
  end if;
end $$;
