import { useParams, useSearchParams } from 'react-router-dom'
import { Button } from '@/components/ui/Button'
import { Label, Select } from '@/components/ui/Input'
import { PageHeader } from '@/components/ui/PageHeader'
import { LoadingState } from '@/components/ui/States'
import { useDepartmentPreview } from '../departments/DepartmentScope'
import { PreviewLink } from '../previewRouting'
import { personName, toggleStyle } from '../operationsUI'
import Budgets from './Budgets'
import { ExpenseRequests, Expenses } from './Expenses'
import { FinanceOverview, FinancialReports } from './Reports'
import RevenueManagement from './Revenue'
import { canManageFinance } from './model'
import { financePath } from './ui'

const sections = [
  { id: '', label: 'Financial Overview', Page: FinanceOverview },
  { id: 'budgets', label: 'Budget Management', Page: Budgets },
  { id: 'expenses', label: 'Expenses', Page: Expenses },
  { id: 'requests', label: 'Expense Requests', Page: ExpenseRequests },
  { id: 'revenue', label: 'Revenue Management', Page: RevenueManagement },
  { id: 'reports', label: 'Financial Reports', Page: FinancialReports },
]

export default function FinancePreview() {
  const context = useDepartmentPreview()
  const { financeSection } = useParams()
  const [params, setParams] = useSearchParams()
  if (!context || context.state.status === 'loading') return <LoadingState />
  if (context.state.status === 'error') return <div role="alert" className="space-y-3">
    <p>Could not load the sample workspace.</p><Button onClick={context.retry}>Retry</Button>
  </div>

  const { data } = context.state
  const requestedEvent = params.get('event')
  const eventId = data.events.find((event) => event.id === requestedEvent)?.id ?? ''
  const section = sections.find((item) => item.id === financeSection) ?? sections[0]
  const Page = section.Page

  return <div className="space-y-5">
    <PageHeader title={section.label}
      description={'GHS · ' + personName(data, data.personId) + (canManageFinance(data) ? ' (Demo finance manager)' : ' (Demo staff)')} />
    <nav aria-label="Finance sections" className="flex flex-wrap gap-1 border-b border-gray-200 pb-2">
      {sections.map((item) => <PreviewLink key={item.label} to={financePath(item.id, eventId)}
        className={toggleStyle(item.id === section.id)} aria-current={item.id === section.id ? 'page' : undefined}>
        {item.label}
      </PreviewLink>)}
    </nav>
    <div className="max-w-sm">
      <Label htmlFor="finance-event-filter">Finance event</Label>
      <Select id="finance-event-filter" value={eventId} onChange={(event) => setParams(event.target.value ? { event: event.target.value } : {})}>
        <option value="">All events</option>{data.events.map((event) => <option key={event.id} value={event.id}>{event.name}</option>)}
      </Select>
    </div>
    <Page key={section.id + '/' + eventId + '/' + data.personId} data={data} eventId={eventId} update={context.updateFinance} />
  </div>
}
