import { Link } from 'react-router-dom'
import { Badge } from '@/components/ui/Badge'
import { useAuth } from '@/context/AuthContext'
import { useOrganizer } from '@/context/OrganizerContext'
import { isOverdue, loadEventOperations, upcomingTasks, type EventOperations } from '@/lib/operations'
import type { OrgRole } from '@/lib/supabase'
import { Empty, linkStyle, Metrics, rowStyle, Section } from '@/preview/operationsUI'
import {
  ActivityRows, approvalLink, completionLabel, CompletionBar, departmentLink, LiveTaskRows, LoadedView,
  personLabel, PlainLink, useLoaded,
} from './operationsViews'

const rosterRestricted = 'Department rosters and leads are visible to organization owners and administrators.'

export default function EventOperationsPanel({ eventId, organizationId, role, archived }: {
  eventId: string; organizationId: string; role: OrgRole | null; archived: boolean
}) {
  const { user } = useAuth()
  const { organization, role: workspaceRole } = useOrganizer()
  // The event page follows the event's organization. Until the workspace has
  // switched, nothing is read with another organization's role.
  if (!user || !role || organization?.id !== organizationId || workspaceRole !== role) {
    return <p role="status" className="text-sm text-gray-600">Opening this event’s organization workspace…</p>
  }
  return <EventOperationsContent key={[user.id, organizationId, eventId, role].join(':')}
    personId={user.id} eventId={eventId} organizationId={organizationId} role={role} archived={archived} />
}

function EventOperationsContent({ personId, eventId, organizationId, role, archived }: {
  personId: string; eventId: string; organizationId: string; role: OrgRole; archived: boolean
}) {
  const { state, retry } = useLoaded([personId, organizationId, eventId, role].join(':'),
    () => loadEventOperations(organizationId, eventId, role))
  return <section aria-label="Event operations" className="space-y-5">
    {archived && <p role="note" className="rounded-lg border border-gray-200 bg-gray-50 p-3 text-sm text-gray-700">
      This event is archived. Its operational records are read-only.
    </p>}
    <LoadedView state={state} retry={retry} loading="Loading event operations…">
      {(data) => <EventOperationsView data={data} />}
    </LoadedView>
  </section>
}

function EventOperationsView({ data }: { data: EventOperations }) {
  const { tasks, people } = data
  const overdue = tasks.filter((task) => isOverdue(task))
  const completed = tasks.filter((task) => task.status === 'Completed')
  const assignees = [...new Set(tasks.map((task) => task.assigneeId).filter((id): id is string => !!id))]
  const taskTitle = (id: string) => tasks.find((task) => task.id === id)?.title ?? 'Task unavailable'

  return <>
    <Metrics linkAs={PlainLink} items={[
      { label: 'Task completion', value: completionLabel(tasks) },
      { label: 'Event tasks', value: tasks.length },
      { label: 'Pending approvals', value: data.pending.length },
      { label: 'Overdue deliverables', value: overdue.length },
    ]} />
    <p className="text-sm text-gray-600">
      Task completion counts completed tasks out of all tasks for this event. It does not measure overall event readiness.
    </p>
    <div className="grid gap-5 lg:grid-cols-2">
      <Section title="Assigned departments">
        {!data.departments.length ? <Empty>No departments are assigned to this event.</Empty> :
          <ul className="divide-y divide-gray-100">{data.departments.map((department) => {
            const lead = department.roster?.find((member) => member.lead)
            return <li key={department.id} className="py-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex flex-wrap items-center gap-2">
                  <Link className={linkStyle} to={departmentLink(department.id)}>{department.name}</Link>
                  {department.archived && <Badge variant="default">Archived</Badge>}
                </span>
                {department.roster && <span className="text-gray-700">
                  {lead ? 'Lead: ' + personLabel(people, lead.personId) : 'Lead unassigned'}
                </span>}
              </div>
              <CompletionBar label={department.name} tasks={tasks.filter((task) => task.departmentId === department.id)} />
            </li>
          })}</ul>}
        {!data.rosterVisible && !!data.departments.length && <p className="mt-2 text-sm text-gray-600">{rosterRestricted}</p>}
      </Section>
      <Section title="Department staff">
        {!data.rosterVisible ? <p role="note" className="py-4 text-sm text-gray-600">{rosterRestricted}</p>
          : !data.departments.some((department) => department.roster?.length) ? <Empty>No department staff for this event.</Empty>
          : <ul className="divide-y divide-gray-100">{data.departments.filter((department) => department.roster?.length).map((department) =>
            <li key={department.id} className="py-3 text-sm">
              <p className="font-medium text-gray-900">{department.name}</p>
              <ul className="mt-1 space-y-1">{department.roster!.map((member) => <li key={member.personId} className="text-gray-700">
                {personLabel(people, member.personId)}{member.lead ? ' (Lead)' : ''}
                {member.responsibility && <span className="text-gray-500"> · {member.responsibility}</span>}
              </li>)}</ul>
            </li>)}</ul>}
      </Section>
      <Section title="Task assignees">
        {!assignees.length ? <Empty>No event tasks are assigned to individuals.</Empty> :
          <ul className="divide-y divide-gray-100">{assignees.map((id) => {
            const own = tasks.filter((task) => task.assigneeId === id)
            return <li key={id} className={rowStyle + ' text-sm'}>
              <span className="text-gray-900">{personLabel(people, id)}</span>
              <span className="text-gray-600">{own.filter((task) => task.status !== 'Completed').length} open · {own.length} total</span>
            </li>
          })}</ul>}
      </Section>
      <Section title="Individual event access">
        <p className="text-sm text-gray-600">Staff given access to this event directly. Owners and administrators can open every event.</p>
        {!data.eventStaff.length ? <Empty>No staff have individual access to this event.</Empty> :
          <ul className="divide-y divide-gray-100">{data.eventStaff.map((person) => <li key={person.personId} className={rowStyle + ' text-sm'}>
            <span className="text-gray-900">{person.name}</span>
            {person.jobTitle && <span className="text-gray-600">{person.jobTitle}</span>}
          </li>)}</ul>}
      </Section>
      <Section title="Upcoming deadlines">
        <LiveTaskRows tasks={upcomingTasks(tasks).slice(0, 6)} people={people} empty="No upcoming deadlines." />
      </Section>
      <Section title="Overdue deliverables">
        <LiveTaskRows tasks={overdue} people={people} empty="No overdue deliverables." />
      </Section>
      <Section title="Pending approvals">
        {!data.pending.length ? <Empty>No submissions are awaiting review.</Empty> :
          <ul className="divide-y divide-gray-100">{data.pending.map((item) => <li className={rowStyle + ' text-sm'} key={item.id}>
            <Link className={linkStyle} to={approvalLink(item.id)}>{taskTitle(item.taskId)}</Link>
            <span className="text-gray-600">Version {item.version} · {personLabel(people, item.submittedBy, 'Unknown submitter')}</span>
          </li>)}</ul>}
      </Section>
      <Section title="Completed tasks">
        <LiveTaskRows tasks={completed} people={people} empty="No completed tasks yet." />
      </Section>
    </div>
    <Section title="Event tasks">
      <LiveTaskRows tasks={tasks} people={people} empty="No tasks are linked to this event." />
    </Section>
    <Section title="Recent operational activity">
      <ActivityRows activity={data.activity} tasks={tasks} people={people} empty="No task activity for this event yet." />
    </Section>
  </>
}
