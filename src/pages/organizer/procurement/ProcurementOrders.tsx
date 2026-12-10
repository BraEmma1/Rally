import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Input, Label, Select, Textarea } from '@/components/ui/Input'
import { amountInput, isValidAmount, money, parseAmount } from '@/lib/financeMetrics'
import { newProcurementId, type ProcurementWorkspace, type PurchaseOrder } from '@/lib/procurement'
import {
  deliveryState, isValidQuantity, outstandingBalance, outstandingCommitment, parseQuantity, paymentState, remainingUnits,
} from '@/lib/procurementModel'
import { FinanceTable } from '@/preview/finance/ui'
import { Empty, linkStyle, Section } from '@/preview/operationsUI'
import { businessToday, FinanceSheet as Sheet, FormError, SaveButton } from '../finance/financeUI'
import { ProcurementHistory } from './ProcurementHistory'
import { ReasonSheet } from './ProcurementRequests'
import {
  DepartmentLink, EventLink, financeLink, isArchived, ManagerOnly, OrderLink, OrderStatusBadge, personName, procurementLink, ReadOnlyNote,
  SupplierLink, type Operate, type SectionProps,
} from './procurementUI'

export type OrderMode = 'orders' | 'deliveries' | 'payments'
const modeTitles: Record<OrderMode, string> = { orders: 'Purchase orders', deliveries: 'Delivery tracking', payments: 'Vendor payments' }
const filters: Record<OrderMode, { id: string; label: string; match: (order: PurchaseOrder) => boolean }[]> = {
  orders: [
    { id: 'Open', label: 'Open', match: (row) => row.status === 'Open' },
    { id: 'Closed', label: 'Closed', match: (row) => row.status === 'Closed' },
    { id: 'Cancelled', label: 'Cancelled', match: (row) => row.status === 'Cancelled' },
  ],
  deliveries: [
    { id: 'due', label: 'Awaiting delivery', match: (row) => remainingUnits(row) > 0 },
    { id: 'partial', label: 'Partially delivered', match: (row) => row.status !== 'Cancelled' && deliveryState(row) === 'Partially delivered' },
    { id: 'delivered', label: 'Delivered', match: (row) => deliveryState(row) === 'Delivered' },
  ],
  payments: [
    { id: 'due', label: 'Outstanding balance', match: (row) => outstandingBalance(row) > 0 },
    { id: 'deposit', label: 'Paid before delivery', match: (row) => row.paid > 0 && row.delivered < row.quantity },
    { id: 'paid', label: 'Fully paid', match: (row) => paymentState(row) === 'Paid' },
  ],
}

