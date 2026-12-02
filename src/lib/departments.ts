import { eventListScope } from './eventAccess'
import { eventLifecycle, listOrganizationEvents } from './events'
import { listMembers } from './organizer'
import { supabase, type OrgRole } from './supabase'
import type { DepartmentChange, DepartmentWorkspace, PreviewEvent, PreviewPerson } from '@/preview/departments/model'

type DatabaseDepartment = {
  id: string
  organization_id: string
  name: string
  description: string
  responsibilities: string
  archived_at: string | null
}
type DatabaseMember = { department_id: string; user_id: string; responsibility: string; is_lead: boolean }
type DatabaseAssignment = { department_id: string; event_id: string }

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const memberRoles: Record<OrgRole, PreviewPerson['role']> = { owner: 'Owner', admin: 'Admin', manager: 'Manager' }
const lifecycleLabels: Record<ReturnType<typeof eventLifecycle>, PreviewEvent['status']> = {
  archived: 'Archived', completed: 'Completed', live: 'Live', published: 'Upcoming', draft: 'Draft',
}

export function canManageDepartments(role: OrgRole) {
  return role === 'owner' || role === 'admin'
}

export class DepartmentAccessError extends Error {}

function databaseError(error: { code?: string; message: string }, fallback: string) {
  if (error.code === '42501') return new DepartmentAccessError('You do not have permission for this department operation.')
  if (error.code === '23505' && error.message.includes('organization_departments_org_name_unique')) {
    return new Error('A department with this name already exists.')
  }
  if (error.code === '23503') return new Error('A selected member or event no longer belongs to this organization.')
  if (error.code === 'P0002' || error.code === '23514' || error.code === '55000') return new Error(error.message)
  return new Error(fallback)
}

async function allRows<T>(read: (from: number, to: number) => PromiseLike<{
  data: T[] | null
  error: { code?: string; message: string } | null
}>) {
  const rows: T[] = []
  const size = 500
  for (let from = 0; ; from += size) {
    const { data, error } = await read(from, from + size - 1)
    if (error) throw databaseError(error, 'Could not load departments. Try again or check that the migration is available.')
    rows.push(...(data ?? []))
    if (!data || data.length < size) return rows
  }
}

export async function loadDepartmentRecords(organizationId: string, role: OrgRole, personId?: string): Promise<DepartmentWorkspace['departments']> {
  if (!uuid.test(organizationId) || (personId && !uuid.test(personId))) {
    throw new DepartmentAccessError('The selected organization or member is unavailable.')
  }
  const [departments, members, assignments] = await Promise.all([
    allRows<DatabaseDepartment>((from, to) => supabase.from('organization_departments')
      .select('id,organization_id,name,description,responsibilities,archived_at').eq('organization_id', organizationId).order('id').range(from, to)),
    canManageDepartments(role) ? allRows<DatabaseMember>((from, to) => {
      let query = supabase.from('organization_department_members')
        .select('department_id,user_id,responsibility,is_lead').eq('organization_id', organizationId)
      if (personId) query = query.eq('user_id', personId)
      return query.order('department_id').order('user_id').range(from, to)
    }) : [],
    allRows<DatabaseAssignment>((from, to) => supabase.from('organization_department_events')
      .select('department_id,event_id').eq('organization_id', organizationId).order('department_id').order('event_id').range(from, to)),
  ])
  return departments.map((department) => {
      const roster = members.filter((member) => member.department_id === department.id)
      const lead = roster.find((member) => member.is_lead)
      return {
        id: department.id, organizationId: department.organization_id, name: department.name,
        description: department.description, responsibilities: department.responsibilities,
        status: department.archived_at ? 'archived' : 'active',
        lead: lead ? { personId: lead.user_id } : null,
        members: roster.map((member) => ({ personId: member.user_id, responsibility: member.responsibility })),
        events: assignments.filter((assignment) => assignment.department_id === department.id)
          .map((assignment) => ({ eventId: assignment.event_id })),
      }
    })
}

export async function loadDepartmentWorkspace(organizationId: string, role: OrgRole): Promise<DepartmentWorkspace> {
  if (!uuid.test(organizationId)) throw new DepartmentAccessError('The selected organization is unavailable.')
  const manages = canManageDepartments(role)
  const [departments, peopleResult, eventsResult] = await Promise.all([
    loadDepartmentRecords(organizationId, role),
    manages ? listMembers(organizationId) : { data: [], error: null },
    listOrganizationEvents(organizationId, eventListScope(role)),
  ])
  if (peopleResult.error || eventsResult.error) throw new Error(peopleResult.error ?? eventsResult.error ?? 'Could not load departments.')
  if (!manages && !eventsResult.data.length) {
    throw new DepartmentAccessError('You can view departments linked to events you manage. No events are assigned to you in this organization.')
  }
  return {
    organizationId,
    departments,
    people: peopleResult.data.map((person) => ({
      id: person.user_id, name: person.full_name || 'Organization member', role: memberRoles[person.role],
    })),
    events: eventsResult.data.map((event) => ({
      id: event.id, name: event.name, date: event.start_date ?? '', status: lifecycleLabels[eventLifecycle(event)],
    })),
  }
}

export async function writeDepartment(organizationId: string, change: DepartmentChange) {
  let action: string = change.type
  let payload: Record<string, unknown> = {}
  const ids = [organizationId, change.id]
  switch (change.type) {
    case 'save':
      action = change.create ? 'create' : 'edit'
      payload = { ...change.fields }
      break
    case 'status':
      action = change.status === 'archived' ? 'archive' : 'restore'
      break
    case 'add-members':
      ids.push(...change.personIds)
      payload = { personIds: change.personIds, responsibility: change.responsibility }
      break
    case 'remove-member':
    case 'lead':
    case 'responsibility':
      if (change.personId !== null) ids.push(change.personId)
      payload = { personId: change.personId }
      if (change.type === 'responsibility') payload.responsibility = change.responsibility
      break
    case 'add-events':
      ids.push(...change.eventIds)
      payload = { eventIds: change.eventIds }
      break
    case 'remove-event':
      ids.push(change.eventId)
      payload = { eventId: change.eventId }
      break
  }
  if (!ids.every((id) => uuid.test(id))) throw new Error('Choose records from the current organization.')
  const { error } = await supabase.rpc('change_organization_department', {
    p_organization_id: organizationId, p_department_id: change.id, p_action: action, p_payload: payload,
  })
  if (error) throw databaseError(error, 'Could not save the department change. Try again.')
}
