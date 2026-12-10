-- B07 Procurement Management.
--
-- Organization-scoped suppliers, procurement requests, supplier quotations,
-- purchase decisions, purchase orders with organization-scoped reference numbers,
-- partial and full deliveries, partial and full supplier payments, and an
-- append-only procurement history. Amounts are integer GHS minor units (pesewas).
-- Organizations, events, departments, memberships and the event team remain the
-- source records; every relationship is organization-scoped by a composite key.
--
-- Workflow: a request is submitted for an event and department; quotations are
-- recorded and compared; one is selected; the purchase is then approved or
-- rejected with a comment. An approval authorizes exactly the selected quotation,
-- its supplier, quantity and amount (the decision stores them). Any change to an
-- approved request, its selected quotation or the selection withdraws the
-- approval (kept in the history as superseded) and needs a fresh decision. A
-- purchase order is issued from the current approval only, once per request.
-- Deliveries and payments may be partial, in any order (deposits before delivery
-- are allowed); their unvoided totals never exceed the ordered quantity and the
-- order total. An order closes when fully delivered and fully paid, and reopens
-- if a delivery or payment is voided. Every recorded or voided delivery or payment
-- advances the order's version, so changes prepared against its earlier state are
-- refused as stale. An order can be cancelled only while it has no recorded
-- delivery (deposits already paid stay actual expenses). Orders and requests are cancelled, and
-- quotations, deliveries and payments voided, with reasons; nothing is deleted.
--
-- B06 Finance integration: an open purchase order's unpaid balance is an
-- outstanding commitment (requests and quotations are not). Each supplier payment
-- inserts one finance expense (source 'purchase_order') in the same transaction,
-- so the commitment falls and actual expenses rise by the same amount; voiding the
-- payment voids that expense atomically. Finance cannot correct or void those
-- expenses itself. get_finance_snapshot() now also returns purchase orders and
-- their paid amounts from the same statement snapshot. B06 expense requests and
-- settlement are unchanged.
--
-- Authority: owners and administrators manage everything except reviewing their
-- own request. Assigned event managers may only submit requests for events they
-- manage, for departments assigned to that event, and read their own requests and
-- those requests' request history (no supplier, quotation, order or payment data).
-- Department leadership grants nothing. Writes go only through change_procurement(),
-- which follows the B03-B06 lock order (departments, event, actor account, actor
-- membership, department-event link, event team, then procurement rows: request,
-- quotation, decision, supplier, order number counter, order, delivery or payment,
-- finance expense) and decides authority from the locked rows. Reads go through
-- RLS, in one consistent snapshot from get_procurement_snapshot() (SECURITY INVOKER).
--
-- Creation is idempotent per client-chosen id (suppliers, requests, quotations,
-- orders, deliveries, payments): the same person resending the same creation gets
-- the original back. Delivery and payment dates are Ghana business dates
-- (finance_business_date()) and may not be later than today there.

BEGIN;

-- ---- tables -------------------------------------------------------------------

CREATE TABLE public.procurement_suppliers (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120 AND name ~ '[^[:space:]]'),
  service_category text NOT NULL CHECK (service_category IN
    ('Catering', 'Audiovisual', 'Venues', 'Printing', 'Branding', 'Security', 'Photography', 'Logistics')),
  location text NOT NULL CHECK (char_length(location) BETWEEN 1 AND 120 AND location ~ '[^[:space:]]'),
  contact_name text NOT NULL CHECK (char_length(contact_name) BETWEEN 1 AND 120 AND contact_name ~ '[^[:space:]]'),
  email text CHECK (email IS NULL OR (char_length(email) BETWEEN 3 AND 254 AND email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')),
  phone text CHECK (phone IS NULL OR (char_length(phone) BETWEEN 1 AND 40 AND phone ~ '[^[:space:]]')),
  active boolean NOT NULL DEFAULT true,
  deactivated_at timestamptz,
  deactivated_by uuid,
  deactivation_reason text,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  UNIQUE (organization_id, id),
  CONSTRAINT procurement_suppliers_deactivation CHECK (
    (active AND deactivated_at IS NULL AND deactivated_by IS NULL AND deactivation_reason IS NULL)
    OR (NOT active AND deactivated_at IS NOT NULL AND deactivated_by IS NOT NULL
      AND char_length(deactivation_reason) BETWEEN 1 AND 2000 AND deactivation_reason ~ '[^[:space:]]')
  )
);
-- One active supplier per name in an organization (ignoring case and spacing).
CREATE UNIQUE INDEX procurement_suppliers_active_name ON public.procurement_suppliers
  (organization_id, lower(regexp_replace(name, '[[:space:]]+', ' ', 'g'))) WHERE active;

CREATE TABLE public.procurement_requests (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  event_id uuid NOT NULL,
  department_id uuid NOT NULL,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 140 AND title ~ '[^[:space:]]'),
  service_category text NOT NULL CHECK (service_category IN
    ('Catering', 'Audiovisual', 'Venues', 'Printing', 'Branding', 'Security', 'Photography', 'Logistics')),
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 1000000),
  currency text NOT NULL DEFAULT 'GHS' CHECK (currency = 'GHS'),
  estimated_cost bigint NOT NULL CHECK (estimated_cost BETWEEN 1 AND 100000000000),
  required_on date NOT NULL CHECK (required_on BETWEEN DATE '2000-01-01' AND DATE '2100-12-31'),
  instructions text CHECK (instructions IS NULL OR (char_length(instructions) BETWEEN 1 AND 2000 AND instructions ~ '[^[:space:]]')),
  status text NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Approved', 'Rejected', 'Ordered', 'Cancelled')),
  selected_quote_id uuid,
  current_decision_id uuid,
  requested_by uuid NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  cancelled_at timestamptz,
  cancelled_by uuid,
  cancel_reason text,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  UNIQUE (organization_id, id),
  FOREIGN KEY (organization_id, event_id) REFERENCES public.events(organization_id, id),
  FOREIGN KEY (organization_id, department_id) REFERENCES public.organization_departments(organization_id, id),
  CONSTRAINT procurement_requests_cancel CHECK (
    (status <> 'Cancelled' AND cancelled_at IS NULL AND cancelled_by IS NULL AND cancel_reason IS NULL)
    OR (status = 'Cancelled' AND cancelled_at IS NOT NULL AND cancelled_by IS NOT NULL
      AND char_length(cancel_reason) BETWEEN 1 AND 2000 AND cancel_reason ~ '[^[:space:]]')
  ),
  -- Approved, rejected and ordered requests carry the decision that stands.
  CONSTRAINT procurement_requests_decision CHECK ((status IN ('Approved', 'Rejected', 'Ordered')) = (current_decision_id IS NOT NULL))
);
CREATE INDEX procurement_requests_event ON public.procurement_requests(organization_id, event_id, status);
CREATE INDEX procurement_requests_requester ON public.procurement_requests(organization_id, requested_by);
CREATE INDEX procurement_requests_department ON public.procurement_requests(organization_id, department_id);

CREATE TABLE public.procurement_quotes (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  supplier_id uuid NOT NULL,
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 1000000),
  currency text NOT NULL DEFAULT 'GHS' CHECK (currency = 'GHS'),
  total_amount bigint NOT NULL CHECK (total_amount BETWEEN 1 AND 100000000000),
  delivery_on date NOT NULL CHECK (delivery_on BETWEEN DATE '2000-01-01' AND DATE '2100-12-31'),
  terms text NOT NULL CHECK (char_length(terms) BETWEEN 1 AND 1000 AND terms ~ '[^[:space:]]'),
  recorded_by uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  voided_at timestamptz,
  voided_by uuid,
  void_reason text,
  UNIQUE (organization_id, id),
  UNIQUE (request_id, id),
  FOREIGN KEY (organization_id, request_id) REFERENCES public.procurement_requests(organization_id, id),
  FOREIGN KEY (organization_id, supplier_id) REFERENCES public.procurement_suppliers(organization_id, id),
  CONSTRAINT procurement_quotes_void CHECK (
    (voided_at IS NULL AND voided_by IS NULL AND void_reason IS NULL)
    OR (voided_at IS NOT NULL AND voided_by IS NOT NULL
      AND char_length(void_reason) BETWEEN 1 AND 2000 AND void_reason ~ '[^[:space:]]')
  )
);
CREATE INDEX procurement_quotes_supplier ON public.procurement_quotes(organization_id, supplier_id);

-- Every approval or rejection, kept forever. An approval stores the exact terms it
-- authorizes; a later change to them supersedes it (with who, when and why).
CREATE TABLE public.procurement_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  decision text NOT NULL CHECK (decision IN ('Approved', 'Rejected')),
  quote_id uuid,
  supplier_id uuid,
  quantity integer CHECK (quantity BETWEEN 1 AND 1000000),
  total_amount bigint CHECK (total_amount BETWEEN 1 AND 100000000000),
  quote_version integer CHECK (quote_version > 0),
  comment text NOT NULL CHECK (char_length(comment) BETWEEN 1 AND 2000 AND comment ~ '[^[:space:]]'),
  decided_by uuid NOT NULL,
  decided_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  superseded_at timestamptz,
  superseded_by uuid,
  supersede_reason text,
  UNIQUE (organization_id, id),
  UNIQUE (request_id, id),
  FOREIGN KEY (organization_id, request_id) REFERENCES public.procurement_requests(organization_id, id),
  FOREIGN KEY (request_id, quote_id) REFERENCES public.procurement_quotes(request_id, id),
  FOREIGN KEY (organization_id, supplier_id) REFERENCES public.procurement_suppliers(organization_id, id),
  CONSTRAINT procurement_decisions_terms CHECK (
    (quote_id IS NULL AND supplier_id IS NULL AND quantity IS NULL AND total_amount IS NULL AND quote_version IS NULL)
    OR (quote_id IS NOT NULL AND supplier_id IS NOT NULL AND quantity IS NOT NULL AND total_amount IS NOT NULL AND quote_version IS NOT NULL)
  ),
  CONSTRAINT procurement_decisions_approval_terms CHECK (decision = 'Rejected' OR quote_id IS NOT NULL),
  CONSTRAINT procurement_decisions_superseded CHECK (
    (superseded_at IS NULL AND superseded_by IS NULL AND supersede_reason IS NULL)
    OR (superseded_at IS NOT NULL AND superseded_by IS NOT NULL
      AND char_length(supersede_reason) BETWEEN 1 AND 2000 AND supersede_reason ~ '[^[:space:]]')
  )
);
-- At most one standing decision per request.
CREATE UNIQUE INDEX procurement_decisions_standing ON public.procurement_decisions(request_id) WHERE superseded_at IS NULL;

ALTER TABLE public.procurement_requests
  ADD CONSTRAINT procurement_requests_selected_quote FOREIGN KEY (id, selected_quote_id)
    REFERENCES public.procurement_quotes(request_id, id),
  ADD CONSTRAINT procurement_requests_current_decision FOREIGN KEY (id, current_decision_id)
    REFERENCES public.procurement_decisions(request_id, id);

