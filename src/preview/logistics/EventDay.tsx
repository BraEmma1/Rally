import { useState, type FormEvent } from 'react'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Label, Textarea } from '@/components/ui/Input'
import { PreviewSheet } from '../departments/DepartmentDialogs'
import { Choice, DepartmentLink, options, StaffLink } from '../finance/ui'
import { dateIn } from '../operationsModel'
import { dateLabel, Empty, rowStyle, Section, TaskRows } from '../operationsUI'
import { readiness, severities, type Incident, type SetupStep } from './model'
import { Field, formValue, LogisticsEventLink, scheduleLabel, type LogisticsProps } from './ui'

export default function EventDay(props: LogisticsProps) {
  const { data, eventId, update } = props
  const [editing, setEditing] = useState<SetupStep | 'new' | null>(null)
  const [reporting, setReporting] = useState(false)
  const [resolving, setResolving] = useState<Incident | null>(null)
  const scope = (row: { eventId: string }) => !eventId || row.eventId === eventId
  const steps = data.logistics.setup.filter(scope).sort((a, b) => a.at.localeCompare(b.at))
  const tasks = data.tasks.filter((task) => scope(task) && data.logistics.taskIds.includes(task.id))
  const incidents = data.logistics.incidents.filter(scope)

  return <div className="space-y-5">
    <Section title="Operational readiness">
      <ul className="divide-y divide-gray-100">{data.events.filter((event) => !eventId || event.id === eventId).map((event) => {
        const result = readiness(data, event.id)
        return <li className="space-y-2 py-3 text-sm" key={event.id}>
          <div className="flex flex-wrap justify-between gap-2">
            <LogisticsEventLink data={data} id={event.id} />
            <span>{result.percent}% ready · {result.outstanding} outstanding</span>
          </div>
          <progress className="h-2 w-full accent-primary-600" aria-label={event.name + ' readiness'} value={result.percent} max={100} />
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-gray-600">{result.checks.map((row) =>
            <span key={row.label}>{row.label} {row.done}/{row.total}</span>)}</div>
        </li>
      })}</ul>
    </Section>
    <Section title="Setup schedule and checklist">
      <div className="mb-3 flex justify-end"><Button onClick={() => setEditing('new')}>Add setup checkpoint</Button></div>
      {!steps.length && <Empty>No setup checkpoints in this view.</Empty>}
      <ul className="divide-y divide-gray-100">{steps.map((row) => <li key={row.id} className={rowStyle}>
        <div className="min-w-0 space-y-1 text-sm">
          <label className="flex items-start gap-2 break-words font-medium">
            <input type="checkbox" className="mt-0.5 accent-primary-600" checked={row.done}
              onChange={() => update({ type: 'setup-check', id: row.id })} />{row.title}
          </label>
          <p className="text-gray-600">{scheduleLabel(row.at)} · <StaffLink data={data} id={row.personId} /> · <DepartmentLink data={data} id={row.departmentId} /></p>
          <LogisticsEventLink data={data} id={row.eventId} />
        </div>
        <Button variant="secondary" size="sm" onClick={() => setEditing(row)}>Edit checkpoint</Button>
      </li>)}</ul>
    </Section>
    <Section title="Linked event tasks"><TaskRows data={data} tasks={tasks} empty="No logistics tasks linked in this view." /></Section>
    <Section title="Incident log">
      <div className="mb-3 flex justify-end"><Button onClick={() => setReporting(true)}>Report incident</Button></div>
      {!incidents.length && <Empty>No incidents reported in this view.</Empty>}
      <ul className="divide-y divide-gray-100">{incidents.map((row) => <li key={row.id} className="space-y-2 py-3 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="break-words font-semibold">{row.title}</h3>
          <div className="flex flex-wrap items-center gap-2"><Badge variant={row.severity === 'Urgent' ? 'error' : 'default'}>{row.severity}</Badge>
            <Badge variant={row.resolution ? 'success' : 'warning'}>{row.resolution ? 'Resolved' : 'Open'}</Badge></div>
        </div>
        <p className="whitespace-pre-wrap break-words">{row.notes}</p>
        <p className="text-gray-600"><LogisticsEventLink data={data} id={row.eventId} /> · Assigned to <StaffLink data={data} id={row.personId} /></p>
        <p className="text-gray-600">Reported {dateLabel(row.reportedAt)} by <StaffLink data={data} id={row.reportedBy} /></p>
        {row.resolution ? <p className="whitespace-pre-wrap break-words">Resolved by {row.resolvedBy && <StaffLink data={data} id={row.resolvedBy} />} · {row.resolution}</p>
          : <Button size="sm" variant="secondary" onClick={() => setResolving(row)}>Resolve incident</Button>}
      </li>)}</ul>
    </Section>
    {editing && <SetupEditor {...props} current={editing === 'new' ? undefined : editing} close={() => setEditing(null)} />}
    {reporting && <IncidentEditor {...props} close={() => setReporting(false)} />}
    {resolving && <ResolveIncident incident={resolving} update={update} close={() => setResolving(null)} />}
  </div>
}

