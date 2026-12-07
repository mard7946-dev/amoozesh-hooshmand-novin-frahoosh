-- Keep classroom attachments private while allowing common teaching documents.
-- Match the 15 MiB limit enforced by classroom-files and the classroom UI.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'classroom-board-files', 'classroom-board-files', false, 15728640,
  array['application/pdf','image/jpeg','image/png','image/webp','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/vnd.openxmlformats-officedocument.presentationml.presentation','text/plain']
)
on conflict (id) do update
set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
