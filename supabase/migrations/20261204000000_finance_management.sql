-- B06 Finance Management.
--
-- Event budgets with department and category allocations, direct expenses,
-- expense requests with review decisions and settlement, expected and received
-- revenue, and an append-only financial activity log. Amounts are integer GHS
-- minor units (pesewas). Organizations, events, departments and memberships
-- remain the source records; every relationship is organization-scoped by a
-- composite foreign key.
--
-- Clients read through RLS, in one consistent snapshot from get_finance_snapshot()
-- (SECURITY INVOKER, so the same policies decide every row), and write only
-- through change_event_finance(), which follows the B03/B04 lock order
-- (departments, event, actor account, actor membership, department-event link,
-- event team, then the finance record) and evaluates authority from the locked rows.
--
-- Creation is idempotent: the client names each new expense, request or revenue
-- record, and the same person resending the same creation (for example after a
-- lost response) gets the original record back instead of a duplicate.
--
-- Business date: payment and receipt dates are calendar dates in Ghana
-- (Africa/Accra, UTC+0 without daylight saving) and may not be later than
-- today there, whatever the server or session time zone.
--
-- Commitment model (and the B07 extension point): an outstanding commitment is
-- an expense request in status 'Approved'. Settlement inserts the actual
-- expense and moves the request to 'Settled' in one transaction, and a deferred
-- constraint trigger checks that a request is 'Settled' exactly when one
-- unvoided expense settles it. B07 can add a 'purchase_order' expense source
-- with its own commitment rows without changing this contract.
BEGIN;

CREATE TABLE public.event_budgets (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  event_id uuid PRIMARY KEY,
  currency text NOT NULL DEFAULT 'GHS' CHECK (currency = 'GHS'),
  total_amount bigint NOT NULL CHECK (total_amount BETWEEN 1 AND 100000000000),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  UNIQUE (organization_id, event_id),
  FOREIGN KEY (organization_id, event_id) REFERENCES public.events(organization_id, id)
);

CREATE TABLE public.event_budget_allocations (
  organization_id uuid NOT NULL,
  event_id uuid NOT NULL,
  department_id uuid NOT NULL,
  category text NOT NULL CHECK (category IN ('Venue', 'Production', 'Marketing', 'Travel', 'Hospitality', 'Other')),
  amount bigint NOT NULL CHECK (amount BETWEEN 1 AND 100000000000),
  PRIMARY KEY (event_id, department_id, category),
  FOREIGN KEY (organization_id, event_id) REFERENCES public.event_budgets(organization_id, event_id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, department_id) REFERENCES public.organization_departments(organization_id, id)
);
CREATE INDEX event_budget_allocations_department ON public.event_budget_allocations(organization_id, department_id);

CREATE TABLE public.finance_expense_requests (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  event_id uuid NOT NULL,
  department_id uuid,
  category text NOT NULL CHECK (category IN ('Venue', 'Production', 'Marketing', 'Travel', 'Hospitality', 'Other')),
  description text NOT NULL CHECK (char_length(description) BETWEEN 1 AND 200 AND description ~ '[^[:space:]]'),
  currency text NOT NULL DEFAULT 'GHS' CHECK (currency = 'GHS'),
  amount bigint NOT NULL CHECK (amount BETWEEN 1 AND 100000000000),
  status text NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Approved', 'Rejected', 'Settled')),
  requested_by uuid NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  reviewed_by uuid,
  reviewed_at timestamptz,
  review_comment text,
  UNIQUE (organization_id, id),
  FOREIGN KEY (organization_id, event_id) REFERENCES public.events(organization_id, id),
  FOREIGN KEY (organization_id, department_id) REFERENCES public.organization_departments(organization_id, id),
  -- A decision is recorded once, by someone other than the requester, with a comment.
  CONSTRAINT finance_expense_requests_decision CHECK (
    (status = 'Pending' AND reviewed_by IS NULL AND reviewed_at IS NULL AND review_comment IS NULL)
    OR (status <> 'Pending' AND reviewed_by IS NOT NULL AND reviewed_by <> requested_by AND reviewed_at IS NOT NULL
      AND char_length(review_comment) BETWEEN 1 AND 2000 AND review_comment ~ '[^[:space:]]')
  )
);
CREATE INDEX finance_expense_requests_event ON public.finance_expense_requests(organization_id, event_id, status);
CREATE INDEX finance_expense_requests_requester ON public.finance_expense_requests(organization_id, requested_by);
CREATE INDEX finance_expense_requests_department ON public.finance_expense_requests(organization_id, department_id);

CREATE TABLE public.finance_expenses (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  event_id uuid NOT NULL,
  department_id uuid,
  category text NOT NULL CHECK (category IN ('Venue', 'Production', 'Marketing', 'Travel', 'Hospitality', 'Other')),
  description text NOT NULL CHECK (char_length(description) BETWEEN 1 AND 200 AND description ~ '[^[:space:]]'),
  currency text NOT NULL DEFAULT 'GHS' CHECK (currency = 'GHS'),
  amount bigint NOT NULL CHECK (amount BETWEEN 1 AND 100000000000),
  paid_on date NOT NULL CHECK (paid_on BETWEEN DATE '2000-01-01' AND DATE '2100-12-31'),
  -- 'direct' or the settlement of an expense request. B07 adds purchase orders.
  source text NOT NULL CHECK (source IN ('direct', 'request')),
  request_id uuid,
  recorded_by uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  voided_at timestamptz,
  voided_by uuid,
  void_reason text,
  FOREIGN KEY (organization_id, event_id) REFERENCES public.events(organization_id, id),
  FOREIGN KEY (organization_id, department_id) REFERENCES public.organization_departments(organization_id, id),
  FOREIGN KEY (organization_id, request_id) REFERENCES public.finance_expense_requests(organization_id, id),
  CONSTRAINT finance_expenses_source CHECK ((source = 'request') = (request_id IS NOT NULL)),
  CONSTRAINT finance_expenses_void CHECK (
    (voided_at IS NULL AND voided_by IS NULL AND void_reason IS NULL)
    OR (voided_at IS NOT NULL AND voided_by IS NOT NULL
      AND char_length(void_reason) BETWEEN 1 AND 2000 AND void_reason ~ '[^[:space:]]')
  )
);
-- One live settlement per request: the database-level guard against double settlement.
CREATE UNIQUE INDEX finance_expenses_one_settlement ON public.finance_expenses(request_id)
  WHERE request_id IS NOT NULL AND voided_at IS NULL;
CREATE INDEX finance_expenses_event ON public.finance_expenses(organization_id, event_id, paid_on DESC);
CREATE INDEX finance_expenses_department ON public.finance_expenses(organization_id, department_id);
CREATE INDEX finance_expenses_request ON public.finance_expenses(organization_id, request_id);

