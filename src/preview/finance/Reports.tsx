import { financeWithPurchases } from '../procurement/financeAdapter'
import { PreviewLink } from '../previewRouting'
import { Empty, linkStyle, Metrics, Section } from '../operationsUI'
import type { Workspace } from '../operationsModel'
import { financeForEvent, financeTotals, money, outstandingCosts, sum } from './model'
import { DepartmentLink, EventLink, FinanceTable, financePath } from './ui'

export function FinanceOverview({ data, eventId = '' }: { data: Workspace; eventId?: string }) {
  const scope = financeForEvent(financeWithPurchases(data), eventId)
  const totals = financeTotals(scope)
  const events = data.events.filter((event) => !eventId || event.id === eventId)
  return <div className="space-y-5">
    <Metrics items={[
      { label: 'Total budget', value: money(totals.budget) },
      { label: 'Received revenue', value: money(totals.received) },
      { label: 'Actual expenses', value: money(totals.actual) },
      { label: 'Outstanding commitments', value: money(totals.commitments) },
      { label: 'Available balance', value: money(totals.available) },
      { label: 'Expected revenue', value: money(totals.expected) },
    ]} />
    <p className="text-sm text-gray-600">Available balance is the budget less paid expenses and unpaid commitments from approved expense requests and purchase orders.</p>
    {eventId ? <Section title="Manage event finances">
      <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
        {[
          ['budgets', 'Budget'], ['expenses', 'Expenses'], ['requests', 'Expense requests'],
          ['revenue', 'Revenue'], ['reports', 'Financial reports'],
        ].map(([section, label]) => <PreviewLink key={section} to={financePath(section, eventId)} className={linkStyle}>{label}</PreviewLink>)}
      </div>
    </Section> : <Section title="Event finances">
      <FinanceTable label="Event finances" headers={['Event', 'Budget', 'Received', 'Paid', 'Committed', 'Available']}
        rows={events.map((event) => {
          const row = financeTotals(financeForEvent(scope, event.id))
          return { id: event.id, cells: [
            <EventLink data={data} id={event.id} />, money(row.budget), money(row.received), money(row.actual),
            money(row.commitments), money(row.available),
          ] }
        })} />
    </Section>}
  </div>
}

export function FinancialReports({ data, eventId }: { data: Workspace; eventId: string }) {
  const scope = financeForEvent(financeWithPurchases(data), eventId)
  const outstanding = outstandingCosts(scope)
  const events = data.events.filter((event) => !eventId || event.id === eventId)
  const allocations = scope.budgets.flatMap((budget) => budget.allocations)
  const departments = data.departments.map((department) => {
    const planned = sum(allocations.filter((row) => row.departmentId === department.id), (row) => row.amount)
    const actual = sum(scope.expenses.filter((row) => row.departmentId === department.id), (row) => row.amount)
    const committed = sum(outstanding.filter((row) => row.departmentId === department.id), (row) => row.amount)
    return { id: department.id, planned, actual, committed }
  }).filter((department) => department.planned || department.actual || department.committed)
  return <div className="space-y-5">
    <Section title="Budget versus actual">
      <FinanceTable label="Budget versus actual" headers={['Event', 'Budget', 'Actual', 'Unspent budget', 'Committed', 'Available']}
        rows={events.map((event) => {
          const row = financeTotals(financeForEvent(scope, event.id))
          return { id: event.id, cells: [
            <EventLink data={data} id={event.id} />, money(row.budget), money(row.actual), money(row.budget - row.actual),
            money(row.commitments), money(row.available),
          ] }
        })} />
    </Section>
    <Section title="Departmental spending">
      {departments.length ? <FinanceTable label="Departmental spending" headers={['Department', 'Allocated', 'Actual', 'Committed', 'Available']}
        rows={departments.map((row) => ({ id: row.id, cells: [
          <DepartmentLink data={data} id={row.id} />, money(row.planned), money(row.actual), money(row.committed),
          money(row.planned - row.actual - row.committed),
        ] }))} /> : <Empty>No departmental allocations or spending for this event.</Empty>}
    </Section>
    <Section title="Event profitability">
      <p className="mb-3 text-sm text-gray-600">Profit or loss uses received revenue and paid expenses.</p>
      <FinanceTable label="Event profitability" headers={['Event', 'Received', 'Expected', 'Paid expenses', 'Profit or loss']}
        rows={events.map((event) => {
          const row = financeTotals(financeForEvent(scope, event.id))
          return { id: event.id, cells: [
            <EventLink data={data} id={event.id} />, money(row.received), money(row.expected), money(row.actual), money(row.profit),
          ] }
        })} />
    </Section>
  </div>
}
