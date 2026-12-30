-- "מה לאכול": מסד הנתונים של האפליקציה.
-- הטבלאות נעולות לגמרי (RLS בלי מדיניות). הגישה היחידה היא דרך הפונקציות app_*,
-- שכל אחת מהן מזהה את המשתמש לפי המפתח הסודי של המכשיר. במסד נשמר רק hash של המפתח.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table public.app_users (
  id uuid primary key default gen_random_uuid(),
  chat_started_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create table public.devices (
  token_hash bytea primary key,
  user_id uuid not null references public.app_users(id) on delete cascade,
  created_at timestamptz not null default now()
);
create table public.recipes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.app_users(id) on delete cascade,
  emoji text not null default '🍲' check (char_length(emoji) <= 16),
  name text not null check (char_length(name) between 1 and 60),
  minutes int not null default 20 check (minutes between 1 and 1440),
  tag text not null default 'קליל' check (tag in ('קליל','בריא','מפנק','מהיר')),
  created_at timestamptz not null default clock_timestamp(),
  unique (user_id, name)
);
create table public.messages (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.app_users(id) on delete cascade,
  role text not null check (role in ('user','model')),
  body text not null check (char_length(body) between 1 and 8000),
  created_at timestamptz not null default clock_timestamp()
);
create table public.meals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.app_users(id) on delete cascade,
  emoji text not null default '🍲' check (char_length(emoji) <= 16),
  name text not null check (char_length(name) between 1 and 60),
  liked boolean,
  note text check (char_length(note) <= 200),
  created_at timestamptz not null default clock_timestamp()
);
create table public.facts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.app_users(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 120),
  created_at timestamptz not null default clock_timestamp(),
  unique (user_id, body)
);
create table public.pair_codes (
  code_hash bytea primary key,
  user_id uuid not null references public.app_users(id) on delete cascade,
  expires_at timestamptz not null
);

create index devices_user_idx on public.devices(user_id);
create index messages_user_idx on public.messages(user_id, id desc);
create index meals_user_idx on public.meals(user_id, created_at desc);
create index pair_codes_user_idx on public.pair_codes(user_id);

