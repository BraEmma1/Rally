import { canManageDepartments } from './departments'
import { eventListScope } from './eventAccess'
import { eventLifecycle, listOrganizationEvents, type EventLifecycle } from './events'
import type { OperationsStatus } from './operationsMetrics'
import { listMembers } from './organizer'
import { supabase, type OrgRole } from './supabase'

// B05 read model for Event Operations and the Operations Overview. It reads
// only the B01–B04 tables and RPCs through the caller's own RLS:
// - departments assigned to an event are visible to whoever manages the event;
// - department rosters and leads are visible to owners and admins only;
// - tasks, submissions and activity follow the B03 task read policy.
// Nothing here writes, and no task descriptions or checklists are read.

export type { OperationsStatus } from './operationsMetrics'
export { isActiveEvent, isOverdue, localToday, taskCompletion, upcomingTasks } from './operationsMetrics'

export interface OperationsTask {
  id: string
  title: string
  departmentId: string | null
  assigneeId: string | null
  eventId: string | null
  due: string
  status: OperationsStatus
}
export interface OperationsSubmission { id: string; taskId: string; submittedBy: string; at: string; version: number }
export interface OperationsActivity { id: string; taskId: string; message: string; actorId: string | null; at: string }
export interface OperationsDepartment { id: string; name: string; archived: boolean }
export interface RosterMember { personId: string; responsibility: string; lead: boolean }
export interface EventStaffMember { personId: string; name: string; jobTitle: string }

export interface EventOperations {
  organizationId: string
  eventId: string
  departments: (OperationsDepartment & { roster: RosterMember[] | null })[]
  // False when the caller may not see department rosters or leads.
  rosterVisible: boolean
  // People with individual access to this event (event_team).
  eventStaff: EventStaffMember[]
  tasks: OperationsTask[]
  pending: OperationsSubmission[]
  activity: OperationsActivity[]
  people: Record<string, string>
}

export interface OperationsOverview {
  organizationId: string
  // 'assigned' for event managers: every figure covers only what they can read.
  scope: 'organization' | 'assigned'
  departments: OperationsDepartment[]
  staffCount: number
  events: { id: string; name: string; lifecycle: EventLifecycle }[]
  tasks: OperationsTask[]
  pending: OperationsSubmission[]
  activity: OperationsActivity[]
  people: Record<string, string>
}

export class OperationsAccessError extends Error {}

type DbError = { code?: string; message: string }
type TaskRow = {
  id: string; title: string; department_id: string | null; assignee_id: string | null
  event_id: string | null; due_date: string | null; status: OperationsStatus
}
type SubmissionRow = { id: string; task_id: string; submitted_by: string; submitted_at: string; version: number }
type ActivityRow = { id: string; task_id: string; message: string; actor_id: string | null; created_at: string }

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const pageSize = 500
const idChunk = 100
export const activityLimit = 8

function operationsError(error: DbError) {
  if (error.code === '42501') return new OperationsAccessError('You do not have permission to view these operational records.')
  return new Error('Could not load operational records. Check that Departments, Tasks and Approvals are available, then try again.')
}

async function readAll<T>(read: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: DbError | null }>) {
  const rows: T[] = []
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await read(from, from + pageSize - 1)
    if (error) throw operationsError(error)
    rows.push(...(data ?? []))
    if (!data || data.length < pageSize) return rows
  }
}

function chunks(ids: string[]) {
  const result: string[][] = []
  for (let index = 0; index < ids.length; index += idChunk) result.push(ids.slice(index, index + idChunk))
  return result
}

const taskColumns = 'id,title,department_id,assignee_id,event_id,due_date,status'
const toTask = (row: TaskRow): OperationsTask => ({
  id: row.id, title: row.title, departmentId: row.department_id, assigneeId: row.assignee_id,
  eventId: row.event_id, due: row.due_date ?? '', status: row.status,
})
const toSubmission = (row: SubmissionRow): OperationsSubmission => ({
  id: row.id, taskId: row.task_id, submittedBy: row.submitted_by, at: row.submitted_at, version: row.version,
})

async function pendingFor(organizationId: string, taskIds?: string[]) {
  const read = (ids?: string[]) => readAll<SubmissionRow>((from, to) => {
    let query = supabase.from('organization_task_submissions')
      .select('id,task_id,submitted_by,submitted_at,version')
      .eq('organization_id', organizationId).eq('status', 'Pending')
    if (ids) query = query.in('task_id', ids)
    return query.order('submitted_at').order('id').range(from, to)
  })
  if (!taskIds) return (await read()).map(toSubmission)
  const rows = await Promise.all(chunks(taskIds).map((ids) => read(ids)))
  return rows.flat().map(toSubmission).sort((a, b) => a.at.localeCompare(b.at))
}

