-- Count unique guest browser sessions, not repeated reconnects to the same invitation.
-- A session identifier is hashed server-side and scoped to one invitation.
create table if not exists public.classroom_guest_invite_sessions (
  invite_id uuid not null references public.classroom_guest_invites(id) on delete cascade,
  session_hash text not null check (session_hash ~ '^[0-9a-f]{64}$'),
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  primary key (invite_id, session_hash)
);

create index if not exists classroom_guest_invite_sessions_last_seen_idx
  on public.classroom_guest_invite_sessions (last_seen_at desc);

alter table public.classroom_guest_invite_sessions enable row level security;
revoke all on public.classroom_guest_invite_sessions from anon, authenticated;
grant all on public.classroom_guest_invite_sessions to service_role;

-- Start distinct-session accounting from this migration for still-active links.
-- Prior use_count values counted reconnects as entries, so they cannot be mapped
-- back to distinct browsers and would otherwise lock out already-authorized guests.
update public.classroom_guest_invites as invite
   set use_count = 0
 where invite.revoked_at is null
   and invite.expires_at > now()
   and exists (
     select 1
       from public.classroom_ad_hoc_meetings meeting
      where meeting.id = invite.meeting_id
        and meeting.tenant_school_id = invite.tenant_school_id
        and meeting.status = 'active'
   );

drop function if exists public.claim_classroom_guest_invite(text);

create or replace function public.claim_classroom_guest_invite(
  p_token_hash text,
  p_guest_session_hash text
)
returns setof public.classroom_guest_invites
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_invite public.classroom_guest_invites%rowtype;
  v_existing boolean;
begin
  if p_token_hash !~ '^[0-9a-f]{64}$'
     or p_guest_session_hash !~ '^[0-9a-f]{64}$' then
    return;
  end if;

  select * into v_invite
    from public.classroom_guest_invites
   where token_hash = p_token_hash
     and revoked_at is null
     and expires_at > now();

  if not found then
    return;
  end if;

  -- Serialize claims for this invitation so concurrent first-time joins cannot
  -- overrun the ten-distinct-guest limit.
  perform 1
    from public.classroom_guest_invites
   where id = v_invite.id
   for update;

  select * into v_invite
    from public.classroom_guest_invites
   where id = v_invite.id
     and revoked_at is null
     and expires_at > now();

  if not found then
    return;
  end if;

  select exists (
    select 1 from public.classroom_guest_invite_sessions
     where invite_id = v_invite.id
       and session_hash = p_guest_session_hash
  ) into v_existing;

  if v_existing then
    update public.classroom_guest_invite_sessions
       set last_seen_at = now()
     where invite_id = v_invite.id
       and session_hash = p_guest_session_hash;
  else
    if v_invite.use_count >= v_invite.max_uses then
      return;
    end if;

    insert into public.classroom_guest_invite_sessions(invite_id, session_hash)
    values (v_invite.id, p_guest_session_hash);

    update public.classroom_guest_invites
       set use_count = use_count + 1
     where id = v_invite.id
     returning * into v_invite;
  end if;

  return next v_invite;
end;
$$;

revoke all on function public.claim_classroom_guest_invite(text, text) from public, anon, authenticated;
grant execute on function public.claim_classroom_guest_invite(text, text) to service_role;

comment on table public.classroom_guest_invite_sessions is
  'Distinct browser guest sessions per invitation. Reconnecting with the same invitation-scoped session does not consume another guest slot.';
