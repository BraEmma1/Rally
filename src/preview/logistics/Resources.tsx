import { useState, type FormEvent } from 'react'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Input, Label, Select, Textarea } from '@/components/ui/Input'
import { PreviewSheet, DepartmentConfirm } from '../departments/DepartmentDialogs'
import { Choice, DepartmentLink, FinanceTable, options } from '../finance/ui'
import { dateIn } from '../operationsModel'
import { dateLabel, Empty, rowStyle, Section } from '../operationsUI'
import { availableStock, conditions, resourceCategories, validateAllocation, validateResource, type Allocation, type Resource } from './model'
import { Field, formValue, LogisticsEventLink, type LogisticsProps } from './ui'

export function Resources({ data, eventId, update }: LogisticsProps) {
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('')
  const [date, setDate] = useState(data.events.find((event) => event.id === eventId)?.date ?? dateIn(0))
  const [activeId, setActive] = useState('')
  const [editing, setEditing] = useState<Resource | 'new' | null>(null)
  const rows = data.logistics.resources.filter((row) => (!category || row.category === category)
    && [row.name, row.location, row.category].some((value) => value.toLowerCase().includes(query.trim().toLowerCase())))
  const active = data.logistics.resources.find((row) => row.id === activeId)
  const available = (row: Resource) => availableStock(data.logistics, row, { start: date, end: date })
  return <div className="space-y-5">
    <div className="grid gap-3 sm:grid-cols-3">
      <div><Label htmlFor="resource-search">Search resources</Label>
        <Input id="resource-search" value={query} onChange={(event) => setQuery(event.target.value)} /></div>
      <div><Label htmlFor="resource-category">Resource category</Label>
        <Select id="resource-category" value={category} onChange={(event) => setCategory(event.target.value)}>
          <option value="">All categories</option>{resourceCategories.map((item) => <option key={item}>{item}</option>)}
        </Select></div>
      <div><Label htmlFor="resource-availability">Availability on</Label>
        <Input id="resource-availability" type="date" value={date} onChange={(event) => setDate(event.target.value || dateIn(0))} /></div>
    </div>
    <Section title="Resource inventory">
      <div className="mb-3 flex justify-end"><Button onClick={() => setEditing('new')}>Add resource</Button></div>
      {rows.length ? <FinanceTable label="Resource inventory" headers={['Resource', 'Category', 'Condition', 'Stock', 'Serviceable', 'Available']}
        rows={rows.map((row) => ({ id: row.id, cells: [
          <button type="button" className="text-left font-medium text-primary-700 hover:underline" onClick={() => setActive(row.id)}>{row.name}</button>,
          row.category, <Badge variant={row.condition === 'Good' ? 'success' : 'warning'}>{row.condition}</Badge>,
          row.quantity, row.usable, available(row),
        ] }))} /> : <Empty>No resources match the filters.</Empty>}
    </Section>
    {active && !editing && <PreviewSheet title={active.name} onClose={() => setActive('')}>
      <div className="space-y-3 text-sm">
        <p>{active.category} · {active.condition} · {active.location}</p>
        <p>{active.quantity} in stock · {active.usable} serviceable · {available(active)} available on {dateLabel(date)}</p>
        {active.details && <p className="whitespace-pre-wrap break-words text-gray-700">{active.details}</p>}
        <Button onClick={() => setEditing(active)}>Edit resource</Button>
      </div>
    </PreviewSheet>}
    {editing && <ResourceEditor current={editing === 'new' ? undefined : editing} data={data}
      close={() => setEditing(null)} save={(row) => { update({ type: 'resource', row }); setEditing(null) }} />}
  </div>
}

function ResourceEditor({ current, data, save, close }: Pick<LogisticsProps, 'data'> & {
  current?: Resource; save: (row: Resource) => void; close: () => void
}) {
  const [error, setError] = useState('')
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const row: Resource = {
      id: current?.id ?? crypto.randomUUID(), name: formValue(form, 'name'),
      category: formValue(form, 'category') as Resource['category'], condition: formValue(form, 'condition') as Resource['condition'],
      quantity: Number(formValue(form, 'quantity')), usable: Number(formValue(form, 'usable')),
      location: formValue(form, 'location'), details: formValue(form, 'details'),
    }
    const error = validateResource(data.logistics, row)
    if (error) setError(error)
    else save(row)
  }

  return <PreviewSheet title={current ? 'Edit resource' : 'Add resource'} onClose={close}>
    <form className="space-y-4" onSubmit={submit}>
      <Field label="Resource name" name="name" initial={current?.name} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Choice label="Category" name="category" items={options(resourceCategories)} initial={current?.category} />
        <Choice label="Condition" name="condition" items={options(conditions)} initial={current?.condition ?? 'Good'} />
        <Field label="Stock quantity" name="quantity" type="number" min={1} initial={current?.quantity} />
        <Field label="Serviceable quantity" name="usable" type="number" min={0} initial={current?.usable} />
      </div>
      <Field label="Storage location" name="location" initial={current?.location} />
      <div><Label htmlFor="resource-details">Resource details</Label><Textarea id="resource-details" name="details" rows={3} defaultValue={current?.details} /></div>
      {error && <p role="alert" className="text-sm text-error-700">{error}</p>}
      <Button type="submit">Save resource</Button>
    </form>
  </PreviewSheet>
}