CREATE TABLE public.finance_revenue (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  event_id uuid NOT NULL,
  department_id uuid,
  source text NOT NULL CHECK (source IN ('Sponsorship', 'Ticket sales', 'Other income')),
  description text NOT NULL CHECK (char_length(description) BETWEEN 1 AND 200 AND description ~ '[^[:space:]]'),
  currency text NOT NULL DEFAULT 'GHS' CHECK (currency = 'GHS'),
  amount bigint NOT NULL CHECK (amount BETWEEN 1 AND 100000000000),
  status text NOT NULL DEFAULT 'Expected' CHECK (status IN ('Expected', 'Received')),
  expected_on date NOT NULL CHECK (expected_on BETWEEN DATE '2000-01-01' AND DATE '2100-12-31'),
  received_on date CHECK (received_on BETWEEN DATE '2000-01-01' AND DATE '2100-12-31'),
  received_by uuid,
  received_at timestamptz,
  recorded_by uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  voided_at timestamptz,
  voided_by uuid,
  void_reason text,
  FOREIGN KEY (organization_id, event_id) REFERENCES public.events(organization_id, id),
  FOREIGN KEY (organization_id, department_id) REFERENCES public.organization_departments(organization_id, id),
  CONSTRAINT finance_revenue_receipt CHECK (
    (status = 'Expected' AND received_on IS NULL AND received_by IS NULL AND received_at IS NULL)
    OR (status = 'Received' AND received_on IS NOT NULL AND received_by IS NOT NULL AND received_at IS NOT NULL)
  ),
  CONSTRAINT finance_revenue_void CHECK (
    (voided_at IS NULL AND voided_by IS NULL AND void_reason IS NULL)
    OR (voided_at IS NOT NULL AND voided_by IS NOT NULL
      AND char_length(void_reason) BETWEEN 1 AND 2000 AND void_reason ~ '[^[:space:]]')
  )
);
CREATE INDEX finance_revenue_event ON public.finance_revenue(organization_id, event_id, expected_on DESC);
CREATE INDEX finance_revenue_department ON public.finance_revenue(organization_id, department_id);

-- Append-only history of every financial change, with the actor and any reason.
CREATE TABLE public.finance_activity (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  event_id uuid NOT NULL,
  entity text NOT NULL CHECK (entity IN ('budget', 'expense', 'request', 'revenue')),
  entity_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN (
    'created', 'updated', 'corrected', 'voided', 'submitted', 'approved', 'rejected', 'settled', 'reopened', 'received'
  )),
  actor_id uuid NOT NULL,
  reason text CHECK (reason IS NULL OR char_length(reason) BETWEEN 1 AND 2000),
  before jsonb,
  after jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (organization_id, event_id) REFERENCES public.events(organization_id, id)
);
CREATE INDEX finance_activity_event ON public.finance_activity(organization_id, event_id, created_at DESC);
CREATE INDEX finance_activity_entity ON public.finance_activity(entity_id, created_at DESC);

ALTER TABLE public.event_budgets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_budget_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.finance_expense_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.finance_expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.finance_revenue ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.finance_activity ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.event_budgets, public.event_budget_allocations, public.finance_expense_requests,
  public.finance_expenses, public.finance_revenue, public.finance_activity FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.event_budgets, public.event_budget_allocations, public.finance_expense_requests,
  public.finance_expenses, public.finance_revenue, public.finance_activity TO authenticated;

-- Owners and administrators read the organization's finances. Event management
-- and department leadership confer no financial visibility; a requester reads
-- only their own requests while they remain an organization member.
CREATE POLICY event_budget_read ON public.event_budgets FOR SELECT TO authenticated
  USING (public.is_org_admin(organization_id));
CREATE POLICY event_budget_allocation_read ON public.event_budget_allocations FOR SELECT TO authenticated
  USING (public.is_org_admin(organization_id));
CREATE POLICY finance_expense_read ON public.finance_expenses FOR SELECT TO authenticated
  USING (public.is_org_admin(organization_id));
CREATE POLICY finance_revenue_read ON public.finance_revenue FOR SELECT TO authenticated
  USING (public.is_org_admin(organization_id));
CREATE POLICY finance_request_read ON public.finance_expense_requests FOR SELECT TO authenticated USING (
  public.is_org_admin(organization_id)
  OR (requested_by = (SELECT auth.uid()) AND public.is_org_member(organization_id))
);
CREATE POLICY finance_activity_read ON public.finance_activity FOR SELECT TO authenticated USING (
  public.is_org_admin(organization_id)
  OR (entity = 'request' AND EXISTS (
    SELECT 1 FROM public.finance_expense_requests r
    WHERE r.id = finance_activity.entity_id AND r.organization_id = finance_activity.organization_id
  ))
);

-- ---- database-level invariants ------------------------------------------------

-- Allocations never exceed the event budget. Deferred so a budget and its
-- allocations can be replaced in one transaction.
CREATE FUNCTION public.check_event_budget_allocations() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_total bigint;
  v_allocated bigint;
BEGIN
  SELECT total_amount INTO v_total FROM public.event_budgets WHERE event_id = NEW.event_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT coalesce(sum(amount), 0) INTO v_allocated FROM public.event_budget_allocations WHERE event_id = NEW.event_id;
  IF v_allocated > v_total THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Budget allocations cannot exceed the event budget.';
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.check_event_budget_allocations() FROM PUBLIC, anon, authenticated;
CREATE CONSTRAINT TRIGGER check_event_budget_allocations AFTER INSERT OR UPDATE ON public.event_budget_allocations
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.check_event_budget_allocations();
CREATE CONSTRAINT TRIGGER check_event_budget_total AFTER UPDATE ON public.event_budgets
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.check_event_budget_allocations();

-- A request is 'Settled' exactly when one unvoided expense settles it, and that
-- expense carries the approved amount, event, department and category. This
-- makes a commitment and its actual expense mutually exclusive.
CREATE FUNCTION public.check_finance_settlement() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_request_id uuid;
  v_request public.finance_expense_requests%ROWTYPE;
  v_settlements integer;
  v_matching integer;
BEGIN
  IF TG_TABLE_NAME = 'finance_expenses' THEN
    v_request_id := NEW.request_id;
  ELSE
    v_request_id := NEW.id;
  END IF;
  IF v_request_id IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT * INTO v_request FROM public.finance_expense_requests WHERE id = v_request_id;
  SELECT count(*), count(*) FILTER (WHERE e.organization_id = v_request.organization_id AND e.event_id = v_request.event_id
      AND e.department_id IS NOT DISTINCT FROM v_request.department_id AND e.category = v_request.category
      AND e.amount = v_request.amount)
    INTO v_settlements, v_matching
  FROM public.finance_expenses e WHERE e.request_id = v_request_id AND e.voided_at IS NULL;
  IF (v_request.status = 'Settled' AND (v_settlements <> 1 OR v_matching <> 1))
    OR (v_request.status IS DISTINCT FROM 'Settled' AND v_settlements <> 0) THEN
    RAISE EXCEPTION USING ERRCODE = '23514',
      MESSAGE = 'An expense request is settled by exactly one recorded expense for its approved amount.';
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.check_finance_settlement() FROM PUBLIC, anon, authenticated;
CREATE CONSTRAINT TRIGGER check_finance_request_settlement AFTER INSERT OR UPDATE ON public.finance_expense_requests
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.check_finance_settlement();
CREATE CONSTRAINT TRIGGER check_finance_expense_settlement AFTER INSERT OR UPDATE ON public.finance_expenses
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.check_finance_settlement();

