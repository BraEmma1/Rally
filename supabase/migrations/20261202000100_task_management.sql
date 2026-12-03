BEGIN;

CREATE TABLE public.organization_tasks (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  department_id uuid,
  assignee_id uuid,
  event_id uuid,
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 140),
  description text NOT NULL DEFAULT '',
  priority text NOT NULL DEFAULT 'Normal' CHECK (priority IN ('Low', 'Normal', 'High', 'Urgent')),
  due_date date,
  status text NOT NULL DEFAULT 'To Do'
    CHECK (status IN ('To Do', 'In Progress', 'In Review', 'Changes Requested', 'Completed')),
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  FOREIGN KEY (organization_id, department_id)
    REFERENCES public.organization_departments(organization_id, id) ON DELETE SET NULL (department_id),
  FOREIGN KEY (organization_id, assignee_id)
    REFERENCES public.organization_members(organization_id, user_id) ON DELETE SET NULL (assignee_id),
  FOREIGN KEY (department_id, assignee_id)
    REFERENCES public.organization_department_members(department_id, user_id) ON DELETE SET NULL (assignee_id),
  FOREIGN KEY (organization_id, event_id)
    REFERENCES public.events(organization_id, id)
);

CREATE INDEX organization_tasks_department ON public.organization_tasks(organization_id, department_id);
CREATE INDEX organization_tasks_department_assignee ON public.organization_tasks(department_id, assignee_id);
CREATE INDEX organization_tasks_assignee ON public.organization_tasks(organization_id, assignee_id);
CREATE INDEX organization_tasks_event ON public.organization_tasks(organization_id, event_id);

CREATE TABLE public.organization_task_checklist (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL REFERENCES public.organization_tasks(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 500),
  done boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp()
);
CREATE INDEX organization_task_checklist_task ON public.organization_task_checklist(task_id);

-- Comments and progress updates are distinct, immutable activity entries.
CREATE TABLE public.organization_task_activity (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL REFERENCES public.organization_tasks(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('created', 'edited', 'status', 'check', 'check-add', 'comment', 'progress')),
  actor_id uuid,
  message text NOT NULL CHECK (char_length(btrim(message)) BETWEEN 1 AND 4000),
  changes jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp()
);
CREATE INDEX organization_task_activity_task ON public.organization_task_activity(task_id, created_at DESC);

ALTER TABLE public.organization_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_task_checklist ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_task_activity ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.organization_tasks, public.organization_task_checklist, public.organization_task_activity
  FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.organization_tasks, public.organization_task_checklist, public.organization_task_activity
  TO authenticated;

CREATE POLICY task_read ON public.organization_tasks FOR SELECT TO authenticated USING (
  public.is_org_admin(organization_id)
  OR (event_id IS NOT NULL AND public.can_manage_event(event_id))
  OR (event_id IS NULL AND assignee_id = (SELECT auth.uid()) AND public.is_org_member(organization_id))
);
CREATE POLICY task_checklist_read ON public.organization_task_checklist FOR SELECT TO authenticated USING (
  EXISTS (SELECT 1 FROM public.organization_tasks t WHERE t.id = task_id)
);
CREATE POLICY task_activity_read ON public.organization_task_activity FOR SELECT TO authenticated USING (
  EXISTS (SELECT 1 FROM public.organization_tasks t WHERE t.id = task_id)
);

CREATE FUNCTION public.stamp_organization_task_update() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  NEW.updated_at := statement_timestamp();
  NEW.updated_by := coalesce(auth.uid(), OLD.updated_by);
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.stamp_organization_task_update() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER stamp_organization_task_update BEFORE UPDATE ON public.organization_tasks
  FOR EACH ROW EXECUTE FUNCTION public.stamp_organization_task_update();

