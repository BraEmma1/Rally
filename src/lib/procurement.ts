import { eventListScope } from './eventAccess'
import { eventLifecycle, listOrganizationEvents, type EventLifecycle } from './events'
import type { FinanceCategory } from './financeMetrics'
import { listMembers } from './organizer'
import type { ProcurementRequestStatus, ProcurementService, PurchaseOrderStatus } from './procurementModel'
import { supabase, type OrgRole } from './supabase'

// B07 live Procurement. Records come from get_procurement_snapshot(), one SECURITY
// INVOKER read in a single database snapshot, so the caller's RLS decides every row
// and a delivery, payment or void committing mid-read is never half-seen:
// - owners and admins read suppliers, requests, quotations, decisions, orders,
//   deliveries, payments and history;
// - everyone else (event managers) reads only their own requests and their history:
//   no supplier, pricing or financial records.
// Every write is one call to change_procurement(); the database derives the actor
// from the session and decides authority. Creations carry a client-chosen id that
// stays the same across retries, and the database treats a resent creation as the
// original, so a retry after a lost response never records anything twice.

export interface ProcurementEvent { id: string; name: string; lifecycle: EventLifecycle; archived: boolean }
export interface ProcurementDepartment { id: string; name: string; archived: boolean }
export interface Voided { at: string; by: string; reason: string }

export interface ProcurementSupplier {
  id: string
  name: string
  category: ProcurementService
  location: string
  contactName: string
  email: string | null
  phone: string | null
  active: boolean
  deactivated: Voided | null
  version: number
  createdBy: string
}
export interface ProcurementRequest {
  id: string
  eventId: string
  departmentId: string
  title: string
  category: ProcurementService
  quantity: number
  estimatedCost: number
  requiredOn: string
  instructions: string | null
  status: ProcurementRequestStatus
  selectedQuoteId: string | null
  currentDecisionId: string | null
  requestedBy: string
  requestedAt: string
  cancelledBy: string | null
  cancelReason: string | null
  version: number
}
export interface ProcurementQuote {
  id: string
  requestId: string
  supplierId: string
  quantity: number
  total: number
  deliveryOn: string
  terms: string
  recordedBy: string
  version: number
  voided: Voided | null
}
export interface ProcurementDecision {
  id: string
  requestId: string
  decision: 'Approved' | 'Rejected'
  // The exact terms an approval authorized (null for a rejection without a selected quotation).
  quoteId: string | null
  supplierId: string | null
  quantity: number | null
  total: number | null
  comment: string
  decidedBy: string
  decidedAt: string
  superseded: Voided | null
}
export interface PurchaseOrder {
  id: string
  number: string
  requestId: string
  decisionId: string
  quoteId: string
  supplierId: string
  eventId: string
  departmentId: string
  category: ProcurementService
  financeCategory: FinanceCategory
  title: string
  quantity: number
  total: number
  deliveryDue: string
  terms: string
  issuedBy: string
  issuedOn: string
  status: PurchaseOrderStatus
  cancelledBy: string | null
  cancelReason: string | null
  version: number
  // Unvoided deliveries and payments, from the same snapshot.
  delivered: number
  paid: number
}
export interface ProcurementDelivery {
  id: string
  orderId: string
  quantity: number
  deliveredOn: string
  note: string | null
  recordedBy: string
  voided: Voided | null
}
export interface ProcurementPayment {
  id: string
  orderId: string
  amount: number
  paidOn: string
  reference: string | null
  recordedBy: string
  voided: Voided | null
  // The Finance expense this payment is.
  expenseId: string | null
}
export type ProcurementEntity = 'supplier' | 'request' | 'quote' | 'decision' | 'order' | 'delivery' | 'payment'
export interface ProcurementActivity {
  id: string
  eventId: string | null
  entity: ProcurementEntity
  entityId: string
  action: string
  actorId: string
  reason: string | null
  at: string
  before: Record<string, unknown> | null
  after: Record<string, unknown> | null
}

export interface ProcurementWorkspace {
  organizationId: string
  personId: string
  // Owners and administrators manage procurement; event managers submit and track their own requests.
  canManage: boolean
  events: ProcurementEvent[]
  departments: ProcurementDepartment[]
  // department id -> event ids it is assigned to (only links the caller may read).
  departmentEvents: Record<string, string[]>
  people: Record<string, string>
  suppliers: ProcurementSupplier[]
  requests: ProcurementRequest[]
  quotes: ProcurementQuote[]
  decisions: ProcurementDecision[]
  orders: PurchaseOrder[]
  deliveries: ProcurementDelivery[]
  payments: ProcurementPayment[]
  activity: ProcurementActivity[]
}

