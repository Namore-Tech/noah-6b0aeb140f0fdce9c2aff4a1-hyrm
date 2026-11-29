-- BuildProof startup share market (devnet test market): allow the new collections in the
-- app store. Data stays server-only (service role), like every other bp_* table.
alter table public.bp_records drop constraint if exists bp_records_collection_check;
alter table public.bp_records add constraint bp_records_collection_check check (collection in (
  'profiles','projects','teams','memberships','submissions','activities',
  'forecasts','votes','receipts','txRecords','follows','documents',
  'startups','offerings','orders','trades','bars','positions','cash',
  'reports','dividends','payments'));
