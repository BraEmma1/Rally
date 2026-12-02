import { completion, dateIn, overdue, type Workspace } from '../operationsModel'
import { financeForEvent, financeTotals, sum, type FinanceState } from '../finance/model'
import { financeWithPurchases } from '../procurement/financeAdapter'
import { orderStatus, outstandingAmount, paidAmount } from '../procurement/model'
import { availableStock, peakAllocated, readiness } from '../logistics/model'
import type { Cohort } from './history'

export interface Filters { eventId: string; from: string; to: string }
export const inRange = (date: string, { from, to }: Filters) => (!from || date >= from) && (!to || date <= to)
export const rate = (part: number, total: number) => total ? Math.round(part / total * 100) : null
export const percent = (value: number | null) => value === null ? '—' : value + '%'
export const integer = (value: number) => value.toLocaleString('en-GH')
export const dateScopeNote = 'Dates filter scheduled events, registration cohorts, dated financial entries and report activity. Current budgets, commitments, operational metrics and sponsorship obligations follow the event selection.'
export const historyNote = 'Simulated history. Registration, attendance, engagement, partnership details and evaluation use fictional scenarios, including outcomes for upcoming demo events.'
export const sourceNote = 'Derived from Demo Mode. Financial, department, task, approval and logistics figures update as the workspace changes.'

export function attendance(rows: Cohort[]) {
  const registrations = sum(rows, (row) => row.registrations)
  const attended = sum(rows, (row) => row.attended)
  const sessions = sum(rows, (row) => row.sessionParticipants)
  const networking = sum(rows, (row) => row.networked)
  return { registrations, attended, sessions, networking, noShows: registrations - attended, attendanceRate: rate(attended, registrations) }
}

export function series(cohorts: Cohort[], group: (row: Cohort) => string) {
  const grouped = new Map<string, Cohort[]>()
  for (const row of cohorts) {
    const key = group(row)
    const current = grouped.get(key)
    if (current) current.push(row)
    else grouped.set(key, [row])
  }
  return [...grouped].map(([label, rows]) => ({ label, ...attendance(rows) }))
}

function financeForPeriod(full: FinanceState, eventId: string, filters: Filters) {
  const snapshot = financeForEvent(full, eventId)
  const period = {
    ...snapshot,
    expenses: snapshot.expenses.filter((row) => inRange(row.date, filters)),
    revenue: snapshot.revenue.filter((row) => inRange(row.date, filters)),
  }
  // Commitments use the full settlement ledger even when the payment occurred
  // outside the selected period. An earlier payment must never reopen a request.
  const { commitments, available } = financeTotals(snapshot)
  return { period, totals: { ...financeTotals(period), commitments, available } }
}

export function analytics(data: Workspace, filters: Filters) {
  const inEvent = (row: { eventId: string }) => !filters.eventId || row.eventId === filters.eventId
  const events = data.events.filter((event) => !filters.eventId || event.id === filters.eventId)
  const datedEvents = events.filter((event) => inRange(event.date, filters))
  const cohorts = data.analyticsHistory.cohorts.filter((row) => inEvent(row) && inRange(row.date, filters))
  const partners = data.analyticsHistory.partners.filter(inEvent)
  const finance = financeWithPurchases(data)
  const accounts = financeForPeriod(finance, filters.eventId, filters)
  const orders = data.procurement.orders.filter(inEvent)
  const tasks = data.tasks.filter(inEvent)
  const pending = data.submissions.filter((row) => row.status === 'Pending' && tasks.some((task) => task.id === row.taskId))
  const today = dateIn(0)
  const resources = data.logistics.resources.map((item) => {
    const reservations = data.logistics.allocations.filter((row) => row.resourceId === item.id && inEvent(row))
    const reserved = sum(reservations.filter((row) => row.start <= today && row.end >= today), (row) => row.quantity)
    const dates = { start: today, end: today }
    return { item, reserved, peak: peakAllocated(reservations), scheduled: reservations.length, available: availableStock(data.logistics, item, dates) }
  })
  const eventRows = events.map((event) => {
    const bookings = data.logistics.bookings.filter((booking) => booking.eventId === event.id)
    const hallIds = new Set(bookings.map((booking) => booking.hallId))
    const capacity = sum(data.logistics.venues.flatMap((venue) => venue.halls).filter((hall) => hallIds.has(hall.id)), (hall) => hall.capacity)
    return {
      event, traffic: attendance(cohorts.filter((row) => row.eventId === event.id)), capacity,
      finance: financeForPeriod(finance, event.id, filters).totals, readiness: readiness(data, event.id),
    }
  })
  const departmentRows = data.departments.map((department) => {
    const assigned = tasks.filter((task) => task.departmentId === department.id)
    const memberships = department.members.length
    return {
      department, memberships, assigned: assigned.length, completed: assigned.filter((row) => row.status === 'Completed').length,
      completion: completion(assigned), overdue: assigned.filter(overdue).length,
      pending: pending.filter((row) => assigned.some((task) => task.id === row.taskId)).length,
      expenses: sum(accounts.period.expenses.filter((row) => row.departmentId === department.id), (row) => row.amount),
    }
  })
  const workload = data.people.map((person) => {
    const assigned = tasks.filter((row) => row.personId === person.id)
    const open = assigned.filter((row) => row.status !== 'Completed')
    return { person, open: open.length, overdue: open.filter(overdue).length, review: open.filter((row) => row.status === 'In Review').length }
  }).filter((row) => row.open).sort((a, b) => b.open - a.open || b.overdue - a.overdue)
  const sponsorship = financeTotals({ ...accounts.period, revenue: accounts.period.revenue.filter((row) => row.source === 'Sponsorship') })
  const packages = [...new Set(partners.map((row) => row.package))].map((name) => {
    const rows = partners.filter((row) => row.package === name)
    const revenue = accounts.period.revenue.filter((entry) => entry.source === 'Sponsorship' && rows.some((row) => row.financeRevenueId === entry.id && row.eventId === entry.eventId))
    const totals = financeTotals({ ...accounts.period, revenue })
    const obligations = rows.flatMap((row) => row.obligations)
    return { name, active: rows.filter((row) => row.active).length, received: totals.received, expected: totals.expected,
      fulfilled: obligations.filter((row) => row.fulfilled).length, obligations: obligations.length }
  })
  const obligations = partners.flatMap((partner) => partner.obligations.map((row) => ({ ...row, partner })))
  return {
    events, datedEvents, eventRows, cohorts, traffic: attendance(cohorts), accounts, orders,
    outstandingPayments: sum(orders, outstandingAmount), tasks, pending, taskCompletion: completion(tasks), overdueTasks: tasks.filter(overdue),
    resources, departmentRows, workload, partners, packages, obligations, sponsorship,
    sponsors: partners.filter((row) => row.active && row.package !== 'Exhibitor'),
    exhibitors: partners.filter((row) => row.active && row.exhibits),
    evaluations: data.analyticsHistory.evaluations.filter((row) => inEvent(row) && datedEvents.some((event) => event.id === row.eventId)),
    procurementRows: orders.filter((order) => inRange(order.date, filters)).map((order) => ({
      order, paid: paidAmount(order), outstanding: outstandingAmount(order), status: orderStatus(order),
    })),
  }
}

export type Analytics = ReturnType<typeof analytics>
