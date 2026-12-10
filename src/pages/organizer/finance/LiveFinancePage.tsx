import { Link, useParams, useSearchParams } from 'react-router-dom'
import { Label, Select } from '@/components/ui/Input'
import { PageHeader } from '@/components/ui/PageHeader'
import { LoadingState } from '@/components/ui/States'
import { useAuth } from '@/context/AuthContext'
import { useOrganizer } from '@/context/OrganizerContext'
import type { OrgRole } from '@/lib/supabase'
import { toggleStyle } from '@/preview/operationsUI'
import FinanceBudgets from './FinanceBudgets'
import { FinanceExpenses, FinanceRequests } from './FinanceExpenses'
import { FinanceOverview, FinancialReports } from './FinanceReports'
import FinanceRevenue from './FinanceRevenue'
import { financeLink, LoadedFinance, useFinanceWorkspace } from './financeUI'

const sections = [
  { id: '', label: 'Financial Overview', Page: FinanceOverview },
  { id: 'budgets', label: 'Budget Management', Page: FinanceBudgets },
  { id: 'expenses', label: 'Expenses', Page: FinanceExpenses },
  { id: 'requests', label: 'Expense Requests', Page: FinanceRequests },
  { id: 'revenue', label: 'Revenue Management', Page: FinanceRevenue },
  { id: 'reports', label: 'Financial Reports', Page: FinancialReports },
]

// B06 live Finance. Identity comes from the signed-in session; there is no
// person selector. Sample Finance stays on its own route.
export default function LiveFinancePage() {
  const { user } = useAuth()
  const { organization, role, loading } = useOrganizer()
  if (loading) return <LoadingState message="Loading workspace…" />
  if (!organization || !role || !user) return <p role="alert">Select an organization you belong to before opening Finance.</p>
  return <FinanceWorkspaceView key={[user.id, organization.id, role].join(':')} organizationId={organization.id} role={role} personId={user.id} />
}

function FinanceWorkspaceView({ organizationId, role, personId }: { organizationId: string; role: OrgRole; personId: string }) {
  const { financeSection } = useParams()
  const [params, setParams] = useSearchParams()
  const { state, retry, operate, pending } = useFinanceWorkspace(organizationId, role, personId)
  const section = sections.find((item) => item.id === (financeSection ?? '')) ?? sections[0]
  const Page = section.Page
  return <div className="space-y-5">
    <PageHeader title={section.label} description="Event finances in GHS" />
    <nav aria-label="Finance sections" className="flex flex-wrap gap-1 border-b border-gray-200 pb-2">
      {sections.map((item) => <Link key={item.label} to={financeLink(item.id, params.get('event') ?? '')}
        className={toggleStyle(item.id === section.id)} aria-current={item.id === section.id ? 'page' : undefined}>
        {item.label}
      </Link>)}
    </nav>
    <LoadedFinance state={state} retry={retry}>{(data) => {
      const eventId = data.events.find((event) => event.id === params.get('event'))?.id ?? ''
      return <>
        {data.events.length > 0 && <div className="max-w-sm">
          <Label htmlFor="finance-event-filter">Finance event</Label>
          <Select id="finance-event-filter" value={eventId}
            onChange={(event) => setParams(event.target.value ? { event: event.target.value } : {})}>
            <option value="">{data.canManage ? 'All events' : 'All events you manage'}</option>
            {data.events.map((event) => <option key={event.id} value={event.id}>{event.name}{event.archived ? ' (archived)' : ''}</option>)}
          </Select>
        </div>}
        {pending && <p role="status" className="text-sm text-gray-600">Saving financial changes…</p>}
        <Page data={data} eventId={eventId} operate={operate} pending={pending} />
      </>
    }}</LoadedFinance>
  </div>
}
