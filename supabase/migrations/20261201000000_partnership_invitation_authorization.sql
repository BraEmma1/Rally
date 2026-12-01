-- Harden invitation reads and decline independently of client controls.
-- Keep the existing function signatures and EXECUTE ACLs via CREATE OR REPLACE.
-- A matching active recipient may see historical metadata. Current terms on
-- accepted invitations also require the established sponsor membership gate.
-- Decline deliberately omits the organization compatibility check for acceptance.

CREATE OR REPLACE FUNCTION public.my_partnership_invitation(invitation_id uuid)
RETURNS TABLE (
  invitation_id uuid,
  invitation_status text,
  is_expired boolean,
  invited_email text,
  created_at timestamptz,
  expires_at timestamptz,
  responded_at timestamptz,
  invited_by_name text,

  organizer_organization_name text,

  event_id uuid,
  event_name text,
  event_start_date date,
  event_end_date date,
  event_location text,
  event_archived boolean,

  partnership_id uuid,
  partnership_status text,
  company_name text,
  tier_label text,
  roles text[],

  -- Current commercial terms share the same gate as the obligations RPC.
  terms_visible boolean,
  value_amount numeric,
  value_currency text
)
LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public, pg_temp
AS $$
  SELECT
    i.id,
    i.status,
    (i.status = 'pending' AND i.expires_at <= now()),
    i.invited_email,
    i.created_at,
    i.expires_at,
    i.responded_at,
    COALESCE(prof.full_name, ''),

    COALESCE(org.name, ''),

    e.id,
    e.name,
    e.start_date,
    e.end_date,
    COALESCE(e.location, ''),
    (e.archived_at IS NOT NULL),

    p.id,
    p.status,
    p.company_name,
    CASE WHEN access.can_read_terms THEN p.tier_label END,
    CASE WHEN access.can_read_terms THEN COALESCE(
      (SELECT array_agg(r.role ORDER BY r.role)
       FROM event_partnership_roles r
       WHERE r.partnership_id = p.id),
      ARRAY[]::text[]
    ) ELSE ARRAY[]::text[] END,

    access.can_read_terms,
    CASE WHEN access.can_read_terms THEN p.value_amount END,
    CASE WHEN access.can_read_terms THEN p.value_currency END

  FROM event_partnership_invitations i
  JOIN event_partnerships p ON p.id = i.partnership_id
  JOIN events e ON e.id = p.event_id
  LEFT JOIN organizations org ON org.id = e.organization_id
  LEFT JOIN profiles prof ON prof.id = i.invited_by
  CROSS JOIN LATERAL (SELECT (
    (i.status = 'pending' AND i.expires_at > now()
      AND p.status = 'invited' AND e.archived_at IS NULL)
    OR (i.status = 'accepted' AND public.is_my_sponsor_partnership(p.id))
  ) AS can_read_terms) access
  WHERE i.id = my_partnership_invitation.invitation_id
    AND i.invited_email = public.current_user_confirmed_email()
    AND public.account_is_active();
$$;

CREATE OR REPLACE FUNCTION public.my_partnership_invitation_obligations(invitation_id uuid)
RETURNS TABLE (
  id uuid,
  direction text,
  title text,
  description text,
  category text,
  quantity integer,
  due_date date,
  display_order integer
)
LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public, pg_temp
AS $$
  SELECT
    ob.id, ob.direction, ob.title, ob.description,
    ob.category, ob.quantity, ob.due_date, ob.display_order
  FROM event_partnership_invitations i
  JOIN event_partnerships p ON p.id = i.partnership_id
  JOIN events e ON e.id = p.event_id
  JOIN event_partnership_obligations ob ON ob.partnership_id = i.partnership_id
  WHERE i.id = my_partnership_invitation_obligations.invitation_id
    AND i.invited_email = public.current_user_confirmed_email()
    AND public.account_is_active()
    AND (
      (i.status = 'pending' AND i.expires_at > now()
      AND p.status = 'invited' AND e.archived_at IS NULL)
      OR (i.status = 'accepted' AND public.is_my_sponsor_partnership(p.id))
    )
  ORDER BY ob.direction, ob.display_order, ob.created_at;
$$;