function SetupEditor({ data, eventId, update, current, close }: LogisticsProps & { current?: SetupStep; close: () => void }) {
  const [error, setError] = useState('')
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const title = formValue(form, 'title')
    if (!title) { setError('Enter a checkpoint name.'); return }
    update({ type: 'setup', row: {
      id: current?.id ?? crypto.randomUUID(), title, eventId: formValue(form, 'event'), at: formValue(form, 'at'),
      personId: formValue(form, 'staff'), departmentId: formValue(form, 'department'), done: current?.done ?? false,
    } })
    close()
  }
  return <PreviewSheet title={current ? 'Edit setup checkpoint' : 'Add setup checkpoint'} onClose={close}>
    <form className="space-y-4" onSubmit={submit}>
      <Field label="Checkpoint name" name="title" initial={current?.title} />
      <Choice label="Event" name="event" items={data.events} initial={current?.eventId ?? eventId} />
      <Field label="Scheduled time" name="at" type="datetime-local" initial={current?.at} />
      <Choice label="Responsible staff" name="staff" items={data.people} initial={current?.personId} />
      <Choice label="Department" name="department" items={data.departments} initial={current?.departmentId} />
      {error && <p role="alert" className="text-sm text-error-700">{error}</p>}
      <Button type="submit">Save checkpoint</Button>
    </form>
  </PreviewSheet>
}

function IncidentEditor({ data, eventId, update, close }: LogisticsProps & { close: () => void }) {
  const [error, setError] = useState('')
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const title = formValue(form, 'title')
    const notes = formValue(form, 'notes')
    if (!title || !notes) { setError('Enter an incident name and description.'); return }
    update({ type: 'incident', row: {
      id: crypto.randomUUID(), title, notes, eventId: formValue(form, 'event'), severity: formValue(form, 'severity') as Incident['severity'],
      personId: formValue(form, 'staff'), reportedBy: data.personId, reportedAt: dateIn(0),
    } })
    close()
  }
  return <PreviewSheet title="Report incident" onClose={close}>
    <form className="space-y-4" onSubmit={submit}>
      <Field label="Incident name" name="title" />
      <Choice label="Event" name="event" items={data.events} initial={eventId} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Choice label="Severity" name="severity" items={options(severities)} initial="Routine" />
        <Choice label="Assigned staff" name="staff" items={data.people} initial={data.personId} />
      </div>
      <div><Label htmlFor="incident-notes">What happened?</Label><Textarea id="incident-notes" name="notes" required rows={3} /></div>
      {error && <p role="alert" className="text-sm text-error-700">{error}</p>}
      <Button type="submit">Save incident</Button>
    </form>
  </PreviewSheet>
}

function ResolveIncident({ incident, update, close }: { incident: Incident; update: LogisticsProps['update']; close: () => void }) {
  const [notes, setNotes] = useState('')
  return <PreviewSheet title="Resolve incident" onClose={close}>
    <form className="space-y-4" onSubmit={(event) => {
      event.preventDefault()
      if (!notes.trim()) return
      update({ type: 'resolve', id: incident.id, resolution: notes })
      close()
    }}>
      <p className="text-sm">{incident.title}</p>
      <div><Label htmlFor="incident-resolution">Resolution notes</Label><Textarea id="incident-resolution" rows={3}
        required value={notes} onChange={(event) => setNotes(event.target.value)} data-preview-focus /></div>
      <Button type="submit" disabled={!notes.trim()}>Mark resolved</Button>
    </form>
  </PreviewSheet>
}