// The most recent activity among the given tasks, a fixed number of rows per
// chunk: histories are never read in full.
async function recentActivity(taskIds: string[]) {
  const rows = await Promise.all(chunks(taskIds).map(async (ids) => {
    const { data, error } = await supabase.from('organization_task_activity')
      .select('id,task_id,message,actor_id,created_at').in('task_id', ids)
      .order('created_at', { ascending: false }).order('id').limit(activityLimit)
    if (error) throw operationsError(error)
    return (data ?? []) as ActivityRow[]
  }))
  return rows.flat().sort((a, b) => b.created_at.localeCompare(a.created_at) || a.id.localeCompare(b.id))
    .slice(0, activityLimit)
    .map((row): OperationsActivity => ({
      id: row.id, taskId: row.task_id, message: row.message, actorId: row.actor_id, at: row.created_at,
    }))
}

async function directory(organizationId: string) {
  const result = await listMembers(organizationId)
  if (result.error) throw new Error('Could not load organization staff. Try again.')
  return result.data
}

export async function loadEventOperations(organizationId: string, eventId: string, role: OrgRole): Promise<EventOperations> {
  if (!uuid.test(organizationId) || !uuid.test(eventId)) throw new OperationsAccessError('This event’s operations are unavailable.')
  const rosterVisible = canManageDepartments(role)
  const [assignments, taskRows, members, team] = await Promise.all([
    readAll<{ department_id: string }>((from, to) => supabase.from('organization_department_events')
      .select('department_id').eq('organization_id', organizationId).eq('event_id', eventId)
      .order('department_id').range(from, to)),
    readAll<TaskRow>((from, to) => supabase.from('organization_tasks').select(taskColumns)
      .eq('organization_id', organizationId).eq('event_id', eventId)
      .order('due_date', { ascending: true, nullsFirst: false }).order('id').range(from, to)),
    directory(organizationId),
    supabase.rpc('event_team_list', { target_event_id: eventId }),
  ])
  if (team.error) throw operationsError(team.error)
  const departmentIds = assignments.map((row) => row.department_id)
  const taskIds = taskRows.map((row) => row.id)
  const [departments, roster, pending, activity] = await Promise.all([
    departmentIds.length ? readAll<{ id: string; name: string; archived_at: string | null }>((from, to) =>
      supabase.from('organization_departments').select('id,name,archived_at')
        .eq('organization_id', organizationId).in('id', departmentIds).order('name').order('id').range(from, to)) : [],
    rosterVisible && departmentIds.length ? readAll<{ department_id: string; user_id: string; responsibility: string; is_lead: boolean }>((from, to) =>
      supabase.from('organization_department_members').select('department_id,user_id,responsibility,is_lead')
        .eq('organization_id', organizationId).in('department_id', departmentIds)
        .order('department_id').order('user_id').range(from, to)) : [],
    taskIds.length ? pendingFor(organizationId, taskIds) : [],
    taskIds.length ? recentActivity(taskIds) : [],
  ])
  const staff = ((team.data ?? []) as { user_id: string; full_name: string; job_title: string }[])
  const people: Record<string, string> = {}
  for (const member of members) people[member.user_id] = member.full_name || 'Organization member'
  for (const person of staff) people[person.user_id] ??= person.full_name || 'Event staff member'
  return {
    organizationId, eventId, rosterVisible, people,
    departments: departments.map((row) => ({
      id: row.id, name: row.name, archived: !!row.archived_at,
      roster: rosterVisible ? roster.filter((member) => member.department_id === row.id).map((member) => ({
        personId: member.user_id, responsibility: member.responsibility, lead: member.is_lead,
      })) : null,
    })),
    eventStaff: staff.map((person) => ({
      personId: person.user_id, name: person.full_name || 'Event staff member', jobTitle: person.job_title,
    })),
    tasks: taskRows.map(toTask),
    pending, activity,
  }
}

export async function loadOperationsOverview(organizationId: string, role: OrgRole, includeActivity = true): Promise<OperationsOverview> {
  if (!uuid.test(organizationId)) throw new OperationsAccessError('The selected organization is unavailable.')
  const scope = eventListScope(role)
  const [departments, taskRows, pending, members, events] = await Promise.all([
    readAll<{ id: string; name: string; archived_at: string | null }>((from, to) => supabase.from('organization_departments')
      .select('id,name,archived_at').eq('organization_id', organizationId).order('name').order('id').range(from, to)),
    readAll<TaskRow>((from, to) => supabase.from('organization_tasks').select(taskColumns)
      .eq('organization_id', organizationId)
      .order('due_date', { ascending: true, nullsFirst: false }).order('id').range(from, to)),
    pendingFor(organizationId),
    directory(organizationId),
    listOrganizationEvents(organizationId, scope),
  ])
  if (events.error) throw new Error('Could not load events. Try again.')
  const people: Record<string, string> = {}
  for (const member of members) people[member.user_id] = member.full_name || 'Organization member'
  return {
    organizationId, scope, people, pending,
    departments: departments.map((row) => ({ id: row.id, name: row.name, archived: !!row.archived_at })),
    staffCount: members.length,
    events: events.data.map((event) => ({ id: event.id, name: event.name, lifecycle: eventLifecycle(event) })),
    tasks: taskRows.map(toTask),
    activity: includeActivity && taskRows.length ? await recentActivity(taskRows.map((row) => row.id)) : [],
  }
}
