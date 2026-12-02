import { financeWithPurchases } from '../procurement/financeAdapter'
import { procurementPath } from '../procurement/paths'
import { PreviewLink } from '../previewRouting'
import { useState, type FormEvent } from 'react'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Input, Label, Select, Textarea } from '@/components/ui/Input'
import { PreviewSheet } from '../departments/DepartmentDialogs'
import { dateIn } from '../operationsModel'
import { dateLabel, Empty, eventName, departmentName, linkStyle, personName, Section, rowStyle } from '../operationsUI'
import { canManageFinance, categories, financeForEvent, isPositive, money, parseMoney, type Cost, type Expense, type ExpenseRequest } from './model'
import { Choice, DepartmentLink, EventLink, FinanceTable, options, StaffLink, type FinanceProps } from './ui'

export function Expenses({ data, eventId, update }: FinanceProps) {
  const [query, setQuery] = useState('')
  const [departmentId, setDepartment] = useState('')
  const [category, setCategory] = useState('')
  const [source, setSource] = useState('')
  const [editing, setEditing] = useState<Expense | 'new' | null>(null)
  const manager = canManageFinance(data)
  const expenses = financeForEvent(financeWithPurchases(data), eventId).expenses.filter((row) =>
    (!departmentId || row.departmentId === departmentId) && (!category || row.category === category)
    && (!source || (source === 'purchase' ? !!row.purchaseOrderId : source === 'request' ? !!row.requestId : !row.requestId && !row.purchaseOrderId))
    && [row.description, eventName(data, row.eventId), departmentName(data, row.departmentId), personName(data, row.personId)]
      .some((value) => value.toLowerCase().includes(query.trim().toLowerCase())),
  ).sort((a, b) => b.date.localeCompare(a.date))

  return <div className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm text-gray-600">Expenses are recorded payments in GHS.</p>
      {manager && <Button onClick={() => setEditing('new')}>Record expense</Button>}
    </div>
    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      <Input aria-label="Search expenses" placeholder="Search expenses" value={query} onChange={(event) => setQuery(event.target.value)} />
      <Select aria-label="Expense department filter" value={departmentId} onChange={(event) => setDepartment(event.target.value)}>
        <option value="">All departments</option>{data.departments.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
      </Select>
      <Select aria-label="Expense category filter" value={category} onChange={(event) => setCategory(event.target.value)}>
        <option value="">All categories</option>{categories.map((item) => <option key={item}>{item}</option>)}
      </Select>
      <Select aria-label="Expense source filter" value={source} onChange={(event) => setSource(event.target.value)}>
        <option value="">All sources</option><option value="direct">Direct expense</option><option value="request">Paid request</option><option value="purchase">Vendor payment</option>
      </Select>
    </div>
    <Section title="Recorded expenses">
      {expenses.length ? <FinanceTable label="Recorded expenses" headers={['Description', 'Event', 'Department', 'Category', 'Recorded by', 'Paid on', 'Amount', 'Actions']}
        rows={expenses.map((row) => ({ id: row.id, cells: [
          <div className="space-y-1 break-words"><p>{row.description}</p>{row.requestId && <Badge variant="success">Paid request</Badge>}
            {row.purchaseOrderId && <Badge variant="success">Vendor payment</Badge>}</div>,
          <EventLink data={data} id={row.eventId} />, <DepartmentLink data={data} id={row.departmentId} />, row.category,
          <StaffLink data={data} id={row.personId} />, dateLabel(row.date), money(row.amount),
          row.purchaseOrderId ? <PreviewLink className={linkStyle} to={procurementPath('payments', row.eventId, { order: row.purchaseOrderId })}>View order payments</PreviewLink> :
            manager && <Button size="sm" variant="secondary" aria-label={'Edit expense ' + row.description} onClick={() => setEditing(row)}>Edit</Button>,
        ] }))} /> : <Empty>No expenses match this view.</Empty>}
    </Section>
    {editing && manager && <CostEditor data={data} eventId={eventId} update={update}
      mode="expense" expense={editing === 'new' ? undefined : editing} close={() => setEditing(null)} />}
  </div>
}

const requestStatuses = ['Pending', 'Approved', 'Rejected', 'Paid'] as const

export function ExpenseRequests({ data, eventId, update }: FinanceProps) {
  const [status, setStatus] = useState('')
  const [creating, setCreating] = useState(false)
  const [activeId, setActiveId] = useState('')
  const manager = canManageFinance(data)
  const scope = financeForEvent(data.finance, eventId)
  const payments = new Map(scope.expenses.filter((row) => row.requestId).map((row) => [row.requestId, row]))
  const visible = scope.requests.filter((row) => manager || row.personId === data.personId)
  const requests = visible.filter((row) => !status || (payments.has(row.id) ? 'Paid' : row.status) === status)
  const active = visible.find((row) => row.id === activeId)
  return <div className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm text-gray-600">{manager ? 'Review requests and record payments for approved requests.' : 'Submit and track your own expense requests.'}</p>
      <Button onClick={() => setCreating(true)}>Request funds</Button>
    </div>
    <div className="max-w-xs"><Select aria-label="Request status filter" value={status} onChange={(event) => setStatus(event.target.value)}>
      <option value="">All statuses</option>{requestStatuses.map((item) => <option key={item}>{item}</option>)}
    </Select></div>
    <Section title="Expense requests">
      {!requests.length && <Empty>No requests match this view.</Empty>}
      <ul className="divide-y divide-gray-100">{requests.map((row) => {
        const paid = payments.has(row.id)
        return <li key={row.id} className={rowStyle}>
          <div className="min-w-0 break-words">
            <button type="button" className="text-left font-medium text-primary-700 hover:underline" onClick={() => setActiveId(row.id)}>{row.description}</button>
            <p className="text-sm text-gray-600">{personName(data, row.personId)} · {eventName(data, row.eventId)} · {departmentName(data, row.departmentId)}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span>{money(row.amount)}</span>
            <Badge variant={paid ? 'success' : row.status === 'Approved' ? 'primary' : row.status === 'Rejected' ? 'error' : 'warning'}>
              {paid ? 'Paid' : row.status}
            </Badge>
          </div>
        </li>
      })}</ul>
    </Section>
    {creating && <CostEditor data={data} eventId={eventId} update={update} mode="request" close={() => setCreating(false)} />}
    {active && <RequestDetail key={active.id + data.personId} data={data} update={update} request={active}
      payment={payments.get(active.id)} close={() => setActiveId('')} />}
  </div>
}

function CostEditor({ data, eventId, update, mode, expense, close }: FinanceProps & {
  mode: 'request' | 'expense'
  expense?: Expense
  close: () => void
}) {
  const request = mode === 'request'
  const linked = !!expense?.requestId
  const [error, setError] = useState('')
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const description = String(form.get('description')).trim()
    const cost: Cost = linked && expense ? { ...expense, description } : {
      description, amount: parseMoney(form.get('amount')), eventId: String(form.get('event')),
      departmentId: String(form.get('department')), category: form.get('category') as Cost['category'],
    }
    if (!description || !isPositive(cost.amount)) {
      setError('Enter a description and a positive GHS amount with up to two decimal places.')
      return
    }
    const id = expense?.id ?? crypto.randomUUID()
    const date = request ? dateIn(0) : String(form.get('paid-date'))
    if (request) update({ type: 'request', id, cost, date })
    else update({ type: 'expense', id, cost, date, personId: linked && expense ? expense.personId : String(form.get('staff')) })
    close()
  }
  const title = request ? 'Request funds' : expense ? 'Edit expense' : 'Record expense'
  return <PreviewSheet title={title} onClose={close}>
    <form className="space-y-4" onSubmit={save}>
      <div><Label htmlFor="cost-description">Description</Label><Input id="cost-description" name="description" required
        maxLength={140} defaultValue={expense?.description} data-preview-focus /></div>
      {linked && expense ? <p className="text-sm text-gray-600">
        Approved request payment · {money(expense.amount)} · {eventName(data, expense.eventId)} · {departmentName(data, expense.departmentId)}
      </p> : <div className="grid gap-3 sm:grid-cols-2">
        <Choice name="event" label="Event" items={data.events} initial={expense?.eventId ?? eventId} />
        <Choice name="department" label="Department" items={data.departments} initial={expense?.departmentId} />
        <Choice name="category" label="Category" items={options(categories)} initial={expense?.category} />
        <div><Label htmlFor="cost-amount">Amount (GHS)</Label><Input id="cost-amount" name="amount" inputMode="decimal"
          required defaultValue={expense ? expense.amount / 100 : ''} /></div>
        {!request && <Choice name="staff" label="Recorded by" items={data.people} initial={expense?.personId ?? data.personId} />}
      </div>}
      {request ? <p className="text-sm text-gray-600">Requesting as {personName(data, data.personId)}.</p> :
        <div><Label htmlFor="cost-date">Payment date</Label><Input id="cost-date" name="paid-date" type="date" required defaultValue={expense?.date ?? dateIn(0)} /></div>}
      {error && <p role="alert" className="text-sm text-error-700">{error}</p>}
      <Button type="submit">{request ? 'Submit request' : expense ? 'Save expense' : 'Record expense'}</Button>
    </form>
  </PreviewSheet>
}

