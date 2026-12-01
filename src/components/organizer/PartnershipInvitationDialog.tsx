import { useEffect, useRef, useState } from 'react'
import { CalendarDays, Info, Mail } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { formatEventDate } from '@/lib/events'
import { listPartnershipDocuments } from '@/lib/partnershipDocuments'
import { getEventPartnership, type Partnership, type PartnershipRole } from '@/lib/partnerships'
import { inviteRepresentative } from '@/lib/partnershipInvitations'
import type { OrganizerEvent } from '@/lib/supabase'
import { EMAIL_SHAPE } from './AddPartnerDialog'
import { PartnerLogo, PartnerStatusBadge, formatMoney, rolesLabel } from './PartnerCommon'
import { SheetDialog } from './SheetDialog'

type DocumentCount =
  | { status: 'loading' }
  | { status: 'loaded'; count: number }
  | { status: 'error' }

// P01 prepares saved details; P02 queues delivery only on explicit confirmation.
// The existing RPC owns the lifecycle transition and queue insertion.
export function PartnershipInvitationDialog({
  partnership,
  event,
  roles,
  deliverableCount,
  requirementCount,
  onClose,
  onEdit,
  onChanged,
}: {
  partnership: Partnership
  event: OrganizerEvent
  roles: PartnershipRole[]
  deliverableCount: number
  requirementCount: number
  onClose: () => void
  onEdit: () => void
  onChanged: () => Promise<void>
}) {
  const [review, setReview] = useState(false)
  const [busy, setBusy] = useState(false)
  const [sendError, setSendError] = useState<string | null>(null)
  const sending = useRef(false)
  const [documents, setDocuments] = useState<DocumentCount>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const email = partnership.representative_email?.trim() ?? ''
  const validRecipient = EMAIL_SHAPE.test(email)
  const money = formatMoney(partnership.value_amount, partnership.value_currency)

  useEffect(() => {
    let current = true
    setDocuments({ status: 'loading' })
    void listPartnershipDocuments(partnership.id)
      .then(({ data, error }) => {
        if (!current) return
        setDocuments(
          error
            ? { status: 'error' }
            : { status: 'loaded', count: data.filter((document) => document.visibility === 'shared').length }
        )
      })
      .catch(() => {
        if (current) setDocuments({ status: 'error' })
      })
    return () => {
      current = false
    }
  }, [partnership.id, attempt])

  const ready = validRecipient && documents.status === 'loaded'

  async function send() {
    if (!review || !ready || sending.current || sendError) return
    sending.current = true
    setBusy(true)
    try {
      // Re-read the partnership before queueing to catch stale recipients and
      // changed commercial details. The RPC remains the authorization boundary.
      const fresh = await getEventPartnership(event.id, partnership.id)
      if (fresh.error || !fresh.data || fresh.data.status !== 'draft' ||
          fresh.data.updated_at !== partnership.updated_at ||
          fresh.data.representative_email?.trim().toLowerCase() !== email.toLowerCase()) {
        setSendError('The partnership could not be verified as the same draft. Close this review and refresh the details before sending.')
        return
      }
      const result = await inviteRepresentative(partnership.id, email)
      if (result.error) {
        setSendError(result.error + ' Refresh the partnership before attempting again.')
        return
      }
      await onChanged()
    } catch {
      setSendError('Could not confirm the result. Refresh the partnership and check invitation history before trying again.')
    } finally {
      sending.current = false
      setBusy(false)
    }
  }

  return (
    <SheetDialog
      title={review ? 'Review invitation' : 'Send partnership invitation'}
      subtitle={review ? 'Confirm the recipient and current partnership details.' : 'Prepare an invitation for this event partnership.'}
      busy={busy}
      onClose={() => { if (!sending.current) onClose() }}
    >
      <div className="space-y-5">
        <div className="flex items-start gap-3">
          <PartnerLogo name={partnership.company_name} logoUrl={partnership.logo_url} size="lg" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <p className="break-words font-semibold text-gray-900">{partnership.company_name}</p>
              <PartnerStatusBadge status={partnership.status} />
            </div>
            {roles.length > 0 && <p className="mt-1 text-sm text-gray-500">{rolesLabel(roles)}</p>}
            <div className="mt-2 flex items-start gap-2 text-sm text-gray-600">
              <CalendarDays className="mt-0.5 h-4 w-4 shrink-0 text-gray-400" aria-hidden="true" />
              <div className="min-w-0">
                <p className="break-words font-medium">{event.name}</p>
                <p className="text-xs text-gray-500">{formatEventDate(event)}</p>
              </div>
            </div>
          </div>
        </div>

        <section aria-label="Invitation recipient" className="space-y-2 border-t border-gray-200 pt-4">
          <h3 className="text-sm font-semibold text-gray-900">Invitation recipient</h3>
          <p className="text-xs font-medium text-gray-600">Representative email</p>
          <div className="flex items-start gap-2 rounded-md border border-gray-200 bg-gray-50 px-3 py-2.5">
            <Mail className="mt-0.5 h-4 w-4 shrink-0 text-gray-500" aria-hidden="true" />
            <p className="min-w-0 break-all text-sm text-gray-900">{email || 'Not recorded'}</p>
          </div>
          <p className="text-xs text-gray-500">This address is taken from the saved partnership.</p>
          {!validRecipient && (
            <div className="space-y-2 rounded-md border border-warning-200 bg-warning-50 p-3">
              <p role="alert" className="text-sm text-warning-700">
                Add a valid representative email in the partnership details before continuing.
              </p>
              <Button type="button" size="sm" variant="outline" onClick={onEdit}>Edit partner</Button>
            </div>
          )}
        </section>

        <section aria-label="Partnership summary" className="space-y-2">
          <h3 className="text-sm font-semibold text-gray-900">Partnership summary</h3>
          <div className="divide-y divide-gray-100 rounded-lg border border-gray-200">
            <dl className="space-y-2 p-3 text-sm">
              <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-3">
                <dt className="text-gray-500">Partnership tier</dt>
                <dd className="break-words text-right font-medium text-gray-900">{partnership.tier_label || 'Not recorded'}</dd>
              </div>
              <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-3">
                <dt className="text-gray-500">Commercial value</dt>
                <dd className="break-words text-right font-medium text-gray-900">{money ?? 'Not recorded'}</dd>
              </div>
            </dl>
            <dl className="grid grid-cols-3 gap-2 p-3">
              <div className="min-w-0">
                <dt className="text-xs text-gray-500">Deliverables</dt>
                <dd className="mt-1 text-lg font-semibold text-gray-900">{deliverableCount}</dd>
              </div>
              <div className="min-w-0">
                <dt className="text-xs text-gray-500">Requirements</dt>
                <dd className="mt-1 text-lg font-semibold text-gray-900">{requirementCount}</dd>
              </div>
              <div className="min-w-0">
                <dt className="text-xs text-gray-500">Shared documents</dt>
                <dd aria-live="polite" className="mt-1 text-lg font-semibold text-gray-900">
                  {documents.status === 'loaded' ? documents.count : '—'}
                </dd>
              </div>
            </dl>
          </div>
          {documents.status === 'loading' && <p role="status" className="text-xs text-gray-500">Loading document summary…</p>}
          {documents.status === 'error' && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p role="alert" className="text-sm text-error-700">Could not load the document summary.</p>
              <Button type="button" size="sm" variant="outline" onClick={() => setAttempt((value) => value + 1)}>Retry</Button>
            </div>
          )}
        </section>

        <div className="flex items-start gap-2 rounded-lg border border-gray-200 bg-gray-50 p-3">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary-700" aria-hidden="true" />
          <div className="min-w-0 space-y-1 text-sm">
            <p className="font-medium text-gray-900">What happens next?</p>
            <p className="text-gray-600">A sent invitation will await the representative's response. Internal documents remain private; shared documents are subject to partnership access rules.</p>
            {review && <p className="font-medium text-gray-700">Sending queues an email and moves this draft to Invited. Delivery is tracked separately. The recipient reviews the current saved terms, not an immutable copy.</p>}
          </div>
        </div>

        {sendError && <p role="alert" className="text-sm text-error-700">{sendError}</p>}
        <div className="flex flex-col-reverse gap-2 border-t border-gray-200 pt-4 sm:flex-row sm:justify-end">
          {review ? (
            <>
              <Button type="button" variant="secondary" disabled={busy || !!sendError} onClick={() => setReview(false)}>Back</Button>
              {sendError ? <Button type="button" onClick={() => void onChanged()}>Refresh partnership</Button> :
                <Button type="button" disabled={busy || !ready} onClick={() => void send()}>{busy ? 'Queueing invitation…' : 'Send invitation'}</Button>}
            </>
          ) : (
            <>
              <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
              <Button type="button" disabled={!ready} onClick={() => setReview(true)}>Review invitation</Button>
            </>
          )}
        </div>
      </div>
    </SheetDialog>
  )
}
