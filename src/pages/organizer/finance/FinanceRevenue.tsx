import { useState, type FormEvent } from 'react'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Input, Label, Select, Textarea } from '@/components/ui/Input'
import { newRecordId, type LiveRevenue } from '@/lib/finance'
import { amountInput, financeForEvent, financeTotals, isValidAmount, money, parseAmount, revenueSources } from '@/lib/financeMetrics'
import { FinanceTable } from '@/preview/finance/ui'
import { Empty, Metrics, Section } from '@/preview/operationsUI'
import { VoidRecord } from './FinanceExpenses'
import { metricRecords } from './FinanceReports'
import {
  businessToday, choices, DepartmentLink, departmentChoices, EventLink, eventName, FinanceSheet, FormError, isArchived, ManagerOnly,
  personName, Picker, SaveButton, VoidedBadge, writableEvents, type SectionProps,
} from './financeUI'

const statuses = ['Expected', 'Received'] as const

export default function FinanceRevenue({ data, eventId, operate, pending }: SectionProps) {
  const [status, setStatus] = useState('')
  const [source, setSource] = useState('')
  const [showVoided, setShowVoided] = useState(false)
  const [editing, setEditing] = useState<{ row?: LiveRevenue; mode: 'edit' | 'receive' | 'void' } | null>(null)
  if (!data.canManage) return <ManagerOnly />
  const totals = financeTotals(financeForEvent(metricRecords(data), eventId))
  const rows = data.revenue.filter((row) => (!eventId || row.eventId === eventId) && (showVoided || !row.voided)
    && (!status || row.status === status) && (!source || row.source === source))
  const voidedCount = data.revenue.filter((row) => row.voided && (!eventId || row.eventId === eventId)).length
  return <div className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm text-gray-600">Track expected revenue and confirm it when it is received.</p>
      {writableEvents(data).length > 0 && <Button onClick={() => setEditing({ mode: 'edit' })}>Add revenue</Button>}
    </div>
    <Metrics items={[
      { label: 'Received revenue', value: money(totals.received) }, { label: 'Expected revenue', value: money(totals.expected) },
      { label: 'Actual expenses', value: money(totals.actual) }, { label: 'Received revenue less actual expenses', value: money(totals.net) },
    ]} />
    <div className="grid max-w-xl grid-cols-2 gap-3">
      <Select aria-label="Revenue status filter" value={status} onChange={(event) => setStatus(event.target.value)}>
        <option value="">All statuses</option>{statuses.map((item) => <option key={item}>{item}</option>)}
      </Select>
      <Select aria-label="Revenue source filter" value={source} onChange={(event) => setSource(event.target.value)}>
        <option value="">All sources</option>{revenueSources.map((item) => <option key={item}>{item}</option>)}
      </Select>
    </div>
    {voidedCount > 0 && <label className="flex items-center gap-2 text-sm text-gray-700">
      <input type="checkbox" checked={showVoided} onChange={(event) => setShowVoided(event.target.checked)} />
      Show {voidedCount} voided revenue {voidedCount === 1 ? 'record' : 'records'}
    </label>}
    <Section title="Revenue records">
      {rows.length ? <FinanceTable label="Revenue records"
        headers={['Description', 'Event', 'Department', 'Source', 'Recorded by', 'Date', 'Amount', 'Status', 'Actions']}
        rows={rows.map((row) => ({ id: row.id, cells: [
          <div className="space-y-1 break-words"><p className={row.voided ? 'text-gray-500 line-through' : undefined}>{row.description}</p>
            <VoidedBadge record={row} />{row.voided && <p className="text-xs text-gray-600">Voided by {personName(data, row.voided.by)}: {row.voided.reason}</p>}</div>,
          <EventLink data={data} id={row.eventId} />, <DepartmentLink data={data} id={row.departmentId} />, row.source,
          personName(data, row.recordedBy), row.status === 'Received' ? 'Received ' + row.receivedOn : 'Expected ' + row.expectedOn,
          money(row.amount), <Badge variant={row.status === 'Received' ? 'success' : 'warning'}>{row.status}</Badge>,
          !row.voided && !isArchived(data, row.eventId) && <div className="flex flex-wrap gap-2">
            {row.status === 'Expected' && <Button size="sm" onClick={() => setEditing({ row, mode: 'receive' })}
              aria-label={'Record receipt for ' + row.description}>Record receipt</Button>}
            <Button size="sm" variant="secondary" aria-label={'Edit revenue ' + row.description} onClick={() => setEditing({ row, mode: 'edit' })}>
              {row.status === 'Received' ? 'Correct' : 'Edit'}</Button>
            <Button size="sm" variant="ghost" aria-label={'Void revenue ' + row.description} onClick={() => setEditing({ row, mode: 'void' })}>Void</Button>
          </div>,
        ] }))} /> : <Empty>No revenue matches this view.</Empty>}
    </Section>
    {editing && (editing.mode === 'void' && editing.row
      ? <VoidRecord title="Void revenue" record={editing.row} operate={operate} pending={pending} action="void-revenue" close={() => setEditing(null)} />
      : <RevenueEditor data={data} eventId={eventId} operate={operate} pending={pending} row={editing.row}
        receiving={editing.mode === 'receive'} close={() => setEditing(null)} />)}
  </div>
}

