-- This Is Lagos - shared multiplayer world: lending a car to another player.
-- Run once in the Supabase SQL editor (safe to run again).
--
-- Rules implemented here:
--  * A car always stays owned by its owner. Another player may DRIVE it only if they type the owner's 5-digit start PIN.
--  * The PIN is checked on the server (it is never sent to other players' browsers).
--  * 5 wrong PINs lock that player out of that car for 30 seconds.
--  * Only one driver at a time. The driver "lease" is renewed every second while driving and expires after 15 seconds,
--    so a crashed browser never locks a car forever.
--  * While driving, the car's position is saved by the driver (owner or borrower). Live movement between players
--    goes over Realtime broadcast (see multiplayer.js); this table only keeps the last parked position for logins.

alter table public.til_owned_vehicles
  add column if not exists park_x double precision,
  add column if not exists park_z double precision,
  add column if not exists park_yaw double precision,
  add column if not exists park_label text,
  add column if not exists driver_user_id uuid references auth.users(id) on delete set null,
  add column if not exists driver_seen_at timestamptz;

create table if not exists public.til_vehicle_pin_attempts (
  user_id uuid not null references auth.users(id) on delete cascade,
  owned_vehicle_id uuid not null references public.til_owned_vehicles(id) on delete cascade,
  fails int not null default 0,
  locked_until timestamptz,
  primary key (user_id, owned_vehicle_id)
);
alter table public.til_vehicle_pin_attempts enable row level security;   -- no policies: only the functions below touch it

-- ---------------------------------------------------------------------------------------------------------------
-- Claim a car to drive it. Owner: no PIN needed here (the game still asks the owner for the PIN on screen).
-- Anyone else: must send the correct PIN.
-- ---------------------------------------------------------------------------------------------------------------
create or replace function public.til_vehicle_claim(p_owned_id uuid, p_pin text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_car public.til_owned_vehicles%rowtype;
  v_att public.til_vehicle_pin_attempts%rowtype;
  v_active boolean;
begin
  if v_uid is null then return jsonb_build_object('ok', false, 'reason', 'not_signed_in'); end if;
  select * into v_car from public.til_owned_vehicles where id = p_owned_id for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;

  v_active := v_car.driver_user_id is not null and v_car.driver_seen_at is not null
              and v_car.driver_seen_at > now() - interval '15 seconds';
  if v_active and v_car.driver_user_id <> v_uid then
    return jsonb_build_object('ok', false, 'reason', 'in_use');
  end if;

  if v_car.user_id <> v_uid then
    select * into v_att from public.til_vehicle_pin_attempts where user_id = v_uid and owned_vehicle_id = p_owned_id;
    if found and v_att.locked_until is not null and v_att.locked_until > now() then
      return jsonb_build_object('ok', false, 'reason', 'locked',
        'retry_seconds', ceil(extract(epoch from (v_att.locked_until - now())))::int);
    end if;
    if p_pin is null or p_pin !~ '^[0-9]{5}$' or v_car.start_pin is null or p_pin <> v_car.start_pin then
      insert into public.til_vehicle_pin_attempts(user_id, owned_vehicle_id, fails)
        values (v_uid, p_owned_id, 1)
        on conflict (user_id, owned_vehicle_id) do update
          set fails = case when public.til_vehicle_pin_attempts.locked_until is not null
                                and public.til_vehicle_pin_attempts.locked_until <= now() then 1
                           else public.til_vehicle_pin_attempts.fails + 1 end,
              locked_until = null
        returning * into v_att;
      if v_att.fails >= 5 then
        update public.til_vehicle_pin_attempts set fails = 0, locked_until = now() + interval '30 seconds'
          where user_id = v_uid and owned_vehicle_id = p_owned_id;
        return jsonb_build_object('ok', false, 'reason', 'locked', 'retry_seconds', 30);
      end if;
      return jsonb_build_object('ok', false, 'reason', 'wrong_pin', 'attempts_left', 5 - v_att.fails);
    end if;
    delete from public.til_vehicle_pin_attempts where user_id = v_uid and owned_vehicle_id = p_owned_id;
  end if;

  update public.til_owned_vehicles set driver_user_id = v_uid, driver_seen_at = now() where id = p_owned_id;
  return jsonb_build_object('ok', true, 'is_owner', v_car.user_id = v_uid);
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Driver heartbeat + position save (called about once a second while driving, only by the current driver).
-- ---------------------------------------------------------------------------------------------------------------
create or replace function public.til_vehicle_sync(p_owned_id uuid, p_x double precision, p_z double precision,
                                                   p_yaw double precision, p_label text default null)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); n int;
begin
  if v_uid is null then return false; end if;
  update public.til_owned_vehicles
     set park_x = p_x, park_z = p_z, park_yaw = p_yaw, park_label = coalesce(p_label, park_label), driver_seen_at = now()
   where id = p_owned_id and driver_user_id = v_uid;
  get diagnostics n = row_count;
  return n > 0;
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Driver gets out: save the parked position and free the car.
-- ---------------------------------------------------------------------------------------------------------------
create or replace function public.til_vehicle_release(p_owned_id uuid, p_x double precision, p_z double precision,
                                                      p_yaw double precision, p_label text default null)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); n int;
begin
  if v_uid is null then return false; end if;
  update public.til_owned_vehicles
     set park_x = p_x, park_z = p_z, park_yaw = p_yaw, park_label = coalesce(p_label, park_label),
         driver_user_id = null, driver_seen_at = null
   where id = p_owned_id and driver_user_id = v_uid;
  get diagnostics n = row_count;
  return n > 0;
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Every parked / driven car near a point, for ALL owners (never includes the PIN or the owner's private details).
-- ---------------------------------------------------------------------------------------------------------------
create or replace function public.til_world_vehicles_near(p_x double precision, p_z double precision, p_radius double precision default 700)
returns table (id uuid, owner_id uuid, vehicle_name text, color text, catalog_vehicle_id uuid,
               x double precision, z double precision, yaw double precision, driver_id uuid)
language sql stable security definer set search_path = public as $$
  select o.id, o.user_id, o.vehicle_name, o.color, o.catalog_vehicle_id,
         o.park_x, o.park_z, coalesce(o.park_yaw, 0),
         case when o.driver_seen_at > now() - interval '15 seconds' then o.driver_user_id else null end
    from public.til_owned_vehicles o
   where auth.uid() is not null
     and o.park_x is not null and o.park_z is not null
     and abs(o.park_x - p_x) <= least(greatest(p_radius, 50), 1500)
     and abs(o.park_z - p_z) <= least(greatest(p_radius, 50), 1500)
   order by (o.park_x - p_x) ^ 2 + (o.park_z - p_z) ^ 2
   limit 60
$$;

revoke all on function public.til_vehicle_claim(uuid, text) from public;
revoke all on function public.til_vehicle_sync(uuid, double precision, double precision, double precision, text) from public;
revoke all on function public.til_vehicle_release(uuid, double precision, double precision, double precision, text) from public;
revoke all on function public.til_world_vehicles_near(double precision, double precision, double precision) from public;
grant execute on function public.til_vehicle_claim(uuid, text) to authenticated;
grant execute on function public.til_vehicle_sync(uuid, double precision, double precision, double precision, text) to authenticated;
grant execute on function public.til_vehicle_release(uuid, double precision, double precision, double precision, text) to authenticated;
grant execute on function public.til_world_vehicles_near(double precision, double precision, double precision) to authenticated;
