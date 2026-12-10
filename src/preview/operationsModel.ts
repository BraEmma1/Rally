import type { AnalyticsHistory } from './analytics/history'
import type { LogisticsState } from './logistics/model'
import type { ProcurementState } from './procurement/model'
import type { FinanceState } from './finance/model'
import type { DepartmentWorkspace } from './departments/model'

export const statuses = ['To Do', 'In Progress', 'In Review', 'Changes Requested', 'Completed'] as const
export type Status = typeof statuses[number]
export const priorities = ['Low', 'Normal', 'High', 'Urgent'] as const
export type Priority = typeof priorities[number]
export interface TaskFields {
  title: string
  description: string
  departmentId: string
  personId: string
  eventId: string
  priority: Priority
  due: string
}
export interface Activity {
  id: string
  text: string
  author: string
  at: string
}
export interface Task extends TaskFields {
  id: string
  status: Status
  checklist: { id: string; title: string; done: boolean }[]
  activity: Activity[]
}
export interface Submission {
  id: string
  version?: number
  taskId: string
  personId: string
  description: string
  attachments: string[]
  at: string
  status: 'Pending' | 'Approved' | 'Changes Requested'
  reviewer?: string
  feedback?: string
  reviewedAt?: string
}
export interface Operations {
  personId: string
  tasks: Task[]
  submissions: Submission[]
  invitations: { name: string; email: string; departmentId: string }[]
}
export type Workspace = DepartmentWorkspace & Operations & { finance: FinanceState; procurement: ProcurementState; logistics: LogisticsState; analyticsHistory: AnalyticsHistory }

export type TaskAction =
  | { type: 'save'; id: string; fields: TaskFields }
  | { type: 'progress' | 'comment'; id: string; text: string }
  | { type: 'status'; id: string; status: 'To Do' | 'In Progress' }
  | { type: 'check'; id: string; itemId: string; done?: boolean }
  | { type: 'check-add'; id: string; text: string }
  | { type: 'submit'; id: string; text: string; attachments: string[]; previousSubmissionId?: string }
  | { type: 'review'; id: string; submissionId: string; approved: boolean; feedback: string }
  | { type: 'person'; personId: string }
  | { type: 'invite'; name: string; email: string; departmentId: string }

export function dateIn(days: number) {
  const date = new Date()
  date.setDate(date.getDate() + days)
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-')
}

export function overdue(task: Task) {
  return task.status !== 'Completed' && !!task.due && task.due < dateIn(0)
}

export function upcoming(tasks: Task[]) {
  return tasks.filter((task) => task.status !== 'Completed' && task.due >= dateIn(0))
    .sort((a, b) => a.due.localeCompare(b.due))
}

export function completion(tasks: Task[]) {
  return tasks.length ? Math.round(tasks.filter((task) => task.status === 'Completed').length / tasks.length * 100) : 0
}

export function changeOperations(data: Workspace, action: TaskAction): Workspace {
  if (action.type === 'person') return { ...data, personId: action.personId }
  if (action.type === 'invite') {
    return { ...data, invitations: [...data.invitations, {
      name: action.name, email: action.email, departmentId: action.departmentId,
    }] }
  }

  let task = data.tasks.find((item) => item.id === action.id)
  let submissions = data.submissions
  let message = ''
  const at = new Date().toISOString()
  if (action.type === 'save') {
    // Keep ownership stable while work is with a reviewer.
    const fields = task?.status === 'In Review' ? { ...action.fields, personId: task.personId } : action.fields
    message = task ? 'Updated task details' : 'Created task'
    task = task
      ? { ...task, ...fields }
      : { ...fields, id: action.id, status: 'To Do', checklist: [], activity: [] }
  } else {
    if (!task) return data
    switch (action.type) {
      case 'status':
        if (task.status === 'In Review' || task.status === 'Completed' || task.status === action.status) return data
        message = 'Moved to ' + action.status
        task = { ...task, status: action.status }
        break
      case 'comment':
      case 'progress':
        message = (action.type === 'progress' ? 'Progress update: ' : '') + action.text
        break
      case 'check':
        task = { ...task, checklist: task.checklist.map((item) => item.id === action.itemId ? { ...item, done: !item.done } : item) }
        break
      case 'check-add':
        task = { ...task, checklist: [...task.checklist, { id: crypto.randomUUID(), title: action.text, done: false }] }
        break
      case 'submit':
        if (task.personId !== data.personId || !['In Progress', 'Changes Requested'].includes(task.status)) return data
        submissions = [{
          id: crypto.randomUUID(), taskId: task.id, personId: data.personId, status: 'Pending',
          description: action.text, attachments: action.attachments, at,
        }, ...submissions]
        task = { ...task, status: 'In Review' }
        message = 'Submitted work for review'
        break
      case 'review': {
        const submission = submissions.find((row) => row.id === action.submissionId && row.taskId === action.id)
        if (submission?.status !== 'Pending' || task.status !== 'In Review' || submission.personId === data.personId) return data
        const status = action.approved ? 'Approved' : 'Changes Requested'
        submissions = submissions.map((row) => row.id === submission.id
          ? { ...row, status, feedback: action.feedback, reviewer: data.personId, reviewedAt: at }
          : row)
        task = { ...task, status: action.approved ? 'Completed' : 'Changes Requested' }
        message = action.approved ? 'Approved submitted work' : 'Requested changes: ' + action.feedback
        break
      }
    }
  }

  if (message) {
    task = { ...task, activity: [{ id: crypto.randomUUID(), text: message, author: data.personId, at }, ...task.activity] }
  }
  return {
    ...data, submissions,
    tasks: data.tasks.some((item) => item.id === action.id)
      ? data.tasks.map((item) => item.id === action.id ? task : item)
      : [...data.tasks, task],
  }
}
