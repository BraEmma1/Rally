import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/Button'
import { Input, Label, Textarea } from '@/components/ui/Input'
import type { LiveBudget } from '@/lib/finance'
import { amountInput, financeCategories, isValidAmount, money, parseAmount, type FinanceAllocation } from '@/lib/financeMetrics'
import { FinanceTable } from '@/preview/finance/ui'
import { Empty, rowStyle, Section } from '@/preview/operationsUI'
import {
  choices, DepartmentLink, departmentChoices, EventLink, eventName, FinanceSheet, FormError, isArchived, ManagerOnly, personName,
  Picker, SaveButton, shortDate, writableEvents, type SectionProps,
} from './financeUI'

export default function FinanceBudgets({ data, eventId, operate, pending }: SectionProps) {
  const [editing, setEditing] = useState<LiveBudget | 'new' | null>(null)
  if (!data.canManage) return <ManagerOnly />
  const budgets = data.budgets.filter((row) => !eventId || row.eventId === eventId)
  const available = writableEvents(data).filter((event) => (!eventId || event.id === eventId)
    && !data.budgets.some((row) => row.eventId === event.id))
  return <div className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm text-gray-600">Set each event’s budget and allocate it by department and expense category.</p>
      {available.length > 0 && <Button onClick={() => setEditing('new')}>Create event budget</Button>}
    </div>
    {!budgets.length && <Empty>{eventId ? 'This event has no budget yet.' : 'No event budgets yet.'}</Empty>}
    {budgets.map((budget) => {
      const allocated = budget.allocations.reduce((sum, row) => sum + row.amount, 0)
      const archived = isArchived(data, budget.eventId)
      return <Section key={budget.eventId} title={eventName(data, budget.eventId)}>
        <div className={rowStyle}>
          <dl className="flex flex-wrap gap-5 text-sm">
            <div><dt className="text-gray-500">Total budget</dt><dd className="font-semibold">{money(budget.total)}</dd></div>
            <div><dt className="text-gray-500">Allocated</dt><dd className="font-semibold">{money(allocated)}</dd></div>
            <div><dt className="text-gray-500">Unallocated</dt><dd className="font-semibold">{money(budget.total - allocated)}</dd></div>
            <div><dt className="text-gray-500">Last updated</dt><dd>{personName(data, budget.updatedBy)} · {shortDate(budget.updatedAt)}</dd></div>
          </dl>
          {archived ? <span className="text-sm text-gray-600">Archived event · read-only</span>
            : <Button variant="secondary" onClick={() => setEditing(budget)}>Edit budget</Button>}
        </div>
        {budget.allocations.length ? <FinanceTable label={'Budget allocations for ' + eventName(data, budget.eventId)}
          headers={['Department', 'Category', 'Allocation']}
          rows={budget.allocations.map((row) => ({
            id: row.departmentId + '/' + row.category,
            cells: [<DepartmentLink data={data} id={row.departmentId} />, row.category, money(row.amount)],
          }))} /> : <Empty>No department allocations.</Empty>}
        <div className="pt-3 text-sm"><EventLink data={data} id={budget.eventId} /></div>
      </Section>
    })}
    {editing && <BudgetEditor data={data} eventId={eventId} operate={operate} pending={pending} available={available}
      budget={editing === 'new' ? undefined : editing} close={() => setEditing(null)} />}
  </div>
}

type Row = { key: string; departmentId: string; category: string; amount: string }

