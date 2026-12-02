import { useState, type FormEvent } from 'react'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Input, Label, Select, Textarea } from '@/components/ui/Input'
import { PreviewSheet } from '../departments/DepartmentDialogs'
import { dateIn } from '../operationsModel'
import { dateLabel, Empty, eventName, linkStyle, personName, rowStyle, Section } from '../operationsUI'
import { PreviewLink } from '../previewRouting'
import { canManageFinance, isPositive, money, parseMoney } from '../finance/model'
import { Choice, DepartmentLink, FinanceTable, options, StaffLink } from '../finance/ui'
import { procurementForEvent, services, validQuantity, type ProcurementRequest, type RequestFields } from './model'
import { procurementPath } from './paths'
import { EventProcurementLink, VendorLink, type ProcurementProps } from './ui'

export function Requests(props: ProcurementProps) {
  const { data, eventId, params } = props
  const [status, setStatus] = useState('')
  const [creating, setCreating] = useState(false)
  const scope = procurementForEvent(data.procurement, eventId)
  const request = scope.requests.find((row) => row.id === params.get('request'))
  const requests = scope.requests.filter((row) => !status || row.status === status)
  if (request) return <div className="space-y-5">
    <PreviewLink className={linkStyle} to={procurementPath('requests', eventId)}>← Procurement Requests</PreviewLink>
    <RequestDetail key={request.id} {...props} request={request} />
  </div>
  return <div className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <Select className="max-w-xs" aria-label="Procurement request status" value={status} onChange={(event) => setStatus(event.target.value)}>
        <option value="">All statuses</option>{['Pending', 'Approved', 'Rejected'].map((item) => <option key={item}>{item}</option>)}
      </Select>
      <Button onClick={() => setCreating(true)}>Create procurement request</Button>
    </div>
    <Section title="Requests for goods and services">
      {requests.length ? <FinanceTable label="Procurement requests" headers={['Request', 'Event', 'Department', 'Required by', 'Estimate', 'Status']}
        rows={requests.map((row) => ({ id: row.id, cells: [
          <PreviewLink className={linkStyle} to={procurementPath('requests', eventId, { request: row.id })}>{row.title}</PreviewLink>,
          <EventProcurementLink data={data} id={row.eventId} />, <DepartmentLink data={data} id={row.departmentId} />,
          dateLabel(row.requiredDate), money(row.estimatedCost), <RequestStatus status={row.status} />,
        ] }))} /> : <Empty>No requests match this view.</Empty>}
    </Section>
    {creating && <RequestEditor {...props} close={() => setCreating(false)} />}
  </div>
}

function RequestStatus({ status }: Pick<ProcurementRequest, 'status'>) {
  return <Badge variant={status === 'Approved' ? 'success' : status === 'Rejected' ? 'error' : 'warning'}>{status}</Badge>
}

function RequestEditor({ data, eventId, update, close }: ProcurementProps & { close: () => void }) {
  const [error, setError] = useState('')
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const value = (key: string) => String(form.get(key) ?? '').trim()
    const fields: RequestFields = {
      title: value('title'), eventId: value('event'), departmentId: value('department'), category: value('category') as RequestFields['category'],
      quantity: Number(value('quantity')), estimatedCost: parseMoney(form.get('estimate')), requiredDate: value('required-date'),
      instructions: value('details'),
    }
    if (!fields.title || !validQuantity(fields.quantity) || !isPositive(fields.estimatedCost)) {
      setError('Enter a title, whole quantity and positive estimate in GHS.')
      return
    }
    update({ type: 'request', id: crypto.randomUUID(), fields })
    close()
  }
  return <PreviewSheet title="Create procurement request" onClose={close}>
    <form onSubmit={submit} className="space-y-4">
      <div><Label htmlFor="proc-title">Request title</Label><Input id="proc-title" name="title" required maxLength={140} data-preview-focus /></div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Choice label="Event" name="event" items={data.events} initial={eventId} />
        <Choice label="Department" name="department" items={data.departments} />
        <Choice label="Service category" name="category" items={options(services)} />
        <div><Label htmlFor="proc-quantity">Quantity</Label><Input id="proc-quantity" name="quantity" type="number" min={1} step={1} required /></div>
        <div><Label htmlFor="proc-estimate">Estimated total (GHS)</Label><Input id="proc-estimate" name="estimate" inputMode="decimal" required /></div>
        <div><Label htmlFor="proc-date">Required date</Label><Input id="proc-date" name="required-date" type="date" required /></div>
      </div>
      <div><Label htmlFor="proc-details">Specifications or instructions</Label><Textarea id="proc-details" name="details" rows={3} /></div>
      <p className="text-sm text-gray-600">Requesting as {personName(data, data.personId)}.</p>
      {error && <p role="alert" className="text-sm text-error-700">{error}</p>}
      <Button type="submit">Submit procurement request</Button>
    </form>
  </PreviewSheet>
}