-- Financial records are corrected or voided, never deleted. Only a cascade from
-- deleting the whole organization (a nested trigger) may remove them.
CREATE FUNCTION public.refuse_finance_delete() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF pg_trigger_depth() < 2 THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'Financial records are voided or corrected, never deleted.';
  END IF;
  RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION public.refuse_finance_delete() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER refuse_event_budget_delete BEFORE DELETE ON public.event_budgets
  FOR EACH ROW EXECUTE FUNCTION public.refuse_finance_delete();
CREATE TRIGGER refuse_finance_request_delete BEFORE DELETE ON public.finance_expense_requests
  FOR EACH ROW EXECUTE FUNCTION public.refuse_finance_delete();
CREATE TRIGGER refuse_finance_expense_delete BEFORE DELETE ON public.finance_expenses
  FOR EACH ROW EXECUTE FUNCTION public.refuse_finance_delete();
CREATE TRIGGER refuse_finance_revenue_delete BEFORE DELETE ON public.finance_revenue
  FOR EACH ROW EXECUTE FUNCTION public.refuse_finance_delete();
CREATE TRIGGER refuse_finance_activity_delete BEFORE DELETE ON public.finance_activity
  FOR EACH ROW EXECUTE FUNCTION public.refuse_finance_delete();

CREATE FUNCTION public.guard_finance_update() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME = 'finance_activity' THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'Financial history cannot be changed.';
  ELSIF TG_TABLE_NAME = 'event_budgets' THEN
    IF (NEW.organization_id, NEW.event_id, NEW.currency, NEW.created_by, NEW.created_at)
      IS DISTINCT FROM (OLD.organization_id, OLD.event_id, OLD.currency, OLD.created_by, OLD.created_at)
      OR NEW.version <> OLD.version + 1 THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'This budget change is not allowed.';
    END IF;
  ELSIF TG_TABLE_NAME = 'finance_expense_requests' THEN
    IF (NEW.id, NEW.organization_id, NEW.event_id, NEW.department_id, NEW.category, NEW.description, NEW.currency,
        NEW.amount, NEW.requested_by, NEW.requested_at)
      IS DISTINCT FROM (OLD.id, OLD.organization_id, OLD.event_id, OLD.department_id, OLD.category, OLD.description,
        OLD.currency, OLD.amount, OLD.requested_by, OLD.requested_at) THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'Expense request details cannot change after submission.';
    END IF;
    IF OLD.status <> 'Pending' AND (NEW.reviewed_by, NEW.reviewed_at, NEW.review_comment)
      IS DISTINCT FROM (OLD.reviewed_by, OLD.reviewed_at, OLD.review_comment) THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'A review decision cannot be changed.';
    END IF;
    IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
      (OLD.status = 'Pending' AND NEW.status IN ('Approved', 'Rejected'))
      OR (OLD.status = 'Approved' AND NEW.status = 'Settled')
      OR (OLD.status = 'Settled' AND NEW.status = 'Approved')
    ) THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'This expense request status change is not allowed.';
    END IF;
  ELSE
    -- finance_expenses and finance_revenue
    IF OLD.voided_at IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'A voided financial record cannot be changed.';
    END IF;
    IF (NEW.id, NEW.organization_id, NEW.event_id, NEW.currency, NEW.recorded_by, NEW.recorded_at)
      IS DISTINCT FROM (OLD.id, OLD.organization_id, OLD.event_id, OLD.currency, OLD.recorded_by, OLD.recorded_at)
      OR NEW.version <> OLD.version + 1 THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'This financial record change is not allowed.';
    END IF;
    IF TG_TABLE_NAME = 'finance_expenses' THEN
      IF (NEW.source, NEW.request_id) IS DISTINCT FROM (OLD.source, OLD.request_id)
        OR (OLD.source = 'request' AND (NEW.department_id, NEW.category, NEW.amount)
          IS DISTINCT FROM (OLD.department_id, OLD.category, OLD.amount)) THEN
        RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'A settlement keeps the approved amount, department and category.';
      END IF;
    ELSIF OLD.status = 'Received' AND NEW.status <> 'Received' THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'Received revenue cannot return to expected.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_finance_update() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER guard_event_budget_update BEFORE UPDATE ON public.event_budgets
  FOR EACH ROW EXECUTE FUNCTION public.guard_finance_update();
CREATE TRIGGER guard_finance_request_update BEFORE UPDATE ON public.finance_expense_requests
  FOR EACH ROW EXECUTE FUNCTION public.guard_finance_update();
CREATE TRIGGER guard_finance_expense_update BEFORE UPDATE ON public.finance_expenses
  FOR EACH ROW EXECUTE FUNCTION public.guard_finance_update();
CREATE TRIGGER guard_finance_revenue_update BEFORE UPDATE ON public.finance_revenue
  FOR EACH ROW EXECUTE FUNCTION public.guard_finance_update();
CREATE TRIGGER guard_finance_activity_update BEFORE UPDATE ON public.finance_activity
  FOR EACH ROW EXECUTE FUNCTION public.guard_finance_update();

-- ---- payload helpers (internal; no client EXECUTE) ----------------------------

CREATE FUNCTION public.finance_payload_uuid(p_payload jsonb, p_key text) RETURNS uuid
LANGUAGE plpgsql IMMUTABLE SET search_path = public, pg_temp AS $$
DECLARE
  v_value text := p_payload->>p_key;
BEGIN
  IF v_value IS NULL OR v_value = '' THEN
    RETURN NULL;
  END IF;
  IF jsonb_typeof(p_payload->p_key) <> 'string'
    OR v_value !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'A selected record is unavailable.';
  END IF;
  RETURN v_value::uuid;
END;
$$;
REVOKE ALL ON FUNCTION public.finance_payload_uuid(jsonb, text) FROM PUBLIC, anon, authenticated;

-- Whole GHS minor units between 1 pesewa and GHS 1,000,000,000.
CREATE FUNCTION public.finance_payload_amount(p_value jsonb) RETURNS bigint
LANGUAGE plpgsql IMMUTABLE SET search_path = public, pg_temp AS $$
DECLARE
  v_amount numeric;
BEGIN
  IF jsonb_typeof(p_value) IS DISTINCT FROM 'number' THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Enter a positive GHS amount up to GHS 1,000,000,000.00.';
  END IF;
  v_amount := p_value::text::numeric;
  IF v_amount <> trunc(v_amount) OR v_amount < 1 OR v_amount > 100000000000 THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Enter a positive GHS amount up to GHS 1,000,000,000.00.';
  END IF;
  RETURN v_amount::bigint;
END;
$$;
REVOKE ALL ON FUNCTION public.finance_payload_amount(jsonb) FROM PUBLIC, anon, authenticated;

