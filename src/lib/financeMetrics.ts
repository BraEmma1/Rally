// B06 financial calculations. Pure functions over the records the caller may read;
// amounts are integer GHS minor units (pesewas). Unit tested in tests/finance-metrics.test.mjs.
//
// - Actual expenses: recorded expenses that are not voided (direct and settled requests).
// - Outstanding commitments: approved requests that are not yet settled, and the
//   unpaid balance of open purchase orders (B07). Pending, rejected and settled
//   requests are not commitments, so a settlement moves an amount from commitments
//   to actual expenses and never counts it twice. Likewise each supplier payment is
//   an actual expense and reduces its order's commitment by the same amount;
//   procurement requests and quotations are never commitments.
// - Available budget = budget - actual expenses - outstanding commitments.
// - Budget utilization = (actual expenses + outstanding commitments) / budget.
// - Revenue counts only records that are not voided.
// - Overspending and unbudgeted spending are judged per event, then combined, so
//   one event's unused budget or allocation never hides another event's overspend.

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
// A purchase order as Finance sees it: `paid` is its unvoided supplier payments,
// each of which is also one of the expenses.
export interface FinanceOrderRecord {
  eventId: string; departmentId: string | null; category: FinanceCategory; total: number; paid: number
  status: 'Open' | 'Closed' | 'Cancelled'
}

export interface FinanceRecords {
  budgets: FinanceBudgetRecord[]
  expenses: FinanceExpenseRecord[]
  requests: FinanceRequestRecord[]
  revenue: FinanceRevenueRecord[]
  orders?: FinanceOrderRecord[]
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
  // Some event's actual expenses and commitments exceed its own budget.
  overBudget: boolean
  // How many events are over budget, and by how much in total.
  overBudgetEvents: number
  overBudgetBy: number
  // Spending or commitments with no event budget at all.
  unbudgeted: boolean
}

export interface SpendingLine {
  departmentId: string | null
  category: FinanceCategory | null
  allocated: number
  actual: number
  committed: number
  // allocated - actual - committed, summed over events. Negative when overspent.
  variance: number
  // In some event, spending on this line exceeds that event's allocation for it.
  overspent: boolean
  // In some event, there is spending on this line but no allocation for it there.
  unbudgeted: boolean
  // The spending (actual and committed) on this line in events without an allocation for it.
  unbudgetedAmount: number
}

const total = <T>(rows: T[], amount: (row: T) => number) => rows.reduce((sum, row) => sum + amount(row), 0)

export const actualExpenses = <T extends Pick<FinanceExpenseRecord, 'voided'>>(rows: T[]) => rows.filter((row) => !row.voided)
export const outstandingCommitments = <T extends Pick<FinanceRequestRecord, 'status'>>(rows: T[]) =>
  rows.filter((row) => row.status === 'Approved')

// The commitment each open purchase order still carries: its unpaid balance.
export const orderCommitments = (rows: FinanceOrderRecord[] = []) => rows.filter((row) => row.status === 'Open')
  .map((row) => ({ eventId: row.eventId, departmentId: row.departmentId, category: row.category, amount: Math.max(row.total - row.paid, 0) }))
  .filter((row) => row.amount > 0)

// Every outstanding commitment: approved unsettled requests and open orders' unpaid balances.
const commitmentRows = (records: FinanceRecords) => [...outstandingCommitments(records.requests), ...orderCommitments(records.orders)]

export function financeForEvent<T extends FinanceRecords>(records: T, eventId: string): T {
  if (!eventId) return records
  return {
    ...records,
    budgets: records.budgets.filter((row) => row.eventId === eventId),
    expenses: records.expenses.filter((row) => row.eventId === eventId),
    requests: records.requests.filter((row) => row.eventId === eventId),
    revenue: records.revenue.filter((row) => row.eventId === eventId),
    ...(records.orders ? { orders: records.orders.filter((row) => row.eventId === eventId) } : {}),
  }
}

