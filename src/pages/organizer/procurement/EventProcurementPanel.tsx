import { Link } from 'react-router-dom'
import { useAuth } from '@/context/AuthContext'
import { useOrganizer } from '@/context/OrganizerContext'
import type { OrgRole } from '@/lib/supabase'
import { linkStyle, Section } from '@/preview/operationsUI'
import { ProcurementOverview } from './LiveProcurementPage'
import { ProcurementRequests } from './ProcurementRequests'
import { financeLink, LoadedProcurement, procurementLink, ReadOnlyNote, useProcurementWorkspace } from './procurementUI'

// The Procurement tab of a real event: its own records only, through the same RLS
// as the Procurement pages. Owners and admins see the event's procurement; an event
// manager submits and tracks only their own requests for it.
export default function EventProcurementPanel({ eventId, organizationId, role, archived }: {
  eventId: string; organizationId: string; role: OrgRole | null; archived: boolean
}) {
  const { user } = useAuth()
  const { organization, role: workspaceRole } = useOrganizer()
  // Nothing is read with another organization's role while the workspace switches.
  if (!user || !role || organization?.id !== organizationId || workspaceRole !== role) {
    return <p role="status" className="text-sm text-gray-600">Opening this event’s organization workspace…</p>
  }
  return <EventProcurementContent key={[user.id, organizationId, eventId, role].join(':')}
    personId={user.id} eventId={eventId} organizationId={organizationId} role={role} archived={archived} />
}

function EventProcurementContent({ personId, eventId, organizationId, role, archived }: {
  personId: string; eventId: string; organizationId: string; role: OrgRole; archived: boolean
}) {
  const { state, retry, operate, pending } = useProcurementWorkspace(organizationId, role, personId)
  // Request details open on the Procurement page; the event page's own query selects nothing here.
  const params = new URLSearchParams()
  return <section aria-label="Event procurement" className="space-y-5">
    {archived && <ReadOnlyNote />}
    <LoadedProcurement state={state} retry={retry}>{(data) => {
      if (!data.canManage) {
        return <ProcurementRequests data={data} eventId={eventId} params={params} operate={operate} pending={pending} />
      }
      return <>
        <ProcurementOverview data={data} eventId={eventId} />
        <Section title="Manage this event’s procurement">
          <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
            {[['', 'Procurement overview'], ['requests', 'Requests'], ['quotes', 'Quotations'], ['orders', 'Purchase orders'],
              ['deliveries', 'Delivery tracking'], ['payments', 'Vendor payments']]
              .map(([section, label]) => <Link key={label} to={procurementLink(section, eventId)} className={linkStyle}>{label}</Link>)}
            <Link to={financeLink('', eventId)} className={linkStyle}>Event finances</Link>
          </div>
        </Section>
      </>
    }}</LoadedProcurement>
  </section>
}
