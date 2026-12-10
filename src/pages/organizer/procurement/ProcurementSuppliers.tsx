import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Input, Label, Select, Textarea } from '@/components/ui/Input'
import { money } from '@/lib/financeMetrics'
import { newProcurementId, type ProcurementSupplier } from '@/lib/procurement'
import { outstandingBalance, procurementServices } from '@/lib/procurementModel'
import { FinanceTable } from '@/preview/finance/ui'
import { Empty, linkStyle, rowStyle, Section } from '@/preview/operationsUI'
import { choices, FinanceSheet as Sheet, FormError, Picker, SaveButton } from '../finance/financeUI'
import { ProcurementHistory } from './ProcurementHistory'
import {
  EventLink, ManagerOnly, OrderLink, OrderStatusBadge, personName, procurementLink, RequestStatusBadge, type SectionProps,
} from './procurementUI'

export default function ProcurementSuppliers({ data, params, operate, pending }: SectionProps) {
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('')
  const [showInactive, setShowInactive] = useState(false)
  const [editing, setEditing] = useState<ProcurementSupplier | 'new' | null>(null)
  const [toggling, setToggling] = useState<ProcurementSupplier | null>(null)
  if (!data.canManage) return <ManagerOnly />
  const supplier = data.suppliers.find((row) => row.id === params.get('supplier'))
  const search = query.trim().toLowerCase()
  const inactive = data.suppliers.filter((row) => !row.active).length
  const matches = data.suppliers.filter((row) => (showInactive || row.active) && (!category || row.category === category)
    && [row.name, row.location, row.contactName, row.category, row.email ?? '', row.phone ?? '']
      .some((value) => value.toLowerCase().includes(search)))

  return <div className="space-y-5">
    {supplier ? <SupplierDetail data={data} supplier={supplier} edit={() => setEditing(supplier)} toggle={() => setToggling(supplier)} /> : <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-gray-600">Suppliers your organization buys from. Inactive suppliers keep their history but cannot quote or receive new orders.</p>
        <Button onClick={() => setEditing('new')}>Add supplier</Button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Input aria-label="Search suppliers" placeholder="Search suppliers" value={query} onChange={(event) => setQuery(event.target.value)} />
        <Select aria-label="Supplier category" value={category} onChange={(event) => setCategory(event.target.value)}>
          <option value="">All categories</option>{procurementServices.map((item) => <option key={item}>{item}</option>)}
        </Select>
      </div>
      {inactive > 0 && <label className="flex items-center gap-2 text-sm text-gray-700">
        <input type="checkbox" checked={showInactive} onChange={(event) => setShowInactive(event.target.checked)} />
        Show {inactive} inactive {inactive === 1 ? 'supplier' : 'suppliers'}
      </label>}
      <Section title="Suppliers">{matches.length ? <FinanceTable label="Suppliers" headers={['Supplier', 'Service', 'Location', 'Contact', 'Status']}
        rows={matches.map((row) => ({ id: row.id, cells: [
          <Link className={linkStyle} to={procurementLink('vendors', '', { supplier: row.id })}>{row.name}</Link>, row.category, row.location,
          row.contactName, <Badge variant={row.active ? 'success' : 'gray'}>{row.active ? 'Active' : 'Inactive'}</Badge>,
        ] }))} /> : <Empty>{data.suppliers.length ? 'No suppliers match this search.' : 'No suppliers yet. Add the first supplier to start recording quotations.'}</Empty>}</Section>
    </>}
    {editing && <SupplierEditor key={editing === 'new' ? 'new' : editing.id} current={editing === 'new' ? undefined : editing}
      operate={operate} pending={pending} close={() => setEditing(null)} />}
    {toggling && <SupplierActivation supplier={toggling} operate={operate} pending={pending} close={() => setToggling(null)} />}
  </div>
}

