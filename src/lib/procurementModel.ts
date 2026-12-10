// B07 procurement calculations. Pure functions over the records the caller may read;
// amounts are integer GHS minor units (pesewas), as in Finance. Unit tested in
// tests/procurement-model.test.mjs.
//
// - A request and its quotations are never commitments. An issued purchase order is:
//   while open, its unpaid balance is an outstanding Finance commitment, and each
//   supplier payment is an actual Finance expense, so a payment moves its amount from
//   commitment to actual expense and never counts it twice.
// - A cancelled order commits nothing further; what was already paid stays an actual
//   expense. A closed order is fully delivered and fully paid.
import type { FinanceCategory } from './financeMetrics'

export const procurementServices = ['Catering', 'Audiovisual', 'Venues', 'Printing', 'Branding', 'Security', 'Photography', 'Logistics'] as const
export type ProcurementService = typeof procurementServices[number]
// The Finance category each service's spending is reported under (fixed by the database).
export const serviceFinanceCategory: Record<ProcurementService, FinanceCategory> = {
  Catering: 'Hospitality', Audiovisual: 'Production', Venues: 'Venue', Printing: 'Marketing',
  Branding: 'Marketing', Security: 'Venue', Photography: 'Production', Logistics: 'Travel',
}

export type ProcurementRequestStatus = 'Pending' | 'Approved' | 'Rejected' | 'Ordered' | 'Cancelled'
export type PurchaseOrderStatus = 'Open' | 'Closed' | 'Cancelled'

export const maxQuantity = 1_000_000
export const isValidQuantity = (value: number) => Number.isSafeInteger(value) && value > 0 && value <= maxQuantity

// A whole quantity typed into a form, or NaN.
export function parseQuantity(value: FormDataEntryValue | string | null) {
  const raw = typeof value === 'string' ? value.trim().replace(/,/g, '') : ''
  return /^\d{1,7}$/.test(raw) ? Number(raw) : NaN
}

export interface OrderProgress {
  quantity: number
  total: number
  delivered: number
  paid: number
  status: PurchaseOrderStatus
}

export const remainingUnits = (order: OrderProgress) => order.status === 'Cancelled' ? 0 : Math.max(order.quantity - order.delivered, 0)
// What is still owed to the supplier. A cancelled order owes nothing further.
export const outstandingBalance = (order: OrderProgress) => order.status === 'Cancelled' ? 0 : Math.max(order.total - order.paid, 0)
// The Finance commitment: the unpaid balance of an open order.
export const outstandingCommitment = (order: OrderProgress) => order.status === 'Open' ? Math.max(order.total - order.paid, 0) : 0

export function deliveryState(order: OrderProgress) {
  if (order.delivered >= order.quantity) return 'Delivered'
  return order.delivered > 0 ? 'Partially delivered' : 'Awaiting delivery'
}

export function paymentState(order: OrderProgress) {
  if (order.paid >= order.total) return 'Paid'
  return order.paid > 0 ? 'Partially paid' : 'Unpaid'
}

// One label for an order's position in its lifecycle.
export function orderStage(order: OrderProgress) {
  if (order.status === 'Cancelled') return 'Cancelled'
  if (order.status === 'Closed') return 'Closed'
  const delivery = deliveryState(order)
  const payment = paymentState(order)
  if (delivery === 'Delivered') return 'Delivered · ' + payment.toLowerCase()
  if (payment === 'Unpaid') return delivery
  return delivery + ' · ' + payment.toLowerCase()
}

export interface QuoteRecord {
  id: string
  supplierId: string
  quantity: number
  total: number
  deliveryOn: string
  // Truthy when the quotation was voided (a flag or the void record itself).
  voided: unknown
}

export interface QuoteComparison<T extends QuoteRecord> {
  quote: T
  // Whole pesewas per unit, rounded half up.
  unitPrice: number
  // Quoted total less the request's estimate (negative: under the estimate).
  againstEstimate: number
  lowest: boolean
  earliest: boolean
  // The quotation does not cover the quantity requested.
  shortQuantity: boolean
}

// The live quotations for a request, cheapest first (then earliest delivery), with
// the comparisons an approver needs. Voided quotations are not compared.
export function compareQuotes<T extends QuoteRecord>(quotes: T[], request: { quantity: number; estimatedCost: number }): QuoteComparison<T>[] {
  const live = quotes.filter((quote) => !quote.voided)
    .sort((a, b) => a.total - b.total || a.deliveryOn.localeCompare(b.deliveryOn) || a.id.localeCompare(b.id))
  const lowest = Math.min(...live.map((quote) => quote.total))
  const earliest = live.map((quote) => quote.deliveryOn).sort()[0]
  return live.map((quote) => ({
    quote,
    unitPrice: Math.round(quote.total / quote.quantity),
    againstEstimate: quote.total - request.estimatedCost,
    lowest: quote.total === lowest,
    earliest: quote.deliveryOn === earliest,
    shortQuantity: quote.quantity < request.quantity,
  }))
}

export interface OverviewRecords {
  suppliers: { active: boolean }[]
  requests: { eventId: string; status: ProcurementRequestStatus }[]
  orders: (OrderProgress & { eventId: string })[]
}

export interface ProcurementOverviewTotals {
  activeSuppliers: number
  pendingRequests: number
  // Approved and waiting for a purchase order.
  awaitingOrder: number
  openOrders: number
  outstandingDeliveries: number
  outstandingPayments: number
  committed: number
  paid: number
}

export function procurementTotals(records: OverviewRecords, eventId = ''): ProcurementOverviewTotals {
  const requests = records.requests.filter((row) => !eventId || row.eventId === eventId)
  const orders = records.orders.filter((row) => !eventId || row.eventId === eventId)
  const open = orders.filter((row) => row.status === 'Open')
  return {
    activeSuppliers: records.suppliers.filter((row) => row.active).length,
    pendingRequests: requests.filter((row) => row.status === 'Pending').length,
    awaitingOrder: requests.filter((row) => row.status === 'Approved').length,
    openOrders: open.length,
    outstandingDeliveries: open.filter((row) => remainingUnits(row) > 0).length,
    outstandingPayments: open.reduce((sum, row) => sum + outstandingBalance(row), 0),
    committed: orders.reduce((sum, row) => sum + outstandingCommitment(row), 0),
    paid: orders.reduce((sum, row) => sum + row.paid, 0),
  }
}