-- Records direct task changes as well as FK-driven unassignment on staff removal.
CREATE FUNCTION public.record_organization_task_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.organization_task_activity(task_id, kind, actor_id, message, changes)
    VALUES (NEW.id, 'created', auth.uid(), 'Created task', to_jsonb(NEW));
  ELSIF (OLD.title, OLD.description, OLD.priority, OLD.due_date, OLD.department_id, OLD.assignee_id, OLD.event_id, OLD.status)
    IS DISTINCT FROM
    (NEW.title, NEW.description, NEW.priority, NEW.due_date, NEW.department_id, NEW.assignee_id, NEW.event_id, NEW.status) THEN
    INSERT INTO public.organization_task_activity(task_id, kind, actor_id, message, changes)
    VALUES (NEW.id, CASE WHEN OLD.status <> NEW.status THEN 'status' ELSE 'edited' END, auth.uid(),
      CASE WHEN OLD.status <> NEW.status THEN 'Moved to ' || NEW.status
        WHEN OLD.assignee_id IS DISTINCT FROM NEW.assignee_id THEN 'Changed individual assignment'
        ELSE 'Updated task details' END,
      jsonb_build_object('before', to_jsonb(OLD), 'after', to_jsonb(NEW)));
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.record_organization_task_change() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER record_organization_task_change AFTER INSERT OR UPDATE ON public.organization_tasks
  FOR EACH ROW EXECUTE FUNCTION public.record_organization_task_change();

