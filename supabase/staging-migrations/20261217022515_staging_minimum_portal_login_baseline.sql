-- Minimum isolated portal-login schema for the dedicated staging project.
-- No production rows, secrets, or Auth identities are copied by this migration.
-- Direct client access is intentionally denied; the Edge Function uses service_role.

create table if not exists public.account_settings (
 username text primary key, display_name text default '', phone text default '', email text default '',
 preferences text default '{}', updated_at text default current_timestamp::text, national_code text,
 role text default 'student', auth_user_id uuid, tenant_school_id uuid references public.schools(id) on delete restrict
);
create index if not exists idx_account_settings_auth_user_id on public.account_settings(auth_user_id);
create index if not exists idx_account_settings_national_code on public.account_settings(national_code);
create index if not exists ix_account_settings_tenant_school_id on public.account_settings(tenant_school_id);

create table if not exists public.school_memberships (
 id uuid primary key default gen_random_uuid(), school_id uuid not null references public.schools(id) on delete cascade,
 auth_user_id uuid not null references auth.users(id) on delete cascade,
 role text not null check(role in ('manager','educational','executive','cultural','advisor','teacher','student','parent')),
 is_active boolean not null default true, created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(), unique(school_id,auth_user_id,role)
);
create index if not exists school_memberships_user_idx on public.school_memberships(auth_user_id,is_active);

create table if not exists public.school_subscriptions (
 id uuid primary key default gen_random_uuid(), school_id uuid not null references public.schools(id) on delete restrict,
 plan_id uuid, duration_months integer not null default 1 check(duration_months>0),
 student_limit integer not null default 100 check(student_limit>0), price_irr bigint not null default 0 check(price_irr>=0),
 starts_at timestamptz not null default now(), ends_at timestamptz not null,
 grace_days integer not null default 0 check(grace_days between 0 and 30),
 status text not null default 'active' check(status in ('active','past_due','expired','suspended','cancelled')),
 payment_reference text, notes text, created_by uuid references auth.users(id) on delete set null,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 student_min integer not null default 1, check(student_limit>=student_min), check(ends_at>starts_at)
);
create index if not exists school_subscriptions_school_end_idx on public.school_subscriptions(school_id,status,ends_at desc);

create table if not exists public.students (
 id integer primary key, first_name text, last_name text, national_code text, student_code text, grade text,
 class_name text, phone text, parent_phone text, photo text, father_name text, mother_name text, birth_date text,
 email text, address text, description text, nationality text default 'ایرانی', religion text default '', sect text default '',
 birth_certificate_no text, tenant_school_id uuid references public.schools(id) on delete restrict
);
create index if not exists ix_students_tenant_school_id on public.students(tenant_school_id);

create table if not exists public.teachers (
 id integer primary key, first_name text, last_name text, national_code text, phone text, email text, subject text,
 grades text, description text, source_staff_id integer, mobile text default '', lessons text default '',
 employment_status text default 'فعال', employee_code text default '',
 tenant_school_id uuid references public.schools(id) on delete restrict, father_name text, religion text, sect text
);
create index if not exists ix_teachers_tenant_school_id on public.teachers(tenant_school_id);

alter table public.schools enable row level security;
alter table public.account_settings enable row level security;
alter table public.school_memberships enable row level security;
alter table public.school_subscriptions enable row level security;
alter table public.students enable row level security;
alter table public.teachers enable row level security;

revoke all on public.schools,public.account_settings,public.school_memberships,public.school_subscriptions,public.students,public.teachers from public,anon,authenticated;
grant all on public.schools,public.account_settings,public.school_memberships,public.school_subscriptions,public.students,public.teachers to service_role;

create or replace function public.resolve_school_portal_login(
 p_school_code text default null,p_username_variants text[] default null,p_role_aliases text[] default null,
 p_auth_user_id uuid default null,p_school_id uuid default null,p_requested_role text default null,
 p_require_active_subscription boolean default false,p_national_code text default null
) returns jsonb language plpgsql security definer set search_path=''
as $function$
declare
 v_school_count integer:=0; v_school_id uuid; v_school jsonb:=null; v_accounts jsonb:='[]'::jsonb;
 v_memberships jsonb:='[]'::jsonb; v_subscription_active boolean:=null;
 v_student_match_count integer:=0; v_student_class_name text:=null; v_account_authorized boolean:=false;