export function financeTotals(records: FinanceRecords): FinanceTotals {
  const budget = total(records.budgets, (row) => row.total)
  const actual = total(actualExpenses(records.expenses), (row) => row.amount)
  const commitments = total(commitmentRows(records), (row) => row.amount)
  const revenue = records.revenue.filter((row) => !row.voided)
  const received = total(revenue.filter((row) => row.status === 'Received'), (row) => row.amount)
  const expected = total(revenue.filter((row) => row.status === 'Expected'), (row) => row.amount)
  const available = budget - actual - commitments
  // Budget and spending per event: an organization-wide view must not let one
  // event's unused budget absorb another event's overspending.
  const events = new Map<string, { budget: number; spent: number }>()
  const event = (id: string) => events.get(id) ?? events.set(id, { budget: 0, spent: 0 }).get(id)!
  for (const row of records.budgets) event(row.eventId).budget += row.total
  for (const row of [...actualExpenses(records.expenses), ...commitmentRows(records)]) event(row.eventId).spent += row.amount
  const budgeted = new Set(records.budgets.map((row) => row.eventId))
  const over = [...events.values()].filter((row) => row.budget > 0 && row.spent > row.budget)
  return {
    budget, actual, commitments, available, expected, received, net: received - actual,
    utilization: budget > 0 ? Math.round(((actual + commitments) / budget) * 100) : null,
    pendingRequests: records.requests.filter((row) => row.status === 'Pending').length,
    overBudget: over.length > 0,
    overBudgetEvents: over.length,
    overBudgetBy: total(over, (row) => row.spent - row.budget),
    unbudgeted: [...events].some(([id, row]) => row.spent > 0 && !budgeted.has(id)),
  }
}

type LineKey = (row: { departmentId: string | null; category: FinanceCategory }) => string

type Cell = { allocated: number; actual: number; committed: number }

// Each line is first evaluated per event (an allocation covers spending in its own
// event only), then the events are combined: amounts add up, and a line is
// overspent or unbudgeted when it is in any event.
function spendingLines(records: FinanceRecords, key: LineKey, split: (key: string) => Pick<SpendingLine, 'departmentId' | 'category'>) {
  const lines = new Map<string, Map<string, Cell>>()
  const cell = (id: string, eventId: string) => {
    const events = lines.get(id) ?? lines.set(id, new Map()).get(id)!
    return events.get(eventId) ?? events.set(eventId, { allocated: 0, actual: 0, committed: 0 }).get(eventId)!
  }
  for (const budget of records.budgets) for (const row of budget.allocations) cell(key(row), budget.eventId).allocated += row.amount
  for (const row of actualExpenses(records.expenses)) cell(key(row), row.eventId).actual += row.amount
  for (const row of commitmentRows(records)) cell(key(row), row.eventId).committed += row.amount
  return [...lines].map(([id, events]): SpendingLine => {
    const line = { ...split(id), allocated: 0, actual: 0, committed: 0, variance: 0, overspent: false, unbudgeted: false, unbudgetedAmount: 0 }
    for (const row of events.values()) {
      const spent = row.actual + row.committed
      line.allocated += row.allocated
      line.actual += row.actual
      line.committed += row.committed
      if (row.allocated > 0 && spent > row.allocated) line.overspent = true
      if (row.allocated === 0 && spent > 0) {
        line.unbudgeted = true
        line.unbudgetedAmount += spent
      }
    }
    return { ...line, variance: line.allocated - line.actual - line.committed }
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

// The financial business date: today's calendar date in Ghana (Africa/Accra, UTC+0
// without daylight saving), whatever the browser's time zone. The database applies
// the same rule (finance_business_date()): payment and receipt dates may not be later.
export const financeTimeZone = 'Africa/Accra'
const businessDateParts = new Intl.DateTimeFormat('en-CA', { timeZone: financeTimeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
export function financeBusinessDate(now = new Date()) {
  const part = (type: string) => businessDateParts.formatToParts(now).find((item) => item.type === type)?.value ?? ''
  return part('year') + '-' + part('month') + '-' + part('day')
}
