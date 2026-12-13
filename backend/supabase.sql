-- Low-Poly Highway 3D: online accounts + leaderboard (Supabase / PostgreSQL)
-- Run this whole file once in the Supabase SQL editor. See backend/SETUP.md.
--
-- Security model
--  * The players table is locked: row-level security is on, there are no policies and no grants, so the public
--    (anon) key can NOT read or write it directly. Everything goes through the functions below.
--  * A login code is generated on the server (16 symbols, ~80 bits of randomness) and only its SHA-256 hash is stored.
--  * The leaderboard function only returns nickname, value and car, never codes or hashes.

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.players (
  id             bigint generated always as identity primary key,
  nick           text not null,
  nick_key       text generated always as (lower(nick)) stored unique,
  code_hash      text not null unique,
  data           jsonb,
  best_score     int  not null default 0,
  best_score_car text,
  best_coins     int  not null default 0,
  best_coins_car text,
  runs           int  not null default 0,
  created_at     timestamptz not null default now(),
  last_seen      timestamptz not null default now()
);
alter table public.players enable row level security;
revoke all on public.players from anon, authenticated;
create index if not exists players_score_idx on public.players (best_score desc);
create index if not exists players_coins_idx on public.players (best_coins desc);

create or replace function public._hash_code(p_code text) returns text
language sql immutable set search_path = public, extensions as $$
  select encode(digest(regexp_replace(upper(coalesce(p_code, '')), '[^A-Z0-9]', '', 'g'), 'sha256'), 'hex');
$$;

-- create_account(nick) -> {ok, nick, code} | {ok:false, error:'invalid'|'taken'}
create or replace function public.create_account(p_nick text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare
  n text := btrim(coalesce(p_nick, ''));
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   -- 32 symbols, no 0/O/1/I
  raw text := ''; b bytea; i int; code text;
begin
  if n !~ '^[A-Za-z0-9_. -]{3,16}$' or n ~ '  ' then return json_build_object('ok', false, 'error', 'invalid'); end if;
  if exists (select 1 from players where nick_key = lower(n)) then return json_build_object('ok', false, 'error', 'taken'); end if;
  b := gen_random_bytes(16);
  for i in 0..15 loop raw := raw || substr(alphabet, (get_byte(b, i) % 32) + 1, 1); end loop;   -- 256 % 32 = 0, so no bias
  code := substr(raw, 1, 4) || '-' || substr(raw, 5, 4) || '-' || substr(raw, 9, 4) || '-' || substr(raw, 13, 4);
  begin
    insert into players (nick, code_hash) values (n, public._hash_code(raw));
  exception when unique_violation then
    return json_build_object('ok', false, 'error', 'taken');
  end;
  return json_build_object('ok', true, 'nick', n, 'code', code);
end $$;

-- login(code) -> {ok, nick, data, best_score, best_coins} | {ok:false, error:'badcode'}
create or replace function public.login(p_code text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare r players;
begin
  select * into r from players where code_hash = public._hash_code(p_code);
  if not found then return json_build_object('ok', false, 'error', 'badcode'); end if;
  update players set last_seen = now() where id = r.id;
  return json_build_object('ok', true, 'nick', r.nick, 'data', r.data, 'best_score', r.best_score, 'best_coins', r.best_coins);
end $$;

-- save_profile(code, data): cloud save of coins / cars / colours
create or replace function public.save_profile(p_code text, p_data jsonb) returns json
language plpgsql security definer set search_path = public, extensions as $$
begin
  if p_data is null or length(p_data::text) > 4000 then return json_build_object('ok', false, 'error', 'invalid'); end if;
  update players set data = p_data, last_seen = now() where code_hash = public._hash_code(p_code);
  if not found then return json_build_object('ok', false, 'error', 'badcode'); end if;
  return json_build_object('ok', true);
end $$;

-- submit_run(code, score, coins, car, seconds): keeps personal bests, returns ranks.
-- The checks are only plausibility limits (the game runs in the browser, so a determined cheater can't be fully stopped).
create or replace function public.submit_run(p_code text, p_score int, p_coins int, p_car text, p_secs int) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare r players; ns boolean := false; nc boolean := false; rs int; rc int;
begin
  select * into r from players where code_hash = public._hash_code(p_code);
  if not found then return json_build_object('ok', false, 'error', 'badcode'); end if;
  if p_car not in ('car', 'taxi', 'pickup', 'sports', 'police')
     or p_score is null or p_coins is null or p_secs is null
     or p_score < 0 or p_coins < 0 or p_secs < 1 or p_secs > 7200
     or p_score > p_secs * 60 + 300 or p_coins > p_secs * 3 + 10 then
    return json_build_object('ok', false, 'error', 'implausible');
  end if;
  if p_score > r.best_score then ns := true; end if;
  if p_coins > r.best_coins then nc := true; end if;
  update players set runs = runs + 1, last_seen = now(),
    best_score = case when ns then p_score else best_score end, best_score_car = case when ns then p_car else best_score_car end,
    best_coins = case when nc then p_coins else best_coins end, best_coins_car = case when nc then p_car else best_coins_car end
  where id = r.id returning * into r;
  select count(*) + 1 into rs from players where best_score > r.best_score;
  select count(*) + 1 into rc from players where best_coins > r.best_coins;
  return json_build_object('ok', true, 'new_score', ns, 'new_coins', nc, 'best_score', r.best_score, 'best_coins', r.best_coins, 'rank_score', rs, 'rank_coins', rc);
end $$;

-- leaderboard(kind, limit) -> {ok, rows:[{rank, nick, value, car}]}   kind: 'score' | 'coins'
create or replace function public.leaderboard(p_kind text, p_limit int default 50) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare rows json; lim int := least(greatest(coalesce(p_limit, 50), 1), 100);
begin
  if p_kind = 'coins' then
    select coalesce(json_agg(t), '[]'::json) into rows from (
      select row_number() over (order by best_coins desc, created_at) as rank, nick, best_coins as value, best_coins_car as car
      from players where best_coins > 0 order by best_coins desc, created_at limit lim) t;
  else
    select coalesce(json_agg(t), '[]'::json) into rows from (
      select row_number() over (order by best_score desc, created_at) as rank, nick, best_score as value, best_score_car as car
      from players where best_score > 0 order by best_score desc, created_at limit lim) t;
  end if;
  return json_build_object('ok', true, 'rows', rows);
end $$;

-- only the public API is callable by the browser
revoke all on function public._hash_code(text) from public, anon, authenticated;
grant execute on function public.create_account(text), public.login(text), public.save_profile(text, jsonb),
  public.submit_run(text, int, int, text, int), public.leaderboard(text, int) to anon, authenticated;

-- make the API see the new functions straight away
notify pgrst, 'reload schema';
