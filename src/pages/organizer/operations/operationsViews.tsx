import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/Button'
import { LoadingState } from '@/components/ui/States'
import { departmentsPath } from '@/lib/departmentPreview'
import { isOverdue, OperationsAccessError, taskCompletion, type OperationsActivity, type OperationsTask } from '@/lib/operations'
import { dateLabel, Empty, linkStyle, rowStyle, TaskStatus } from '@/preview/operationsUI'

// Live destinations only. These never pass through the sample route adapter.
export const livePaths = {
  team: '/organizer/team',
  events: '/organizer/events',
  tasks: '/organizer/tasks',
  approvals: '/organizer/approvals',
  departments: departmentsPath,
}
export const taskLink = (id: string) => livePaths.tasks + '/' + encodeURIComponent(id)
export const approvalLink = (id: string) => livePaths.approvals + '/' + encodeURIComponent(id)
export const departmentLink = (id: string) => livePaths.departments + '/' + encodeURIComponent(id)
export const eventLink = (id: string) => livePaths.events + '/' + encodeURIComponent(id)

export function PlainLink({ to, className, children }: { to: string; className?: string; children: ReactNode }) {
  return <Link to={to} className={className}>{children}</Link>
}

export type Loaded<T> =
  | { status: 'loading' }
  | { status: 'ready'; data: T }
  | { status: 'denied'; message: string }
  | { status: 'error'; message: string }

// Loads once per key. A result for a previous key (another organization,
// event or person) is dropped, never shown.
export function useLoaded<T>(key: string, load: () => Promise<T>) {
  const [state, setState] = useState<{ key: string; value: Loaded<T> }>({ key, value: { status: 'loading' } })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let current = true
    setState({ key, value: { status: 'loading' } })
    load().then(
      (data) => { if (current) setState({ key, value: { status: 'ready', data } }) },
      (error: unknown) => {
        if (!current) return
        const message = error instanceof Error ? error.message : 'Could not load operational records.'
        setState({ key, value: error instanceof OperationsAccessError ? { status: 'denied', message } : { status: 'error', message } })
      },
    )
    return () => { current = false }
    // `load` is recreated each render; the key identifies what it reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt])
  const value: Loaded<T> = state.key === key ? state.value : { status: 'loading' }
  return { state: value, retry: () => setAttempt((count) => count + 1) }
}

export function LoadedView<T>({ state, retry, loading, children }: {
  state: Loaded<T>; retry: () => void; loading: string; children: (data: T) => ReactNode
}) {
  if (state.status === 'loading') return <LoadingState message={loading} />
  if (state.status === 'denied') return <p role="status" className="rounded-lg border border-gray-200 bg-white p-4 text-sm text-gray-700">{state.message}</p>
  if (state.status === 'error') return <div role="alert" className="space-y-3 rounded-lg border border-error-200 bg-error-50 p-4 text-sm text-error-800">
    <p>{state.message}</p>
    <Button variant="secondary" onClick={retry}>Retry</Button>
  </div>
  return <>{children(state.data)}</>
}

export function personLabel(people: Record<string, string>, id: string | null, none = 'Unassigned') {
  return id ? people[id] ?? 'Former staff member' : none
}

export function completionLabel(tasks: Pick<OperationsTask, 'status'>[]) {
  const { percent } = taskCompletion(tasks)
  return percent === null ? 'No tasks' : percent + '%'
}

export function CompletionBar({ label, tasks }: { label: string; tasks: Pick<OperationsTask, 'status'>[] }) {
  const { completed, total, percent } = taskCompletion(tasks)
  if (percent === null) return <p className="mt-2 text-sm text-gray-600">No tasks yet</p>
  return <div className="mt-2 flex items-center gap-2 text-sm">
    <progress className="h-2 w-full accent-primary-600" value={percent} max={100} aria-label={label + ' task completion'} />
    <span className="whitespace-nowrap text-gray-700">{percent}% · {completed}/{total} complete</span>
  </div>
}

export function LiveTaskRows({ tasks, people, empty, context }: {
  tasks: OperationsTask[]; people: Record<string, string>; empty: string; context?: (task: OperationsTask) => ReactNode
}) {
  if (!tasks.length) return <Empty>{empty}</Empty>
  return <ul className="divide-y divide-gray-100">
    {tasks.map((task) => <li key={task.id} className={rowStyle}>
      <div className="min-w-0 break-words">
        <Link className={linkStyle} to={taskLink(task.id)}>{task.title}</Link>
        <p className="text-sm text-gray-600">{context?.(task)}{context ? ' · ' : ''}{personLabel(people, task.assigneeId)}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <TaskStatus status={task.status} />
        <span className={isOverdue(task) ? 'font-medium text-error-700' : 'text-gray-600'}>{dateLabel(task.due)}</span>
      </div>
    </li>)}
  </ul>
}

export function ActivityRows({ activity, tasks, people, empty }: {
  activity: OperationsActivity[]; tasks: OperationsTask[]; people: Record<string, string>; empty: string
}) {
  if (!activity.length) return <Empty>{empty}</Empty>
  return <ul className="divide-y divide-gray-100">{activity.map((item) => {
    const task = tasks.find((row) => row.id === item.taskId)
    return <li className={rowStyle + ' text-sm'} key={item.id}>
      <div className="min-w-0 break-words">
        {task ? <Link className={linkStyle} to={taskLink(task.id)}>{task.title}</Link> : <span>Task unavailable</span>}
        <p className="text-gray-600">{personLabel(people, item.actorId, 'Rally')} · {item.message}</p>
      </div>
      <time dateTime={item.at} className="text-gray-500">{dateLabel(item.at)}</time>
    </li>
  })}</ul>
}
