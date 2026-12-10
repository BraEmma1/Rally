// Unit tests for the B06 financial calculations (src/lib/financeMetrics.ts).
//   npm run test:unit
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  allocationLines, categoryLines, departmentLines, financeForEvent, financeTotals, isValidAmount, money, parseAmount, percent,
} from '../src/lib/financeMetrics.ts'

const expense = (amount, extra = {}) => ({ eventId: 'summit', departmentId: 'venue', category: 'Venue', amount, voided: false, ...extra })
const request = (amount, status, extra = {}) => ({ eventId: 'summit', departmentId: 'venue', category: 'Venue', amount, status, ...extra })
const revenue = (amount, status, extra = {}) => ({ eventId: 'summit', amount, status, voided: false, ...extra })
const records = {
  budgets: [{ eventId: 'summit', total: 1_000_000, allocations: [
    { departmentId: 'venue', category: 'Venue', amount: 600_000 },
    { departmentId: 'marketing', category: 'Marketing', amount: 200_000 },
  ] }],
  expenses: [
    expense(300_000),
    expense(150_000, { requestId: 'settled' }),
    expense(99_999, { voided: true }),
    expense(50_000, { departmentId: null, category: 'Travel' }),
  ],
  requests: [
    request(150_000, 'Settled'), request(120_000, 'Approved'), request(70_000, 'Pending'), request(40_000, 'Rejected'),
    request(30_000, 'Approved', { departmentId: 'marketing', category: 'Marketing' }),
  ],
  revenue: [revenue(400_000, 'Received'), revenue(250_000, 'Expected'), revenue(10_000, 'Received', { voided: true })],
}

test('totals follow the documented formulas', () => {
  assert.deepEqual(financeTotals(records), {
    budget: 1_000_000,
    actual: 500_000, // 300,000 + settled 150,000 + travel 50,000; the voided expense is excluded
    commitments: 150_000, // approved and unsettled only
    available: 350_000,
    utilization: 65,
    expected: 250_000,
    received: 400_000,
    net: -100_000,
    pendingRequests: 1,
    overBudget: false,
    unbudgeted: false,
  })
})

test('a settlement moves an amount from commitments to actual without double counting', () => {
  const approved = { ...records, expenses: [], requests: [request(80_000, 'Approved')] }
  const settled = { ...records, expenses: [expense(80_000)], requests: [request(80_000, 'Settled')] }
  const before = financeTotals(approved)
  const after = financeTotals(settled)
  assert.deepEqual([before.actual, before.commitments], [0, 80_000])
  assert.deepEqual([after.actual, after.commitments], [80_000, 0])
  assert.equal(before.available, after.available)
})

test('pending and rejected requests are never commitments', () => {
  const totals = financeTotals({ ...records, expenses: [], requests: [request(1, 'Pending'), request(2, 'Rejected')] })
  assert.equal(totals.commitments, 0)
  assert.equal(totals.available, 1_000_000)
})

test('overspending is flagged, not hidden', () => {
  const totals = financeTotals({ ...records, expenses: [expense(1_100_000)] })
  assert.equal(totals.available, -250_000) // 1,000,000 - 1,100,000 - 150,000 committed
  assert.equal(totals.overBudget, true)
  assert.equal(totals.utilization, 125)
})

test('spending on an event without a budget is unbudgeted, and utilization is not a number', () => {
  const totals = financeTotals({ budgets: [], expenses: [expense(5_000, { eventId: 'market' })], requests: [], revenue: [] })
  assert.equal(totals.unbudgeted, true)
  assert.equal(totals.utilization, null)
  assert.equal(totals.available, -5_000)
  assert.equal(totals.overBudget, false)
  assert.equal(percent(totals.utilization), 'No budget')
})

test('allocation lines report variance, overspending and unbudgeted spending', () => {
  const lines = allocationLines({ ...records, expenses: [...records.expenses, expense(200_000, { departmentId: 'marketing', category: 'Marketing' })] })
  const find = (departmentId, category) => lines.find((row) => row.departmentId === departmentId && row.category === category)
  assert.deepEqual(find('venue', 'Venue'), { departmentId: 'venue', category: 'Venue', allocated: 600_000, actual: 450_000,
    committed: 120_000, variance: 30_000, overspent: false, unbudgeted: false })
  assert.deepEqual(find('marketing', 'Marketing'), { departmentId: 'marketing', category: 'Marketing', allocated: 200_000,
    actual: 200_000, committed: 30_000, variance: -30_000, overspent: true, unbudgeted: false })
  assert.deepEqual(find(null, 'Travel'), { departmentId: null, category: 'Travel', allocated: 0, actual: 50_000,
    committed: 0, variance: -50_000, overspent: false, unbudgeted: true })
})

test('department and category lines aggregate the same records', () => {
  const departments = departmentLines(records)
  assert.deepEqual(departments.map((row) => [row.departmentId, row.allocated, row.actual, row.committed]), [
    ['venue', 600_000, 450_000, 120_000], ['marketing', 200_000, 0, 30_000], [null, 0, 50_000, 0],
  ])
  const categories = categoryLines(records)
  assert.deepEqual(categories.map((row) => [row.category, row.actual + row.committed]), [
    ['Venue', 570_000], ['Marketing', 30_000], ['Travel', 50_000],
  ])
  const sum = (rows) => rows.reduce((total, row) => total + row.actual + row.committed, 0)
  assert.equal(sum(departments), sum(categories))
  assert.equal(sum(departments), financeTotals(records).actual + financeTotals(records).commitments)
})

test('event scope filters every record type', () => {
  const both = { ...records, expenses: [...records.expenses, expense(7, { eventId: 'market' })], revenue: [...records.revenue, revenue(9, 'Received', { eventId: 'market' })] }
  const market = financeTotals(financeForEvent(both, 'market'))
  assert.deepEqual([market.budget, market.actual, market.received], [0, 7, 9])
  assert.equal(financeForEvent(both, ''), both)
})

test('amounts parse to whole pesewas within the safe limit', () => {
  assert.equal(parseAmount('1,250.50'), 125_050)
  assert.equal(parseAmount('0.1'), 10)
  assert.equal(parseAmount(' 42 '), 4_200)
  assert.equal(parseAmount('999999999.99'), 99_999_999_999)
  for (const value of ['', '-1', '1.234', 'abc', '1e5', '10000000000', null]) assert.ok(Number.isNaN(parseAmount(value)), String(value))
  assert.equal(isValidAmount(0), false)
  assert.equal(isValidAmount(100_000_000_000), true)
  assert.equal(isValidAmount(100_000_000_001), false)
  assert.equal(isValidAmount(1.5), false)
  assert.equal(money(125_050).replace(/\s/g, ' '), 'GHS 1,250.50')
})