export class ProcurementAccessError extends Error {}
// The request may or may not have reached the database (a network failure or a
// gateway error with no database answer): the write's outcome is unknown.
export class ProcurementUnconfirmedError extends Error {}

type DbError = { code?: string; message: string }

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const pageSize = 500
export const activityLimit = 300

// A database (SQLSTATE) or PostgREST answer means the transaction did not commit.
// Anything else (no code: the request failed in transit or a gateway answered)
// leaves the outcome unknown.
const definitive = (error: DbError) => /^[0-9A-Z]{5}$/.test(error.code ?? '') || /^PGRST/.test(error.code ?? '')

export function isProcurementManager(role: OrgRole | null | undefined) {
  return role === 'owner' || role === 'admin'
}

function readError(error: DbError) {
  if (error.code === '42501') return new ProcurementAccessError('You do not have permission to view these procurement records.')
  return new Error('Could not load procurement records. Check that Procurement is available, then try again.')
}

export function procurementWriteError(error: DbError) {
  if (!definitive(error)) {
    return new ProcurementUnconfirmedError('The connection failed before the result arrived, so this change may or may not have been saved.')
  }
  if (error.code === '42501') {
    return new ProcurementAccessError(error.message === 'You cannot review your own procurement request.'
      ? error.message : 'You do not have permission for this procurement operation. Your access may have changed; refresh and try again.')
  }
  if (['23514', '55000', '22023', '23505'].includes(error.code ?? '')) return new Error(error.message)
  if (error.code === '23503') return new Error('A selected event, department, supplier or record is no longer available.')
  return new Error('Could not save the procurement record. Try again.')
}

async function readAll<T>(read: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: DbError | null }>) {
  const rows: T[] = []
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await read(from, from + pageSize - 1)
    if (error) throw readError(error)
    rows.push(...(data ?? []))
    if (!data || data.length < pageSize) return rows
  }
}

type VoidColumns = { voided_at: string | null; voided_by: string | null; void_reason: string | null }
type Snapshot = {
  suppliers: {
    id: string; name: string; service_category: ProcurementService; location: string; contact_name: string; email: string | null
    phone: string | null; active: boolean; deactivated_at: string | null; deactivated_by: string | null
    deactivation_reason: string | null; version: number; created_by: string
  }[]
  requests: {
    id: string; event_id: string; department_id: string; title: string; service_category: ProcurementService; quantity: number
    estimated_cost: number; required_on: string; instructions: string | null; status: ProcurementRequestStatus
    selected_quote_id: string | null; current_decision_id: string | null; requested_by: string; requested_at: string
    cancelled_by: string | null; cancel_reason: string | null; version: number
  }[]
  quotes: ({
    id: string; request_id: string; supplier_id: string; quantity: number; total_amount: number; delivery_on: string; terms: string
    recorded_by: string; version: number
  } & VoidColumns)[]
  decisions: {
    id: string; request_id: string; decision: 'Approved' | 'Rejected'; quote_id: string | null; supplier_id: string | null
    quantity: number | null; total_amount: number | null; comment: string; decided_by: string; decided_at: string
    superseded_at: string | null; superseded_by: string | null; supersede_reason: string | null
  }[]
  orders: {
    id: string; number: string; request_id: string; decision_id: string; quote_id: string; supplier_id: string; event_id: string
    department_id: string; service_category: ProcurementService; finance_category: FinanceCategory; title: string; quantity: number
    total_amount: number; delivery_due: string; terms: string; issued_by: string; issued_on: string; status: PurchaseOrderStatus
    cancelled_by: string | null; cancel_reason: string | null; version: number; delivered_quantity: number; paid_amount: number
  }[]
  deliveries: ({ id: string; order_id: string; quantity: number; delivered_on: string; note: string | null; recorded_by: string } & VoidColumns)[]
  payments: ({
    id: string; order_id: string; amount: number; paid_on: string; reference: string | null; recorded_by: string; expense_id: string | null
  } & VoidColumns)[]
  activity: {
    id: string; event_id: string | null; entity: ProcurementEntity; entity_id: string; action: string; actor_id: string
    reason: string | null; created_at: string; before: Record<string, unknown> | null; after: Record<string, unknown> | null
  }[]
}

