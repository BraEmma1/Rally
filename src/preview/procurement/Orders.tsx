import { useState, type FormEvent } from 'react'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Input, Label, Select, Textarea } from '@/components/ui/Input'
import { PreviewSheet } from '../departments/DepartmentDialogs'
import { dateIn } from '../operationsModel'
import { dateLabel, Empty, linkStyle, rowStyle, Section } from '../operationsUI'
import { PreviewLink } from '../previewRouting'
import { financePath, FinanceTable, DepartmentLink, StaffLink } from '../finance/ui'
import { canManageFinance, isPositive, money, parseMoney } from '../finance/model'
import { orderStatus, orderedQuantity, outstandingAmount, paidAmount, procurementForEvent, validQuantity, type Order } from './model'
import { procurementPath } from './paths'
import { EventProcurementLink, VendorLink, type ProcurementProps } from './ui'

type Mode = 'orders' | 'deliveries' | 'payments'
const modeTitles = { orders: 'Purchase orders', deliveries: 'Delivery tracking', payments: 'Vendor payments' }
const statuses = ['Ordered', 'Partially delivered', 'Delivered', 'Closed']

export default function Orders({ mode, data, eventId, update, params }: ProcurementProps & { mode: Mode }) {
  const [status, setStatus] = useState('')
  const scope = procurementForEvent(data.procurement, eventId)
  const selected = scope.orders.find((row) => row.id === params.get('order'))
  const orders = status ? scope.orders.filter((row) => orderStatus(row) === status) : scope.orders
  if (selected) return <div className="space-y-5">
    <PreviewLink className={linkStyle} to={procurementPath(mode, eventId)}>← {modeTitles[mode]}</PreviewLink>
    <OrderDetail key={selected.id + '/' + mode} data={data} order={selected} mode={mode} update={update} />
  </div>
  return <div className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <Select className="max-w-xs" value={status} onChange={(event) => setStatus(event.target.value)} aria-label="Order status filter">
        <option value="">All statuses</option>{statuses.map((item) => <option key={item}>{item}</option>)}
      </Select>
      {mode === 'orders' && <PreviewLink className={linkStyle + ' text-sm'} to={procurementPath('quotes', eventId)}>Create from an approved request and selected quotation</PreviewLink>}
    </div>
    <Section title={modeTitles[mode]}>
      {orders.length ? <FinanceTable label={modeTitles[mode]} headers={['Order', 'Supplier', 'Event', 'Status', 'Delivered', 'Total', 'Outstanding']}
        rows={orders.map((row) => ({ id: row.id, cells: [
          <PreviewLink className={linkStyle} to={procurementPath(mode, eventId, { order: row.id })}>{row.number} · {row.title}</PreviewLink>,
          <VendorLink data={data} id={row.vendorId} />, <EventProcurementLink data={data} id={row.eventId} />, orderStatus(row),
          orderedQuantity(row) + ' / ' + row.quantity, money(row.total), money(outstandingAmount(row)),
        ] }))} /> : <Empty>No purchase orders match this view.</Empty>}
    </Section>
  </div>
}