CREATE FUNCTION public.change_organization_task(
  p_organization_id uuid, p_task_id uuid, p_action text, p_payload jsonb DEFAULT '{}'::jsonb
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_task public.organization_tasks%ROWTYPE;
  v_actor uuid := auth.uid();
  v_admin boolean;
  v_manager boolean;
  v_assignee boolean;
  v_event uuid;
  v_department uuid;
  v_person uuid;
  v_status text;
  v_archived timestamptz;
  v_message text;
  v_checklist_id uuid;
  v_saved_event uuid;
  v_event_exists boolean := false;
  v_department_active boolean;
  v_department_member boolean;
  v_department_event boolean;
  v_active_users uuid[];
  v_member_users uuid[];
  v_event_users uuid[] := '{}';
BEGIN
  -- Cheap early rejection only. Authority below comes from rows locked in this transaction.
  IF NOT public.is_org_member(p_organization_id) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Task access denied.';
  END IF;

  IF p_action IN ('create', 'edit') THEN
    v_event := nullif(p_payload->>'eventId', '')::uuid;
    v_department := nullif(p_payload->>'departmentId', '')::uuid;
    v_person := nullif(p_payload->>'personId', '')::uuid;
  END IF;
  IF p_action <> 'create' THEN
    -- Event scope is immutable. Discover the event key without taking a task lock.
    SELECT event_id INTO v_saved_event FROM public.organization_tasks
    WHERE id = p_task_id AND organization_id = p_organization_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Task access denied.';
    END IF;
  ELSE
    v_saved_event := v_event;
  END IF;

  -- Department writers take the parent before its event/member links. Organization
  -- member removal takes the membership before cascading to task rows. Follow
  -- both paths, and sort rows within each group when actor and assignee differ.
  IF v_department IS NOT NULL THEN
    SELECT archived_at IS NULL INTO v_department_active
    FROM public.organization_departments WHERE id = v_department AND organization_id = p_organization_id FOR SHARE;
  END IF;
  IF v_saved_event IS NOT NULL THEN
    SELECT archived_at INTO v_archived FROM public.events
    WHERE id = v_saved_event AND organization_id = p_organization_id FOR SHARE;
    v_event_exists := FOUND;
  END IF;
  SELECT ARRAY(
    SELECT user_id FROM public.user_accounts
    WHERE user_id IN (v_actor, v_person) AND status = 'active' ORDER BY user_id FOR SHARE
  ) INTO v_active_users;
  SELECT ARRAY(
    SELECT user_id FROM public.organization_members
    WHERE organization_id = p_organization_id AND user_id IN (v_actor, v_person) ORDER BY user_id FOR SHARE
  ) INTO v_member_users;
  IF NOT (v_actor = ANY(v_active_users) AND v_actor = ANY(v_member_users)) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Task access denied.';
  END IF;

  -- Both lookups are under the department parent lock and precede the task lock.
  IF v_department_active IS NOT NULL THEN
    SELECT true INTO v_department_member FROM public.organization_department_members
      WHERE department_id = v_department AND user_id = v_person AND user_id = ANY(v_member_users) FOR SHARE;
    SELECT true INTO v_department_event FROM public.organization_department_events
      WHERE department_id = v_department AND event_id = v_saved_event FOR SHARE;
  END IF;

  IF v_event_exists THEN
    SELECT ARRAY(
      SELECT user_id FROM public.event_team WHERE event_id = v_saved_event
      AND user_id = ANY(v_member_users) ORDER BY user_id FOR SHARE
    ) INTO v_event_users;
  END IF;

  IF p_action <> 'create' THEN
    SELECT * INTO v_task FROM public.organization_tasks
    WHERE id = p_task_id AND organization_id = p_organization_id FOR UPDATE;
    IF NOT FOUND OR v_task.event_id IS DISTINCT FROM v_saved_event THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Task access denied.';
    END IF;
  END IF;

  -- Evaluate authority after the task wait, while the account, membership,
  -- and event-team rows that can grant it are still locked.
  v_admin := public.is_org_admin(p_organization_id);
  v_manager := v_actor = ANY(v_event_users) AND public.can_manage_event(v_saved_event);

  IF p_action <> 'create' THEN
    v_assignee := v_task.assignee_id = v_actor AND v_saved_event IS NULL;
    IF NOT (v_admin OR v_manager OR coalesce(v_assignee, false)) THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Task access denied.';
    END IF;
    IF v_archived IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'This archived event task is read-only.';
    END IF;
  END IF;

  IF p_action IN ('create', 'edit') THEN
    IF NOT (v_admin OR v_manager) THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Choose an event you manage.';
    END IF;
    IF p_action = 'edit' AND v_event IS DISTINCT FROM v_saved_event THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'The event is fixed when a task is created.';
    END IF;
    IF p_action = 'edit' AND v_task.status = 'In Review'
      AND (v_department, v_person) IS DISTINCT FROM (v_task.department_id, v_task.assignee_id) THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'Assignments are locked while a task is in review.';
    END IF;
    IF v_saved_event IS NOT NULL AND (NOT v_event_exists OR v_archived IS NOT NULL) THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Choose an active event in this organization.';
    END IF;
    IF v_department IS NOT NULL AND (v_department IS DISTINCT FROM v_task.department_id OR
      (v_person IS NOT NULL AND v_person IS DISTINCT FROM v_task.assignee_id)) THEN
      IF v_department_active IS DISTINCT FROM true THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Choose an active department in this organization.';
      END IF;
      IF NOT v_admin AND v_department_event IS DISTINCT FROM true THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Choose a department linked to this event.';
      END IF;
      IF v_person IS NOT NULL AND v_department_member IS DISTINCT FROM true THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Choose a staff member in the selected department.';
      END IF;
    END IF;
    IF v_person IS NOT NULL AND v_person IS DISTINCT FROM v_task.assignee_id THEN
      IF NOT (v_person = ANY(v_active_users) AND v_person = ANY(v_member_users)
        AND (v_saved_event IS NULL OR v_person = ANY(v_event_users) OR EXISTS (
          SELECT 1 FROM public.organization_members
          WHERE organization_id = p_organization_id AND user_id = v_person AND role IN ('owner', 'admin')
        ))) THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Choose active staff with access to this task?s workspace and event.';
      END IF;
    END IF;
    IF p_action = 'create' THEN
      INSERT INTO public.organization_tasks(id, organization_id, department_id, assignee_id, event_id,
        title, description, priority, due_date, created_by, updated_by)
      VALUES (p_task_id, p_organization_id, v_department, v_person, v_event, btrim(p_payload->>'title'),
        coalesce(btrim(p_payload->>'description'), ''), p_payload->>'priority', nullif(p_payload->>'due', '')::date, v_actor, v_actor);
    ELSE
      UPDATE public.organization_tasks SET department_id = v_department, assignee_id = v_person, event_id = v_event,
        title = btrim(p_payload->>'title'), description = coalesce(btrim(p_payload->>'description'), ''),
        priority = p_payload->>'priority', due_date = nullif(p_payload->>'due', '')::date,
        updated_by = v_actor, updated_at = statement_timestamp() WHERE id = p_task_id;
    END IF;
    RETURN;
  END IF;

  IF p_action IN ('status', 'progress', 'check', 'check-add')
    AND v_task.status NOT IN ('To Do', 'In Progress', 'Changes Requested') THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'This task is closed to progress changes.';
  END IF;
  CASE p_action
    WHEN 'status' THEN
      v_status := p_payload->>'status';
      IF NOT coalesce((v_task.status = 'To Do' AND v_status = 'In Progress')
        OR (v_task.status = 'In Progress' AND v_status = 'To Do' AND (v_admin OR v_manager)), false) THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'This task status transition is unavailable.';
      END IF;
      UPDATE public.organization_tasks SET status = v_status,
        updated_by = v_actor, updated_at = statement_timestamp() WHERE id = p_task_id;
      RETURN;
    WHEN 'check-add' THEN
      INSERT INTO public.organization_task_checklist(task_id, title) VALUES (p_task_id, btrim(p_payload->>'text'))
      RETURNING id INTO v_checklist_id;
      v_message := 'Added checklist item: ' || btrim(p_payload->>'text');
    WHEN 'check' THEN
      v_checklist_id := (p_payload->>'itemId')::uuid;
      IF jsonb_typeof(p_payload->'done') IS DISTINCT FROM 'boolean' THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Choose a checklist state.';
      END IF;
      UPDATE public.organization_task_checklist SET done = (p_payload->>'done')::boolean
        WHERE task_id = p_task_id AND id = v_checklist_id AND done <> (p_payload->>'done')::boolean
        RETURNING (CASE WHEN done THEN 'Checked: ' ELSE 'Unchecked: ' END) || title INTO v_message;
      IF NOT FOUND THEN
        IF EXISTS (SELECT 1 FROM public.organization_task_checklist WHERE task_id = p_task_id AND id = v_checklist_id) THEN
          RETURN;
        END IF;
        RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'Checklist item unavailable.';
      END IF;
    WHEN 'comment', 'progress' THEN
      v_message := btrim(p_payload->>'text');
    ELSE
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Unsupported task operation.';
  END CASE;
  UPDATE public.organization_tasks SET updated_by = v_actor, updated_at = statement_timestamp() WHERE id = p_task_id;
  INSERT INTO public.organization_task_activity(task_id, kind, actor_id, message, changes)
  VALUES (p_task_id, p_action, v_actor, v_message,
    CASE WHEN v_checklist_id IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('itemId', v_checklist_id) END);
END;
$$;
REVOKE ALL ON FUNCTION public.change_organization_task(uuid, uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.change_organization_task(uuid, uuid, text, jsonb) TO authenticated;

-- Return a filtered set of existing directory IDs. Only owners and admins
-- may use a department to discover other members. Event managers can check
-- their own eligibility in a department linked to an event they manage.
CREATE FUNCTION public.task_eligible_assignees(p_organization_id uuid, p_department_id uuid, p_event_id uuid)
RETURNS TABLE(user_id uuid) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT m.user_id
  FROM public.organization_members m
  JOIN public.user_accounts a ON a.user_id = m.user_id AND a.status = 'active'
  WHERE m.organization_id = p_organization_id
    AND (public.is_org_admin(p_organization_id) OR (
      p_event_id IS NOT NULL AND public.can_manage_event(p_event_id)
      AND (p_department_id IS NULL OR m.user_id = (SELECT auth.uid()))
    ))
    AND (p_event_id IS NULL OR EXISTS (
      SELECT 1 FROM public.events e
      WHERE e.id = p_event_id AND e.organization_id = p_organization_id AND e.archived_at IS NULL
        AND (m.role IN ('owner', 'admin') OR EXISTS (
          SELECT 1 FROM public.event_team t WHERE t.event_id = e.id AND t.user_id = m.user_id
        ))
    ))
    AND (p_department_id IS NULL OR EXISTS (
      SELECT 1 FROM public.organization_departments d
      JOIN public.organization_department_members dm ON dm.department_id = d.id
      WHERE d.id = p_department_id AND d.organization_id = p_organization_id AND d.archived_at IS NULL
        AND dm.user_id = m.user_id
        AND (public.is_org_admin(p_organization_id) OR EXISTS (
          SELECT 1 FROM public.organization_department_events de WHERE de.department_id = d.id AND de.event_id = p_event_id
        ))
    ))
  ORDER BY m.user_id;
$$;
REVOKE ALL ON FUNCTION public.task_eligible_assignees(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.task_eligible_assignees(uuid, uuid, uuid) TO authenticated;

COMMIT;
