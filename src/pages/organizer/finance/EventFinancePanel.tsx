import { Link } from 'react-router-dom'
import { useAuth } from '@/context/AuthContext'
import { useOrganizer } from '@/context/OrganizerContext'
import { allocationLines, financeForEvent, financeTotals } from '@/lib/financeMetrics'
import type { OrgRole } from '@/lib/supabase'
import { linkStyle, Section } from '@/preview/operationsUI'
import { FinanceRequests } from './FinanceExpenses'
import { ActivityTable, FinanceAlerts, formulaNote, metricRecords, TotalsMetrics } from './FinanceReports'
import { financeLink, LoadedFinance, ReadOnlyNote, useFinanceWorkspace } from './financeUI'

// The Finance tab of a real event: its own records only, through the same RLS
// as the Finance pages. Owners and admins see the event's finances; an event
// manager sees and submits only their own expense requests for it.
export default function EventFinancePanel({ eventId, organizationId, role, archived }: {
  eventId: string; organizationId: string; role: OrgRole | null; archived: boolean
}) {
  const { user } = useAuth()
  const { organization, role: workspaceRole } = useOrganizer()
  // Nothing is read with another organization's role while the workspace switches.
  if (!user || !role || organization?.id !== organizationId || workspaceRole !== role) {
    return <p role="status" className="text-sm text-gray-600">Opening this event’s organization workspace…</p>
  }
  return <EventFinanceContent key={[user.id, organizationId, eventId, role].join(':')}
    personId={user.id} eventId={eventId} organizationId={organizationId} role={role} archived={archived} />
}

function EventFinanceContent({ personId, eventId, organizationId, role, archived }: {
  personId: string; eventId: string; organizationId: string; role: OrgRole; archived: boolean
}) {
  const { state, retry, operate, pending } = useFinanceWorkspace(organizationId, role, personId)
  return <section aria-label="Event finances" className="space-y-5">
    {archived && <ReadOnlyNote />}
    <LoadedFinance state={state} retry={retry}>{(data) => {
      if (!data.canManage) return <FinanceRequests data={data} eventId={eventId} operate={operate} pending={pending} />
      const records = financeForEvent(metricRecords(data), eventId)
      const totals = financeTotals(records)
      const lines = allocationLines(records)
      return <>
        <TotalsMetrics totals={totals} />
        <FinanceAlerts totals={totals} eventId={eventId} />
        <p className="text-sm text-gray-600">{formulaNote}</p>
        <Section title="Manage this event’s finances">
          <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
            {[['', 'Financial overview'], ['budgets', 'Budget'], ['expenses', 'Expenses'], ['requests', 'Expense requests'],
              ['revenue', 'Revenue'], ['reports', 'Financial reports']]
              .map(([section, label]) => <Link key={label} to={financeLink(section, eventId)} className={linkStyle}>{label}</Link>)}
          </div>
          <p className="mt-3 text-sm text-gray-600">
            {lines.filter((line) => line.unbudgeted).length} unbudgeted and {lines.filter((line) => line.overspent).length} overspent
            allocation {lines.length === 1 ? 'line' : 'lines'}. See Financial reports for the full breakdown.
          </p>
        </Section>
        <Section title="Recent financial activity">
          <ActivityTable data={data} rows={data.activity.filter((row) => row.eventId === eventId).slice(0, 8)} label="Recent financial activity" />
        </Section>
      </>
    }}</LoadedFinance>
  </section>
}
