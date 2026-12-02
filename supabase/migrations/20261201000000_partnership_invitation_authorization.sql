-- Harden invitation reads and serialize invitation writers independently of client controls.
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

-- Serialize invitation writers on the event, partnership, then invitation.
-- Restore locks the event before syncing partnerships. Cancellation locks the
-- partnership before retiring invitations. Partner sync locks a partner before
-- updating its copies. Invitation RPCs never change the partner link, so its
-- unchanged-link trigger only reads the partner. Queue writes and foreign-key
-- checks follow the parent locks, including when no pending invitation exists.

CREATE OR REPLACE FUNCTION public.lock_partnership_invitation_parents(
  target_event_id uuid,
  target_partnership_id uuid
)
RETURNS public.event_partnerships
LANGUAGE plpgsql SET search_path = public, pg_temp
AS $$
DECLARE
  v_archived_at timestamptz;
  v_partnership event_partnerships%ROWTYPE;
BEGIN
  SELECT e.archived_at INTO v_archived_at
  FROM events e WHERE e.id = target_event_id
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No such partnership';
  END IF;
  IF v_archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'This event is archived. Restore it before changing its partners.';
  END IF;

  SELECT p.* INTO v_partnership
  FROM event_partnerships p
  WHERE p.id = target_partnership_id AND p.event_id = target_event_id
  FOR NO KEY UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No such partnership';
  END IF;

  RETURN v_partnership;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.lock_partnership_invitation_parents(uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;

-- Resolve only a real invitation visible to this actor before locking any
-- parent. Repeat relationship and authority checks under the locks.
CREATE OR REPLACE FUNCTION public.lock_partnership_invitation_for_action(
  target_invitation_id uuid,
  organizer_action boolean
)
RETURNS public.event_partnership_invitations
LANGUAGE plpgsql SET search_path = public, pg_temp
AS $$
DECLARE
  v_email text;
  v_seed event_partnership_invitations%ROWTYPE;
  v_invitation event_partnership_invitations%ROWTYPE;
BEGIN
  IF NOT organizer_action THEN
    v_email := public.current_user_confirmed_email();
    IF v_email IS NULL THEN
      RAISE EXCEPTION 'Confirm your email address before responding to an invitation';
    END IF;
  END IF;

  SELECT i.* INTO v_seed
  FROM event_partnership_invitations i WHERE i.id = target_invitation_id;

  IF organizer_action THEN
    IF NOT FOUND THEN
      RAISE EXCEPTION 'No such invitation';
    END IF;
    IF NOT public.can_manage_event(v_seed.event_id) OR NOT public.account_is_active() THEN
      RAISE EXCEPTION 'You do not manage this event';
    END IF;
  ELSE
    IF v_seed.invited_email IS DISTINCT FROM v_email THEN
      RAISE EXCEPTION 'No pending invitation for this account';
    END IF;
    IF NOT public.account_is_active() THEN
      RAISE EXCEPTION 'Your account is not active';
    END IF;
  END IF;

  PERFORM public.lock_partnership_invitation_parents(v_seed.event_id, v_seed.partnership_id);

  SELECT i.* INTO v_invitation
  FROM event_partnership_invitations i
  WHERE i.id = target_invitation_id
    AND i.event_id = v_seed.event_id
    AND i.partnership_id = v_seed.partnership_id
  FOR UPDATE;

  IF organizer_action THEN
    IF NOT FOUND THEN
      RAISE EXCEPTION 'No such invitation';
    END IF;
    IF NOT public.can_manage_event(v_invitation.event_id) OR NOT public.account_is_active() THEN
      RAISE EXCEPTION 'You do not manage this event';
    END IF;
  ELSE
    IF NOT FOUND OR v_invitation.invited_email IS DISTINCT FROM public.current_user_confirmed_email() THEN
      RAISE EXCEPTION 'No pending invitation for this account';
    END IF;
    IF NOT public.account_is_active() THEN
      RAISE EXCEPTION 'Your account is not active';
    END IF;
  END IF;

  RETURN v_invitation;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.lock_partnership_invitation_for_action(uuid, boolean)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.invite_partnership_representative(
  target_partnership_id uuid,
  invitee_email text
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_event uuid;
  v_partnership event_partnerships%ROWTYPE;
  v_email text := lower(btrim(COALESCE(invitee_email, '')));
  v_target uuid;
  v_existing event_partnership_invitations%ROWTYPE;
  v_id uuid;
BEGIN
  SELECT p.event_id INTO v_event
  FROM event_partnerships p WHERE p.id = target_partnership_id;

  IF v_event IS NULL THEN
    RAISE EXCEPTION 'No such partnership';
  END IF;

  IF NOT public.can_manage_event(v_event) OR NOT public.account_is_active() THEN
    RAISE EXCEPTION 'You do not manage this event';
  END IF;

  IF v_email = '' OR v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' THEN
    RAISE EXCEPTION 'Enter a valid email address';
  END IF;

  v_partnership := public.lock_partnership_invitation_parents(v_event, target_partnership_id);
  IF NOT public.can_manage_event(v_event) OR NOT public.account_is_active() THEN
    RAISE EXCEPTION 'You do not manage this event';
  END IF;

  IF v_partnership.status NOT IN ('draft', 'invited') THEN
    RAISE EXCEPTION 'A % partnership cannot be invited. Only a draft can be.', v_partnership.status;
  END IF;

  -- The account may not exist yet; that is the normal case and is fine.
  SELECT u.id INTO v_target FROM auth.users u WHERE lower(u.email) = v_email;

  SELECT * INTO v_existing
  FROM event_partnership_invitations i
  WHERE i.partnership_id = target_partnership_id AND i.status = 'pending'
  FOR UPDATE;

  IF v_existing.id IS NOT NULL THEN
    IF v_existing.invited_email <> v_email THEN
      RAISE EXCEPTION 'This partnership already has a pending invitation to %. Revoke it before inviting someone else.',
        v_existing.invited_email;
    END IF;
    IF v_partnership.status <> 'invited' OR v_partnership.representative_email IS DISTINCT FROM v_email THEN
      RAISE EXCEPTION 'The pending invitation no longer matches the partnership';
    END IF;
    -- Re-issue: moving created_at is what the queue trigger watches for.
    UPDATE event_partnership_invitations
       SET invited_user_id = v_target,
           invited_by      = auth.uid(),
           created_at      = now(),
           expires_at      = now() + interval '30 days',
           responded_at    = NULL
     WHERE id = v_existing.id
    RETURNING id INTO v_id;
  ELSE
    INSERT INTO event_partnership_invitations
      (partnership_id, event_id, invited_email, invited_user_id, invited_by)
    VALUES
      (target_partnership_id, v_event, v_email, v_target, auth.uid())
    RETURNING id INTO v_id;
  END IF;

  -- The representative of record follows the invitation, and the partnership
  -- moves out of draft.
  UPDATE event_partnerships
     SET representative_email = v_email,
         status = CASE WHEN status = 'draft' THEN 'invited' ELSE status END
   WHERE id = target_partnership_id;

  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.resend_partnership_invitation(invitation_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_invitation event_partnership_invitations%ROWTYPE;
  v_recent int;
BEGIN
  v_invitation := public.lock_partnership_invitation_for_action(invitation_id, true);

  IF v_invitation.status <> 'pending' THEN
    RAISE EXCEPTION 'That invitation is % and cannot be resent', v_invitation.status;
  END IF;

  IF v_invitation.expires_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'That invitation has expired. Invite them again to issue a new one.';
  END IF;

  -- The invitation lock also serializes the rate-limit check with queue writes.
  SELECT count(*) INTO v_recent
  FROM partnership_invitation_emails e
  WHERE e.invitation_id = resend_partnership_invitation.invitation_id
    AND e.queued_at > clock_timestamp() - interval '5 minutes';

  IF v_recent >= 3 THEN
    RAISE EXCEPTION 'That invitation has just been sent several times. Wait a few minutes before trying again.';
  END IF;

  INSERT INTO partnership_invitation_emails (invitation_id, recipient_email)
  VALUES (invitation_id, v_invitation.invited_email);
END;
$$;

CREATE OR REPLACE FUNCTION public.revoke_partnership_invitation(invitation_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_invitation event_partnership_invitations%ROWTYPE;
BEGIN
  v_invitation := public.lock_partnership_invitation_for_action(invitation_id, true);

  IF v_invitation.status <> 'pending' THEN
    RAISE EXCEPTION 'That invitation is % and cannot be revoked', v_invitation.status;
  END IF;

  UPDATE event_partnership_invitations
     SET status = 'revoked', responded_at = now()
   WHERE id = invitation_id;

  -- One pending invitation per partnership is enforced by a unique index, so
  -- revoking the only one always leaves none.
  UPDATE event_partnerships
     SET status = 'draft'
   WHERE id = v_invitation.partnership_id AND status = 'invited';
END;
$$;

CREATE OR REPLACE FUNCTION public.lock_acceptable_partnership_invitation(invitation_id uuid)
RETURNS TABLE (partnership_id uuid, event_id uuid, invited_by uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_invitation event_partnership_invitations%ROWTYPE;
  v_pstatus text;
  v_account account_type;
  v_astatus account_status;
BEGIN
  v_invitation := public.lock_partnership_invitation_for_action(invitation_id, false);

  IF v_invitation.status <> 'pending' THEN
    RAISE EXCEPTION 'That invitation has already been %', v_invitation.status;
  END IF;

  IF v_invitation.expires_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'That invitation has expired. Ask the organizer to send a new one.';
  END IF;

  SELECT p.status INTO v_pstatus FROM event_partnerships p WHERE p.id = v_invitation.partnership_id;
  IF v_pstatus <> 'invited' THEN
    RAISE EXCEPTION 'That partnership is no longer open for a response';
  END IF;

  SELECT a.account_type, a.status INTO v_account, v_astatus
  FROM user_accounts a WHERE a.user_id = auth.uid();

  IF v_account IS NULL THEN
    RAISE EXCEPTION 'Your account is not set up yet';
  END IF;
  IF v_astatus <> 'active' THEN
    RAISE EXCEPTION 'Your account is not active';
  END IF;
  -- The existing compatibility rule, consulted rather than reimplemented.
  IF NOT public.account_type_may_join_org(v_account, 'sponsor') THEN
    RAISE EXCEPTION 'A % account cannot join a sponsor organization', v_account;
  END IF;

  RETURN QUERY SELECT v_invitation.partnership_id, v_invitation.event_id, v_invitation.invited_by;
END;
$$;

CREATE OR REPLACE FUNCTION public.decline_partnership_invitation(invitation_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_invitation event_partnership_invitations%ROWTYPE;
  v_partnership_status text;
BEGIN
  v_invitation := public.lock_partnership_invitation_for_action(invitation_id, false);

  IF v_invitation.status <> 'pending' THEN
    RAISE EXCEPTION 'That invitation has already been %', v_invitation.status;
  END IF;

  SELECT p.status INTO v_partnership_status
  FROM event_partnerships p WHERE p.id = v_invitation.partnership_id;

  IF v_invitation.expires_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'That invitation has expired';
  END IF;
  IF v_partnership_status IS DISTINCT FROM 'invited' THEN
    RAISE EXCEPTION 'That partnership is no longer open for a response';
  END IF;

  UPDATE event_partnership_invitations
     SET status = 'declined', responded_at = now(), invited_user_id = auth.uid()
   WHERE id = invitation_id;

  UPDATE event_partnerships
     SET status = 'draft'
   WHERE id = v_invitation.partnership_id AND status = 'invited';
END;
$$;
