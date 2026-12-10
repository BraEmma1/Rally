import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { LoadingState } from '@/components/ui/States'
import { departmentsPath, financePath, procurementLink } from '@/lib/departmentPreview'
import {
  changeProcurement, creationActions, loadProcurement, ProcurementAccessError, procurementIdTaken, ProcurementUnconfirmedError,
  procurementWriteApplied, type ProcurementAction, type ProcurementRequest, type ProcurementWorkspace, type PurchaseOrder,
} from '@/lib/procurement'
import type { ProcurementRequestStatus } from '@/lib/procurementModel'
import { orderStage } from '@/lib/procurementModel'
import type { OrgRole } from '@/lib/supabase'
import { linkStyle } from '@/preview/operationsUI'

export type Loaded =
  | { status: 'loading' }
  | { status: 'ready'; data: ProcurementWorkspace }
  | { status: 'denied'; message: string }
  | { status: 'error'; message: string }

export type Operate = (action: ProcurementAction, payload: Record<string, unknown>) => Promise<{ id: string } | { error: string }>

const isCreation = (action: ProcurementAction) => (creationActions as readonly string[]).includes(action)

// Loads one person's view of one organization's procurement. A result for another
// key (organization, role or person) is dropped, never shown. After a write the
// workspace reloads from the database, so every figure reflects stored records.
// When a write's outcome is unknown (the connection failed before the answer), the
// workspace reloads and checks whether it took effect; a retry is always safe,
// because creations keep their id and every other change is versioned or one-way.
// The write lock and the pending state are held until that check has finished, so
// no other procurement change can start while an outcome is still being established.
export function useProcurementWorkspace(organizationId: string, role: OrgRole, personId: string) {
  const key = [organizationId, role, personId].join(':')
  const [state, setState] = useState<{ key: string; value: Loaded }>({ key, value: { status: 'loading' } })
  const [attempt, setAttempt] = useState(0)
  const [pending, setPending] = useState(false)
  const current = useRef(key)
  const writing = useRef(false)
  current.current = key

  const read = useCallback(() => loadProcurement(organizationId, role, personId).then(
    (data): Loaded => ({ status: 'ready', data }),
    (error: unknown): Loaded => {
      const message = error instanceof Error ? error.message : 'Could not load procurement records.'
      return error instanceof ProcurementAccessError ? { status: 'denied', message } : { status: 'error', message }
    },
  ), [organizationId, role, personId])

  useEffect(() => {
    let active = true
    setState({ key, value: { status: 'loading' } })
    read().then((value) => { if (active) setState({ key, value }) })
    return () => { active = false }
  }, [key, attempt, read])

  const operate: Operate = async (action, payload) => {
    if (writing.current) return { error: 'Another procurement change is still saving.' }
    writing.current = true
    setPending(true)
    const started = key
    try {
      const id = await changeProcurement(organizationId, action, payload)
      const value = await read()
      if (current.current === started) setState({ key: started, value })
      return { id }
    } catch (error) {
      // Awaited inside the try, so the finally below releases the lock only afterwards.
      if (error instanceof ProcurementUnconfirmedError) return await reconcile(started, action, payload)
      return { error: error instanceof Error ? error.message : 'Could not save the procurement record.' }
    } finally {
      writing.current = false
      setPending(false)
    }
  }

  async function reconcile(started: string, action: ProcurementAction, payload: Record<string, unknown>) {
    const value = await read()
    if (value.status !== 'ready') {
      return { error: 'The connection failed before the result arrived, and the latest records could not be loaded. '
        + 'Check your connection and try again: the change cannot be recorded twice.' }
    }
    if (current.current === started) setState({ key: started, value })
    if (procurementWriteApplied(value.data, action, payload)) return { id: String(payload.id ?? '') }
    if (procurementIdTaken(value.data, action, payload)) {
      return { error: 'The connection failed before the result arrived. A record was already saved from this form with different '
        + 'details, so these details were not saved. Close the form and check the latest records.' }
    }
    if (isCreation(action)) {
      return { error: 'The connection failed before the result arrived, and the change is not in the latest records. '
        + 'Try again: it cannot be recorded twice.' }
    }
    return { error: 'The connection failed before the result arrived. The latest records are shown: '
      + 'check whether the change was saved before trying again.' }
  }

  const value: Loaded = state.key === key ? state.value : { status: 'loading' }
  return { state: value, pending, operate, retry: () => setAttempt((count) => count + 1) }
}

export function LoadedProcurement({ state, retry, children }: {
  state: Loaded; retry: () => void; children: (data: ProcurementWorkspace) => ReactNode
}) {
  if (state.status === 'loading') return <LoadingState message="Loading procurement…" />
  if (state.status === 'denied') return <p role="status" className="rounded-lg border border-gray-200 bg-white p-4 text-sm text-gray-700">{state.message}</p>
  if (state.status === 'error') return <div role="alert" className="space-y-3 rounded-lg border border-error-200 bg-error-50 p-4 text-sm text-error-800">
    <p>{state.message}</p>
    <Button variant="secondary" onClick={retry}>Retry</Button>
  </div>
  return <>{children(state.data)}</>
}

export interface SectionProps {
  data: ProcurementWorkspace
  eventId: string
  params: URLSearchParams
  operate: Operate
  pending: boolean
}

