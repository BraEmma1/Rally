import { Link } from 'react-router-dom'
import { Badge } from '@/components/ui/Badge'
import type { FinanceActivity, FinanceWorkspace } from '@/lib/finance'
import {
  allocationLines, categoryLines, departmentLines, financeForEvent, financeTotals, money, percent,
  type FinanceRecords, type FinanceTotals, type SpendingLine,
} from '@/lib/financeMetrics'
import { FinanceTable } from '@/preview/finance/ui'
import { Empty, linkStyle, Metrics, Section } from '@/preview/operationsUI'
import { DepartmentLink, EventLink, financeLink, ManagerOnly, personName, shortDate, type SectionProps } from './financeUI'

export function metricRecords(data: FinanceWorkspace): FinanceRecords {
  return {
    budgets: data.budgets,
    expenses: data.expenses.map((row) => ({ ...row, voided: !!row.voided })),
    requests: data.requests,
    revenue: data.revenue.map((row) => ({ ...row, voided: !!row.voided })),
    orders: data.purchaseOrders,
  }
}

const scopedEvents = (data: FinanceWorkspace, eventId: string) => data.events.filter((event) => !eventId || event.id === eventId)

export function BudgetStatus({ totals }: { totals: FinanceTotals }) {
  if (totals.overBudget) return <Badge variant="error">Over budget</Badge>
  if (totals.unbudgeted) return <Badge variant="warning">No budget</Badge>
  if (!totals.budget) return <Badge variant="gray">No budget</Badge>
  return <Badge variant="success">Within budget</Badge>
}

// Evaluated per event: across events, a line can be both unbudgeted (in one event)
// and overspent (in another), and an allocation elsewhere never hides either.
function LineStatus({ line }: { line: SpendingLine }) {
  if (line.unbudgeted || line.overspent) return <div className="flex flex-wrap items-center gap-1">
    {line.unbudgeted && <Badge variant="warning">Unbudgeted</Badge>}
    {line.overspent && <Badge variant="error">Overspent</Badge>}
    {line.unbudgeted && line.allocated > 0 && <span className="text-xs text-gray-600">{money(line.unbudgetedAmount)} without an allocation in its event</span>}
  </div>
  if (!line.actual && !line.committed) return <Badge variant="gray">No spending</Badge>
  return <Badge variant="success">Within allocation</Badge>
}

export function FinanceAlerts({ totals, eventId }: { totals: FinanceTotals; eventId: string }) {
  const alerts = [
    totals.overBudget && (eventId ? 'Spending and outstanding commitments exceed the budget by ' + money(totals.overBudgetBy) + '.'
      : 'Spending and outstanding commitments exceed the budget of ' + totals.overBudgetEvents + ' '
        + (totals.overBudgetEvents === 1 ? 'event' : 'events') + ' by ' + money(totals.overBudgetBy) + (totals.overBudgetEvents === 1 ? '.' : ' in total.')),
    totals.unbudgeted && (eventId ? 'This event has spending or commitments but no budget.' : 'Some events have spending or commitments but no budget.'),
  ].filter(Boolean)
  return <>
    {alerts.length > 0 && <div role="status" className="space-y-1 rounded-lg border border-warning-200 bg-warning-50 p-3 text-sm text-warning-800">
      {alerts.map((text) => <p key={String(text)}>{text}</p>)}
    </div>}
    {totals.pendingRequests > 0 && <p className="text-sm text-gray-700">
      {totals.pendingRequests} expense {totals.pendingRequests === 1 ? 'request is' : 'requests are'} pending review and not yet committed.{' '}
      <Link className={linkStyle} to={financeLink('requests', eventId)}>Review requests</Link>
    </p>}
  </>
}