CREATE TABLE public.purchase_orders (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  number text NOT NULL CHECK (number ~ '^PO-[0-9]{4,}$'),
  request_id uuid NOT NULL,
  decision_id uuid NOT NULL,
  quote_id uuid NOT NULL,
  supplier_id uuid NOT NULL,
  event_id uuid NOT NULL,
  department_id uuid NOT NULL,
  service_category text NOT NULL CHECK (service_category IN
    ('Catering', 'Audiovisual', 'Venues', 'Printing', 'Branding', 'Security', 'Photography', 'Logistics')),
  finance_category text NOT NULL,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 140),
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 1000000),
  currency text NOT NULL DEFAULT 'GHS' CHECK (currency = 'GHS'),
  total_amount bigint NOT NULL CHECK (total_amount BETWEEN 1 AND 100000000000),
  delivery_due date NOT NULL CHECK (delivery_due BETWEEN DATE '2000-01-01' AND DATE '2100-12-31'),
  terms text NOT NULL CHECK (char_length(terms) BETWEEN 1 AND 1000),
  issued_by uuid NOT NULL,
  issued_on date NOT NULL CHECK (issued_on BETWEEN DATE '2000-01-01' AND DATE '2100-12-31'),
  issued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  status text NOT NULL DEFAULT 'Open' CHECK (status IN ('Open', 'Closed', 'Cancelled')),
  closed_at timestamptz,
  cancelled_at timestamptz,
  cancelled_by uuid,
  cancel_reason text,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  UNIQUE (organization_id, id),
  UNIQUE (organization_id, number),
  -- One purchase order per request and per approval: the guard against duplicate orders.
  UNIQUE (request_id),
  UNIQUE (decision_id),
  FOREIGN KEY (organization_id, request_id) REFERENCES public.procurement_requests(organization_id, id),
  FOREIGN KEY (request_id, decision_id) REFERENCES public.procurement_decisions(request_id, id),
  FOREIGN KEY (request_id, quote_id) REFERENCES public.procurement_quotes(request_id, id),
  FOREIGN KEY (organization_id, supplier_id) REFERENCES public.procurement_suppliers(organization_id, id),
  FOREIGN KEY (organization_id, event_id) REFERENCES public.events(organization_id, id),
  FOREIGN KEY (organization_id, department_id) REFERENCES public.organization_departments(organization_id, id),
  -- The B06 expense category each procurement service category maps to.
  CONSTRAINT purchase_orders_finance_category CHECK (finance_category = CASE service_category
    WHEN 'Catering' THEN 'Hospitality' WHEN 'Audiovisual' THEN 'Production' WHEN 'Venues' THEN 'Venue'
    WHEN 'Printing' THEN 'Marketing' WHEN 'Branding' THEN 'Marketing' WHEN 'Security' THEN 'Venue'
    WHEN 'Photography' THEN 'Production' WHEN 'Logistics' THEN 'Travel' END),
  CONSTRAINT purchase_orders_state CHECK (
    (status = 'Open' AND closed_at IS NULL AND cancelled_at IS NULL AND cancelled_by IS NULL AND cancel_reason IS NULL)
    OR (status = 'Closed' AND closed_at IS NOT NULL AND cancelled_at IS NULL AND cancelled_by IS NULL AND cancel_reason IS NULL)
    OR (status = 'Cancelled' AND closed_at IS NULL AND cancelled_at IS NOT NULL AND cancelled_by IS NOT NULL
      AND char_length(cancel_reason) BETWEEN 1 AND 2000 AND cancel_reason ~ '[^[:space:]]')
  )
);
CREATE INDEX purchase_orders_event ON public.purchase_orders(organization_id, event_id, status);
CREATE INDEX purchase_orders_supplier ON public.purchase_orders(organization_id, supplier_id);

CREATE TABLE public.procurement_deliveries (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  order_id uuid NOT NULL,
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 1000000),
  delivered_on date NOT NULL CHECK (delivered_on BETWEEN DATE '2000-01-01' AND DATE '2100-12-31'),
  note text CHECK (note IS NULL OR (char_length(note) BETWEEN 1 AND 1000 AND note ~ '[^[:space:]]')),
  recorded_by uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  voided_at timestamptz,
  voided_by uuid,
  void_reason text,
  FOREIGN KEY (organization_id, order_id) REFERENCES public.purchase_orders(organization_id, id),
  CONSTRAINT procurement_deliveries_void CHECK (
    (voided_at IS NULL AND voided_by IS NULL AND void_reason IS NULL)
    OR (voided_at IS NOT NULL AND voided_by IS NOT NULL
      AND char_length(void_reason) BETWEEN 1 AND 2000 AND void_reason ~ '[^[:space:]]')
  )
);
CREATE INDEX procurement_deliveries_order ON public.procurement_deliveries(order_id);

CREATE TABLE public.procurement_payments (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  order_id uuid NOT NULL,
  currency text NOT NULL DEFAULT 'GHS' CHECK (currency = 'GHS'),
  amount bigint NOT NULL CHECK (amount BETWEEN 1 AND 100000000000),
  paid_on date NOT NULL CHECK (paid_on BETWEEN DATE '2000-01-01' AND DATE '2100-12-31'),
  reference text CHECK (reference IS NULL OR (char_length(reference) BETWEEN 1 AND 200 AND reference ~ '[^[:space:]]')),
  recorded_by uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  voided_at timestamptz,
  voided_by uuid,
  void_reason text,
  UNIQUE (order_id, id),
  FOREIGN KEY (organization_id, order_id) REFERENCES public.purchase_orders(organization_id, id),
  CONSTRAINT procurement_payments_void CHECK (
    (voided_at IS NULL AND voided_by IS NULL AND void_reason IS NULL)
    OR (voided_at IS NOT NULL AND voided_by IS NOT NULL
      AND char_length(void_reason) BETWEEN 1 AND 2000 AND void_reason ~ '[^[:space:]]')
  )
);
CREATE INDEX procurement_payments_order ON public.procurement_payments(order_id);

-- The last purchase order number issued in each organization (PO-0001, PO-0002, ...).
CREATE TABLE public.procurement_counters (
  organization_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  last_order_number integer NOT NULL DEFAULT 0 CHECK (last_order_number >= 0)
);

-- Append-only history of every procurement change, with the actor and any reason.
CREATE TABLE public.procurement_activity (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  -- NULL for supplier changes, which belong to no event.
  event_id uuid,
  entity text NOT NULL CHECK (entity IN ('supplier', 'request', 'quote', 'decision', 'order', 'delivery', 'payment')),
  entity_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN (
    'created', 'updated', 'activated', 'deactivated', 'submitted', 'corrected', 'voided', 'selected', 'approved',
    'rejected', 'superseded', 'reopened', 'ordered', 'issued', 'cancelled', 'closed', 'recorded'
  )),
  actor_id uuid NOT NULL,
  reason text CHECK (reason IS NULL OR char_length(reason) BETWEEN 1 AND 2000),
  before jsonb,
  after jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (organization_id, event_id) REFERENCES public.events(organization_id, id)
);
CREATE INDEX procurement_activity_org ON public.procurement_activity(organization_id, created_at DESC);
CREATE INDEX procurement_activity_entity ON public.procurement_activity(entity_id, created_at DESC);

-- ---- B06 expenses: supplier payments --------------------------------------------

ALTER TABLE public.finance_expenses
  ADD COLUMN purchase_order_id uuid,
  ADD COLUMN supplier_payment_id uuid,
  DROP CONSTRAINT finance_expenses_source_check,
  ADD CONSTRAINT finance_expenses_source_check CHECK (source IN ('direct', 'request', 'purchase_order')),
  ADD CONSTRAINT finance_expenses_purchase_order CHECK (
    (source = 'purchase_order') = (purchase_order_id IS NOT NULL)
    AND (purchase_order_id IS NULL) = (supplier_payment_id IS NULL)
  ),
  ADD CONSTRAINT finance_expenses_purchase_order_fk FOREIGN KEY (organization_id, purchase_order_id)
    REFERENCES public.purchase_orders(organization_id, id),
  ADD CONSTRAINT finance_expenses_supplier_payment_fk FOREIGN KEY (purchase_order_id, supplier_payment_id)
    REFERENCES public.procurement_payments(order_id, id);
-- One expense per supplier payment: the database-level guard against recording it twice.
CREATE UNIQUE INDEX finance_expenses_one_supplier_payment ON public.finance_expenses(supplier_payment_id)
  WHERE supplier_payment_id IS NOT NULL;
CREATE INDEX finance_expenses_purchase_order ON public.finance_expenses(organization_id, purchase_order_id);

-- ---- access -------------------------------------------------------------------

ALTER TABLE public.procurement_suppliers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.procurement_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.procurement_quotes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.procurement_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.procurement_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.procurement_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.procurement_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.procurement_activity ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.procurement_suppliers, public.procurement_requests, public.procurement_quotes,
  public.procurement_decisions, public.purchase_orders, public.procurement_deliveries, public.procurement_payments,
  public.procurement_counters, public.procurement_activity FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.procurement_suppliers, public.procurement_requests, public.procurement_quotes,
  public.procurement_decisions, public.purchase_orders, public.procurement_deliveries, public.procurement_payments,
  public.procurement_counters, public.procurement_activity TO authenticated;

-- Owners and administrators read the organization's procurement. Event management
-- and department leadership confer no supplier, pricing, order or payment
-- visibility; a requester reads only their own requests (while a member) and
-- those requests' request history.
CREATE POLICY procurement_supplier_read ON public.procurement_suppliers FOR SELECT TO authenticated
  USING (public.is_org_admin(organization_id));
CREATE POLICY procurement_request_read ON public.procurement_requests FOR SELECT TO authenticated USING (
  public.is_org_admin(organization_id)
  OR (requested_by = (SELECT auth.uid()) AND public.is_org_member(organization_id))
);
CREATE POLICY procurement_quote_read ON public.procurement_quotes FOR SELECT TO authenticated
  USING (public.is_org_admin(organization_id));
CREATE POLICY procurement_decision_read ON public.procurement_decisions FOR SELECT TO authenticated
  USING (public.is_org_admin(organization_id));
CREATE POLICY purchase_order_read ON public.purchase_orders FOR SELECT TO authenticated
  USING (public.is_org_admin(organization_id));
CREATE POLICY procurement_delivery_read ON public.procurement_deliveries FOR SELECT TO authenticated
  USING (public.is_org_admin(organization_id));
CREATE POLICY procurement_payment_read ON public.procurement_payments FOR SELECT TO authenticated
  USING (public.is_org_admin(organization_id));
CREATE POLICY procurement_counter_read ON public.procurement_counters FOR SELECT TO authenticated
  USING (public.is_org_admin(organization_id));
CREATE POLICY procurement_activity_read ON public.procurement_activity FOR SELECT TO authenticated USING (
  public.is_org_admin(organization_id)
  OR (entity = 'request' AND EXISTS (
    SELECT 1 FROM public.procurement_requests r
    WHERE r.id = procurement_activity.entity_id AND r.organization_id = procurement_activity.organization_id
  ))
);

-- ---- database-level invariants ------------------------------------------------

-- Procurement records are cancelled, voided or corrected, never deleted. Only a
-- cascade from deleting the whole organization (a nested trigger) may remove them.
CREATE FUNCTION public.refuse_procurement_delete() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF pg_trigger_depth() < 2 THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'Procurement records are cancelled, voided or corrected, never deleted.';
  END IF;
  RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION public.refuse_procurement_delete() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER refuse_procurement_supplier_delete BEFORE DELETE ON public.procurement_suppliers
  FOR EACH ROW EXECUTE FUNCTION public.refuse_procurement_delete();
CREATE TRIGGER refuse_procurement_request_delete BEFORE DELETE ON public.procurement_requests
  FOR EACH ROW EXECUTE FUNCTION public.refuse_procurement_delete();
CREATE TRIGGER refuse_procurement_quote_delete BEFORE DELETE ON public.procurement_quotes
  FOR EACH ROW EXECUTE FUNCTION public.refuse_procurement_delete();
CREATE TRIGGER refuse_procurement_decision_delete BEFORE DELETE ON public.procurement_decisions
  FOR EACH ROW EXECUTE FUNCTION public.refuse_procurement_delete();
CREATE TRIGGER refuse_purchase_order_delete BEFORE DELETE ON public.purchase_orders
  FOR EACH ROW EXECUTE FUNCTION public.refuse_procurement_delete();
CREATE TRIGGER refuse_procurement_delivery_delete BEFORE DELETE ON public.procurement_deliveries
  FOR EACH ROW EXECUTE FUNCTION public.refuse_procurement_delete();
CREATE TRIGGER refuse_procurement_payment_delete BEFORE DELETE ON public.procurement_payments
  FOR EACH ROW EXECUTE FUNCTION public.refuse_procurement_delete();
CREATE TRIGGER refuse_procurement_counter_delete BEFORE DELETE ON public.procurement_counters
  FOR EACH ROW EXECUTE FUNCTION public.refuse_procurement_delete();
CREATE TRIGGER refuse_procurement_activity_delete BEFORE DELETE ON public.procurement_activity
  FOR EACH ROW EXECUTE FUNCTION public.refuse_procurement_delete();

