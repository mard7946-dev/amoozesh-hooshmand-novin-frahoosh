-- Preserve student history by default. Permanent deletion is allowed only
-- when no table has a foreign-key row pointing at this student's primary key.
alter table public.students
  add column if not exists archived_at timestamptz;

create index if not exists students_tenant_archived_idx
  on public.students (tenant_school_id, archived_at);

create or replace function public.admin_delete_student_if_unreferenced(
  p_student_id text,
  p_school_id text
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  student_pk text;
  fk record;
  has_rows boolean;
begin
  if p_student_id is null or length(trim(p_student_id)) = 0
     or p_school_id is null or length(trim(p_school_id)) = 0 then
    return jsonb_build_object('ok', false, 'message', 'شناسه پرونده یا مدرسه معتبر نیست.');
  end if;

  select s.id::text into student_pk
  from public.students s
  where s.id::text = p_student_id and s.tenant_school_id::text = p_school_id
  limit 1;

  if student_pk is null then
    return jsonb_build_object('ok', false, 'message', 'پرونده در مدرسه شما پیدا نشد.');
  end if;

  for fk in
    select ns.nspname as child_schema, child.relname as child_table,
           child_col.attname as child_column
    from pg_constraint c
    join pg_class parent on parent.oid = c.confrelid
    join pg_namespace pns on pns.oid = parent.relnamespace
    join pg_class child on child.oid = c.conrelid
    join pg_namespace ns on ns.oid = child.relnamespace
    cross join lateral unnest(c.conkey, c.confkey) with ordinality as keymap(child_attnum, parent_attnum, ord)
    join pg_attribute parent_col on parent_col.attrelid = parent.oid and parent_col.attnum = keymap.parent_attnum
    join pg_attribute child_col on child_col.attrelid = child.oid and child_col.attnum = keymap.child_attnum
    where c.contype = 'f'
      and pns.nspname = 'public'
      and parent.relname = 'students'
      and parent_col.attname = 'id'
      and ns.nspname not in ('pg_catalog', 'information_schema')
  loop
    execute format(
      'select exists(select 1 from %I.%I where %I::text = $1)',
      fk.child_schema, fk.child_table, fk.child_column
    ) into has_rows using student_pk;
    if has_rows then
      return jsonb_build_object(
        'ok', false,
        'message', 'این پرونده سوابق وابسته دارد (از جمله سوابق آموزشی، امتحانی یا حضور‌وغیاب)؛ حذف دائمی متوقف شد. برای حفظ سوابق، پرونده را بایگانی کنید.',
        'blocked_by', fk.child_schema || '.' || fk.child_table
      );
    end if;
  end loop;

  delete from public.students
  where id::text = student_pk and tenant_school_id::text = p_school_id;

  if not found then
    return jsonb_build_object('ok', false, 'message', 'پرونده حذف نشد؛ دوباره بررسی کنید.');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.admin_delete_student_if_unreferenced(text, text) from public, anon, authenticated;
grant execute on function public.admin_delete_student_if_unreferenced(text, text) to service_role;
