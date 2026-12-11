-- Preserve manager-controlled 50-minute classroom activations for FRAH001.
-- The legacy minute-by-minute scheduler must not overwrite this school's
-- activated_at values or close its rooms using weekly bell-time rules.

CREATE OR REPLACE FUNCTION public.refresh_online_class_statuses()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_now timestamp with time zone := now();
  v_today date := (now() at time zone 'Asia/Tehran')::date;
  v_weekday text := extract(dow from (now() at time zone 'Asia/Tehran'))::integer::text;
  v_manual_school_id uuid;
  cids integer[];
BEGIN
  SELECT s.id
    INTO v_manual_school_id
  FROM public.schools s
  WHERE s.school_code = 'FRAH001'
  LIMIT 1;

  -- Keep legacy bell-based room scheduling for every other school.
  UPDATE public.online_classes c
  SET start_at = ((v_today + w.start_time) at time zone 'Asia/Tehran'),
      end_at = ((v_today + w.end_time) at time zone 'Asia/Tehran'),
      auto_activate = true,
      auto_close = true,
      status = CASE
        WHEN v_now < ((v_today + w.start_time) at time zone 'Asia/Tehran') THEN 'pending'
        WHEN v_now >= ((v_today + w.end_time) at time zone 'Asia/Tehran') THEN c.status
        ELSE 'active'
      END
  FROM public.weekly_schedule_entries w
  WHERE w.online_class_id = c.id
    AND w.weekday = v_weekday
    AND w.start_time IS NOT NULL
    AND w.end_time IS NOT NULL
    AND w.day_enabled
    AND (v_manual_school_id IS NULL OR w.tenant_school_id IS DISTINCT FROM v_manual_school_id)
    AND (v_manual_school_id IS NULL OR c.tenant_school_id IS DISTINCT FROM v_manual_school_id);

  -- The legacy scheduler owns activated_at only for non-manual schools.
  -- FRAH001 timestamps are written by the manager and expire by the
  -- 50-minute authorization check, not by this minute-based bell scheduler.
  UPDATE public.weekly_schedule_entries w
  SET activated_at = CASE
    WHEN w.weekday = v_weekday
      AND v_now >= ((v_today + w.start_time) at time zone 'Asia/Tehran')
      AND v_now < ((v_today + w.end_time) at time zone 'Asia/Tehran')
      AND w.day_enabled
    THEN coalesce(w.activated_at, v_now)
    ELSE NULL
  END
  WHERE w.start_time IS NOT NULL
    AND w.end_time IS NOT NULL
    AND (v_manual_school_id IS NULL OR w.tenant_school_id IS DISTINCT FROM v_manual_school_id);

  UPDATE public.online_classes c
  SET start_at = NULL,
      end_at = NULL,
      status = CASE WHEN EXISTS (
        SELECT 1
        FROM public.online_class_sessions s
        WHERE s.class_id = c.id
          AND nullif(btrim(coalesce(s.ended_at, '')), '') IS NULL
      ) THEN 'active' ELSE 'pending' END
  WHERE (v_manual_school_id IS NULL OR c.tenant_school_id IS DISTINCT FROM v_manual_school_id)
    AND EXISTS (
      SELECT 1
      FROM public.weekly_schedule_entries w
      WHERE w.online_class_id = c.id
        AND w.start_time IS NOT NULL
        AND w.end_time IS NOT NULL
        AND w.day_enabled
        AND (v_manual_school_id IS NULL OR w.tenant_school_id IS DISTINCT FROM v_manual_school_id)
    )
    AND NOT EXISTS (
      SELECT 1
      FROM public.weekly_schedule_entries w
      WHERE w.online_class_id = c.id
        AND w.weekday = v_weekday
        AND w.start_time IS NOT NULL
        AND w.end_time IS NOT NULL
        AND (v_manual_school_id IS NULL OR w.tenant_school_id IS DISTINCT FROM v_manual_school_id)
    );

  SELECT array_agg(c.id)
    INTO cids
  FROM public.online_classes c
  WHERE c.auto_close
    AND c.end_at IS NOT NULL
    AND c.end_at <= v_now
    AND c.status <> 'closed'
    AND (v_manual_school_id IS NULL OR c.tenant_school_id IS DISTINCT FROM v_manual_school_id)
    AND NOT EXISTS (
      SELECT 1
      FROM public.weekly_schedule_entries w
      WHERE w.online_class_id = c.id
        AND w.tenant_school_id = v_manual_school_id
    );

  UPDATE public.online_classes c
  SET status = 'closed'
  WHERE c.auto_close
    AND c.end_at IS NOT NULL
    AND c.end_at <= v_now
    AND (v_manual_school_id IS NULL OR c.tenant_school_id IS DISTINCT FROM v_manual_school_id)
    AND NOT EXISTS (
      SELECT 1
      FROM public.weekly_schedule_entries w
      WHERE w.online_class_id = c.id
        AND w.tenant_school_id = v_manual_school_id
    );

  IF cids IS NOT NULL THEN
    UPDATE public.online_class_sessions
    SET ended_at = v_now::text
    WHERE class_id = ANY(cids)
      AND nullif(btrim(coalesce(ended_at, '')), '') IS NULL;
  END IF;

  UPDATE public.online_classes c
  SET status = 'active'
  WHERE c.auto_activate
    AND c.start_at IS NOT NULL
    AND c.start_at <= v_now
    AND (c.end_at IS NULL OR c.end_at > v_now)
    AND c.status <> 'closed'
    AND (v_manual_school_id IS NULL OR c.tenant_school_id IS DISTINCT FROM v_manual_school_id)
    AND NOT EXISTS (
      SELECT 1
      FROM public.weekly_schedule_entries w
      WHERE w.online_class_id = c.id
        AND w.tenant_school_id = v_manual_school_id
    );
END;
$function$;
