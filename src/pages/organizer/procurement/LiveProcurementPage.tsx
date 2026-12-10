import { Link, useParams, useSearchParams } from 'react-router-dom'
import { Label, Select } from '@/components/ui/Input'
import { PageHeader } from '@/components/ui/PageHeader'
import { LoadingState } from '@/components/ui/States'
import { useAuth } from '@/context/AuthContext'
import { useOrganizer } from '@/context/OrganizerContext'
import { money } from '@/lib/financeMetrics'
import type { ProcurementWorkspace } from '@/lib/procurement'
import { outstandingBalance, procurementTotals, type ProcurementOverviewTotals } from '@/lib/procurementModel'
import type { OrgRole } from '@/lib/supabase'
import { FinanceTable } from '@/preview/finance/ui'
import { Empty, linkStyle, Metrics, Section, toggleStyle } from '@/preview/operationsUI'
import ProcurementOrders from './ProcurementOrders'
import { ProcurementQuotations, ProcurementRequests } from './ProcurementRequests'
import ProcurementSuppliers from './ProcurementSuppliers'
import { ProcurementHistory } from './ProcurementHistory'
import {
  EventLink, financeLink, LoadedProcurement, ManagerOnly, OrderLink, OrderStatusBadge, procurementLink, RequestStatusBadge, SupplierLink,
  useProcurementWorkspace, type SectionProps,
} from './procurementUI'

const sections = [
  { id: '', label: 'Procurement Overview' },
  { id: 'vendors', label: 'Vendor Directory' },
  { id: 'requests', label: 'Procurement Requests' },
  { id: 'quotes', label: 'Quotations' },
  { id: 'orders', label: 'Purchase Orders' },
  { id: 'deliveries', label: 'Delivery Tracking' },
  { id: 'payments', label: 'Vendor Payments' },
] as const

// B07 live Procurement. Identity comes from the signed-in session; there is no
// person selector. Sample Procurement stays on its own route.
export default function LiveProcurementPage() {
  const { user } = useAuth()
  const { organization, role, loading } = useOrganizer()
  if (loading) return <LoadingState message="Loading workspace…" />
  if (!organization || !role || !user) return <p role="alert">Select an organization you belong to before opening Procurement.</p>
  return <ProcurementWorkspaceView key={[user.id, organization.id, role].join(':')} organizationId={organization.id} role={role} personId={user.id} />
}

function ProcurementWorkspaceView({ organizationId, role, personId }: { organizationId: string; role: OrgRole; personId: string }) {
  const { procurementSection } = useParams()
  const [params, setParams] = useSearchParams()
  const { state, retry, operate, pending } = useProcurementWorkspace(organizationId, role, personId)
  const section = sections.find((item) => item.id === (procurementSection ?? '')) ?? sections[0]
  return <div className="space-y-5">
    <PageHeader title={section.label} description="Suppliers, purchases and supplier payments in GHS" />
    <nav aria-label="Procurement sections" className="flex flex-wrap gap-1 border-b border-gray-200 pb-2">
      {sections.map((item) => <Link key={item.label} to={procurementLink(item.id, item.id === 'vendors' ? '' : params.get('event') ?? '')}
        className={toggleStyle(item.id === section.id)} aria-current={item.id === section.id ? 'page' : undefined}>
        {item.label}
      </Link>)}
    </nav>
    <LoadedProcurement state={state} retry={retry}>{(data) => {
      const eventId = data.events.find((event) => event.id === params.get('event'))?.id ?? ''
      const props: SectionProps = { data, eventId, params, operate, pending }
      return <>
        {section.id !== 'vendors' && data.events.length > 0 && <div className="max-w-sm">
          <Label htmlFor="procurement-event-filter">Procurement event</Label>
          <Select id="procurement-event-filter" value={eventId}
            onChange={(event) => setParams(event.target.value ? { event: event.target.value } : {})}>
            <option value="">{data.canManage ? 'All events' : 'All events you manage'}</option>
            {data.events.map((event) => <option key={event.id} value={event.id}>{event.name}{event.archived ? ' (archived)' : ''}</option>)}
          </Select>
        </div>}
        {pending && <p role="status" className="text-sm text-gray-600">Saving procurement changes…</p>}
        {section.id === '' && <ProcurementOverview {...props} />}
        {section.id === 'vendors' && <ProcurementSuppliers {...props} />}
        {section.id === 'requests' && <ProcurementRequests {...props} />}
        {section.id === 'quotes' && <ProcurementQuotations {...props} />}
        {(section.id === 'orders' || section.id === 'deliveries' || section.id === 'payments') && <ProcurementOrders mode={section.id} {...props} />}
      </>
    }}</LoadedProcurement>
  </div>
}

