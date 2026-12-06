create table if not exists public.password_recovery_registry (
  auth_user_id uuid primary key references auth.users(id) on delete cascade,
  tenant_school_id uuid not null references public.schools(id) on delete restrict,
  self_recovered_at timestamptz,
  reservation_id uuid,
  reserved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint password_recovery_reservation_pair check (
    (reservation_id is null and reserved_at is null) or
    (reservation_id is not null and reserved_at is not null)
  )
);

create table if not exists public.password_recovery_attempts (
  id bigint generated always as identity primary key,
  lookup_hash text not null,
  ip_hash text not null,
  attempted_at timestamptz not null default now(),
  succeeded boolean not null default false
);
create index if not exists password_recovery_attempts_lookup_time_idx
  on public.password_recovery_attempts (lookup_hash, attempted_at desc);
create index if not exists password_recovery_attempts_ip_time_idx
  on public.password_recovery_attempts (ip_hash, attempted_at desc);

alter table public.password_recovery_registry enable row level security;
alter table public.password_recovery_attempts enable row level security;
revoke all on public.password_recovery_registry from public, anon, authenticated;
revoke all on public.password_recovery_attempts from public, anon, authenticated;
grant all on public.password_recovery_registry to service_role;
grant all on public.password_recovery_attempts to service_role;
grant usage, select on sequence public.password_recovery_attempts_id_seq to service_role;

create or replace function public.reserve_password_recovery(
  p_auth_user_id uuid,
  p_tenant_school_id uuid,
  p_reservation_id uuid
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reserved uuid;
begin
  insert into public.password_recovery_registry (
    auth_user_id, tenant_school_id, reservation_id, reserved_at
  ) values (
    p_auth_user_id, p_tenant_school_id, p_reservation_id, pg_catalog.now()
  )
  on conflict (auth_user_id) do update
    set reservation_id = excluded.reservation_id,
        reserved_at = pg_catalog.now(),
        updated_at = pg_catalog.now()
    where public.password_recovery_registry.self_recovered_at is null
      and public.password_recovery_registry.reservation_id is null
      and public.password_recovery_registry.tenant_school_id = excluded.tenant_school_id
  returning auth_user_id into v_reserved;
  return v_reserved is not null;
end;
$$;

create or replace function public.complete_password_recovery(
  p_auth_user_id uuid,
  p_reservation_id uuid
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_updated integer;
begin
  update public.password_recovery_registry
     set self_recovered_at = pg_catalog.now(),
         reservation_id = null,
         reserved_at = null,
         updated_at = pg_catalog.now()
   where auth_user_id = p_auth_user_id
     and reservation_id = p_reservation_id
     and self_recovered_at is null;
  get diagnostics v_updated = row_count;
  return v_updated = 1;
end;
$$;

create or replace function public.release_password_recovery(
  p_auth_user_id uuid,
  p_reservation_id uuid
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_updated integer;
begin
  update public.password_recovery_registry
     set reservation_id = null,
         reserved_at = null,
         updated_at = pg_catalog.now()
   where auth_user_id = p_auth_user_id
     and reservation_id = p_reservation_id
     and self_recovered_at is null;
  get diagnostics v_updated = row_count;
  return v_updated = 1;
end;
$$;

revoke all on function public.reserve_password_recovery(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.complete_password_recovery(uuid, uuid) from public, anon, authenticated;
revoke all on function public.release_password_recovery(uuid, uuid) from public, anon, authenticated;
grant execute on function public.reserve_password_recovery(uuid, uuid, uuid) to service_role;
grant execute on function public.complete_password_recovery(uuid, uuid) to service_role;
grant execute on function public.release_password_recovery(uuid, uuid) to service_role;

create table if not exists public.password_recovery_manager_audit (
  id bigint generated always as identity primary key,
  tenant_school_id uuid not null references public.schools(id) on delete restrict,
  actor_auth_user_id uuid not null references auth.users(id) on delete restrict,
  target_auth_user_id uuid not null references auth.users(id) on delete restrict,
  target_role text not null,
  outcome text not null default 'started' check (outcome in ('started','succeeded','failed')),
  created_at timestamptz not null default now(),
  completed_at timestamptz
);
alter table public.password_recovery_manager_audit enable row level security;
revoke all on public.password_recovery_manager_audit from public, anon, authenticated;
grant all on public.password_recovery_manager_audit to service_role;
grant usage, select on sequence public.password_recovery_manager_audit_id_seq to service_role;
