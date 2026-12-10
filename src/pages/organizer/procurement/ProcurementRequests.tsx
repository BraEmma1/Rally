import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Input, Label, Select, Textarea } from '@/components/ui/Input'
import { amountInput, isValidAmount, money, parseAmount } from '@/lib/financeMetrics'
import {
  newProcurementId, type ProcurementQuote, type ProcurementRequest, type ProcurementWorkspace,
} from '@/lib/procurement'
import { compareQuotes, isValidQuantity, parseQuantity, procurementServices, serviceFinanceCategory } from '@/lib/procurementModel'
import { FinanceTable } from '@/preview/finance/ui'
import { Empty, linkStyle, rowStyle, Section } from '@/preview/operationsUI'
import { choices, FinanceSheet as Sheet, FormError, Picker, SaveButton } from '../finance/financeUI'
import { ProcurementHistory } from './ProcurementHistory'
import {
  DepartmentLink, departmentChoices, departmentName, EventLink, eventName, isArchived, ManagerOnly, personName, procurementLink,
  ReadOnlyNote, RequestStatusBadge, SupplierLink, supplierName, writableEvents, type Operate, type SectionProps,
} from './procurementUI'

const statusFilters = ['Pending', 'Approved', 'Rejected', 'Ordered', 'Cancelled'] as const

export function ProcurementRequests(props: SectionProps) {
  const { data, eventId, params } = props
  const [status, setStatus] = useState('')
  const [creating, setCreating] = useState(false)
  const scope = data.requests.filter((row) => !eventId || row.eventId === eventId)
  const requests = scope.filter((row) => !status || row.status === status)
  const request = data.requests.find((row) => row.id === params.get('request'))
  if (request) return <div className="space-y-5">
    <Link className={linkStyle} to={procurementLink('requests', eventId)}>← Procurement Requests</Link>
    <RequestDetail key={request.id} {...props} request={request} />
  </div>
  const requestable = writableEvents(data)
  return <div className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm text-gray-600">{data.canManage
        ? 'Requests for goods and services. A request is approved for one selected quotation, then ordered; requests and quotations are not financial commitments.'
        : 'Submit and track your own procurement requests for events you manage.'}</p>
      {requestable.length > 0 && <Button onClick={() => setCreating(true)}>Create procurement request</Button>}
    </div>
    {!requestable.length && <p role="status" className="text-sm text-gray-600">
      {data.canManage ? 'There are no active events to request goods or services for.' : 'You can submit requests once you manage an active event.'}
    </p>}
    <div className="max-w-xs"><Select aria-label="Procurement request status" value={status} onChange={(event) => setStatus(event.target.value)}>
      <option value="">All statuses</option>{statusFilters.map((item) => <option key={item}>{item}</option>)}
    </Select></div>
    <Section title={data.canManage ? 'Requests for goods and services' : 'My procurement requests'}>
      {requests.length ? <FinanceTable label="Procurement requests" headers={['Request', 'Event', 'Department', 'Required by', 'Estimate', 'Status']}
        rows={requests.map((row) => ({ id: row.id, cells: [
          <Link className={linkStyle} to={procurementLink('requests', eventId, { request: row.id })}>{row.title}</Link>,
          <EventLink data={data} id={row.eventId} />, <DepartmentLink data={data} id={row.departmentId} />,
          row.requiredOn, money(row.estimatedCost), <RequestStatusBadge status={row.status} />,
        ] }))} /> : <Empty>{scope.length ? 'No requests match this view.' : 'No procurement requests yet.'}</Empty>}
    </Section>
    {creating && <RequestEditor data={data} eventId={eventId} operate={props.operate} pending={props.pending} close={() => setCreating(false)} />}
  </div>
}

