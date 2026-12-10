import { liveDepartmentsEnabled, liveFinanceEnabled, liveOperationsEnabled, liveProcurementEnabled } from '@/lib/departmentPreview'
import { useEffect, type ReactNode } from 'react'
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom'
import { useOrganizer } from '@/context/OrganizerContext'
import { Button } from '@/components/ui/Button'
import { LoadingState } from '@/components/ui/States'
import EventDetailPage from '@/pages/organizer/EventDetailPage'
import OrganizerDashboardPage from '@/pages/organizer/OrganizerDashboardPage'
import TeamPage from '@/pages/organizer/TeamPage'
import OperationsPreview from './OperationsPreview'
import EventsPreview from './EventsPreview'
import DepartmentPage from './departments/DepartmentPage'
import { SampleWorkspaceControls, useDepartmentPreview } from './departments/DepartmentScope'
import FinancePreview from './finance/FinancePreview'
import { FinanceOverview } from './finance/Reports'
import ProcurementPreview, { ProcurementOverview } from './procurement/ProcurementPreview'
import LogisticsPreview, { LogisticsOverview } from './logistics/LogisticsPreview'
import AnalyticsPreview, { EventAnalytics } from './analytics/AnalyticsPreview'
import { completion, overdue } from './operationsModel'
import { Metrics, Section, toggleStyle } from './operationsUI'

const modules = {
  departments: <DepartmentPage />,
  tasks: <OperationsPreview module="tasks" />,
  mine: <OperationsPreview module="mine" />,
  approvals: <OperationsPreview module="approvals" />,
  operations: <OperationsPreview module="overview" />,
  eventScenario: <OperationsPreview module="events" />,
  finance: <FinancePreview />,
  procurement: <ProcurementPreview />,
  logistics: <LogisticsPreview />,
  analytics: <AnalyticsPreview />,
}

function SampleSection({ children }: { children: ReactNode }) {
  return <><SampleWorkspaceControls />{children}</>
}

export function UnifiedModule({ module }: { module: keyof typeof modules }) {
  return <SampleSection>{modules[module]}</SampleSection>
}

export function UnifiedDashboard() {
  const context = useDepartmentPreview()
  const data = context?.state.status === 'ready' ? context.state.data : undefined
  // Live Operations replaces the sample summary; the two never share a dashboard.
  return <div className="space-y-6">
    <OrganizerDashboardPage />
    {data && !liveOperationsEnabled && <Section title="Sample operations summary">
      <SampleWorkspaceControls />
      <Metrics items={[
        { label: 'Operations overview', value: data.departments.filter((item) => item.status === 'active').length + ' active departments', to: '/organizer/operations' },
        { label: 'Task completion', value: completion(data.tasks) + '%', to: '/organizer/tasks' },
        { label: 'Overdue tasks', value: data.tasks.filter(overdue).length, to: '/organizer/tasks' },
        { label: 'Pending approvals', value: data.submissions.filter((item) => item.status === 'Pending').length, to: '/organizer/approvals' },
      ]} />
    </Section>}
  </div>
}

export function UnifiedTeam() {
  const { personId } = useParams()
  const { pathname } = useLocation()
  const [params] = useSearchParams()
  const sample = pathname.startsWith('/organizer/team/sample') || !!personId || (!liveDepartmentsEnabled && params.get('view') === 'sample')
  if (liveDepartmentsEnabled && !sample) return <TeamPage />
  return <div className="space-y-5">
    <nav aria-label="Team views" className="flex flex-wrap gap-1 border-b border-gray-200 pb-2">
      <Link to="/organizer/team" className={toggleStyle(!sample)} aria-current={!sample ? 'page' : false}>Organization members</Link>
      <Link to={liveDepartmentsEnabled ? '/organizer/team/sample' : '/organizer/team?view=sample'} className={toggleStyle(sample)} aria-current={sample ? 'page' : false}>Sample staffing</Link>
    </nav>
    {sample ? <SampleSection><OperationsPreview module="team" /></SampleSection> : <TeamPage />}
  </div>
}

// With live Event Operations the event page's own Operations tab replaces the
// sample one, and no sample scenario is bound to the real event for it.
const tabs = [
  ...(liveOperationsEnabled ? [] : [{ key: 'operations', label: 'Operations' }] as const),
  // With live Finance the event's own Finance tab replaces the sample one.
  ...(liveFinanceEnabled ? [] : [{ key: 'finance', label: 'Finance' }] as const),
  // With live Procurement the event's own Procurement tab replaces the sample one.
  ...(liveProcurementEnabled ? [] : [{ key: 'procurement', label: 'Procurement' }] as const),
  { key: 'logistics', label: 'Logistics' },
  { key: 'analytics', label: 'Analytics' },
] as const

const eventExtension = {
  tabs,
  render: (eventId: string, organizationId: string, tab: string) =>
    <SampleEventPanel key={eventId} eventId={eventId} organizationId={organizationId} tab={tab} />,
}

export function UnifiedEventDetail() {
  return <EventDetailPage extension={eventExtension} />
}

function SampleEventPanel({ eventId, organizationId, tab }: { eventId: string; organizationId: string; tab: string }) {
  const { organization } = useOrganizer()
  const context = useDepartmentPreview()
  const bindEvent = context?.bindEvent
  const state = context?.state
  const sampleId = state?.status === 'ready' ? state.bindings.get(eventId) : undefined
  const activeOrganizationId = organization?.id

  useEffect(() => {
    if (state?.status === 'ready' && !sampleId && activeOrganizationId === organizationId) bindEvent?.(eventId, organizationId)
  }, [activeOrganizationId, bindEvent, eventId, organizationId, sampleId, state?.status])

  if (activeOrganizationId !== organizationId) {
    return <p role="status" className="text-sm text-gray-600">Select this event’s organizer workspace to open its sample features.</p>
  }
  if (state?.status === 'error') return <div role="alert" className="space-y-2">
    <p>Could not load the event scenario.</p><Button onClick={context?.retry}>Retry</Button>
  </div>
  if (state?.status !== 'ready' || !sampleId || !context) return <LoadingState message="Loading event scenario…" />

  const { data } = state
  return <section className="space-y-4" aria-label="Sample event scenario">
    <SampleWorkspaceControls />
    <p className="text-sm text-gray-600">Sample scenario <strong>{data.events.find((item) => item.id === sampleId)?.name}</strong>.
      The live event’s records stay in its regular tabs.</p>
    {tab === 'operations' && <EventsPreview data={data} operate={context.operate} sampleEventId={sampleId} />}
    {tab === 'finance' && <FinanceOverview data={data} eventId={sampleId} />}
    {tab === 'procurement' && <ProcurementOverview data={data} eventId={sampleId} />}
    {tab === 'logistics' && <LogisticsOverview data={data} eventId={sampleId} />}
    {tab === 'analytics' && <EventAnalytics data={data} eventId={sampleId} />}
  </section>
}
