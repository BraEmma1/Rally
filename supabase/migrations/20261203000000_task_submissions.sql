BEGIN;

CREATE UNIQUE INDEX organization_tasks_org_id_unique ON public.organization_tasks(organization_id, id);

CREATE TABLE public.organization_task_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  task_id uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  description text NOT NULL CHECK (char_length(description) BETWEEN 1 AND 8000),
  supporting_links text[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Approved', 'Changes Requested')),
  submitted_by uuid NOT NULL,
  submitted_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  reviewed_by uuid,
  reviewed_at timestamptz,
  feedback text,
  FOREIGN KEY (organization_id, task_id) REFERENCES public.organization_tasks(organization_id, id) ON DELETE CASCADE,
  UNIQUE (organization_id, task_id, version),
  CHECK ((status = 'Pending' AND reviewed_by IS NULL AND reviewed_at IS NULL AND feedback IS NULL)
    OR (status <> 'Pending' AND reviewed_by IS NOT NULL AND reviewed_by <> submitted_by AND reviewed_at IS NOT NULL)),
  CHECK (status <> 'Changes Requested' OR (feedback IS NOT NULL AND feedback ~ '[^[:space:]]'))
);
CREATE UNIQUE INDEX organization_task_submissions_one_pending
  ON public.organization_task_submissions(task_id) WHERE status = 'Pending';
CREATE INDEX organization_task_submissions_queue
  ON public.organization_task_submissions(organization_id, submitted_at DESC, id);

ALTER TABLE public.organization_task_submissions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.organization_task_submissions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.organization_task_submissions TO authenticated;
CREATE POLICY task_submission_read ON public.organization_task_submissions FOR SELECT TO authenticated USING (
  EXISTS (SELECT 1 FROM public.organization_tasks t
    WHERE t.id = task_id AND t.organization_id = organization_task_submissions.organization_id)
);

