-- Project Aid: user profiles and per-user integration connections.
--
-- Application documents (projects, events, tickets) live in Redis and are isolated by
-- server-side access checks. This schema holds what must be strictly per user: the
-- profile and the encrypted credentials of each user's integrations.
--
-- Secrets are encrypted by the application (AES-256-GCM) before they are written.
-- The authenticated role may write the ciphertext but never read it back; only the
-- server, with the secret key, reads it to call the integration.

-- ---------------------------------------------------------------------------
-- helpers
-- ---------------------------------------------------------------------------

create or replace function public.set_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

revoke execute on function public.set_updated_at() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- profiles
-- ---------------------------------------------------------------------------

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text check (char_length(display_name) <= 80),
  -- Set by the server only (authenticated cannot write it); informational, never used for authorization.
  app_person_id text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

alter table public.profiles enable row level security;

create policy "profiles_select_own" on public.profiles
  for select to authenticated
  using ((select auth.uid()) = id);

create policy "profiles_insert_own" on public.profiles
  for insert to authenticated
  with check ((select auth.uid()) = id);

create policy "profiles_update_own" on public.profiles
  for update to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

revoke all on public.profiles from anon, authenticated;
grant select (id, display_name, created_at, updated_at) on public.profiles to authenticated;
grant insert (id, display_name) on public.profiles to authenticated;
grant update (display_name) on public.profiles to authenticated;
grant all on public.profiles to service_role;

-- ---------------------------------------------------------------------------
-- integration connections
-- ---------------------------------------------------------------------------

create table public.integration_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind text not null check (kind in ('github', 'azure_devops', 'slack', 'teams')),
  label text not null check (char_length(label) between 1 and 80),
  -- Non-secret settings (organization, tenant id, ...).
  settings jsonb not null default '{}'::jsonb check (jsonb_typeof(settings) = 'object'),
  -- v1.iv.tag.ciphertext, AES-256-GCM, bound to (id, user_id). Write-only for users.
  secret_ciphertext text,
  -- Display hints only, for example {"token": "ends in 1a2b"}.
  secret_hints jsonb not null default '{}'::jsonb check (jsonb_typeof(secret_hints) = 'object'),
  status text not null default 'untested' check (status in ('untested', 'ok', 'error')),
  status_detail text check (char_length(status_detail) <= 500),
  last_checked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, kind, label)
);

create index integration_connections_user_id_idx on public.integration_connections (user_id);

create trigger integration_connections_set_updated_at
  before update on public.integration_connections
  for each row execute function public.set_updated_at();

alter table public.integration_connections enable row level security;

create policy "connections_select_own" on public.integration_connections
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "connections_insert_own" on public.integration_connections
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "connections_update_own" on public.integration_connections
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "connections_delete_own" on public.integration_connections
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- Column privileges: users can write the ciphertext but never select it.
revoke all on public.integration_connections from anon, authenticated;
grant select (id, user_id, kind, label, settings, secret_hints, status, status_detail, last_checked_at, created_at, updated_at)
  on public.integration_connections to authenticated;
grant insert (id, kind, label, settings, secret_ciphertext, secret_hints, status, status_detail, last_checked_at)
  on public.integration_connections to authenticated;
grant update (label, settings, secret_ciphertext, secret_hints, status, status_detail, last_checked_at)
  on public.integration_connections to authenticated;
grant delete on public.integration_connections to authenticated;
grant all on public.integration_connections to service_role;