const voided = (row: VoidColumns): Voided | null =>
  row.voided_at ? { at: row.voided_at, by: row.voided_by ?? '', reason: row.void_reason ?? '' } : null

export async function loadProcurement(organizationId: string, role: OrgRole, personId: string): Promise<ProcurementWorkspace> {
  if (!uuid.test(organizationId) || !uuid.test(personId)) throw new ProcurementAccessError('The selected workspace is unavailable.')
  const canManage = isProcurementManager(role)
  // Every read names the organization; RLS still decides what comes back.
  const select = (table: string, columns: string) => // The column list is a runtime string; each read names its row type.
    supabase.from(table).select(columns as '*').eq('organization_id', organizationId)

  const [events, members, departments, links, snapshot] = await Promise.all([
    listOrganizationEvents(organizationId, eventListScope(role)),
    listMembers(organizationId),
    readAll<{ id: string; name: string; archived_at: string | null }>((from, to) =>
      select('organization_departments', 'id,name,archived_at').order('name').order('id').range(from, to)),
    readAll<{ department_id: string; event_id: string }>((from, to) =>
      select('organization_department_events', 'department_id,event_id')
        .order('department_id').order('event_id').range(from, to)),
    // Every procurement record in one database snapshot, decided by the caller's RLS.
    supabase.rpc('get_procurement_snapshot', { p_organization_id: organizationId }).then(({ data, error }) => {
      if (error) throw readError(error)
      return data as Snapshot
    }),
  ])
  if (events.error) throw new Error(events.error)
  // RLS already limits non-managers to their own requests; this only guards the view.
  const requests = canManage ? snapshot.requests : snapshot.requests.filter((row) => row.requested_by === personId)

  const departmentEvents: Record<string, string[]> = {}
  for (const link of links) (departmentEvents[link.department_id] ??= []).push(link.event_id)
  const people: Record<string, string> = {}
  for (const member of members.data) people[member.user_id] = member.full_name || 'Organization member'

  return {
    organizationId, personId, canManage, departmentEvents, people,
    events: events.data.map((event) => ({
      id: event.id, name: event.name, lifecycle: eventLifecycle(event), archived: !!event.archived_at,
    })),
    departments: departments.map((row) => ({ id: row.id, name: row.name, archived: !!row.archived_at })),
    suppliers: snapshot.suppliers.map((row) => ({
      id: row.id, name: row.name, category: row.service_category, location: row.location, contactName: row.contact_name,
      email: row.email, phone: row.phone, active: row.active, version: row.version, createdBy: row.created_by,
      deactivated: row.deactivated_at
        ? { at: row.deactivated_at, by: row.deactivated_by ?? '', reason: row.deactivation_reason ?? '' } : null,
    })),
    requests: requests.map((row) => ({
      id: row.id, eventId: row.event_id, departmentId: row.department_id, title: row.title, category: row.service_category,
      quantity: row.quantity, estimatedCost: Number(row.estimated_cost), requiredOn: row.required_on, instructions: row.instructions,
      status: row.status, selectedQuoteId: row.selected_quote_id, currentDecisionId: row.current_decision_id,
      requestedBy: row.requested_by, requestedAt: row.requested_at, cancelledBy: row.cancelled_by, cancelReason: row.cancel_reason,
      version: row.version,
    })),
    quotes: snapshot.quotes.map((row) => ({
      id: row.id, requestId: row.request_id, supplierId: row.supplier_id, quantity: row.quantity, total: Number(row.total_amount),
      deliveryOn: row.delivery_on, terms: row.terms, recordedBy: row.recorded_by, version: row.version, voided: voided(row),
    })),
    decisions: snapshot.decisions.map((row) => ({
      id: row.id, requestId: row.request_id, decision: row.decision, quoteId: row.quote_id, supplierId: row.supplier_id,
      quantity: row.quantity, total: row.total_amount === null ? null : Number(row.total_amount), comment: row.comment,
      decidedBy: row.decided_by, decidedAt: row.decided_at,
      superseded: row.superseded_at ? { at: row.superseded_at, by: row.superseded_by ?? '', reason: row.supersede_reason ?? '' } : null,
    })),
    orders: snapshot.orders.map((row) => ({
      id: row.id, number: row.number, requestId: row.request_id, decisionId: row.decision_id, quoteId: row.quote_id,
      supplierId: row.supplier_id, eventId: row.event_id, departmentId: row.department_id, category: row.service_category,
      financeCategory: row.finance_category, title: row.title, quantity: row.quantity, total: Number(row.total_amount),
      deliveryDue: row.delivery_due, terms: row.terms, issuedBy: row.issued_by, issuedOn: row.issued_on, status: row.status,
      cancelledBy: row.cancelled_by, cancelReason: row.cancel_reason, version: row.version,
      delivered: Number(row.delivered_quantity), paid: Number(row.paid_amount),
    })),
    deliveries: snapshot.deliveries.map((row) => ({
      id: row.id, orderId: row.order_id, quantity: row.quantity, deliveredOn: row.delivered_on, note: row.note,
      recordedBy: row.recorded_by, voided: voided(row),
    })),
    payments: snapshot.payments.map((row) => ({
      id: row.id, orderId: row.order_id, amount: Number(row.amount), paidOn: row.paid_on, reference: row.reference,
      recordedBy: row.recorded_by, voided: voided(row), expenseId: row.expense_id,
    })),
    activity: snapshot.activity.map((row) => ({
      id: row.id, eventId: row.event_id, entity: row.entity, entityId: row.entity_id, action: row.action, actorId: row.actor_id,
      reason: row.reason, at: row.created_at, before: row.before, after: row.after,
    })),
  }
}

