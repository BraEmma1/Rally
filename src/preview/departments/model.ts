export type DepartmentStatus = 'active' | 'archived'

export interface DepartmentMember {
  personId: string
  responsibility: string
}

export interface DepartmentLead {
  personId: string
}

export interface DepartmentEventAssignment {
  eventId: string
}

export interface Department {
  id: string
  organizationId: string
  name: string
  description: string
  responsibilities: string
  status: DepartmentStatus
  members: DepartmentMember[]
  lead: DepartmentLead | null
  events: DepartmentEventAssignment[]
}

export interface PreviewPerson {
  id: string
  name: string
  role: 'Owner' | 'Admin' | 'Manager'
}

export interface PreviewEvent {
  id: string
  name: string
  date: string
  status: 'Upcoming' | 'Live' | 'Completed' | 'Archived' | 'Draft'
}

export interface DepartmentWorkspace {
  organizationId: string
  departments: Department[]
  people: PreviewPerson[]
  events: PreviewEvent[]
}

export type DepartmentFields = Pick<Department, 'name' | 'description' | 'responsibilities'>
export type DepartmentFilter = 'all' | DepartmentStatus

export type DepartmentChange =
  | { type: 'save'; id: string; fields: DepartmentFields; create?: boolean }
  | { type: 'status'; id: string; status: DepartmentStatus }
  | { type: 'add-members'; id: string; personIds: string[]; responsibility: string }
  | { type: 'responsibility'; id: string; personId: string; responsibility: string }
  | { type: 'remove-member'; id: string; personId: string }
  | { type: 'lead'; id: string; personId: string | null }
  | { type: 'add-events'; id: string; eventIds: string[] }
  | { type: 'remove-event'; id: string; eventId: string }

const normalize = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase()

export function validateDepartmentName(departments: Department[], name: string, id: string): string | null {
  if (!normalize(name)) return 'Enter a department name.'
  if (name.trim().length > 120) return 'Use 120 characters or fewer for the department name.'
  if (departments.some((row) => row.id !== id && normalize(row.name) === normalize(name))) {
    return 'A department with this name already exists.'
  }
  return null
}

export function visibleDepartments(departments: Department[], query: string, filter: DepartmentFilter) {
  const term = normalize(query)
  return departments.filter((row) =>
    (filter === 'all' || row.status === filter) &&
    (!term || normalize(row.name + ' ' + row.description).includes(term))
  )
}

export function departmentTotals(departments: Department[]) {
  return {
    total: departments.length,
    active: departments.filter((row) => row.status === 'active').length,
    members: new Set(departments.flatMap((row) => row.members.map((member) => member.personId))).size,
  }
}

export function changeDepartments(workspace: DepartmentWorkspace, change: DepartmentChange): DepartmentWorkspace {
  const current = workspace.departments.find((row) => row.id === change.id)
  if (change.type === 'save') {
    if (current?.status === 'archived' || validateDepartmentName(workspace.departments, change.fields.name, change.id)) return workspace
    const fields = {
      name: change.fields.name.trim().replace(/\s+/g, ' '),
      description: change.fields.description.trim(),
      responsibilities: change.fields.responsibilities.trim(),
    }
    const departments = current
      ? workspace.departments.map((row) => row.id === change.id ? { ...row, ...fields } : row)
      : [...workspace.departments, {
          id: change.id, organizationId: workspace.organizationId, ...fields,
          status: 'active' as const, members: [], lead: null, events: [],
        }]
    return { ...workspace, departments }
  }

  if (!current || (current.status === 'archived' && change.type !== 'status')) return workspace
  let next: Department
  switch (change.type) {
    case 'status':
      next = { ...current, status: change.status }
      break
    case 'add-members': {
      const available = workspace.people.filter((person) =>
        change.personIds.includes(person.id) && !current.members.some((member) => member.personId === person.id)
      )
      next = {
        ...current,
        members: [...current.members, ...available.map((person) => ({
          personId: person.id, responsibility: change.responsibility.trim(),
        }))],
      }
      break
    }
    case 'responsibility':
      next = { ...current, members: current.members.map((row) => row.personId === change.personId
        ? { ...row, responsibility: change.responsibility.trim() } : row) }
      break
    case 'remove-member':
      next = {
        ...current,
        members: current.members.filter((member) => member.personId !== change.personId),
        lead: current.lead?.personId === change.personId ? null : current.lead,
      }
      break
    case 'lead':
      if (change.personId && !current.members.some((member) => member.personId === change.personId)) return workspace
      next = { ...current, lead: change.personId ? { personId: change.personId } : null }
      break
    case 'add-events': {
      const eligible = workspace.events.filter((event) => event.status !== 'Archived' &&
        change.eventIds.includes(event.id) && !current.events.some((assignment) => assignment.eventId === event.id)
      )
      next = { ...current, events: [...current.events, ...eligible.map((event) => ({ eventId: event.id }))] }
      break
    }
    case 'remove-event':
      next = { ...current, events: current.events.filter((assignment) => assignment.eventId !== change.eventId) }
      break
  }
  return { ...workspace, departments: workspace.departments.map((row) => row.id === current.id ? next : row) }
}
