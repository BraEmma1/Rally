import { useId } from 'react'
import { Input, Label } from '@/components/ui/Input'
import { PreviewLink } from '../previewRouting'
import { eventName, eventPath, linkStyle } from '../operationsUI'
import type { Workspace } from '../operationsModel'
import type { LogisticsAction } from './model'

export interface LogisticsProps {
  data: Workspace
  eventId: string
  update: (action: LogisticsAction) => void
}

export function logisticsPath(section = '', eventId = '') {
  return '/organizer/logistics' + (section ? '/' + section : '') + (eventId ? '?event=' + encodeURIComponent(eventId) : '')
}

export function LogisticsEventLink({ data, id }: { data: Workspace; id: string }) {
  return <PreviewLink to={eventPath(id) + '?tab=logistics'} className={linkStyle}>{eventName(data, id)}</PreviewLink>
}

export function Field({ label, name, initial, type = 'text', min, required = true }: {
  label: string
  name: string
  initial?: string | number
  type?: string
  min?: number
  required?: boolean
}) {
  const id = useId()
  return <div><Label htmlFor={id}>{label}</Label>
    <Input id={id} name={name} type={type} min={min} defaultValue={initial} required={required} />
  </div>
}

export function formValue(form: FormData, name: string) {
  return String(form.get(name) ?? '').trim()
}

export function scheduleLabel(value: string) {
  const [date, time] = value.split('T')
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(date + 'T00:00:00Z')) +
    (time ? ' · ' + time : '')
}