export type ProcurementAction =
  | 'supplier' | 'update-supplier' | 'set-supplier-active'
  | 'request' | 'update-request' | 'cancel-request'
  | 'quote' | 'correct-quote' | 'void-quote' | 'select-quote' | 'approve' | 'reject'
  | 'issue-order' | 'cancel-order' | 'delivery' | 'void-delivery' | 'payment' | 'void-payment'

export async function changeProcurement(organizationId: string, action: ProcurementAction, payload: Record<string, unknown>) {
  if (!uuid.test(organizationId)) throw new ProcurementAccessError('The selected workspace is unavailable.')
  const { data, error } = await supabase.rpc('change_procurement', {
    p_organization_id: organizationId, p_action: action, p_payload: payload,
  })
  if (error) throw procurementWriteError(error)
  return data as string
}

// One id per intended creation: a form keeps it for every retry of the same record.
export const newProcurementId = () => crypto.randomUUID()

export const creationActions = ['supplier', 'request', 'quote', 'issue-order', 'delivery', 'payment'] as const
type CreationAction = typeof creationActions[number]
const isCreation = (action: ProcurementAction): action is CreationAction => (creationActions as readonly string[]).includes(action)

const entityOf: Record<CreationAction, ProcurementEntity> = {
  supplier: 'supplier', request: 'request', quote: 'quote', 'issue-order': 'order', delivery: 'delivery', payment: 'payment',
}

// Text as the database stores it: trimmed, and empty optional text as null.
const text = (value: unknown) => typeof value === 'string' ? value.trim() || null : value ?? null

// The details change_procurement records in a creation's history entry, as the
// database normalises them. A creation is confirmed only when they match, so a
// record that already exists under this id with other details is never mistaken
// for this attempt (the form may have changed since an earlier, lost attempt).
export function creationDetails(action: ProcurementAction, payload: Record<string, unknown>): Record<string, unknown> | null {
  switch (action) {
    case 'supplier': return { name: text(payload.name), service_category: payload.category, location: text(payload.location),
      contact_name: text(payload.contactName), email: text(payload.email), phone: text(payload.phone) }
    case 'request': return { event_id: payload.eventId, department_id: payload.departmentId, title: text(payload.title),
      service_category: payload.category, quantity: payload.quantity, estimated_cost: payload.estimatedCost,
      required_on: payload.requiredDate, instructions: text(payload.instructions) }
    case 'quote': return { request_id: payload.requestId, supplier_id: payload.supplierId, quantity: payload.quantity,
      total_amount: payload.total, delivery_on: payload.deliveryDate, terms: text(payload.terms) }
    case 'issue-order': return { request_id: payload.requestId, decision_id: payload.decisionId }
    case 'delivery': return { order_id: payload.orderId, quantity: payload.quantity, delivered_on: payload.date, note: text(payload.note) }
    case 'payment': return { order_id: payload.orderId, amount: payload.amount, paid_on: payload.date, reference: text(payload.reference) }
    default: return null
  }
}

