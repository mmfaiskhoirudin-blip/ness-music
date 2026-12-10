-- ============================================================================
-- NESS Music Cloud Sync & Spotify-Style Multi-Device Connect Schema (Supabase)
-- ============================================================================
-- Cara pasang (1 menit, gratis $0/bulan di https://supabase.com):
-- 1. Buat Project baru di Supabase -> buka menu "SQL Editor" -> "New query".
-- 2. Copy-paste seluruh file SQL ini -> klik "Run".
-- 3. Buka "Project Settings -> API", salin "Project URL" dan "anon public key".
-- 4. Tempel di NESS Desktop (Pengaturan -> Akun NESS Cloud) atau NESS Mobile (Tab Akun).
-- 5. (Opsional untuk tes cepat) Di "Authentication -> Providers -> Email",
--    matikan "Confirm email" agar daftar akun baru langsung bisa login tanpa verifikasi email.
-- ============================================================================

-- 1. User Playlists (termasuk InterMood & playlist buatan HP/PC)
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

-- 2. Liked Tracks per akun
create table if not exists public.ness_liked_tracks (
  user_id uuid primary key references auth.users(id) on delete cascade,
  tracks_json jsonb not null default '[]'::jsonb,
  updated_at bigint not null default (extract(epoch from now()) * 1000)::bigint
);

-- 3. Active Multi-Device Playback Session (Spotify-Connect state snapshot)
create table if not exists public.ness_playback_sessions (
  user_id uuid primary key references auth.users(id) on delete cascade,
  active_device_id text not null default '',
  active_device_name text not null default '',
  active_device_type text not null default 'desktop',
  track_json jsonb,
  queue_json jsonb not null default '[]'::jsonb,
  queue_index integer not null default 0,
  is_playing boolean not null default false,
  position_ms bigint not null default 0,
  duration_ms bigint not null default 0,
  playback_rate double precision not null default 1.0,
  volume double precision not null default 0.85,
  updated_at bigint not null default (extract(epoch from now()) * 1000)::bigint
);

-- Indexes
create index if not exists idx_ness_playlists_user_updated
  on public.ness_playlists (user_id, updated_at desc);

-- Strict Row-Level Security (RLS): setiap akun HANYA bisa baca/tulis datanya sendiri!
alter table public.ness_playlists enable row level security;
alter table public.ness_liked_tracks enable row level security;
alter table public.ness_playback_sessions enable row level security;

drop policy if exists "ness_playlists_owner_all" on public.ness_playlists;
create policy "ness_playlists_owner_all"
  on public.ness_playlists
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "ness_liked_owner_all" on public.ness_liked_tracks;
create policy "ness_liked_owner_all"
  on public.ness_liked_tracks
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "ness_playback_owner_all" on public.ness_playback_sessions;
create policy "ness_playback_owner_all"
  on public.ness_playback_sessions
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Enable Realtime replication on playback sessions & playlists (optional postgres_changes support)
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and tablename = 'ness_playback_sessions'
  ) then
    alter publication supabase_realtime add table public.ness_playback_sessions;
  end if;
exception when others then
  null;
end $$;
