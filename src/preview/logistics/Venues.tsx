import { useState, type FormEvent } from 'react'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { PreviewSheet } from '../departments/DepartmentDialogs'
import { Choice } from '../finance/ui'
import { dateLabel, Empty, eventName, rowStyle, Section } from '../operationsUI'
import { hallInfo, validateBooking, venueReady, type Booking } from './model'
import { Field, formValue, LogisticsEventLink, type LogisticsProps } from './ui'

export default function Venues(props: LogisticsProps) {
  const { data, eventId, update } = props
  const [editing, setEditing] = useState<Booking | 'new' | null>(null)
  const [expanded, setExpanded] = useState(data.logistics.venues[0]?.id ?? '')
  const rows = data.logistics.bookings.filter((row) => !eventId || row.eventId === eventId)
    .sort((a, b) => a.start.localeCompare(b.start))
  return <div className="space-y-5">
    <Section title="Venue profiles">
      {data.logistics.venues.map((venue) => <div key={venue.id} className="border-b border-gray-100 py-3 last:border-0">
        <div className={rowStyle}>
          <div><h3 className="font-medium">{venue.name}</h3><p className="text-sm text-gray-600">{venue.location}</p></div>
          <Button size="sm" variant="secondary" aria-expanded={expanded === venue.id}
            onClick={() => setExpanded(expanded === venue.id ? '' : venue.id)}> {expanded === venue.id ? 'Hide halls' : 'View halls'}</Button>
        </div>
        {expanded === venue.id && <>
          <p className="mb-3 text-sm text-gray-700">{venue.description}</p>
          <ul className="grid gap-3 sm:grid-cols-2">{venue.halls.map((hall) => <li key={hall.id} className="rounded-md bg-gray-50 p-3 text-sm">
            <h4 className="font-semibold">{hall.name}</h4>
            <dl className="mt-2 space-y-2">
              <div><dt className="text-gray-500">Capacity</dt><dd>{hall.capacity} people</dd></div>
              <div><dt className="text-gray-500">Facilities</dt><dd>{hall.facilities.join(' · ')}</dd></div>
              <div><dt className="text-gray-500">Setup requirements</dt><dd>{hall.requirements.join(' · ')}</dd></div>
            </dl>
          </li>)}</ul>
        </>}
      </div>)}
    </Section>
    <Section title="Booking schedule">
      <div className="mb-3 flex justify-end"><Button onClick={() => setEditing('new')}>Book event hall</Button></div>
      {!rows.length && <Empty>No hall bookings in this view.</Empty>}
      <div className="divide-y divide-gray-100">{rows.map((row) => {
        const info = hallInfo(data.logistics, row.hallId)
        if (!info) return null
        const ready = venueReady(data.logistics, row)
        return <article className="space-y-3 py-3" key={row.id}>
          <div className={rowStyle}>
            <div><h3 className="font-semibold">{info.hall.name} · {info.venue.name}</h3>
              <p className="text-sm text-gray-600">{dateLabel(row.start)} – {dateLabel(row.end)} · {row.attendees} attendees</p>
              <LogisticsEventLink data={data} id={row.eventId} /></div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={ready ? 'success' : 'warning'}>{ready ? 'Venue ready' : 'Setup pending'}</Badge>
              <Button variant="secondary" size="sm" onClick={() => setEditing(row)}>Edit booking</Button>
            </div>
          </div>
          <fieldset className="space-y-2">
            <legend className="mb-1 text-sm font-medium text-gray-700">Setup checklist for {eventName(data, row.eventId)}</legend>
            {info.hall.requirements.map((item, index) => <label key={item} className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="accent-primary-600" checked={row.checked.includes(index)}
                onChange={() => update({ type: 'venue-check', id: row.id, check: index })} />{item}
            </label>)}
          </fieldset>
        </article>
      })}</div>
    </Section>
    {editing && <BookingEditor {...props} current={editing === 'new' ? undefined : editing} close={() => setEditing(null)} />}
  </div>
}

function BookingEditor({ data, eventId, update, current, close }: LogisticsProps & { current?: Booking; close: () => void }) {
  const [error, setError] = useState('')
  const halls = data.logistics.venues.flatMap((venue) => venue.halls.map((hall) =>
    ({ id: hall.id, name: venue.name + ' · ' + hall.name + ' (' + hall.capacity + ')' })))
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const hallId = formValue(form, 'hall')
    const selectedEvent = formValue(form, 'event')
    const row: Booking = {
      id: current?.id ?? crypto.randomUUID(), hallId, eventId: selectedEvent, attendees: Number(formValue(form, 'attendees')),
      start: formValue(form, 'start'), end: formValue(form, 'end'),
      checked: current && current.hallId === hallId && current.eventId === selectedEvent ? current.checked : [],
    }
    const error = validateBooking(data, row)
    if (error) setError(error)
    else { update({ type: 'booking', row }); close() }
  }
  return <PreviewSheet title={current ? 'Edit hall booking' : 'Book event hall'} onClose={close}>
    <form className="space-y-4" onSubmit={submit}>
      <Choice label="Hall" name="hall" items={halls} initial={current?.hallId} />
      <Choice label="Event" name="event" items={data.events} initial={current?.eventId ?? eventId} />
      <Field label="Expected attendance" name="attendees" type="number" min={1} initial={current?.attendees} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Booking start date" name="start" type="date" initial={current?.start} />
        <Field label="Booking end date" name="end" type="date" initial={current?.end} />
      </div>
      {error && <p role="alert" className="text-sm text-error-700">{error}</p>}
      <Button type="submit">Save booking</Button>
    </form>
  </PreviewSheet>
}
