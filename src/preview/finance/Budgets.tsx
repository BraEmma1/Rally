import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/Button'
import { Input, Label } from '@/components/ui/Input'
import { PreviewSheet } from '../departments/DepartmentDialogs'
import { Empty, Section, rowStyle } from '../operationsUI'
import { canManageFinance, categories, financeForEvent, isPositive, money, parseMoney, sum, type Allocation, type EventBudget } from './model'
import { Choice, DepartmentLink, EventLink, FinanceTable, options, StaffLink, type FinanceProps } from './ui'

export default function Budgets({ data, eventId, update }: FinanceProps) {
  const [editing, setEditing] = useState<EventBudget | 'new' | null>(null)
  const scope = financeForEvent(data.finance, eventId)
  const manager = canManageFinance(data)
  const available = data.events.filter((event) => (!eventId || event.id === eventId)
    && !data.finance.budgets.some((row) => row.eventId === event.id))
  return <div className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm text-gray-600">Allocate event budgets by department and expense category.</p>
      {manager && available.length > 0 && <Button onClick={() => setEditing('new')}>Create event budget</Button>}
    </div>
    {!scope.budgets.length && <Empty>No budgets in this view.</Empty>}
    {scope.budgets.map((budget) => <Section key={budget.eventId} title={data.events.find((event) => event.id === budget.eventId)?.name ?? 'Event budget'}>
      <div className={rowStyle}>
        <dl className="flex flex-wrap gap-5 text-sm">
          <div><dt className="text-gray-500">Total budget</dt><dd className="font-semibold">{money(budget.total)}</dd></div>
          <div><dt className="text-gray-500">Unallocated</dt><dd className="font-semibold">{money(budget.total - sum(budget.allocations, (row) => row.amount))}</dd></div>
          <div><dt className="text-gray-500">Updated by</dt><dd><StaffLink data={data} id={budget.personId} /></dd></div>
        </dl>
        {manager && <Button variant="secondary" onClick={() => setEditing(budget)}>Edit budget</Button>}
      </div>
      {budget.allocations.length ? <FinanceTable label="Budget allocations" headers={['Department', 'Category', 'Allocation']}
        rows={budget.allocations.map((row) => ({
          id: row.departmentId + row.category, cells: [<DepartmentLink data={data} id={row.departmentId} />, row.category, money(row.amount)],
        }))} /> : <Empty>No departmental allocations.</Empty>}
      <div className="pt-3 text-sm"><EventLink data={data} id={budget.eventId} /></div>
    </Section>)}
    {editing && manager && <BudgetEditor data={data} eventId={eventId} update={update}
      budget={editing === 'new' ? undefined : editing} available={available} close={() => setEditing(null)} />}
  </div>
}

function BudgetEditor({ data, eventId, update, budget, available, close }: FinanceProps & {
  budget?: EventBudget
  available: { id: string; name: string }[]
  close: () => void
}) {
  const [allocationRows, setAllocationRows] = useState(() => (budget?.allocations ?? []).map((row) => ({ ...row, id: crypto.randomUUID() })))
  const [error, setError] = useState('')
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const total = parseMoney(fields.get('budget-total'))
    const allocations: Allocation[] = allocationRows.map(({ id }) => ({
      departmentId: String(fields.get('department-' + id)),
      category: fields.get('category-' + id) as Allocation['category'],
      amount: parseMoney(fields.get('amount-' + id)),
    }))
    if (!isPositive(total) || allocations.some((row) => !isPositive(row.amount))) {
      setError('Enter positive GHS amounts with up to two decimal places.')
      return
    }
    if (new Set(allocations.map((row) => row.departmentId + '/' + row.category)).size !== allocations.length) {
      setError('Use one allocation per department and category combination.')
      return
    }
    if (sum(allocations, (row) => row.amount) > total) {
      setError('Allocations must fit within the event budget.')
      return
    }
    update({ type: 'budget', eventId: budget?.eventId ?? String(fields.get('event')), total, allocations })
    close()
  }
  return <PreviewSheet title={budget ? 'Edit budget' : 'Create event budget'} onClose={close}>
    <form className="space-y-4" onSubmit={save}>
      {budget ? <p className="text-sm font-medium">{data.events.find((event) => event.id === budget.eventId)?.name}</p> :
        <Choice name="event" label="Event" items={available} initial={eventId || (available.length === 1 ? available[0].id : '')} />}
      <div><Label htmlFor="budget-total">Total budget (GHS)</Label><Input id="budget-total" name="budget-total" inputMode="decimal"
        defaultValue={budget ? budget.total / 100 : ''} required data-preview-focus /></div>
      <fieldset className="space-y-3">
        <legend className="mb-2 text-sm font-semibold">Department and category allocations</legend>
        {allocationRows.map((row, index) => <fieldset key={row.id} className="space-y-2 rounded-md border border-gray-200 p-3">
          <legend className="px-1 text-sm text-gray-600">Allocation {index + 1}</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            <Choice name={'department-' + row.id} label="Department" items={data.departments} initial={row.departmentId} />
            <Choice name={'category-' + row.id} label="Category" items={options(categories)} initial={row.category} />
          </div>
          <div><Label htmlFor={'amount-' + row.id}>Allocation amount (GHS)</Label>
            <Input id={'amount-' + row.id} name={'amount-' + row.id} inputMode="decimal" defaultValue={row.amount ? row.amount / 100 : ''} required /></div>
          <Button type="button" size="sm" variant="ghost" onClick={() => setAllocationRows((rows) => rows.filter((item) => item.id !== row.id))}
            aria-label={'Remove allocation ' + (index + 1)}>Remove allocation</Button>
        </fieldset>)}
        <Button type="button" variant="secondary" onClick={() => setAllocationRows((rows) => [
          ...rows, { id: crypto.randomUUID(), departmentId: '', category: 'Other', amount: 0 },
        ])}>Add allocation</Button>
      </fieldset>
      {error && <p role="alert" className="text-sm text-error-700">{error}</p>}
      <Button type="submit">Save budget</Button>
    </form>
  </PreviewSheet>
}
