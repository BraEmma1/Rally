import { useState, type FormEvent } from 'react'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Input, Label, Select, Textarea } from '@/components/ui/Input'
import { Link } from 'react-router-dom'
import { liveProcurementEnabled, procurementLink } from '@/lib/departmentPreview'
import { newRecordId, type FinanceWorkspace, type LiveExpense, type LiveRequest } from '@/lib/finance'
import { amountInput, financeCategories, isValidAmount, money, parseAmount } from '@/lib/financeMetrics'
import { FinanceTable } from '@/preview/finance/ui'
import { Empty, linkStyle, rowStyle, Section } from '@/preview/operationsUI'
import { ActivityTable } from './FinanceReports'
import {
  businessToday, choices, DepartmentLink, departmentChoices, departmentName, EventLink, eventName, FinanceSheet, FormError, isArchived,
  ManagerOnly, personName, Picker, RequestStatusBadge, SaveButton, shortDate, VoidedBadge, writableEvents,
  type SectionProps,
} from './financeUI'

export function FinanceExpenses({ data, eventId, operate, pending }: SectionProps) {
  const [query, setQuery] = useState('')
  const [departmentId, setDepartment] = useState('')
  const [category, setCategory] = useState('')
  const [source, setSource] = useState('')
  const [showVoided, setShowVoided] = useState(false)
  const [editing, setEditing] = useState<{ expense?: LiveExpense; voiding?: boolean } | null>(null)
  if (!data.canManage) return <ManagerOnly />
  const search = query.trim().toLowerCase()
  const expenses = data.expenses.filter((row) => (!eventId || row.eventId === eventId) && (showVoided || !row.voided)
    && (!departmentId || (departmentId === 'none' ? !row.departmentId : row.departmentId === departmentId))
    && (!category || row.category === category) && (!source || row.source === source)
    && [row.description, eventName(data, row.eventId), departmentName(data, row.departmentId), personName(data, row.recordedBy)]
      .some((value) => value.toLowerCase().includes(search)))
  const voidedCount = data.expenses.filter((row) => row.voided && (!eventId || row.eventId === eventId)).length

  return <div className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm text-gray-600">Expenses are payments that have been made, in GHS. Settled expense requests and supplier
        payments recorded in Procurement appear here automatically.</p>
      {writableEvents(data).length > 0 && <Button onClick={() => setEditing({})}>Record expense</Button>}
    </div>
    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      <Input aria-label="Search expenses" placeholder="Search expenses" value={query} onChange={(event) => setQuery(event.target.value)} />
      <Select aria-label="Expense department filter" value={departmentId} onChange={(event) => setDepartment(event.target.value)}>
        <option value="">All departments</option><option value="none">No department</option>
        {data.departments.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
      </Select>
      <Select aria-label="Expense category filter" value={category} onChange={(event) => setCategory(event.target.value)}>
        <option value="">All categories</option>{financeCategories.map((item) => <option key={item}>{item}</option>)}
      </Select>
      <Select aria-label="Expense source filter" value={source} onChange={(event) => setSource(event.target.value)}>
        <option value="">All sources</option><option value="direct">Direct expense</option><option value="request">Settled request</option>
        <option value="purchase_order">Supplier payment</option>
      </Select>
    </div>
    {voidedCount > 0 && <label className="flex items-center gap-2 text-sm text-gray-700">
      <input type="checkbox" checked={showVoided} onChange={(event) => setShowVoided(event.target.checked)} />
      Show {voidedCount} voided {voidedCount === 1 ? 'expense' : 'expenses'}
    </label>}
    <Section title="Recorded expenses">
      {expenses.length ? <FinanceTable label="Recorded expenses"
        headers={['Description', 'Event', 'Department', 'Category', 'Recorded by', 'Paid on', 'Amount', 'Actions']}
        rows={expenses.map((row) => ({ id: row.id, cells: [
          <div className="space-y-1 break-words"><p className={row.voided ? 'text-gray-500 line-through' : undefined}>{row.description}</p>
            {row.source === 'request' && <Badge variant="success">Settled request</Badge>}
            {row.source === 'purchase_order' && <Badge variant="primary">Supplier payment</Badge>} <VoidedBadge record={row} />
            {row.voided && <p className="text-xs text-gray-600">Voided by {personName(data, row.voided.by)}: {row.voided.reason}</p>}</div>,
          <EventLink data={data} id={row.eventId} />, <DepartmentLink data={data} id={row.departmentId} />, row.category,
          personName(data, row.recordedBy), row.paidOn, money(row.amount),
          row.source === 'purchase_order' ? <PurchaseOrderLink data={data} expense={row} />
            : !row.voided && !isArchived(data, row.eventId) && <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" aria-label={'Correct expense ' + row.description} onClick={() => setEditing({ expense: row })}>Correct</Button>
            <Button size="sm" variant="ghost" aria-label={'Void expense ' + row.description} onClick={() => setEditing({ expense: row, voiding: true })}>Void</Button>
          </div>,
        ] }))} /> : <Empty>No expenses match this view.</Empty>}
    </Section>
    {editing && (editing.voiding && editing.expense
      ? <VoidRecord title="Void expense" record={editing.expense} operate={operate} pending={pending} action="void-expense"
        note={editing.expense.source === 'request'
          ? 'Voiding this settlement returns its approved request to outstanding commitments. Settling it again records the same approved amount.'
          : undefined}
        close={() => setEditing(null)} />
      : <CostEditor data={data} eventId={eventId} operate={operate} pending={pending} mode="expense" expense={editing.expense}
        close={() => setEditing(null)} />)}
  </div>
}

// A supplier payment's expense is corrected or reversed only by voiding the payment
// in Procurement, which voids this expense in the same transaction.
function PurchaseOrderLink({ data, expense }: { data: FinanceWorkspace; expense: LiveExpense }) {
  const order = data.purchaseOrders.find((row) => row.id === expense.purchaseOrderId)
  if (!liveProcurementEnabled || !order) return <span className="text-xs text-gray-600">Recorded in Procurement</span>
  return <Link className={linkStyle + ' text-sm'} aria-label={'View supplier payments for ' + order.number}
    to={procurementLink('payments', order.eventId, { order: order.id })}>{order.number} payments</Link>
}

const statusFilters = ['Pending', 'Approved', 'Rejected', 'Settled'] as const

export function FinanceRequests({ data, eventId, operate, pending }: SectionProps) {
  const [status, setStatus] = useState('')
  const [creating, setCreating] = useState(false)
  const [activeId, setActiveId] = useState('')
  const scope = data.requests.filter((row) => !eventId || row.eventId === eventId)
  const requests = scope.filter((row) => !status || row.status === status)
  const active = data.requests.find((row) => row.id === activeId)
  const requestable = writableEvents(data)
  return <div className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm text-gray-600">{data.canManage
        ? 'Review pending requests and record settlement of approved ones. Approved requests are commitments until settled.'
        : 'Submit and track your own expense requests for events you manage.'}</p>
      {requestable.length > 0 && <Button onClick={() => setCreating(true)}>Request funds</Button>}
    </div>
    {!requestable.length && <p role="status" className="text-sm text-gray-600">
      {data.canManage ? 'There are no active events to request funds for.' : 'You can request funds once you manage an active event.'}
    </p>}
    <div className="max-w-xs"><Select aria-label="Request status filter" value={status} onChange={(event) => setStatus(event.target.value)}>
      <option value="">All statuses</option>{statusFilters.map((item) => <option key={item}>{item}</option>)}
    </Select></div>
    <Section title={data.canManage ? 'Expense requests' : 'My expense requests'}>
      {!requests.length && <Empty>{scope.length ? 'No requests match this view.' : 'No expense requests yet.'}</Empty>}
      <ul className="divide-y divide-gray-100">{requests.map((row) => <li key={row.id} className={rowStyle}>
        <div className="min-w-0 break-words">
          <button type="button" className="text-left font-medium text-primary-700 hover:underline" onClick={() => setActiveId(row.id)}>{row.description}</button>
          <p className="text-sm text-gray-600">{personName(data, row.requestedBy)} · {eventName(data, row.eventId)} · {departmentName(data, row.departmentId)} · {row.category}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>{money(row.amount)}</span><RequestStatusBadge status={row.status} />
        </div>
      </li>)}</ul>
    </Section>
    {creating && <CostEditor data={data} eventId={eventId} operate={operate} pending={pending} mode="request" close={() => setCreating(false)} />}
    {active && <RequestDetail key={active.id} data={data} operate={operate} pending={pending} request={active} close={() => setActiveId('')} />}
  </div>
}

