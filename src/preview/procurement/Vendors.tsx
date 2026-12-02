import { useState, type FormEvent } from 'react'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Input, Label, Select } from '@/components/ui/Input'
import { PreviewSheet } from '../departments/DepartmentDialogs'
import { PreviewLink } from '../previewRouting'
import { Empty, linkStyle, rowStyle, Section } from '../operationsUI'
import { canManageFinance, money } from '../finance/model'
import { Choice, FinanceTable, options } from '../finance/ui'
import { orderStatus, outstandingAmount, services, type Vendor } from './model'
import { procurementPath } from './paths'
import { EventProcurementLink, VendorLink, type ProcurementProps } from './ui'

export default function Vendors({ data, eventId, update, params }: ProcurementProps) {
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('')
  const [editing, setEditing] = useState<Vendor | 'new' | null>(null)
  const { vendors, quotes, orders, requests } = data.procurement
  const manager = canManageFinance(data)
  const vendor = vendors.find((row) => row.id === params.get('vendor'))
  const matches = vendors.filter((row) => (!category || row.category === category)
    && [row.name, row.city, row.contact, row.category, row.email].some((value) => value.toLowerCase().includes(query.trim().toLowerCase())))
  const vendorOrders = orders.filter((row) => row.vendorId === vendor?.id)
  const vendorQuotes = quotes.filter((row) => row.vendorId === vendor?.id)
  const eventIds = new Set([...vendorOrders.map((row) => row.eventId),
    ...requests.filter((row) => vendorQuotes.some((quote) => quote.requestId === row.id)).map((row) => row.eventId)])

  return <div className="space-y-5">
    {vendor ? <>
      <PreviewLink className={linkStyle} to={procurementPath('vendors', eventId)}>← Vendor Directory</PreviewLink>
      <Section title={vendor.name}>
        <div className={rowStyle}>
          <div className="flex flex-wrap items-center gap-2 text-sm"><Badge variant={vendor.active ? 'success' : 'default'}>
            {vendor.active ? 'Active' : 'Inactive'}</Badge><span>{vendor.category} · {vendor.city}</span></div>
          {manager && <Button variant="secondary" onClick={() => setEditing(vendor)}>Edit supplier</Button>}
        </div>
        <dl className="grid gap-3 text-sm sm:grid-cols-3">
          <div><dt className="text-gray-500">Contact</dt><dd>{vendor.contact}</dd></div>
          <div className="min-w-0 break-words"><dt className="text-gray-500">Sample email</dt><dd>{vendor.email}</dd></div>
          <div><dt className="text-gray-500">Sample phone</dt><dd>{vendor.phone || '—'}</dd></div>
        </dl>
      </Section>
      <Section title="Associated events">{eventIds.size ? <ul className="space-y-2 text-sm">
        {data.events.filter((event) => eventIds.has(event.id)).map((event) => <li key={event.id}><EventProcurementLink data={data} id={event.id} /></li>)}
      </ul> : <Empty>No events associated yet.</Empty>}</Section>
      <Section title="Quotation history">{vendorQuotes.length ? <FinanceTable label="Supplier quotation history"
        headers={['Request', 'Quoted total', 'Payment terms']} rows={vendorQuotes.map((row) => ({ id: row.id, cells: [
          <PreviewLink className={linkStyle} to={procurementPath('quotes', '', { request: row.requestId })}>{requests.find((item) => item.id === row.requestId)?.title}</PreviewLink>,
          money(row.total), row.terms,
        ] }))} /> : <Empty>No quotations recorded.</Empty>}</Section>
      <Section title="Order and payment history">{vendorOrders.length ? <FinanceTable label="Supplier order history"
        headers={['Order', 'Event', 'Status', 'Total', 'Outstanding']} rows={vendorOrders.map((row) => ({ id: row.id, cells: [
          <PreviewLink className={linkStyle} to={procurementPath('orders', row.eventId, { order: row.id })}>{row.number} · {row.title}</PreviewLink>,
          <EventProcurementLink data={data} id={row.eventId} />, orderStatus(row), money(row.total),
          <PreviewLink className={linkStyle} to={procurementPath('payments', row.eventId, { order: row.id })}>{money(outstandingAmount(row))}</PreviewLink>,
        ] }))} /> : <Empty>No orders or payments recorded.</Empty>}</Section>
    </> : <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="grid flex-1 gap-3 sm:grid-cols-2">
          <Input aria-label="Search suppliers" placeholder="Search suppliers" value={query} onChange={(event) => setQuery(event.target.value)} />
          <Select aria-label="Supplier category" value={category} onChange={(event) => setCategory(event.target.value)}>
            <option value="">All categories</option>{services.map((item) => <option key={item}>{item}</option>)}
          </Select>
        </div>
        {manager && <Button onClick={() => setEditing('new')}>Add supplier</Button>}
      </div>
      <Section title="Suppliers">{matches.length ? <FinanceTable label="Suppliers" headers={['Supplier', 'Service', 'Location', 'Contact', 'Status']}
        rows={matches.map((row) => ({ id: row.id, cells: [
          <VendorLink data={data} id={row.id} />, row.category, row.city, row.contact,
          <Badge variant={row.active ? 'success' : 'default'}>{row.active ? 'Active' : 'Inactive'}</Badge>,
        ] }))} /> : <Empty>No suppliers match this search.</Empty>}</Section>
    </>}
    {editing && manager && <VendorEditor current={editing === 'new' ? undefined : editing}
      close={() => setEditing(null)} save={(row) => { update({ type: 'vendor', vendor: row }); setEditing(null) }} />}
  </div>
}

function VendorEditor({ current, save, close }: { current?: Vendor; save: (vendor: Vendor) => void; close: () => void }) {
  const [error, setError] = useState('')
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const value = (key: string) => String(form.get(key) ?? '').trim()
    const row: Vendor = {
      id: current?.id ?? crypto.randomUUID(), name: value('name'), city: value('city'), contact: value('contact'),
      email: value('email'), phone: value('phone'), category: value('category') as Vendor['category'], active: form.has('active'),
    }
    if (!row.name || !row.city || !row.contact) {
      setError('Enter a supplier name, location and contact.')
      return
    }
    save(row)
  }
  return <PreviewSheet title={current ? 'Edit supplier' : 'Add supplier'} onClose={close}>
    <form className="space-y-4" onSubmit={submit}>
      <div><Label htmlFor="supplier-name">Supplier name</Label><Input id="supplier-name" name="name" required defaultValue={current?.name} data-preview-focus /></div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Choice label="Service category" name="category" items={options(services)} initial={current?.category} />
        <div><Label htmlFor="supplier-city">Location</Label><Input id="supplier-city" name="city" required defaultValue={current?.city} /></div>
        <div><Label htmlFor="supplier-contact">Contact name</Label><Input id="supplier-contact" name="contact" required defaultValue={current?.contact} /></div>
        <div><Label htmlFor="supplier-email">Sample email</Label><Input id="supplier-email" name="email" type="email" required defaultValue={current?.email} /></div>
        <div><Label htmlFor="supplier-phone">Sample phone</Label><Input id="supplier-phone" name="phone" type="tel" defaultValue={current?.phone} /></div>
      </div>
      <label className="flex items-center gap-2 text-sm"><input name="active" type="checkbox" className="accent-primary-600" defaultChecked={current?.active ?? true} /> Active supplier</label>
      {error && <p role="alert" className="text-sm text-error-700">{error}</p>}
      <Button type="submit">Save supplier</Button>
    </form>
  </PreviewSheet>
}
