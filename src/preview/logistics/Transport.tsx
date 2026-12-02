import { useState, type FormEvent } from 'react'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Select } from '@/components/ui/Input'
import { PreviewSheet } from '../departments/DepartmentDialogs'
import { Choice, FinanceTable, options, StaffLink } from '../finance/ui'
import { Empty, rowStyle, Section } from '../operationsUI'
import { transportStatuses, validateTransport, type Transport } from './model'
import { Field, formValue, LogisticsEventLink, scheduleLabel, type LogisticsProps } from './ui'

export default function TransportManagement(props: LogisticsProps) {
  const { data, eventId, update } = props
  const [editing, setEditing] = useState<Transport | 'new' | null>(null)
  const [status, setStatus] = useState('')
  const rows = data.logistics.transport.filter((row) => (!eventId || row.eventId === eventId) && (!status || row.status === status))
    .sort((a, b) => a.start.localeCompare(b.start))
  return <div className="space-y-5">
    <div className={rowStyle}>
      <Select className="max-w-xs" aria-label="Transport status filter" value={status} onChange={(event) => setStatus(event.target.value)}>
        <option value="">All transport statuses</option>{transportStatuses.map((item) => <option key={item}>{item}</option>)}
      </Select>
      <Button onClick={() => setEditing('new')}>Schedule transport</Button>
    </div>
    <Section title="Transport schedule">
      {rows.length ? <FinanceTable label="Transport schedule" headers={['Trip', 'Event', 'Vehicle and driver', 'Route', 'Pickup and arrival', 'Status', 'Actions']}
        rows={rows.map((row) => {
          const next = transportStatuses[transportStatuses.indexOf(row.status) + 1]
          return { id: row.id, cells: [
            row.title, <LogisticsEventLink data={data} id={row.eventId} />,
            <div className="min-w-32"><p>{row.vehicle}</p><StaffLink data={data} id={row.driverId} /></div>,
            <div className="min-w-32"><p>{row.pickup}</p><p className="text-gray-500">To {row.destination}</p></div>,
            <div className="min-w-28"><p>{scheduleLabel(row.start)}</p><p>{scheduleLabel(row.end)}</p></div>,
            <Badge variant={row.status === 'Arrived' ? 'success' : 'primary'}>{row.status}</Badge>,
            <div className="flex min-w-28 flex-col items-start gap-2">
              {next && <Button size="sm" onClick={() => update({ type: 'transport-status', id: row.id, status: next })}>
                {next === 'In transit' ? 'Start trip' : 'Confirm arrival'}
              </Button>}
              {row.status === 'Scheduled' && <Button size="sm" variant="secondary" onClick={() => setEditing(row)}>Edit transport</Button>}
            </div>,
          ] }
        })} /> : <Empty>No trips match this view.</Empty>}
    </Section>
    {editing && <TransportEditor {...props} current={editing === 'new' ? undefined : editing} close={() => setEditing(null)} />}
  </div>
}

function TransportEditor({ data, eventId, update, current, close }: LogisticsProps & { current?: Transport; close: () => void }) {
  const [error, setError] = useState('')
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const value = (name: string) => formValue(form, name)
    const row: Transport = {
      id: current?.id ?? crypto.randomUUID(), title: value('title'), eventId: value('event'), vehicle: value('vehicle'),
      driverId: value('driver'), pickup: value('pickup'), destination: value('destination'), start: value('start'),
      end: value('end'), status: current?.status ?? 'Scheduled',
    }
    const error = validateTransport(data, row)
    if (error) setError(error)
    else { update({ type: 'transport', row }); close() }
  }
  return <PreviewSheet title={current ? 'Edit transport' : 'Schedule transport'} onClose={close}>
    <form className="space-y-4" onSubmit={submit}>
      <Field label="Trip name" name="title" initial={current?.title} />
      <Choice label="Event" name="event" items={data.events} initial={current?.eventId ?? eventId} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Choice label="Vehicle" name="vehicle" items={options(data.logistics.vehicles)} initial={current?.vehicle} />
        <Choice label="Driver" name="driver" items={data.people} initial={current?.driverId} />
        <Field label="Pickup location" name="pickup" initial={current?.pickup} />
        <Field label="Destination" name="destination" initial={current?.destination} />
        <Field label="Pickup time" name="start" type="datetime-local" initial={current?.start} />
        <Field label="Expected arrival" name="end" type="datetime-local" initial={current?.end} />
      </div>
      {error && <p role="alert" className="text-sm text-error-700">{error}</p>}
      <Button type="submit">Save transport</Button>
    </form>
  </PreviewSheet>
}
