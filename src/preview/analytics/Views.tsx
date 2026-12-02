import { PreviewLink } from '../previewRouting'
import { dateLabel, eventName, eventPath, linkStyle, Metrics, Empty, Section } from '../operationsUI'
import { dateIn, type Workspace } from '../operationsModel'
import { FinanceTable, DepartmentLink, StaffLink, financePath } from '../finance/ui'
import { money, revenueSources, sum } from '../finance/model'
import { logisticsPath } from '../logistics/ui'
import { procurementPath } from '../procurement/paths'
import { ComparisonBars, TrendChart } from './Charts'
import { integer, percent, rate, series, type Analytics } from './model'

export interface ViewProps { data: Workspace; result: Analytics; eventId: string }

export function analyticsPath(section = '', eventId = '', extra?: URLSearchParams) {
  const params = new URLSearchParams(extra)
  if (eventId) params.set('event', eventId)
  return '/organizer/analytics' + (section ? '/' + section : '') + (params.size ? '?' + params.toString() : '')
}

function EventName({ data, id }: { data: Workspace; id: string }) {
  return <PreviewLink className={linkStyle} to={eventPath(id) + '?tab=analytics'}>{eventName(data, id)}</PreviewLink>
}

function Trend({ result }: Pick<ViewProps, 'result'>) {
  const date = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
  const points = series(result.cohorts, (row) => row.date).sort((a, b) => a.label.localeCompare(b.label))
  return <Section title="Registration and attendance trends">
    <TrendChart title="Simulated registrations and attendance by registration cohort" labels={['Registrations', 'Attendance']}
      points={points.map((row) => ({ label: date.format(new Date(row.label + 'T00:00:00Z')), first: row.registrations, second: row.attended }))} />
  </Section>
}

function EventComparison({ result, data }: ViewProps) {
  return <Section title="Event performance comparison">
    <FinanceTable label="Event performance comparison" headers={['Event', 'Registered', 'Attended', 'Attendance rate', 'Capacity used', 'Revenue', 'Expenditure', 'Readiness']}
      rows={result.eventRows.map((row) => ({ id: row.event.id, cells: [
        <EventName data={data} id={row.event.id} />, integer(row.traffic.registrations), integer(row.traffic.attended),
        percent(row.traffic.attendanceRate), percent(row.traffic.registrations ? rate(row.traffic.attended, row.capacity) : null),
        money(row.finance.received), money(row.finance.actual), percent(row.readiness.percent),
      ] }))} />
    <p className="mt-2 text-sm text-gray-600">Capacity uses booked halls. Attendance figures use simulated outcomes.</p>
  </Section>
}

export function Executive(props: ViewProps) {
  const { data, result } = props
  const totals = result.accounts.totals
  const upcoming = result.datedEvents.filter((event) => event.date >= dateIn(0) && event.status === 'Upcoming')
    .sort((a, b) => a.date.localeCompare(b.date))
  return <div className="space-y-5">
    <Metrics items={[
      { label: 'Total events', value: result.datedEvents.length }, { label: 'Total registrations', value: integer(result.traffic.registrations) },
      { label: 'Attendance rate', value: percent(result.traffic.attendanceRate) }, { label: 'Total revenue', value: money(totals.received) },
      { label: 'Total expenditure', value: money(totals.actual) }, { label: 'Net financial result', value: money(totals.profit) },
      { label: 'Task completion rate', value: result.tasks.length ? percent(result.taskCompletion) : '—' },
      { label: 'Sponsorship received', value: money(result.sponsorship.received), to: analyticsPath('partnerships', props.eventId) },
    ]} />
    <Trend result={result} />
    <EventComparison {...props} />
    <div className="grid gap-5 lg:grid-cols-2">
      <Section title="Upcoming events">
        {upcoming.length ? <ul className="space-y-3 text-sm">{upcoming.map((event) => <li className="flex flex-wrap justify-between gap-2" key={event.id}>
          <EventName data={data} id={event.id} /><span>{dateLabel(event.date)}</span>
        </li>)}</ul> : <Empty>No upcoming events in this date range.</Empty>}
      </Section>
      <Section title="Operational risks">
        <ul className="space-y-2 text-sm">
          <li>{result.overdueTasks.length} overdue tasks · {result.pending.length} pending approvals</li>
          {result.eventRows.map((row) => <li key={row.event.id}><EventName data={data} id={row.event.id} /> · {row.readiness.outstanding} outstanding logistics checks</li>)}
          <li>{money(totals.commitments)} in outstanding financial commitments</li>
        </ul>
      </Section>
    </div>
  </div>
}

export function Events(props: ViewProps) {
  const { result } = props
  return <div className="space-y-5">
    <Metrics items={[
      { label: 'Registrations', value: integer(result.traffic.registrations) },
      { label: 'Attended', value: integer(result.traffic.attended) },
      { label: 'Session participants', value: integer(result.traffic.sessions) },
      { label: 'Networking participants', value: integer(result.traffic.networking) },
    ]} />
    <Trend result={result} />
    <EventComparison {...props} />
  </div>
}