function RequestEditor({ data, eventId, operate, pending, close, request }: {
  data: ProcurementWorkspace; eventId: string; operate: Operate; pending: boolean; close: () => void; request?: ProcurementRequest
}) {
  const events = writableEvents(data)
  const [chosenEvent, setChosenEvent] = useState(request?.eventId ?? (events.some((event) => event.id === eventId) ? eventId : ''))
  const [error, setError] = useState('')
  // One id for this intended request, reused by every retry of the form.
  const [recordId] = useState(newProcurementId)
  const departments = departmentChoices(data, chosenEvent, request?.departmentId ?? null)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const value = (key: string) => String(form.get(key) ?? '').trim()
    const fields = {
      title: value('title'), departmentId: value('department'), quantity: parseQuantity(form.get('quantity')),
      estimatedCost: parseAmount(form.get('estimate')), requiredDate: value('required-date'), instructions: value('details'),
    }
    if (!request && !chosenEvent) return setError('Choose an event.')
    if (!fields.title) return setError('Enter a request title.')
    if (!fields.departmentId) return setError('Choose a department.')
    if (!request && !value('category')) return setError('Choose a service category.')
    if (!isValidQuantity(fields.quantity)) return setError('Enter a whole quantity between 1 and 1,000,000.')
    if (!isValidAmount(fields.estimatedCost)) return setError('Enter a positive GHS estimate with up to two decimals.')
    if (!fields.requiredDate) return setError('Choose the date it is required by.')
    const reason = value('reason')
    if (request && !reason) return setError('Enter the reason for this correction.')
    const result = request
      ? await operate('update-request', { id: request.id, version: request.version, ...fields, reason })
      : await operate('request', { id: recordId, eventId: chosenEvent, category: value('category'), ...fields })
    if ('error' in result) return setError(result.error)
    close()
  }

  return <Sheet title={request ? 'Correct procurement request' : 'Create procurement request'} onClose={close}>
    <form onSubmit={submit} className="space-y-4" noValidate>
      {request?.status === 'Approved' && <p role="note" className="rounded-md bg-warning-50 p-3 text-sm text-warning-800">
        This request is approved. Correcting it withdraws the approval; it must be approved again before a purchase order is issued.
      </p>}
      <div><Label htmlFor="proc-title">Request title</Label>
        <Input id="proc-title" name="title" required maxLength={140} defaultValue={request?.title} data-preview-focus /></div>
      <div className="grid gap-3 sm:grid-cols-2">
        {request ? <div><p className="text-sm font-medium text-gray-700">Event</p><p className="text-sm">{eventName(data, request.eventId)}</p></div>
          : <Picker label="Event" name="event" items={events} initial={chosenEvent} onChange={setChosenEvent} />}
        <Picker key={chosenEvent} label="Department" name="department" items={departments} initial={request?.departmentId}
          placeholder={chosenEvent ? 'Select department' : 'Choose an event first'} disabled={!chosenEvent} />
        {request ? <div><p className="text-sm font-medium text-gray-700">Service category</p><p className="text-sm">{request.category}</p></div>
          : <Picker label="Service category" name="category" items={choices(procurementServices)} />}
        <div><Label htmlFor="proc-quantity">Quantity</Label>
          <Input id="proc-quantity" name="quantity" inputMode="numeric" required defaultValue={request?.quantity} /></div>
        <div><Label htmlFor="proc-estimate">Estimated total (GHS)</Label>
          <Input id="proc-estimate" name="estimate" inputMode="decimal" required defaultValue={request ? amountInput(request.estimatedCost) : ''} /></div>
        <div><Label htmlFor="proc-date">Required by</Label>
          <Input id="proc-date" name="required-date" type="date" required defaultValue={request?.requiredOn} /></div>
      </div>
      {chosenEvent && !departments.length && <p role="status" className="text-sm text-gray-600">
        No active department is assigned to this event. Assign one in Departments before requesting.</p>}
      <div><Label htmlFor="proc-details">Specifications or instructions (optional)</Label>
        <Textarea id="proc-details" name="details" rows={3} maxLength={2000} defaultValue={request?.instructions ?? ''} /></div>
      {request && <div><Label htmlFor="proc-reason">Reason for the correction</Label>
        <Textarea id="proc-reason" name="reason" rows={2} maxLength={2000} required /></div>}
      {!request && <p className="text-sm text-gray-600">Requesting as {personName(data, data.personId)}. A request is not a financial commitment;
        Finance counts the purchase order once one is issued.</p>}
      <FormError message={error} />
      <SaveButton pending={pending}>{request ? 'Save correction' : 'Submit procurement request'}</SaveButton>
    </form>
  </Sheet>
}