export function TotalsMetrics({ totals }: { totals: FinanceTotals }) {
  return <Metrics items={[
    { label: 'Total budget', value: money(totals.budget) },
    { label: 'Actual expenses', value: money(totals.actual) },
    { label: 'Outstanding commitments', value: money(totals.commitments) },
    { label: 'Available budget', value: money(totals.available) },
    { label: 'Budget utilization', value: percent(totals.utilization) },
    { label: 'Expected revenue', value: money(totals.expected) },
    { label: 'Received revenue', value: money(totals.received) },
    { label: 'Received revenue less actual expenses', value: money(totals.net) },
  ]} />
}

export const formulaNote = 'Available budget is the budget less actual expenses and outstanding commitments. Commitments are approved '
  + 'expense requests that are not yet settled and the unpaid balance of open purchase orders; pending and rejected requests, '
  + 'procurement requests and quotations are not commitments. Each supplier payment is an actual expense that reduces its order’s '
  + 'commitment by the same amount. Utilization is actual expenses plus commitments as a share of the budget.'

export function FinanceOverview({ data, eventId }: SectionProps) {
  if (!data.canManage) return <ManagerOnly />
  const records = financeForEvent(metricRecords(data), eventId)
  const totals = financeTotals(records)
  const events = scopedEvents(data, eventId)
  return <div className="space-y-5">
    <TotalsMetrics totals={totals} />
    <FinanceAlerts totals={totals} eventId={eventId} />
    <p className="text-sm text-gray-600">{formulaNote}</p>
    {eventId ? <Section title="Manage event finances">
      <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
        {[['budgets', 'Budget'], ['expenses', 'Expenses'], ['requests', 'Expense requests'], ['revenue', 'Revenue'], ['reports', 'Financial reports']]
          .map(([section, label]) => <Link key={section} to={financeLink(section, eventId)} className={linkStyle}>{label}</Link>)}
      </div>
    </Section> : <Section title="Event finances">
      {events.length ? <FinanceTable label="Event finances" headers={['Event', 'Budget', 'Actual', 'Committed', 'Available', 'Utilization', 'Status']}
        rows={events.map((event) => {
          const row = financeTotals(financeForEvent(records, event.id))
          return { id: event.id, cells: [
            <EventLink data={data} id={event.id} />, money(row.budget), money(row.actual), money(row.commitments),
            money(row.available), percent(row.utilization), <BudgetStatus totals={row} />,
          ] }
        })} /> : <Empty>No events in this organization yet.</Empty>}
    </Section>}
  </div>
}

function SpendingTable({ data, label, lines, kind }: {
  data: FinanceWorkspace; label: string; lines: SpendingLine[]; kind: 'department' | 'category' | 'allocation'
}) {
  if (!lines.length) return <Empty>No allocations or spending in this view.</Empty>
  const first = kind === 'category' ? ['Category'] : kind === 'department' ? ['Department'] : ['Department', 'Category']
  return <FinanceTable label={label} headers={[...first, 'Allocated', 'Actual', 'Committed', 'Variance', 'Status']}
    rows={lines.map((line) => ({
      id: (line.departmentId ?? '-') + '/' + (line.category ?? '-'),
      cells: [
        ...(kind === 'category' ? [line.category] : [<DepartmentLink data={data} id={line.departmentId} />]),
        ...(kind === 'allocation' ? [line.category] : []),
        money(line.allocated), money(line.actual), money(line.committed),
        <span className={line.variance < 0 ? 'font-medium text-error-700' : undefined}>{money(line.variance)}</span>,
        <LineStatus line={line} />,
      ],
    }))} />
}

const actionLabels: Record<string, string> = {
  created: 'Created', updated: 'Updated', corrected: 'Corrected', voided: 'Voided', submitted: 'Submitted',
  approved: 'Approved', rejected: 'Rejected', settled: 'Settled', reopened: 'Reopened after a voided settlement', received: 'Received',
}
const entityLabels = { budget: 'Budget', expense: 'Expense', request: 'Expense request', revenue: 'Revenue' }

