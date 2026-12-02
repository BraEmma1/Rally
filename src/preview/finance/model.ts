import type { Workspace } from '../operationsModel'

export const categories = ['Venue', 'Production', 'Marketing', 'Travel', 'Hospitality', 'Other'] as const
export type Category = typeof categories[number]
export const revenueSources = ['Sponsorship', 'Ticket sales', 'Other income'] as const
export type RevenueSource = typeof revenueSources[number]

export interface Allocation {
  departmentId: string
  category: Category
  amount: number
}
export interface EventBudget {
  eventId: string
  total: number
  allocations: Allocation[]
  personId: string
}
export interface Cost {
  eventId: string
  departmentId: string
  category: Category
  description: string
  amount: number
}
export interface Expense extends Cost {
  id: string
  personId: string
  date: string
  requestId?: string
  purchaseOrderId?: string
}
export interface ExpenseRequest extends Cost {
  id: string
  personId: string
  date: string
  status: 'Pending' | 'Approved' | 'Rejected'
  reviewerId?: string
  comment?: string
}
export interface Revenue {
  id: string
  eventId: string
  departmentId: string
  personId: string
  description: string
  amount: number
  source: RevenueSource
  status: 'Expected' | 'Received'
  date: string
}
export interface FinanceState {
  budgets: EventBudget[]
  expenses: Expense[]
  requests: ExpenseRequest[]
  revenue: Revenue[]
  purchaseCommitments?: Cost[]
}

export type FinanceAction =
  | { type: 'budget'; eventId: string; total: number; allocations: Allocation[] }
  | { type: 'expense'; id: string; cost: Cost; date: string; personId: string }
  | { type: 'request'; id: string; cost: Cost; date: string }
  | { type: 'review'; id: string; approve: boolean; comment: string }
  | { type: 'pay'; id: string; date: string }
  | { type: 'revenue'; row: Revenue }

const ghs = new Intl.NumberFormat('en-GH', { style: 'currency', currency: 'GHS', currencyDisplay: 'code' })
export const money = (amount: number) => ghs.format(amount / 100)
export const sum = <T,>(rows: T[], amount: (row: T) => number) => rows.reduce((total, row) => total + amount(row), 0)
export const isPositive = (amount: number) => Number.isSafeInteger(amount) && amount > 0 && amount <= 100_000_000_000

export function parseMoney(value: FormDataEntryValue | null) {
  const raw = typeof value === 'string' ? value.trim() : ''
  return /^\d+(\.\d{1,2})?$/.test(raw) ? Math.round(Number(raw) * 100) : NaN
}

export function financeForEvent(finance: FinanceState, eventId: string): FinanceState {
  return eventId ? {
    budgets: finance.budgets.filter((row) => row.eventId === eventId),
    expenses: finance.expenses.filter((row) => row.eventId === eventId),
    requests: finance.requests.filter((row) => row.eventId === eventId),
    revenue: finance.revenue.filter((row) => row.eventId === eventId),
    purchaseCommitments: finance.purchaseCommitments?.filter((row) => row.eventId === eventId),
  } : finance
}

export function outstandingCosts(finance: FinanceState) {
  const paidRequests = new Set(finance.expenses.map((expense) => expense.requestId))
  return [
    ...finance.requests.filter((row) => row.status === 'Approved' && !paidRequests.has(row.id)),
    ...(finance.purchaseCommitments ?? []),
  ]
}

export function financeTotals(finance: FinanceState) {
  const budget = sum(finance.budgets, (row) => row.total)
  const actual = sum(finance.expenses, (row) => row.amount)
  const commitments = sum(outstandingCosts(finance), (row) => row.amount)
  const received = sum(finance.revenue.filter((row) => row.status === 'Received'), (row) => row.amount)
  const expected = sum(finance.revenue.filter((row) => row.status === 'Expected'), (row) => row.amount)
  return { budget, actual, commitments, received, expected, available: budget - actual - commitments, profit: received - actual }
}