-- What may change on each procurement record, whoever writes it.
CREATE FUNCTION public.guard_procurement_update() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_free text[];
BEGIN
  IF TG_TABLE_NAME = 'procurement_activity' THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'Procurement history cannot be changed.';
  ELSIF TG_TABLE_NAME = 'procurement_counters' THEN
    IF NEW.organization_id <> OLD.organization_id OR NEW.last_order_number <> OLD.last_order_number + 1 THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'Purchase order numbers only move forward.';
    END IF;
    RETURN NEW;
  ELSIF TG_TABLE_NAME IN ('procurement_deliveries', 'procurement_payments') THEN
    IF OLD.voided_at IS NOT NULL OR NEW.voided_at IS NULL
      OR (to_jsonb(NEW) - ARRAY['voided_at', 'voided_by', 'void_reason'])
        IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['voided_at', 'voided_by', 'void_reason']) THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'A recorded delivery or payment can only be voided.';
    END IF;
    RETURN NEW;
  ELSIF TG_TABLE_NAME = 'procurement_decisions' THEN
    IF OLD.superseded_at IS NOT NULL OR NEW.superseded_at IS NULL
      OR (to_jsonb(NEW) - ARRAY['superseded_at', 'superseded_by', 'supersede_reason'])
        IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['superseded_at', 'superseded_by', 'supersede_reason']) THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'A purchase decision cannot be changed; a new decision replaces it.';
    END IF;
    RETURN NEW;
  END IF;

  -- Versioned records: every change advances the version by one.
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'This procurement change is not allowed.';
  END IF;
  IF TG_TABLE_NAME = 'procurement_suppliers' THEN
    v_free := ARRAY['name', 'service_category', 'location', 'contact_name', 'email', 'phone', 'active', 'deactivated_at',
      'deactivated_by', 'deactivation_reason', 'version', 'updated_by', 'updated_at'];
  ELSIF TG_TABLE_NAME = 'procurement_requests' THEN
    IF OLD.status IN ('Rejected', 'Ordered', 'Cancelled') THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'A rejected, ordered or cancelled procurement request cannot change.';
    END IF;
    IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
      (OLD.status = 'Pending' AND NEW.status IN ('Approved', 'Rejected', 'Cancelled'))
      OR (OLD.status = 'Approved' AND NEW.status IN ('Pending', 'Ordered', 'Cancelled'))
    ) THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'This procurement request status change is not allowed.';
    END IF;
    v_free := ARRAY['department_id', 'title', 'quantity', 'estimated_cost', 'required_on', 'instructions', 'status',
      'selected_quote_id', 'current_decision_id', 'cancelled_at', 'cancelled_by', 'cancel_reason', 'version',
      'updated_by', 'updated_at'];
  ELSIF TG_TABLE_NAME = 'procurement_quotes' THEN
    IF OLD.voided_at IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'A voided quotation cannot change.';
    END IF;
    v_free := ARRAY['quantity', 'total_amount', 'delivery_on', 'terms', 'voided_at', 'voided_by', 'void_reason', 'version',
      'updated_by', 'updated_at'];
  ELSE
    -- purchase_orders: the approved terms never change; only the order's state does.
    IF OLD.status = 'Cancelled' OR (NEW.status IS DISTINCT FROM OLD.status AND NOT (
      (OLD.status = 'Open' AND NEW.status IN ('Closed', 'Cancelled')) OR (OLD.status = 'Closed' AND NEW.status = 'Open')
    )) THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'This purchase order change is not allowed.';
    END IF;
    v_free := ARRAY['status', 'closed_at', 'cancelled_at', 'cancelled_by', 'cancel_reason', 'version', 'updated_by', 'updated_at'];
  END IF;
  IF (to_jsonb(NEW) - v_free) IS DISTINCT FROM (to_jsonb(OLD) - v_free) THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'This procurement change is not allowed.';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_procurement_update() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER guard_procurement_supplier_update BEFORE UPDATE ON public.procurement_suppliers
  FOR EACH ROW EXECUTE FUNCTION public.guard_procurement_update();
CREATE TRIGGER guard_procurement_request_update BEFORE UPDATE ON public.procurement_requests
  FOR EACH ROW EXECUTE FUNCTION public.guard_procurement_update();
CREATE TRIGGER guard_procurement_quote_update BEFORE UPDATE ON public.procurement_quotes
  FOR EACH ROW EXECUTE FUNCTION public.guard_procurement_update();
CREATE TRIGGER guard_procurement_decision_update BEFORE UPDATE ON public.procurement_decisions
  FOR EACH ROW EXECUTE FUNCTION public.guard_procurement_update();
CREATE TRIGGER guard_purchase_order_update BEFORE UPDATE ON public.purchase_orders
  FOR EACH ROW EXECUTE FUNCTION public.guard_procurement_update();
CREATE TRIGGER guard_procurement_delivery_update BEFORE UPDATE ON public.procurement_deliveries
  FOR EACH ROW EXECUTE FUNCTION public.guard_procurement_update();
CREATE TRIGGER guard_procurement_payment_update BEFORE UPDATE ON public.procurement_payments
  FOR EACH ROW EXECUTE FUNCTION public.guard_procurement_update();
CREATE TRIGGER guard_procurement_counter_update BEFORE UPDATE ON public.procurement_counters
  FOR EACH ROW EXECUTE FUNCTION public.guard_procurement_update();
CREATE TRIGGER guard_procurement_activity_update BEFORE UPDATE ON public.procurement_activity
  FOR EACH ROW EXECUTE FUNCTION public.guard_procurement_update();

-- A request's standing decision covers exactly its selected quotation as it is now:
-- the same quotation, supplier, quantity, amount and quotation version. Checked at
-- commit, so no write path can change approved terms without a fresh decision.
CREATE FUNCTION public.check_procurement_request() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_request_id uuid;
  v_request public.procurement_requests%ROWTYPE;
  v_decision public.procurement_decisions%ROWTYPE;
  v_quote public.procurement_quotes%ROWTYPE;
BEGIN
  IF TG_TABLE_NAME = 'procurement_requests' THEN
    v_request_id := NEW.id;
  ELSE
    v_request_id := NEW.request_id;
  END IF;
  SELECT * INTO v_request FROM public.procurement_requests WHERE id = v_request_id;
  IF v_request.selected_quote_id IS NOT NULL THEN
    SELECT * INTO v_quote FROM public.procurement_quotes WHERE id = v_request.selected_quote_id;
    IF v_quote.voided_at IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'A voided quotation cannot stay selected.';
    END IF;
  END IF;
  IF v_request.current_decision_id IS NOT NULL THEN
    SELECT * INTO v_decision FROM public.procurement_decisions WHERE id = v_request.current_decision_id;
    IF v_decision.superseded_at IS NOT NULL
      OR (v_decision.decision = 'Approved') <> (v_request.status IN ('Approved', 'Ordered')) THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'A procurement request must carry its standing decision.';
    END IF;
    IF v_decision.decision = 'Approved' AND (v_decision.quote_id IS DISTINCT FROM v_request.selected_quote_id
      OR (v_quote.supplier_id, v_quote.quantity, v_quote.total_amount, v_quote.version)
        IS DISTINCT FROM (v_decision.supplier_id, v_decision.quantity, v_decision.total_amount, v_decision.quote_version)) THEN
      RAISE EXCEPTION USING ERRCODE = '23514',
        MESSAGE = 'An approval covers exactly the selected quotation, supplier, quantity and amount; a change needs a fresh approval.';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.procurement_decisions d WHERE d.request_id = v_request_id AND d.superseded_at IS NULL
      AND d.id IS DISTINCT FROM v_request.current_decision_id)
    OR EXISTS (SELECT 1 FROM public.procurement_decisions d WHERE d.request_id = v_request_id AND d.decided_by = v_request.requested_by) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Only one standing decision, never by the requester, may apply to a request.';
  END IF;
  IF (v_request.status = 'Ordered') <> EXISTS (SELECT 1 FROM public.purchase_orders o WHERE o.request_id = v_request_id) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'A procurement request is ordered exactly when it has a purchase order.';
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.check_procurement_request() FROM PUBLIC, anon, authenticated;
CREATE CONSTRAINT TRIGGER check_procurement_request AFTER INSERT OR UPDATE ON public.procurement_requests
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.check_procurement_request();
CREATE CONSTRAINT TRIGGER check_procurement_quote AFTER INSERT OR UPDATE ON public.procurement_quotes
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.check_procurement_request();
CREATE CONSTRAINT TRIGGER check_procurement_decision AFTER INSERT OR UPDATE ON public.procurement_decisions
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.check_procurement_request();

-- An order carries exactly its standing approval's terms; its unvoided deliveries and
-- payments never exceed the ordered quantity and total; it is closed exactly when
-- fully delivered and paid (unless cancelled); and every supplier payment has exactly
-- one finance expense for the same amount, event, department and category, voided
-- exactly when the payment is. Checked at commit.
CREATE FUNCTION public.check_procurement_order() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_order_id uuid;
  v_order public.purchase_orders%ROWTYPE;
  v_delivered bigint;
  v_paid bigint;
BEGIN
  IF TG_TABLE_NAME = 'purchase_orders' THEN
    v_order_id := NEW.id;
  ELSIF TG_TABLE_NAME = 'finance_expenses' THEN
    v_order_id := NEW.purchase_order_id;
  ELSE
    v_order_id := NEW.order_id;
  END IF;
  IF v_order_id IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT * INTO v_order FROM public.purchase_orders WHERE id = v_order_id;
  IF NOT EXISTS (
    SELECT 1 FROM public.procurement_decisions d
    JOIN public.procurement_requests r ON r.id = d.request_id
    WHERE d.id = v_order.decision_id AND d.request_id = v_order.request_id AND d.decision = 'Approved'
      AND d.superseded_at IS NULL AND r.current_decision_id = d.id AND r.status = 'Ordered'
      AND (d.quote_id, d.supplier_id, d.quantity, d.total_amount)
        = (v_order.quote_id, v_order.supplier_id, v_order.quantity, v_order.total_amount)
      AND (r.event_id, r.department_id, r.service_category) = (v_order.event_id, v_order.department_id, v_order.service_category)
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'A purchase order carries exactly the approved quotation, supplier, quantity and amount.';
  END IF;
  SELECT coalesce(sum(quantity), 0) INTO v_delivered FROM public.procurement_deliveries WHERE order_id = v_order_id AND voided_at IS NULL;
  SELECT coalesce(sum(amount), 0) INTO v_paid FROM public.procurement_payments WHERE order_id = v_order_id AND voided_at IS NULL;
  IF v_delivered > v_order.quantity THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Deliveries cannot exceed the ordered quantity.';
  END IF;
  IF v_paid > v_order.total_amount THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Supplier payments cannot exceed the order total.';
  END IF;
  IF v_order.status = 'Cancelled' AND v_delivered > 0 THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'A purchase order with recorded deliveries cannot be cancelled.';
  END IF;
  IF v_order.status <> 'Cancelled' AND (v_order.status = 'Closed') <> (v_delivered = v_order.quantity AND v_paid = v_order.total_amount) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'A purchase order is closed exactly when it is fully delivered and fully paid.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.procurement_payments p
    WHERE p.order_id = v_order_id AND (
      (SELECT count(*) FROM public.finance_expenses e WHERE e.supplier_payment_id = p.id) <> 1
      OR NOT EXISTS (
        SELECT 1 FROM public.finance_expenses e
        WHERE e.supplier_payment_id = p.id AND e.purchase_order_id = v_order_id AND e.source = 'purchase_order'
          AND e.organization_id = v_order.organization_id AND e.event_id = v_order.event_id
          AND e.department_id IS NOT DISTINCT FROM v_order.department_id AND e.category = v_order.finance_category
          AND e.amount = p.amount AND e.paid_on = p.paid_on AND (e.voided_at IS NULL) = (p.voided_at IS NULL)
      )
    )
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Each supplier payment is one finance expense for the same amount, voided together.';
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.check_procurement_order() FROM PUBLIC, anon, authenticated;
CREATE CONSTRAINT TRIGGER check_purchase_order AFTER INSERT OR UPDATE ON public.purchase_orders
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.check_procurement_order();
CREATE CONSTRAINT TRIGGER check_procurement_delivery AFTER INSERT OR UPDATE ON public.procurement_deliveries
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.check_procurement_order();
CREATE CONSTRAINT TRIGGER check_procurement_payment AFTER INSERT OR UPDATE ON public.procurement_payments
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.check_procurement_order();
CREATE CONSTRAINT TRIGGER check_finance_expense_purchase_order AFTER INSERT OR UPDATE ON public.finance_expenses
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.check_procurement_order();

-- B06's update guard, extended: a supplier payment's expense changes only by being
-- voided together with its payment (through change_procurement); Finance cannot
-- correct or void it on its own. Everything else is as in 20261204000000.
CREATE OR REPLACE FUNCTION public.guard_finance_update() RETURNS trigger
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
      IF OLD.source = 'purchase_order' AND (
        (to_jsonb(NEW) - ARRAY['voided_at', 'voided_by', 'void_reason', 'version', 'updated_by', 'updated_at'])
          IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['voided_at', 'voided_by', 'void_reason', 'version', 'updated_by', 'updated_at'])
        OR NEW.voided_at IS NULL
        OR NOT EXISTS (SELECT 1 FROM public.procurement_payments p WHERE p.id = OLD.supplier_payment_id AND p.voided_at IS NOT NULL)
      ) THEN
        RAISE EXCEPTION USING ERRCODE = '55000',
          MESSAGE = 'This expense is a supplier payment. Void the payment in Procurement to reverse it.';
      END IF;
      IF (NEW.source, NEW.request_id, NEW.purchase_order_id, NEW.supplier_payment_id)
          IS DISTINCT FROM (OLD.source, OLD.request_id, OLD.purchase_order_id, OLD.supplier_payment_id)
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

