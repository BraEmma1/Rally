import { useParams, useSearchParams } from 'react-router-dom'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Label, Select } from '@/components/ui/Input'
import { PageHeader } from '@/components/ui/PageHeader'
import { LoadingState } from '@/components/ui/States'
import { useDepartmentPreview } from '../departments/DepartmentScope'
import { PreviewLink } from '../previewRouting'
import { dateLabel, Empty, linkStyle, Metrics, Section, toggleStyle } from '../operationsUI'
import { dateIn, type Workspace } from '../operationsModel'
import { FinanceTable, financePath, StaffLink } from '../finance/ui'
import { sum } from '../finance/model'
import { orderedQuantity } from '../procurement/model'
import { procurementPath } from '../procurement/paths'
import { VendorLink } from '../procurement/ui'
import { Allocations, Resources } from './Resources'
import Venues from './Venues'
import TransportManagement from './Transport'
import EventDay from './EventDay'
import { availableStock, readiness, venueReady } from './model'
import { logisticsPath, LogisticsEventLink, scheduleLabel } from './ui'

const sections = [
  { id: '', label: 'Logistics Overview', Page: LogisticsOverview },
  { id: 'resources', label: 'Resource Management', Page: Resources },
  { id: 'venues', label: 'Venue Management', Page: Venues },
  { id: 'allocations', label: 'Resource Allocation', Page: Allocations },
  { id: 'transport', label: 'Transport Management', Page: TransportManagement },
  { id: 'event-day', label: 'Event-Day Operations', Page: EventDay },
]

export default function LogisticsPreview() {
  const context = useDepartmentPreview()
  const { logisticsSection } = useParams()
  const [params, setParams] = useSearchParams()
  if (!context || context.state.status === 'loading') return <LoadingState />
  if (context.state.status === 'error') return <div role="alert" className="space-y-3">
    <p>Could not load the sample workspace.</p><Button onClick={context.retry}>Retry</Button>
  </div>
  const { data } = context.state
  const section = sections.find((item) => item.id === logisticsSection) ?? sections[0]
  const eventId = data.events.find((event) => event.id === params.get('event'))?.id ?? ''
  const Page = section.Page

  return <div className="space-y-5">
    <PageHeader title={section.label} description="Plan inventory, venues, transport and event-day operations." />
    <nav aria-label="Logistics sections" className="flex flex-wrap gap-1 border-b border-gray-200 pb-2">
      {sections.map((item) => <PreviewLink key={item.id} to={logisticsPath(item.id, eventId)}
        className={toggleStyle(item.id === section.id)} aria-current={item.id === section.id ? 'page' : undefined}>{item.label}</PreviewLink>)}
    </nav>
    {section.id !== 'resources' && <div className="max-w-sm">
      <Label htmlFor="logistics-event-filter">Logistics event</Label>
      <Select id="logistics-event-filter" value={eventId} onChange={(event) => setParams(event.target.value ? { event: event.target.value } : {})}>
        <option value="">All events</option>{data.events.map((event) => <option key={event.id} value={event.id}>{event.name}</option>)}
      </Select>
    </div>}
    <Page key={section.id + '/' + eventId} data={data} eventId={eventId} update={context.updateLogistics} />
  </div>
}