export function canManageFinance(data: Workspace) {
  const role = data.people.find((person) => person.id === data.personId)?.role
  return role === 'Owner' || role === 'Admin'
}

function upsert<T>(rows: T[], next: T, key: (row: T) => string) {
  return rows.some((row) => key(row) === key(next))
    ? rows.map((row) => key(row) === key(next) ? next : row)
    : [next, ...rows]
}

export function changeFinance(data: Workspace, action: FinanceAction): FinanceState {
  const state = data.finance
  const manager = canManageFinance(data)
  const knownEvent = (id: string) => data.events.some((event) => event.id === id)
  const knownDepartment = (id: string) => data.departments.some((department) => department.id === id)
  const knownPerson = (id: string) => data.people.some((person) => person.id === id)
  const validCost = (cost: Cost) => knownEvent(cost.eventId) && knownDepartment(cost.departmentId)
    && categories.includes(cost.category) && isPositive(cost.amount) && !!cost.description.trim()

  switch (action.type) {
    case 'budget': {
      const keys = new Set(action.allocations.map((allocation) => allocation.departmentId + '/' + allocation.category))
      if (!manager || !knownEvent(action.eventId) || !isPositive(action.total) || keys.size !== action.allocations.length
        || sum(action.allocations, (row) => row.amount) > action.total
        || action.allocations.some((row) => !knownDepartment(row.departmentId) || !categories.includes(row.category) || !isPositive(row.amount))) return state
      const budget = { eventId: action.eventId, total: action.total, allocations: action.allocations, personId: data.personId }
      return { ...state, budgets: upsert(state.budgets, budget, (row) => row.eventId) }
    }
    case 'expense': {
      const current = state.expenses.find((row) => row.id === action.id)
      if (!manager || !action.date || !knownPerson(action.personId) || !validCost(action.cost)) return state
      // A recorded request is settled in full. Its approved amount and allocation
      // stay bound to the payment even when the description or date is corrected.
      const next = current?.requestId
        ? { ...current, description: action.cost.description, date: action.date }
        : { ...action.cost, id: action.id, date: action.date, personId: action.personId }
      return { ...state, expenses: upsert(state.expenses, next, (row) => row.id) }
    }
    case 'request':
      if (!knownPerson(data.personId) || !action.date || !validCost(action.cost) || state.requests.some((row) => row.id === action.id)) return state
      return { ...state, requests: [{ ...action.cost, id: action.id, personId: data.personId, date: action.date, status: 'Pending' }, ...state.requests] }
    case 'review': {
      const request = state.requests.find((row) => row.id === action.id)
      if (!manager || !request || request.status !== 'Pending' || request.personId === data.personId || !action.comment.trim()) return state
      return { ...state, requests: state.requests.map((row) => row.id === request.id
        ? { ...row, status: action.approve ? 'Approved' : 'Rejected', reviewerId: data.personId, comment: action.comment.trim() }
        : row) }
    }
    case 'pay': {
      const request = state.requests.find((row) => row.id === action.id)
      if (!manager || !action.date || request?.status !== 'Approved' || state.expenses.some((row) => row.requestId === action.id)) return state
      const { eventId, departmentId, category, description, amount, id } = request
      const expense: Expense = {
        eventId, departmentId, category, description, amount, date: action.date,
        id: 'payment-' + id, personId: data.personId, requestId: id,
      }
      return { ...state, expenses: [expense, ...state.expenses] }
    }
    case 'revenue': {
      const row = action.row
      if (!manager || !knownEvent(row.eventId) || !knownDepartment(row.departmentId) || !row.date || !row.description.trim()
        || !isPositive(row.amount) || !revenueSources.includes(row.source)) return state
      return { ...state, revenue: upsert(state.revenue, { ...row, personId: data.personId }, (item) => item.id) }
    }
  }
}
