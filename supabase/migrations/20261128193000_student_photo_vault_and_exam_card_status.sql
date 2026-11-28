-- Private student photo vault and support the published-plan editing state.
-- Photos are uploaded and signed only by the exam-planner Edge Function using its service role.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('student-photos', 'student-photos', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
set public = false,
    file_size_limit = 5242880,
    allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

alter table public.school_exam_plans
  drop constraint if exists school_exam_plans_status_check;

alter table public.school_exam_plans
  add constraint school_exam_plans_status_check
  check (status = any (array['draft'::text, 'published'::text, 'editing'::text]));