function RequestDetail({ data, update, request, payment, close }: Pick<FinanceProps, 'data' | 'update'> & {
  request: ExpenseRequest
  payment?: Expense
  close: () => void
}) {
  const [comment, setComment] = useState('')
  const [error, setError] = useState('')
  const manager = canManageFinance(data)
  const mayReview = manager && request.status === 'Pending' && request.personId !== data.personId
  function review(approve: boolean) {
    if (!comment.trim()) {
      setError('Enter a review comment.')
      return
    }
    update({ type: 'review', id: request.id, approve, comment })
    setError('')
  }
  return <PreviewSheet title="Expense request details" onClose={close}>
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="break-words font-semibold">{request.description}</h3><Badge>{payment ? 'Paid' : request.status}</Badge>
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
        <dt className="text-gray-600">Event</dt><dd><EventLink data={data} id={request.eventId} /></dd>
        <dt className="text-gray-600">Department</dt><dd><DepartmentLink data={data} id={request.departmentId} /></dd>
        <dt className="text-gray-600">Requested by</dt><dd><StaffLink data={data} id={request.personId} /></dd>
        <dt className="text-gray-600">Category</dt><dd>{request.category}</dd>
        <dt className="text-gray-600">Amount</dt><dd>{money(request.amount)}</dd>
        <dt className="text-gray-600">Requested on</dt><dd>{dateLabel(request.date)}</dd>
        {payment && <><dt className="text-gray-600">Payment recorded</dt><dd>{dateLabel(payment.date)}</dd></>}
      </dl>
      {request.comment && <div className="rounded-md bg-gray-50 p-3 text-sm">
        <p className="font-medium">Review by {personName(data, request.reviewerId)}</p><p className="mt-1 whitespace-pre-wrap break-words">{request.comment}</p>
      </div>}
      {request.status === 'Pending' && request.personId === data.personId && <p className="text-sm text-gray-600">Another demo manager can review this request.</p>}
      {mayReview && <div className="space-y-2">
        <Label htmlFor="expense-review-comment">Review comment</Label>
        <Textarea id="expense-review-comment" rows={3} value={comment} onChange={(event) => setComment(event.target.value)} />
        {error && <p role="alert" className="text-sm text-error-700">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => review(true)}>Approve request</Button><Button variant="secondary" onClick={() => review(false)}>Reject request</Button>
        </div>
      </div>}
      {manager && !payment && request.status === 'Approved' && <form className="space-y-2" onSubmit={(event) => {
        event.preventDefault()
        const date = String(new FormData(event.currentTarget).get('date'))
        update({ type: 'pay', id: request.id, date })
      }}>
        <p className="text-sm text-gray-600">Recording a payment moves this commitment to actual expenses.</p>
        <Label htmlFor="request-payment-date">Payment date</Label>
        <Input id="request-payment-date" name="date" type="date" defaultValue={dateIn(0)} required />
        <Button type="submit">Record payment</Button>
      </form>}
    </div>
  </PreviewSheet>
}
