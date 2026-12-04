-- Student exam cards remain private until the school manager explicitly releases them.
alter table public.school_exam_plans
  add column if not exists student_cards_released boolean not null default false;

comment on column public.school_exam_plans.student_cards_released is
  'When true, authenticated students may view only their own entry card for this published plan.';