-- ---- internal helpers (no client EXECUTE) --------------------------------------

-- A whole quantity between 1 and 1,000,000.
CREATE FUNCTION public.procurement_payload_quantity(p_value jsonb) RETURNS integer
LANGUAGE plpgsql IMMUTABLE SET search_path = public, pg_temp AS $$
DECLARE
  v_quantity numeric;
BEGIN
  IF jsonb_typeof(p_value) IS DISTINCT FROM 'number' THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Enter a whole quantity between 1 and 1,000,000.';
  END IF;
  v_quantity := p_value::text::numeric;
  IF v_quantity <> trunc(v_quantity) OR v_quantity < 1 OR v_quantity > 1000000 THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Enter a whole quantity between 1 and 1,000,000.';
  END IF;
  RETURN v_quantity::integer;
END;
$$;
REVOKE ALL ON FUNCTION public.procurement_payload_quantity(jsonb) FROM PUBLIC, anon, authenticated;

-- The payload's version must be the record's current version.
CREATE FUNCTION public.procurement_check_version(p_value jsonb, p_current integer, p_message text) RETURNS void
LANGUAGE plpgsql IMMUTABLE SET search_path = public, pg_temp AS $$
BEGIN
  IF jsonb_typeof(p_value) IS DISTINCT FROM 'number' OR p_value::text::numeric IS DISTINCT FROM p_current THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = p_message;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.procurement_check_version(jsonb, integer, text) FROM PUBLIC, anon, authenticated;

-- GHS 1,234.50 from pesewas, for messages.
CREATE FUNCTION public.procurement_money(p_amount bigint) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT 'GHS ' || to_char(p_amount / 100.0, 'FM999,999,999,990.00')
$$;
REVOKE ALL ON FUNCTION public.procurement_money(bigint) FROM PUBLIC, anon, authenticated;

-- True when p_actor already created this record in this organization with these
-- details. The creation entry in the history is compared, not the current row, so
-- a retry still matches after the record was later corrected, decided or closed.
CREATE FUNCTION public.procurement_creation_replayed(p_organization_id uuid, p_entity text, p_id uuid, p_actor uuid, p_details jsonb)
RETURNS boolean
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.procurement_activity
    WHERE organization_id = p_organization_id AND entity = p_entity AND entity_id = p_id
      AND action IN ('created', 'submitted', 'issued', 'recorded') AND actor_id = p_actor AND after @> p_details
  )
