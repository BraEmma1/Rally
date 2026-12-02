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
BEGIN
  IF NOT public.is_org_member(p_organization_id) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Task access denied.';
  END IF;
  v_admin := public.is_org_admin(p_organization_id);

  IF p_action <> 'create' THEN
    SELECT * INTO v_task FROM public.organization_tasks
    WHERE id = p_task_id AND organization_id = p_organization_id FOR UPDATE;
    v_manager := coalesce(public.can_manage_event(v_task.event_id), false) AND v_task.event_id IS NOT NULL;
    v_assignee := v_task.assignee_id IS NOT DISTINCT FROM v_actor AND (v_task.event_id IS NULL OR v_manager);
    IF v_task.id IS NULL OR NOT (v_admin OR v_manager OR v_assignee) THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Task access denied.';
    END IF;
    IF v_task.event_id IS NOT NULL THEN
      SELECT archived_at INTO v_archived FROM public.events WHERE id = v_task.event_id FOR SHARE;
      IF v_archived IS NOT NULL THEN
        RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'This archived event task is read-only.';
      END IF;
    END IF;
  END IF;

  IF p_action IN ('create', 'edit') THEN
    IF p_action = 'edit' AND NOT (v_admin OR v_manager) THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Task management access denied.';
    END IF;
    v_event := nullif(p_payload->>'eventId', '')::uuid;
    v_department := nullif(p_payload->>'departmentId', '')::uuid;
    v_person := nullif(p_payload->>'personId', '')::uuid;
    -- Moving a task would also disclose its prior instructions and discussion
    -- to the destination audience. Keep the task and its history in one scope.
    IF p_action = 'edit' AND v_event IS DISTINCT FROM v_task.event_id THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'The event is fixed when a task is created.';
    END IF;
    IF p_action = 'edit' AND v_task.status = 'In Review'
      AND (v_department, v_person) IS DISTINCT FROM (v_task.department_id, v_task.assignee_id) THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'Assignments are locked while a task is in review.';
    END IF;
    IF NOT v_admin AND (v_event IS NULL OR NOT public.can_manage_event(v_event)) THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Choose an event you manage.';
    END IF;
    IF v_event IS NOT NULL THEN
      PERFORM 1 FROM public.events WHERE id = v_event AND organization_id = p_organization_id
        AND archived_at IS NULL FOR SHARE;
      IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Choose an active event in this organization.';
      END IF;
    END IF;
    IF v_department IS NOT NULL AND (v_department IS DISTINCT FROM v_task.department_id OR
      (v_person IS NOT NULL AND v_person IS DISTINCT FROM v_task.assignee_id)) THEN
      PERFORM 1 FROM public.organization_departments WHERE id = v_department AND organization_id = p_organization_id
        AND archived_at IS NULL FOR SHARE;
      IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Choose an active department in this organization.';
      END IF;
      IF NOT v_admin THEN
        PERFORM 1 FROM public.organization_department_events WHERE department_id = v_department AND event_id = v_event FOR SHARE;
        IF NOT FOUND THEN
          RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Choose a department linked to this event.';
        END IF;
      END IF;
      IF v_person IS NOT NULL THEN
        PERFORM 1 FROM public.organization_department_members WHERE department_id = v_department AND user_id = v_person FOR SHARE;
        IF NOT FOUND THEN
          RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Choose a staff member in the selected department.';
        END IF;
      END IF;
    END IF;
    IF v_person IS NOT NULL AND (v_person IS DISTINCT FROM v_task.assignee_id OR v_event IS DISTINCT FROM v_task.event_id) THEN
      PERFORM 1 FROM public.organization_members m JOIN public.user_accounts a ON a.user_id = m.user_id
      WHERE m.organization_id = p_organization_id AND m.user_id = v_person AND a.status = 'active'
        AND (v_event IS NULL OR m.role IN ('owner', 'admin') OR EXISTS (
          SELECT 1 FROM public.event_team et WHERE et.event_id = v_event AND et.user_id = v_person
        )) FOR SHARE OF m, a;
      IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Choose active staff with access to this task’s workspace and event.';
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

COMMIT;
