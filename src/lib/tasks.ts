import { loadDepartmentRecords, canManageDepartments } from './departments'
import { eventListScope } from './eventAccess'
import { eventLifecycle, listOrganizationEvents } from './events'
import { listMembers } from './organizer'
import { supabase, type OrgRole } from './supabase'
import { liveApprovalsEnabled } from './departmentPreview'
import type { PreviewEvent, PreviewPerson } from '@/preview/departments/model'
import type { Submission, Task, TaskAction, Workspace } from '@/preview/operationsModel'

type TaskRow = {
  id: string
  title: string
  description: string
  department_id: string | null
  assignee_id: string | null
  event_id: string | null
  priority: Task['priority']
  due_date: string | null
  status: Task['status']
}
type ChecklistRow = Task['checklist'][number]
type ActivityRow = { id: string; message: string; actor_id: string | null; created_at: string }
type SubmissionRow = {
  id: string; task_id: string; version: number; description: string; supporting_links: string[]
  submitted_by: string; submitted_at: string; status: Submission['status']
  reviewed_by: string | null; reviewed_at: string | null; feedback: string | null
}
type TaskError = { code?: string; message: string }

export type TaskWorkspace = Pick<Workspace, 'organizationId' | 'personId' | 'tasks' | 'submissions' | 'departments' | 'events' | 'people'>
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const memberRoles: Record<OrgRole, PreviewPerson['role']> = { owner: 'Owner', admin: 'Admin', manager: 'Manager' }
const lifecycleLabels: Record<ReturnType<typeof eventLifecycle>, PreviewEvent['status']> = {
  archived: 'Archived', completed: 'Completed', live: 'Live', published: 'Upcoming', draft: 'Draft',
}

function taskError(error: TaskError, fallback: string) {
  if (error.code === '42501') return new Error('You do not have permission for this task operation.')
  if (['23514', '55000', 'P0002'].includes(error.code ?? '')) return new Error(error.message)
  if (error.code === '23503') return new Error('A selected assignment is no longer available.')
  return new Error(fallback)
}

async function readRows<T>(read: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: TaskError | null }>) {
  const rows: T[] = []
  const size = 500
  for (let from = 0; ; from += size) {
    const { data, error } = await read(from, from + size - 1)
    if (error) throw taskError(error, 'Could not load tasks. Check that Task Management is available and try again.')
    rows.push(...(data ?? []))
    if (!data || data.length < size) return rows
  }
}

export async function loadTasks(organizationId: string, role: OrgRole, personId: string, personal: boolean, detailId?: string, approvals = false): Promise<TaskWorkspace> {
  if (!uuid.test(organizationId) || !uuid.test(personId)) throw new Error('The selected workspace is unavailable.')
  const [rows, departments, events, people] = await Promise.all([
    readRows<TaskRow>((from, to) => {
      let query = supabase.from('organization_tasks')
        .select('id,title,description,department_id,assignee_id,event_id,priority,due_date,status')
        .eq('organization_id', organizationId)
      if (personal) query = query.eq('assignee_id', personId)
      return query.order('created_at', { ascending: false }).order('id').range(from, to)
    }),
    loadDepartmentRecords(organizationId, role),
    listOrganizationEvents(organizationId, eventListScope(role)),
    listMembers(organizationId),
  ])
  if (events.error || people.error) throw new Error(events.error ?? people.error ?? 'Could not load task assignments.')

  const detail = uuid.test(detailId ?? '') ? rows.find((row) => row.id === detailId) : undefined
  const [checklist, activity, submissions] = await Promise.all([
    detail ?
    readRows<ChecklistRow>((from, to) => supabase.from('organization_task_checklist')
      .select('id,title,done').eq('task_id', detail.id).order('created_at').order('id').range(from, to)) : [],
    detail ?
    readRows<ActivityRow>((from, to) => supabase.from('organization_task_activity')
      .select('id,message,actor_id,created_at').eq('task_id', detail.id)
      .order('created_at', { ascending: false }).order('id').range(from, to)) : [],
    liveApprovalsEnabled && (approvals || detail) ? readRows<SubmissionRow>((from, to) => {
      let query = supabase.from('organization_task_submissions')
        .select('id,task_id,version,description,supporting_links,submitted_by,submitted_at,status,reviewed_by,reviewed_at,feedback')
        .eq('organization_id', organizationId)
      if (detail) query = query.eq('task_id', detail.id)
      return query.order('submitted_at', { ascending: false }).order('version', { ascending: false }).order('id').range(from, to)
    }) : [],
  ])

  return {
    organizationId, personId, departments,
    submissions: submissions.map((row) => ({
      id: row.id, taskId: row.task_id, version: row.version, description: row.description, attachments: row.supporting_links,
      personId: row.submitted_by, at: row.submitted_at, status: row.status, reviewer: row.reviewed_by ?? undefined,
      reviewedAt: row.reviewed_at ?? undefined, feedback: row.feedback ?? undefined,
    })),
    people: people.data.map((person) => ({
      id: person.user_id, name: person.full_name || 'Organization member', role: memberRoles[person.role],
    })),
    events: events.data.map((event) => ({
      id: event.id, name: event.name, date: event.start_date ?? '', status: lifecycleLabels[eventLifecycle(event)],
    })),
    tasks: rows.map((row) => ({
      id: row.id, title: row.title, description: row.description, departmentId: row.department_id ?? '',
      personId: row.assignee_id ?? '', eventId: row.event_id ?? '', priority: row.priority, due: row.due_date ?? '',
      status: row.status, checklist: row.id === detail?.id ? checklist : [],
      activity: row.id === detail?.id ? activity.map((item) => ({
        id: item.id, author: item.actor_id ?? '', text: item.message, at: item.created_at,
      })) : [],
    })),
  }
}