CREATE OR REPLACE FUNCTION public.my_pending_partnership_invitations()
RETURNS TABLE (
  invitation_id uuid,
  partnership_id uuid,
  event_id uuid,
  event_name text,
  event_start_date date,
  organizer_organization_name text,
  company_name text,
  tier_label text,
  roles text[],
  invited_by_name text,
  created_at timestamptz,
  expires_at timestamptz
)
LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public, pg_temp
AS $$
  SELECT
    i.id, p.id, p.event_id, e.name, e.start_date,
    COALESCE(o.name, ''), p.company_name, p.tier_label,
    COALESCE((SELECT array_agg(r.role ORDER BY r.role)
              FROM event_partnership_roles r WHERE r.partnership_id = p.id),
             ARRAY[]::text[]),
    COALESCE(prof.full_name, ''),
    i.created_at, i.expires_at
  FROM event_partnership_invitations i
  JOIN event_partnerships p ON p.id = i.partnership_id
  JOIN events e ON e.id = p.event_id
  LEFT JOIN organizations o ON o.id = e.organization_id
  LEFT JOIN profiles prof ON prof.id = i.invited_by
  WHERE i.status = 'pending'
    AND i.expires_at > now()
    AND p.status = 'invited'
    AND e.archived_at IS NULL
    AND i.invited_email = public.current_user_confirmed_email()
    AND public.account_is_active()
  ORDER BY i.created_at DESC;
$$;

CREATE OR REPLACE FUNCTION public.my_eligible_sponsor_organizations(invitation_id uuid)
RETURNS TABLE (
  organization_id uuid,
  name text,
  logo_url text,
  website text,
  my_role org_role
)
LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT public.account_is_active() OR NOT EXISTS (
    SELECT 1
    FROM event_partnership_invitations i
    JOIN event_partnerships p ON p.id = i.partnership_id
    JOIN events e ON e.id = p.event_id
    WHERE i.id = my_eligible_sponsor_organizations.invitation_id
      AND i.status = 'pending'
      AND i.expires_at > now()
      AND p.status = 'invited'
      AND e.archived_at IS NULL
      AND i.invited_email = public.current_user_confirmed_email()
  ) THEN
    RAISE EXCEPTION 'No pending invitation for this account';
  END IF;

  RETURN QUERY
  SELECT o.id, o.name, o.logo_url, o.website, m.role
  FROM organization_members m
  JOIN organizations o ON o.id = m.organization_id
  WHERE m.user_id = auth.uid()
    AND o.org_type = 'sponsor'
    AND o.archived_at IS NULL
    AND m.role IN ('owner', 'admin')
  ORDER BY o.name;
END;
$$;

CREATE OR REPLACE FUNCTION public.decline_partnership_invitation(invitation_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_email text := public.current_user_confirmed_email();
  v_partnership uuid; v_status text; v_expires timestamptz;
  v_partnership_status text; v_archived timestamptz;
BEGIN
  IF v_email IS NULL THEN
    RAISE EXCEPTION 'Confirm your email address before responding to an invitation';
  END IF;

  IF NOT public.account_is_active() THEN
    RAISE EXCEPTION 'Your account is not active';
  END IF;

  SELECT i.partnership_id, i.status, i.expires_at
    INTO v_partnership, v_status, v_expires
  FROM event_partnership_invitations i
  WHERE i.id = decline_partnership_invitation.invitation_id
    AND i.invited_email = v_email
  FOR UPDATE;

  IF v_partnership IS NULL THEN
    RAISE EXCEPTION 'No pending invitation for this account';
  END IF;
  IF v_status <> 'pending' THEN
    RAISE EXCEPTION 'That invitation has already been %', v_status;
  END IF;

  -- Serialize with other responses, then hold the parent state and event
  -- archive state steady until the invitation and partnership are updated.
  SELECT p.status, e.archived_at INTO v_partnership_status, v_archived
  FROM event_partnerships p
  JOIN events e ON e.id = p.event_id
  WHERE p.id = v_partnership
  FOR UPDATE OF p FOR SHARE OF e;

  IF v_expires <= clock_timestamp() THEN
    RAISE EXCEPTION 'That invitation has expired';
  END IF;
  IF v_partnership_status IS DISTINCT FROM 'invited' THEN
    RAISE EXCEPTION 'That partnership is no longer open for a response';
  END IF;
  IF v_archived IS NOT NULL THEN
    RAISE EXCEPTION 'That event has been archived';
  END IF;

  UPDATE event_partnership_invitations
     SET status = 'declined', responded_at = now(), invited_user_id = auth.uid()
   WHERE id = invitation_id;

  UPDATE event_partnerships
     SET status = 'draft'
   WHERE id = v_partnership AND status = 'invited';
END;
$$;
