import { useId, type ComponentType, type ReactNode } from 'react'
import { PreviewLink as Link } from './previewRouting'
import { Badge } from '@/components/ui/Badge'
import { departmentsPath } from '@/lib/departmentPreview'
import { overdue, type Task, type TaskAction, type Workspace } from './operationsModel'
import type { TaskWorkspace } from '@/lib/tasks'

export interface PreviewProps {
  data: Workspace
  operate: (action: TaskAction) => void
}

export const paths = {
  overview: '/organizer/operations',
  team: '/organizer/team',
  departments: departmentsPath,
  tasks: '/organizer/tasks',
  mine: '/organizer/my-tasks',
  approvals: '/organizer/approvals',
  events: '/organizer/events',
}
export const departmentPath = (id: string) => paths.departments + '/' + id
export const personPath = (id: string) => paths.team + '/' + id
export const taskPath = (id: string) => paths.tasks + '/' + id
export const submissionPath = (id: string) => paths.approvals + '/' + id
export const eventPath = (id: string) => paths.events + '/sample/' + id

export const linkStyle = 'font-medium text-primary-700 hover:underline'
export const sectionStyle = 'rounded-lg border border-gray-200 bg-white p-4 sm:p-5'
export const rowStyle = 'flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3'
export const toggleStyle = (active: boolean) => 'inline-flex items-center rounded-md px-3 py-2 text-sm font-medium ' +
  (active ? 'bg-primary-50 text-primary-700' : 'text-gray-600 hover:bg-gray-100')

export const personName = (data: TaskWorkspace, id?: string) => data.people.find((person) => person.id === id)?.name ?? (id ? 'Staff member unavailable' : 'Unassigned')
export const eventName = (data: TaskWorkspace, id: string) => data.events.find((event) => event.id === id)?.name ?? (id ? 'Event unavailable' : 'No event')
export const departmentName = (data: TaskWorkspace, id: string) => data.departments.find((department) => department.id === id)?.name ?? (id ? 'Department unavailable' : 'No department')
export const dateLabel = (date: string) => date
  ? new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(date))
  : 'No deadline'

export function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId()
  return <section aria-labelledby={id} className={sectionStyle}><h2 id={id} className="mb-3 font-semibold text-rally-navy">{title}</h2>{children}</section>
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="py-4 text-sm text-gray-600">{children}</p>
}

type MetricLink = ComponentType<{ to: string; className?: string; children: ReactNode }>

// Live views pass the router's own Link so their destinations are never
// rewritten to sample routes.
export function Metrics({ items, linkAs: To = Link }: { items: { label: string; value: number | string; to?: string }[]; linkAs?: MetricLink }) {
  return <dl className="grid grid-cols-2 overflow-hidden rounded-lg border border-gray-200 bg-gray-200 gap-px xl:grid-cols-4">
    {items.map(({ label, value, to }) => <div key={label} className="bg-white p-3 sm:p-4">
      <dt className="text-sm text-gray-600">{to ? <To className={linkStyle} to={to}>{label}</To> : label}</dt>
      <dd className="mt-1 text-xl font-semibold text-rally-navy">{value}</dd>
    </div>)}
  </dl>
}

export function TaskStatus({ status }: Pick<Task, 'status'>) {
  return <Badge variant={status === 'Completed' ? 'success' : status === 'Changes Requested' ? 'warning' :
    status === 'To Do' ? 'default' : 'primary'}>{status}</Badge>
}

export function TaskRows({ tasks, data, empty = 'No tasks to show.', personal = false }: { tasks: Task[]; data: TaskWorkspace; empty?: string; personal?: boolean }) {
  if (!tasks.length) return <Empty>{empty}</Empty>
  return <ul className="divide-y divide-gray-100">
    {tasks.map((task) => <li key={task.id} className={rowStyle}>
      <div className="min-w-0 break-words">
        <Link className={linkStyle} to={personal ? paths.mine + '/' + task.id : taskPath(task.id)}>{task.title}</Link>
        <p className="text-sm text-gray-600">{eventName(data, task.eventId)} · {personName(data, task.personId)}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <TaskStatus status={task.status} />
        <span className={overdue(task) ? 'font-medium text-error-700' : 'text-gray-600'}>{dateLabel(task.due)}</span>
      </div>
    </li>)}
  </ul>
}
