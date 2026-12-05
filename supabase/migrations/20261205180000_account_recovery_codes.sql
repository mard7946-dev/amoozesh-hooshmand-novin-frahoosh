-- One active, high-entropy recovery code per school account.
-- Raw recovery codes are never stored; only SHA-256 digests are persisted.
create schema if not exists private;

create table if not exists public.account_recovery_codes (
  auth_user_id uuid primary key references auth.users(id) on delete cascade,
  tenant_school_id uuid not null references public.schools(id) on delete cascade,
  code_hash text not null check (code_hash ~ '^[0-9a-f]{64}$'),
  created_by uuid not null references auth.users(id),
  issued_at timestamptz not null default now(),
  consumed_at timestamptz
);

alter table public.account_recovery_codes enable row level security;
revoke all on table public.account_recovery_codes from public, anon, authenticated;
grant select, insert, update, delete on table public.account_recovery_codes to service_role;

create table if not exists private.account_recovery_attempts (
  attempt_key text primary key,
  window_started_at timestamptz not null default now(),
  attempts integer not null default 0 check (attempts >= 0),
  blocked_until timestamptz
);

alter table private.account_recovery_attempts enable row level security;
revoke all on table private.account_recovery_attempts from public, anon, authenticated;
grant select, insert, update, delete on table private.account_recovery_attempts to service_role;

create or replace function public.frahoosh_check_account_recovery_rate_limit(p_attempt_key text)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_attempt private.account_recovery_attempts%rowtype;
begin
  if current_user <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_attempt_key is null or p_attempt_key !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid recovery attempt key' using errcode = '22023';
  end if;

  insert into private.account_recovery_attempts (attempt_key, window_started_at, attempts)
  values (p_attempt_key, now(), 0)
  on conflict (attempt_key) do nothing;

  select * into v_attempt
  from private.account_recovery_attempts
  where attempt_key = p_attempt_key
  for update;

  if v_attempt.window_started_at < now() - interval '15 minutes' then
    update private.account_recovery_attempts
    set window_started_at = now(), attempts = 1, blocked_until = null
    where attempt_key = p_attempt_key
    returning * into v_attempt;
  else
    update private.account_recovery_attempts
    set attempts = attempts + 1,
        blocked_until = case
          when attempts + 1 > 5 then coalesce(blocked_until, now() + interval '30 minutes')
          else blocked_until
        end
    where attempt_key = p_attempt_key
    returning * into v_attempt;
  end if;

  return v_attempt.attempts <= 5
    and (v_attempt.blocked_until is null or v_attempt.blocked_until <= now());
end;
$function$;

revoke all on function public.frahoosh_check_account_recovery_rate_limit(text) from public, anon, authenticated;
grant execute on function public.frahoosh_check_account_recovery_rate_limit(text) to service_role;
