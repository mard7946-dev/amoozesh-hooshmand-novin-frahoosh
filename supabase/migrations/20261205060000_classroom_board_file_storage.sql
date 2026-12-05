-- Private storage for classroom teaching-board attachments.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'classroom-board-files',
  'classroom-board-files',
  false,
  5242880,
  array['image/jpeg','image/png','image/webp','application/pdf']
)
on conflict (id) do update
set public = false,
    file_size_limit = 5242880,
    allowed_mime_types = excluded.allowed_mime_types;

-- Storage access is performed only by the authenticated classroom-board-files Edge Function
-- using the service role after classroom-authorize validates the caller and room.
