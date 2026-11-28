-- BuildProof app store (applied to project "Build Proof" lndalpbbsgiigoxsctlb on 2026-11-28).
-- One row per entity (JSONB) + atomic, versioned commits. Accessed only by the BuildProof API
-- with the service-role key. Does not modify any other table.

create table if not exists public.bp_records (
  collection text not null check (collection in (
    'profiles','projects','teams','memberships','submissions','activities',
    'forecasts','votes','receipts','txRecords','follows')),
  id text not null check (char_length(id) between 1 and 200),
  data jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (collection, id)
);

create table if not exists public.bp_meta (
  id smallint primary key default 1 check (id = 1),
  version bigint not null default 0,
  seeded boolean not null default false,
  updated_at timestamptz not null default now()
);
insert into public.bp_meta (id) values (1) on conflict (id) do nothing;

alter table public.bp_records enable row level security;
alter table public.bp_meta enable row level security;
-- No policies on purpose: anon/authenticated clients get nothing; the API uses the service role.
revoke all on public.bp_records from anon, authenticated;
revoke all on public.bp_meta from anon, authenticated;

create or replace function public.bp_apply(expected_version bigint, upserts jsonb, deletes jsonb, mark_seeded boolean default false)
returns bigint
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v bigint;
begin
  update public.bp_meta
     set version = version + 1,
         seeded = seeded or mark_seeded,
         updated_at = now()
   where id = 1 and version = expected_version
  returning version into v;
  if v is null then
    raise exception 'bp_version_conflict' using errcode = '40001';
  end if;

  insert into public.bp_records (collection, id, data, updated_at)
  select e->>'collection', e->>'id', e->'data', now()
    from jsonb_array_elements(coalesce(upserts, '[]'::jsonb)) e
  on conflict (collection, id) do update set data = excluded.data, updated_at = now();

  delete from public.bp_records r
   using jsonb_array_elements(coalesce(deletes, '[]'::jsonb)) d
   where r.collection = d->>'collection' and r.id = d->>'id';

  return v;
end;
$$;

revoke execute on function public.bp_apply(bigint, jsonb, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.bp_apply(bigint, jsonb, jsonb, boolean) to service_role;
grant select, insert, update, delete on public.bp_records, public.bp_meta to service_role;