export function OverviewMetrics({ totals, eventId }: { totals: ProcurementOverviewTotals; eventId: string }) {
  return <Metrics items={[
    { label: 'Active suppliers', value: totals.activeSuppliers, to: procurementLink('vendors') },
    { label: 'Pending requests', value: totals.pendingRequests, to: procurementLink('requests', eventId) },
    { label: 'Approved, awaiting order', value: totals.awaitingOrder, to: procurementLink('requests', eventId) },
    { label: 'Open purchase orders', value: totals.openOrders, to: procurementLink('orders', eventId) },
    { label: 'Outstanding deliveries', value: totals.outstandingDeliveries, to: procurementLink('deliveries', eventId) },
    { label: 'Outstanding supplier payments', value: money(totals.outstandingPayments), to: procurementLink('payments', eventId) },
    { label: 'Paid to suppliers', value: money(totals.paid), to: financeLink('expenses', eventId) },
  ]} />
}

export const commitmentNote = 'An open purchase order’s unpaid balance is an outstanding commitment in Finance, and each supplier payment '
  + 'is an actual expense; requests and quotations are not commitments.'

export function ProcurementOverview({ data, eventId }: Pick<SectionProps, 'data' | 'eventId'>) {
  if (!data.canManage) return <OwnRequests data={data} eventId={eventId} />
  const totals = procurementTotals(data, eventId)
  const open = data.orders.filter((row) => row.status === 'Open' && (!eventId || row.eventId === eventId))
  const pending = data.requests.filter((row) => (row.status === 'Pending' || row.status === 'Approved') && (!eventId || row.eventId === eventId))
  const activity = data.activity.filter((row) => !eventId || row.eventId === eventId).slice(0, 8)
  return <div className="space-y-5">
    <OverviewMetrics totals={totals} eventId={eventId} />
    <p className="text-sm text-gray-600">{commitmentNote} Outstanding commitments in this view: {money(totals.committed)}.{' '}
      <Link className={linkStyle} to={financeLink('', eventId)}>View finances</Link></p>
    <Section title="Requests needing action">
      {pending.length ? <FinanceTable label="Requests needing action" headers={['Request', 'Event', 'Estimate', 'Status']}
        rows={pending.map((row) => ({ id: row.id, cells: [
          <Link className={linkStyle} to={procurementLink('requests', eventId, { request: row.id })}>{row.title}</Link>,
          <EventLink data={data} id={row.eventId} />, money(row.estimatedCost), <RequestStatusBadge status={row.status} />,
        ] }))} /> : <Empty>No requests are waiting for a decision or an order.</Empty>}
    </Section>
    <Section title="Open orders">{open.length ? <FinanceTable label="Open orders"
      headers={['Order', 'Event', 'Supplier', 'Status', 'Outstanding']} rows={open.map((row) => ({ id: row.id, cells: [
        <OrderLink order={row} eventId={eventId} />, <EventLink data={data} id={row.eventId} />, <SupplierLink data={data} id={row.supplierId} />,
        <OrderStatusBadge order={row} />, money(outstandingBalance(row)),
      ] }))} /> : <Empty>No open orders in this view.</Empty>}</Section>
    <Section title="Recent procurement activity">
      <ProcurementHistory data={data} rows={activity} label="Recent procurement activity" />
    </Section>
  </div>
}

// Event managers: their own requests only, without supplier pricing or financial records.
function OwnRequests({ data, eventId }: { data: ProcurementWorkspace; eventId: string }) {
  const own = data.requests.filter((row) => !eventId || row.eventId === eventId)
  return <div className="space-y-5">
    <ManagerOnly />
    <Section title="My procurement requests">
      {own.length ? <FinanceTable label="My procurement requests" headers={['Request', 'Event', 'Required by', 'Status']}
        rows={own.map((row) => ({ id: row.id, cells: [
          <Link className={linkStyle} to={procurementLink('requests', eventId, { request: row.id })}>{row.title}</Link>,
          <EventLink data={data} id={row.eventId} />, row.requiredOn, <RequestStatusBadge status={row.status} />,
        ] }))} /> : <Empty>You have not submitted any procurement requests.</Empty>}
    </Section>
  </div>
}