export function Allocations(props: LogisticsProps) {
  const { data, eventId, update } = props
  const [editing, setEditing] = useState<Allocation | 'new' | null>(null)
  const [releasing, setReleasing] = useState<Allocation | null>(null)
  const rows = data.logistics.allocations.filter((row) => !eventId || row.eventId === eventId)
    .sort((a, b) => a.start.localeCompare(b.start))
  const name = (row: Allocation) => data.logistics.resources.find((resource) => resource.id === row.resourceId)?.name ?? 'Resource'
  return <div className="space-y-5">
    <div className={rowStyle}>
      <p className="text-sm text-gray-600">Reservations include the start and end dates. Only serviceable units can be reserved.</p>
      <Button onClick={() => setEditing('new')}>Allocate resource</Button>
    </div>
    <Section title="Resource allocations">
      {rows.length ? <FinanceTable label="Resource allocations" headers={['Resource', 'Event', 'Department', 'Quantity', 'Reserved dates', 'Staging', 'Actions']}
        rows={rows.map((row) => ({ id: row.id, cells: [
          name(row), <LogisticsEventLink data={data} id={row.eventId} />, <DepartmentLink data={data} id={row.departmentId} />,
          row.quantity, dateLabel(row.start) + ' – ' + dateLabel(row.end),
          <label className="flex items-center gap-2"><input type="checkbox" className="accent-primary-600" checked={row.ready}
            aria-label={'Staged ' + name(row)} onChange={() => update({ type: 'allocation-ready', id: row.id })} /> Staged</label>,
          <div className="flex flex-wrap gap-2"><Button size="sm" variant="secondary" onClick={() => setEditing(row)}>Edit</Button>
            <Button size="sm" variant="ghost" onClick={() => setReleasing(row)}>Release</Button></div>,
        ] }))} /> : <Empty>No resources allocated in this view.</Empty>}
    </Section>
    {editing && <AllocationEditor {...props} current={editing === 'new' ? undefined : editing} close={() => setEditing(null)} />}
    {releasing && <DepartmentConfirm title="Release resource allocation?" text={'Return the reserved ' + name(releasing) + ' units to available stock.'}
      action="Release allocation" onClose={() => setReleasing(null)} onConfirm={() => {
        update({ type: 'release-allocation', id: releasing.id }); setReleasing(null)
      }} />}
  </div>
}

function AllocationEditor({ data, eventId, update, current, close }: LogisticsProps & { current?: Allocation; close: () => void }) {
  const [error, setError] = useState('')
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const row: Allocation = {
      id: current?.id ?? crypto.randomUUID(), resourceId: formValue(form, 'resource'), eventId: formValue(form, 'event'),
      departmentId: formValue(form, 'department'), quantity: Number(formValue(form, 'quantity')),
      start: formValue(form, 'start'), end: formValue(form, 'end'), ready: false,
    }
    const error = validateAllocation(data, row)
    if (error) setError(error)
    else { update({ type: 'allocation', row }); close() }
  }
  return <PreviewSheet title={current ? 'Edit resource allocation' : 'Allocate resource'} onClose={close}>
    <form className="space-y-4" onSubmit={submit}>
      <Choice label="Resource" name="resource" items={data.logistics.resources} initial={current?.resourceId} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Choice label="Event" name="event" items={data.events} initial={current?.eventId ?? eventId} />
        <Choice label="Department" name="department" items={data.departments} initial={current?.departmentId} />
        <Field label="Quantity" name="quantity" type="number" min={1} initial={current?.quantity} />
        <Field label="Start date" name="start" type="date" initial={current?.start} />
        <Field label="End date" name="end" type="date" initial={current?.end} />
      </div>
      {error && <p role="alert" className="text-sm text-error-700">{error}</p>}
      <Button type="submit">Save allocation</Button>
    </form>
  </PreviewSheet>
}
