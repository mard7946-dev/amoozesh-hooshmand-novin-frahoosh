-- Aggregate the school/account lookup and post-auth school access checks for portal login.
-- This RPC is an internal Edge Function primitive: only service_role may execute it.
-- It intentionally uses SECURITY DEFINER because Edge Functions perform the checks
-- with the service key; no browser role receives EXECUTE permission.

create or replace function public.resolve_school_portal_login(
  p_school_code text default null,
  p_username_variants text[] default null,
  p_role_aliases text[] default null,
  p_auth_user_id uuid default null,
  p_school_id uuid default null,
  p_requested_role text default null,
  p_require_active_subscription boolean default false,
  p_national_code text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_school_count integer := 0;
  v_school_id uuid;
  v_school jsonb := null;
  v_accounts jsonb := '[]'::jsonb;
  v_normalized_school_code text;
  v_account_authorized boolean := false;
  v_memberships jsonb := '[]'::jsonb;
  v_subscription_active boolean := null;
  v_student_match_count integer := 0;
  v_student_class_name text := null;
  v_normalized_national_code text;
begin
  if p_auth_user_id is null then
    if coalesce(pg_catalog.btrim(p_school_code), '') = ''
      or coalesce(pg_catalog.cardinality(p_username_variants), 0) = 0
      or coalesce(pg_catalog.cardinality(p_role_aliases), 0) = 0 then
      raise exception using errcode = '22023', message = 'Invalid school login lookup arguments';
    end if;

    -- Prefer an exact stored school code, matching the existing Edge Function behavior.
    select pg_catalog.count(*)::integer
      into v_school_count
      from public.schools as s
      where s.status = 'active'
        and s.school_code = p_school_code;

    if v_school_count = 0 then
      -- Compatibility fallback for Persian/Arabic digits, full-width characters,
      -- whitespace, zero-width marks, and visually equivalent dash characters.
      v_normalized_school_code := pg_catalog.upper(
        pg_catalog.regexp_replace(
          pg_catalog.translate(
            normalize(
              coalesce(p_school_code, ''),
              NFKC
            ),
            '۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩‐‑‒–—−'
              || pg_catalog.chr(8203)
              || pg_catalog.chr(8204)
              || pg_catalog.chr(8205)
              || pg_catalog.chr(8206)
              || pg_catalog.chr(8207)
              || pg_catalog.chr(65279),
            '01234567890123456789------'
          ),
          '[[:space:]]',
          '',
          'g'
        )
      );

      select pg_catalog.count(*)::integer
        into v_school_count
        from public.schools as s
        where s.status = 'active'
          and pg_catalog.upper(
            pg_catalog.regexp_replace(
              pg_catalog.translate(
                normalize(
                  coalesce(s.school_code, ''),
                  NFKC
                ),
                '۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩‐‑‒–—−'
                  || pg_catalog.chr(8203)
                  || pg_catalog.chr(8204)
                  || pg_catalog.chr(8205)
                  || pg_catalog.chr(8206)
                  || pg_catalog.chr(8207)
                  || pg_catalog.chr(65279),
                '01234567890123456789------'
              ),
              '[[:space:]]',
              '',
              'g'
            )
          ) = v_normalized_school_code;
    end if;

    if v_school_count = 1 then
      if v_normalized_school_code is null then
        select s.id, pg_catalog.jsonb_build_object(
          'id', s.id,
          'name', s.name,
          'school_code', s.school_code,
          'status', s.status
        )
          into v_school_id, v_school
          from public.schools as s
          where s.status = 'active'
            and s.school_code = p_school_code
          limit 1;
      else
        select s.id, pg_catalog.jsonb_build_object(
          'id', s.id,
          'name', s.name,
          'school_code', s.school_code,
          'status', s.status
        )
          into v_school_id, v_school
          from public.schools as s
          where s.status = 'active'
            and pg_catalog.upper(
              pg_catalog.regexp_replace(
                pg_catalog.translate(
                  normalize(
                    coalesce(s.school_code, ''),
                    NFKC
                  ),
                  '۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩‐‑‒–—−'
                    || pg_catalog.chr(8203)
                    || pg_catalog.chr(8204)
                    || pg_catalog.chr(8205)
                    || pg_catalog.chr(8206)
                    || pg_catalog.chr(8207)
                    || pg_catalog.chr(65279),
                  '01234567890123456789------'
                ),
                '[[:space:]]',
                '',
                'g'
              )
            ) = v_normalized_school_code
          limit 1;
      end if;

      select coalesce(
        pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'email', a.email,
            'username', a.username,
            'national_code', a.national_code,
            'display_name', a.display_name,
            'role', a.role,
            'auth_user_id', a.auth_user_id,
            'tenant_school_id', a.tenant_school_id
          )
        ),
        '[]'::jsonb
      )
        into v_accounts
        from (
          select
            a.email,
            a.username,
            a.national_code,
            a.display_name,
            a.role,
            a.auth_user_id,
            a.tenant_school_id
          from public.account_settings as a
          where a.tenant_school_id = v_school_id
            and a.username = any(p_username_variants)
            and a.role = any(p_role_aliases)
          limit 10
        ) as a;
    end if;

    return pg_catalog.jsonb_build_object(
      'school_count', v_school_count,
      'school', v_school,
      'accounts', v_accounts
    );
  end if;

  -- Second phase runs only after Supabase Auth has verified the password.
  -- All school-scoped checks are kept inside this one database round trip.
  if p_school_id is null
    or coalesce(pg_catalog.cardinality(p_role_aliases), 0) = 0
    or coalesce(p_requested_role, '') not in (
      'manager', 'deputy', 'teacher', 'parent', 'student', 'counselor'
    ) then
    raise exception using errcode = '22023', message = 'Invalid school access verification arguments';
  end if;

  select exists (
    select 1
    from public.account_settings as a
    where a.auth_user_id = p_auth_user_id
      and a.tenant_school_id = p_school_id
      and a.role = any(p_role_aliases)
  )
  into v_account_authorized;

  select coalesce(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'role', m.role,
        'school_id', m.school_id
      )
    ),
    '[]'::jsonb
  )
    into v_memberships
    from (
      select m.role, m.school_id
      from public.school_memberships as m
      where m.auth_user_id = p_auth_user_id
        and m.is_active = true
        and m.school_id = p_school_id
      limit 20
    ) as m;

  if p_require_active_subscription then
    select exists (
      select 1
      from public.school_subscriptions as ss
      where ss.school_id = p_school_id
        and ss.status in ('active', 'past_due')
        and pg_catalog.now() >= ss.starts_at
        and pg_catalog.now() <= ss.ends_at
          + ((case when ss.grace_days > 0 then ss.grace_days else 0 end) * interval '1 day')
    )
    into v_subscription_active;
  end if;

  if p_requested_role = 'student'
    and coalesce(pg_catalog.btrim(p_national_code), '') <> '' then
    select
      pg_catalog.count(*)::integer,
      (pg_catalog.array_agg(candidate.class_name))[1]
      into v_student_match_count, v_student_class_name
      from (
        select st.class_name
        from public.students as st
        where st.tenant_school_id = p_school_id
          and st.national_code = p_national_code
        limit 2
      ) as candidate;

    if v_student_match_count = 0 then
      v_normalized_national_code := pg_catalog.regexp_replace(
        pg_catalog.translate(
          coalesce(p_national_code, ''),
          '۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩',
          '01234567890123456789'
        ),
        '[^0-9]',
        '',
        'g'
      );

      if v_normalized_national_code <> '' then
        select
          pg_catalog.count(*)::integer,
          (pg_catalog.array_agg(candidate.class_name))[1]
          into v_student_match_count, v_student_class_name
          from (
            select st.class_name
            from public.students as st
            where st.tenant_school_id = p_school_id
              and pg_catalog.regexp_replace(
                pg_catalog.translate(
                  coalesce(st.national_code, ''),
                  '۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩',
                  '01234567890123456789'
                ),
                '[^0-9]',
                '',
                'g'
              ) = v_normalized_national_code
            limit 5000
          ) as candidate;
      end if;
    end if;
  end if;

  return pg_catalog.jsonb_build_object(
    'account_authorized', v_account_authorized,
    'memberships', v_memberships,
    'subscription_active', v_subscription_active,
    'student_match_count', v_student_match_count,
    'student_class_name', v_student_class_name
  );
end;
$function$;

revoke all on function public.resolve_school_portal_login(
  text, text[], text[], uuid, uuid, text, boolean, text
) from public, anon, authenticated;

grant execute on function public.resolve_school_portal_login(
  text, text[], text[], uuid, uuid, text, boolean, text
) to service_role;