export function Attendees({ result }: ViewProps) {
  const traffic = result.traffic
  const periods = series(result.cohorts, (row) => row.date).sort((a, b) => a.label.localeCompare(b.label))
  const growth = periods.length >= 2 ? rate(periods[periods.length - 1].registrations - periods[0].registrations, periods[0].registrations) : null
  const breakdowns = [
    { title: 'Attendee categories', rows: series(result.cohorts, (row) => row.category) },
    { title: 'Age groups', rows: series(result.cohorts, (row) => row.age) },
    { title: 'Gender (self-described)', rows: series(result.cohorts, (row) => row.gender) },
    { title: 'Attendee country', rows: series(result.cohorts, (row) => row.country).sort((a, b) => b.registrations - a.registrations) },
    { title: 'Registration sources', rows: series(result.cohorts, (row) => row.source) },
  ]
  return <div className="space-y-5">
    <Metrics items={[
      { label: 'Registration growth (first to last cohort)', value: percent(growth) },
      { label: 'Attendance rate', value: percent(traffic.attendanceRate) },
      { label: 'No-show rate', value: percent(rate(traffic.noShows, traffic.registrations)) },
      { label: 'Session participation', value: percent(rate(traffic.sessions, traffic.attended)) },
      { label: 'Networking engagement', value: percent(rate(traffic.networking, traffic.attended)) },
    ]} />
    <Trend result={result} />
    <div className="grid gap-5 lg:grid-cols-2">
      {breakdowns.map(({ title, rows }) => <Section key={title} title={title}>
        {rows.length ? <FinanceTable label={title} headers={['Group', 'Registered', 'Attended']}
          rows={rows.map((row) => ({ id: row.label, cells: [row.label, integer(row.registrations), integer(row.attended)] }))} />
          : <Empty>No matching simulated cohorts.</Empty>}
      </Section>)}
    </div>
  </div>
}

export function Financial({ data, result, eventId }: ViewProps) {
  const { totals, period } = result.accounts
  return <div className="space-y-5">
    <Metrics items={[
      { label: 'Received revenue', value: money(totals.received), to: financePath('revenue', eventId) },
      { label: 'Actual expenditure', value: money(totals.actual), to: financePath('expenses', eventId) },
      { label: 'Current budget', value: money(totals.budget) },
      { label: 'Outstanding commitments', value: money(totals.commitments) },
      { label: 'Outstanding vendor payments', value: money(result.outstandingPayments), to: procurementPath('payments', eventId) },
      { label: 'Net financial result', value: money(totals.profit) },
    ]} />
    <Section title="Revenue versus expenditure">
      <ComparisonBars labels={['Received', 'Expense']} format={money}
        rows={result.eventRows.map((row) => ({ label: row.event.name, first: row.finance.received, second: row.finance.actual }))} />
    </Section>
    <Section title="Budget versus actual and event profitability">
      <FinanceTable label="Financial comparison" headers={['Event', 'Budget', 'Received', 'Actual', 'Net result', 'Commitments']}
        rows={result.eventRows.map((row) => ({ id: row.event.id, cells: [
          <EventName data={data} id={row.event.id} />, money(row.finance.budget), money(row.finance.received), money(row.finance.actual),
          money(row.finance.profit), money(row.finance.commitments),
        ] }))} />
    </Section>
    <div className="grid gap-5 lg:grid-cols-2">
      <Section title="Departmental expenditure">
        <FinanceTable label="Departmental expenditure" headers={['Department', 'Actual expenditure']}
          rows={result.departmentRows.map((row) => ({ id: row.department.id, cells: [
            <DepartmentLink data={data} id={row.department.id} />, money(row.expenses),
          ] }))} />
      </Section>
      <Section title="Revenue sources">
        <FinanceTable label="Revenue sources" headers={['Source', 'Received', 'Expected']}
          rows={revenueSources.map((source) => {
            const entries = period.revenue.filter((row) => row.source === source)
            return { id: source, cells: [source, money(sum(entries.filter((row) => row.status === 'Received'), (row) => row.amount)),
              money(sum(entries.filter((row) => row.status === 'Expected'), (row) => row.amount))] }
          })} />
      </Section>
    </div>
  </div>
}

