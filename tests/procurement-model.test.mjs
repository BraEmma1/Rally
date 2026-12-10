// Unit tests for the B07 procurement calculations (src/lib/procurementModel.ts) and
// purchase-order commitments in the Finance calculations (src/lib/financeMetrics.ts).
//   npm run test:unit
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  compareQuotes, deliveryState, isValidQuantity, orderStage, outstandingBalance, outstandingCommitment, parseQuantity, paymentState,
  procurementServices, procurementTotals, remainingUnits, serviceFinanceCategory,
} from '../src/lib/procurementModel.ts'
import { allocationLines, categoryLines, departmentLines, financeForEvent, financeTotals } from '../src/lib/financeMetrics.ts'

const order = (extra = {}) => ({ eventId: 'summit', quantity: 10, total: 1_000_000, delivered: 0, paid: 0, status: 'Open', ...extra })

test('every service maps to the Finance category the database uses', () => {
  assert.deepEqual(procurementServices.map((service) => [service, serviceFinanceCategory[service]]), [
    ['Catering', 'Hospitality'], ['Audiovisual', 'Production'], ['Venues', 'Venue'], ['Printing', 'Marketing'],
    ['Branding', 'Marketing'], ['Security', 'Venue'], ['Photography', 'Production'], ['Logistics', 'Travel'],
  ])
})

test('quantities are whole numbers from 1 to 1,000,000', () => {
  for (const value of [1, 12, 1_000_000]) assert.ok(isValidQuantity(value))
  for (const value of [0, -1, 1.5, 1_000_001, NaN]) assert.ok(!isValidQuantity(value))
  assert.equal(parseQuantity(' 1,200 '), 1200)
  for (const value of ['1.5', '-2', 'ten', '', null]) assert.ok(Number.isNaN(parseQuantity(value)))
})

test('an open order commits its unpaid balance; payments move money from commitment to actual', () => {
  assert.equal(outstandingCommitment(order()), 1_000_000)
  // A deposit before delivery.
  const deposit = order({ paid: 300_000 })
  assert.equal(outstandingCommitment(deposit) + deposit.paid, 1_000_000)
  assert.equal(outstandingBalance(deposit), 700_000)
  assert.equal(remainingUnits(deposit), 10)
  assert.equal(outstandingCommitment(order({ status: 'Closed', delivered: 10, paid: 1_000_000 })), 0)
  // A cancelled order commits and owes nothing further; what was paid stays paid.
  const cancelled = order({ status: 'Cancelled', delivered: 4, paid: 300_000 })
  assert.deepEqual([outstandingCommitment(cancelled), outstandingBalance(cancelled), remainingUnits(cancelled)], [0, 0, 0])
})

test('order stages describe partial deliveries and payments', () => {
  assert.equal(orderStage(order()), 'Awaiting delivery')
  assert.equal(orderStage(order({ paid: 200_000 })), 'Awaiting delivery · partially paid')
  assert.equal(orderStage(order({ delivered: 4 })), 'Partially delivered')
  assert.equal(orderStage(order({ delivered: 10, paid: 500_000 })), 'Delivered · partially paid')
  assert.equal(orderStage(order({ delivered: 10 })), 'Delivered · unpaid')
  assert.equal(orderStage(order({ status: 'Closed', delivered: 10, paid: 1_000_000 })), 'Closed')
  assert.equal(orderStage(order({ status: 'Cancelled' })), 'Cancelled')
  assert.equal(deliveryState(order({ delivered: 10 })), 'Delivered')
  assert.equal(paymentState(order({ paid: 1_000_000 })), 'Paid')
})

test('quotations compare cheapest first, skip voided ones and flag shortfalls', () => {
  const quotes = [
    { id: 'b', supplierId: 's2', quantity: 12, total: 720_000, deliveryOn: '2099-01-05', voided: null },
    { id: 'a', supplierId: 's1', quantity: 12, total: 600_000, deliveryOn: '2099-01-09', voided: null },
    { id: 'c', supplierId: 's3', quantity: 10, total: 500_000, deliveryOn: '2099-01-02', voided: { at: 'x', by: 'y', reason: 'Withdrawn' } },
    { id: 'd', supplierId: 's4', quantity: 11, total: 600_000, deliveryOn: '2099-01-07', voided: null },
  ]
  const rows = compareQuotes(quotes, { quantity: 12, estimatedCost: 680_000 })
  assert.deepEqual(rows.map((row) => row.quote.id), ['d', 'a', 'b'])
  assert.deepEqual(rows.map((row) => row.lowest), [true, true, false])
  assert.deepEqual(rows.map((row) => row.earliest), [false, false, true])
  assert.deepEqual(rows.map((row) => row.shortQuantity), [true, false, false])
  assert.deepEqual(rows.map((row) => row.againstEstimate), [-80_000, -80_000, 40_000])
  assert.deepEqual(rows.map((row) => row.unitPrice), [54_545, 50_000, 60_000])
  assert.deepEqual(compareQuotes([], { quantity: 1, estimatedCost: 1 }), [])
})