function SupplierDetail({ data, supplier, edit, toggle }: {
  data: SectionProps['data']; supplier: ProcurementSupplier; edit: () => void; toggle: () => void
}) {
  const quotes = data.quotes.filter((row) => row.supplierId === supplier.id)
  const orders = data.orders.filter((row) => row.supplierId === supplier.id)
  const requestIds = new Set(quotes.map((row) => row.requestId))
  const eventIds = new Set([...orders.map((row) => row.eventId),
    ...data.requests.filter((row) => requestIds.has(row.id)).map((row) => row.eventId)])
  const paid = data.payments.filter((row) => !row.voided && orders.some((order) => order.id === row.orderId))
  return <>
    <Link className={linkStyle} to={procurementLink('vendors')}>← Vendor Directory</Link>
    <Section title={supplier.name}>
      <div className={rowStyle}>
        <div className="flex flex-wrap items-center gap-2 text-sm"><Badge variant={supplier.active ? 'success' : 'gray'}>
          {supplier.active ? 'Active' : 'Inactive'}</Badge><span>{supplier.category} · {supplier.location}</span></div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={edit}>Edit supplier</Button>
          <Button variant="ghost" onClick={toggle}>{supplier.active ? 'Deactivate supplier' : 'Reactivate supplier'}</Button>
        </div>
      </div>
      <dl className="grid gap-3 text-sm sm:grid-cols-3">
        <div><dt className="text-gray-500">Contact</dt><dd>{supplier.contactName}</dd></div>
        <div className="min-w-0 break-words"><dt className="text-gray-500">Email</dt><dd>{supplier.email ?? '—'}</dd></div>
        <div><dt className="text-gray-500">Phone</dt><dd>{supplier.phone ?? '—'}</dd></div>
      </dl>
      {supplier.deactivated && <p className="mt-3 text-sm text-gray-700">
        Deactivated by {personName(data, supplier.deactivated.by)} on {supplier.deactivated.at.slice(0, 10)}: {supplier.deactivated.reason}
      </p>}
    </Section>
    <Section title="Associated events">{eventIds.size ? <ul className="space-y-2 text-sm">
      {data.events.filter((event) => eventIds.has(event.id)).map((event) => <li key={event.id}><EventLink data={data} id={event.id} /></li>)}
    </ul> : <Empty>No events associated yet.</Empty>}</Section>
    <Section title="Quotation history">{quotes.length ? <FinanceTable label="Supplier quotation history"
      headers={['Request', 'Quantity', 'Quoted total', 'Delivery', 'Status']} rows={quotes.map((row) => {
        const request = data.requests.find((item) => item.id === row.requestId)
        return { id: row.id, cells: [
          request ? <Link className={linkStyle} to={procurementLink('quotes', '', { request: request.id })}>{request.title}</Link> : 'Request unavailable',
          row.quantity, money(row.total), row.deliveryOn,
          row.voided ? <Badge variant="gray">Voided</Badge> : request?.selectedQuoteId === row.id
            ? <Badge variant="success">Selected</Badge> : request ? <RequestStatusBadge status={request.status} /> : null,
        ] }
      })} /> : <Empty>No quotations recorded.</Empty>}</Section>
    <Section title="Order and payment history">
      {orders.length ? <FinanceTable label="Supplier order history"
        headers={['Order', 'Event', 'Status', 'Total', 'Paid', 'Outstanding']} rows={orders.map((row) => ({ id: row.id, cells: [
          <OrderLink order={row} />, <EventLink data={data} id={row.eventId} />, <OrderStatusBadge order={row} />, money(row.total),
          money(row.paid), <Link className={linkStyle} to={procurementLink('payments', '', { order: row.id })}>{money(outstandingBalance(row))}</Link>,
        ] }))} /> : <Empty>No orders or payments recorded.</Empty>}
      {paid.length > 0 && <p className="mt-3 text-sm text-gray-600">{money(paid.reduce((sum, row) => sum + row.amount, 0))} paid to this supplier in {paid.length} {paid.length === 1 ? 'payment' : 'payments'}.</p>}
    </Section>
    <Section title="Supplier history">
      <ProcurementHistory data={data} rows={data.activity.filter((row) => row.entity === 'supplier' && row.entityId === supplier.id)} label="Supplier history" />
    </Section>
  </>
}

