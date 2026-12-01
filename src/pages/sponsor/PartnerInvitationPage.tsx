import { useEffect, useRef, useState } from 'react'
import { Link, Navigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '@/context/AuthContext'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card'
import { Input, Label, Select } from '@/components/ui/Input'
import { ErrorState, LoadingState } from '@/components/ui/States'
import { ConfirmDialog } from '@/components/organizer/SheetDialog'
import { formatMoney, rolesLabel } from '@/components/organizer/PartnerCommon'
import { accountHomePath } from '@/lib/routing'
import {
  getInvitationOffer, listInvitationObligations, listEligibleSponsors,
  acceptWithOrganization, acceptWithNewOrganization, declinePartnershipInvitation,
  type InvitationOffer, type InvitationObligation, type EligibleSponsor,
} from '@/lib/partnershipInvitations'

// Email links contain only an invitation id. The RPCs decide whether the
// signed-in, confirmed recipient can read the offer or respond to it.
export default function PartnerInvitationPage() {
  const [params] = useSearchParams()
  const id = params.get('invitation')
  const { user, session, account, loading, isRecovery } = useAuth()
  if (loading) return <LoadingState message="Loading your account…" />
  if (isRecovery) return <Navigate to="/reset-password" replace />
  return (
    <main className="min-h-screen bg-gray-50 px-4 py-8 sm:py-12">
      <div className="mx-auto max-w-2xl space-y-4">
        <Link to="/" className="text-lg font-bold text-primary-700">Rally</Link>
        {!id ? (
          <ErrorState message="Open the invitation link from your email to review an offer." />
        ) : !session || !user ? (
          <Card>
            <CardHeader><CardTitle>Partnership invitation</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <p className="text-sm text-gray-600">Sign in or create an account using the email address that received the invitation. Confirm your email if required, then reopen the original invitation link.</p>
              <div className="flex flex-wrap gap-2">
                <Link to="/login" className="rounded-md bg-primary-600 px-4 py-2 text-sm font-medium text-white">Sign in</Link>
                <Link to="/signup" className="rounded-md border border-gray-300 px-4 py-2 text-sm font-medium">Create account</Link>
              </div>
            </CardContent>
          </Card>
        ) : account?.status !== 'active' ? (
          <Card><CardContent className="space-y-3 pt-5"><p>Your account must be active to respond to this invitation.</p><Link to="/account" className="text-sm text-primary-700">View account status</Link></CardContent></Card>
        ) : (
          <InvitationReview key={user.id + ':' + id} id={id} home={accountHomePath(account)} />
        )}
      </div>
    </main>
  )
}

function InvitationReview({ id, home }: { id: string; home: string }) {
  const [offer, setOffer] = useState<InvitationOffer | null>(null)
  const [terms, setTerms] = useState<InvitationObligation[]>([])
  const [organizations, setOrganizations] = useState<EligibleSponsor[]>([])
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [org, setOrg] = useState('')
  const [name, setName] = useState('')
  const [confirm, setConfirm] = useState<'accept' | 'decline' | null>(null)
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  useEffect(() => {
    let current = true
    setLoaded(false)
    setError(null)
    setOffer(null)
    setTerms([])
    setOrganizations([])
    setOrg('')
    setName('')
    async function load() {
      const result = await getInvitationOffer(id)
      if (!current) return
      if (result.error || !result.data) {
        setError(result.error ?? 'This invitation is not available for this account. Check that you are signed in with the confirmed email address that received it.')
        setLoaded(true)
        return
      }
      const next = result.data
      const live = next.invitation_status === 'pending' && !next.is_expired && !next.event_archived && next.partnership_status === 'invited' && Date.parse(next.expires_at) > Date.now()
      const [details, sponsors] = await Promise.all([
        next.terms_visible && !next.is_expired ? listInvitationObligations(id) : Promise.resolve({ data: [], error: null }),
        live ? listEligibleSponsors(id) : Promise.resolve({ data: [], error: null }),
      ])
      if (!current) return
      if (details.error || sponsors.error) {
        setError(details.error ?? sponsors.error)
      } else {
        setOffer(next)
        setTerms(details.data)
        setOrganizations(sponsors.data)
        setOrg(sponsors.data[0]?.organization_id ?? 'new')
      }
      setLoaded(true)
    }
    void load().catch(() => {
      if (current) { setError('Could not load the invitation.'); setLoaded(true) }
    })
    return () => { current = false }
  }, [id, attempt])

  if (!loaded) return <LoadingState message="Loading invitation…" />
  if (error || !offer) return <><ErrorState message={error ?? 'Invitation unavailable.'} onRetry={() => setAttempt((n) => n + 1)} /><Link to={home} className="text-sm text-primary-700">Return to Rally</Link></>
  const expired = offer.is_expired || (offer.invitation_status === 'pending' && Date.parse(offer.expires_at) <= Date.now())
  const live = offer.invitation_status === 'pending' && !expired && !offer.event_archived && offer.partnership_status === 'invited'
  const ready = org === 'new' ? !!name.trim() && name.trim().length <= 120 : organizations.some((item) => item.organization_id === org)
  async function respond() {
    if (!confirm || !live || lock.current || (confirm === 'accept' && !ready)) return
    lock.current = true
    setBusy(true)
    setActionError(null)
    try {
      const result = confirm === 'decline' ? await declinePartnershipInvitation(id)
        : org === 'new' ? await acceptWithNewOrganization(id, name)
        : await acceptWithOrganization(id, org)
      setConfirm(null)
      if (result.error) setActionError(result.error + ' Review the updated invitation before trying again.')
      setAttempt((n) => n + 1)
    } catch {
      setConfirm(null)
      setActionError('Could not confirm your response. Review the updated invitation before retrying.')
      setAttempt((n) => n + 1)
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader><CardTitle>Review partnership invitation</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h1 className="break-words text-xl font-bold text-gray-900">{offer.event_name}</h1>
            <Badge variant={offer.invitation_status === 'accepted' ? 'success' : 'gray'}>{expired ? 'Expired' : offer.invitation_status}</Badge>
          </div>
          <p className="text-sm text-gray-600">{offer.organizer_organization_name} invited {offer.company_name} to this event.</p>
          <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
            <div><dt className="text-gray-500">Event date</dt><dd>{offer.event_start_date ?? 'Not recorded'}{offer.event_end_date && offer.event_end_date !== offer.event_start_date ? ' – ' + offer.event_end_date : ''}</dd></div>
            <div><dt className="text-gray-500">Location</dt><dd>{offer.event_location || 'Not recorded'}</dd></div>
            <div><dt className="text-gray-500">Recipient</dt><dd className="break-all">{offer.invited_email}</dd></div>
            <div><dt className="text-gray-500">Expires</dt><dd>{new Date(offer.expires_at).toLocaleString()}</dd></div>
          </dl>
        </CardContent>
      </Card>
      {offer.terms_visible && !expired && (
        <Card>
          <CardHeader><CardTitle>Partnership terms</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <dl className="space-y-2 text-sm">
              <div><dt className="text-gray-500">Role</dt><dd>{rolesLabel(offer.roles) || 'Not recorded'}</dd></div>
              <div><dt className="text-gray-500">Tier</dt><dd>{offer.tier_label || 'Not recorded'}</dd></div>
              <div><dt className="text-gray-500">Commercial value</dt><dd>{formatMoney(offer.value_amount, offer.value_currency) ?? 'Not recorded'}</dd></div>
            </dl>
            {(['organizer_to_partner', 'partner_to_organizer'] as const).map((direction) => (
              <section key={direction} className="space-y-2 border-t border-gray-200 pt-3">
                <h2 className="text-sm font-semibold">{direction === 'organizer_to_partner' ? 'Organizer deliverables' : 'Partner requirements'}</h2>
                {terms.filter((term) => term.direction === direction).length === 0 ? <p className="text-sm text-gray-500">None recorded.</p> :
                  terms.filter((term) => term.direction === direction).map((term) => (
                    <div key={term.id} className="rounded-md border border-gray-200 p-3 text-sm">
                      <p className="break-words font-medium">{term.title}</p>
                      {term.description && <p className="mt-1 whitespace-pre-wrap break-words text-gray-600">{term.description}</p>}
                      {term.quantity !== null && <p className="text-gray-500">Quantity: {term.quantity}</p>}
                      {term.due_date && <p className="text-gray-500">Due: {term.due_date}</p>}
                    </div>
                  ))}
              </section>
            ))}
            <p className="text-xs text-gray-500">Document access follows existing partnership permissions after acceptance.</p>
          </CardContent>
        </Card>
      )}
      {actionError && <p role="alert" className="text-sm text-error-700">{actionError}</p>}
      {live ? (
        <Card>
          <CardHeader><CardTitle>Respond to invitation</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <Label htmlFor="invitation-organization">Sponsor organization</Label>
            <Select id="invitation-organization" value={org} onChange={(e) => setOrg(e.target.value)}>
              {organizations.map((item) => <option key={item.organization_id} value={item.organization_id}>{item.name}</option>)}
              <option value="new">Create a sponsor organization</option>
            </Select>
            {org === 'new' && <div><Label htmlFor="invitation-new-org">Organization name</Label><Input id="invitation-new-org" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} /></div>}
            <p className="text-xs text-gray-500">Accepting links this partnership to the selected organization. Your personal account is unchanged.</p>
            <div className="flex flex-wrap gap-2">
              <Button disabled={!ready || busy} onClick={() => setConfirm('accept')}>Accept invitation</Button>
              <Button variant="outline" disabled={busy} onClick={() => setConfirm('decline')}>Decline invitation</Button>
            </div>
          </CardContent>
        </Card>
      ) : <Card><CardContent className="space-y-3 pt-5">
        <p className="text-sm text-gray-600">{offer.invitation_status === 'accepted' ? 'This invitation has been accepted.' : 'This invitation is no longer open for a response.'}</p>
        <Link to={offer.invitation_status === 'accepted' ? '/sponsor/partnerships' : home} className="text-sm font-medium text-primary-700">{offer.invitation_status === 'accepted' ? 'Open sponsor partnerships' : 'Return to Rally'}</Link>
      </CardContent></Card>}
      {confirm && <ConfirmDialog title={confirm === 'accept' ? 'Accept invitation?' : 'Decline invitation?'}
        body={confirm === 'accept' ? 'This will link the event partnership to ' + (org === 'new' ? name.trim() : organizations.find((item) => item.organization_id === org)?.name) + '.' : 'The organizer will need to invite you again if you change your mind.'}
        action={confirm === 'accept' ? 'Accept' : 'Decline'} busy={busy} onClose={() => { if (!busy) setConfirm(null) }} onConfirm={() => void respond()} />}
    </div>
  )
}
