-- This Is Lagos: in-game Mail & Notifications
-- Run in the Supabase SQL Editor AFTER admin-portal-setup.sql (needs til_admin_users and
-- til_admin_activity_logs). Safe to run more than once. It only ADDS new tables/functions.
--
-- Two message kinds:
--   mail          -> has a subject + body, shown in the player's Mail box
--   notification  -> message only, shown in the player's Notifications list
-- Audience: one player, selected players, an admin-made group, or all players.
-- Each recipient gets their own row (read / deleted state is per player).
-- Players never get direct table access; they use the til_my_* functions below.

create table if not exists public.til_messages (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('mail','notification')),
  subject text,
  body text not null check (char_length(btrim(body)) between 1 and 5000),
  audience text not null check (audience in ('all','player','players','group')),
  group_id uuid,
  group_name text,
  sent_by uuid references auth.users(id) on delete set null,
  recipient_count integer not null default 0,
  created_at timestamptz not null default now(),
  constraint til_messages_mail_subject_chk
    check (kind <> 'mail' or char_length(btrim(coalesce(subject,''))) between 1 and 150)
);
create index if not exists til_messages_created_idx on public.til_messages (created_at desc);

create table if not exists public.til_message_recipients (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.til_messages(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  read_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  unique (message_id, user_id)
);
create index if not exists til_msg_recipients_user_idx
  on public.til_message_recipients (user_id, created_at desc) where deleted_at is null;
create index if not exists til_msg_recipients_unread_idx
  on public.til_message_recipients (user_id) where read_at is null and deleted_at is null;

create table if not exists public.til_player_groups (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index if not exists til_player_groups_name_idx on public.til_player_groups (lower(name));

create table if not exists public.til_player_group_members (
  group_id uuid not null references public.til_player_groups(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  primary key (group_id, user_id)
);
create index if not exists til_player_group_members_user_idx on public.til_player_group_members (user_id);

alter table public.til_messages enable row level security;
alter table public.til_message_recipients enable row level security;
alter table public.til_player_groups enable row level security;
alter table public.til_player_group_members enable row level security;

-- Players may only SEE their own recipient rows (needed so Realtime can push new-message
-- events to them). Everything else goes through the SECURITY DEFINER functions.
drop policy if exists "players read own message rows" on public.til_message_recipients;
create policy "players read own message rows" on public.til_message_recipients
  for select to authenticated using (user_id = auth.uid());
grant select on public.til_message_recipients to authenticated;

-- Live delivery: lets the game show a message the moment the admin sends it.
do $$
begin
  begin
    alter publication supabase_realtime add table public.til_message_recipients;
  exception
    when duplicate_object then null;
    when undefined_object then null;
  end;
end $$;

-- ---------------------------------------------------------------- helpers
create or replace function public.til_mail_require_admin()
returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.til_admin_users a where a.user_id = auth.uid()) then
    raise exception 'Administrator access required.';
  end if;
end;
$$;
revoke all on function public.til_mail_require_admin() from public;

-- ---------------------------------------------------------------- admin: players picker
create or replace function public.til_admin_mail_find_players(p_search text default '', p_limit integer default 25)
returns table (user_id uuid, player_id text, display_name text, email text)
language plpgsql stable security definer set search_path = public as $$
declare v_q text := '%' || btrim(coalesce(p_search,'')) || '%';
begin
  perform public.til_mail_require_admin();
  return query
  select p.user_id, p.player_id::text, p.display_name::text, u.email::text
  from public.profiles p
  left join auth.users u on u.id = p.user_id
  where btrim(coalesce(p_search,'')) = ''
     or p.display_name ilike v_q or p.player_id::text ilike v_q or u.email ilike v_q
  order by p.display_name nulls last, p.player_id
  limit greatest(1, least(coalesce(p_limit,25), 100));
end;
$$;

-- ---------------------------------------------------------------- admin: send
create or replace function public.til_admin_send_message(
  p_kind text,
  p_subject text,
  p_body text,
  p_audience text,
  p_user_ids uuid[] default null,
  p_group_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_count integer := 0;
  v_group_name text;
  v_audience text := p_audience;
  v_subject text := nullif(btrim(coalesce(p_subject,'')), '');
  v_body text := btrim(coalesce(p_body,''));
begin
  perform public.til_mail_require_admin();
  if p_kind not in ('mail','notification') then raise exception 'Message type must be mail or notification.'; end if;
  if v_body = '' then raise exception 'Write a message first.'; end if;
  if char_length(v_body) > 5000 then raise exception 'Message is too long (5000 characters maximum).'; end if;
  if p_kind = 'mail' and v_subject is null then raise exception 'A mail needs a subject.'; end if;
  if p_kind = 'notification' then v_subject := null; end if;
  if v_audience not in ('all','players','group') then raise exception 'Choose who to send to.'; end if;

  if v_audience = 'players' then
    if coalesce(array_length(p_user_ids,1),0) = 0 then raise exception 'Select at least one player.'; end if;
    if array_length(p_user_ids,1) > 5000 then raise exception 'Too many selected players (5000 maximum).'; end if;
  elsif v_audience = 'group' then
    select g.name into v_group_name from public.til_player_groups g where g.id = p_group_id;
    if not found then raise exception 'Group not found.'; end if;
  end if;

  insert into public.til_messages (kind, subject, body, audience, group_id, group_name, sent_by)
  values (p_kind, v_subject, v_body, v_audience, case when v_audience = 'group' then p_group_id end, v_group_name, auth.uid())
  returning id into v_id;

  if v_audience = 'all' then
    insert into public.til_message_recipients (message_id, user_id)
    select v_id, p.user_id from public.profiles p;
  elsif v_audience = 'players' then
    insert into public.til_message_recipients (message_id, user_id)
    select distinct v_id, p.user_id from public.profiles p where p.user_id = any(p_user_ids);
  else
    insert into public.til_message_recipients (message_id, user_id)
    select distinct v_id, m.user_id
    from public.til_player_group_members m
    join public.profiles p on p.user_id = m.user_id
    where m.group_id = p_group_id;
  end if;
  get diagnostics v_count = row_count;

  if v_count = 0 then
    raise exception 'No players to send to (the selection or group is empty).';
  end if;

  update public.til_messages m
     set recipient_count = v_count,
         audience = case when v_audience = 'players' and v_count = 1 then 'player' else m.audience end
   where m.id = v_id;

  insert into public.til_admin_activity_logs (actor_user_id, actor_email, action, details)
  values (auth.uid(), (select u.email::text from auth.users u where u.id = auth.uid()),
          'message_sent',
          jsonb_build_object('message_id', v_id, 'kind', p_kind, 'audience', v_audience,
                             'group', v_group_name, 'recipients', v_count));

  return jsonb_build_object('success', true, 'message_id', v_id, 'recipients', v_count);
end;
$$;

-- ---------------------------------------------------------------- admin: history
create or replace function public.til_admin_message_history(p_limit integer default 50, p_offset integer default 0)
returns table (
  id uuid, kind text, subject text, body text, audience text, group_name text,
  recipient_count integer, read_count bigint, created_at timestamptz, sent_by_email text
)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.til_mail_require_admin();
  return query
  select m.id, m.kind, m.subject, m.body, m.audience, m.group_name, m.recipient_count,
         (select count(*) from public.til_message_recipients r where r.message_id = m.id and r.read_at is not null),
         m.created_at, u.email::text
  from public.til_messages m
  left join auth.users u on u.id = m.sent_by
  order by m.created_at desc
  limit greatest(1, least(coalesce(p_limit,50), 200))
  offset greatest(0, coalesce(p_offset,0));
end;
$$;

create or replace function public.til_admin_message_recipients(p_message_id uuid, p_limit integer default 300)
returns table (user_id uuid, player_id text, display_name text, read_at timestamptz, deleted boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.til_mail_require_admin();
  return query
  select r.user_id, p.player_id::text, p.display_name::text, r.read_at, (r.deleted_at is not null)
  from public.til_message_recipients r
  left join public.profiles p on p.user_id = r.user_id
  where r.message_id = p_message_id
  order by p.display_name nulls last
  limit greatest(1, least(coalesce(p_limit,300), 1000));
end;
$$;

-- Recall a message: removes it from every player's inbox.
create or replace function public.til_admin_delete_message(p_message_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  perform public.til_mail_require_admin();
  delete from public.til_messages m where m.id = p_message_id;
  if not found then raise exception 'Message not found.'; end if;
  insert into public.til_admin_activity_logs (actor_user_id, actor_email, action, details)
  values (auth.uid(), (select u.email::text from auth.users u where u.id = auth.uid()),
          'message_deleted', jsonb_build_object('message_id', p_message_id));
  return true;
end;
$$;

-- ---------------------------------------------------------------- admin: groups
create or replace function public.til_admin_list_groups()
returns table (id uuid, name text, description text, member_count bigint, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.til_mail_require_admin();
  return query
  select g.id, g.name, g.description,
         (select count(*) from public.til_player_group_members m where m.group_id = g.id),
         g.created_at
  from public.til_player_groups g
  order by lower(g.name);
end;
$$;

create or replace function public.til_admin_group_members(p_group_id uuid)
returns table (user_id uuid, player_id text, display_name text, email text)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.til_mail_require_admin();
  return query
  select m.user_id, p.player_id::text, p.display_name::text, u.email::text
  from public.til_player_group_members m
  left join public.profiles p on p.user_id = m.user_id
  left join auth.users u on u.id = m.user_id
  where m.group_id = p_group_id
  order by p.display_name nulls last;
end;
$$;

create or replace function public.til_admin_save_group(p_id uuid, p_name text, p_description text, p_user_ids uuid[])
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := p_id;
  v_name text := btrim(coalesce(p_name,''));
begin
  perform public.til_mail_require_admin();
  if char_length(v_name) < 2 or char_length(v_name) > 60 then
    raise exception 'Group name must be 2 to 60 characters.';
  end if;
  if v_id is null then
    insert into public.til_player_groups (name, description, created_by)
    values (v_name, nullif(btrim(coalesce(p_description,'')), ''), auth.uid())
    returning id into v_id;
  else
    update public.til_player_groups g
       set name = v_name, description = nullif(btrim(coalesce(p_description,'')), '')
     where g.id = v_id;
    if not found then raise exception 'Group not found.'; end if;
  end if;
  delete from public.til_player_group_members m where m.group_id = v_id;
  insert into public.til_player_group_members (group_id, user_id)
  select distinct v_id, p.user_id from public.profiles p
  where p.user_id = any(coalesce(p_user_ids, '{}'::uuid[]));
  return v_id;
exception
  when unique_violation then
    raise exception 'A group with this name already exists.';
end;
$$;

create or replace function public.til_admin_delete_group(p_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  perform public.til_mail_require_admin();
  delete from public.til_player_groups g where g.id = p_id;
  if not found then raise exception 'Group not found.'; end if;
  return true;
end;
$$;

-- ---------------------------------------------------------------- player: inbox
-- Unread counts drive the red badge on the Mail and Notifications buttons.
create or replace function public.til_my_message_counts()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'mail',         count(*) filter (where m.kind = 'mail'),
    'notification', count(*) filter (where m.kind = 'notification'))
  from public.til_message_recipients r
  join public.til_messages m on m.id = r.message_id
  where r.user_id = auth.uid() and r.read_at is null and r.deleted_at is null;
$$;

create or replace function public.til_my_messages(p_kind text default null, p_limit integer default 100)
returns table (recipient_id uuid, kind text, subject text, body text, created_at timestamptz, read_at timestamptz)
language sql stable security definer set search_path = public as $$
  select r.id, m.kind, m.subject, m.body, m.created_at, r.read_at
  from public.til_message_recipients r
  join public.til_messages m on m.id = r.message_id
  where r.user_id = auth.uid() and r.deleted_at is null
    and (p_kind is null or m.kind = p_kind)
  order by m.created_at desc
  limit greatest(1, least(coalesce(p_limit,100), 200));
$$;

create or replace function public.til_my_mark_messages_read(p_ids uuid[] default null, p_kind text default null)
returns integer language plpgsql security definer set search_path = public as $$
declare v_n integer;
begin
  if auth.uid() is null then return 0; end if;
  update public.til_message_recipients r
     set read_at = now()
    from public.til_messages m
   where m.id = r.message_id
     and r.user_id = auth.uid() and r.read_at is null and r.deleted_at is null
     and (p_ids is null or r.id = any(p_ids))
     and (p_kind is null or m.kind = p_kind);
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

create or replace function public.til_my_delete_messages(p_ids uuid[])
returns integer language plpgsql security definer set search_path = public as $$
declare v_n integer;
begin
  if auth.uid() is null then return 0; end if;
  update public.til_message_recipients r
     set deleted_at = now(), read_at = coalesce(r.read_at, now())
   where r.user_id = auth.uid() and r.deleted_at is null and r.id = any(coalesce(p_ids,'{}'::uuid[]));
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- ---------------------------------------------------------------- permissions
revoke all on function public.til_admin_mail_find_players(text,integer) from public;
revoke all on function public.til_admin_send_message(text,text,text,text,uuid[],uuid) from public;
revoke all on function public.til_admin_message_history(integer,integer) from public;
revoke all on function public.til_admin_message_recipients(uuid,integer) from public;
revoke all on function public.til_admin_delete_message(uuid) from public;
revoke all on function public.til_admin_list_groups() from public;
revoke all on function public.til_admin_group_members(uuid) from public;
revoke all on function public.til_admin_save_group(uuid,text,text,uuid[]) from public;
revoke all on function public.til_admin_delete_group(uuid) from public;
revoke all on function public.til_my_message_counts() from public;
revoke all on function public.til_my_messages(text,integer) from public;
revoke all on function public.til_my_mark_messages_read(uuid[],text) from public;
revoke all on function public.til_my_delete_messages(uuid[]) from public;

grant execute on function public.til_admin_mail_find_players(text,integer) to authenticated;
grant execute on function public.til_admin_send_message(text,text,text,text,uuid[],uuid) to authenticated;
grant execute on function public.til_admin_message_history(integer,integer) to authenticated;
grant execute on function public.til_admin_message_recipients(uuid,integer) to authenticated;
grant execute on function public.til_admin_delete_message(uuid) to authenticated;
grant execute on function public.til_admin_list_groups() to authenticated;
grant execute on function public.til_admin_group_members(uuid) to authenticated;
grant execute on function public.til_admin_save_group(uuid,text,text,uuid[]) to authenticated;
grant execute on function public.til_admin_delete_group(uuid) to authenticated;
grant execute on function public.til_my_message_counts() to authenticated;
grant execute on function public.til_my_messages(text,integer) to authenticated;
grant execute on function public.til_my_mark_messages_read(uuid[],text) to authenticated;
grant execute on function public.til_my_delete_messages(uuid[]) to authenticated;

-- Quick check after running:
-- select public.til_my_message_counts();