function RevenueEditor({ data, eventId, operate, pending, row, receiving, close }: SectionProps & {
  row?: LiveRevenue
  receiving: boolean
  close: () => void
}) {
  const events = writableEvents(data)
  const [error, setError] = useState('')
  const [status, setStatus] = useState<LiveRevenue['status']>(receiving ? 'Received' : row?.status ?? 'Expected')
  const [chosenEvent, setChosenEvent] = useState(row?.eventId ?? (events.some((event) => event.id === eventId) ? eventId : ''))
  const correcting = row?.status === 'Received'
  // One id for this intended record, reused by every retry (see CostEditor).
  const [recordId] = useState(newRecordId)

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const date = String(form.get('date') ?? '')
    if (receiving && row) {
      const result = await operate('receive-revenue', { id: row.id, version: row.version, date })
      if ('error' in result) return setError(result.error)
      return close()
    }
    const description = String(form.get('description') ?? '').trim()
    const amount = parseAmount(form.get('amount'))
    const revenueSource = String(form.get('source') ?? '')
    if (!description) return setError('Enter a description.')
    if (!isValidAmount(amount)) return setError('Enter a positive GHS amount with up to two decimal places, up to GHS 1,000,000,000.00.')
    if (!revenueSource) return setError('Choose a revenue source.')
    const fields = { departmentId: String(form.get('department') ?? '') || null, source: revenueSource, description, amount, date }
    let result
    if (row) {
      const reason = String(form.get('reason') ?? '').trim()
      if (correcting && !reason) return setError('Enter the reason for correcting received revenue.')
      result = await operate('correct-revenue', { id: row.id, version: row.version, ...fields, reason })
    } else {
      if (!chosenEvent) return setError('Choose an event.')
      result = await operate('revenue', { id: recordId, eventId: chosenEvent, status, ...fields })
    }
    if ('error' in result) return setError(result.error)
    close()
  }

  const title = receiving ? 'Record receipt' : row ? (correcting ? 'Correct received revenue' : 'Edit expected revenue') : 'Add revenue'
  const dateIsReceipt = status === 'Received'
  return <FinanceSheet title={title} onClose={close}>
    <form className="space-y-4" onSubmit={save} noValidate>
      {receiving && row ? <p className="text-sm text-gray-600">{row.description} · {money(row.amount)} · {eventName(data, row.eventId)}</p> : <>
        <div><Label htmlFor="revenue-description">Description</Label><Input id="revenue-description" name="description"
          required maxLength={200} defaultValue={row?.description} data-preview-focus /></div>
        <div className="grid gap-3 sm:grid-cols-2">
          {row ? <p className="text-sm sm:col-span-2"><span className="text-gray-600">Event: </span>{eventName(data, row.eventId)}</p>
            : <Picker name="event" label="Event" items={events} initial={chosenEvent} onChange={setChosenEvent} />}
          <Picker key={chosenEvent} name="department" label="Department" items={departmentChoices(data, chosenEvent, row?.departmentId ?? null)}
            initial={row?.departmentId ?? ''} placeholder="No department" required={false} />
          <Picker name="source" label="Revenue source" items={choices(revenueSources)} initial={row?.source} />
          {!row && <Picker name="status" label="Payment status" items={choices(statuses)} initial={status}
            onChange={(value) => setStatus((value || 'Expected') as LiveRevenue['status'])} />}
          <div><Label htmlFor="revenue-amount">Amount (GHS)</Label><Input id="revenue-amount" name="amount"
            inputMode="decimal" required defaultValue={row ? amountInput(row.amount) : ''} /></div>
        </div>
      </>}
      <div><Label htmlFor="revenue-date">{dateIsReceipt ? 'Received date' : 'Expected date'}</Label>
        <Input id="revenue-date" name="date" type="date" required max={dateIsReceipt ? businessToday() : undefined}
          defaultValue={receiving ? businessToday() : (row?.status === 'Received' ? row.receivedOn : row?.expectedOn) ?? businessToday()} /></div>
      {row && !receiving && <div><Label htmlFor="revenue-reason">{correcting ? 'Reason for correction' : 'Reason for change (optional)'}</Label>
        <Textarea id="revenue-reason" name="reason" rows={2} maxLength={2000} required={correcting} /></div>}
      <FormError message={error} />
      <SaveButton pending={pending}>{receiving ? 'Confirm receipt' : 'Save revenue'}</SaveButton>
    </form>
  </FinanceSheet>
}
