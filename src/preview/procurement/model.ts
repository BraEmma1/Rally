import { canManageFinance, isPositive, sum, type Category } from '../finance/model'
import type { Workspace } from '../operationsModel'

export const services = ['Catering', 'Audiovisual', 'Venues', 'Printing', 'Branding', 'Security', 'Photography', 'Logistics'] as const
export type Service = typeof services[number]
export const expenseCategory: Record<Service, Category> = {
  Catering: 'Hospitality', Audiovisual: 'Production', Venues: 'Venue', Printing: 'Marketing',
  Branding: 'Marketing', Security: 'Venue', Photography: 'Production', Logistics: 'Travel',
}

export interface Vendor {
  id: string
  name: string
  category: Service
  city: string
  contact: string
  email: string
  phone: string
  active: boolean
}
export interface RequestFields {
  title: string
  eventId: string
  departmentId: string
  category: Service
  quantity: number
  estimatedCost: number
  requiredDate: string
  instructions: string
}
export interface ProcurementRequest extends RequestFields {
  id: string
  personId: string
  status: 'Pending' | 'Approved' | 'Rejected'
  selectedQuoteId?: string
  reviewerId?: string
  comment?: string
}
export interface Quote {
  id: string
  requestId: string
  vendorId: string
  total: number
  deliveryDate: string
  terms: string
}
interface Transaction {
  id: string
  date: string
  personId: string
  note: string
}
export interface Order {
  id: string
  number: string
  requestId: string
  quoteId: string
  vendorId: string
  eventId: string
  departmentId: string
  category: Service
  personId: string
  title: string
  total: number
  quantity: number
  deliveryDate: string
  terms: string
  date: string
  deliveries: (Transaction & { quantity: number })[]
  payments: (Transaction & { amount: number })[]
}
export interface ProcurementState {
  vendors: Vendor[]
  requests: ProcurementRequest[]
  quotes: Quote[]
  orders: Order[]
}
export type ProcurementAction =
  | { type: 'vendor'; vendor: Vendor }
  | { type: 'request'; id: string; fields: RequestFields }
  | { type: 'review'; id: string; approved: boolean; comment: string }
  | { type: 'quote'; quote: Quote }
  | { type: 'select'; requestId: string; quoteId: string }
  | { type: 'order'; id: string; requestId: string; date: string }
  | { type: 'delivery'; id: string; orderId: string; quantity: number; date: string; note: string }
  | { type: 'payment'; id: string; orderId: string; amount: number; date: string; note: string }

export const validQuantity = (value: number) => Number.isInteger(value) && value > 0 && value <= 1_000_000
export const orderedQuantity = (order: Order) => sum(order.deliveries, (row) => row.quantity)
export const paidAmount = (order: Order) => sum(order.payments, (row) => row.amount)
export const outstandingAmount = (order: Order) => order.total - paidAmount(order)
export function orderStatus(order: Order) {
  const delivered = orderedQuantity(order)
  if (delivered === order.quantity) return outstandingAmount(order) === 0 ? 'Closed' : 'Delivered'
  return delivered ? 'Partially delivered' : 'Ordered'
}

export function procurementForEvent(state: ProcurementState, eventId: string): ProcurementState {
  if (!eventId) return state
  const requests = state.requests.filter((row) => row.eventId === eventId)
  const orders = state.orders.filter((row) => row.eventId === eventId)
  const requestIds = new Set(requests.map((row) => row.id))
  return { ...state, requests, orders, quotes: state.quotes.filter((row) => requestIds.has(row.requestId)) }
}

