import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Label, Select } from '@/components/ui/Input'
import { Empty, Section, dateLabel } from '../operationsUI'
import { FinanceTable } from '../finance/ui'
import { money } from '../finance/model'
import { attendance, dateScopeNote, historyNote, percent, sourceNote, type Filters } from './model'
import type { ViewProps } from './Views'

const templates = [
  'Executive Event Report', 'Financial Performance Report', 'Attendance Report', 'Department Performance Report',
  'Sponsorship Report', 'Procurement Report', 'Post-Event Evaluation Report',
] as const
type Template = typeof templates[number]
type Cell = string | number
interface Report { headers: string[]; rows: Cell[][] }
interface Criteria { department: string; source: string; partnershipPackage: string; orderStatus: string }
const cedis = (amount: number) => amount / 100

function buildReport(template: Template, { data, result }: ViewProps, criteria: Criteria): Report {
  switch (template) {
    case 'Executive Event Report':
      return {
        headers: ['Event', 'Scheduled date', 'Registrations', 'Attendance rate', 'Received (GHS)', 'Expenditure (GHS)', 'Net (GHS)', 'Logistics readiness', 'Outstanding checks'],
        rows: result.eventRows.map((row) => [
          row.event.name, row.event.date, row.traffic.registrations, percent(row.traffic.attendanceRate), cedis(row.finance.received),
          cedis(row.finance.actual), cedis(row.finance.profit), percent(row.readiness.percent), row.readiness.outstanding,
        ]),
      }
    case 'Financial Performance Report':
      return {
        headers: ['Event', 'Current budget (GHS)', 'Received (GHS)', 'Expected (GHS)', 'Actual (GHS)', 'Net (GHS)', 'Current commitments (GHS)'],
        rows: result.eventRows.map((row) => [
          row.event.name, cedis(row.finance.budget), cedis(row.finance.received), cedis(row.finance.expected), cedis(row.finance.actual),
          cedis(row.finance.profit), cedis(row.finance.commitments),
        ]),
      }
    case 'Attendance Report': {
      const slices = result.eventRows.map((row) => ({
        event: row.event,
        rows: result.cohorts.filter((cohort) => cohort.eventId === row.event.id && (!criteria.source || cohort.source === criteria.source)),
      })).filter((row) => row.rows.length)
      return {
        headers: ['Event', 'Registrations', 'Attended', 'No-shows', 'Attendance rate', 'Session participants', 'Networking participants'],
        rows: slices.map(({ event, rows }) => {
          const total = attendance(rows)
          return [event.name, total.registrations, total.attended, total.noShows, percent(total.attendanceRate), total.sessions, total.networking]
        }),
      }
    }
    case 'Department Performance Report':
      return {
        headers: ['Department', 'Status', 'Members', 'Assigned tasks', 'Completed', 'Completion rate', 'Overdue', 'Pending approval', 'Expenditure (GHS)'],
        rows: result.departmentRows.filter((row) => !criteria.department || row.department.id === criteria.department).map((row) => [
          row.department.name, row.department.status, row.memberships, row.assigned, row.completed, row.assigned ? percent(row.completion) : '—',
          row.overdue, row.pending, cedis(row.expenses),
        ]),
      }
    case 'Sponsorship Report':
      return {
        headers: ['Partner', 'Event', 'Package', 'Status', 'Exhibits', 'Linked received (GHS)', 'Linked expected (GHS)', 'Fulfilled', 'Outstanding'],
        rows: result.partners.filter((row) => !criteria.partnershipPackage || criteria.partnershipPackage === row.package).map((row) => {
          const entry = result.accounts.period.revenue.find((income) => income.id === row.financeRevenueId && income.eventId === row.eventId && income.source === 'Sponsorship')
          const fulfilled = row.obligations.filter((item) => item.fulfilled).length
          return [
            row.name, data.events.find((event) => event.id === row.eventId)?.name ?? '', row.package, row.active ? 'Active' : 'Inactive',
            row.exhibits ? 'Yes' : 'No', entry?.status === 'Received' ? cedis(entry.amount) : 0,
            entry?.status === 'Expected' ? cedis(entry.amount) : 0, fulfilled, row.obligations.length - fulfilled,
          ]
        }),
      }
    case 'Procurement Report':
      return {
        headers: ['Order', 'Event', 'Supplier', 'Department', 'Order date', 'Status', 'Order total (GHS)', 'Paid to date (GHS)', 'Outstanding (GHS)'],
        rows: result.procurementRows.filter(({ order, status }) => (!criteria.department || criteria.department === order.departmentId)
          && (!criteria.orderStatus || criteria.orderStatus === status)).map(({ order, paid, outstanding, status }) => [
          order.number + ' · ' + order.title, data.events.find((event) => event.id === order.eventId)?.name ?? '',
          data.procurement.vendors.find((vendor) => vendor.id === order.vendorId)?.name ?? '',
          data.departments.find((department) => department.id === order.departmentId)?.name ?? '', order.date, status,
          cedis(order.total), cedis(paid), cedis(outstanding),
        ]),
      }
    case 'Post-Event Evaluation Report':
      return {
        headers: ['Event', 'Scheduled date', 'Survey responses', 'Rating out of 5', 'Evaluation and recommendation'],
        rows: result.evaluations.map((row) => {
          const event = data.events.find((event) => event.id === row.eventId)
          return [event?.name ?? '', event?.date ?? '', row.responses, row.rating, row.feedback]
        }),
      }
  }
}

