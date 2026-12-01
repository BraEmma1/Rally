import { supabase } from '@/lib/supabase'
import { readableError } from '@/lib/events'
import type { PartnershipRole, PartnershipStatus, ObligationDirection } from '@/lib/partnerships'

// The invitation RPCs are the authority. Never update partnership status or
// email queue tables directly from the client.
export type InvitationStatus = 'pending' | 'accepted' | 'declined' | 'revoked'
export type PartnershipInvitation = {
  id: string
  invited_email: string
  status: InvitationStatus
  created_at: string
  expires_at: string
  responded_at: string | null
  is_expired: boolean
  delivery_status: string | null
  delivery_attempts: number | null
  delivery_queued_at: string | null
  delivery_sent_at: string | null
}

export type InvitationOffer = {
  invitation_id: string
  invitation_status: InvitationStatus
  is_expired: boolean
  invited_email: string
  expires_at: string
  organizer_organization_name: string
  event_name: string
  event_start_date: string | null
  event_end_date: string | null
  event_location: string | null
  event_archived: boolean
  partnership_status: PartnershipStatus
  company_name: string
  tier_label: string | null
  roles: PartnershipRole[]
  terms_visible: boolean
  value_amount: number | null
  value_currency: string | null
}

export type InvitationObligation = {
  id: string
  direction: ObligationDirection
  title: string
  description: string | null
  quantity: number | null
  due_date: string | null
}
export type EligibleSponsor = { organization_id: string; name: string; my_role: string }

export async function listPartnershipInvitations(partnershipId: string): Promise<{ data: PartnershipInvitation[]; error: string | null }> {
  const { data, error } = await supabase.rpc('list_partnership_invitations', { target_partnership_id: partnershipId })
  return { data: error ? [] : (data ?? []) as PartnershipInvitation[], error: error ? readableError(error, 'Could not load invitations.') : null }
}

export async function inviteRepresentative(partnershipId: string, email: string): Promise<{ error: string | null }> {
  const { error } = await supabase.rpc('invite_partnership_representative', {
    target_partnership_id: partnershipId,
    invitee_email: email.trim().toLowerCase(),
  })
  return { error: error ? readableError(error, 'Could not queue the invitation.') : null }
}

export async function resendPartnershipInvitation(id: string): Promise<{ error: string | null }> {
  const { error } = await supabase.rpc('resend_partnership_invitation', { invitation_id: id })
  return { error: error ? readableError(error, 'Could not queue another email.') : null }
}

export async function revokePartnershipInvitation(id: string): Promise<{ error: string | null }> {
  const { error } = await supabase.rpc('revoke_partnership_invitation', { invitation_id: id })
  return { error: error ? readableError(error, 'Could not revoke the invitation.') : null }
}

export async function getInvitationOffer(id: string): Promise<{ data: InvitationOffer | null; error: string | null }> {
  const { data, error } = await supabase.rpc('my_partnership_invitation', { invitation_id: id })
  return { data: error ? null : ((data ?? [])[0] as InvitationOffer | undefined) ?? null, error: error ? readableError(error, 'Could not load this invitation.') : null }
}

export async function listInvitationObligations(id: string): Promise<{ data: InvitationObligation[]; error: string | null }> {
  const { data, error } = await supabase.rpc('my_partnership_invitation_obligations', { invitation_id: id })
  return { data: error ? [] : (data ?? []) as InvitationObligation[], error: error ? readableError(error, 'Could not load the partnership terms.') : null }
}

export async function listEligibleSponsors(id: string): Promise<{ data: EligibleSponsor[]; error: string | null }> {
  const { data, error } = await supabase.rpc('my_eligible_sponsor_organizations', { invitation_id: id })
  return { data: error ? [] : (data ?? []) as EligibleSponsor[], error: error ? readableError(error, 'Could not load your organizations.') : null }
}

export async function acceptWithOrganization(id: string, organizationId: string): Promise<{ error: string | null }> {
  const { error } = await supabase.rpc('accept_partnership_invitation_with_organization', { invitation_id: id, sponsor_organization_id: organizationId })
  return { error: error ? readableError(error, 'Could not accept this invitation.') : null }
}

export async function acceptWithNewOrganization(id: string, name: string): Promise<{ error: string | null }> {
  const { error } = await supabase.rpc('create_sponsor_organization_for_partnership_invitation', { invitation_id: id, organization_name: name.trim() })
  return { error: error ? readableError(error, 'Could not create the organization and accept.') : null }
}

export async function declinePartnershipInvitation(id: string): Promise<{ error: string | null }> {
  const { error } = await supabase.rpc('decline_partnership_invitation', { invitation_id: id })
  return { error: error ? readableError(error, 'Could not decline this invitation.') : null }
}