$$;
REVOKE ALL ON FUNCTION public.procurement_creation_replayed(uuid, text, uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;

-- Withdraw a request's standing approval (its terms are changing), keeping it in the
-- history as superseded. The caller moves the request back to 'Pending'.
CREATE FUNCTION public.procurement_withdraw_approval(p_organization_id uuid, p_event_id uuid, p_decision_id uuid,
  p_actor uuid, p_reason text) RETURNS void
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_before jsonb;
  v_after jsonb;
BEGIN
  SELECT to_jsonb(d) INTO v_before FROM public.procurement_decisions d WHERE d.id = p_decision_id FOR UPDATE;
  UPDATE public.procurement_decisions SET superseded_at = clock_timestamp(), superseded_by = p_actor, supersede_reason = p_reason
  WHERE id = p_decision_id RETURNING to_jsonb(procurement_decisions.*) INTO v_after;
  INSERT INTO public.procurement_activity(organization_id, event_id, entity, entity_id, action, actor_id, reason, before, after)
  VALUES (p_organization_id, p_event_id, 'decision', p_decision_id, 'superseded', p_actor, p_reason, v_before, v_after);
END;
$$;
REVOKE ALL ON FUNCTION public.procurement_withdraw_approval(uuid, uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;

-- ---- the reviewed write API ----------------------------------------------------

-- Actions (payload keys in camelCase; creations are idempotent per id):
--   supplier             id, name, category, location, contactName, email?, phone?
--   update-supplier      id, version, name, category, location, contactName, email?, phone?
--   set-supplier-active  id, version, active, reason (required to deactivate)
--   request              id, eventId, departmentId, title, category, quantity, estimatedCost, requiredDate, instructions?
--   update-request       id, version, departmentId, title, quantity, estimatedCost, requiredDate, instructions?, reason
--   cancel-request       id, version, reason
--   quote                id, requestId, supplierId, quantity, total, deliveryDate, terms
--   correct-quote        id, version, quantity, total, deliveryDate, terms, reason
--   void-quote           id, version, reason
--   select-quote         id (request), version, quoteId, reason (required when it replaces an approved quotation)
--   approve, reject      id (request), version, quoteId (approve: the selected quotation), comment
--   issue-order          id (new order), requestId, decisionId
--   cancel-order         id, version, reason
--   delivery             id, orderId, quantity, date, note?
--   void-delivery        id, reason
--   payment              id, orderId, amount, date, reference?   (also records the finance expense)
--   void-payment         id, reason                             (also voids the finance expense)
-- Owners and administrators may perform every action except reviewing their own
-- request. Event managers may only submit requests for events they manage, for a
-- department assigned to the event.
CREATE FUNCTION public.change_procurement(p_organization_id uuid, p_action text, p_payload jsonb DEFAULT '{}'::jsonb)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_payload jsonb := coalesce(p_payload, '{}'::jsonb);
  v_today date := public.finance_business_date();
  v_services text[] := ARRAY['Catering', 'Audiovisual', 'Venues', 'Printing', 'Branding', 'Security', 'Photography', 'Logistics'];
  v_event_bound boolean;
  v_id uuid;
  v_request_id uuid;
  v_quote_id uuid;
  v_order_id uuid;
  v_decision_id uuid;
  v_supplier_id uuid;
  v_expense_id uuid;
  v_event uuid;
  v_event_found boolean := false;
  v_archived timestamptz;
  v_department uuid;
  v_departments uuid[] := '{}';
  v_found_departments uuid[] := '{}';
  v_active_departments uuid[] := '{}';
  v_department_event boolean := false;
  v_role text;
  v_admin boolean;
  v_manager boolean := false;
  v_record_found boolean := true;
  v_supplier public.procurement_suppliers%ROWTYPE;
  v_request public.procurement_requests%ROWTYPE;
  v_quote public.procurement_quotes%ROWTYPE;
  v_decision public.procurement_decisions%ROWTYPE;
  v_order public.purchase_orders%ROWTYPE;
  v_delivery public.procurement_deliveries%ROWTYPE;
  v_payment public.procurement_payments%ROWTYPE;
  v_expense public.finance_expenses%ROWTYPE;
  v_before jsonb;
  v_after jsonb;
  v_details jsonb;
  v_item jsonb;
  v_name text;
  v_category text;
  v_location text;
  v_contact text;
  v_email text;
  v_phone text;
  v_title text;
  v_text text;
  v_terms text;
  v_reason text;
  v_quantity integer;
  v_amount bigint;
  v_date date;
  v_active boolean;
  v_number integer;
  v_delivered bigint;
  v_paid bigint;
  v_constraint text;
BEGIN
  -- Cheap early rejection only. Authority below comes from rows locked in this transaction.
  IF v_actor IS NULL OR NOT public.is_org_member(p_organization_id) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Procurement access denied.';
  END IF;
  IF p_action IS NULL OR p_action NOT IN ('supplier', 'update-supplier', 'set-supplier-active', 'request', 'update-request',
    'cancel-request', 'quote', 'correct-quote', 'void-quote', 'select-quote', 'approve', 'reject', 'issue-order',
    'cancel-order', 'delivery', 'void-delivery', 'payment', 'void-payment') OR jsonb_typeof(v_payload) <> 'object' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Unsupported procurement operation.';
  END IF;
  v_id := public.finance_payload_uuid(v_payload, 'id');
  IF v_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'A record identifier is required.';
  END IF;
  v_event_bound := p_action NOT IN ('supplier', 'update-supplier', 'set-supplier-active');

  -- Identify the event (immutable on every record) and departments without a lock.
  IF p_action = 'request' THEN
    v_event := public.finance_payload_uuid(v_payload, 'eventId');
    IF v_event IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Choose an event.';
    END IF;
    v_department := public.finance_payload_uuid(v_payload, 'departmentId');
    IF v_department IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Choose a department.';
    END IF;
    v_departments := ARRAY[v_department];
  ELSIF p_action IN ('update-request', 'cancel-request', 'select-quote', 'approve', 'reject') THEN
    v_request_id := v_id;
    SELECT event_id, department_id INTO v_event, v_department FROM public.procurement_requests
      WHERE id = v_request_id AND organization_id = p_organization_id;
    v_record_found := FOUND;
    IF p_action = 'update-request' AND v_record_found THEN
      v_departments := ARRAY[v_department];
      v_department := public.finance_payload_uuid(v_payload, 'departmentId');
      IF v_department IS NULL THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Choose a department.';
      END IF;
      v_departments := v_departments || v_department;
    ELSE
      v_department := NULL;
    END IF;
  ELSIF p_action IN ('quote', 'issue-order') THEN
    v_request_id := public.finance_payload_uuid(v_payload, 'requestId');
    IF v_request_id IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Choose a procurement request.';
    END IF;
    SELECT event_id INTO v_event FROM public.procurement_requests WHERE id = v_request_id AND organization_id = p_organization_id;
    v_record_found := FOUND;
  ELSIF p_action IN ('correct-quote', 'void-quote') THEN
    SELECT q.request_id, r.event_id INTO v_request_id, v_event FROM public.procurement_quotes q
      JOIN public.procurement_requests r ON r.id = q.request_id
      WHERE q.id = v_id AND q.organization_id = p_organization_id;
    v_record_found := FOUND;
  ELSIF p_action IN ('cancel-order', 'delivery', 'payment') THEN
    v_order_id := CASE WHEN p_action = 'cancel-order' THEN v_id ELSE public.finance_payload_uuid(v_payload, 'orderId') END;
    IF v_order_id IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Choose a purchase order.';
    END IF;
    SELECT event_id INTO v_event FROM public.purchase_orders WHERE id = v_order_id AND organization_id = p_organization_id;
    v_record_found := FOUND;
  ELSIF p_action = 'void-delivery' THEN
    SELECT d.order_id, o.event_id INTO v_order_id, v_event FROM public.procurement_deliveries d
      JOIN public.purchase_orders o ON o.id = d.order_id WHERE d.id = v_id AND d.organization_id = p_organization_id;
    v_record_found := FOUND;
  ELSIF p_action = 'void-payment' THEN
    SELECT p.order_id, o.event_id INTO v_order_id, v_event FROM public.procurement_payments p
      JOIN public.purchase_orders o ON o.id = p.order_id WHERE p.id = v_id AND p.organization_id = p_organization_id;
    v_record_found := FOUND;
  END IF;
  IF NOT v_record_found THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Procurement access denied.';
  END IF;

  -- Lock order: departments, event, actor account, actor membership,
  -- department-event link, event team, then the procurement records.
  IF cardinality(v_departments) > 0 THEN
    SELECT coalesce(array_agg(d.id), '{}'), coalesce(array_agg(d.id) FILTER (WHERE d.archived_at IS NULL), '{}')
      INTO v_found_departments, v_active_departments
    FROM (
      SELECT id, archived_at FROM public.organization_departments
      WHERE organization_id = p_organization_id AND id = ANY(v_departments) ORDER BY id FOR SHARE
    ) d;
  END IF;
  IF v_event_bound THEN
    SELECT archived_at INTO v_archived FROM public.events WHERE id = v_event AND organization_id = p_organization_id FOR SHARE;
    v_event_found := FOUND;
  END IF;
  PERFORM 1 FROM public.user_accounts WHERE user_id = v_actor AND status = 'active' FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Procurement access denied.';
  END IF;
  SELECT role::text INTO v_role FROM public.organization_members
    WHERE organization_id = p_organization_id AND user_id = v_actor FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Procurement access denied.';
  END IF;
  v_admin := v_role IN ('owner', 'admin');
  IF p_action = 'request' AND NOT v_admin AND v_event_found THEN
    PERFORM 1 FROM public.organization_department_events
      WHERE department_id = v_department AND event_id = v_event AND organization_id = p_organization_id FOR SHARE;
    v_department_event := FOUND;
    PERFORM 1 FROM public.event_team WHERE event_id = v_event AND user_id = v_actor FOR SHARE;
    v_manager := FOUND;
  END IF;

  IF p_action IN ('update-supplier', 'set-supplier-active') THEN
    SELECT * INTO v_supplier FROM public.procurement_suppliers
      WHERE id = v_id AND organization_id = p_organization_id FOR UPDATE;
    v_record_found := FOUND;
  ELSIF v_request_id IS NOT NULL THEN
    SELECT * INTO v_request FROM public.procurement_requests
      WHERE id = v_request_id AND organization_id = p_organization_id FOR UPDATE;
    IF p_action IN ('correct-quote', 'void-quote') THEN
      SELECT * INTO v_quote FROM public.procurement_quotes WHERE id = v_id AND organization_id = p_organization_id FOR UPDATE;
    END IF;
  ELSIF v_order_id IS NOT NULL THEN
    SELECT * INTO v_order FROM public.purchase_orders WHERE id = v_order_id AND organization_id = p_organization_id FOR UPDATE;
    IF p_action = 'void-delivery' THEN
      SELECT * INTO v_delivery FROM public.procurement_deliveries WHERE id = v_id FOR UPDATE;
    ELSIF p_action = 'void-payment' THEN
      SELECT * INTO v_payment FROM public.procurement_payments WHERE id = v_id FOR UPDATE;
      SELECT * INTO v_expense FROM public.finance_expenses WHERE supplier_payment_id = v_id FOR UPDATE;
    END IF;
  END IF;

  -- Authority from the locked rows: organization owners and administrators, or
  -- (new requests only) the event's assigned manager.
  IF NOT (v_admin OR (p_action = 'request' AND v_manager)) OR NOT v_record_found THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Procurement access denied.';
  END IF;
  IF v_event_bound THEN
    IF NOT v_event_found THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Choose an event in this organization.';
    END IF;
    IF v_archived IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'This event is archived. Its procurement is read-only.';
    END IF;
  END IF;
  IF v_department IS NOT NULL AND NOT v_department = ANY(v_found_departments) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Choose a department in this organization.';
  END IF;

  CASE p_action
  WHEN 'supplier', 'update-supplier' THEN
    v_name := public.finance_payload_text(v_payload->'name', 120, 'Enter a supplier name of up to 120 characters.');
    v_category := v_payload->>'category';
    IF v_category IS NULL OR NOT v_category = ANY(v_services) THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Choose a service category.';
    END IF;
    v_location := public.finance_payload_text(v_payload->'location', 120, 'Enter the supplier location (up to 120 characters).');
    v_contact := public.finance_payload_text(v_payload->'contactName', 120, 'Enter a contact name of up to 120 characters.');
    v_email := public.finance_payload_text(v_payload->'email', 254, 'Enter a valid email address.', false);
    IF v_email IS NOT NULL AND v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Enter a valid email address.';
    END IF;
    v_phone := public.finance_payload_text(v_payload->'phone', 40, 'Enter a phone number of up to 40 characters.', false);
    IF p_action = 'update-supplier' THEN
      PERFORM public.procurement_check_version(v_payload->'version', v_supplier.version,
        'This supplier changed since you opened it. Refresh and try again.');
      IF (v_name, v_category, v_location, v_contact, v_email, v_phone) IS NOT DISTINCT FROM
        (v_supplier.name, v_supplier.service_category, v_supplier.location, v_supplier.contact_name, v_supplier.email, v_supplier.phone) THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Change at least one detail to save the supplier.';
      END IF;
      v_before := to_jsonb(v_supplier);
      BEGIN
        UPDATE public.procurement_suppliers SET name = v_name, service_category = v_category, location = v_location,
          contact_name = v_contact, email = v_email, phone = v_phone, version = version + 1, updated_by = v_actor,
          updated_at = statement_timestamp()
        WHERE id = v_id RETURNING to_jsonb(procurement_suppliers.*) INTO v_after;
      EXCEPTION WHEN unique_violation THEN
        RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'An active supplier already uses this name.';
      END;
      INSERT INTO public.procurement_activity(organization_id, entity, entity_id, action, actor_id, before, after)
      VALUES (p_organization_id, 'supplier', v_id, 'updated', v_actor, v_before, v_after);
      RETURN v_id;
    END IF;
    v_details := jsonb_build_object('name', v_name, 'service_category', v_category, 'location', v_location,
      'contact_name', v_contact, 'email', v_email, 'phone', v_phone);
    IF EXISTS (SELECT 1 FROM public.procurement_suppliers WHERE id = v_id) THEN
      IF public.procurement_creation_replayed(p_organization_id, 'supplier', v_id, v_actor, v_details) THEN
        RETURN v_id;
      END IF;
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'This record was already saved with different details. Refresh to see it.';
    END IF;
    BEGIN
      INSERT INTO public.procurement_suppliers(id, organization_id, name, service_category, location, contact_name, email,
        phone, created_by, updated_by)
      VALUES (v_id, p_organization_id, v_name, v_category, v_location, v_contact, v_email, v_phone, v_actor, v_actor)
      RETURNING to_jsonb(procurement_suppliers.*) INTO v_after;
    EXCEPTION WHEN unique_violation THEN
      GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
      IF v_constraint = 'procurement_suppliers_active_name' THEN
        RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'An active supplier already uses this name.';
      END IF;
      IF public.procurement_creation_replayed(p_organization_id, 'supplier', v_id, v_actor, v_details) THEN
        RETURN v_id;
      END IF;
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'This record was already saved with different details. Refresh to see it.';
    END;
    INSERT INTO public.procurement_activity(organization_id, entity, entity_id, action, actor_id, after)
    VALUES (p_organization_id, 'supplier', v_id, 'created', v_actor, v_after);
    RETURN v_id;

  WHEN 'set-supplier-active' THEN
    PERFORM public.procurement_check_version(v_payload->'version', v_supplier.version,
      'This supplier changed since you opened it. Refresh and try again.');
    IF jsonb_typeof(v_payload->'active') IS DISTINCT FROM 'boolean' THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Unsupported procurement operation.';
    END IF;
    v_active := (v_payload->>'active')::boolean;
    IF v_active = v_supplier.active THEN
      RAISE EXCEPTION USING ERRCODE = '55000',
        MESSAGE = CASE WHEN v_active THEN 'This supplier is already active.' ELSE 'This supplier is already inactive.' END;
    END IF;
    v_reason := public.finance_payload_text(v_payload->'reason', 2000,
      'Enter the reason for deactivating this supplier (up to 2,000 characters).', NOT v_active);
    v_before := to_jsonb(v_supplier);
    BEGIN
      UPDATE public.procurement_suppliers SET active = v_active,
        deactivated_at = CASE WHEN v_active THEN NULL ELSE clock_timestamp() END,
        deactivated_by = CASE WHEN v_active THEN NULL ELSE v_actor END,
        deactivation_reason = CASE WHEN v_active THEN NULL ELSE v_reason END,
        version = version + 1, updated_by = v_actor, updated_at = statement_timestamp()
      WHERE id = v_id RETURNING to_jsonb(procurement_suppliers.*) INTO v_after;
    EXCEPTION WHEN unique_violation THEN
      RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'An active supplier already uses this name.';
    END;
    INSERT INTO public.procurement_activity(organization_id, entity, entity_id, action, actor_id, reason, before, after)
    VALUES (p_organization_id, 'supplier', v_id, CASE WHEN v_active THEN 'activated' ELSE 'deactivated' END, v_actor,
      v_reason, v_before, v_after);
    RETURN v_id;

  WHEN 'request' THEN
    v_title := public.finance_payload_text(v_payload->'title', 140, 'Enter a request title of up to 140 characters.');
    v_category := v_payload->>'category';
    IF v_category IS NULL OR NOT v_category = ANY(v_services) THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Choose a service category.';
    END IF;
    v_quantity := public.procurement_payload_quantity(v_payload->'quantity');
    v_amount := public.finance_payload_amount(v_payload->'estimatedCost');
    v_date := public.finance_payload_date(v_payload->'requiredDate');
    v_text := public.finance_payload_text(v_payload->'instructions', 2000, 'Enter specifications of up to 2,000 characters.', false);
    v_details := jsonb_build_object('event_id', v_event, 'department_id', v_department, 'title', v_title,
      'service_category', v_category, 'quantity', v_quantity, 'estimated_cost', v_amount, 'required_on', v_date,
      'instructions', v_text);
    -- A retry of a creation that already committed returns the original record,
    -- before any check whose answer can change over time.
    IF EXISTS (SELECT 1 FROM public.procurement_requests WHERE id = v_id) THEN
      IF public.procurement_creation_replayed(p_organization_id, 'request', v_id, v_actor, v_details) THEN
        RETURN v_id;
      END IF;
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'This record was already saved with different details. Refresh to see it.';
    END IF;
    IF NOT v_department = ANY(v_active_departments) THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Choose an active department in this organization.';
    END IF;
    IF NOT v_admin AND NOT v_department_event THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Choose a department assigned to this event.';
    END IF;
    BEGIN
      INSERT INTO public.procurement_requests(id, organization_id, event_id, department_id, title, service_category, quantity,
        estimated_cost, required_on, instructions, requested_by, requested_at, updated_by)
      VALUES (v_id, p_organization_id, v_event, v_department, v_title, v_category, v_quantity, v_amount, v_date, v_text,
        v_actor, clock_timestamp(), v_actor)
      RETURNING to_jsonb(procurement_requests.*) INTO v_after;
    EXCEPTION WHEN unique_violation THEN
      IF public.procurement_creation_replayed(p_organization_id, 'request', v_id, v_actor, v_details) THEN
        RETURN v_id;
      END IF;
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'This record was already saved with different details. Refresh to see it.';
    END;
    INSERT INTO public.procurement_activity(organization_id, event_id, entity, entity_id, action, actor_id, after)
    VALUES (p_organization_id, v_event, 'request', v_id, 'submitted', v_actor, v_after);
    RETURN v_id;

  WHEN 'update-request', 'cancel-request' THEN
    IF v_request.status NOT IN ('Pending', 'Approved') THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = CASE v_request.status
        WHEN 'Ordered' THEN 'This request has a purchase order. Cancel the purchase order instead.'
        WHEN 'Cancelled' THEN 'This request was already cancelled.'
        ELSE 'A rejected request is closed and cannot change.' END;
    END IF;
    PERFORM public.procurement_check_version(v_payload->'version', v_request.version,
      'This request changed since you opened it. Refresh and try again.');
    v_reason := public.finance_payload_text(v_payload->'reason', 2000,
      CASE WHEN p_action = 'cancel-request' THEN 'Enter the reason for cancelling this request (up to 2,000 characters).'
        ELSE 'Enter the reason for this correction (up to 2,000 characters).' END);
    v_before := to_jsonb(v_request);
    IF p_action = 'update-request' THEN
      v_title := public.finance_payload_text(v_payload->'title', 140, 'Enter a request title of up to 140 characters.');
      v_quantity := public.procurement_payload_quantity(v_payload->'quantity');
      v_amount := public.finance_payload_amount(v_payload->'estimatedCost');
      v_date := public.finance_payload_date(v_payload->'requiredDate');
      v_text := public.finance_payload_text(v_payload->'instructions', 2000, 'Enter specifications of up to 2,000 characters.', false);
      IF v_department IS DISTINCT FROM v_request.department_id AND NOT v_department = ANY(v_active_departments) THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Choose an active department in this organization.';
      END IF;
      IF (v_department, v_title, v_quantity, v_amount, v_date, v_text) IS NOT DISTINCT FROM (v_request.department_id,
        v_request.title, v_request.quantity, v_request.estimated_cost, v_request.required_on, v_request.instructions) THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Change at least one detail to record a correction.';
      END IF;
    END IF;
    -- Any change to an approved request withdraws its approval.
    IF v_request.status = 'Approved' THEN
      PERFORM public.procurement_withdraw_approval(p_organization_id, v_event, v_request.current_decision_id, v_actor, v_reason);
    END IF;
    IF p_action = 'cancel-request' THEN
      UPDATE public.procurement_requests SET status = 'Cancelled', current_decision_id = NULL, cancelled_at = clock_timestamp(),
        cancelled_by = v_actor, cancel_reason = v_reason, version = version + 1, updated_by = v_actor,
        updated_at = statement_timestamp()
      WHERE id = v_request_id RETURNING to_jsonb(procurement_requests.*) INTO v_after;
    ELSE
      UPDATE public.procurement_requests SET department_id = v_department, title = v_title, quantity = v_quantity,
        estimated_cost = v_amount, required_on = v_date, instructions = v_text, status = 'Pending', current_decision_id = NULL,
        version = version + 1, updated_by = v_actor, updated_at = statement_timestamp()
      WHERE id = v_request_id RETURNING to_jsonb(procurement_requests.*) INTO v_after;
    END IF;
    INSERT INTO public.procurement_activity(organization_id, event_id, entity, entity_id, action, actor_id, reason, before, after)
    VALUES (p_organization_id, v_event, 'request', v_request_id,
      CASE WHEN p_action = 'cancel-request' THEN 'cancelled' ELSE 'corrected' END, v_actor, v_reason, v_before, v_after);
    RETURN v_request_id;

  WHEN 'quote' THEN
    v_supplier_id := public.finance_payload_uuid(v_payload, 'supplierId');
    IF v_supplier_id IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Choose a supplier.';
    END IF;
    v_quantity := public.procurement_payload_quantity(v_payload->'quantity');
    v_amount := public.finance_payload_amount(v_payload->'total');
    v_date := public.finance_payload_date(v_payload->'deliveryDate');
    v_terms := public.finance_payload_text(v_payload->'terms', 1000, 'Enter the quoted payment terms (up to 1,000 characters).');
    v_details := jsonb_build_object('request_id', v_request_id, 'supplier_id', v_supplier_id, 'quantity', v_quantity,
      'total_amount', v_amount, 'delivery_on', v_date, 'terms', v_terms);
    IF EXISTS (SELECT 1 FROM public.procurement_quotes WHERE id = v_id) THEN
      IF public.procurement_creation_replayed(p_organization_id, 'quote', v_id, v_actor, v_details) THEN
        RETURN v_id;
      END IF;
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'This record was already saved with different details. Refresh to see it.';
    END IF;
    IF v_request.status NOT IN ('Pending', 'Approved') THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'Quotations can be recorded only while a request is pending or approved.';
    END IF;
    SELECT * INTO v_supplier FROM public.procurement_suppliers
      WHERE id = v_supplier_id AND organization_id = p_organization_id FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Choose a supplier in this organization.';
    END IF;
    IF NOT v_supplier.active THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Choose an active supplier.';
    END IF;
    IF v_supplier.service_category <> v_request.service_category THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Choose a supplier in this request''s service category.';
    END IF;
    BEGIN
      INSERT INTO public.procurement_quotes(id, organization_id, request_id, supplier_id, quantity, total_amount, delivery_on,
        terms, recorded_by, updated_by)
      VALUES (v_id, p_organization_id, v_request_id, v_supplier_id, v_quantity, v_amount, v_date, v_terms, v_actor, v_actor)
      RETURNING to_jsonb(procurement_quotes.*) INTO v_after;
    EXCEPTION WHEN unique_violation THEN
      IF public.procurement_creation_replayed(p_organization_id, 'quote', v_id, v_actor, v_details) THEN
        RETURN v_id;
      END IF;
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'This record was already saved with different details. Refresh to see it.';
    END;
    -- The comparison an approver reviews has changed.
    UPDATE public.procurement_requests SET version = version + 1, updated_by = v_actor, updated_at = statement_timestamp()
      WHERE id = v_request_id;
    INSERT INTO public.procurement_activity(organization_id, event_id, entity, entity_id, action, actor_id, after)
    VALUES (p_organization_id, v_event, 'quote', v_id, 'created', v_actor, v_after);
    RETURN v_id;

  WHEN 'correct-quote', 'void-quote' THEN
    IF v_quote.voided_at IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'This quotation was voided and cannot change.';
    END IF;
    IF v_request.status NOT IN ('Pending', 'Approved') THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = CASE WHEN v_request.status = 'Ordered'
        THEN 'This request has a purchase order, so its quotations cannot change. Cancel the purchase order instead.'
        ELSE 'This request is closed, so its quotations cannot change.' END;
    END IF;
    PERFORM public.procurement_check_version(v_payload->'version', v_quote.version,
      'This quotation changed since you opened it. Refresh and try again.');
    v_reason := public.finance_payload_text(v_payload->'reason', 2000,
      CASE WHEN p_action = 'void-quote' THEN 'Enter the reason for voiding this quotation (up to 2,000 characters).'
        ELSE 'Enter the reason for this correction (up to 2,000 characters).' END);
    v_before := to_jsonb(v_quote);
    IF p_action = 'void-quote' THEN
      UPDATE public.procurement_quotes SET voided_at = clock_timestamp(), voided_by = v_actor, void_reason = v_reason,
        version = version + 1, updated_by = v_actor, updated_at = statement_timestamp()
      WHERE id = v_id RETURNING to_jsonb(procurement_quotes.*) INTO v_after;
    ELSE
      v_quantity := public.procurement_payload_quantity(v_payload->'quantity');
      v_amount := public.finance_payload_amount(v_payload->'total');
      v_date := public.finance_payload_date(v_payload->'deliveryDate');
      v_terms := public.finance_payload_text(v_payload->'terms', 1000, 'Enter the quoted payment terms (up to 1,000 characters).');
      IF (v_quantity, v_amount, v_date, v_terms) IS NOT DISTINCT FROM
        (v_quote.quantity, v_quote.total_amount, v_quote.delivery_on, v_quote.terms) THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Change at least one detail to record a correction.';
      END IF;
      UPDATE public.procurement_quotes SET quantity = v_quantity, total_amount = v_amount, delivery_on = v_date, terms = v_terms,
        version = version + 1, updated_by = v_actor, updated_at = statement_timestamp()
      WHERE id = v_id RETURNING to_jsonb(procurement_quotes.*) INTO v_after;
    END IF;
    -- Changing the selected quotation of an approved request withdraws the approval.
    IF v_request.selected_quote_id = v_id AND v_request.status = 'Approved' THEN
      PERFORM public.procurement_withdraw_approval(p_organization_id, v_event, v_request.current_decision_id, v_actor, v_reason);
    END IF;
    UPDATE public.procurement_requests SET
      selected_quote_id = CASE WHEN p_action = 'void-quote' AND selected_quote_id = v_id THEN NULL ELSE selected_quote_id END,
      status = CASE WHEN selected_quote_id = v_id THEN 'Pending' ELSE status END,
      current_decision_id = CASE WHEN selected_quote_id = v_id THEN NULL ELSE current_decision_id END,
      version = version + 1, updated_by = v_actor, updated_at = statement_timestamp()
    WHERE id = v_request_id;
    INSERT INTO public.procurement_activity(organization_id, event_id, entity, entity_id, action, actor_id, reason, before, after)
    VALUES (p_organization_id, v_event, 'quote', v_id, CASE WHEN p_action = 'void-quote' THEN 'voided' ELSE 'corrected' END,
      v_actor, v_reason, v_before, v_after);
    RETURN v_id;

  WHEN 'select-quote' THEN
    IF v_request.status NOT IN ('Pending', 'Approved') THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'Only a pending or approved request can change its selected quotation.';
    END IF;
    PERFORM public.procurement_check_version(v_payload->'version', v_request.version,
      'This request changed since you opened it. Refresh and try again.');
    v_quote_id := public.finance_payload_uuid(v_payload, 'quoteId');
    SELECT * INTO v_quote FROM public.procurement_quotes WHERE id = v_quote_id AND request_id = v_request_id FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Choose a quotation for this request.';
    END IF;
    IF v_quote.voided_at IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Choose a quotation that has not been voided.';
    END IF;
    IF v_request.selected_quote_id = v_quote_id THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'This quotation is already selected.';
    END IF;
    SELECT * INTO v_supplier FROM public.procurement_suppliers WHERE id = v_quote.supplier_id FOR SHARE;
    IF NOT v_supplier.active THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Choose a quotation from an active supplier.';
    END IF;
    v_reason := public.finance_payload_text(v_payload->'reason', 2000,
      'Enter the reason for replacing the approved quotation (up to 2,000 characters).', v_request.status = 'Approved');
    v_before := to_jsonb(v_request);
    IF v_request.status = 'Approved' THEN
      PERFORM public.procurement_withdraw_approval(p_organization_id, v_event, v_request.current_decision_id, v_actor, v_reason);
    END IF;
    UPDATE public.procurement_requests SET selected_quote_id = v_quote_id, status = 'Pending', current_decision_id = NULL,
      version = version + 1, updated_by = v_actor, updated_at = statement_timestamp()
    WHERE id = v_request_id RETURNING to_jsonb(procurement_requests.*) INTO v_after;
    INSERT INTO public.procurement_activity(organization_id, event_id, entity, entity_id, action, actor_id, reason, before, after)
    VALUES (p_organization_id, v_event, 'request', v_request_id, 'selected', v_actor, v_reason, v_before, v_after);
    RETURN v_request_id;

  WHEN 'approve', 'reject' THEN
    IF v_request.status <> 'Pending' THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = CASE v_request.status
        WHEN 'Approved' THEN 'This purchase is already approved.'
        WHEN 'Rejected' THEN 'This purchase was already rejected.'
        WHEN 'Ordered' THEN 'This request already has a purchase order.'
        ELSE 'This request was cancelled.' END;
    END IF;
    IF v_request.requested_by = v_actor THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'You cannot review your own procurement request.';
    END IF;
    PERFORM public.procurement_check_version(v_payload->'version', v_request.version,
      'This request changed since you opened it. Review the current quotations and try again.');
    v_text := public.finance_payload_text(v_payload->'comment', 2000, 'Enter a review comment of up to 2,000 characters.');
    IF v_request.selected_quote_id IS NOT NULL THEN
      SELECT * INTO v_quote FROM public.procurement_quotes WHERE id = v_request.selected_quote_id FOR SHARE;
      SELECT * INTO v_supplier FROM public.procurement_suppliers WHERE id = v_quote.supplier_id FOR SHARE;
    END IF;
    IF p_action = 'approve' THEN
      IF v_request.selected_quote_id IS NULL THEN
        RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'Select a quotation before approving this purchase.';
      END IF;
      IF public.finance_payload_uuid(v_payload, 'quoteId') IS DISTINCT FROM v_request.selected_quote_id THEN
        RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'The selected quotation changed since you opened it. Review it and try again.';
      END IF;
      IF NOT v_supplier.active THEN
        RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'The selected supplier is inactive. Select another quotation.';
      END IF;
    END IF;
    v_before := to_jsonb(v_request);
    INSERT INTO public.procurement_decisions(organization_id, request_id, decision, quote_id, supplier_id, quantity,
      total_amount, quote_version, comment, decided_by)
    VALUES (p_organization_id, v_request_id, CASE WHEN p_action = 'approve' THEN 'Approved' ELSE 'Rejected' END,
      v_quote.id, v_quote.supplier_id, v_quote.quantity, v_quote.total_amount, v_quote.version, v_text, v_actor)
    RETURNING * INTO v_decision;
    UPDATE public.procurement_requests SET status = v_decision.decision, current_decision_id = v_decision.id,
      version = version + 1, updated_by = v_actor, updated_at = statement_timestamp()
    WHERE id = v_request_id RETURNING to_jsonb(procurement_requests.*) INTO v_after;
    INSERT INTO public.procurement_activity(organization_id, event_id, entity, entity_id, action, actor_id, reason, before, after)
    VALUES (p_organization_id, v_event, 'decision', v_decision.id, 'created', v_actor, v_text, NULL, to_jsonb(v_decision)),
      (p_organization_id, v_event, 'request', v_request_id, CASE WHEN p_action = 'approve' THEN 'approved' ELSE 'rejected' END,
        v_actor, v_text, v_before, v_after);
    RETURN v_request_id;

  WHEN 'issue-order' THEN
    v_decision_id := public.finance_payload_uuid(v_payload, 'decisionId');
    IF v_decision_id IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Choose the approved purchase.';
    END IF;
    v_details := jsonb_build_object('request_id', v_request_id, 'decision_id', v_decision_id);
    IF EXISTS (SELECT 1 FROM public.purchase_orders WHERE id = v_id) THEN
      IF public.procurement_creation_replayed(p_organization_id, 'order', v_id, v_actor, v_details) THEN
        RETURN v_id;
      END IF;
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'This record was already saved with different details. Refresh to see it.';
    END IF;
    IF v_request.status <> 'Approved' THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = CASE v_request.status
        WHEN 'Ordered' THEN 'This request already has a purchase order.'
        WHEN 'Pending' THEN 'Approve this purchase before issuing a purchase order.'
        WHEN 'Rejected' THEN 'A rejected purchase cannot be ordered.'
        ELSE 'A cancelled request cannot be ordered.' END;
    END IF;
    IF v_request.current_decision_id IS DISTINCT FROM v_decision_id THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'The approval changed since you opened it. Refresh and review it again.';
    END IF;
    SELECT * INTO v_decision FROM public.procurement_decisions WHERE id = v_decision_id FOR SHARE;
    SELECT * INTO v_quote FROM public.procurement_quotes WHERE id = v_decision.quote_id FOR SHARE;
    IF v_quote.voided_at IS NOT NULL OR v_quote.id IS DISTINCT FROM v_request.selected_quote_id
      OR (v_quote.supplier_id, v_quote.quantity, v_quote.total_amount, v_quote.version)
        IS DISTINCT FROM (v_decision.supplier_id, v_decision.quantity, v_decision.total_amount, v_decision.quote_version) THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'The approved quotation changed. It needs a fresh approval.';
    END IF;
    SELECT * INTO v_supplier FROM public.procurement_suppliers WHERE id = v_decision.supplier_id FOR SHARE;
    IF NOT v_supplier.active THEN
      RAISE EXCEPTION USING ERRCODE = '55000',
        MESSAGE = 'The approved supplier is inactive. Reactivate it, or select and approve another quotation.';
    END IF;
    BEGIN
      INSERT INTO public.procurement_counters(organization_id) VALUES (p_organization_id) ON CONFLICT DO NOTHING;
      SELECT last_order_number + 1 INTO v_number FROM public.procurement_counters
        WHERE organization_id = p_organization_id FOR UPDATE;
      UPDATE public.procurement_counters SET last_order_number = v_number WHERE organization_id = p_organization_id;
      INSERT INTO public.purchase_orders(id, organization_id, number, request_id, decision_id, quote_id, supplier_id, event_id,
        department_id, service_category, finance_category, title, quantity, total_amount, delivery_due, terms, issued_by,
        issued_on, updated_by)
      -- At least four digits (PO-0001), never truncated: PO-9999 is followed by PO-10000.
      VALUES (v_id, p_organization_id, 'PO-' || lpad(v_number::text, greatest(4, length(v_number::text)), '0'), v_request_id, v_decision_id, v_quote.id,
        v_decision.supplier_id, v_event, v_request.department_id, v_request.service_category,
        CASE v_request.service_category WHEN 'Catering' THEN 'Hospitality' WHEN 'Audiovisual' THEN 'Production'
          WHEN 'Venues' THEN 'Venue' WHEN 'Printing' THEN 'Marketing' WHEN 'Branding' THEN 'Marketing'
          WHEN 'Security' THEN 'Venue' WHEN 'Photography' THEN 'Production' WHEN 'Logistics' THEN 'Travel' END,
        v_request.title, v_decision.quantity, v_decision.total_amount, v_quote.delivery_on, v_quote.terms, v_actor, v_today, v_actor)
      RETURNING * INTO v_order;
    EXCEPTION WHEN unique_violation THEN
      IF public.procurement_creation_replayed(p_organization_id, 'order', v_id, v_actor, v_details) THEN
        RETURN v_id;
      END IF;
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'This request already has a purchase order.';
    END;
    v_before := to_jsonb(v_request);
    UPDATE public.procurement_requests SET status = 'Ordered', version = version + 1, updated_by = v_actor,
      updated_at = statement_timestamp()
    WHERE id = v_request_id RETURNING to_jsonb(procurement_requests.*) INTO v_after;
    INSERT INTO public.procurement_activity(organization_id, event_id, entity, entity_id, action, actor_id, before, after)
    VALUES (p_organization_id, v_event, 'order', v_id, 'issued', v_actor, NULL, to_jsonb(v_order)),
      (p_organization_id, v_event, 'request', v_request_id, 'ordered', v_actor, v_before, v_after);
    RETURN v_id;

  WHEN 'cancel-order' THEN
    IF v_order.status <> 'Open' THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = CASE v_order.status
        WHEN 'Closed' THEN 'A closed order is fully delivered and paid and cannot be cancelled.'
        ELSE 'This purchase order was already cancelled.' END;
    END IF;
    PERFORM public.procurement_check_version(v_payload->'version', v_order.version,
      'This purchase order changed since you opened it. Refresh and try again.');
    -- Goods or services already received are owed for: cancelling would hide that
    -- obligation. Only an order with no recorded (unvoided) delivery can be cancelled;
    -- deposits already paid stay actual expenses.
    IF EXISTS (SELECT 1 FROM public.procurement_deliveries WHERE order_id = v_order_id AND voided_at IS NULL) THEN
      RAISE EXCEPTION USING ERRCODE = '55000',
        MESSAGE = 'Deliveries are recorded against this purchase order, so it cannot be cancelled.';
    END IF;
    v_reason := public.finance_payload_text(v_payload->'reason', 2000,
      'Enter the reason for cancelling this purchase order (up to 2,000 characters).');
    v_before := to_jsonb(v_order);
    UPDATE public.purchase_orders SET status = 'Cancelled', cancelled_at = clock_timestamp(), cancelled_by = v_actor,
      cancel_reason = v_reason, version = version + 1, updated_by = v_actor, updated_at = statement_timestamp()
    WHERE id = v_order_id RETURNING to_jsonb(purchase_orders.*) INTO v_after;
    INSERT INTO public.procurement_activity(organization_id, event_id, entity, entity_id, action, actor_id, reason, before, after)
    VALUES (p_organization_id, v_event, 'order', v_order_id, 'cancelled', v_actor, v_reason, v_before, v_after);
    RETURN v_order_id;

  WHEN 'delivery', 'payment' THEN
    v_date := public.finance_payload_date(v_payload->'date');
    IF p_action = 'delivery' THEN
      v_quantity := public.procurement_payload_quantity(v_payload->'quantity');
      v_text := public.finance_payload_text(v_payload->'note', 1000, 'Enter delivery notes of up to 1,000 characters.', false);
      v_details := jsonb_build_object('order_id', v_order_id, 'quantity', v_quantity, 'delivered_on', v_date, 'note', v_text);
      IF EXISTS (SELECT 1 FROM public.procurement_deliveries WHERE id = v_id) THEN
        IF public.procurement_creation_replayed(p_organization_id, 'delivery', v_id, v_actor, v_details) THEN
          RETURN v_id;
        END IF;
        RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'This record was already saved with different details. Refresh to see it.';
      END IF;
      IF v_date > v_today THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'A delivery date cannot be later than today in Ghana (GMT).';
      END IF;
    ELSE
      v_amount := public.finance_payload_amount(v_payload->'amount');
      v_text := public.finance_payload_text(v_payload->'reference', 200, 'Enter a payment reference of up to 200 characters.', false);
      v_details := jsonb_build_object('order_id', v_order_id, 'amount', v_amount, 'paid_on', v_date, 'reference', v_text);
      IF EXISTS (SELECT 1 FROM public.procurement_payments WHERE id = v_id) THEN
        IF public.procurement_creation_replayed(p_organization_id, 'payment', v_id, v_actor, v_details) THEN
          RETURN v_id;
        END IF;
        RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'This record was already saved with different details. Refresh to see it.';
      END IF;
      IF v_date > v_today THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'A payment date cannot be later than today in Ghana (GMT).';
      END IF;
    END IF;
    IF v_order.status <> 'Open' THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = CASE v_order.status
        WHEN 'Closed' THEN 'This purchase order is fully delivered and paid.'
        ELSE 'This purchase order was cancelled.' END;
    END IF;
    -- Cumulative totals under the order lock, so concurrent records cannot exceed them.
    SELECT coalesce(sum(quantity), 0) INTO v_delivered FROM public.procurement_deliveries WHERE order_id = v_order_id AND voided_at IS NULL;
    SELECT coalesce(sum(amount), 0) INTO v_paid FROM public.procurement_payments WHERE order_id = v_order_id AND voided_at IS NULL;
    IF p_action = 'delivery' THEN
      IF v_delivered + v_quantity > v_order.quantity THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = CASE WHEN v_delivered >= v_order.quantity
          THEN 'Every ordered unit has already been delivered.'
          ELSE 'Only ' || (v_order.quantity - v_delivered) || ' of ' || v_order.quantity || ' units remain to be delivered.' END;
      END IF;
      BEGIN
        INSERT INTO public.procurement_deliveries(id, organization_id, order_id, quantity, delivered_on, note, recorded_by)
        VALUES (v_id, p_organization_id, v_order_id, v_quantity, v_date, v_text, v_actor)
        RETURNING to_jsonb(procurement_deliveries.*) INTO v_after;
      EXCEPTION WHEN unique_violation THEN
        IF public.procurement_creation_replayed(p_organization_id, 'delivery', v_id, v_actor, v_details) THEN
          RETURN v_id;
        END IF;
        RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'This record was already saved with different details. Refresh to see it.';
      END;
      v_delivered := v_delivered + v_quantity;
    ELSE
      IF v_paid + v_amount > v_order.total_amount THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = CASE WHEN v_paid >= v_order.total_amount
          THEN 'This purchase order is already fully paid.'
          ELSE 'This payment exceeds the outstanding balance of ' || public.procurement_money(v_order.total_amount - v_paid) || '.' END;
      END IF;
      BEGIN
        INSERT INTO public.procurement_payments(id, organization_id, order_id, amount, paid_on, reference, recorded_by)
        VALUES (v_id, p_organization_id, v_order_id, v_amount, v_date, v_text, v_actor)
        RETURNING to_jsonb(procurement_payments.*) INTO v_after;
      EXCEPTION WHEN unique_violation THEN
        IF public.procurement_creation_replayed(p_organization_id, 'payment', v_id, v_actor, v_details) THEN
          RETURN v_id;
        END IF;
        RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'This record was already saved with different details. Refresh to see it.';
      END;
      -- The actual expense, in the same transaction: the commitment falls by exactly
      -- what actual expenses rise.
      v_expense_id := gen_random_uuid();
      INSERT INTO public.finance_expenses(id, organization_id, event_id, department_id, category, description, amount, paid_on,
        source, purchase_order_id, supplier_payment_id, recorded_by, updated_by)
      VALUES (v_expense_id, p_organization_id, v_event, v_order.department_id, v_order.finance_category,
        left(v_order.number || ' · ' || v_order.title, 200), v_amount, v_date, 'purchase_order', v_order_id, v_id, v_actor, v_actor)
      RETURNING to_jsonb(finance_expenses.*) INTO v_item;
      INSERT INTO public.finance_activity(organization_id, event_id, entity, entity_id, action, actor_id, after)
      VALUES (p_organization_id, v_event, 'expense', v_expense_id, 'created', v_actor, v_item);
      v_after := v_after || jsonb_build_object('expense_id', v_expense_id);
      v_paid := v_paid + v_amount;
    END IF;
    INSERT INTO public.procurement_activity(organization_id, event_id, entity, entity_id, action, actor_id, after)
    VALUES (p_organization_id, v_event, p_action, v_id, 'recorded', v_actor, v_after);
    -- Every recorded delivery or payment advances the order's version exactly once
    -- (closing it in the same update when it is now fully delivered and paid), so a
    -- change prepared against the order's earlier state, such as a cancellation, is
    -- refused as stale.
    v_before := to_jsonb(v_order);
    UPDATE public.purchase_orders
      SET status = CASE WHEN v_delivered = v_order.quantity AND v_paid = v_order.total_amount THEN 'Closed' ELSE 'Open' END,
        closed_at = CASE WHEN v_delivered = v_order.quantity AND v_paid = v_order.total_amount THEN clock_timestamp() END,
        version = version + 1, updated_by = v_actor, updated_at = statement_timestamp()
      WHERE id = v_order_id RETURNING to_jsonb(purchase_orders.*) INTO v_after;
    IF v_after->>'status' = 'Closed' THEN
      INSERT INTO public.procurement_activity(organization_id, event_id, entity, entity_id, action, actor_id, before, after)
      VALUES (p_organization_id, v_event, 'order', v_order_id, 'closed', v_actor, v_before, v_after);
    END IF;
    RETURN v_id;

  WHEN 'void-delivery', 'void-payment' THEN
    IF (p_action = 'void-delivery' AND v_delivery.voided_at IS NOT NULL)
      OR (p_action = 'void-payment' AND v_payment.voided_at IS NOT NULL) THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = CASE WHEN p_action = 'void-delivery'
        THEN 'This delivery was already voided.' ELSE 'This payment was already voided.' END;
    END IF;
    v_reason := public.finance_payload_text(v_payload->'reason', 2000,
      'Enter the reason for voiding this record (up to 2,000 characters).');
    IF p_action = 'void-delivery' THEN
      v_before := to_jsonb(v_delivery);
      UPDATE public.procurement_deliveries SET voided_at = clock_timestamp(), voided_by = v_actor, void_reason = v_reason
        WHERE id = v_id RETURNING to_jsonb(procurement_deliveries.*) INTO v_after;
      INSERT INTO public.procurement_activity(organization_id, event_id, entity, entity_id, action, actor_id, reason, before, after)
      VALUES (p_organization_id, v_event, 'delivery', v_id, 'voided', v_actor, v_reason, v_before, v_after);
    ELSE
      v_before := to_jsonb(v_payment);
      UPDATE public.procurement_payments SET voided_at = clock_timestamp(), voided_by = v_actor, void_reason = v_reason
        WHERE id = v_id RETURNING to_jsonb(procurement_payments.*) INTO v_after;
      -- Reverse the expense in the same transaction.
      UPDATE public.finance_expenses SET voided_at = clock_timestamp(), voided_by = v_actor, void_reason = v_reason,
        version = version + 1, updated_by = v_actor, updated_at = statement_timestamp()
      WHERE id = v_expense.id RETURNING to_jsonb(finance_expenses.*) INTO v_item;
      INSERT INTO public.finance_activity(organization_id, event_id, entity, entity_id, action, actor_id, reason, before, after)
      VALUES (p_organization_id, v_event, 'expense', v_expense.id, 'voided', v_actor, v_reason, to_jsonb(v_expense), v_item);
      INSERT INTO public.procurement_activity(organization_id, event_id, entity, entity_id, action, actor_id, reason, before, after)
      VALUES (p_organization_id, v_event, 'payment', v_id, 'voided', v_actor, v_reason, v_before, v_after);
    END IF;
    -- A void advances the order's version exactly once too (reopening a closed order in
    -- the same update). A cancelled order is final and does not change; only a deposit
    -- paid before cancellation can be voided there.
    IF v_order.status <> 'Cancelled' THEN
      v_before := to_jsonb(v_order);
      UPDATE public.purchase_orders SET status = 'Open', closed_at = NULL, version = version + 1, updated_by = v_actor,
        updated_at = statement_timestamp()
      WHERE id = v_order_id RETURNING to_jsonb(purchase_orders.*) INTO v_after;
      IF v_order.status = 'Closed' THEN
        INSERT INTO public.procurement_activity(organization_id, event_id, entity, entity_id, action, actor_id, reason, before, after)
        VALUES (p_organization_id, v_event, 'order', v_order_id, 'reopened', v_actor, v_reason, v_before, v_after);
      END IF;
    END IF;
    RETURN v_id;
  END CASE;
END;
$$;
REVOKE ALL ON FUNCTION public.change_procurement(uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.change_procurement(uuid, text, jsonb) TO authenticated;

-- ---- consistent reads ----------------------------------------------------------

-- The caller's procurement records in one MVCC snapshot (STABLE: every query runs
-- on the calling statement's snapshot), so a delivery, payment or void committing
-- mid-read is never half-seen. SECURITY INVOKER: RLS decides every row. Owners and
-- administrators receive everything and the latest 300 history entries; anyone
-- else receives only their own requests and those requests' request history.
CREATE FUNCTION public.get_procurement_snapshot(p_organization_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
  IF auth.uid() IS NULL OR p_organization_id IS NULL OR NOT public.is_org_member(p_organization_id) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Procurement access denied.';
  END IF;
  RETURN (SELECT jsonb_build_object(
    'as_of', statement_timestamp(),
    'suppliers', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'service_category', s.service_category,
        'location', s.location, 'contact_name', s.contact_name, 'email', s.email, 'phone', s.phone, 'active', s.active,
        'deactivated_at', s.deactivated_at, 'deactivated_by', s.deactivated_by, 'deactivation_reason', s.deactivation_reason,
        'version', s.version, 'created_by', s.created_by) ORDER BY lower(s.name), s.id)
      FROM public.procurement_suppliers s WHERE s.organization_id = p_organization_id), '[]'::jsonb),
    'requests', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'event_id', r.event_id, 'department_id', r.department_id,
        'title', r.title, 'service_category', r.service_category, 'quantity', r.quantity, 'estimated_cost', r.estimated_cost,
        'required_on', r.required_on, 'instructions', r.instructions, 'status', r.status, 'selected_quote_id', r.selected_quote_id,
        'current_decision_id', r.current_decision_id, 'requested_by', r.requested_by, 'requested_at', r.requested_at,
        'cancelled_by', r.cancelled_by, 'cancel_reason', r.cancel_reason, 'version', r.version)
        ORDER BY r.requested_at DESC, r.id)
      FROM public.procurement_requests r WHERE r.organization_id = p_organization_id), '[]'::jsonb),
    'quotes', coalesce((SELECT jsonb_agg(jsonb_build_object('id', q.id, 'request_id', q.request_id, 'supplier_id', q.supplier_id,
        'quantity', q.quantity, 'total_amount', q.total_amount, 'delivery_on', q.delivery_on, 'terms', q.terms,
        'recorded_by', q.recorded_by, 'version', q.version, 'voided_at', q.voided_at, 'voided_by', q.voided_by,
        'void_reason', q.void_reason) ORDER BY q.total_amount, q.id)
      FROM public.procurement_quotes q WHERE q.organization_id = p_organization_id), '[]'::jsonb),
    'decisions', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'request_id', d.request_id, 'decision', d.decision,
        'quote_id', d.quote_id, 'supplier_id', d.supplier_id, 'quantity', d.quantity, 'total_amount', d.total_amount,
        'comment', d.comment, 'decided_by', d.decided_by, 'decided_at', d.decided_at, 'superseded_at', d.superseded_at,
        'superseded_by', d.superseded_by, 'supersede_reason', d.supersede_reason) ORDER BY d.decided_at DESC, d.id)
      FROM public.procurement_decisions d WHERE d.organization_id = p_organization_id), '[]'::jsonb),
    'orders', coalesce((SELECT jsonb_agg(jsonb_build_object('id', o.id, 'number', o.number, 'request_id', o.request_id,
        'decision_id', o.decision_id, 'quote_id', o.quote_id, 'supplier_id', o.supplier_id, 'event_id', o.event_id,
        'department_id', o.department_id, 'service_category', o.service_category, 'finance_category', o.finance_category,
        'title', o.title, 'quantity', o.quantity, 'total_amount', o.total_amount, 'delivery_due', o.delivery_due,
        'terms', o.terms, 'issued_by', o.issued_by, 'issued_on', o.issued_on, 'status', o.status,
        'cancelled_by', o.cancelled_by, 'cancel_reason', o.cancel_reason, 'version', o.version,
        'delivered_quantity', (SELECT coalesce(sum(d.quantity), 0) FROM public.procurement_deliveries d
          WHERE d.order_id = o.id AND d.voided_at IS NULL),
        'paid_amount', (SELECT coalesce(sum(p.amount), 0) FROM public.procurement_payments p
          WHERE p.order_id = o.id AND p.voided_at IS NULL)) ORDER BY o.issued_at DESC, o.id)
      FROM public.purchase_orders o WHERE o.organization_id = p_organization_id), '[]'::jsonb),
    'deliveries', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'order_id', d.order_id, 'quantity', d.quantity,
        'delivered_on', d.delivered_on, 'note', d.note, 'recorded_by', d.recorded_by, 'voided_at', d.voided_at,
        'voided_by', d.voided_by, 'void_reason', d.void_reason) ORDER BY d.delivered_on DESC, d.recorded_at DESC, d.id)
      FROM public.procurement_deliveries d WHERE d.organization_id = p_organization_id), '[]'::jsonb),
    'payments', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'order_id', p.order_id, 'amount', p.amount,
        'paid_on', p.paid_on, 'reference', p.reference, 'recorded_by', p.recorded_by, 'voided_at', p.voided_at,
        'voided_by', p.voided_by, 'void_reason', p.void_reason,
        'expense_id', (SELECT e.id FROM public.finance_expenses e WHERE e.supplier_payment_id = p.id))
        ORDER BY p.paid_on DESC, p.recorded_at DESC, p.id)
      FROM public.procurement_payments p WHERE p.organization_id = p_organization_id), '[]'::jsonb),
    'activity', coalesce((SELECT jsonb_agg(to_jsonb(h) ORDER BY h.created_at DESC, h.id) FROM (
        SELECT a.id, a.event_id, a.entity, a.entity_id, a.action, a.actor_id, a.reason, a.created_at, a.before, a.after
        FROM public.procurement_activity a WHERE a.organization_id = p_organization_id
        ORDER BY a.created_at DESC, a.id
        LIMIT CASE WHEN public.is_org_admin(p_organization_id) THEN 300 END) h), '[]'::jsonb)
  ));
