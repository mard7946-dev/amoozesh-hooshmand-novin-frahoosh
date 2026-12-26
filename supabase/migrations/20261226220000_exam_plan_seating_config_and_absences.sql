alter table public.school_exam_plans
  add column if not exists seating_config jsonb not null
    default '{"hall_count":8,"seats_per_hall":30,"rows_per_hall":3,"seats_per_row":10}'::jsonb,
  add column if not exists excluded_student_ids jsonb not null default '[]'::jsonb;

comment on column public.school_exam_plans.seating_config is
  'Plan-specific physical exam seating layout; default is eight halls with thirty seats each, three rows and ten seats per row.';
comment on column public.school_exam_plans.excluded_student_ids is
  'School-scoped student IDs excluded from this exam plan because they will not attend; excluded students receive no seat or entry card.';