function CostEditor({ data, eventId, operate, pending, mode, expense, close }: Omit<SectionProps, 'eventId'> & {
  eventId: string
  mode: 'request' | 'expense'
  expense?: LiveExpense
  close: () => void
}) {
  const request = mode === 'request'
  const settlement = expense?.source === 'request'
  const events = writableEvents(data)
  const [chosenEvent, setChosenEvent] = useState(expense?.eventId ?? (events.some((event) => event.id === eventId) ? eventId : ''))
  const [error, setError] = useState('')
  // One id for this intended record, reused by every retry, so a resend after a
  // lost response is recognised by the database instead of recorded twice.
  const [recordId] = useState(newRecordId)

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const description = String(form.get('description') ?? '').trim()
    if (!description) return setError('Enter a description.')
    if (expense && settlement) {
      const reason = String(form.get('reason') ?? '').trim()
      if (!reason) return setError('Enter the reason for this correction.')
      const result = await operate('correct-expense', { id: expense.id, version: expense.version, description,
        date: String(form.get('paid-date') ?? ''), reason })
      if ('error' in result) return setError(result.error)
      return close()
    }
    const amount = parseAmount(form.get('amount'))
    if (!isValidAmount(amount)) return setError('Enter a positive GHS amount with up to two decimal places, up to GHS 1,000,000,000.00.')
    const cost = {
      eventId: chosenEvent, departmentId: String(form.get('department') ?? '') || null,
      category: String(form.get('category') ?? ''), description, amount,
    }
    if (!cost.eventId) return setError('Choose an event.')
    if (!cost.category) return setError('Choose an expense category.')
    let result
    if (request) result = await operate('request', { id: recordId, ...cost })
    else if (expense) {
      const reason = String(form.get('reason') ?? '').trim()
      if (!reason) return setError('Enter the reason for this correction.')
      result = await operate('correct-expense', { id: expense.id, version: expense.version, departmentId: cost.departmentId,
        category: cost.category, description, amount, date: String(form.get('paid-date') ?? ''), reason })
    } else result = await operate('expense', { id: recordId, ...cost, date: String(form.get('paid-date') ?? '') })
    if ('error' in result) return setError(result.error)
    close()
  }

  const title = request ? 'Request funds' : expense ? 'Correct expense' : 'Record expense'
  const departments = departmentChoices(data, chosenEvent, expense?.departmentId ?? null)
  return <FinanceSheet title={title} onClose={close}>
    <form className="space-y-4" onSubmit={save} noValidate>
      <div><Label htmlFor="cost-description">Description</Label><Input id="cost-description" name="description" required
        maxLength={200} defaultValue={expense?.description} data-preview-focus /></div>
      {expense && settlement ? <p className="text-sm text-gray-600">
        Settled request · {money(expense.amount)} · {eventName(data, expense.eventId)} · {departmentName(data, expense.departmentId)} · {expense.category}.
        A settlement keeps the approved amount, department and category; only its description and payment date can be corrected.
        If this payment record is wrong, void it: the request returns to outstanding commitments, and settling it again records the same approved amount.
      </p> : <div className="grid gap-3 sm:grid-cols-2">
        {expense ? <p className="text-sm sm:col-span-2"><span className="text-gray-600">Event: </span>{eventName(data, expense.eventId)}</p>
          : <Picker name="event" label="Event" items={events} initial={chosenEvent} onChange={setChosenEvent} />}
        <Picker key={chosenEvent} name="department" label="Department" items={departments} initial={expense?.departmentId ?? ''}
          placeholder="No department" required={false} />
        <Picker name="category" label="Category" items={choices(financeCategories)} initial={expense?.category} />
        <div><Label htmlFor="cost-amount">Amount (GHS)</Label><Input id="cost-amount" name="amount" inputMode="decimal"
          required defaultValue={expense ? amountInput(expense.amount) : ''} /></div>
      </div>}
      {request ? <p className="text-sm text-gray-600">You are requesting as yourself. Another owner or administrator reviews it.</p> :
        <div><Label htmlFor="cost-date">Payment date</Label><Input id="cost-date" name="paid-date" type="date" required
          max={businessToday()} defaultValue={expense?.paidOn ?? businessToday()} /></div>}
      {expense && <div><Label htmlFor="cost-reason">Reason for correction</Label>
        <Textarea id="cost-reason" name="reason" rows={2} maxLength={2000} required /></div>}
      {!request && !expense && <p className="text-sm text-gray-600">Spending is recorded even when it exceeds the budget; reports flag it.</p>}
      <FormError message={error} />
      <SaveButton pending={pending}>{request ? 'Submit request' : expense ? 'Save correction' : 'Record expense'}</SaveButton>
    </form>
  </FinanceSheet>
}

