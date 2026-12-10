-- ============================================================================
-- NESS Music Cloud v2.1 — Official Multi-Device Sync & Spotify Connect Schema
-- Deployed live on Singapore (ap-southeast-1) NESS Cloud Backend.
-- ============================================================================

create table if not exists public.ness_playlists (
  id text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  cover text not null default '',
  tracks_json jsonb not null default '[]'::jsonb,
  updated_at bigint not null default (extract(epoch from now()) * 1000)::bigint,
  deleted boolean not null default false,
  primary key (user_id, id)
);

create table if not exists public.ness_liked_tracks (
  user_id uuid primary key references auth.users(id) on delete cascade,
  tracks_json jsonb not null default '[]'::jsonb,
  updated_at bigint not null default (extract(epoch from now()) * 1000)::bigint
);

create table if not exists public.ness_devices (
  user_id uuid not null references auth.users(id) on delete cascade,
  device_id text not null,
  device_name text not null,
  device_type text not null default 'android',
  platform text not null default 'android',
  app_version text not null default '2.1.0',
  is_active_player boolean not null default false,
  last_seen_at bigint not null default (extract(epoch from now()) * 1000)::bigint,
  primary key (user_id, device_id)
);

create table if not exists public.ness_playback_sessions (
  user_id uuid primary key references auth.users(id) on delete cascade,
  active_device_id text not null default '',
  active_device_name text not null default '',
  active_device_type text not null default 'android',
  track_json jsonb,
  queue_json jsonb not null default '[]'::jsonb,
  queue_index integer not null default 0,
  is_playing boolean not null default false,
  position_ms bigint not null default 0,
  duration_ms bigint not null default 0,
  playback_rate double precision not null default 1.0,
  volume double precision not null default 0.85,
  shuffle boolean not null default false,
  repeat_mode text not null default 'off',
  updated_at bigint not null default (extract(epoch from now()) * 1000)::bigint
);

create table if not exists public.ness_lyrics_cache (
  user_id uuid not null references auth.users(id) on delete cascade,
  track_key text not null,
  lyrics_json jsonb not null,
  updated_at bigint not null default (extract(epoch from now()) * 1000)::bigint,
  primary key (user_id, track_key)
);

create table if not exists public.ness_account_channels (
  user_id uuid primary key references auth.users(id) on delete cascade,
  channel_token text not null default encode(extensions.gen_random_bytes(24), 'hex'),
  created_at bigint not null default (extract(epoch from now()) * 1000)::bigint
);

alter table public.ness_playlists enable row level security;
alter table public.ness_liked_tracks enable row level security;
alter table public.ness_devices enable row level security;
alter table public.ness_playback_sessions enable row level security;
alter table public.ness_lyrics_cache enable row level security;
alter table public.ness_account_channels enable row level security;

create or replace function public.get_or_create_ness_channel()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_tok text;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;
  insert into public.ness_account_channels (user_id)
  values (v_uid)
  on conflict (user_id) do nothing;

  select channel_token into v_tok
  from public.ness_account_channels
  where user_id = v_uid;

  return v_tok;
end;
$$;

revoke all on function public.get_or_create_ness_channel() from public, anon;
grant execute on function public.get_or_create_ness_channel() to authenticated;
