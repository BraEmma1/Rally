import { Link } from 'react-router-dom'
import { PageHeader } from '@/components/ui/PageHeader'
import { LoadingState } from '@/components/ui/States'
import { useAuth } from '@/context/AuthContext'
import { useOrganizer } from '@/context/OrganizerContext'
import { operationsPath } from '@/lib/departmentPreview'
import { isActiveEvent, isOverdue, loadOperationsOverview, upcomingTasks, type OperationsOverview } from '@/lib/operations'
import type { OrgRole } from '@/lib/supabase'
import { Empty, linkStyle, Metrics, Section } from '@/preview/operationsUI'
import {
  ActivityRows, completionLabel, CompletionBar, departmentLink, eventLink, LiveTaskRows, livePaths, LoadedView,
  PlainLink, useLoaded,
} from './operationsViews'

const assignedScope = 'Showing departments, tasks and approvals for the events you manage, plus tasks assigned to you.'

function useWorkspace() {
  const { user } = useAuth()
  const { organization, role, loading } = useOrganizer()
  return { personId: user?.id, organizationId: organization?.id, role, loading }
}

export default function OperationsOverviewPage() {
  const { personId, organizationId, role, loading } = useWorkspace()
  if (loading) return <LoadingState message="Loading workspace…" />
  if (!personId || !organizationId || !role) return <p role="alert">Select an organization you belong to before opening operations.</p>
  return <div className="space-y-5">
    <PageHeader title="Operations Overview" description="Track departments, staff workload and work awaiting review across your events." />
    <OverviewContent key={[personId, organizationId, role].join(':')} personId={personId} organizationId={organizationId} role={role} />
  </div>
}

function OverviewContent({ personId, organizationId, role }: { personId: string; organizationId: string; role: OrgRole }) {
  const { state, retry } = useLoaded([personId, organizationId, role, 'overview'].join(':'),
    () => loadOperationsOverview(organizationId, role))
  return <LoadedView state={state} retry={retry} loading="Loading operations…">
    {(data) => <OverviewView data={data} />}
  </LoadedView>
}

function OverviewView({ data }: { data: OperationsOverview }) {
  const { tasks, people } = data
  const active = data.departments.filter((department) => !department.archived)
  const eventName = (id: string | null) => data.events.find((event) => event.id === id)?.name
  return <div className="space-y-5">
    {data.scope === 'assigned' && <p role="note" className="text-sm text-gray-600">{assignedScope}</p>}
    <Metrics linkAs={PlainLink} items={[
      { label: 'Active departments', value: active.length, to: livePaths.departments },
      { label: 'Organization staff', value: data.staffCount, to: livePaths.team },
      { label: 'Active events', value: data.events.filter((event) => isActiveEvent(event.lifecycle)).length, to: livePaths.events },
      { label: 'Total tasks', value: tasks.length, to: livePaths.tasks },
      { label: 'Tasks in progress', value: tasks.filter((task) => task.status === 'In Progress').length },
      { label: 'Overdue tasks', value: tasks.filter((task) => isOverdue(task)).length },
      { label: 'Pending approvals', value: data.pending.length, to: livePaths.approvals },
      { label: 'Completed tasks', value: tasks.filter((task) => task.status === 'Completed').length },
    ]} />
    <div className="grid gap-5 lg:grid-cols-2">
      <Section title="Department performance">
        {!active.length ? <Empty>{data.scope === 'assigned' ? 'No active departments are assigned to your events.' : 'No active departments.'}</Empty> :
          <ul className="divide-y divide-gray-100">{active.map((department) => <li key={department.id} className="py-3 text-sm">
            <Link className={linkStyle} to={departmentLink(department.id)}>{department.name}</Link>
            <CompletionBar label={department.name} tasks={tasks.filter((task) => task.departmentId === department.id)} />
          </li>)}</ul>}
      </Section>
      <Section title="Upcoming deadlines">
        <LiveTaskRows tasks={upcomingTasks(tasks).slice(0, 6)} people={people} empty="No upcoming deadlines."
          context={(task) => task.eventId ? <Link className={linkStyle} to={eventLink(task.eventId)}>{eventName(task.eventId) ?? 'Event'}</Link> : 'Organization task'} />
      </Section>
    </div>
    <Section title="Recent operational activity">
      <ActivityRows activity={data.activity} tasks={tasks} people={people} empty="No task activity yet." />
    </Section>
  </div>
}

// The organizer dashboard's operations summary. Live records only.
export function OperationsSummary() {
  const { personId, organizationId, role } = useWorkspace()
  if (!personId || !organizationId || !role) return null
  return <SummaryContent key={[personId, organizationId, role].join(':')} personId={personId} organizationId={organizationId} role={role} />
}

function SummaryContent({ personId, organizationId, role }: { personId: string; organizationId: string; role: OrgRole }) {
  const { state, retry } = useLoaded([personId, organizationId, role, 'summary'].join(':'),
    () => loadOperationsOverview(organizationId, role, false))
  return <Section title="Operations summary">
    <LoadedView state={state} retry={retry} loading="Loading operations summary…">
      {(data) => <div className="space-y-3">
        {data.scope === 'assigned' && <p role="note" className="text-sm text-gray-600">{assignedScope}</p>}
        <Metrics linkAs={PlainLink} items={[
          { label: 'Active departments', value: data.departments.filter((department) => !department.archived).length, to: livePaths.departments },
          { label: 'Task completion', value: completionLabel(data.tasks), to: livePaths.tasks },
          { label: 'Overdue tasks', value: data.tasks.filter((task) => isOverdue(task)).length, to: livePaths.tasks },
          { label: 'Pending approvals', value: data.pending.length, to: livePaths.approvals },
        ]} />
        <Link className={linkStyle + ' text-sm'} to={operationsPath}>Open Operations Overview</Link>
      </div>}
    </LoadedView>
  </Section>
}