begin
 if p_auth_user_id is null then
  if coalesce(pg_catalog.btrim(p_school_code),'')='' or coalesce(pg_catalog.cardinality(p_username_variants),0)=0
   or coalesce(pg_catalog.cardinality(p_role_aliases),0)=0 then
   raise exception using errcode='22023',message='Invalid school login lookup arguments';
  end if;
  select count(*)::integer into v_school_count from public.schools s
   where s.status='active' and upper(pg_catalog.btrim(coalesce(s.school_code,'')))=upper(pg_catalog.btrim(p_school_code));
  if v_school_count=1 then
   select s.id,pg_catalog.jsonb_build_object('id',s.id,'name',s.name,'school_code',s.school_code,'status',s.status)
    into v_school_id,v_school from public.schools s where s.status='active'
    and upper(pg_catalog.btrim(coalesce(s.school_code,'')))=upper(pg_catalog.btrim(p_school_code)) limit 1;
   select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('email',a.email,'username',a.username,
    'national_code',a.national_code,'display_name',a.display_name,'role',a.role,'auth_user_id',a.auth_user_id,
    'tenant_school_id',a.tenant_school_id)),'[]'::jsonb) into v_accounts
    from (select a.email,a.username,a.national_code,a.display_name,a.role,a.auth_user_id,a.tenant_school_id
     from public.account_settings a where a.tenant_school_id=v_school_id
     and a.username=any(p_username_variants) and a.role=any(p_role_aliases) limit 10) a;
  end if;
  return pg_catalog.jsonb_build_object('school_count',v_school_count,'school',v_school,'accounts',v_accounts);
 end if;
 if p_school_id is null or coalesce(pg_catalog.cardinality(p_role_aliases),0)=0
  or coalesce(p_requested_role,'') not in ('manager','deputy','teacher','parent','student','counselor') then
  raise exception using errcode='22023',message='Invalid school access verification arguments';
 end if;
 select exists(select 1 from public.account_settings a where a.auth_user_id=p_auth_user_id
  and a.tenant_school_id=p_school_id and a.role=any(p_role_aliases)) into v_account_authorized;
 select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('role',m.role,'school_id',m.school_id)),'[]'::jsonb)
  into v_memberships from (select m.role,m.school_id from public.school_memberships m
  where m.auth_user_id=p_auth_user_id and m.is_active=true and m.school_id=p_school_id limit 20) m;
 if p_require_active_subscription then
  select exists(select 1 from public.school_subscriptions ss where ss.school_id=p_school_id
   and ss.status in ('active','past_due') and now()>=ss.starts_at
   and now()<=ss.ends_at+make_interval(days=>greatest(ss.grace_days,0))) into v_subscription_active;
 end if;
 if p_requested_role='student' and coalesce(pg_catalog.btrim(p_national_code),'')<>'' then
  select count(*)::integer,(array_agg(x.class_name))[1] into v_student_match_count,v_student_class_name
   from (select st.class_name from public.students st where st.tenant_school_id=p_school_id
    and st.national_code=p_national_code limit 2) x;
  if v_student_match_count=0 then
   select count(*)::integer,(array_agg(x.class_name))[1] into v_student_match_count,v_student_class_name
    from (select st.class_name from public.students st where st.tenant_school_id=p_school_id
     and regexp_replace(coalesce(st.national_code,''),'[^0-9]','','g')=
         regexp_replace(coalesce(p_national_code,''),'[^0-9]','','g') limit 2) x;
  end if;
 end if;
 return pg_catalog.jsonb_build_object('account_authorized',v_account_authorized,'memberships',v_memberships,
  'subscription_active',v_subscription_active,'student_match_count',v_student_match_count,
  'student_class_name',v_student_class_name);
end;
$function$;

revoke all on function public.resolve_school_portal_login(text,text[],text[],uuid,uuid,text,boolean,text) from public,anon,authenticated;
grant execute on function public.resolve_school_portal_login(text,text[],text[],uuid,uuid,text,boolean,text) to service_role;

-- Synthetic, non-production test school only; no Auth user or personal records.
insert into public.schools(slug,name,school_code,status,online_class_enabled)
values('frahoosh-staging-synthetic','Frahoosh Staging Synthetic School','STAGE-TEST-001','active',false)
on conflict (slug) do update set name=excluded.name,school_code=excluded.school_code,status='active',online_class_enabled=false;
