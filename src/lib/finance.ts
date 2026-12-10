import { eventListScope } from './eventAccess'
import { eventLifecycle, listOrganizationEvents, type EventLifecycle } from './events'
import type { FinanceCategory, RequestStatus, RevenueSource } from './financeMetrics'
import { listMembers } from './organizer'
import { supabase, type OrgRole } from './supabase'

// B06 live Finance. Financial records come from get_finance_snapshot(), one
// SECURITY INVOKER read in a single database snapshot, so the caller's RLS decides
// every row and a settlement or void committing mid-read can never be half-seen:
// - owners and admins read the organization's budgets, expenses, requests, revenue and history;
// - everyone else (event managers) reads only their own expense requests and their history.
// Every write is one call to change_event_finance(); the database derives the actor
// from the session and decides authority. Creations carry a client-chosen id that
// stays the same across retries, and the database treats a resent creation as the
// original, so a retry after a lost response never records anything twice.

export interface FinanceEvent { id: string; name: string; lifecycle: EventLifecycle; archived: boolean }
export interface FinanceDepartment { id: string; name: string; archived: boolean }
export interface Voided { at: string; by: string; reason: string }

export interface LiveBudget {
  eventId: string
  total: number
  version: number
  updatedBy: string
  updatedAt: string
  allocations: { departmentId: string; category: FinanceCategory; amount: number }[]
}
export interface LiveExpense {
  id: string
  eventId: string
  departmentId: string | null
  category: FinanceCategory
  description: string
  amount: number
  paidOn: string
  // 'purchase_order': a supplier payment recorded in Procurement (B07). It is
  // corrected or voided only there, by voiding the payment.
  source: 'direct' | 'request' | 'purchase_order'
  requestId: string | null
  purchaseOrderId: string | null
  supplierPaymentId: string | null
  recordedBy: string
  version: number
  voided: Voided | null
}
export interface LiveRequest {
  id: string
  eventId: string
  departmentId: string | null
  category: FinanceCategory
  description: string
  amount: number
  status: RequestStatus
  requestedBy: string
  requestedAt: string
  reviewedBy: string | null
  reviewedAt: string | null
  comment: string | null
}
export interface LiveRevenue {
  id: string
  eventId: string
  departmentId: string | null
  source: RevenueSource
  description: string
  amount: number
  status: 'Expected' | 'Received'
  expectedOn: string
  receivedOn: string | null
  receivedBy: string | null
  recordedBy: string
  version: number
  voided: Voided | null
}
// A purchase order's money as Finance counts it (B07): while open, its unpaid
// balance is an outstanding commitment; its payments are expenses above.
export interface FinanceOrder {
  id: string
  number: string
  eventId: string
  departmentId: string
  category: FinanceCategory
  title: string
  total: number
  paid: number
  status: 'Open' | 'Closed' | 'Cancelled'
}
export interface FinanceActivity {
  id: string
  eventId: string
  entity: 'budget' | 'expense' | 'request' | 'revenue'
  entityId: string
  action: string
  actorId: string
  reason: string | null
  at: string
  before: Record<string, unknown> | null
  after: Record<string, unknown> | null
}

export interface FinanceWorkspace {
  organizationId: string
  personId: string
  // Owners and administrators manage organization finances; nobody else reads them.
  canManage: boolean
  events: FinanceEvent[]
  departments: FinanceDepartment[]
  // department id -> event ids it is assigned to (only links the caller may read).
  departmentEvents: Record<string, string[]>
  people: Record<string, string>
  budgets: LiveBudget[]
  expenses: LiveExpense[]
  requests: LiveRequest[]
  revenue: LiveRevenue[]
  // Owners and administrators only; empty before the B07 migration.
  purchaseOrders: FinanceOrder[]
  activity: FinanceActivity[]
}

export class FinanceAccessError extends Error {}
// The request may or may not have reached the database (a network failure or a
// gateway error with no database answer): the write's outcome is unknown.
export class FinanceUnconfirmedError extends Error {}

type DbError = { code?: string; message: string }

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const pageSize = 500
export const activityLimit = 200

// A database (SQLSTATE) or PostgREST answer means the transaction did not commit.
// Anything else (no code: the request failed in transit or a gateway answered)
// leaves the outcome unknown.
const definitive = (error: DbError) => /^[0-9A-Z]{5}$/.test(error.code ?? '') || /^PGRST/.test(error.code ?? '')

export function isFinanceManager(role: OrgRole | null | undefined) {
  return role === 'owner' || role === 'admin'
}

function readError(error: DbError) {
  if (error.code === '42501') return new FinanceAccessError('You do not have permission to view these financial records.')
  return new Error('Could not load financial records. Check that Finance is available, then try again.')
}

