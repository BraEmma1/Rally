import { useState, type FormEvent } from 'react'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Input, Label, Select } from '@/components/ui/Input'
import { PreviewSheet } from '../departments/DepartmentDialogs'
import { dateIn } from '../operationsModel'
import { dateLabel, Empty, Metrics, Section } from '../operationsUI'
import { canManageFinance, financeForEvent, financeTotals, isPositive, money, parseMoney, revenueSources, type Revenue } from './model'
import { Choice, DepartmentLink, EventLink, FinanceTable, options, StaffLink, type FinanceProps } from './ui'

const statuses = ['Expected', 'Received'] as const

export default function RevenueManagement({ data, eventId, update }: FinanceProps) {
  const [status, setStatus] = useState('')
  const [source, setSource] = useState('')
  const [editing, setEditing] = useState<{ row?: Revenue; receiving?: boolean } | null>(null)
  const scope = financeForEvent(data.finance, eventId)
  const totals = financeTotals(scope)
  const manager = canManageFinance(data)
  const rows = scope.revenue.filter((row) => (!status || row.status === status) && (!source || row.source === source))
  return <div className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm text-gray-600">Track expected revenue and record when it is received.</p>
      {manager && <Button onClick={() => setEditing({})}>Add revenue</Button>}
    </div>
    <Metrics items={[
      { label: 'Received revenue', value: money(totals.received) }, { label: 'Expected revenue', value: money(totals.expected) },
    ]} />
    <div className="grid max-w-xl grid-cols-2 gap-3">
      <Select aria-label="Revenue status filter" value={status} onChange={(event) => setStatus(event.target.value)}>
        <option value="">All statuses</option>{statuses.map((item) => <option key={item}>{item}</option>)}
      </Select>
      <Select aria-label="Revenue source filter" value={source} onChange={(event) => setSource(event.target.value)}>
        <option value="">All sources</option>{revenueSources.map((item) => <option key={item}>{item}</option>)}
      </Select>
    </div>
    <Section title="Revenue records">
      {rows.length ? <FinanceTable label="Revenue records" headers={['Description', 'Event', 'Department', 'Source', 'Updated by', 'Date', 'Amount', 'Status', 'Actions']}
        rows={rows.map((row) => ({ id: row.id, cells: [
          row.description, <EventLink data={data} id={row.eventId} />, <DepartmentLink data={data} id={row.departmentId} />, row.source,
          <StaffLink data={data} id={row.personId} />, dateLabel(row.date), money(row.amount),
          <Badge variant={row.status === 'Received' ? 'success' : 'warning'}>{row.status}</Badge>,
          manager && <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" aria-label={'Edit revenue ' + row.description} onClick={() => setEditing({ row })}>Edit</Button>
            {row.status === 'Expected' && <Button size="sm" onClick={() => setEditing({ row, receiving: true })}>Record receipt</Button>}
          </div>,
        ] }))} /> : <Empty>No revenue matches this view.</Empty>}
    </Section>
    {editing && manager && <RevenueEditor data={data} eventId={eventId} update={update}
      row={editing.row} receiving={editing.receiving} close={() => setEditing(null)} />}
  </div>
}

function RevenueEditor({ data, eventId, update, row, receiving, close }: FinanceProps & {
  row?: Revenue
  receiving?: boolean
  close: () => void
}) {
  const [error, setError] = useState('')
  const [status, setStatus] = useState<Revenue['status']>(receiving ? 'Received' : row?.status ?? 'Expected')
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const date = String(form.get('date'))
    if (receiving && row) {
      update({ type: 'revenue', row: { ...row, status: 'Received', date } })
      close()
      return
    }
    const description = String(form.get('description')).trim()
    const amount = parseMoney(form.get('amount'))
    if (!description || !isPositive(amount)) {
      setError('Enter a description and a positive GHS amount with up to two decimal places.')
      return
    }
    update({ type: 'revenue', row: {
      id: row?.id ?? crypto.randomUUID(), eventId: String(form.get('event')), departmentId: String(form.get('department')),
      personId: data.personId, description, amount, source: form.get('source') as Revenue['source'], status, date,
    } })
    close()
  }
  const title = receiving ? 'Record receipt' : row ? 'Edit revenue' : 'Add revenue'
  return <PreviewSheet title={title} onClose={close}>
    <form className="space-y-4" onSubmit={save}>
      {receiving && row ? <p className="text-sm text-gray-600">{row.description} · {money(row.amount)}</p> : <>
        <div><Label htmlFor="revenue-description">Description</Label><Input id="revenue-description" name="description"
          required maxLength={140} defaultValue={row?.description} data-preview-focus /></div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Choice name="event" label="Event" items={data.events} initial={row?.eventId ?? eventId} />
          <Choice name="department" label="Department" items={data.departments} initial={row?.departmentId} />
          <Choice name="source" label="Revenue source" items={options(revenueSources)} initial={row?.source} />
          <Choice name="status" label="Payment status" items={options(statuses)} initial={status}
            onChange={(value) => setStatus(value as Revenue['status'])} />
          <div><Label htmlFor="revenue-amount">Amount (GHS)</Label><Input id="revenue-amount" name="amount"
            inputMode="decimal" required defaultValue={row ? row.amount / 100 : ''} /></div>
        </div>
      </>}
      <div><Label htmlFor="revenue-date">{status === 'Received' ? 'Received date' : 'Expected date'}</Label>
        <Input id="revenue-date" name="date" type="date" required defaultValue={receiving ? dateIn(0) : row?.date ?? dateIn(0)} /></div>
      {error && <p role="alert" className="text-sm text-error-700">{error}</p>}
      <Button type="submit">{receiving ? 'Confirm receipt' : 'Save revenue'}</Button>
    </form>
  </PreviewSheet>
}