export function Operational({ data, result, eventId }: ViewProps) {
  return <div className="space-y-5">
    <Metrics items={[
      { label: 'Task completion rate', value: result.tasks.length ? percent(result.taskCompletion) : '—', to: '/organizer/tasks' },
      { label: 'Overdue tasks', value: result.overdueTasks.length, to: '/organizer/tasks' },
      { label: 'Pending approvals', value: result.pending.length, to: '/organizer/approvals' },
      { label: 'Open logistics checks', value: sum(result.eventRows, (row) => row.readiness.outstanding), to: logisticsPath('event-day', eventId) },
    ]} />
    <Section title="Department performance">
      <FinanceTable label="Department performance" headers={['Department', 'Members', 'Tasks', 'Completion', 'Overdue', 'Pending approval']}
        rows={result.departmentRows.map((row) => ({ id: row.department.id, cells: [
          <DepartmentLink data={data} id={row.department.id} />, row.memberships, row.assigned,
          row.assigned ? percent(row.completion) : '—', row.overdue, row.pending,
        ] }))} />
    </Section>
    <div className="grid gap-5 lg:grid-cols-2">
      <Section title="Staff workload">
        {result.workload.length ? <FinanceTable label="Staff workload" headers={['Staff member', 'Open', 'Overdue', 'In review']}
          rows={result.workload.map((row) => ({ id: row.person.id, cells: [<StaffLink data={data} id={row.person.id} />, row.open, row.overdue, row.review] }))} />
          : <Empty>No staff have open tasks in this event selection.</Empty>}
      </Section>
      <Section title="Event readiness and bottlenecks">
        <ul className="space-y-3 text-sm">{result.eventRows.map((row) => <li className="space-y-1" key={row.event.id}>
          <div className="flex justify-between gap-2"><EventName data={data} id={row.event.id} /><span>{percent(row.readiness.percent)}</span></div>
          <progress value={row.readiness.percent} max={100} aria-label={row.event.name + ' readiness'} className="h-2 w-full accent-primary-600" />
          <p className="text-gray-600">{row.readiness.checks.filter((item) => item.done < item.total)
            .sort((a, b) => (b.total - b.done) - (a.total - a.done)).slice(0, 3).map((item) => item.label + ' (' + (item.total - item.done) + ')').join(' · ') || 'All checks complete'}</p>
        </li>)}</ul>
      </Section>
    </div>
    <Section title="Resource utilization">
      <p className="mb-2 text-sm text-gray-600">Peak utilization uses the highest concurrent reservation across the selected events. Availability today accounts for all reservations.</p>
      <FinanceTable label="Resource utilization" headers={['Resource', 'Serviceable units', 'Reserved today', 'Available today', 'Scheduled allocations', 'Peak utilization']}
        rows={result.resources.map((row) => ({ id: row.item.id, cells: [
          row.item.name, row.item.usable, row.reserved, row.available, row.scheduled, percent(rate(row.peak, row.item.usable)),
        ] }))} />
    </Section>
  </div>
}

export function Partnerships({ data, result }: ViewProps) {
  const fulfilled = result.obligations.filter((row) => row.fulfilled).length
  return <div className="space-y-5">
    <Metrics items={[
      { label: 'Sponsorship received', value: money(result.sponsorship.received) },
      { label: 'Sponsorship expected', value: money(result.sponsorship.expected) },
      { label: 'Active sponsors', value: result.sponsors.length }, { label: 'Active exhibitors', value: result.exhibitors.length },
      { label: 'Obligations fulfilled', value: percent(rate(fulfilled, result.obligations.length)) },
      { label: 'Outstanding obligations', value: result.obligations.length - fulfilled },
    ]} />
    <Section title="Sponsorship package performance">
      <p className="mb-2 text-sm text-gray-600">Package amounts include Finance entries linked to a simulated partner. The total includes all sponsorship entries.</p>
      {result.packages.length ? <FinanceTable label="Sponsorship package performance" headers={['Package', 'Active partners', 'Linked receipts', 'Linked expected', 'Obligations fulfilled']}
        rows={result.packages.map((row) => ({ id: row.name, cells: [
          row.name, row.active, money(row.received), money(row.expected), row.fulfilled + '/' + row.obligations,
        ] }))} /> : <Empty>No simulated partnerships for this selection.</Empty>}
    </Section>
    <Section title="Sponsors and exhibitors">
      {result.partners.length ? <FinanceTable label="Sponsors and exhibitors" headers={['Partner', 'Event', 'Package', 'Status', 'Exhibits']}
        rows={result.partners.map((row) => ({ id: row.name, cells: [
          row.name, <EventName data={data} id={row.eventId} />, row.package, row.active ? 'Active' : 'Inactive', row.exhibits ? 'Yes' : 'No',
        ] }))} /> : <Empty>No simulated partner records.</Empty>}
    </Section>
    <Section title="Sponsorship obligation register">
      {result.obligations.length ? <FinanceTable label="Sponsorship obligation register" headers={['Commitment', 'Sponsor', 'Status']}
        rows={result.obligations.map((row) => ({ id: row.partner.name + row.label, cells: [row.label, row.partner.name, row.fulfilled ? 'Fulfilled' : 'Outstanding'] }))} />
        : <Empty>No simulated sponsorship obligations.</Empty>}
    </Section>
  </div>
}