-- An existing task's event is fixed. Follow B03's event, actor account,
-- actor membership, event-team, then task order, before locking its submission.
-- This operation changes neither department nor assignee relationships.
CREATE FUNCTION public.change_task_submission(
  p_organization_id uuid, p_task_id uuid, p_submission_id uuid, p_action text,
  p_description text DEFAULT NULL, p_links text[] DEFAULT '{}', p_feedback text DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_event uuid;
  v_archived timestamptz;
  v_event_access boolean := false;
  v_admin boolean;
  v_task public.organization_tasks%ROWTYPE;
  v_submission public.organization_task_submissions%ROWTYPE;
  v_status text;
  v_text text;
  v_feedback text;
BEGIN
  IF NOT public.is_org_member(p_organization_id) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Submission access denied.';
  END IF;
  SELECT event_id INTO v_event FROM public.organization_tasks
    WHERE organization_id = p_organization_id AND id = p_task_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Submission access denied.';
  END IF;
  IF v_event IS NOT NULL THEN
    SELECT archived_at INTO v_archived FROM public.events
      WHERE id = v_event AND organization_id = p_organization_id FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Submission access denied.';
    END IF;
  END IF;
  PERFORM 1 FROM public.user_accounts WHERE user_id = v_actor AND status = 'active' FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Submission access denied.';
  END IF;
  PERFORM 1 FROM public.organization_members
    WHERE organization_id = p_organization_id AND user_id = v_actor FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Submission access denied.';
  END IF;
  IF v_event IS NOT NULL THEN
    PERFORM 1 FROM public.event_team WHERE event_id = v_event AND user_id = v_actor FOR SHARE;
    v_event_access := FOUND;
  END IF;
  SELECT * INTO v_task FROM public.organization_tasks
    WHERE organization_id = p_organization_id AND id = p_task_id FOR UPDATE;
  IF NOT FOUND OR v_task.event_id IS DISTINCT FROM v_event THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Submission access denied.';
  END IF;
  v_admin := public.is_org_admin(p_organization_id);
  v_event_access := v_event_access AND public.can_manage_event(v_event);

  IF p_action = 'submit' THEN
    IF v_task.assignee_id IS DISTINCT FROM v_actor OR (v_event IS NOT NULL AND NOT (v_admin OR v_event_access)) THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Only the current eligible assignee can submit work.';
    END IF;
  ELSIF p_action IN ('approve', 'request-changes') THEN
    IF NOT (v_admin OR v_event_access) THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Review access denied.';
    END IF;
  ELSE
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Unsupported submission action.';
  END IF;
  IF v_archived IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'This archived event task is read-only.';
  END IF;

  SELECT * INTO v_submission FROM public.organization_task_submissions
    WHERE organization_id = p_organization_id AND task_id = p_task_id
    ORDER BY version DESC LIMIT 1 FOR UPDATE;
  IF p_action = 'submit' THEN
    IF v_submission.id IS DISTINCT FROM p_submission_id OR NOT coalesce((
      (v_task.status = 'In Progress' AND v_submission.id IS NULL)
      OR (v_task.status = 'Changes Requested' AND v_submission.status = 'Changes Requested')
    ), false) THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'The task is no longer ready for this submission. Refresh and try again.';
    END IF;
    v_text := regexp_replace(coalesce(p_description, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g');
    IF char_length(v_text) NOT BETWEEN 1 AND 8000 THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Enter a work description of 1 to 8,000 characters.';
    END IF;
    IF coalesce(array_ndims(p_links), 0) > 1 OR coalesce(cardinality(p_links), 0) > 10 OR EXISTS (
      SELECT 1 FROM unnest(p_links) AS link(value)
      WHERE value IS NULL OR char_length(value) > 2048
        OR value !~ '^https://([a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?\.)+[a-zA-Z]{2,}(/[a-zA-Z0-9._~!$&()*+,;=:@%/-]*)?$'
    ) THEN
      RAISE EXCEPTION USING ERRCODE = '23514',
        MESSAGE = 'Use up to 10 HTTPS supporting links without credentials, query strings, or fragments.';
    END IF;
    INSERT INTO public.organization_task_submissions(
      organization_id, task_id, version, description, supporting_links, submitted_by, submitted_at
    ) VALUES (
      p_organization_id, p_task_id, coalesce(v_submission.version, 0) + 1,
      v_text, coalesce(p_links, '{}'), v_actor, clock_timestamp()
    );
    v_status := 'In Review';
  ELSE
    IF v_submission.id IS NULL OR v_submission.id IS DISTINCT FROM p_submission_id
      OR v_submission.status <> 'Pending' OR v_task.status <> 'In Review' THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'This submission is no longer pending.';
    END IF;
    IF v_submission.submitted_by = v_actor THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'You cannot review your own submission.';
    END IF;
    v_feedback := nullif(regexp_replace(coalesce(p_feedback, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
    IF char_length(v_feedback) > 4000 OR (p_action = 'request-changes' AND v_feedback IS NULL) THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Describe the changes required in up to 4,000 characters.';
    END IF;
    UPDATE public.organization_task_submissions
    SET status = CASE WHEN p_action = 'approve' THEN 'Approved' ELSE 'Changes Requested' END,
      reviewed_by = v_actor, reviewed_at = clock_timestamp(), feedback = v_feedback
    WHERE id = v_submission.id;
    v_status := CASE WHEN p_action = 'approve' THEN 'Completed' ELSE 'Changes Requested' END;
  END IF;

  UPDATE public.organization_tasks SET status = v_status WHERE id = p_task_id;
END;
$$;
REVOKE ALL ON FUNCTION public.change_task_submission(uuid, uuid, uuid, text, text, text[], text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.change_task_submission(uuid, uuid, uuid, text, text, text[], text)
  TO authenticated;
CREATE OR REPLACE FUNCTION public.record_organization_task_change() RETURNS trigger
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
      CASE WHEN OLD.status = 'In Progress' AND NEW.status = 'In Review' THEN 'Submitted work for review'
        WHEN OLD.status = 'Changes Requested' AND NEW.status = 'In Review' THEN 'Resubmitted work for review'
        WHEN OLD.status = 'In Review' AND NEW.status = 'Completed' THEN 'Approved submission'
        WHEN OLD.status = 'In Review' AND NEW.status = 'Changes Requested' THEN 'Requested changes to submission'
        WHEN OLD.status <> NEW.status THEN 'Moved to ' || NEW.status
        WHEN OLD.assignee_id IS DISTINCT FROM NEW.assignee_id THEN 'Changed individual assignment'
        ELSE 'Updated task details' END,
      jsonb_build_object('before', to_jsonb(OLD), 'after', to_jsonb(NEW)));
  END IF;
  RETURN NULL;
END;
$$;

COMMIT;