-- The financial business date: the calendar date in Ghana (Africa/Accra), the
-- jurisdiction of the GHS amounts this module records. It ignores the server and
-- session TimeZone settings, so a session in UTC+14 cannot record tomorrow.
CREATE FUNCTION public.finance_business_date(p_at timestamptz DEFAULT statement_timestamp()) RETURNS date
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT (p_at AT TIME ZONE 'Africa/Accra')::date
$$;
REVOKE ALL ON FUNCTION public.finance_business_date(timestamptz) FROM PUBLIC, anon, authenticated;

-- A calendar date between 2000 and 2100; when p_not_after is given, no later than it.
CREATE FUNCTION public.finance_payload_date(p_value jsonb, p_not_after date DEFAULT NULL) RETURNS date
LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
DECLARE
  v_text text := p_value #>> '{}';
  v_date date;
BEGIN
  IF jsonb_typeof(p_value) IS DISTINCT FROM 'string' OR v_text !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Enter a valid date.';
  END IF;
  BEGIN
    v_date := to_date(v_text, 'YYYY-MM-DD');
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Enter a valid date.';
  END;
  -- to_date accepts some impossible dates (for example 2026-02-30) by rolling over.
  IF to_char(v_date, 'YYYY-MM-DD') <> v_text OR v_date NOT BETWEEN DATE '2000-01-01' AND DATE '2100-12-31' THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Enter a valid date.';
  END IF;
  IF p_not_after IS NOT NULL AND v_date > p_not_after THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'A payment or receipt date cannot be later than today in Ghana (GMT).';
  END IF;
  RETURN v_date;
END;
$$;
REVOKE ALL ON FUNCTION public.finance_payload_date(jsonb, date) FROM PUBLIC, anon, authenticated;

-- Trimmed text of 1..p_max characters, or NULL when blank and p_required is false.
CREATE FUNCTION public.finance_payload_text(p_value jsonb, p_max integer, p_message text, p_required boolean DEFAULT true)
RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path = public, pg_temp AS $$
DECLARE
  v_text text;
