import { useEffect, useRef, useState } from 'react'
import { Mail, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card'
import { ConfirmDialog } from './SheetDialog'
import { listPartnershipInvitations, inviteRepresentative, resendPartnershipInvitation, revokePartnershipInvitation, type PartnershipInvitation } from '@/lib/partnershipInvitations'
import type { PartnershipStatus } from '@/lib/partnerships'

function dateLabel(value: string | null) {
  return value ? new Date(value).toLocaleString() : '—'
}

export function PartnershipInvitationPanel({ partnershipId, status, editable, onChanged }: {
  partnershipId: string
  status: PartnershipStatus
  editable: boolean
  onChanged: () => Promise<void>
}) {
  const [rows, setRows] = useState<PartnershipInvitation[] | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<{ row: PartnershipInvitation; action: 'resend' | 'revoke' | 'renew' } | null>(null)
  const [busy, setBusy] = useState(false)
  const submitting = useRef(false)
  useEffect(() => {
    let current = true
    setRows(null)
    setError(null)
    void listPartnershipInvitations(partnershipId).then((result) => {
      if (!current) return
      setRows(result.data)
      setError(result.error)
    }).catch(() => {
      if (current) setError('Could not load invitations.')
    })
    return () => { current = false }
  }, [partnershipId, status, attempt])
  async function act() {
    if (!confirm || !editable || status !== 'invited' || submitting.current) return
    submitting.current = true
    setBusy(true)
    setError(null)
    setNotice(null)
    const { row, action } = confirm
    try {
      const result = action === 'revoke' ? await revokePartnershipInvitation(row.id)
        : action === 'renew' ? await inviteRepresentative(partnershipId, row.invited_email)
        : await resendPartnershipInvitation(row.id)
      setConfirm(null)
      if (result.error) {
        setNotice(result.error + ' Refresh the invitation status before retrying.')
        setAttempt((n) => n + 1)
      } else {
        setNotice(action === 'revoke' ? 'Invitation revoked.' : 'Invitation email queued for delivery.')
        setAttempt((n) => n + 1)
        await onChanged()
      }
    } catch {
      setConfirm(null)
      setNotice('Could not confirm the result. Refresh the invitation status before retrying.')
      setAttempt((n) => n + 1)
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle>Partnership invitations</CardTitle>
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setAttempt((n) => n + 1)}>
          <RefreshCw className="h-4 w-4" aria-hidden="true" /> Refresh
        </Button>
      </CardHeader>
      <CardContent className="space-y-3">
        {notice && <p role="status" className="text-sm text-gray-700">{notice}</p>}
        {error ? <p role="alert" className="text-sm text-error-700">{error}</p> : rows === null
          ? <p role="status" className="text-sm text-gray-500">Loading invitations…</p>
          : rows.length === 0 ? <p className="text-sm text-gray-500">No partnership invitations yet.</p>
          : rows.map((row) => {
            const expired = row.status === 'pending' && (row.is_expired || Date.parse(row.expires_at) <= Date.now())
            const manageable = editable && status === 'invited' && row.status === 'pending'
            return (
              <div key={row.id} className="space-y-3 rounded-lg border border-gray-200 p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex min-w-0 items-start gap-2">
                    <Mail className="mt-0.5 h-4 w-4 shrink-0 text-gray-400" aria-hidden="true" />
                    <p className="min-w-0 break-all text-sm font-medium text-gray-900">{row.invited_email}</p>
                  </div>
                  <Badge variant={row.status === 'accepted' ? 'success' : row.status === 'pending' ? 'warning' : 'gray'}>{expired ? 'Expired' : row.status}</Badge>
                </div>
                <dl className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
                  <div><dt className="text-gray-500">Issued</dt><dd>{dateLabel(row.created_at)}</dd></div>
                  <div><dt className="text-gray-500">Expires</dt><dd>{dateLabel(row.expires_at)}</dd></div>
                  <div><dt className="text-gray-500">Email delivery</dt><dd>{row.delivery_status ?? 'Not recorded'}</dd></div>
                  <div><dt className="text-gray-500">Email sent</dt><dd>{dateLabel(row.delivery_sent_at)}</dd></div>
                </dl>
                {manageable && (
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setConfirm({ row, action: expired ? 'renew' : 'resend' })}>{expired ? 'Reissue invitation' : 'Resend email'}</Button>
                    <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setConfirm({ row, action: 'revoke' })}>Revoke invitation</Button>
                  </div>
                )}
              </div>
            )
          })}
      </CardContent>
      {confirm && (
        <ConfirmDialog
          title={confirm.action === 'revoke' ? 'Revoke invitation?' : confirm.action === 'renew' ? 'Reissue invitation?' : 'Resend invitation email?'}
          body={confirm.action === 'revoke' ? 'The pending invitation will be withdrawn and the partnership returns to draft. Its terms and documents are kept.' : 'Queue an invitation email to ' + confirm.row.invited_email + '.'}
          action={confirm.action === 'revoke' ? 'Revoke' : 'Confirm'}
          busy={busy}
          onClose={() => { if (!busy) setConfirm(null) }}
          onConfirm={() => void act()}
        />
      )}
    </Card>
  )
}