function RequestDetail({ data, eventId, update, request }: ProcurementProps & { request: ProcurementRequest }) {
  const [comment, setComment] = useState('')
  const [error, setError] = useState('')
  const manager = canManageFinance(data)
  const order = data.procurement.orders.find((row) => row.requestId === request.id)
  const canReview = manager && request.status === 'Pending' && request.personId !== data.personId
  function review(approved: boolean) {
    if (!comment.trim()) {
      setError('Enter a review comment.')
      return
    }
    update({ type: 'review', id: request.id, approved, comment })
    setError('')
  }
  return <Section title={request.title}>
    <div className="space-y-4">
      <RequestStatus status={request.status} />
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
        <dt>Event</dt><dd><EventProcurementLink data={data} id={request.eventId} /></dd>
        <dt>Department</dt><dd><DepartmentLink data={data} id={request.departmentId} /></dd>
        <dt>Requested by</dt><dd><StaffLink data={data} id={request.personId} /></dd>
        <dt>Service</dt><dd>{request.category}</dd>
        <dt>Quantity</dt><dd>{request.quantity}</dd>
        <dt>Estimated total</dt><dd>{money(request.estimatedCost)}</dd>
        <dt>Required date</dt><dd>{dateLabel(request.requiredDate)}</dd>
      </dl>
      {request.instructions && <p className="whitespace-pre-wrap break-words text-sm text-gray-700">{request.instructions}</p>}
      {request.comment && <div className="rounded-md bg-gray-50 p-3 text-sm">
        <p className="font-medium">Review by {personName(data, request.reviewerId)}</p><p className="whitespace-pre-wrap break-words">{request.comment}</p>
      </div>}
      {canReview && <div className="space-y-2">
        <Label htmlFor="proc-review-comment">Review comment</Label>
        <Textarea id="proc-review-comment" value={comment} onChange={(event) => setComment(event.target.value)} rows={3} />
        {error && <p role="alert" className="text-sm text-error-700">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => review(true)}>Approve procurement request</Button>
          <Button variant="secondary" onClick={() => review(false)}>Reject procurement request</Button>
        </div>
      </div>}
      <div className="flex flex-wrap gap-4 text-sm">
        <PreviewLink className={linkStyle} to={procurementPath('quotes', eventId, { request: request.id })}>Compare supplier quotations</PreviewLink>
        {order && <PreviewLink className={linkStyle} to={procurementPath('orders', eventId, { order: order.id })}>View {order.number}</PreviewLink>}
      </div>
    </div>
  </Section>
}