export const eventProcurementLink = (id: string) => '/organizer/events/' + encodeURIComponent(id) + '?tab=procurement'
export const financeLink = (section = '', eventId = '') =>
  financePath + (section ? '/' + section : '') + (eventId ? '?event=' + encodeURIComponent(eventId) : '')
export { procurementLink }

export const eventName = (data: ProcurementWorkspace, id: string) => data.events.find((event) => event.id === id)?.name ?? 'Event unavailable'
export const departmentName = (data: ProcurementWorkspace, id: string | null) =>
  id ? data.departments.find((department) => department.id === id)?.name ?? 'Department unavailable' : 'No department'
export const supplierName = (data: ProcurementWorkspace, id: string | null) =>
  id ? data.suppliers.find((supplier) => supplier.id === id)?.name ?? 'Supplier unavailable' : 'No supplier'
export const personName = (data: ProcurementWorkspace, id: string | null) =>
  id ? data.people[id] ?? 'Former staff member' : 'Unknown'
export const writableEvents = (data: ProcurementWorkspace) => data.events.filter((event) => !event.archived)
export const isArchived = (data: ProcurementWorkspace, eventId: string) => data.events.find((event) => event.id === eventId)?.archived ?? false
export const shortDate = (value: string | null) => value ? value.slice(0, 10) : ''

// Departments a request may name: active ones assigned to the event (owners and
// administrators may name any active department), plus the current one.
export function departmentChoices(data: ProcurementWorkspace, eventId: string, current: string | null = null) {
  return data.departments.filter((department) => (!department.archived || department.id === current)
    && (data.canManage || (eventId && data.departmentEvents[department.id]?.includes(eventId))))
}

export function EventLink({ data, id }: { data: ProcurementWorkspace; id: string }) {
  const event = data.events.find((item) => item.id === id)
  if (!event) return <span>Event unavailable</span>
  return <span className="inline-flex flex-wrap items-center gap-1">
    <Link className={linkStyle} to={eventProcurementLink(id)}>{event.name}</Link>
    {event.archived && <Badge variant="gray">Archived</Badge>}
  </span>
}

export function DepartmentLink({ data, id }: { data: ProcurementWorkspace; id: string | null }) {
  if (!id) return <span className="text-gray-600">No department</span>
  const department = data.departments.find((item) => item.id === id)
  if (!department) return <span>Department unavailable</span>
  return <Link className={linkStyle} to={departmentsPath + '/' + encodeURIComponent(id)}>{department.name}</Link>
}

export function SupplierLink({ data, id }: { data: ProcurementWorkspace; id: string | null }) {
  const supplier = data.suppliers.find((row) => row.id === id)
  if (!supplier) return <span>{supplierName(data, id)}</span>
  return <span className="inline-flex flex-wrap items-center gap-1">
    <Link className={linkStyle} to={procurementLink('vendors', '', { supplier: supplier.id })}>{supplier.name}</Link>
    {!supplier.active && <Badge variant="gray">Inactive</Badge>}
  </span>
}

export function RequestLink({ data, request, eventId = '' }: { data: ProcurementWorkspace; request: ProcurementRequest; eventId?: string }) {
  return <Link className={linkStyle} to={procurementLink('requests', eventId, { request: request.id })}
    aria-label={'Open request ' + request.title + (data.canManage ? '' : ' (yours)')}>{request.title}</Link>
}

export function OrderLink({ order, section = 'orders', eventId = '' }: { order: PurchaseOrder; section?: string; eventId?: string }) {
  return <Link className={linkStyle} to={procurementLink(section, eventId, { order: order.id })}>{order.number} · {order.title}</Link>
}

const requestVariants: Record<ProcurementRequestStatus, 'warning' | 'primary' | 'error' | 'success' | 'gray'> = {
  Pending: 'warning', Approved: 'primary', Rejected: 'error', Ordered: 'success', Cancelled: 'gray',
}
const requestLabels: Record<ProcurementRequestStatus, string> = {
  Pending: 'Pending approval', Approved: 'Approved · awaiting order', Rejected: 'Rejected', Ordered: 'Ordered', Cancelled: 'Cancelled',
}
export function RequestStatusBadge({ status }: { status: ProcurementRequestStatus }) {
  return <Badge variant={requestVariants[status]}>{requestLabels[status]}</Badge>
}

export function OrderStatusBadge({ order }: { order: PurchaseOrder }) {
  const stage = orderStage(order)
  return <Badge variant={order.status === 'Closed' ? 'success' : order.status === 'Cancelled' ? 'gray' : 'primary'}>{stage}</Badge>
}

export function ManagerOnly({ children }: { children?: ReactNode }) {
  return <div role="status" className="space-y-2 rounded-lg border border-gray-200 bg-white p-4 text-sm text-gray-700">
    <p>{children ?? 'Suppliers, quotations, purchase orders, deliveries and supplier payments are available to organization owners and administrators.'}</p>
    <p>You can submit and track your own <Link className={linkStyle} to={procurementLink('requests')}>procurement requests</Link> for events you manage.</p>
  </div>
}

export function ReadOnlyNote() {
  return <p role="note" className="rounded-lg border border-gray-200 bg-gray-50 p-3 text-sm text-gray-700">
    This event is archived. Its procurement is read-only.
  </p>
}