export function VoidRecord({ title, record, operate, pending, action, note, close }: Pick<SectionProps, 'operate' | 'pending'> & {
  title: string
  record: { id: string; version: number; description: string; amount: number }
  action: 'void-expense' | 'void-revenue'
  note?: string
  close: () => void
}) {
  const [error, setError] = useState('')
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const reason = String(new FormData(event.currentTarget).get('reason') ?? '').trim()
    if (!reason) return setError('Enter the reason for voiding this record.')
    const result = await operate(action, { id: record.id, version: record.version, reason })
    if ('error' in result) return setError(result.error)
    close()
  }
  return <FinanceSheet title={title} onClose={close}>
    <form className="space-y-4" onSubmit={save} noValidate>
      <p className="text-sm text-gray-700">{record.description} · {money(record.amount)}</p>
      <p className="text-sm text-gray-600">A voided record stays in the history but no longer counts in any total. {note}</p>
      <div><Label htmlFor="void-reason">Reason</Label><Textarea id="void-reason" name="reason" rows={3} maxLength={2000} required data-preview-focus /></div>
      <FormError message={error} />
      <Button type="submit" variant="danger" disabled={pending}>{pending ? 'Saving…' : 'Void record'}</Button>
    </form>
  </FinanceSheet>
}

function RequestDetail({ data, operate, pending, request, close }: Pick<SectionProps, 'operate' | 'pending'> & {
  data: FinanceWorkspace
  request: LiveRequest
  close: () => void
}) {
  const [comment, setComment] = useState('')
  const [error, setError] = useState('')
  const archived = isArchived(data, request.eventId)
  const own = request.requestedBy === data.personId
  const mayReview = data.canManage && request.status === 'Pending' && !own && !archived
  const settlement = data.expenses.find((row) => row.requestId === request.id && !row.voided)
  const history = data.activity.filter((row) => row.entityId === request.id)

  async function review(approve: boolean) {
    if (!comment.trim()) return setError('Enter a review comment.')
    const result = await operate(approve ? 'approve' : 'reject', { id: request.id, comment })
    if ('error' in result) return setError(result.error)
    setError('')
  }
  async function settle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const result = await operate('settle', { id: request.id, date: String(new FormData(event.currentTarget).get('date') ?? '') })
    if ('error' in result) return setError(result.error)
    setError('')
  }

  return <FinanceSheet title="Expense request details" onClose={close}>
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="break-words font-semibold">{request.description}</h3><RequestStatusBadge status={request.status} />
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
        <dt className="text-gray-600">Event</dt><dd><EventLink data={data} id={request.eventId} /></dd>
        <dt className="text-gray-600">Department</dt><dd><DepartmentLink data={data} id={request.departmentId} /></dd>
        <dt className="text-gray-600">Requested by</dt><dd>{personName(data, request.requestedBy)}</dd>
        <dt className="text-gray-600">Category</dt><dd>{request.category}</dd>
        <dt className="text-gray-600">Amount</dt><dd>{money(request.amount)}</dd>
        <dt className="text-gray-600">Requested on</dt><dd>{shortDate(request.requestedAt)}</dd>
        {settlement && <><dt className="text-gray-600">Settled on</dt><dd>{settlement.paidOn}</dd></>}
      </dl>
      {request.comment && <div className="rounded-md bg-gray-50 p-3 text-sm">
        <p className="font-medium">{request.status === 'Rejected' ? 'Rejected' : 'Approved'} by {personName(data, request.reviewedBy)} · {shortDate(request.reviewedAt)}</p>
        <p className="mt-1 whitespace-pre-wrap break-words">{request.comment}</p>
      </div>}
      {archived && <p role="note" className="text-sm text-gray-600">This event is archived. Its finances are read-only.</p>}
      {request.status === 'Pending' && own && <p className="text-sm text-gray-600">Another owner or administrator must review this request.</p>}
      {mayReview && <div className="space-y-2">
        <Label htmlFor="expense-review-comment">Review comment</Label>
        <Textarea id="expense-review-comment" rows={3} maxLength={2000} value={comment} onChange={(event) => setComment(event.target.value)} />
        <div className="flex flex-wrap gap-2">
          <Button disabled={pending} onClick={() => review(true)}>Approve request</Button>
          <Button variant="secondary" disabled={pending} onClick={() => review(false)}>Reject request</Button>
        </div>
      </div>}
      {data.canManage && request.status === 'Approved' && !archived && <form className="space-y-2" onSubmit={settle} noValidate>
        <p className="text-sm text-gray-600">Recording the settlement moves this commitment to actual expenses. It records the approved amount
          of {money(request.amount)}; a settlement cannot be partial or for a different amount.</p>
        <Label htmlFor="request-payment-date">Payment date</Label>
        <Input id="request-payment-date" name="date" type="date" max={businessToday()} defaultValue={businessToday()} required />
        <SaveButton pending={pending}>Record settlement</SaveButton>
      </form>}
      <FormError message={error} />
      <section aria-label="Request history" className="space-y-2">
        <h4 className="text-sm font-semibold">History</h4>
        <ActivityTable data={data} rows={history} label="Request history" />
      </section>
    </div>
  </FinanceSheet>
}