END;
$$;
REVOKE ALL ON FUNCTION public.get_procurement_snapshot(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_procurement_snapshot(uuid) TO authenticated;

-- B06's consistent finance read, extended: expenses say which supplier payment they
-- record, and purchase orders come with their unvoided paid amount from the same
-- statement, so an order's outstanding commitment and its payment expenses are
-- always read together. Everything else is as in 20261204000000.
CREATE OR REPLACE FUNCTION public.get_finance_snapshot(p_organization_id uuid) RETURNS jsonb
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
        'request_id', e.request_id, 'purchase_order_id', e.purchase_order_id, 'supplier_payment_id', e.supplier_payment_id,
        'recorded_by', e.recorded_by, 'version', e.version, 'voided_at', e.voided_at,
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
    'purchase_orders', coalesce((SELECT jsonb_agg(jsonb_build_object('id', o.id, 'number', o.number, 'event_id', o.event_id,
        'department_id', o.department_id, 'category', o.finance_category, 'title', o.title, 'total_amount', o.total_amount,
        'status', o.status, 'paid_amount', (SELECT coalesce(sum(p.amount), 0) FROM public.procurement_payments p
          WHERE p.order_id = o.id AND p.voided_at IS NULL)) ORDER BY o.issued_at DESC, o.id)
      FROM public.purchase_orders o WHERE o.organization_id = p_organization_id), '[]'::jsonb),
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
