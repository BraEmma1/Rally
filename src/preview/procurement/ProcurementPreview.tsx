import { useParams, useSearchParams } from 'react-router-dom'
import { Button } from '@/components/ui/Button'
import { Label, Select } from '@/components/ui/Input'
import { PageHeader } from '@/components/ui/PageHeader'
import { LoadingState } from '@/components/ui/States'
import { useDepartmentPreview } from '../departments/DepartmentScope'
import { PreviewLink } from '../previewRouting'
import { Empty, linkStyle, Metrics, personName, Section, toggleStyle } from '../operationsUI'
import type { Workspace } from '../operationsModel'
import { canManageFinance, money, sum } from '../finance/model'
import { FinanceTable, financePath } from '../finance/ui'
import Vendors from './Vendors'
import { Quotations, Requests } from './Requests'
import Orders from './Orders'
import { orderedQuantity, orderStatus, outstandingAmount, procurementForEvent } from './model'
import { procurementPath } from './paths'
import { EventProcurementLink, VendorLink } from './ui'

const sections = [
  { id: '', label: 'Procurement Overview' }, { id: 'vendors', label: 'Vendor Directory' },
  { id: 'requests', label: 'Procurement Requests' }, { id: 'quotes', label: 'Quotations' },
  { id: 'orders', label: 'Purchase Orders' }, { id: 'deliveries', label: 'Delivery Tracking' },
  { id: 'payments', label: 'Vendor Payments' },
] as const

export default function ProcurementPreview() {
  const context = useDepartmentPreview()
  const { procurementSection } = useParams()
  const [params, setParams] = useSearchParams()
  if (!context || context.state.status === 'loading') return <LoadingState />
  if (context.state.status === 'error') return <div role="alert" className="space-y-3">
    <p>Could not load the sample workspace.</p><Button onClick={context.retry}>Retry</Button>
  </div>
  const { data } = context.state
  const section = sections.find((row) => row.id === procurementSection) ?? sections[0]
  const eventId = data.events.find((event) => event.id === params.get('event'))?.id ?? ''
  const common = { data, eventId, update: context.updateProcurement, params }
  const key = section.id + '/' + eventId + '/' + data.personId
  return <div className="space-y-5">
    <PageHeader title={section.label}
      description={'GHS · ' + personName(data, data.personId) + (canManageFinance(data) ? ' (Demo manager)' : ' (Demo staff)')} />
    <nav aria-label="Procurement sections" className="flex flex-wrap gap-1 border-b border-gray-200 pb-2">
      {sections.map((row) => <PreviewLink key={row.id} to={procurementPath(row.id, eventId)}
        className={toggleStyle(row.id === section.id)} aria-current={row.id === section.id ? 'page' : undefined}>{row.label}</PreviewLink>)}
    </nav>
    {section.id !== 'vendors' && <div className="max-w-sm">
      <Label htmlFor="proc-event-filter">Procurement event</Label>
      <Select id="proc-event-filter" value={eventId} onChange={(event) => setParams(event.target.value ? { event: event.target.value } : {})}>
        <option value="">All events</option>{data.events.map((event) => <option key={event.id} value={event.id}>{event.name}</option>)}
      </Select>
    </div>}
    {section.id === '' && <ProcurementOverview data={data} eventId={eventId} />}
    {section.id === 'vendors' && <Vendors key={key} {...common} />}
    {section.id === 'requests' && <Requests key={key} {...common} />}
    {section.id === 'quotes' && <Quotations key={key} {...common} />}
    {(section.id === 'orders' || section.id === 'deliveries' || section.id === 'payments') && <Orders key={key} mode={section.id} {...common} />}
  </div>
}

export function ProcurementOverview({ data, eventId = '' }: { data: Workspace; eventId?: string }) {
  const scope = procurementForEvent(data.procurement, eventId)
  const activeVendorIds = new Set([...scope.orders.map((row) => row.vendorId), ...scope.quotes.map((row) => row.vendorId)])
  const active = scope.vendors.filter((row) => row.active && (!eventId || activeVendorIds.has(row.id)))
  const open = scope.orders.filter((row) => orderStatus(row) !== 'Closed')
  const due = scope.orders.filter((row) => orderedQuantity(row) < row.quantity)
  return <div className="space-y-5">
    <Metrics items={[
      { label: 'Active suppliers', value: active.length, to: procurementPath('vendors', eventId) },
      { label: 'Pending requests', value: scope.requests.filter((row) => row.status === 'Pending').length, to: procurementPath('requests', eventId) },
      { label: 'Open purchase orders', value: open.length, to: procurementPath('orders', eventId) },
      { label: 'Outstanding deliveries', value: due.length, to: procurementPath('deliveries', eventId) },
      { label: 'Outstanding payments', value: money(sum(scope.orders, outstandingAmount)), to: procurementPath('payments', eventId) },
    ]} />
    <Section title="Open orders">{open.length ? <FinanceTable label="Open orders"
      headers={['Order', 'Event', 'Supplier', 'Status', 'Outstanding']} rows={open.map((row) => ({ id: row.id, cells: [
        <PreviewLink className={linkStyle} to={procurementPath('orders', eventId, { order: row.id })}>{row.number} · {row.title}</PreviewLink>,
        <EventProcurementLink data={data} id={row.eventId} />, <VendorLink data={data} id={row.vendorId} />,
        orderStatus(row), money(outstandingAmount(row)),
      ] }))} /> : <Empty>No open orders in this view.</Empty>}</Section>
    {eventId && <Section title="Manage event procurement">
      <div className="flex flex-wrap gap-4 text-sm">
        {sections.filter((row) => row.id && row.id !== 'vendors').map((row) => <PreviewLink key={row.id} className={linkStyle}
          to={procurementPath(row.id, eventId)}>{row.label}</PreviewLink>)}
        <PreviewLink className={linkStyle} to={financePath('', eventId)}>Event finances</PreviewLink>
      </div>
    </Section>}
  </div>
}
