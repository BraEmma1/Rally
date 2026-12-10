// Pure B05 calculations, shared by Event Operations, the Operations Overview
// and the dashboard summary. No imports, so the unit tests load it directly.

export type OperationsStatus = 'To Do' | 'In Progress' | 'In Review' | 'Changes Requested' | 'Completed'
type Dated = { status: OperationsStatus; due: string }
type Lifecycle = 'draft' | 'published' | 'live' | 'completed' | 'archived'

// Task completion: completed tasks divided by all tasks. `percent` is null when
// there are no tasks, which is not the same as 0% complete.
export function taskCompletion(tasks: { status: OperationsStatus }[]) {
  const completed = tasks.filter((task) => task.status === 'Completed').length
  return { completed, total: tasks.length, percent: tasks.length ? Math.round(completed / tasks.length * 100) : null }
}

export function localToday(now = new Date()) {
  return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-')
}

export function isOverdue(task: Dated, today = localToday()) {
  return task.status !== 'Completed' && !!task.due && task.due < today
}

export function upcomingTasks<T extends Dated>(tasks: T[], today = localToday()) {
  return tasks.filter((task) => task.status !== 'Completed' && !!task.due && task.due >= today)
    .sort((a, b) => a.due.localeCompare(b.due))
}

// Events still being prepared or running: not finished and not archived.
export function isActiveEvent(lifecycle: Lifecycle) {
  return lifecycle === 'draft' || lifecycle === 'published' || lifecycle === 'live'
}