test('overview totals count requests and open orders, scoped to an event', () => {
  const records = {
    suppliers: [{ active: true }, { active: false }, { active: true }],
    requests: [
      { eventId: 'summit', status: 'Pending' }, { eventId: 'summit', status: 'Approved' }, { eventId: 'market', status: 'Pending' },
      { eventId: 'summit', status: 'Ordered' }, { eventId: 'summit', status: 'Cancelled' },
    ],
    orders: [
      order({ paid: 300_000 }), order({ eventId: 'market', delivered: 10, paid: 0 }),
      order({ status: 'Closed', delivered: 10, paid: 1_000_000 }), order({ status: 'Cancelled', paid: 100_000 }),
    ],
  }
  assert.deepEqual(procurementTotals(records), {
    activeSuppliers: 2, pendingRequests: 2, awaitingOrder: 1, openOrders: 2, outstandingDeliveries: 1,
    outstandingPayments: 1_700_000, committed: 1_700_000, paid: 1_400_000,
  })
  assert.deepEqual(procurementTotals(records, 'summit'), {
    activeSuppliers: 2, pendingRequests: 1, awaitingOrder: 1, openOrders: 1, outstandingDeliveries: 1,
    outstandingPayments: 700_000, committed: 700_000, paid: 1_400_000,
  })
})

// ---- Finance: purchase orders are commitments, their payments actual expenses -----------

const financeRecords = (orders, expenses = []) => ({
  budgets: [{ eventId: 'summit', total: 2_000_000, allocations: [{ departmentId: 'logistics', category: 'Travel', amount: 1_000_000 }] }],
  expenses,
  requests: [],
  revenue: [],
  orders,
})
const poOrder = (extra = {}) => ({ eventId: 'summit', departmentId: 'logistics', category: 'Travel', total: 1_200_000, paid: 0, status: 'Open', ...extra })
const payment = (amount, extra = {}) => ({ eventId: 'summit', departmentId: 'logistics', category: 'Travel', amount, voided: false, ...extra })

test('issuing an order commits its total; requests and quotations are not commitments', () => {
  const totals = financeTotals(financeRecords([poOrder()]))
  assert.deepEqual([totals.actual, totals.commitments, totals.available, totals.utilization], [0, 1_200_000, 800_000, 60])
  assert.equal(financeTotals(financeRecords([])).commitments, 0)
})

test('each supplier payment reduces the commitment and increases actual expenses by the same amount', () => {
  for (const paid of [0, 300_000, 1_200_000]) {
    const totals = financeTotals(financeRecords([poOrder({ paid, status: paid === 1_200_000 ? 'Closed' : 'Open' })],
      paid ? [payment(paid)] : []))
    assert.equal(totals.actual, paid)
    assert.equal(totals.actual + totals.commitments, 1_200_000, 'counted exactly once at ' + paid)
  }
  // A voided payment is neither actual nor paid: the commitment returns.
  const voided = financeTotals(financeRecords([poOrder()], [payment(300_000, { voided: true })]))
  assert.deepEqual([voided.actual, voided.commitments], [0, 1_200_000])
})

test('a cancelled order commits nothing further but keeps what was paid as actual expenses', () => {
  const totals = financeTotals(financeRecords([poOrder({ status: 'Cancelled', paid: 300_000 })], [payment(300_000)]))
  assert.deepEqual([totals.actual, totals.commitments], [300_000, 0])
})

test('order commitments reach event, department, category and allocation variances', () => {
  const records = financeRecords([poOrder({ paid: 200_000 }), poOrder({ eventId: 'market', departmentId: 'marketing', category: 'Marketing', total: 50_000 })],
    [payment(200_000)])
  const [line] = allocationLines(financeForEvent(records, 'summit'))
  assert.deepEqual([line.allocated, line.actual, line.committed, line.variance, line.overspent], [1_000_000, 200_000, 1_000_000, -200_000, true])
  assert.deepEqual(departmentLines(records).map((row) => [row.departmentId, row.committed]), [['logistics', 1_000_000], ['marketing', 50_000]])
  assert.deepEqual(categoryLines(records).map((row) => [row.category, row.committed, row.unbudgeted]), [['Travel', 1_000_000, false], ['Marketing', 50_000, true]])
  const totals = financeTotals(records)
  assert.equal(totals.unbudgeted, true, 'the market event has a commitment but no budget')
  assert.equal(financeTotals(financeForEvent(records, 'market')).commitments, 50_000)
  assert.equal(financeTotals(financeForEvent(records, 'summit')).overBudget, false)
})

test('records without purchase orders behave exactly as before', () => {
  const { orders, ...withoutOrders } = financeRecords([])
  assert.deepEqual(orders, [])
  assert.deepEqual(financeTotals(withoutOrders), financeTotals(financeRecords([])))
  assert.equal(financeForEvent(withoutOrders, 'summit').orders, undefined)
})