export function canCreateTask(data: TaskWorkspace, role: OrgRole) {
  return canManageDepartments(role) || data.events.some((event) => event.status !== 'Archived')
}

export function canManageTask(data: TaskWorkspace, role: OrgRole, task: Task) {
  return task.eventId
    ? data.events.some((event) => event.id === task.eventId && event.status !== 'Archived')
    : canManageDepartments(role)
}

export async function loadEligibleTaskAssignees(organizationId: string, departmentId: string, eventId: string) {
  if (!uuid.test(organizationId) || [departmentId, eventId].some((id) => id && !uuid.test(id))) {
    throw new Error('This task assignment is unavailable.')
  }
  const rows = await readRows<{ user_id: string }>((from, to) => supabase.rpc('task_eligible_assignees', {
    p_organization_id: organizationId, p_department_id: departmentId || null, p_event_id: eventId || null,
  }).range(from, to))
  return rows.map((row) => row.user_id)
}

export async function writeTask(organizationId: string, action: TaskAction, create: boolean) {
  if (liveApprovalsEnabled && (action.type === 'submit' || action.type === 'review')) {
    const submissionId = action.type === 'submit' ? action.previousSubmissionId : action.submissionId
    if (![organizationId, action.id].every((id) => uuid.test(id)) || (submissionId && !uuid.test(submissionId))) {
      throw new Error('This task or submission is unavailable.')
    }
    const { error } = await supabase.rpc('change_task_submission', {
      p_organization_id: organizationId, p_task_id: action.id, p_submission_id: submissionId ?? null,
      p_action: action.type === 'submit' ? 'submit' : action.approved ? 'approve' : 'request-changes',
      p_description: action.type === 'submit' ? action.text : null,
      p_links: action.type === 'submit' ? action.attachments : [],
      p_feedback: action.type === 'review' ? action.feedback : null,
    })
    if (error) throw taskError(error, 'Could not save the submission. Try again.')
    return
  }
  if (action.type === 'person' || action.type === 'invite' || action.type === 'submit' || action.type === 'review') {
    throw new Error('This task operation is unavailable.')
  }
  const payload = action.type === 'save' ? action.fields : action
  const ids = [organizationId, action.id]
  if (action.type === 'save') ids.push(action.fields.departmentId, action.fields.personId, action.fields.eventId)
  if (action.type === 'check') ids.push(action.itemId)
  if (ids.some((id, index) => (index < 2 || id) && !uuid.test(id))) throw new Error('This task or assignment is unavailable.')
  const { error } = await supabase.rpc('change_organization_task', {
    p_organization_id: organizationId, p_task_id: action.id,
    p_action: action.type === 'save' ? (create ? 'create' : 'edit') : action.type, p_payload: payload,
  })
  if (error) throw taskError(error, 'Could not update the task. Try again.')
}