const numeric = new Set(['quantity', 'estimated_cost', 'total_amount', 'amount'])
const sameDetails = (stored: Record<string, unknown> | null | undefined, expected: Record<string, unknown>) => !!stored
  && Object.entries(expected).every(([key, value]) => numeric.has(key)
    ? Number(stored[key]) === Number(value) : (stored[key] ?? null) === (value ?? null))

// The stored record under a creation's id, in the history's column names, and who created it.
function storedCreation(data: ProcurementWorkspace, action: CreationAction, id: unknown): [Record<string, unknown>, string] | null {
  switch (action) {
    case 'supplier': {
      const row = data.suppliers.find((item) => item.id === id)
      return row ? [{ name: row.name, service_category: row.category, location: row.location, contact_name: row.contactName,
        email: row.email, phone: row.phone }, row.createdBy] : null
    }
    case 'request': {
      const row = data.requests.find((item) => item.id === id)
      return row ? [{ event_id: row.eventId, department_id: row.departmentId, title: row.title, service_category: row.category,
        quantity: row.quantity, estimated_cost: row.estimatedCost, required_on: row.requiredOn, instructions: row.instructions },
      row.requestedBy] : null
    }
    case 'quote': {
      // Quotations can be corrected later; only an uncorrected one stands in for its creation entry.
      const row = data.quotes.find((item) => item.id === id && item.version === 1)
      return row ? [{ request_id: row.requestId, supplier_id: row.supplierId, quantity: row.quantity, total_amount: row.total,
        delivery_on: row.deliveryOn, terms: row.terms }, row.recordedBy] : null
    }
    case 'issue-order': {
      const row = data.orders.find((item) => item.id === id)
      return row ? [{ request_id: row.requestId, decision_id: row.decisionId }, row.issuedBy] : null
    }
    case 'delivery': {
      const row = data.deliveries.find((item) => item.id === id)
      return row ? [{ order_id: row.orderId, quantity: row.quantity, delivered_on: row.deliveredOn, note: row.note }, row.recordedBy] : null
    }
    case 'payment': {
      const row = data.payments.find((item) => item.id === id)
      return row ? [{ order_id: row.orderId, amount: row.amount, paid_on: row.paidOn, reference: row.reference }, row.recordedBy] : null
    }
  }
}

// After an unconfirmed write, whether the reloaded records show that this write took
// effect. A creation counts only when this person created a record under its id with
// exactly these details: its creation history entry is checked as the database's own
// replay check does, and the stored record and its creator stand in when that entry
// is outside the loaded history. A void counts when this person voided the record
// with this reason. Other changes are versioned, so a retry of one that did apply is
// refused as stale rather than applied twice; they are not auto-confirmed.
export function procurementWriteApplied(data: ProcurementWorkspace, action: ProcurementAction, payload: Record<string, unknown>) {
  const id = payload.id
  if (action === 'void-delivery' || action === 'void-payment') {
    const rows: { id: string; voided: Voided | null }[] = action === 'void-delivery' ? data.deliveries : data.payments
    const row = rows.find((item) => item.id === id)
    return !!row?.voided && row.voided.by === data.personId && row.voided.reason === text(payload.reason)
  }
  if (!isCreation(action)) return false
  const expected = creationDetails(action, payload)!
  const created = data.activity.find((row) => row.entity === entityOf[action] && row.entityId === id
    && ['created', 'submitted', 'issued', 'recorded'].includes(row.action))
  if (created) return created.actorId === data.personId && sameDetails(created.after, expected)
  const stored = storedCreation(data, action, id)
  return !!stored && stored[1] === data.personId && sameDetails(stored[0], expected)
}

// Whether a record already exists under a creation's id (whoever made it, whatever its details).
export function procurementIdTaken(data: ProcurementWorkspace, action: ProcurementAction, payload: Record<string, unknown>) {
  if (!isCreation(action)) return false
  const rows: { id: string }[] = { supplier: data.suppliers, request: data.requests, quote: data.quotes, 'issue-order': data.orders,
    delivery: data.deliveries, payment: data.payments }[action]
  return rows.some((row) => row.id === payload.id)
}
