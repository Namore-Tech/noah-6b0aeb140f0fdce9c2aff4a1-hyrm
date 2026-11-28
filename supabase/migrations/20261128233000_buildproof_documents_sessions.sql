-- BuildProof: project documents + persistent sign-in sessions.
-- Touches only bp_* objects and one new private storage bucket. Server-side access only
-- (service-role key); anon/authenticated get nothing.

-- 1. Allow the new `documents` collection in the app store.
alter table public.bp_records drop constraint if exists bp_records_collection_check;
alter table public.bp_records add constraint bp_records_collection_check check (collection in (
  'profiles','projects','teams','memberships','submissions','activities',
  'forecasts','votes','receipts','txRecords','follows','documents'));

-- 2. Sign-in nonces (one-time, 5 minutes) and sessions (7 days).
--    Only a SHA-256 hash of each session token is stored.
create table if not exists public.bp_auth_nonces (
  nonce text primary key check (nonce ~ '^[0-9a-f]{32}$'),
  wallet text not null check (char_length(wallet) between 32 and 44),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists bp_auth_nonces_expires_idx on public.bp_auth_nonces (expires_at);

create table if not exists public.bp_sessions (
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  wallet text not null check (char_length(wallet) between 32 and 44),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists bp_sessions_expires_idx on public.bp_sessions (expires_at);
create index if not exists bp_sessions_wallet_idx on public.bp_sessions (wallet);

alter table public.bp_auth_nonces enable row level security;
alter table public.bp_sessions enable row level security;
-- No policies on purpose.
revoke all on public.bp_auth_nonces from anon, authenticated;
revoke all on public.bp_sessions from anon, authenticated;
grant select, insert, delete on public.bp_auth_nonces to service_role;
grant select, insert, delete on public.bp_sessions to service_role;

-- 3. Private bucket for uploaded project documents (10 MB, same types the API accepts).
--    No storage.objects policies are added, so only the service role can read or write.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'bp-documents', 'bp-documents', false, 10485760,
  array[
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'text/markdown', 'text/plain', 'image/png', 'image/jpeg', 'image/webp'
  ]
)
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
