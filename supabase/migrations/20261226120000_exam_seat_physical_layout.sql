-- Store the physical location of each exam seat while preserving the school-wide sequential seat number.
alter table public.exam_seats
  add column if not exists room_no integer,
  add column if not exists row_no integer,
  add column if not exists pair_no integer,
  add column if not exists side text;

comment on column public.exam_seats.room_no is 'Physical exam room number; each room has 30 seats.';
comment on column public.exam_seats.row_no is 'Physical row number within the room (1..3).';
comment on column public.exam_seats.pair_no is 'Adjacent seat-pair number within the row (1..5).';
comment on column public.exam_seats.side is 'Physical side within the adjacent pair: چپ or راست.';
