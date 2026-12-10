// B06 financial calculations. Pure functions over the records the caller may read;
// amounts are integer GHS minor units (pesewas). Unit tested in tests/finance-metrics.test.mjs.
//
// - Actual expenses: recorded expenses that are not voided (direct and settled requests).
// - Outstanding commitments: approved requests that are not yet settled. Pending,
//   rejected and settled requests are not commitments, so a settlement moves an
//   amount from commitments to actual expenses and never counts it twice.
// - Available budget = budget - actual expenses - outstanding commitments.
// - Budget utilization = (actual expenses + outstanding commitments) / budget.
// - Revenue counts only records that are not voided.

export const financeCategories = ['Venue', 'Production', 'Marketing', 'Travel', 'Hospitality', 'Other'] as const
export type FinanceCategory = typeof financeCategories[number]
export const revenueSources = ['Sponsorship', 'Ticket sales', 'Other income'] as const
export type RevenueSource = typeof revenueSources[number]
export type RequestStatus = 'Pending' | 'Approved' | 'Rejected' | 'Settled'

export const maxAmount = 100_000_000_000

export interface FinanceAllocation { departmentId: string; category: FinanceCategory; amount: number }
export interface FinanceBudgetRecord { eventId: string; total: number; allocations: FinanceAllocation[] }
export interface FinanceExpenseRecord {
  eventId: string; departmentId: string | null; category: FinanceCategory; amount: number; voided: boolean
}
export interface FinanceRequestRecord {
  eventId: string; departmentId: string | null; category: FinanceCategory; amount: number; status: RequestStatus
}
export interface FinanceRevenueRecord { eventId: string; amount: number; status: 'Expected' | 'Received'; voided: boolean }

export interface FinanceRecords {
  budgets: FinanceBudgetRecord[]
  expenses: FinanceExpenseRecord[]
  requests: FinanceRequestRecord[]
  revenue: FinanceRevenueRecord[]
}

export interface FinanceTotals {
  budget: number
  actual: number
  commitments: number
  available: number
  // Whole percent of the budget spent or committed; null without a budget.
  utilization: number | null
  expected: number
  received: number
  // Received revenue less actual expenses.
  net: number
  pendingRequests: number
  overBudget: boolean
  // Spending or commitments with no event budget at all.
  unbudgeted: boolean
}

export interface SpendingLine {
  departmentId: string | null
  category: FinanceCategory | null
  allocated: number
  actual: number
  committed: number
  // allocated - actual - committed. Negative when overspent.
  variance: number
  overspent: boolean
  // Spending or commitments with no allocation for this line.
  unbudgeted: boolean
}

const total = <T>(rows: T[], amount: (row: T) => number) => rows.reduce((sum, row) => sum + amount(row), 0)

export const actualExpenses = <T extends Pick<FinanceExpenseRecord, 'voided'>>(rows: T[]) => rows.filter((row) => !row.voided)
export const outstandingCommitments = <T extends Pick<FinanceRequestRecord, 'status'>>(rows: T[]) =>
  rows.filter((row) => row.status === 'Approved')

export function financeForEvent<T extends FinanceRecords>(records: T, eventId: string): T {
  if (!eventId) return records
  return {
    ...records,
    budgets: records.budgets.filter((row) => row.eventId === eventId),
    expenses: records.expenses.filter((row) => row.eventId === eventId),
    requests: records.requests.filter((row) => row.eventId === eventId),
    revenue: records.revenue.filter((row) => row.eventId === eventId),
  }
}

export function financeTotals(records: FinanceRecords): FinanceTotals {
  const budget = total(records.budgets, (row) => row.total)
  const actual = total(actualExpenses(records.expenses), (row) => row.amount)
  const commitments = total(outstandingCommitments(records.requests), (row) => row.amount)
  const revenue = records.revenue.filter((row) => !row.voided)
  const received = total(revenue.filter((row) => row.status === 'Received'), (row) => row.amount)
  const expected = total(revenue.filter((row) => row.status === 'Expected'), (row) => row.amount)
  const available = budget - actual - commitments
  const budgeted = new Set(records.budgets.map((row) => row.eventId))
  const spentEvents = [...actualExpenses(records.expenses), ...outstandingCommitments(records.requests)].map((row) => row.eventId)
  return {
    budget, actual, commitments, available, expected, received, net: received - actual,
    utilization: budget > 0 ? Math.round(((actual + commitments) / budget) * 100) : null,
    pendingRequests: records.requests.filter((row) => row.status === 'Pending').length,
    overBudget: budget > 0 && available < 0,
    unbudgeted: spentEvents.some((eventId) => !budgeted.has(eventId)),
  }
}

type LineKey = (row: { departmentId: string | null; category: FinanceCategory }) => string

function spendingLines(records: FinanceRecords, key: LineKey, split: (key: string) => Pick<SpendingLine, 'departmentId' | 'category'>) {
  const lines = new Map<string, SpendingLine>()
  const line = (id: string) => {
    let current = lines.get(id)
    if (!current) {
      current = { ...split(id), allocated: 0, actual: 0, committed: 0, variance: 0, overspent: false, unbudgeted: false }
      lines.set(id, current)
    }
    return current
  }
  for (const budget of records.budgets) for (const row of budget.allocations) line(key(row)).allocated += row.amount
  for (const row of actualExpenses(records.expenses)) line(key(row)).actual += row.amount
  for (const row of outstandingCommitments(records.requests)) line(key(row)).committed += row.amount
  return [...lines.values()].map((row) => {
    const spent = row.actual + row.committed
    return { ...row, variance: row.allocated - spent, overspent: row.allocated > 0 && spent > row.allocated,
      unbudgeted: row.allocated === 0 && spent > 0 }
  })
}

const none = '-'
const keyPart = (value: string | null) => value ?? none
const fromPart = (value: string) => value === none ? null : value

// Allocations against spending for each department and category.
export const allocationLines = (records: FinanceRecords) => spendingLines(records,
  (row) => keyPart(row.departmentId) + '|' + row.category,
  (id) => {
    const [departmentId, category] = id.split('|')
    return { departmentId: fromPart(departmentId), category: category as FinanceCategory }
  })

export const departmentLines = (records: FinanceRecords) => spendingLines(records,
  (row) => keyPart(row.departmentId), (id) => ({ departmentId: fromPart(id), category: null }))

export const categoryLines = (records: FinanceRecords) => spendingLines(records,
  (row) => row.category, (id) => ({ departmentId: null, category: id as FinanceCategory }))

const ghs = new Intl.NumberFormat('en-GH', { style: 'currency', currency: 'GHS', currencyDisplay: 'code' })
export const money = (amount: number) => ghs.format(amount / 100)
export const percent = (value: number | null) => value === null ? 'No budget' : value + '%'

export const isValidAmount = (amount: number) => Number.isSafeInteger(amount) && amount > 0 && amount <= maxAmount

// "1,250.50" or "1250.5" to pesewas; NaN for anything else (no negatives, at most two decimals).
export function parseAmount(value: FormDataEntryValue | string | null) {
  const raw = typeof value === 'string' ? value.trim().replace(/,/g, '') : ''
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(raw)) return NaN
  const [whole, fraction = ''] = raw.split('.')
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
}

export const amountInput = (amount: number) => (amount / 100).toFixed(2)