export default function ProcurementOrders({ mode, data, eventId, params, operate, pending }: SectionProps & { mode: OrderMode }) {
  const [filter, setFilter] = useState('')
  if (!data.canManage) return <ManagerOnly />
  const scope = data.orders.filter((row) => !eventId || row.eventId === eventId)
  const selected = scope.find((row) => row.id === params.get('order')) ?? data.orders.find((row) => row.id === params.get('order'))
  if (selected) return <div className="space-y-5">
    <Link className={linkStyle} to={procurementLink(mode, eventId)}>← {modeTitles[mode]}</Link>
    <OrderDetail key={selected.id} data={data} order={selected} mode={mode} operate={operate} pending={pending} />
  </div>
  const rule = filters[mode].find((item) => item.id === filter)
  const orders = rule ? scope.filter(rule.match) : scope
  const headers = mode === 'deliveries' ? ['Order', 'Supplier', 'Event', 'Status', 'Delivery due', 'Delivered', 'Remaining']
    : mode === 'payments' ? ['Order', 'Supplier', 'Event', 'Status', 'Total', 'Paid', 'Outstanding']
      : ['Order', 'Supplier', 'Event', 'Status', 'Issued', 'Delivered', 'Total', 'Outstanding']
  return <div className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <Select className="max-w-xs" value={filter} onChange={(event) => setFilter(event.target.value)} aria-label={modeTitles[mode] + ' filter'}>
        <option value="">All orders</option>{filters[mode].map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
      </Select>
      {mode === 'orders' && <Link className={linkStyle + ' text-sm'} to={procurementLink('requests', eventId)}>Issue from an approved request</Link>}
    </div>
    <p className="text-sm text-gray-600">{mode === 'payments'
      ? 'Each supplier payment is recorded in Finance as an actual expense and reduces the order’s outstanding commitment by the same amount. Deposits may be paid before delivery.'
      : mode === 'deliveries' ? 'Record partial or complete deliveries against each order. Deliveries can never exceed the ordered quantity.'
        : 'An open order’s unpaid balance is an outstanding commitment in Finance. Orders close when fully delivered and fully paid.'}</p>
    <Section title={modeTitles[mode]}>
      {orders.length ? <FinanceTable label={modeTitles[mode]} headers={headers}
        rows={orders.map((row) => ({ id: row.id, cells: [
          <OrderLink order={row} section={mode} eventId={eventId} />, <SupplierLink data={data} id={row.supplierId} />,
          <EventLink data={data} id={row.eventId} />, <OrderStatusBadge order={row} />,
          ...(mode === 'deliveries' ? [row.deliveryDue, row.delivered + ' / ' + row.quantity, remainingUnits(row)]
            : mode === 'payments' ? [money(row.total), money(row.paid), money(outstandingBalance(row))]
              : [row.issuedOn, row.delivered + ' / ' + row.quantity, money(row.total), money(outstandingBalance(row))]),
        ] }))} /> : <Empty>{scope.length ? 'No purchase orders match this view.' : 'No purchase orders yet. Orders are issued from approved requests.'}</Empty>}
    </Section>
  </div>
}

function OrderDetail({ data, order, mode, operate, pending }: {
  data: ProcurementWorkspace; order: PurchaseOrder; mode: OrderMode; operate: Operate; pending: boolean
}) {
  const [sheet, setSheet] = useState<{ kind: 'delivery' | 'payment' | 'cancel' } | { kind: 'void-delivery' | 'void-payment'; id: string } | null>(null)
  const archived = isArchived(data, order.eventId)
  const open = order.status === 'Open' && !archived
  const deliveries = data.deliveries.filter((row) => row.orderId === order.id)
  const payments = data.payments.filter((row) => row.orderId === order.id)
  const request = data.requests.find((row) => row.id === order.requestId)
  const decision = data.decisions.find((row) => row.id === order.decisionId)
  const history = data.activity.filter((row) => row.entityId === order.id
    || (row.entity === 'delivery' && deliveries.some((item) => item.id === row.entityId))
    || (row.entity === 'payment' && payments.some((item) => item.id === row.entityId)))
  return <div className="space-y-5">
    {archived && <ReadOnlyNote />}
    <Section title={order.number + ' · ' + order.title}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <OrderStatusBadge order={order} />
        <span className="text-sm text-gray-600">Issued on {order.issuedOn} by {personName(data, order.issuedBy)}</span>
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
        <dt>Supplier</dt><dd><SupplierLink data={data} id={order.supplierId} /></dd>
        <dt>Event</dt><dd><EventLink data={data} id={order.eventId} /></dd>
        <dt>Department</dt><dd><DepartmentLink data={data} id={order.departmentId} /></dd>
        <dt>Category</dt><dd>{order.category} · {order.financeCategory} in Finance</dd>
        {decision && <><dt>Approved by</dt><dd>{personName(data, decision.decidedBy)}: {decision.comment}</dd></>}
        <dt>Delivery due</dt><dd>{order.deliveryDue}</dd>
        <dt>Delivered</dt><dd>{order.delivered} of {order.quantity} units</dd>
        <dt>Payment terms</dt><dd className="whitespace-pre-wrap break-words">{order.terms}</dd>
        <dt>Order total</dt><dd>{money(order.total)}</dd>
        <dt>Paid to date</dt><dd>{money(order.paid)}</dd>
        <dt>Outstanding</dt><dd className="font-semibold">{money(outstandingBalance(order))}</dd>
        <dt>Finance commitment</dt><dd>{money(outstandingCommitment(order))}</dd>
      </dl>
      {order.status === 'Cancelled' && <p className="mt-3 text-sm text-gray-700">Cancelled by {personName(data, order.cancelledBy)}: {order.cancelReason}.
        {order.paid > 0 && ' Payments already made remain actual expenses in Finance.'}</p>}
      <div className="mt-4 flex flex-wrap gap-4 text-sm">
        {request && <Link className={linkStyle} to={procurementLink('requests', '', { request: request.id })}>View request and approval</Link>}
        {mode !== 'deliveries' && <Link className={linkStyle} to={procurementLink('deliveries', '', { order: order.id })}>Delivery tracking</Link>}
        {mode !== 'payments' && <Link className={linkStyle} to={procurementLink('payments', '', { order: order.id })}>Vendor payments</Link>}
        <Link className={linkStyle} to={financeLink('expenses', order.eventId)}>View event expenses</Link>
      </div>
      {open && (order.delivered > 0
        ? <p className="mt-4 text-sm text-gray-600">Deliveries are recorded against this order, so it cannot be cancelled: the supplier is owed for what was received. Void a delivery only if it was recorded in error.</p>
        : <Button className="mt-4" variant="ghost" onClick={() => setSheet({ kind: 'cancel' })}>Cancel purchase order</Button>)}
    </Section>
    {mode !== 'payments' && <Section title="Delivery history">
      {deliveries.length ? <FinanceTable label="Delivery history" headers={['Date', 'Quantity', 'Recorded by', 'Notes', 'Status']}
        rows={deliveries.map((row) => ({ id: row.id, cells: [
          row.deliveredOn, <span className={row.voided ? 'text-gray-500 line-through' : undefined}>{row.quantity}</span>,
          personName(data, row.recordedBy), <span className="whitespace-pre-wrap break-words">{row.note || '—'}</span>,
          row.voided ? <span className="text-xs text-gray-600"><Badge variant="gray">Voided</Badge> {personName(data, row.voided.by)}: {row.voided.reason}</span>
            : !archived && order.status !== 'Cancelled' ? <Button size="sm" variant="ghost" aria-label={'Void delivery of ' + row.quantity + ' on ' + row.deliveredOn}
              onClick={() => setSheet({ kind: 'void-delivery', id: row.id })}>Void</Button> : null,
        ] }))} /> : <Empty>No deliveries recorded.</Empty>}
      {open && remainingUnits(order) > 0 && <Button className="mt-3" onClick={() => setSheet({ kind: 'delivery' })}>Record delivery</Button>}
    </Section>}
    {mode !== 'deliveries' && <Section title="Payment history">
      {payments.length ? <FinanceTable label="Payment history" headers={['Date', 'Amount', 'Recorded by', 'Reference', 'Status']}
        rows={payments.map((row) => ({ id: row.id, cells: [
          row.paidOn, <span className={row.voided ? 'text-gray-500 line-through' : undefined}>{money(row.amount)}</span>,
          personName(data, row.recordedBy), <span className="break-words">{row.reference || '—'}</span>,
          row.voided ? <span className="text-xs text-gray-600"><Badge variant="gray">Voided</Badge> {personName(data, row.voided.by)}: {row.voided.reason}</span>
            : !archived ? <Button size="sm" variant="ghost" aria-label={'Void payment of ' + money(row.amount) + ' on ' + row.paidOn}
              onClick={() => setSheet({ kind: 'void-payment', id: row.id })}>Void</Button> : null,
        ] }))} /> : <Empty>No supplier payments recorded.</Empty>}
      {open && outstandingBalance(order) > 0 && <Button className="mt-3" onClick={() => setSheet({ kind: 'payment' })}>Record supplier payment</Button>}
    </Section>}
    <Section title="Order history">
      <ProcurementHistory data={data} rows={history} label="Order history" />
    </Section>
    {(sheet?.kind === 'delivery' || sheet?.kind === 'payment') && <RecordEntry kind={sheet.kind} order={order} operate={operate} pending={pending}
      close={() => setSheet(null)} />}
    {sheet?.kind === 'cancel' && <ReasonSheet title="Cancel purchase order" submitLabel="Cancel purchase order" pending={pending}
      note={'Cancelling ends the order’s outstanding commitment of ' + money(outstandingCommitment(order)) + '. '
        + (order.paid > 0 ? money(order.paid) + ' already paid stays an actual expense; recover any refund outside Rally. ' : '')
        + 'Only an order with no recorded delivery can be cancelled. The order and its history are kept. To buy again, submit a new request.'}
      submit={(reason) => operate('cancel-order', { id: order.id, version: order.version, reason })} close={() => setSheet(null)} />}
    {sheet?.kind === 'void-delivery' && <ReasonSheet title="Void delivery" submitLabel="Void delivery" pending={pending}
      note={'The delivery stays in the history, marked voided.' + (order.status === 'Closed' ? ' The order reopens.' : '')}
      submit={(reason) => operate('void-delivery', { id: sheet.id, reason })} close={() => setSheet(null)} />}
    {sheet?.kind === 'void-payment' && <ReasonSheet title="Void supplier payment" submitLabel="Void payment" pending={pending}
      note={'Voiding also voids its Finance expense in the same change, returning the amount to the order’s outstanding balance'
        + (order.status === 'Cancelled' ? '.' : ' and commitment.') + (order.status === 'Closed' ? ' The order reopens.' : '')}
      submit={(reason) => operate('void-payment', { id: sheet.id, reason })} close={() => setSheet(null)} />}
  </div>
}

function RecordEntry({ kind, order, operate, pending, close }: {
  kind: 'delivery' | 'payment'; order: PurchaseOrder; operate: Operate; pending: boolean; close: () => void
}) {
  const [error, setError] = useState('')
  // One id for this intended record, reused by every retry, so a resend never records it twice.
  const [recordId] = useState(newProcurementId)
  const delivery = kind === 'delivery'
  const remaining = remainingUnits(order)
  const balance = outstandingBalance(order)
  const today = businessToday()
  const title = delivery ? 'Record delivery' : 'Record supplier payment'
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const date = String(form.get('date') ?? '')
    const note = String(form.get('note') ?? '').trim()
    if (!date) return setError('Choose the date.')
    if (date > today) return setError((delivery ? 'A delivery' : 'A payment') + ' date cannot be later than today in Ghana (GMT).')
    let result
    if (delivery) {
      const quantity = parseQuantity(form.get('value'))
      if (!isValidQuantity(quantity) || quantity > remaining) return setError('Enter a whole quantity up to the ' + remaining + ' units still due.')
      result = await operate('delivery', { id: recordId, orderId: order.id, quantity, date, note })
    } else {
      const amount = parseAmount(form.get('value'))
      if (!isValidAmount(amount) || amount > balance) return setError('Enter a positive GHS amount up to the outstanding balance of ' + money(balance) + '.')
      result = await operate('payment', { id: recordId, orderId: order.id, amount, date, reference: note })
    }
    if ('error' in result) return setError(result.error)
    close()
  }
  return <Sheet title={title} onClose={close}>
    <form className="space-y-4" onSubmit={submit} noValidate>
      <p className="text-sm text-gray-600">{order.number} · {delivery ? remaining + ' of ' + order.quantity + ' units still due'
        : money(balance) + ' outstanding of ' + money(order.total)}</p>
      <div><Label htmlFor="proc-entry-value">{delivery ? 'Quantity delivered' : 'Payment amount (GHS)'}</Label>
        <Input id="proc-entry-value" name="value" required data-preview-focus inputMode={delivery ? 'numeric' : 'decimal'}
          defaultValue={delivery ? remaining : amountInput(balance)} /></div>
      <div><Label htmlFor="proc-entry-date">{delivery ? 'Delivery date' : 'Payment date'}</Label>
        <Input id="proc-entry-date" name="date" type="date" required max={today} defaultValue={today} /></div>
      <div><Label htmlFor="proc-entry-notes">{delivery ? 'Delivery notes (optional)' : 'Payment reference (optional)'}</Label>
        {delivery ? <Textarea id="proc-entry-notes" name="note" rows={3} maxLength={1000} />
          : <Input id="proc-entry-notes" name="note" maxLength={200} />}</div>
      {!delivery && <p className="text-sm text-gray-600">The payment is recorded in Finance as an actual expense and reduces this order’s
        outstanding commitment by the same amount.</p>}
      <FormError message={error} />
      <SaveButton pending={pending}>{title}</SaveButton>
    </form>
  </Sheet>
}