BEGIN
  IF p_value IS NOT NULL AND jsonb_typeof(p_value) NOT IN ('string', 'null') THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = p_message;
  END IF;
  v_text := nullif(regexp_replace(coalesce(p_value #>> '{}', ''), '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
  IF (v_text IS NULL AND p_required) OR char_length(v_text) > p_max THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = p_message;
  END IF;
  RETURN v_text;
END;
$$;
REVOKE ALL ON FUNCTION public.finance_payload_text(jsonb, integer, text, boolean) FROM PUBLIC, anon, authenticated;

-- True when p_actor already created this record in this organization with these
-- details. The creation entry in the history is compared, not the current row,
-- so a retry still matches after the record was later corrected or decided.
CREATE FUNCTION public.finance_creation_replayed(p_organization_id uuid, p_entity text, p_id uuid, p_actor uuid, p_details jsonb)
RETURNS boolean
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.finance_activity
    WHERE organization_id = p_organization_id AND entity = p_entity AND entity_id = p_id
      AND action IN ('created', 'submitted') AND actor_id = p_actor AND after @> p_details
  )
$$;
REVOKE ALL ON FUNCTION public.finance_creation_replayed(uuid, text, uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;

-- ---- the reviewed write API ----------------------------------------------------

-- Actions (payload keys in camelCase):
--   budget           eventId, total, allocations[{departmentId, category, amount}], version (0 to create), reason?
--   (expense, request and revenue are idempotent per id: resending the same creation returns the same id)
--   expense          id, eventId, departmentId?, category, description, amount, date
--   correct-expense  id, version, description, date, reason; for direct expenses also departmentId?, category, amount
--   void-expense     id, version, reason (voiding a settlement reopens its approved request)
--   request          id, eventId, departmentId?, category, description, amount
--   approve, reject  id, comment
--   settle           id, date (returns the new expense id)
--   revenue          id, eventId, departmentId?, source, description, amount, status, date
--   correct-revenue  id, version, departmentId?, source, description, amount, date, reason (required once received)
--   receive-revenue  id, version, date
--   void-revenue     id, version, reason
-- Owners and administrators may perform every action except reviewing their own
-- request. Event managers may only submit requests for events they manage.
CREATE FUNCTION public.change_event_finance(p_organization_id uuid, p_action text, p_payload jsonb DEFAULT '{}'::jsonb)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_payload jsonb := coalesce(p_payload, '{}'::jsonb);
  v_today date := public.finance_business_date();
  v_entity text;
  v_id uuid;
  v_new_id uuid;
  v_event uuid;
  v_event_found boolean := false;
  v_archived timestamptz;
  v_request_id uuid;
  v_department uuid;
  v_departments uuid[] := '{}';
  v_found_departments uuid[] := '{}';
  v_active_departments uuid[] := '{}';
  v_department_event boolean := false;
  v_role text;
  v_admin boolean;
  v_manager boolean := false;
  v_budget public.event_budgets%ROWTYPE;
  v_request public.finance_expense_requests%ROWTYPE;
  v_expense public.finance_expenses%ROWTYPE;
  v_revenue public.finance_revenue%ROWTYPE;
  v_before jsonb;
  v_after jsonb;
  v_item jsonb;
  v_keys text[] := '{}';
  v_key text;
  v_allocations jsonb;
  v_allocated bigint := 0;
  v_total bigint;
  v_amount bigint;
  v_category text;
  v_source text;
  v_status text;
  v_text text;
  v_reason text;
  v_date date;
  v_version integer;
BEGIN
  -- Cheap early rejection only. Authority below comes from rows locked in this transaction.
  IF v_actor IS NULL OR NOT public.is_org_member(p_organization_id) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Finance access denied.';
  END IF;
  IF p_action IS NULL OR p_action NOT IN ('budget', 'expense', 'correct-expense', 'void-expense', 'request', 'approve',
    'reject', 'settle', 'revenue', 'correct-revenue', 'receive-revenue', 'void-revenue') THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Unsupported finance operation.';
  END IF;
  IF jsonb_typeof(v_payload) <> 'object' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Unsupported finance operation.';
  END IF;

  -- Identify the record and its event (immutable) without taking a lock.
  v_id := public.finance_payload_uuid(v_payload, 'id');
  IF p_action IN ('budget', 'expense', 'request', 'revenue') THEN
    v_event := public.finance_payload_uuid(v_payload, 'eventId');
    IF v_event IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Choose an event.';
    END IF;
    IF p_action <> 'budget' AND v_id IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'A record identifier is required.';
    END IF;
  ELSE
    IF v_id IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'A record identifier is required.';
    END IF;
    IF p_action IN ('correct-expense', 'void-expense') THEN
      SELECT event_id, request_id INTO v_event, v_request_id FROM public.finance_expenses
        WHERE id = v_id AND organization_id = p_organization_id;
    ELSIF p_action IN ('approve', 'reject', 'settle') THEN
      SELECT event_id INTO v_event FROM public.finance_expense_requests
        WHERE id = v_id AND organization_id = p_organization_id;
    ELSE
      SELECT event_id INTO v_event FROM public.finance_revenue
        WHERE id = v_id AND organization_id = p_organization_id;
    END IF;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Finance access denied.';
    END IF;
  END IF;

  IF p_action = 'budget' THEN
    v_allocations := coalesce(v_payload->'allocations', '[]'::jsonb);
    IF jsonb_typeof(v_allocations) <> 'array' OR jsonb_array_length(v_allocations) > 200 THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Enter up to 200 budget allocations.';
    END IF;
    FOR v_item IN SELECT value FROM jsonb_array_elements(v_allocations) LOOP
      IF jsonb_typeof(v_item) <> 'object' OR public.finance_payload_uuid(v_item, 'departmentId') IS NULL THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Choose a department for each allocation.';
      END IF;
      v_departments := v_departments || public.finance_payload_uuid(v_item, 'departmentId');
    END LOOP;
  ELSIF p_action IN ('expense', 'correct-expense', 'request', 'revenue', 'correct-revenue') THEN
    v_department := public.finance_payload_uuid(v_payload, 'departmentId');
    IF v_department IS NOT NULL THEN
      v_departments := ARRAY[v_department];
    END IF;
  END IF;

  -- Lock order: departments, event, actor account, actor membership,
  -- department-event link, event team, then the finance record.
  IF cardinality(v_departments) > 0 THEN
    SELECT coalesce(array_agg(d.id), '{}'), coalesce(array_agg(d.id) FILTER (WHERE d.archived_at IS NULL), '{}')
      INTO v_found_departments, v_active_departments
    FROM (
      SELECT id, archived_at FROM public.organization_departments
      WHERE organization_id = p_organization_id AND id = ANY(v_departments) ORDER BY id FOR SHARE
    ) d;
  END IF;
  SELECT archived_at INTO v_archived FROM public.events
    WHERE id = v_event AND organization_id = p_organization_id FOR SHARE;
  v_event_found := FOUND;
  PERFORM 1 FROM public.user_accounts WHERE user_id = v_actor AND status = 'active' FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Finance access denied.';
  END IF;
  SELECT role::text INTO v_role FROM public.organization_members
    WHERE organization_id = p_organization_id AND user_id = v_actor FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Finance access denied.';
  END IF;
  v_admin := v_role IN ('owner', 'admin');
  IF p_action = 'request' AND NOT v_admin AND v_event_found THEN
    IF v_department IS NOT NULL THEN
      PERFORM 1 FROM public.organization_department_events
        WHERE department_id = v_department AND event_id = v_event AND organization_id = p_organization_id FOR SHARE;
      v_department_event := FOUND;
    END IF;
    PERFORM 1 FROM public.event_team WHERE event_id = v_event AND user_id = v_actor FOR SHARE;
    v_manager := FOUND;
  END IF;

  IF p_action = 'budget' THEN
    SELECT * INTO v_budget FROM public.event_budgets
      WHERE event_id = v_event AND organization_id = p_organization_id FOR UPDATE;
  ELSIF p_action IN ('approve', 'reject', 'settle') THEN
    SELECT * INTO v_request FROM public.finance_expense_requests
      WHERE id = v_id AND organization_id = p_organization_id FOR UPDATE;
  ELSIF p_action IN ('correct-expense', 'void-expense') THEN
    -- Requests before their settlements, as in 'settle'.
    IF v_request_id IS NOT NULL THEN
      SELECT * INTO v_request FROM public.finance_expense_requests
        WHERE id = v_request_id AND organization_id = p_organization_id FOR UPDATE;
    END IF;
    SELECT * INTO v_expense FROM public.finance_expenses
      WHERE id = v_id AND organization_id = p_organization_id FOR UPDATE;
  ELSIF p_action IN ('correct-revenue', 'receive-revenue', 'void-revenue') THEN
    SELECT * INTO v_revenue FROM public.finance_revenue
      WHERE id = v_id AND organization_id = p_organization_id FOR UPDATE;
  END IF;

  -- Authority from the locked rows: organization owners and administrators,
  -- or (requests only) the event's assigned manager.
  IF NOT (v_admin OR (p_action = 'request' AND v_manager)) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Finance access denied.';
  END IF;
  IF NOT v_event_found THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Choose an event in this organization.';
  END IF;
  IF v_archived IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'This event is archived. Its finances are read-only.';
  END IF;
  IF v_department IS NOT NULL AND NOT v_department = ANY(v_found_departments) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Choose a department in this organization.';
  END IF;

  CASE p_action
  WHEN 'budget' THEN
    v_total := public.finance_payload_amount(v_payload->'total');
    v_reason := public.finance_payload_text(v_payload->'reason', 2000, 'Enter a reason of up to 2,000 characters.', false);
    IF jsonb_typeof(v_payload->'version') IS DISTINCT FROM 'number' THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Refresh the budget and try again.';
    END IF;
    v_version := (v_payload->>'version')::numeric::integer;
    IF v_version IS DISTINCT FROM coalesce(v_budget.version, 0) THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'This budget changed since you opened it. Refresh and try again.';
    END IF;
    FOR v_item IN SELECT value FROM jsonb_array_elements(v_allocations) LOOP
      v_department := public.finance_payload_uuid(v_item, 'departmentId');
      v_category := v_item->>'category';
      IF v_category IS NULL OR v_category NOT IN ('Venue', 'Production', 'Marketing', 'Travel', 'Hospitality', 'Other') THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Choose a category for each allocation.';
      END IF;
      -- An archived department keeps an allocation it already had, but gains none.
      IF NOT v_department = ANY(v_found_departments) OR (NOT v_department = ANY(v_active_departments) AND NOT EXISTS (
        SELECT 1 FROM public.event_budget_allocations
        WHERE event_id = v_event AND department_id = v_department AND category = v_category
      )) THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Choose an active department in this organization for each allocation.';
      END IF;
      v_key := v_department::text || '/' || v_category;
      IF v_key = ANY(v_keys) THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Use one allocation per department and category.';
      END IF;
      v_keys := v_keys || v_key;
      v_allocated := v_allocated + public.finance_payload_amount(v_item->'amount');
    END LOOP;
    IF v_allocated > v_total THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Budget allocations cannot exceed the event budget.';
    END IF;
    IF v_budget.event_id IS NOT NULL THEN
      v_before := to_jsonb(v_budget) || jsonb_build_object('allocations', coalesce((
        SELECT jsonb_agg(jsonb_build_object('departmentId', department_id, 'category', category, 'amount', amount)
          ORDER BY department_id, category)
        FROM public.event_budget_allocations WHERE event_id = v_event), '[]'::jsonb));
      UPDATE public.event_budgets SET total_amount = v_total, version = version + 1, updated_by = v_actor,
        updated_at = statement_timestamp() WHERE event_id = v_event RETURNING * INTO v_budget;
      DELETE FROM public.event_budget_allocations WHERE event_id = v_event;
    ELSE
      -- Two first saves race on the primary key; the later one is told to refresh.
      BEGIN
        INSERT INTO public.event_budgets(organization_id, event_id, total_amount, created_by, updated_by)
          VALUES (p_organization_id, v_event, v_total, v_actor, v_actor) RETURNING * INTO v_budget;
      EXCEPTION WHEN unique_violation THEN
        RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'This budget changed since you opened it. Refresh and try again.';
      END;
    END IF;
    INSERT INTO public.event_budget_allocations(organization_id, event_id, department_id, category, amount)
    SELECT p_organization_id, v_event, (value->>'departmentId')::uuid, value->>'category', (value->>'amount')::numeric::bigint
    FROM jsonb_array_elements(v_allocations);
    v_after := to_jsonb(v_budget) || jsonb_build_object('allocations', coalesce((
      SELECT jsonb_agg(jsonb_build_object('departmentId', department_id, 'category', category, 'amount', amount)
        ORDER BY department_id, category)
      FROM public.event_budget_allocations WHERE event_id = v_event), '[]'::jsonb));
    INSERT INTO public.finance_activity(organization_id, event_id, entity, entity_id, action, actor_id, reason, before, after)
    VALUES (p_organization_id, v_event, 'budget', v_event, CASE WHEN v_before IS NULL THEN 'created' ELSE 'updated' END,
      v_actor, v_reason, v_before, v_after);
    RETURN v_event;

  WHEN 'expense', 'request', 'revenue' THEN
    -- Parse the intended record first: a retry is recognised by these details.
    v_entity := CASE p_action WHEN 'expense' THEN 'expense' WHEN 'request' THEN 'request' ELSE 'revenue' END;
    v_text := public.finance_payload_text(v_payload->'description', 200, 'Enter a description of up to 200 characters.');
    v_amount := public.finance_payload_amount(v_payload->'amount');
    IF p_action = 'revenue' THEN
      v_source := v_payload->>'source';
      IF v_source IS NULL OR v_source NOT IN ('Sponsorship', 'Ticket sales', 'Other income') THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Choose a revenue source.';
      END IF;
      v_status := coalesce(v_payload->>'status', '');
      IF v_status NOT IN ('Expected', 'Received') THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Choose whether the revenue is expected or received.';
      END IF;
      v_date := public.finance_payload_date(v_payload->'date');
      v_after := jsonb_build_object('event_id', v_event, 'department_id', v_department, 'source', v_source,
        'description', v_text, 'amount', v_amount, 'status', v_status, 'expected_on', v_date,
        'received_on', CASE WHEN v_status = 'Received' THEN v_date END, 'recorded_by', v_actor);
    ELSE
      v_category := v_payload->>'category';
      IF v_category IS NULL OR v_category NOT IN ('Venue', 'Production', 'Marketing', 'Travel', 'Hospitality', 'Other') THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Choose an expense category.';
      END IF;
      v_after := jsonb_build_object('event_id', v_event, 'department_id', v_department, 'category', v_category,
        'description', v_text, 'amount', v_amount);
      IF p_action = 'request' THEN
        v_after := v_after || jsonb_build_object('requested_by', v_actor);
      ELSE
        v_date := public.finance_payload_date(v_payload->'date');
        v_after := v_after || jsonb_build_object('paid_on', v_date, 'source', 'direct', 'recorded_by', v_actor);
      END IF;
    END IF;
    -- A retry of a creation that already committed (for example after a lost
    -- response) returns the original record, before any check whose answer can
    -- change over time. Any other reuse of the identifier is refused.
    IF EXISTS (SELECT 1 FROM public.finance_expenses WHERE id = v_id)
      OR EXISTS (SELECT 1 FROM public.finance_expense_requests WHERE id = v_id)
      OR EXISTS (SELECT 1 FROM public.finance_revenue WHERE id = v_id) THEN
      IF public.finance_creation_replayed(p_organization_id, v_entity, v_id, v_actor, v_after) THEN
        RETURN v_id;
      END IF;
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'This record was already saved with different details. Refresh to see it.';
    END IF;
    IF v_department IS NOT NULL AND NOT v_department = ANY(v_active_departments) THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Choose an active department in this organization.';
    END IF;
    IF p_action = 'request' AND NOT v_admin AND v_department IS NOT NULL AND NOT v_department_event THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Choose a department assigned to this event.';
    END IF;
    IF p_action = 'expense' OR (p_action = 'revenue' AND v_status = 'Received') THEN
      PERFORM public.finance_payload_date(v_payload->'date', v_today);
    END IF;
    BEGIN
      IF p_action = 'revenue' THEN
        INSERT INTO public.finance_revenue(id, organization_id, event_id, department_id, source, description, amount,
          status, expected_on, received_on, received_by, received_at, recorded_by, updated_by)
        VALUES (v_id, p_organization_id, v_event, v_department, v_source, v_text, v_amount, v_status, v_date,
          CASE WHEN v_status = 'Received' THEN v_date END, CASE WHEN v_status = 'Received' THEN v_actor END,
          CASE WHEN v_status = 'Received' THEN clock_timestamp() END, v_actor, v_actor)
        RETURNING to_jsonb(finance_revenue.*) INTO v_item;
      ELSIF p_action = 'request' THEN
        INSERT INTO public.finance_expense_requests(id, organization_id, event_id, department_id, category, description,
          amount, requested_by, requested_at)
        VALUES (v_id, p_organization_id, v_event, v_department, v_category, v_text, v_amount, v_actor, clock_timestamp())
        RETURNING to_jsonb(finance_expense_requests.*) INTO v_item;
      ELSE
        INSERT INTO public.finance_expenses(id, organization_id, event_id, department_id, category, description, amount,
          paid_on, source, recorded_by, updated_by)
        VALUES (v_id, p_organization_id, v_event, v_department, v_category, v_text, v_amount, v_date, 'direct', v_actor, v_actor)
        RETURNING to_jsonb(finance_expenses.*) INTO v_item;
      END IF;
    EXCEPTION WHEN unique_violation THEN
      -- The same identifier committed while this call waited: a simultaneous retry.
      IF public.finance_creation_replayed(p_organization_id, v_entity, v_id, v_actor, v_after) THEN
        RETURN v_id;
      END IF;
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'This record was already saved with different details. Refresh to see it.';
    END;
    INSERT INTO public.finance_activity(organization_id, event_id, entity, entity_id, action, actor_id, after)
    VALUES (p_organization_id, v_event, v_entity, v_id, CASE WHEN p_action = 'request' THEN 'submitted' ELSE 'created' END,
      v_actor, v_item);
    RETURN v_id;

  WHEN 'approve', 'reject' THEN
    IF v_request.status <> 'Pending' THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'This request is no longer pending.';
    END IF;
    IF v_request.requested_by = v_actor THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'You cannot review your own expense request.';
    END IF;
    v_text := public.finance_payload_text(v_payload->'comment', 2000, 'Enter a review comment of up to 2,000 characters.');
    v_before := to_jsonb(v_request);
    UPDATE public.finance_expense_requests
    SET status = CASE WHEN p_action = 'approve' THEN 'Approved' ELSE 'Rejected' END,
      reviewed_by = v_actor, reviewed_at = clock_timestamp(), review_comment = v_text
    WHERE id = v_id RETURNING to_jsonb(finance_expense_requests.*) INTO v_after;
    INSERT INTO public.finance_activity(organization_id, event_id, entity, entity_id, action, actor_id, reason, before, after)
    VALUES (p_organization_id, v_event, 'request', v_id, CASE WHEN p_action = 'approve' THEN 'approved' ELSE 'rejected' END,
      v_actor, v_text, v_before, v_after);
    RETURN v_id;

  WHEN 'settle' THEN
    IF v_request.status <> 'Approved' THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = CASE v_request.status
        WHEN 'Settled' THEN 'This request is already settled.'
        WHEN 'Pending' THEN 'Approve this request before recording its settlement.'
        ELSE 'A rejected request cannot be settled.' END;
    END IF;
    v_date := public.finance_payload_date(v_payload->'date', v_today);
    v_new_id := gen_random_uuid();
    v_before := to_jsonb(v_request);
    INSERT INTO public.finance_expenses(id, organization_id, event_id, department_id, category, description, amount,
      paid_on, source, request_id, recorded_by, updated_by)
    VALUES (v_new_id, p_organization_id, v_event, v_request.department_id, v_request.category, v_request.description,
      v_request.amount, v_date, 'request', v_id, v_actor, v_actor)
    RETURNING to_jsonb(finance_expenses.*) INTO v_item;
    UPDATE public.finance_expense_requests SET status = 'Settled' WHERE id = v_id
      RETURNING to_jsonb(finance_expense_requests.*) INTO v_after;
    INSERT INTO public.finance_activity(organization_id, event_id, entity, entity_id, action, actor_id, before, after)
    VALUES (p_organization_id, v_event, 'request', v_id, 'settled', v_actor, v_before,
        v_after || jsonb_build_object('expense_id', v_new_id, 'paid_on', v_date)),
      (p_organization_id, v_event, 'expense', v_new_id, 'created', v_actor, NULL, v_item);
    RETURN v_new_id;

  WHEN 'correct-expense', 'void-expense' THEN
    IF v_expense.voided_at IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'This expense was voided and cannot change.';
    END IF;
    IF jsonb_typeof(v_payload->'version') IS DISTINCT FROM 'number'
      OR (v_payload->>'version')::numeric IS DISTINCT FROM v_expense.version THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'This expense changed since you opened it. Refresh and try again.';
    END IF;
    v_reason := public.finance_payload_text(v_payload->'reason', 2000, 'Enter the reason for this correction (up to 2,000 characters).');
    v_before := to_jsonb(v_expense);
    IF p_action = 'void-expense' THEN
      UPDATE public.finance_expenses SET voided_at = clock_timestamp(), voided_by = v_actor, void_reason = v_reason,
        version = version + 1, updated_by = v_actor, updated_at = statement_timestamp()
      WHERE id = v_id RETURNING to_jsonb(finance_expenses.*) INTO v_after;
      INSERT INTO public.finance_activity(organization_id, event_id, entity, entity_id, action, actor_id, reason, before, after)
      VALUES (p_organization_id, v_event, 'expense', v_id, 'voided', v_actor, v_reason, v_before, v_after);
      IF v_expense.request_id IS NOT NULL THEN
        -- The payment record was wrong, not the approval: the commitment stands again.
        UPDATE public.finance_expense_requests SET status = 'Approved' WHERE id = v_expense.request_id
          RETURNING to_jsonb(finance_expense_requests.*) INTO v_item;
        INSERT INTO public.finance_activity(organization_id, event_id, entity, entity_id, action, actor_id, reason, before, after)
        VALUES (p_organization_id, v_event, 'request', v_expense.request_id, 'reopened', v_actor, v_reason,
          to_jsonb(v_request), v_item);
      END IF;
      RETURN v_id;
    END IF;
    v_text := public.finance_payload_text(v_payload->'description', 200, 'Enter a description of up to 200 characters.');
    v_date := public.finance_payload_date(v_payload->'date', v_today);
    IF v_expense.source = 'request' THEN
      IF v_payload ?| ARRAY['amount', 'category', 'departmentId'] THEN
        RAISE EXCEPTION USING ERRCODE = '23514',
          MESSAGE = 'A settlement keeps the approved amount, department and category. Only its description and payment date can be corrected.';
      END IF;
      v_amount := v_expense.amount;
      v_category := v_expense.category;
      v_department := v_expense.department_id;
    ELSE
      v_amount := public.finance_payload_amount(v_payload->'amount');
      v_category := v_payload->>'category';
      IF v_category IS NULL OR v_category NOT IN ('Venue', 'Production', 'Marketing', 'Travel', 'Hospitality', 'Other') THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Choose an expense category.';
      END IF;
      IF v_department IS NOT NULL AND v_department IS DISTINCT FROM v_expense.department_id
        AND NOT v_department = ANY(v_active_departments) THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Choose an active department in this organization.';
      END IF;
    END IF;
    IF (v_text, v_date, v_amount, v_category, v_department)
      IS NOT DISTINCT FROM (v_expense.description, v_expense.paid_on, v_expense.amount, v_expense.category, v_expense.department_id) THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Change at least one detail to record a correction.';
    END IF;
    UPDATE public.finance_expenses SET description = v_text, paid_on = v_date, amount = v_amount, category = v_category,
      department_id = v_department, version = version + 1, updated_by = v_actor, updated_at = statement_timestamp()
    WHERE id = v_id RETURNING to_jsonb(finance_expenses.*) INTO v_after;
    INSERT INTO public.finance_activity(organization_id, event_id, entity, entity_id, action, actor_id, reason, before, after)
    VALUES (p_organization_id, v_event, 'expense', v_id, 'corrected', v_actor, v_reason, v_before, v_after);
    RETURN v_id;

  WHEN 'correct-revenue', 'receive-revenue', 'void-revenue' THEN
    IF v_revenue.voided_at IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'This revenue record was voided and cannot change.';
    END IF;
    IF jsonb_typeof(v_payload->'version') IS DISTINCT FROM 'number'
      OR (v_payload->>'version')::numeric IS DISTINCT FROM v_revenue.version THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'This revenue record changed since you opened it. Refresh and try again.';
    END IF;
    v_before := to_jsonb(v_revenue);
    IF p_action = 'receive-revenue' THEN
      IF v_revenue.status <> 'Expected' THEN
        RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'This revenue has already been received.';
      END IF;
      v_date := public.finance_payload_date(v_payload->'date', v_today);
      UPDATE public.finance_revenue SET status = 'Received', received_on = v_date, received_by = v_actor,
        received_at = clock_timestamp(), version = version + 1, updated_by = v_actor, updated_at = statement_timestamp()
      WHERE id = v_id RETURNING to_jsonb(finance_revenue.*) INTO v_after;
      INSERT INTO public.finance_activity(organization_id, event_id, entity, entity_id, action, actor_id, before, after)
      VALUES (p_organization_id, v_event, 'revenue', v_id, 'received', v_actor, v_before, v_after);
      RETURN v_id;
    END IF;
    v_reason := public.finance_payload_text(v_payload->'reason', 2000,
      'Enter the reason for this correction (up to 2,000 characters).', p_action = 'void-revenue' OR v_revenue.status = 'Received');
    IF p_action = 'void-revenue' THEN
      UPDATE public.finance_revenue SET voided_at = clock_timestamp(), voided_by = v_actor, void_reason = v_reason,
        version = version + 1, updated_by = v_actor, updated_at = statement_timestamp()
      WHERE id = v_id RETURNING to_jsonb(finance_revenue.*) INTO v_after;
      INSERT INTO public.finance_activity(organization_id, event_id, entity, entity_id, action, actor_id, reason, before, after)
      VALUES (p_organization_id, v_event, 'revenue', v_id, 'voided', v_actor, v_reason, v_before, v_after);
      RETURN v_id;
    END IF;
    IF v_department IS NOT NULL AND v_department IS DISTINCT FROM v_revenue.department_id
      AND NOT v_department = ANY(v_active_departments) THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Choose an active department in this organization.';
    END IF;
    v_text := public.finance_payload_text(v_payload->'description', 200, 'Enter a description of up to 200 characters.');
    v_amount := public.finance_payload_amount(v_payload->'amount');
    v_source := v_payload->>'source';
    IF v_source IS NULL OR v_source NOT IN ('Sponsorship', 'Ticket sales', 'Other income') THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Choose a revenue source.';
    END IF;
    v_date := public.finance_payload_date(v_payload->'date', CASE WHEN v_revenue.status = 'Received' THEN v_today END);
    IF (v_text, v_amount, v_source, v_department, v_date) IS NOT DISTINCT FROM (v_revenue.description, v_revenue.amount,
      v_revenue.source, v_revenue.department_id,
      CASE WHEN v_revenue.status = 'Received' THEN v_revenue.received_on ELSE v_revenue.expected_on END) THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Change at least one detail to record a correction.';
    END IF;
    UPDATE public.finance_revenue SET description = v_text, amount = v_amount, source = v_source, department_id = v_department,
      expected_on = CASE WHEN status = 'Expected' THEN v_date ELSE expected_on END,
      received_on = CASE WHEN status = 'Received' THEN v_date ELSE received_on END,
      version = version + 1, updated_by = v_actor, updated_at = statement_timestamp()
    WHERE id = v_id RETURNING to_jsonb(finance_revenue.*) INTO v_after;
    INSERT INTO public.finance_activity(organization_id, event_id, entity, entity_id, action, actor_id, reason, before, after)
    VALUES (p_organization_id, v_event, 'revenue', v_id, CASE WHEN v_revenue.status = 'Received' THEN 'corrected' ELSE 'updated' END,
      v_actor, v_reason, v_before, v_after);
    RETURN v_id;
  END CASE;
END;
$$;
REVOKE ALL ON FUNCTION public.change_event_finance(uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.change_event_finance(uuid, text, jsonb) TO authenticated;

-- ---- the consistent read ---------------------------------------------------------

-- The caller's financial records in one MVCC snapshot. Separate client reads can
-- straddle a settlement or a void (an approved request read before it, its
-- expense read after it) and count the same money twice or not at all. A STABLE
-- function runs every query on the snapshot of the statement that called it, and
-- this one reads everything in a single query.
--
-- SECURITY INVOKER: the caller's row-level security decides every row, exactly as
-- for direct table reads. Owners and administrators receive the organization's
-- records and the latest 200 history entries; anyone else receives only their own
-- expense requests and those requests' complete history.
CREATE FUNCTION public.get_finance_snapshot(p_organization_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
  IF auth.uid() IS NULL OR p_organization_id IS NULL OR NOT public.is_org_member(p_organization_id) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Finance access denied.';
  END IF;
  RETURN (SELECT jsonb_build_object(
    'as_of', statement_timestamp(),
    'budgets', coalesce((SELECT jsonb_agg(jsonb_build_object('event_id', b.event_id, 'total_amount', b.total_amount,
        'version', b.version, 'updated_by', b.updated_by, 'updated_at', b.updated_at) ORDER BY b.event_id)
      FROM public.event_budgets b WHERE b.organization_id = p_organization_id), '[]'::jsonb),
    'allocations', coalesce((SELECT jsonb_agg(jsonb_build_object('event_id', a.event_id, 'department_id', a.department_id,
        'category', a.category, 'amount', a.amount) ORDER BY a.event_id, a.department_id, a.category)
      FROM public.event_budget_allocations a WHERE a.organization_id = p_organization_id), '[]'::jsonb),
    'expenses', coalesce((SELECT jsonb_agg(jsonb_build_object('id', e.id, 'event_id', e.event_id, 'department_id', e.department_id,
        'category', e.category, 'description', e.description, 'amount', e.amount, 'paid_on', e.paid_on, 'source', e.source,
        'request_id', e.request_id, 'recorded_by', e.recorded_by, 'version', e.version, 'voided_at', e.voided_at,
        'voided_by', e.voided_by, 'void_reason', e.void_reason) ORDER BY e.paid_on DESC, e.id)
      FROM public.finance_expenses e WHERE e.organization_id = p_organization_id), '[]'::jsonb),
    'requests', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'event_id', r.event_id, 'department_id', r.department_id,
        'category', r.category, 'description', r.description, 'amount', r.amount, 'status', r.status,
        'requested_by', r.requested_by, 'requested_at', r.requested_at, 'reviewed_by', r.reviewed_by,
        'reviewed_at', r.reviewed_at, 'review_comment', r.review_comment) ORDER BY r.requested_at DESC, r.id)
      FROM public.finance_expense_requests r WHERE r.organization_id = p_organization_id), '[]'::jsonb),
    'revenue', coalesce((SELECT jsonb_agg(jsonb_build_object('id', v.id, 'event_id', v.event_id, 'department_id', v.department_id,
        'source', v.source, 'description', v.description, 'amount', v.amount, 'status', v.status,
        'expected_on', v.expected_on, 'received_on', v.received_on, 'received_by', v.received_by,
        'recorded_by', v.recorded_by, 'version', v.version, 'voided_at', v.voided_at, 'voided_by', v.voided_by,
        'void_reason', v.void_reason) ORDER BY v.expected_on DESC, v.id)
      FROM public.finance_revenue v WHERE v.organization_id = p_organization_id), '[]'::jsonb),
    'activity', coalesce((SELECT jsonb_agg(to_jsonb(h) ORDER BY h.created_at DESC, h.id) FROM (
        SELECT f.id, f.event_id, f.entity, f.entity_id, f.action, f.actor_id, f.reason, f.created_at, f.before, f.after
        FROM public.finance_activity f WHERE f.organization_id = p_organization_id
        ORDER BY f.created_at DESC, f.id
        LIMIT CASE WHEN public.is_org_admin(p_organization_id) THEN 200 END) h), '[]'::jsonb)
  ));
END;
$$;
REVOKE ALL ON FUNCTION public.get_finance_snapshot(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_finance_snapshot(uuid) TO authenticated;

COMMIT;