do $$ declare t text; begin
  foreach t in array array['app_users','devices','recipes','messages','meals','facts','pair_codes'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

create function private.hash(p text) returns bytea language sql immutable set search_path = ''
as $$ select sha256(convert_to(p, 'UTF8')) $$;

-- מזהה את המשתמש לפי מפתח המכשיר.
create function private.uid(p_token text) returns uuid language plpgsql stable set search_path = '' as $$
declare u uuid;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then raise exception 'bad_token'; end if;
  select user_id into u from public.devices where token_hash = private.hash(p_token);
  if u is null then raise exception 'unknown_device'; end if;
  return u;
end $$;

-- פתיחת האפליקציה: יוצר משתמש למכשיר חדש ומחזיר את כל הנתונים.
create function public.app_load(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid; fresh boolean := false; h bytea;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then raise exception 'bad_token'; end if;
  h := private.hash(p_token);
  perform pg_advisory_xact_lock(hashtextextended(p_token, 0));
  select user_id into u from public.devices where token_hash = h;
  if u is null then
    insert into public.app_users default values returning id into u;
    insert into public.devices(token_hash, user_id) values (h, u);
    fresh := true;
  end if;
  return jsonb_build_object(
    'fresh', fresh,
    'recipes', (select coalesce(jsonb_agg(jsonb_build_object('e',emoji,'n',name,'m',minutes,'t',tag) order by created_at), '[]') from public.recipes where user_id = u),
    'messages', (select coalesce(jsonb_agg(jsonb_build_object('w', case role when 'user' then 'u' else 'b' end, 't', body) order by id), '[]')
      from (select m.id, m.role, m.body from public.messages m join public.app_users a on a.id = m.user_id
            where m.user_id = u and m.created_at >= a.chat_started_at order by m.id desc limit 60) x),
    'meals', (select coalesce(jsonb_agg(jsonb_build_object('id',id,'e',emoji,'n',name,'liked',liked,'note',note,'at',created_at) order by created_at desc), '[]')
      from (select * from public.meals where user_id = u order by created_at desc limit 30) y),
    'facts', (select coalesce(jsonb_agg(jsonb_build_object('id',id,'t',body) order by created_at), '[]') from public.facts where user_id = u)
  );
end $$;

create function public.app_add_message(p_token text, p_role text, p_body text) returns void
language plpgsql security definer set search_path = '' as $$
declare u uuid := private.uid(p_token);
begin
  insert into public.messages(user_id, role, body) values (u, p_role, left(p_body, 8000));
  delete from public.messages where user_id = u and id <=
    (select id from public.messages where user_id = u order by id desc offset 1000 limit 1);
end $$;

create function public.app_new_chat(p_token text) returns void
language plpgsql security definer set search_path = '' as $$
declare u uuid := private.uid(p_token);
begin
  update public.app_users set chat_started_at = clock_timestamp() where id = u;
end $$;

create function public.app_save_recipes(p_token text, p_items jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare u uuid := private.uid(p_token);
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 200 then raise exception 'bad_items'; end if;
  perform 1 from public.app_users where id = u for update;
  if (select count(*) from public.recipes where user_id = u) + jsonb_array_length(p_items) > 500 then raise exception 'limit'; end if;
  insert into public.recipes(user_id, emoji, name, minutes, tag)
  select u, coalesce(nullif(left(i->>'e', 16), ''), '🍲'), left(trim(i->>'n'), 60),
    least(1440, greatest(1, case when i->>'m' ~ '^\d{1,6}$' then (i->>'m')::int else 20 end)),
    case when i->>'t' in ('קליל','בריא','מפנק','מהיר') then i->>'t' else 'קליל' end
  from jsonb_array_elements(p_items) with ordinality as a(i, o)
  where coalesce(trim(i->>'n'), '') <> '' order by o
  on conflict (user_id, name) do nothing;
end $$;

-- ארוחה חדשה, או משוב על ארוחה קיימת מ-3 הימים האחרונים.
create function public.app_log_meal(p_token text, p_name text, p_emoji text default null, p_liked boolean default null, p_note text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := private.uid(p_token); r public.meals; nm text := left(trim(p_name), 60); nt text := nullif(left(trim(p_note), 200), '');
begin
  perform 1 from public.app_users where id = u for update;
  select * into r from public.meals where user_id = u and name = nm
    and created_at > now() - case when p_liked is null and nt is null then interval '6 hours' else interval '3 days' end
    order by created_at desc limit 1;
  if r.id is not null then
    update public.meals set liked = coalesce(p_liked, liked), note = coalesce(nt, note) where id = r.id returning * into r;
  else
    insert into public.meals(user_id, emoji, name, liked, note)
      values (u, coalesce(nullif(left(p_emoji, 16), ''), '🍲'), nm, p_liked, nt) returning * into r;
    delete from public.meals where user_id = u and id in
      (select id from public.meals where user_id = u order by created_at desc offset 1000);
  end if;
  return jsonb_build_object('id',r.id,'e',r.emoji,'n',r.name,'liked',r.liked,'note',r.note,'at',r.created_at);
end $$;

create function public.app_add_fact(p_token text, p_body text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := private.uid(p_token); r public.facts;
begin
  perform 1 from public.app_users where id = u for update;
  if (select count(*) from public.facts where user_id = u) >= 50 then raise exception 'limit'; end if;
  insert into public.facts(user_id, body) values (u, left(trim(p_body), 120))
    on conflict (user_id, body) do update set body = excluded.body returning * into r;
  return jsonb_build_object('id', r.id, 't', r.body);
end $$;

create function public.app_delete_item(p_token text, p_kind text, p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare u uuid := private.uid(p_token);
begin
  if p_kind = 'fact' then delete from public.facts where id = p_id and user_id = u;
  elsif p_kind = 'meal' then delete from public.meals where id = p_id and user_id = u;
  else raise exception 'bad_kind'; end if;
end $$;

create function public.app_delete_all(p_token text) returns void
language plpgsql security definer set search_path = '' as $$
declare u uuid := private.uid(p_token);
begin
  delete from public.app_users where id = u;
end $$;

-- חיבור מכשיר נוסף: קוד חד-פעמי של 8 תווים שתקף 10 דקות.
create function public.app_pair_start(p_token text) returns text
language plpgsql security definer set search_path = '' as $$
declare u uuid := private.uid(p_token); abc text := '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; b bytea; c text := '';
begin
  b := extensions.gen_random_bytes(8);
  for i in 0..7 loop c := c || substr(abc, get_byte(b, i) % 32 + 1, 1); end loop;
  delete from public.pair_codes where user_id = u or expires_at < now();
  insert into public.pair_codes values (private.hash(c), u, now() + interval '10 minutes');
  return c;
end $$;

-- המכשיר מצטרף למשתמש של הקוד. מה שכבר נשמר במכשיר המצטרף עובר איתו.
create function public.app_pair_join(p_token text, p_code text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare old uuid := private.uid(p_token); target uuid;
begin
  delete from public.pair_codes
    where code_hash = private.hash(upper(regexp_replace(coalesce(p_code, ''), '[^0-9A-Za-z]', '', 'g'))) and expires_at > now()
    returning user_id into target;
  if target is null then return false; end if;
  if target = old then return true; end if;
  update public.devices set user_id = target where token_hash = private.hash(p_token);
  if not exists (select 1 from public.devices where user_id = old) then
    insert into public.recipes(user_id, emoji, name, minutes, tag)
      select target, emoji, name, minutes, tag from public.recipes where user_id = old order by created_at on conflict do nothing;
    insert into public.facts(user_id, body) select target, body from public.facts where user_id = old on conflict do nothing;
    update public.meals set user_id = target where user_id = old;
    delete from public.app_users where id = old;
  end if;
  return true;
end $$;

revoke execute on all functions in schema private from public, anon, authenticated;
do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'app\_%' loop
    execute format('revoke execute on function %s from public, authenticated', f);
    execute format('grant execute on function %s to anon', f);
  end loop;
end $$;
