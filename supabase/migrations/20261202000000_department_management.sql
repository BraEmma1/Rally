BEGIN;

-- PostgreSQL requires a unique parent key for a composite foreign key.
-- Including organization_id prevents a department from following a moved event.
CREATE UNIQUE INDEX events_department_org_id_unique ON public.events (organization_id, id);

CREATE TABLE public.organization_departments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  name_key text GENERATED ALWAYS AS (lower(btrim(regexp_replace(name, '[[:space:]]+', ' ', 'g')))) STORED,
  description text NOT NULL DEFAULT '',
  responsibilities text NOT NULL DEFAULT '',
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT organization_departments_name_nonempty CHECK (name_key <> ''),
  CONSTRAINT organization_departments_org_name_unique UNIQUE (organization_id, name_key),
  UNIQUE (organization_id, id)
);

CREATE TABLE public.organization_department_members (
  organization_id uuid NOT NULL,
  department_id uuid NOT NULL,
  user_id uuid NOT NULL,
  responsibility text NOT NULL DEFAULT '',
  is_lead boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (department_id, user_id),
  FOREIGN KEY (organization_id, department_id)
    REFERENCES public.organization_departments (organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, user_id)
    REFERENCES public.organization_members (organization_id, user_id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX organization_department_members_one_lead
  ON public.organization_department_members (department_id) WHERE is_lead;
CREATE INDEX organization_department_members_org_user
  ON public.organization_department_members (organization_id, user_id);

CREATE TABLE public.organization_department_events (
  organization_id uuid NOT NULL,
  department_id uuid NOT NULL,
  event_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (department_id, event_id),
  FOREIGN KEY (organization_id, department_id)
    REFERENCES public.organization_departments (organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, event_id)
    REFERENCES public.events (organization_id, id) ON DELETE CASCADE
);
CREATE INDEX organization_department_events_org_event
  ON public.organization_department_events (organization_id, event_id);

ALTER TABLE public.organization_departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_department_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_department_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.organization_departments, public.organization_department_members,
  public.organization_department_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.organization_departments, public.organization_department_members,
  public.organization_department_events TO authenticated;

CREATE POLICY department_event_read ON public.organization_department_events
  FOR SELECT TO authenticated USING (public.can_manage_event(event_id));

CREATE POLICY department_read ON public.organization_departments
  FOR SELECT TO authenticated USING (
    public.is_org_admin(organization_id)
    OR EXISTS (
      SELECT 1 FROM public.organization_department_events assignment
      WHERE assignment.department_id = organization_departments.id
        AND assignment.organization_id = organization_departments.organization_id
    )
  );

-- An event assignment confers no access to an organization department roster.
CREATE POLICY department_member_read ON public.organization_department_members
  FOR SELECT TO authenticated USING (public.is_org_admin(organization_id));

-- RPC inventory: change_organization_department(uuid, uuid, text, jsonb)
-- Authenticated only. Active organization owners/admins may mutate their own
-- departments. Clients cannot write the underlying tables.
CREATE FUNCTION public.change_organization_department(
  p_organization_id uuid, p_department_id uuid, p_action text, p_payload jsonb DEFAULT '{}'::jsonb
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_archived timestamptz;
  v_user uuid;
  v_ids uuid[];
  v_name text;
BEGIN
  IF NOT public.is_org_admin(p_organization_id) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Only organization owners and administrators can manage departments.';
  END IF;

  IF p_action IN ('create', 'edit') THEN
    v_name := btrim(regexp_replace(coalesce(p_payload->>'name', ''), '[[:space:]]+', ' ', 'g'));
  END IF;

  IF p_action = 'create' THEN
    INSERT INTO public.organization_departments (id, organization_id, name, description, responsibilities)
    VALUES (p_department_id, p_organization_id, v_name,
      btrim(coalesce(p_payload->>'description', '')), btrim(coalesce(p_payload->>'responsibilities', '')));
    RETURN;
  END IF;

  -- Serialize archive/restore and all edits for this department.
  SELECT d.archived_at INTO v_archived
  FROM public.organization_departments d
  WHERE d.organization_id = p_organization_id AND d.id = p_department_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'Department unavailable.';
  END IF;
  IF NOT public.is_org_admin(p_organization_id) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Department management access has changed.';
  END IF;
  IF v_archived IS NOT NULL AND p_action NOT IN ('archive', 'restore') THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'Restore this department before editing it.';
  END IF;

  IF (p_action = 'archive' AND v_archived IS NOT NULL) OR
     (p_action = 'restore' AND v_archived IS NULL) THEN
    RETURN;
  END IF;
  CASE p_action
    WHEN 'edit' THEN
      UPDATE public.organization_departments
      SET name = v_name, description = btrim(coalesce(p_payload->>'description', '')),
          responsibilities = btrim(coalesce(p_payload->>'responsibilities', ''))
      WHERE id = p_department_id;

    WHEN 'archive' THEN
      UPDATE public.organization_departments SET archived_at = coalesce(archived_at, statement_timestamp())
      WHERE id = p_department_id;

    WHEN 'restore' THEN
      UPDATE public.organization_departments SET archived_at = NULL WHERE id = p_department_id;

    WHEN 'add-members' THEN
      INSERT INTO public.organization_department_members (organization_id, department_id, user_id, responsibility)
      SELECT p_organization_id, p_department_id, value::uuid, btrim(coalesce(p_payload->>'responsibility', ''))
      FROM jsonb_array_elements_text(p_payload->'personIds') AS ids(value)
      ON CONFLICT (department_id, user_id) DO NOTHING;

    WHEN 'remove-member' THEN
      DELETE FROM public.organization_department_members
      WHERE department_id = p_department_id AND user_id = (p_payload->>'personId')::uuid;

    WHEN 'responsibility' THEN
      UPDATE public.organization_department_members
      SET responsibility = btrim(coalesce(p_payload->>'responsibility', '')), updated_at = statement_timestamp()
      WHERE department_id = p_department_id AND user_id = (p_payload->>'personId')::uuid;
      IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'Department member unavailable.';
      END IF;

    WHEN 'lead' THEN
      v_user := (p_payload->>'personId')::uuid;
      UPDATE public.organization_department_members SET is_lead = false, updated_at = statement_timestamp()
      WHERE department_id = p_department_id AND is_lead AND user_id IS DISTINCT FROM v_user;
      IF v_user IS NOT NULL THEN
        UPDATE public.organization_department_members SET is_lead = true, updated_at = statement_timestamp()
        WHERE department_id = p_department_id AND user_id = v_user;
        IF NOT FOUND THEN
          RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'A department lead must be a member of the department.';
        END IF;
      END IF;

    WHEN 'add-events' THEN
      SELECT ARRAY(SELECT DISTINCT value::uuid FROM jsonb_array_elements_text(p_payload->'eventIds') AS ids(value))
      INTO v_ids;
      -- Keep event archival and new assignments from racing.
      PERFORM e.id FROM public.events e
      WHERE e.organization_id = p_organization_id AND e.id = ANY(v_ids) AND e.archived_at IS NULL
      ORDER BY e.id FOR SHARE;
      IF EXISTS (
        SELECT 1 FROM unnest(v_ids) AS ids(id)
        WHERE NOT EXISTS (
          SELECT 1 FROM public.events e
          WHERE e.organization_id = p_organization_id AND e.id = ids.id AND e.archived_at IS NULL
        )
      ) THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Select non-archived events in this organization.';
      END IF;
      INSERT INTO public.organization_department_events (organization_id, department_id, event_id)
      SELECT p_organization_id, p_department_id, id FROM unnest(v_ids) AS ids(id)
      ON CONFLICT (department_id, event_id) DO NOTHING;

    WHEN 'remove-event' THEN
      DELETE FROM public.organization_department_events
      WHERE department_id = p_department_id AND event_id = (p_payload->>'eventId')::uuid;

    ELSE
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Unknown department action.';
  END CASE;

  UPDATE public.organization_departments SET updated_at = statement_timestamp() WHERE id = p_department_id;
END;
$$;

REVOKE ALL ON FUNCTION public.change_organization_department(uuid, uuid, text, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.change_organization_department(uuid, uuid, text, jsonb) TO authenticated;

COMMIT;
