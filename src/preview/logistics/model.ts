import type { Workspace } from '../operationsModel'
import { orderedQuantity } from '../procurement/model'

export const resourceCategories = ['Equipment', 'Furniture', 'Audiovisual', 'Branding', 'Other'] as const
export const conditions = ['Good', 'Limited', 'Maintenance'] as const
export const transportStatuses = ['Scheduled', 'In transit', 'Arrived'] as const
export const severities = ['Routine', 'Urgent'] as const
export type TransportStatus = typeof transportStatuses[number]

export interface Resource {
  id: string
  name: string
  category: typeof resourceCategories[number]
  condition: typeof conditions[number]
  quantity: number
  usable: number
  location: string
  details: string
}
interface Dates { start: string; end: string }
export interface Allocation extends Dates {
  id: string
  resourceId: string
  eventId: string
  departmentId: string
  quantity: number
  ready: boolean
}
export interface Hall {
  id: string
  name: string
  capacity: number
  facilities: string[]
  requirements: string[]
}
export interface Venue {
  id: string
  name: string
  location: string
  description: string
  halls: Hall[]
}
export interface Booking extends Dates {
  id: string
  hallId: string
  eventId: string
  attendees: number
  checked: number[]
}
export interface Transport extends Dates {
  id: string
  title: string
  eventId: string
  vehicle: string
  driverId: string
  pickup: string
  destination: string
  status: TransportStatus
}
export interface SetupStep {
  id: string
  eventId: string
  title: string
  at: string
  personId: string
  departmentId: string
  done: boolean
}
export interface Incident {
  id: string
  eventId: string
  title: string
  notes: string
  severity: typeof severities[number]
  personId: string
  reportedBy: string
  reportedAt: string
  resolution?: string
  resolvedBy?: string
}
export interface LogisticsState {
  resources: Resource[]
  allocations: Allocation[]
  venues: Venue[]
  bookings: Booking[]
  vehicles: string[]
  transport: Transport[]
  setup: SetupStep[]
  incidents: Incident[]
  taskIds: string[]
}

export type LogisticsAction =
  | { type: 'resource'; row: Resource }
  | { type: 'allocation'; row: Allocation }
  | { type: 'allocation-ready' | 'release-allocation'; id: string }
  | { type: 'booking'; row: Booking }
  | { type: 'venue-check'; id: string; check: number }
  | { type: 'transport'; row: Transport }
  | { type: 'transport-status'; id: string; status: TransportStatus }
  | { type: 'setup'; row: SetupStep }
  | { type: 'setup-check'; id: string }
  | { type: 'incident'; row: Incident }
  | { type: 'resolve'; id: string; resolution: string }

const overlaps = (a: Dates, b: Dates) => a.start <= b.end && b.start <= a.end
const overlapsTime = (a: Dates, b: Dates) => a.start < b.end && b.start < a.end
export const whole = (value: number) => Number.isInteger(value) && value >= 0 && value <= 1_000_000
const validDates = ({ start, end }: Dates) => !!start && !!end && start <= end

export function peakAllocated(rows: Allocation[], range?: Dates) {
  const included = range ? rows.filter((row) => overlaps(row, range)) : rows
  // Usage can increase only when an allocation starts. Also check the first
  // day of the requested window for reservations already in progress.
  const points = included.map((row) => range && row.start < range.start ? range.start : row.start)
  return points.reduce((peak, date) => Math.max(peak, included.reduce((quantity, row) =>
    quantity + (row.start <= date && date <= row.end ? row.quantity : 0), 0)), 0)
}

export function availableStock(state: LogisticsState, resource: Resource, dates: Dates, exclude = '') {
  return resource.usable - peakAllocated(state.allocations.filter((row) => row.resourceId === resource.id && row.id !== exclude), dates)
}

export function hallInfo(state: LogisticsState, id: string) {
  for (const venue of state.venues) {
    const hall = venue.halls.find((item) => item.id === id)
    if (hall) return { venue, hall }
  }
}

export function venueReady(state: LogisticsState, booking: Booking) {
  return booking.checked.length === hallInfo(state, booking.hallId)?.hall.requirements.length
}

export function validateResource(state: LogisticsState, row: Resource) {
  if (!row.name.trim() || !row.location.trim() || !whole(row.quantity) || !row.quantity
    || !whole(row.usable) || row.usable > row.quantity || (row.condition === 'Maintenance' && row.usable > 0)) {
    return 'Enter valid stock counts. Items in maintenance have zero serviceable units.'
  }
  if (peakAllocated(state.allocations.filter((item) => item.resourceId === row.id)) > row.usable) {
    return 'Serviceable stock cannot be lower than the units already reserved on the same dates.'
  }
  return ''
}

export function validateAllocation(data: Workspace, row: Allocation) {
  const state = data.logistics
  const resource = state.resources.find((item) => item.id === row.resourceId)
  if (!resource || !data.events.some((event) => event.id === row.eventId) || !data.departments.some((item) => item.id === row.departmentId)) {
    return 'Select a resource, event and department.'
  }
  if (!validDates(row)) return 'Use an end date on or after the start date.'
  if (!whole(row.quantity) || !row.quantity) return 'Enter a positive whole quantity.'
  const remaining = availableStock(state, resource, row, row.id)
  if (row.quantity > remaining) return 'Only ' + remaining + ' units are available across these dates.'
  return ''
}