export function LogisticsOverview({ data, eventId = '' }: { data: Workspace; eventId?: string }) {
  const state = data.logistics
  const scope = (row: { eventId: string }) => !eventId || row.eventId === eventId
  const events = data.events.filter((row) => !eventId || row.id === eventId)
  const results = events.map((event) => ({ event, ...readiness(data, event.id) }))
  const deliveries = data.procurement.orders.filter((row) => scope(row) && orderedQuantity(row) < row.quantity)
    .sort((a, b) => a.deliveryDate.localeCompare(b.deliveryDate))
  const trips = state.transport.filter((row) => scope(row) && row.status !== 'Arrived')
    .sort((a, b) => a.start.localeCompare(b.start))
  const bookings = state.bookings.filter(scope)
  const today = dateIn(0)
  const eventDate = events[0]?.date ?? today
  const date = eventId ? eventDate : today
  const currentReadiness = eventId ? results[0]?.percent : undefined
  const resources = sum(state.resources, (row) => availableStock(state, row, { start: date, end: date }))
  return <div className="space-y-5">
    <Metrics items={[
      { label: eventId ? 'Units free on event date' : 'Units available today', value: resources, to: logisticsPath('resources', eventId) },
      { label: 'Upcoming supplier deliveries', value: deliveries.length, to: procurementPath('deliveries', eventId) },
      { label: 'Venue readiness', value: bookings.filter((row) => venueReady(state, row)).length + '/' + bookings.length, to: logisticsPath('venues', eventId) },
      { label: 'Transport runs remaining', value: trips.length, to: logisticsPath('transport', eventId) },
      { label: 'Outstanding requirements', value: sum(results, (row) => row.outstanding), to: logisticsPath('event-day', eventId) },
      ...(currentReadiness !== undefined ? [{ label: 'Logistics readiness', value: currentReadiness + '%' }] : []),
    ]} />
    <Section title="Readiness by event">
      <ul className="divide-y divide-gray-100">{results.map(({ event, percent, outstanding, checks }) => <li className="space-y-2 py-3 text-sm" key={event.id}>
        <div className="flex flex-wrap justify-between gap-2"><LogisticsEventLink data={data} id={event.id} />
          <span>{percent}% ready · {outstanding} outstanding</span></div>
        <progress className="h-2 w-full accent-primary-600" aria-label={event.name + ' logistics readiness'} value={percent} max={100} />
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-gray-600">{checks.map((row) => <span key={row.label}>{row.label} {row.done}/{row.total}</span>)}</div>
      </li>)}</ul>
    </Section>
    <Section title="Upcoming supplier deliveries">
      {deliveries.length ? <FinanceTable label="Upcoming supplier deliveries" headers={['Purchase order', 'Event', 'Supplier', 'Due date', 'Delivered']}
        rows={deliveries.map((row) => ({ id: row.id, cells: [
          <PreviewLink className={linkStyle} to={procurementPath('deliveries', row.eventId, { order: row.id })}>{row.number} · {row.title}</PreviewLink>,
          <LogisticsEventLink data={data} id={row.eventId} />, <VendorLink data={data} id={row.vendorId} />,
          <div className="space-y-1"><p>{dateLabel(row.deliveryDate)}</p>{row.deliveryDate < today && <Badge variant="error">Overdue</Badge>}</div>,
          orderedQuantity(row) + ' / ' + row.quantity,
        ] }))} /> : <Empty>No supplier deliveries are outstanding.</Empty>}
    </Section>
    <Section title="Transport schedule">
      {trips.length ? <FinanceTable label="Upcoming transport" headers={['Trip', 'Event', 'Driver', 'Pickup', 'Status']}
        rows={trips.map((row) => ({ id: row.id, cells: [
          <PreviewLink className={linkStyle} to={logisticsPath('transport', row.eventId)}>{row.title}</PreviewLink>,
          <LogisticsEventLink data={data} id={row.eventId} />, <StaffLink data={data} id={row.driverId} />, scheduleLabel(row.start), row.status,
        ] }))} /> : <Empty>No transport runs are outstanding.</Empty>}
    </Section>
    {eventId && <Section title="Manage event logistics">
      <div className="flex flex-wrap gap-4 text-sm">
        {sections.filter((item) => item.id).map((item) => <PreviewLink className={linkStyle} key={item.id}
          to={logisticsPath(item.id, eventId)}>{item.label}</PreviewLink>)}
        <PreviewLink className={linkStyle} to={financePath('', eventId)}>Event finances</PreviewLink>
      </div>
    </Section>}
  </div>
}