function RequestDetail({ data, eventId, operate, pending, request }: SectionProps & { request: ProcurementRequest }) {
  const [sheet, setSheet] = useState<'edit' | 'cancel' | 'order' | null>(null)
  const [comment, setComment] = useState('')
  const [error, setError] = useState('')
  const archived = isArchived(data, request.eventId)
  const quote = data.quotes.find((row) => row.id === request.selectedQuoteId)
  const decision = data.decisions.find((row) => row.id === request.currentDecisionId)
  const decisions = data.decisions.filter((row) => row.requestId === request.id)
  const order = data.orders.find((row) => row.requestId === request.id)
  const own = request.requestedBy === data.personId
  const open = request.status === 'Pending' || request.status === 'Approved'
  const history = data.activity.filter((row) => row.entityId === request.id
    || (row.entity === 'decision' && decisions.some((item) => item.id === row.entityId)))

  async function review(action: 'approve' | 'reject') {
    if (!comment.trim()) return setError('Enter a review comment.')
    const result = await operate(action, { id: request.id, version: request.version, comment,
      ...(action === 'approve' ? { quoteId: request.selectedQuoteId } : {}) })
    if ('error' in result) return setError(result.error)
    setComment('')
    setError('')
  }

  return <div className="space-y-5">
    {archived && <ReadOnlyNote />}
    <Section title={request.title}>
      <div className="space-y-4">
        <RequestStatusBadge status={request.status} />
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
          <dt>Event</dt><dd><EventLink data={data} id={request.eventId} /></dd>
          <dt>Department</dt><dd><DepartmentLink data={data} id={request.departmentId} /></dd>
          <dt>Requested by</dt><dd>{personName(data, request.requestedBy)} on {request.requestedAt.slice(0, 10)}</dd>
          <dt>Service</dt><dd>{request.category} · reported in Finance as {serviceFinanceCategory[request.category]}</dd>
          <dt>Quantity</dt><dd>{request.quantity}</dd>
          <dt>Estimated total</dt><dd>{money(request.estimatedCost)}</dd>
          <dt>Required by</dt><dd>{request.requiredOn}</dd>
        </dl>
        {request.instructions && <p className="whitespace-pre-wrap break-words text-sm text-gray-700">{request.instructions}</p>}
        {request.status === 'Cancelled' && <p className="text-sm text-gray-700">
          Cancelled by {personName(data, request.cancelledBy)}: {request.cancelReason}</p>}
        {data.canManage && !archived && open && <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setSheet('edit')}>Correct request</Button>
          <Button variant="ghost" onClick={() => setSheet('cancel')}>Cancel request</Button>
        </div>}
      </div>
    </Section>

    {data.canManage && <Section title="Selected quotation">
      {quote ? <SelectedTerms data={data} quote={quote} /> : <Empty>No quotation is selected yet.</Empty>}
      <div className="mt-3 flex flex-wrap gap-4 text-sm">
        <Link className={linkStyle} to={procurementLink('quotes', eventId, { request: request.id })}>Compare supplier quotations</Link>
        {order && <Link className={linkStyle} to={procurementLink('orders', eventId, { order: order.id })}>View {order.number}</Link>}
      </div>
    </Section>}

    {data.canManage && request.status === 'Pending' && <Section title="Review">
      {own ? <p role="status" className="text-sm text-gray-700">You submitted this request, so another owner or administrator must review it.</p>
        : archived ? <p className="text-sm text-gray-600">Archived events cannot be reviewed.</p>
        : <div className="space-y-3">
          <p className="text-sm text-gray-600">{quote
            ? 'Approving authorizes exactly the selected quotation: ' + supplierName(data, quote.supplierId) + ', ' + quote.quantity
              + ' units for ' + money(quote.total) + '. Any later change to these terms withdraws the approval.'
            : 'Select a quotation before approving. A request can be rejected without one.'}</p>
          <Label htmlFor="proc-review-comment">Review comment</Label>
          <Textarea id="proc-review-comment" value={comment} onChange={(event) => setComment(event.target.value)} rows={3} maxLength={2000} />
          <FormError message={error} />
          <div className="flex flex-wrap gap-2">
            <Button disabled={pending || !quote} onClick={() => review('approve')}>Approve purchase</Button>
            <Button variant="secondary" disabled={pending} onClick={() => review('reject')}>Reject request</Button>
          </div>
        </div>}
    </Section>}

    {data.canManage && request.status === 'Approved' && decision && <Section title="Approved purchase">
      <p className="text-sm text-gray-700">Approved by {personName(data, decision.decidedBy)} for {supplierName(data, decision.supplierId)}:
        {' '}{decision.quantity} units for {money(decision.total ?? 0)}.</p>
      <p className="mt-1 whitespace-pre-wrap break-words text-sm text-gray-600">{decision.comment}</p>
      {!archived && <Button className="mt-3" onClick={() => setSheet('order')}>Issue purchase order</Button>}
    </Section>}

    {data.canManage && decisions.length > 0 && <Section title="Decisions">
      <FinanceTable label="Purchase decisions" headers={['Decided', 'Decision', 'Terms', 'By', 'Comment', 'Standing']}
        rows={decisions.map((row) => ({ id: row.id, cells: [
          row.decidedAt.slice(0, 10), row.decision,
          row.quoteId ? supplierName(data, row.supplierId) + ' · ' + row.quantity + ' units · ' + money(row.total ?? 0) : '—',
          personName(data, row.decidedBy), <span className="whitespace-pre-wrap break-words">{row.comment}</span>,
          row.superseded ? <span className="text-xs text-gray-600">Withdrawn by {personName(data, row.superseded.by)}: {row.superseded.reason}</span>
            : <Badge variant="success">Current</Badge>,
        ] }))} />
    </Section>}

    <Section title="Request history">
      <ProcurementHistory data={data} rows={history} label="Request history" />
    </Section>

    {sheet === 'edit' && <RequestEditor data={data} eventId={eventId} operate={operate} pending={pending} request={request} close={() => setSheet(null)} />}
    {sheet === 'cancel' && <ReasonSheet title="Cancel procurement request" submitLabel="Cancel request" pending={pending}
      note={request.status === 'Approved' ? 'Cancelling withdraws the approval. The request and its quotations stay in the history.'
        : 'The request and its quotations stay in the history.'}
      submit={(reason) => operate('cancel-request', { id: request.id, version: request.version, reason })} close={() => setSheet(null)} />}
    {sheet === 'order' && decision && quote && <IssueOrder data={data} request={request} quote={quote} decisionId={decision.id}
      operate={operate} pending={pending} close={() => setSheet(null)} />}
  </div>
}