function BudgetEditor({ data, eventId, operate, pending, budget, available, close }: SectionProps & {
  budget?: LiveBudget
  available: { id: string; name: string }[]
  close: () => void
}) {
  const [rows, setRows] = useState<Row[]>(() => (budget?.allocations ?? []).map((row) => ({
    key: crypto.randomUUID(), departmentId: row.departmentId, category: row.category, amount: amountInput(row.amount),
  })))
  const [error, setError] = useState('')
  const target = budget?.eventId ?? ''

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const total = parseAmount(form.get('budget-total'))
    const allocations: FinanceAllocation[] = rows.map((row) => ({
      departmentId: String(form.get('department-' + row.key) ?? ''),
      category: String(form.get('category-' + row.key) ?? '') as FinanceAllocation['category'],
      amount: parseAmount(form.get('amount-' + row.key)),
    }))
    const chosenEvent = budget?.eventId ?? String(form.get('event') ?? '')
    if (!chosenEvent) return setError('Choose an event.')
    if (!isValidAmount(total) || allocations.some((row) => !isValidAmount(row.amount))) {
      return setError('Enter positive GHS amounts with up to two decimal places, up to GHS 1,000,000,000.00.')
    }
    if (allocations.some((row) => !row.departmentId || !row.category)) return setError('Choose a department and category for each allocation.')
    if (new Set(allocations.map((row) => row.departmentId + '/' + row.category)).size !== allocations.length) {
      return setError('Use one allocation per department and category.')
    }
    if (allocations.reduce((sum, row) => sum + row.amount, 0) > total) return setError('Allocations cannot exceed the event budget.')
    const result = await operate('budget', {
      eventId: chosenEvent, total, allocations, version: budget?.version ?? 0, reason: String(form.get('reason') ?? ''),
    })
    if ('error' in result) return setError(result.error)
    close()
  }

  const departments = departmentChoices(data, target)
  const existing = (row: Row) => budget?.allocations.some((item) => item.departmentId === row.departmentId)
  return <FinanceSheet title={budget ? 'Edit budget' : 'Create event budget'} onClose={close}>
    <form className="space-y-4" onSubmit={save} noValidate>
      {budget ? <p className="text-sm font-medium">{eventName(data, budget.eventId)}</p>
        : <Picker name="event" label="Event" items={available} initial={eventId || (available.length === 1 ? available[0].id : '')} />}
      <div><Label htmlFor="budget-total">Total budget (GHS)</Label><Input id="budget-total" name="budget-total" inputMode="decimal"
        defaultValue={budget ? amountInput(budget.total) : ''} required data-preview-focus /></div>
      <fieldset className="space-y-3">
        <legend className="mb-2 text-sm font-semibold">Department and category allocations</legend>
        {!data.departments.length && <p className="text-sm text-gray-600">Create departments to allocate this budget by department.</p>}
        {rows.map((row, index) => <fieldset key={row.key} className="space-y-2 rounded-md border border-gray-200 p-3">
          <legend className="px-1 text-sm text-gray-600">Allocation {index + 1}</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            <Picker name={'department-' + row.key} label="Department" initial={row.departmentId}
              items={existing(row) ? departmentChoices(data, target, row.departmentId) : departments} />
            <Picker name={'category-' + row.key} label="Category" items={choices(financeCategories)} initial={row.category} />
          </div>
          <div><Label htmlFor={'amount-' + row.key}>Allocation amount (GHS)</Label>
            <Input id={'amount-' + row.key} name={'amount-' + row.key} inputMode="decimal" defaultValue={row.amount} required /></div>
          <Button type="button" size="sm" variant="ghost" onClick={() => setRows((items) => items.filter((item) => item.key !== row.key))}
            aria-label={'Remove allocation ' + (index + 1)}>Remove allocation</Button>
        </fieldset>)}
        {departments.length > 0 && <Button type="button" variant="secondary" onClick={() => setRows((items) => [
          ...items, { key: crypto.randomUUID(), departmentId: '', category: '', amount: '' },
        ])}>Add allocation</Button>}
      </fieldset>
      {budget && <div><Label htmlFor="budget-reason">Reason for change (optional)</Label>
        <Textarea id="budget-reason" name="reason" rows={2} maxLength={2000} /></div>}
      <p className="text-sm text-gray-600">Budget changes are recorded in the financial history with who made them.</p>
      <FormError message={error} />
      <SaveButton pending={pending}>Save budget</SaveButton>
    </form>
  </FinanceSheet>
}