function OrderDetail({ order, data, mode, update }: Pick<ProcurementProps, 'data' | 'update'> & { order: Order; mode: Mode }) {
  const [recording, setRecording] = useState<'delivery' | 'payment' | null>(null)
  const manager = canManageFinance(data)
  const status = orderStatus(order)
  const delivered = orderedQuantity(order)
  const outstanding = outstandingAmount(order)
  return <div className="space-y-5">
    <Section title={order.number + ' · ' + order.title}>
      <div className={rowStyle}><Badge variant={status === 'Closed' ? 'success' : 'primary'}>{status}</Badge>
        <span className="text-sm text-gray-600">Ordered on {dateLabel(order.date)}</span></div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
        <dt>Supplier</dt><dd><VendorLink data={data} id={order.vendorId} /></dd>
        <dt>Event</dt><dd><EventProcurementLink data={data} id={order.eventId} /></dd>
        <dt>Department</dt><dd><DepartmentLink data={data} id={order.departmentId} /></dd>
        <dt>Ordered by</dt><dd><StaffLink data={data} id={order.personId} /></dd>
        <dt>Delivery due</dt><dd>{dateLabel(order.deliveryDate)}</dd>
        <dt>Delivered</dt><dd>{delivered} of {order.quantity} units</dd>
        <dt>Payment terms</dt><dd className="break-words">{order.terms}</dd>
        <dt>Order total</dt><dd>{money(order.total)}</dd>
        <dt>Paid to date</dt><dd>{money(paidAmount(order))}</dd>
        <dt>Outstanding</dt><dd className="font-semibold">{money(outstanding)}</dd>
      </dl>
      <div className="mt-4 flex flex-wrap gap-4 text-sm">
        <PreviewLink className={linkStyle} to={procurementPath('quotes', order.eventId, { request: order.requestId })}>View selected quotation</PreviewLink>
        <PreviewLink className={linkStyle} to={procurementPath('deliveries', order.eventId, { order: order.id })}>Delivery tracking</PreviewLink>
        <PreviewLink className={linkStyle} to={procurementPath('payments', order.eventId, { order: order.id })}>Vendor payments</PreviewLink>
        <PreviewLink className={linkStyle} to={financePath('', order.eventId)}>View event finances</PreviewLink>
      </div>
    </Section>
    {mode !== 'payments' && <Section title="Delivery history">
      {order.deliveries.length ? <FinanceTable label="Delivery history" headers={['Date', 'Quantity', 'Recorded by', 'Notes']}
        rows={order.deliveries.map((row) => ({ id: row.id, cells: [
          dateLabel(row.date), row.quantity, <StaffLink data={data} id={row.personId} />, row.note || '—',
        ] }))} /> : <Empty>No deliveries recorded.</Empty>}
      {manager && delivered < order.quantity && <Button className="mt-3" onClick={() => setRecording('delivery')}>Record delivery</Button>}
    </Section>}
    {mode !== 'deliveries' && <Section title="Payment history">
      {order.payments.length ? <FinanceTable label="Payment history" headers={['Date', 'Amount', 'Recorded by', 'Reference or notes']}
        rows={order.payments.map((row) => ({ id: row.id, cells: [
          dateLabel(row.date), money(row.amount), <StaffLink data={data} id={row.personId} />, row.note || '—',
        ] }))} /> : <Empty>No vendor payments recorded.</Empty>}
      {manager && outstanding > 0 && <Button className="mt-3" onClick={() => setRecording('payment')}>Record vendor payment</Button>}
    </Section>}
    {recording && manager && <RecordTransaction kind={recording} order={order} update={update} close={() => setRecording(null)} />}
  </div>
}

function RecordTransaction({ kind, order, update, close }: {
  kind: 'delivery' | 'payment'
  order: Order
  update: ProcurementProps['update']
  close: () => void
}) {
  const [error, setError] = useState('')
  const delivery = kind === 'delivery'
  const remaining = order.quantity - orderedQuantity(order)
  const balance = outstandingAmount(order)
  const title = delivery ? 'Record delivery' : 'Record vendor payment'
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const entry = { id: crypto.randomUUID(), orderId: order.id, date: String(form.get('date')), note: String(form.get('note')).trim() }
    if (delivery) {
      const quantity = Number(form.get('value'))
      if (!validQuantity(quantity) || quantity > remaining) {
        setError('Enter a whole quantity within the units still due.')
        return
      }
      update({ type: 'delivery', ...entry, quantity })
    } else {
      const amount = parseMoney(form.get('value'))
      if (!isPositive(amount) || amount > balance) {
        setError('Enter a positive GHS amount up to the outstanding balance.')
        return
      }
      update({ type: 'payment', ...entry, amount })
    }
    close()
  }
  return <PreviewSheet title={title} onClose={close}>
    <form className="space-y-4" onSubmit={submit}>
      <p className="text-sm text-gray-600">{order.number} · {delivery ? remaining + ' units remaining' : money(balance) + ' outstanding'}</p>
      <div><Label htmlFor="proc-entry-value">{delivery ? 'Quantity delivered' : 'Payment amount (GHS)'}</Label>
        <Input id="proc-entry-value" name="value" required data-preview-focus
          inputMode={delivery ? 'numeric' : 'decimal'} defaultValue={delivery ? remaining : balance / 100} /></div>
      <div><Label htmlFor="proc-entry-date">{delivery ? 'Delivery date' : 'Payment date'}</Label>
        <Input id="proc-entry-date" name="date" type="date" required defaultValue={dateIn(0)} /></div>
      <div><Label htmlFor="proc-entry-notes">{delivery ? 'Delivery notes' : 'Reference or notes'}</Label>
        <Textarea id="proc-entry-notes" name="note" rows={3} /></div>
      {error && <p role="alert" className="text-sm text-error-700">{error}</p>}
      <Button type="submit">{title}</Button>
    </form>
  </PreviewSheet>
}