function SelectedTerms({ data, quote }: { data: ProcurementWorkspace; quote: ProcurementQuote }) {
  return <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
    <dt>Supplier</dt><dd><SupplierLink data={data} id={quote.supplierId} /></dd>
    <dt>Quantity</dt><dd>{quote.quantity}</dd>
    <dt>Quoted total</dt><dd>{money(quote.total)}</dd>
    <dt>Delivery</dt><dd>{quote.deliveryOn}</dd>
    <dt>Payment terms</dt><dd className="whitespace-pre-wrap break-words">{quote.terms}</dd>
  </dl>
}

function IssueOrder({ data, request, quote, decisionId, operate, pending, close }: {
  data: ProcurementWorkspace; request: ProcurementRequest; quote: ProcurementQuote; decisionId: string; operate: Operate
  pending: boolean; close: () => void
}) {
  const [error, setError] = useState('')
  // One id for this order, reused by every retry, so a resend never issues a second order.
  const [orderId] = useState(newProcurementId)
  const supplier = data.suppliers.find((row) => row.id === quote.supplierId)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const result = await operate('issue-order', { id: orderId, requestId: request.id, decisionId })
    if ('error' in result) return setError(result.error)
    close()
  }
  return <Sheet title="Issue purchase order" onClose={close}>
    <form className="space-y-4" onSubmit={submit}>
      <SelectedTerms data={data} quote={quote} />
      <p className="text-sm text-gray-700">The order carries exactly the approved terms. Once issued, its {money(quote.total)} is an outstanding
        commitment in Finance for {eventName(data, request.eventId)} ({departmentName(data, request.departmentId)},
        {' '}{serviceFinanceCategory[request.category]}) until it is paid.</p>
      {supplier && !supplier.active && <p role="alert" className="text-sm text-error-700">This supplier is inactive. Reactivate it, or select and approve another quotation.</p>}
      <FormError message={error} />
      <SaveButton pending={pending}>Issue purchase order</SaveButton>
    </form>
  </Sheet>
}