export function Quotations(props: ProcurementProps) {
  const { data, eventId, update, params } = props
  const [adding, setAdding] = useState(false)
  const scope = procurementForEvent(data.procurement, eventId)
  const request = scope.requests.find((row) => row.id === params.get('request'))
  const manager = canManageFinance(data)
  const order = scope.orders.find((row) => row.requestId === request?.id)
  const quotes = scope.quotes.filter((row) => row.requestId === request?.id).sort((a, b) => a.total - b.total)
  const eligibleVendors = scope.vendors.filter((vendor) => vendor.active && vendor.category === request?.category)
  const canEdit = manager && !!request && request.status !== 'Rejected' && !order
  const selected = quotes.find((row) => row.id === request?.selectedQuoteId)
  const selectedActive = scope.vendors.some((vendor) => vendor.id === selected?.vendorId && vendor.active)

  return <div className="space-y-5">
    <Section title="Quotation comparison">
      {scope.requests.length ? <ul className="divide-y divide-gray-100">
        {scope.requests.map((row) => <li key={row.id} className={rowStyle}>
          <div className="text-sm"><PreviewLink className={linkStyle} to={procurementPath('quotes', eventId, { request: row.id })}
            aria-current={row.id === request?.id ? 'page' : undefined}>{row.title}</PreviewLink>
            <p className="text-gray-600">{eventName(data, row.eventId)}</p></div>
          <RequestStatus status={row.status} />
        </li>)}
      </ul> : <Empty>No procurement requests for this event.</Empty>}
    </Section>
    {request && <Section title={request.title}>
      <div className={rowStyle}>
        <p className="text-sm text-gray-600">{request.quantity} units · Required {dateLabel(request.requiredDate)} · Estimated {money(request.estimatedCost)}</p>
        {canEdit && eligibleVendors.length > 0 && <Button onClick={() => setAdding(true)}>Record quotation</Button>}
      </div>
      {canEdit && !eligibleVendors.length && <Empty>Add or activate a supplier in this service category to record a quotation.</Empty>}
      {quotes.length ? <FinanceTable label="Supplier quotation comparison" headers={['Supplier', 'Total', 'Delivery date', 'Payment terms', 'Selection']}
        rows={quotes.map((quote) => ({ id: quote.id, cells: [
          <VendorLink data={data} id={quote.vendorId} />, money(quote.total), dateLabel(quote.deliveryDate), quote.terms,
          quote.id === selected?.id ? <Badge variant="success">Preferred supplier</Badge>
            : canEdit && scope.vendors.some((vendor) => vendor.id === quote.vendorId && vendor.active)
              && <Button variant="secondary" size="sm" onClick={() => update({ type: 'select', requestId: request.id, quoteId: quote.id })}>Select supplier</Button>,
        ] }))} /> : <Empty>No quotations recorded for this request.</Empty>}
      <div className="mt-4 flex flex-wrap items-center gap-3">
        {order ? <PreviewLink className={linkStyle} to={procurementPath('orders', eventId, { order: order.id })}>View {order.number}</PreviewLink> :
          canEdit && request.status === 'Approved' && selectedActive && <Button onClick={() => update({
            type: 'order', id: crypto.randomUUID(), requestId: request.id, date: dateIn(0),
          })}>Create purchase order</Button>}
        <PreviewLink className={linkStyle + ' text-sm'} to={procurementPath('requests', eventId, { request: request.id })}>View request details</PreviewLink>
      </div>
    </Section>}
    {adding && canEdit && request && <QuoteEditor key={request.id} request={request} suppliers={eligibleVendors} update={update} close={() => setAdding(false)} />}
  </div>
}

function QuoteEditor({ request, suppliers, update, close }: {
  request: ProcurementRequest
  suppliers: { id: string; name: string }[]
  update: ProcurementProps['update']
  close: () => void
}) {
  const [error, setError] = useState('')
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const total = parseMoney(form.get('total'))
    const terms = String(form.get('terms')).trim()
    if (!isPositive(total) || !terms) {
      setError('Enter a positive GHS total and the quoted payment terms.')
      return
    }
    update({ type: 'quote', quote: {
      id: crypto.randomUUID(), requestId: request.id, vendorId: String(form.get('supplier')), total,
      deliveryDate: String(form.get('delivery')), terms,
    } })
    close()
  }
  return <PreviewSheet title="Record quotation" onClose={close}>
    <form className="space-y-4" onSubmit={submit}>
      <Choice label="Supplier" name="supplier" items={suppliers} />
      <div><Label htmlFor="quote-total">Quoted total (GHS)</Label><Input id="quote-total" name="total" inputMode="decimal" required /></div>
      <div><Label htmlFor="quote-delivery">Quoted delivery date</Label><Input id="quote-delivery" name="delivery" type="date" required /></div>
      <div><Label htmlFor="quote-terms">Payment terms</Label><Textarea id="quote-terms" name="terms" required rows={3} /></div>
      {error && <p role="alert" className="text-sm text-error-700">{error}</p>}
      <Button type="submit">Save quotation</Button>
    </form>
  </PreviewSheet>
}