export function validateBooking(data: Workspace, row: Booking) {
  const info = hallInfo(data.logistics, row.hallId)
  if (!info || !data.events.some((event) => event.id === row.eventId)) return 'Select a hall and an event.'
  if (!validDates(row)) return 'Use an end date on or after the start date.'
  if (!whole(row.attendees) || !row.attendees || row.attendees > info.hall.capacity) return 'Attendance must fit the hall capacity of ' + info.hall.capacity + '.'
  if (data.logistics.bookings.some((item) => item.id !== row.id && item.hallId === row.hallId && overlaps(item, row))) {
    return 'This hall is already booked for overlapping dates.'
  }
  return ''
}

export function validateTransport(data: Workspace, row: Transport) {
  if (!row.title.trim() || !row.pickup.trim() || !row.destination.trim()
    || !data.events.some((event) => event.id === row.eventId) || !data.people.some((person) => person.id === row.driverId)
    || !data.logistics.vehicles.includes(row.vehicle)) return 'Enter the trip, vehicle, driver, pickup and destination.'
  if (!row.start || !row.end || row.start >= row.end) return 'Arrival must be after pickup.'
  if (data.logistics.transport.some((item) => item.id !== row.id && (item.vehicle === row.vehicle || item.driverId === row.driverId)
    && overlapsTime(item, row))) return 'The vehicle or driver already has a trip during this time.'
  return ''
}

function upsert<T extends { id: string }>(rows: T[], row: T) {
  return rows.some((item) => item.id === row.id) ? rows.map((item) => item.id === row.id ? row : item) : [...rows, row]
}

export function changeLogistics(data: Workspace, action: LogisticsAction): LogisticsState {
  const state = data.logistics
  switch (action.type) {
    case 'resource':
      return validateResource(state, action.row) ? state : { ...state, resources: upsert(state.resources, action.row) }
    case 'allocation':
      return validateAllocation(data, action.row) ? state : { ...state, allocations: upsert(state.allocations, action.row) }
    case 'allocation-ready':
      return { ...state, allocations: state.allocations.map((row) => row.id === action.id ? { ...row, ready: !row.ready } : row) }
    case 'release-allocation':
      return { ...state, allocations: state.allocations.filter((row) => row.id !== action.id) }
    case 'booking':
      return validateBooking(data, action.row) ? state : { ...state, bookings: upsert(state.bookings, action.row) }
    case 'venue-check':
      return { ...state, bookings: state.bookings.map((row) => {
        const info = hallInfo(state, row.hallId)
        if (row.id !== action.id || !info?.hall.requirements[action.check]) return row
        const checked = row.checked.includes(action.check) ? row.checked.filter((item) => item !== action.check) : [...row.checked, action.check]
        return { ...row, checked }
      }) }
    case 'transport':
      return validateTransport(data, action.row) ? state : { ...state, transport: upsert(state.transport, action.row) }
    case 'transport-status':
      return { ...state, transport: state.transport.map((row) => row.id === action.id &&
        transportStatuses.indexOf(action.status) === transportStatuses.indexOf(row.status) + 1 ? { ...row, status: action.status } : row) }
    case 'setup': {
      const row = action.row
      if (!row.title.trim() || !row.at || !data.events.some((event) => event.id === row.eventId)
        || !data.people.some((person) => person.id === row.personId) || !data.departments.some((department) => department.id === row.departmentId)) return state
      return { ...state, setup: upsert(state.setup, row) }
    }
    case 'setup-check':
      return { ...state, setup: state.setup.map((row) => row.id === action.id ? { ...row, done: !row.done } : row) }
    case 'incident': {
      const row = action.row
      if (!row.title.trim() || !row.notes.trim() || !data.events.some((event) => event.id === row.eventId)
        || !data.people.some((person) => person.id === row.personId)) return state
      return { ...state, incidents: upsert(state.incidents, row) }
    }
    case 'resolve':
      if (!action.resolution.trim()) return state
      return { ...state, incidents: state.incidents.map((row) => row.id === action.id && !row.resolution
        ? { ...row, resolution: action.resolution.trim(), resolvedBy: data.personId } : row) }
  }
}

export function readiness(data: Workspace, eventId: string) {
  const state = data.logistics
  const bookings = state.bookings.filter((row) => row.eventId === eventId)
  const allocations = state.allocations.filter((row) => row.eventId === eventId)
  const transport = state.transport.filter((row) => row.eventId === eventId)
  const setup = state.setup.filter((row) => row.eventId === eventId)
  const tasks = data.tasks.filter((row) => row.eventId === eventId && state.taskIds.includes(row.id))
  const orders = data.procurement.orders.filter((row) => row.eventId === eventId)
  const openIncidents = state.incidents.filter((row) => row.eventId === eventId && !row.resolution)
  const checks = [
    { label: 'Venue setup', done: bookings.filter((row) => venueReady(state, row)).length, total: Math.max(1, bookings.length) },
    { label: 'Resource staging', done: allocations.filter((row) => row.ready).length, total: allocations.length },
    { label: 'Transport arrivals', done: transport.filter((row) => row.status === 'Arrived').length, total: transport.length },
    { label: 'Setup checks', done: setup.filter((row) => row.done).length, total: setup.length },
    { label: 'Linked tasks', done: tasks.filter((row) => row.status === 'Completed').length, total: tasks.length },
    { label: 'Supplier deliveries', done: orders.filter((row) => orderedQuantity(row) === row.quantity).length, total: orders.length },
    { label: 'Open incidents', done: 0, total: openIncidents.length },
  ].filter((row) => row.total)
  const total = checks.reduce((count, row) => count + row.total, 0)
  const done = checks.reduce((count, row) => count + row.done, 0)
  return { checks, outstanding: total - done, percent: Math.round(100 * done / total) }
}