export function financeWriteError(error: DbError) {
  if (!definitive(error)) return new FinanceUnconfirmedError('The connection failed before the result arrived, so this change may or may not have been saved.')
  if (error.code === '42501') {
    return new FinanceAccessError(error.message === 'You cannot review your own expense request.'
      ? error.message : 'You do not have permission for this financial operation. Your access may have changed; refresh and try again.')
  }
  if (['23514', '55000', '22023', 'P0002'].includes(error.code ?? '')) return new Error(error.message)
  if (error.code === '23505') return new Error('This record was already saved. Refresh to see it.')
  if (error.code === '23503') return new Error('A selected event, department or request is no longer available.')
  return new Error('Could not save the financial record. Try again.')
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

type Snapshot = {
  budgets: BudgetRow[]; allocations: AllocationRow[]; expenses: ExpenseRow[]; requests: RequestRow[]; revenue: RevenueRow[]
  activity: ActivityRow[]; purchase_orders?: OrderRow[]
}
type OrderRow = {
  id: string; number: string; event_id: string; department_id: string; category: FinanceCategory; title: string
  total_amount: number; status: FinanceOrder['status']; paid_amount: number
}
type BudgetRow = { event_id: string; total_amount: number; version: number; updated_by: string; updated_at: string }
type AllocationRow = { event_id: string; department_id: string; category: FinanceCategory; amount: number }
type ExpenseRow = {
  id: string; event_id: string; department_id: string | null; category: FinanceCategory; description: string; amount: number
  paid_on: string; source: LiveExpense['source']; request_id: string | null; purchase_order_id?: string | null
  supplier_payment_id?: string | null; recorded_by: string; version: number
  voided_at: string | null; voided_by: string | null; void_reason: string | null
}
type RequestRow = {
  id: string; event_id: string; department_id: string | null; category: FinanceCategory; description: string; amount: number
  status: RequestStatus; requested_by: string; requested_at: string; reviewed_by: string | null; reviewed_at: string | null
  review_comment: string | null
}
type RevenueRow = {
  id: string; event_id: string; department_id: string | null; source: RevenueSource; description: string; amount: number
  status: 'Expected' | 'Received'; expected_on: string; received_on: string | null; received_by: string | null
  recorded_by: string; version: number; voided_at: string | null; voided_by: string | null; void_reason: string | null
}
type ActivityRow = {
  id: string; event_id: string; entity: FinanceActivity['entity']; entity_id: string; action: string; actor_id: string
  reason: string | null; created_at: string; before: Record<string, unknown> | null; after: Record<string, unknown> | null
}

const voided = (row: { voided_at: string | null; voided_by: string | null; void_reason: string | null }): Voided | null =>
  row.voided_at ? { at: row.voided_at, by: row.voided_by ?? '', reason: row.void_reason ?? '' } : null

export async function loadFinance(organizationId: string, role: OrgRole, personId: string): Promise<FinanceWorkspace> {
  if (!uuid.test(organizationId) || !uuid.test(personId)) throw new FinanceAccessError('The selected workspace is unavailable.')
  const canManage = isFinanceManager(role)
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
    // Every financial record in one database snapshot, decided by the caller's RLS.
    supabase.rpc('get_finance_snapshot', { p_organization_id: organizationId }).then(({ data, error }) => {
      if (error) throw readError(error)
      return data as Snapshot
    }),
  ])
  if (events.error) throw new Error(events.error)
  const { budgets, allocations, expenses, revenue, activity } = snapshot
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
    budgets: budgets.map((row) => ({
      eventId: row.event_id, total: Number(row.total_amount), version: row.version, updatedBy: row.updated_by, updatedAt: row.updated_at,
      allocations: allocations.filter((item) => item.event_id === row.event_id).map((item) => ({
        departmentId: item.department_id, category: item.category, amount: Number(item.amount),
      })),
    })),
    expenses: expenses.map((row) => ({
      id: row.id, eventId: row.event_id, departmentId: row.department_id, category: row.category, description: row.description,
      amount: Number(row.amount), paidOn: row.paid_on, source: row.source, requestId: row.request_id,
      purchaseOrderId: row.purchase_order_id ?? null, supplierPaymentId: row.supplier_payment_id ?? null, recordedBy: row.recorded_by,
      version: row.version, voided: voided(row),
    })),
    purchaseOrders: (snapshot.purchase_orders ?? []).map((row) => ({
      id: row.id, number: row.number, eventId: row.event_id, departmentId: row.department_id, category: row.category, title: row.title,
      total: Number(row.total_amount), paid: Number(row.paid_amount), status: row.status,
    })),
    requests: requests.map((row) => ({
      id: row.id, eventId: row.event_id, departmentId: row.department_id, category: row.category, description: row.description,
      amount: Number(row.amount), status: row.status, requestedBy: row.requested_by, requestedAt: row.requested_at,
      reviewedBy: row.reviewed_by, reviewedAt: row.reviewed_at, comment: row.review_comment,
    })),
    revenue: revenue.map((row) => ({
      id: row.id, eventId: row.event_id, departmentId: row.department_id, source: row.source, description: row.description,
      amount: Number(row.amount), status: row.status, expectedOn: row.expected_on, receivedOn: row.received_on,
      receivedBy: row.received_by, recordedBy: row.recorded_by, version: row.version, voided: voided(row),
    })),
    activity: activity.map((row) => ({
      id: row.id, eventId: row.event_id, entity: row.entity, entityId: row.entity_id, action: row.action, actorId: row.actor_id,
      reason: row.reason, at: row.created_at, before: row.before, after: row.after,
    })),
  }
}