function SupplierEditor({ current, operate, pending, close }: {
  current?: ProcurementSupplier; operate: SectionProps['operate']; pending: boolean; close: () => void
}) {
  const [error, setError] = useState('')
  // One id for this intended supplier, reused by every retry of the form.
  const [recordId] = useState(newProcurementId)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const value = (key: string) => String(form.get(key) ?? '').trim()
    const fields = { name: value('name'), category: value('category'), location: value('location'), contactName: value('contact'),
      email: value('email'), phone: value('phone') }
    if (!fields.name || !fields.location || !fields.contactName) return setError('Enter a supplier name, location and contact name.')
    if (!fields.category) return setError('Choose a service category.')
    if (fields.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.email)) return setError('Enter a valid email address.')
    const result = current
      ? await operate('update-supplier', { id: current.id, version: current.version, ...fields })
      : await operate('supplier', { id: recordId, ...fields })
    if ('error' in result) return setError(result.error)
    close()
  }
  return <Sheet title={current ? 'Edit supplier' : 'Add supplier'} onClose={close}>
    <form className="space-y-4" onSubmit={submit} noValidate>
      <div><Label htmlFor="supplier-name">Supplier name</Label>
        <Input id="supplier-name" name="name" required maxLength={120} defaultValue={current?.name} data-preview-focus /></div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Picker label="Service category" name="category" items={choices(procurementServices)} initial={current?.category} />
        <div><Label htmlFor="supplier-location">Location</Label>
          <Input id="supplier-location" name="location" required maxLength={120} defaultValue={current?.location} /></div>
        <div><Label htmlFor="supplier-contact">Contact name</Label>
          <Input id="supplier-contact" name="contact" required maxLength={120} defaultValue={current?.contactName} /></div>
        <div><Label htmlFor="supplier-email">Email (optional)</Label>
          <Input id="supplier-email" name="email" type="email" maxLength={254} defaultValue={current?.email ?? ''} /></div>
        <div><Label htmlFor="supplier-phone">Phone (optional)</Label>
          <Input id="supplier-phone" name="phone" type="tel" maxLength={40} defaultValue={current?.phone ?? ''} /></div>
      </div>
      <FormError message={error} />
      <SaveButton pending={pending}>Save supplier</SaveButton>
    </form>
  </Sheet>
}

function SupplierActivation({ supplier, operate, pending, close }: {
  supplier: ProcurementSupplier; operate: SectionProps['operate']; pending: boolean; close: () => void
}) {
  const [error, setError] = useState('')
  const deactivating = supplier.active
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const reason = String(new FormData(event.currentTarget).get('reason') ?? '').trim()
    if (deactivating && !reason) return setError('Enter the reason for deactivating this supplier.')
    const result = await operate('set-supplier-active', { id: supplier.id, version: supplier.version, active: !deactivating,
      ...(deactivating ? { reason } : {}) })
    if ('error' in result) return setError(result.error)
    close()
  }
  return <Sheet title={deactivating ? 'Deactivate supplier' : 'Reactivate supplier'} onClose={close}>
    <form className="space-y-4" onSubmit={submit} noValidate>
      <p className="text-sm text-gray-700">{deactivating
        ? supplier.name + ' will keep its history, open orders, deliveries and payments, but cannot quote, be selected or receive new orders.'
        : supplier.name + ' will be able to quote and receive orders again.'}</p>
      {deactivating && <div><Label htmlFor="supplier-reason">Reason</Label>
        <Textarea id="supplier-reason" name="reason" rows={3} maxLength={2000} required data-preview-focus /></div>}
      <FormError message={error} />
      <SaveButton pending={pending}>{deactivating ? 'Deactivate supplier' : 'Reactivate supplier'}</SaveButton>
    </form>
  </Sheet>
}