export function ReasonSheet({ title, note, submitLabel, pending, submit, close, label = 'Reason' }: {
  title: string; note?: string; submitLabel: string; pending: boolean; label?: string
  submit: (reason: string) => Promise<{ id: string } | { error: string }>; close: () => void
}) {
  const [error, setError] = useState('')
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const reason = String(new FormData(event.currentTarget).get('reason') ?? '').trim()
    if (!reason) return setError('Enter the reason.')
    const result = await submit(reason)
    if ('error' in result) return setError(result.error)
    close()
  }
  return <Sheet title={title} onClose={close}>
    <form className="space-y-4" onSubmit={save} noValidate>
      {note && <p className="text-sm text-gray-700">{note}</p>}
      <div><Label htmlFor="proc-reason-text">{label}</Label>
        <Textarea id="proc-reason-text" name="reason" rows={3} maxLength={2000} required data-preview-focus /></div>
      <FormError message={error} />
      <SaveButton pending={pending}>{submitLabel}</SaveButton>
    </form>
  </Sheet>
}

export function ProcurementQuotations({ data, eventId, params, operate, pending }: SectionProps) {
  const [sheet, setSheet] = useState<{ kind: 'record' } | { kind: 'correct' | 'void' | 'select'; quote: ProcurementQuote } | null>(null)
  const [showVoided, setShowVoided] = useState(false)
  const [selectError, setSelectError] = useState('')
  if (!data.canManage) return <ManagerOnly />
  const scope = data.requests.filter((row) => !eventId || row.eventId === eventId)
  const request = scope.find((row) => row.id === params.get('request'))
  const listed = scope.filter((row) => row.status === 'Pending' || row.status === 'Approved' || row.id === request?.id)
  const quotes = data.quotes.filter((row) => row.requestId === request?.id)
  const comparison = request ? compareQuotes(quotes, request) : []
  const voided = quotes.filter((row) => row.voided)
  const order = data.orders.find((row) => row.requestId === request?.id)
  const archived = request ? isArchived(data, request.eventId) : false
  const canEdit = !!request && !archived && (request.status === 'Pending' || request.status === 'Approved')
  const eligible = data.suppliers.filter((row) => row.active && row.category === request?.category)
  const approved = request?.status === 'Approved'

  return <div className="space-y-5">
    <Section title="Requests to quote">
      {listed.length ? <ul className="divide-y divide-gray-100">
        {listed.map((row) => <li key={row.id} className={rowStyle}>
          <div className="min-w-0 break-words text-sm"><Link className={linkStyle} to={procurementLink('quotes', eventId, { request: row.id })}
            aria-current={row.id === request?.id ? 'page' : undefined}>{row.title}</Link>
          <p className="text-gray-600">{eventName(data, row.eventId)} · {row.category} · {data.quotes.filter((quote) => quote.requestId === row.id && !quote.voided).length} quotations</p></div>
          <RequestStatusBadge status={row.status} />
        </li>)}
      </ul> : <Empty>No pending or approved requests in this view.</Empty>}
    </Section>
    {request && <Section title={request.title}>
      {archived && <ReadOnlyNote />}
      <div className={rowStyle}>
        <p className="text-sm text-gray-600">{request.quantity} units · {request.category} · Required by {request.requiredOn} · Estimated {money(request.estimatedCost)}</p>
        {canEdit && eligible.length > 0 && <Button onClick={() => setSheet({ kind: 'record' })}>Record quotation</Button>}
      </div>
      {canEdit && !eligible.length && <Empty>Add or reactivate a {request.category} supplier to record a quotation.</Empty>}
      {approved && <p role="note" className="mb-3 rounded-md bg-gray-50 p-3 text-sm text-gray-700">This request is approved for the selected
        quotation. Selecting another quotation, or correcting or voiding the selected one, withdraws the approval.</p>}
      {comparison.length ? <FinanceTable label="Supplier quotation comparison"
        headers={['Supplier', 'Quantity', 'Total', 'Unit price', 'Against estimate', 'Delivery', 'Payment terms', 'Selection']}
        rows={comparison.map(({ quote, unitPrice, againstEstimate, lowest, earliest, shortQuantity }) => {
          const supplier = data.suppliers.find((row) => row.id === quote.supplierId)
          const selected = quote.id === request.selectedQuoteId
          return { id: quote.id, cells: [
            <SupplierLink data={data} id={quote.supplierId} />,
            <span>{quote.quantity}{shortQuantity && <span className="block text-xs text-warning-700">Less than requested</span>}</span>,
            <span>{money(quote.total)}{lowest && comparison.length > 1 && <Badge className="ml-1" variant="success">Lowest</Badge>}</span>,
            money(unitPrice),
            <span className={againstEstimate > 0 ? 'text-error-700' : undefined}>{(againstEstimate > 0 ? '+' : '') + money(againstEstimate)}</span>,
            <span>{quote.deliveryOn}{earliest && comparison.length > 1 && <span className="block text-xs text-gray-600">Earliest</span>}</span>,
            <span className="whitespace-pre-wrap break-words">{quote.terms}</span>,
            <div className="flex flex-wrap items-center gap-2">
              {selected && <Badge variant="success">{approved ? 'Selected · approved' : 'Selected'}</Badge>}
              {canEdit && !selected && supplier?.active && <Button size="sm" variant="secondary"
                aria-label={'Select quotation from ' + supplier.name}
                onClick={async () => {
                  if (approved) return setSheet({ kind: 'select', quote: quote })
                  const result = await operate('select-quote', { id: request.id, version: request.version, quoteId: quote.id })
                  setSelectError('error' in result ? result.error : '')
                }}
                disabled={pending}>Select</Button>}
              {canEdit && <Button size="sm" variant="ghost" aria-label={'Correct quotation from ' + supplierName(data, quote.supplierId)}
                onClick={() => setSheet({ kind: 'correct', quote: quote })}>Correct</Button>}
              {canEdit && <Button size="sm" variant="ghost" aria-label={'Void quotation from ' + supplierName(data, quote.supplierId)}
                onClick={() => setSheet({ kind: 'void', quote: quote })}>Void</Button>}
            </div>,
          ] }
        })} /> : <Empty>No quotations recorded for this request.</Empty>}
      <FormError message={selectError} />
      {voided.length > 0 &&<label className="mt-3 flex items-center gap-2 text-sm text-gray-700">
        <input type="checkbox" checked={showVoided} onChange={(event) => setShowVoided(event.target.checked)} />
        Show {voided.length} voided {voided.length === 1 ? 'quotation' : 'quotations'}
      </label>}
      {showVoided && voided.length > 0 && <ul className="mt-2 space-y-1 text-sm text-gray-600">{voided.map((row) => <li key={row.id}>
        <span className="line-through">{supplierName(data, row.supplierId)} · {money(row.total)}</span> — voided by {personName(data, row.voided!.by)}: {row.voided!.reason}
      </li>)}</ul>}
      <div className="mt-4 flex flex-wrap items-center gap-4 text-sm">
        <Link className={linkStyle} to={procurementLink('requests', eventId, { request: request.id })}>
          {request.status === 'Pending' ? 'Review this request' : request.status === 'Approved' ? 'Issue the purchase order' : 'View request details'}</Link>
        {order && <Link className={linkStyle} to={procurementLink('orders', eventId, { order: order.id })}>View {order.number}</Link>}
      </div>
    </Section>}
    {!request && listed.length > 0 && <p className="text-sm text-gray-600">Choose a request to compare its quotations.</p>}
    {sheet?.kind === 'record' && request && <QuoteEditor request={request} suppliers={eligible} operate={operate} pending={pending} close={() => setSheet(null)} />}
    {sheet?.kind === 'correct' && request && <QuoteEditor request={request} suppliers={eligible} operate={operate} pending={pending}
      quote={sheet.quote} withdraws={approved && sheet.quote.id === request.selectedQuoteId} close={() => setSheet(null)} />}
    {sheet?.kind === 'void' && <ReasonSheet title="Void quotation" submitLabel="Void quotation" pending={pending}
      note={approved && sheet.quote.id === request?.selectedQuoteId
        ? 'This is the approved quotation. Voiding it withdraws the approval and clears the selection.'
        : 'The quotation stays in the history, marked voided.'}
      submit={(reason) => operate('void-quote', { id: sheet.quote.id, version: sheet.quote.version, reason })} close={() => setSheet(null)} />}
    {sheet?.kind === 'select' && request && <ReasonSheet title="Replace the approved quotation" submitLabel="Select quotation" pending={pending}
      note={'Selecting ' + supplierName(data, sheet.quote.supplierId) + ' (' + money(sheet.quote.total) + ') withdraws the current approval. The request returns to pending approval.'}
      submit={(reason) => operate('select-quote', { id: request.id, version: request.version, quoteId: sheet.quote.id, reason })}
      close={() => setSheet(null)} />}
  </div>
}