export function changeProcurement(data: Workspace, action: ProcurementAction): ProcurementState {
  const state = data.procurement
  const manager = canManageFinance(data)
  if (!manager && action.type !== 'request') return state

  switch (action.type) {
    case 'vendor': {
      const row = action.vendor
      if (!row.name.trim() || !row.city.trim() || !row.contact.trim() || !row.email.trim() || !services.includes(row.category)) return state
      return { ...state, vendors: state.vendors.some((vendor) => vendor.id === row.id)
        ? state.vendors.map((vendor) => vendor.id === row.id ? row : vendor)
        : [row, ...state.vendors] }
    }
    case 'request': {
      const row = action.fields
      if (!row.title.trim() || !row.requiredDate || !validQuantity(row.quantity) || !isPositive(row.estimatedCost)
        || !services.includes(row.category) || !data.events.some((event) => event.id === row.eventId)
        || !data.departments.some((department) => department.id === row.departmentId)
        || state.requests.some((request) => request.id === action.id)) return state
      return { ...state, requests: [{ ...row, id: action.id, personId: data.personId, status: 'Pending' }, ...state.requests] }
    }
    case 'review': {
      const row = state.requests.find((item) => item.id === action.id)
      if (row?.status !== 'Pending' || row.personId === data.personId || !action.comment.trim()) return state
      return { ...state, requests: state.requests.map((item) => item.id === row.id
        ? { ...item, status: action.approved ? 'Approved' : 'Rejected', reviewerId: data.personId, comment: action.comment.trim() }
        : item) }
    }
    case 'quote': {
      const row = action.quote
      const request = state.requests.find((item) => item.id === row.requestId)
      if (!request || request.status === 'Rejected' || state.orders.some((order) => order.requestId === row.requestId)
        || !state.vendors.some((vendor) => vendor.id === row.vendorId && vendor.active && vendor.category === request.category)
        || !isPositive(row.total) || !row.deliveryDate || !row.terms.trim() || state.quotes.some((item) => item.id === row.id)) return state
      return { ...state, quotes: [...state.quotes, row] }
    }
    case 'select': {
      const request = state.requests.find((item) => item.id === action.requestId)
      const quote = state.quotes.find((row) => row.id === action.quoteId && row.requestId === action.requestId)
      if (!quote || request?.status === 'Rejected' || !request || state.orders.some((order) => order.requestId === request.id)
        || !state.vendors.some((vendor) => vendor.id === quote.vendorId && vendor.active)) return state
      return { ...state, requests: state.requests.map((row) => row.id === request.id ? { ...row, selectedQuoteId: quote.id } : row) }
    }
    case 'order': {
      const request = state.requests.find((row) => row.id === action.requestId)
      const quote = state.quotes.find((row) => row.id === request?.selectedQuoteId && row.requestId === action.requestId)
      if (request?.status !== 'Approved' || !quote || !action.date || state.orders.some((row) => row.requestId === request.id)
        || !state.vendors.some((vendor) => vendor.id === quote.vendorId && vendor.active)) return state
      const { eventId, departmentId, category, title, quantity } = request
      const order: Order = {
        id: action.id, number: 'PO-' + String(state.orders.length + 1).padStart(3, '0'), requestId: request.id,
        quoteId: quote.id, vendorId: quote.vendorId, eventId, departmentId, category, title, quantity,
        personId: data.personId, date: action.date, deliveryDate: quote.deliveryDate, terms: quote.terms,
        total: quote.total, deliveries: [], payments: [],
      }
      return { ...state, orders: [order, ...state.orders] }
    }
    case 'delivery':
    case 'payment': {
      const order = state.orders.find((row) => row.id === action.orderId)
      if (!order || !action.date) return state
      const entry = { id: action.id, date: action.date, personId: data.personId, note: action.note.trim() }
      let next: Order
      if (action.type === 'delivery') {
        if (!validQuantity(action.quantity) || action.quantity > order.quantity - orderedQuantity(order)
          || order.deliveries.some((row) => row.id === entry.id)) return state
        next = { ...order, deliveries: [...order.deliveries, { ...entry, quantity: action.quantity }] }
      } else {
        if (!isPositive(action.amount) || action.amount > outstandingAmount(order)
          || order.payments.some((row) => row.id === entry.id)) return state
        next = { ...order, payments: [...order.payments, { ...entry, amount: action.amount }] }
      }
      return { ...state, orders: state.orders.map((row) => row.id === order.id ? next : row) }
    }
  }
}