export function activityText(data: FinanceWorkspace, row: FinanceActivity) {
  const description = (row.after?.description ?? row.before?.description) as string | undefined
  return entityLabels[row.entity] + (row.entity === 'budget' ? ' · ' + (data.events.find((event) => event.id === row.eventId)?.name ?? 'Event')
    : description ? ' · ' + description : '')
}

export function ActivityTable({ data, rows, label = 'Financial activity' }: { data: FinanceWorkspace; rows: FinanceActivity[]; label?: string }) {
  if (!rows.length) return <Empty>No financial activity yet.</Empty>
  return <FinanceTable label={label} headers={['When', 'Record', 'Action', 'By', 'Reason or comment']}
    rows={rows.map((row) => ({ id: row.id, cells: [
      <span className="whitespace-nowrap">{shortDate(row.at)} {row.at.slice(11, 16)}</span>,
      <span className="break-words">{activityText(data, row)}</span>,
      actionLabels[row.action] ?? row.action, personName(data, row.actorId),
      row.reason ? <span className="whitespace-pre-wrap break-words">{row.reason}</span> : <span className="text-gray-500">—</span>,
    ] }))} />
}

export function FinancialReports({ data, eventId }: SectionProps) {
  if (!data.canManage) return <ManagerOnly />
  const records = financeForEvent(metricRecords(data), eventId)
  const events = scopedEvents(data, eventId)
  const activity = data.activity.filter((row) => !eventId || row.eventId === eventId)
  return <div className="space-y-5">
    <p className="text-sm text-gray-600">{formulaNote} Variance is the allocation less actual expenses and commitments.</p>
    <Section title="Budget variance by event">
      {events.length ? <FinanceTable label="Budget variance by event" headers={['Event', 'Budget', 'Actual', 'Committed', 'Available', 'Utilization', 'Status']}
        rows={events.map((event) => {
          const row = financeTotals(financeForEvent(records, event.id))
          return { id: event.id, cells: [
            <EventLink data={data} id={event.id} />, money(row.budget), money(row.actual), money(row.commitments),
            <span className={row.available < 0 ? 'font-medium text-error-700' : undefined}>{money(row.available)}</span>,
            percent(row.utilization), <BudgetStatus totals={row} />,
          ] }
        })} /> : <Empty>No events in this view.</Empty>}
    </Section>
    <Section title="Department expenditure">
      <SpendingTable data={data} kind="department" label="Department expenditure" lines={departmentLines(records)} />
    </Section>
    <Section title="Category expenditure">
      <SpendingTable data={data} kind="category" label="Category expenditure" lines={categoryLines(records)} />
    </Section>
    <Section title="Allocation variances">
      <p className="mb-3 text-sm text-gray-600">Each event is checked against its own allocations. Unbudgeted lines have spending or commitments in an event without an allocation there for that department and category; overspent lines exceed an event’s allocation.</p>
      <SpendingTable data={data} kind="allocation" label="Allocation variances" lines={allocationLines(records)} />
    </Section>
    <Section title="Revenue against expenses">
      {events.length ? <FinanceTable label="Revenue against expenses" headers={['Event', 'Expected revenue', 'Received revenue', 'Actual expenses', 'Received less actual']}
        rows={events.map((event) => {
          const row = financeTotals(financeForEvent(records, event.id))
          return { id: event.id, cells: [
            <EventLink data={data} id={event.id} />, money(row.expected), money(row.received), money(row.actual),
            <span className={row.net < 0 ? 'font-medium text-error-700' : undefined}>{money(row.net)}</span>,
          ] }
        })} /> : <Empty>No events in this view.</Empty>}
    </Section>
    <Section title="Financial activity">
      <p className="mb-3 text-sm text-gray-600">Every financial change, newest first, with who made it and why. Showing up to the latest {data.activity.length >= 200 ? 200 : data.activity.length} entries.</p>
      <ActivityTable data={data} rows={activity} />
    </Section>
  </div>
}