export type FinanceAction =
  | 'budget' | 'expense' | 'correct-expense' | 'void-expense' | 'request' | 'approve' | 'reject' | 'settle'
  | 'revenue' | 'correct-revenue' | 'receive-revenue' | 'void-revenue'

export async function changeFinance(organizationId: string, action: FinanceAction, payload: Record<string, unknown>) {
  if (!uuid.test(organizationId)) throw new FinanceAccessError('The selected workspace is unavailable.')
  const { data, error } = await supabase.rpc('change_event_finance', {
    p_organization_id: organizationId, p_action: action, p_payload: payload,
  })
  if (error) throw financeWriteError(error)
  return data as string
}

// One id per intended creation: a form keeps it for every retry of the same record.
export const newRecordId = () => crypto.randomUUID()

// The details change_event_finance records in a creation's history entry, as the
// database normalises them. A creation is confirmed only when they match, so a
// record that already exists under this id with other details is never mistaken
// for this attempt (the form may have changed since an earlier, lost attempt).
function creationDetails(action: FinanceAction, payload: Record<string, unknown>): Record<string, unknown> | null {
  const text = (value: unknown) => typeof value === 'string' ? value.trim() : value
  const base = { event_id: payload.eventId, department_id: payload.departmentId ?? null, description: text(payload.description), amount: payload.amount }
  if (action === 'request') return { ...base, category: payload.category }
  if (action === 'expense') return { ...base, category: payload.category, paid_on: payload.date, source: 'direct' }
  if (action === 'revenue') {
    return { ...base, source: payload.source, status: payload.status, expected_on: payload.date,
      received_on: payload.status === 'Received' ? payload.date : null }
  }
  return null
}

const sameDetails = (stored: Record<string, unknown> | null, expected: Record<string, unknown>) => !!stored
  && Object.entries(expected).every(([key, value]) => key === 'amount' ? Number(stored[key]) === Number(value) : (stored[key] ?? null) === value)

// After an unconfirmed write, whether the reloaded records show that this write took
// effect. A creation counts only when this person created a record under its id with
// exactly these details: its creation history entry is checked as the database's own
// replay check does, and the stored record and its creator stand in when that entry
// is outside the loaded history. A settlement counts when its request is settled
// (it always records the approved amount). Other changes are versioned, so a retry of
// one that did apply is refused as stale rather than applied twice; they are not
// auto-confirmed.
export function financeWriteApplied(data: FinanceWorkspace, action: FinanceAction, payload: Record<string, unknown>) {
  const id = payload.id
  if (action === 'settle') return data.requests.some((row) => row.id === id && row.status === 'Settled')
  const expected = creationDetails(action, payload)
  if (!expected) return false
  const entity = action === 'request' ? 'request' : action === 'expense' ? 'expense' : 'revenue'
  const created = data.activity.find((row) => row.entity === entity && row.entityId === id && (row.action === 'created' || row.action === 'submitted'))
  if (created) return created.actorId === data.personId && sameDetails(created.after, expected)
  const stored = action === 'request'
    ? data.requests.find((row) => row.id === id)
    : action === 'expense' ? data.expenses.find((row) => row.id === id) : data.revenue.find((row) => row.id === id)
  if (!stored) return false
  const creator = 'requestedBy' in stored ? stored.requestedBy : stored.recordedBy
  const current: Record<string, unknown> = 'requestedBy' in stored
    ? { event_id: stored.eventId, department_id: stored.departmentId, description: stored.description, amount: stored.amount, category: stored.category }
    : 'paidOn' in stored
      ? { event_id: stored.eventId, department_id: stored.departmentId, description: stored.description, amount: stored.amount,
          category: stored.category, paid_on: stored.paidOn, source: stored.source }
      : { event_id: stored.eventId, department_id: stored.departmentId, description: stored.description, amount: stored.amount,
          source: stored.source, status: stored.status, expected_on: stored.expectedOn, received_on: stored.receivedOn }
  return creator === data.personId && sameDetails(current, expected)
}

// Whether a record already exists under a creation's id (whoever made it, whatever its details).
export function financeIdTaken(data: FinanceWorkspace, payload: Record<string, unknown>) {
  const id = payload.id
  return [...data.expenses, ...data.requests, ...data.revenue].some((row) => row.id === id)
}
