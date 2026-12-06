drop function if exists public.consume_password_recovery_attempt(text, integer, integer);
drop function if exists private.consume_password_recovery_attempt(text, integer, integer);
drop table if exists public.password_recovery_claims;
drop table if exists private.password_recovery_rate_limits;