function csvCell(value: Cell) {
  // Protect spreadsheet users from formulas in editable sample names or notes.
  const safe = typeof value === 'string' && /^[\s\uFEFF]*[=+\-@\t\r\n]/.test(value) ? "'" + value : String(value)
  return '"' + safe.replace(/"/g, '""') + '"'
}

function downloadReport(report: Report, template: Template) {
  const csv = [report.headers, ...report.rows].map((row) => row.map(csvCell).join(',')).join('\r\n')
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = template.toLowerCase().replace(/\s+/g, '-') + '.csv'
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const printStyles = `
  @media print {
    body *:not(.analytics-print-target):not(.analytics-print-target *):not(:has(.analytics-print-target)) { display: none !important; }
    body *:has(.analytics-print-target) { display: block !important; position: static !important; padding: 0 !important; margin: 0 !important; overflow: visible !important; min-height: 0 !important; max-width: none !important; }
    .analytics-print-target { color: black; width: 100%; padding: 0; }
    .analytics-print-target .overflow-x-auto { overflow: visible !important; }
    .analytics-print-target table { width: 100%; table-layout: auto; font-size: 9pt; }
    .analytics-print-target th, .analytics-print-target td { white-space: normal !important; min-width: 0 !important; overflow-wrap: anywhere; padding: 5px !important; }
    .analytics-print-target tr { break-inside: avoid; }
    @page { size: A4 landscape; margin: 14mm; }
  }
`

export default function Reports(props: ViewProps & { filters: Filters }) {
  const [template, setTemplate] = useState<Template>(templates[0])
  const [criteria, setCriteria] = useState<Criteria>({ department: '', source: '', partnershipPackage: '', orderStatus: '' })
  const { result, data, filters } = props
  const report = buildReport(template, props, criteria)
  const hasDepartment = template === 'Department Performance Report' || template === 'Procurement Report'
  const hasSource = template === 'Attendance Report'
  const hasPackage = template === 'Sponsorship Report'
  const hasOrderStatus = template === 'Procurement Report'
  const activeFilters = [
    hasDepartment && criteria.department ? data.departments.find((row) => row.id === criteria.department)?.name : '',
    hasSource && criteria.source, hasPackage && criteria.partnershipPackage, hasOrderStatus && criteria.orderStatus,
  ].filter(Boolean)
  function select(key: keyof Criteria, value: string) { setCriteria((current) => ({ ...current, [key]: value })) }
  return <div className="space-y-5">
    <style>{printStyles}</style>
    <Section title="Report templates">
      <div className="grid gap-3 sm:grid-cols-2">
        <div><Label htmlFor="report-template">Template</Label><Select id="report-template" value={template} onChange={(event) => {
          setTemplate(event.target.value as Template)
          setCriteria({ department: '', source: '', partnershipPackage: '', orderStatus: '' })
        }}>{templates.map((item) => <option key={item}>{item}</option>)}</Select></div>
        {hasDepartment && <div><Label htmlFor="report-department">Department</Label>
          <Select id="report-department" value={criteria.department} onChange={(event) => select('department', event.target.value)}>
            <option value="">All departments</option>{data.departments.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
          </Select></div>}
        {hasSource && <div><Label htmlFor="report-source">Registration source</Label>
          <Select id="report-source" value={criteria.source} onChange={(event) => select('source', event.target.value)}>
            <option value="">All sources</option>{[...new Set(data.analyticsHistory.cohorts.map((row) => row.source))].map((item) => <option key={item}>{item}</option>)}
          </Select></div>}
        {hasPackage && <div><Label htmlFor="report-package">Sponsorship package</Label>
          <Select id="report-package" value={criteria.partnershipPackage} onChange={(event) => select('partnershipPackage', event.target.value)}>
            <option value="">All packages</option>{result.packages.map((row) => <option key={row.name}>{row.name}</option>)}
          </Select></div>}
        {hasOrderStatus && <div><Label htmlFor="report-order-status">Order status</Label>
          <Select id="report-order-status" value={criteria.orderStatus} onChange={(event) => select('orderStatus', event.target.value)}>
            <option value="">All statuses</option>{['Ordered', 'Partially delivered', 'Delivered', 'Closed'].map((item) => <option key={item}>{item}</option>)}
          </Select></div>}
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button onClick={() => downloadReport(report, template)} disabled={!report.rows.length}>Download CSV</Button>
        <Button variant="secondary" onClick={() => window.print()} disabled={!report.rows.length}>Print report</Button>
      </div>
    </Section>
    <article className="analytics-print-target space-y-3 rounded-lg border border-gray-200 bg-white p-4 sm:p-6">
      <div>
        <p className="text-sm text-gray-600">Accra Events Collective · Demo report</p>
        <h2 className="text-xl font-bold text-rally-navy">{template}</h2>
        <p className="mt-1 text-sm text-gray-600">{filters.eventId ? result.events[0]?.name : 'All demo events'} · {filters.from ? dateLabel(filters.from) : 'Any start'} to {filters.to ? dateLabel(filters.to) : 'Any end'}
          {activeFilters.length ? ' · ' + activeFilters.join(' · ') : ''}</p>
      </div>
      {report.rows.length ? <FinanceTable label={template} headers={report.headers} rows={report.rows.map((row, index) => ({
        id: String(index), cells: row.map((cell, column) => typeof cell === 'number' && report.headers[column].endsWith('(GHS)') ? money(Math.round(cell * 100)) : cell),
      }))} /> : <Empty>No report rows match these filters.</Empty>}
      <p className="text-xs text-gray-600">{sourceNote} {historyNote}</p>
      <p className="text-xs text-gray-600">{dateScopeNote}</p>
    </article>
  </div>
}
