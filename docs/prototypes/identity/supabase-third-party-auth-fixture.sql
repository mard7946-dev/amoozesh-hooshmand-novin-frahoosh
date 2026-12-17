-- STAGING ONLY. Never run against production.
-- Replace both placeholders. Use two synthetic Keycloak users only.
create table public.frahoosh_identity_poc_probe (
  id text primary key,
  owner_sub text not null,
  marker text not null
);
alter table public.frahoosh_identity_poc_probe enable row level security;
grant select on public.frahoosh_identity_poc_probe to authenticated;
create policy "identity_poc_read_own_subject"
  on public.frahoosh_identity_poc_probe as permissive
  for select to authenticated
  using (owner_sub = (auth.jwt()->>'sub'));
create policy "identity_poc_restrict_trusted_issuer"
  on public.frahoosh_identity_poc_probe as restrictive
  for select to authenticated
  using ((auth.jwt()->>'iss') = 'REPLACE_WITH_EXACT_HTTPS_KEYCLOAK_ISSUER');
insert into public.frahoosh_identity_poc_probe (id, owner_sub, marker)
values ('synthetic-primary', 'REPLACE_WITH_SYNTHETIC_USER_1_SUB', 'frahoosh-oidc-poc')
on conflict (id) do update set owner_sub = excluded.owner_sub, marker = excluded.marker;