function QuoteEditor({ request, suppliers, operate, pending, close, quote, withdraws }: {
  request: ProcurementRequest; suppliers: { id: string; name: string }[]; operate: Operate; pending: boolean; close: () => void
  quote?: ProcurementQuote; withdraws?: boolean
}) {
  const [error, setError] = useState('')
  // One id for this intended quotation, reused by every retry of the form.
  const [recordId] = useState(newProcurementId)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const value = (key: string) => String(form.get(key) ?? '').trim()
    const fields = { quantity: parseQuantity(form.get('quantity')), total: parseAmount(form.get('total')), deliveryDate: value('delivery'),
      terms: value('terms') }
    if (!quote && !value('supplier')) return setError('Choose a supplier.')
    if (!isValidQuantity(fields.quantity)) return setError('Enter a whole quantity between 1 and 1,000,000.')
    if (!isValidAmount(fields.total)) return setError('Enter a positive GHS total with up to two decimals.')
    if (!fields.deliveryDate) return setError('Choose the quoted delivery date.')
    if (!fields.terms) return setError('Enter the quoted payment terms.')
    if (quote && !value('reason')) return setError('Enter the reason for this correction.')
    const result = quote
      ? await operate('correct-quote', { id: quote.id, version: quote.version, ...fields, reason: value('reason') })
      : await operate('quote', { id: recordId, requestId: request.id, supplierId: value('supplier'), ...fields })
    if ('error' in result) return setError(result.error)
    close()
  }
  return <Sheet title={quote ? 'Correct quotation' : 'Record quotation'} onClose={close}>
    <form className="space-y-4" onSubmit={submit} noValidate>
      {withdraws && <p role="note" className="rounded-md bg-warning-50 p-3 text-sm text-warning-800">This is the approved quotation.
        Correcting it withdraws the approval; the new terms need a fresh approval.</p>}
      {quote ? <p className="text-sm text-gray-700">{suppliers.find((row) => row.id === quote.supplierId)?.name ?? 'Supplier'} · {request.title}</p>
        : <Picker label="Supplier" name="supplier" items={suppliers} />}
      <div className="grid gap-3 sm:grid-cols-2">
        <div><Label htmlFor="quote-quantity">Quoted quantity</Label>
          <Input id="quote-quantity" name="quantity" inputMode="numeric" required defaultValue={quote?.quantity ?? request.quantity} /></div>
        <div><Label htmlFor="quote-total">Quoted total (GHS)</Label>
          <Input id="quote-total" name="total" inputMode="decimal" required defaultValue={quote ? amountInput(quote.total) : ''} data-preview-focus /></div>
        <div><Label htmlFor="quote-delivery">Quoted delivery date</Label>
          <Input id="quote-delivery" name="delivery" type="date" required defaultValue={quote?.deliveryOn} /></div>
      </div>
      <div><Label htmlFor="quote-terms">Payment terms</Label>
        <Textarea id="quote-terms" name="terms" required rows={3} maxLength={1000} defaultValue={quote?.terms} /></div>
      {quote && <div><Label htmlFor="quote-reason">Reason for the correction</Label>
        <Textarea id="quote-reason" name="reason" rows={2} maxLength={2000} required /></div>}
      <FormError message={error} />
      <SaveButton pending={pending}>{quote ? 'Save correction' : 'Save quotation'}</SaveButton>
    </form>
  </Sheet>
}
