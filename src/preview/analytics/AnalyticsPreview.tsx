import { useParams, useSearchParams } from 'react-router-dom'
import { Button } from '@/components/ui/Button'
import { Input, Label, Select } from '@/components/ui/Input'
import { PageHeader } from '@/components/ui/PageHeader'
import { LoadingState } from '@/components/ui/States'
import { useDepartmentPreview } from '../departments/DepartmentScope'
import type { Workspace } from '../operationsModel'
import { linkStyle, toggleStyle } from '../operationsUI'
import { PreviewLink } from '../previewRouting'
import { analytics, dateScopeNote, historyNote, sourceNote } from './model'
import { analyticsPath, Attendees, Events, Executive, Financial, Operational, Partnerships } from './Views'
import Reports from './Reports'

const sections = [
  { id: '', label: 'Executive Overview', Page: Executive },
  { id: 'events', label: 'Event Analytics', Page: Events },
  { id: 'attendees', label: 'Attendee Analytics', Page: Attendees },
  { id: 'financial', label: 'Financial Analytics', Page: Financial },
  { id: 'operational', label: 'Operational Analytics', Page: Operational },
  { id: 'partnerships', label: 'Partnership Analytics', Page: Partnerships },
  { id: 'reports', label: 'Reports', Page: Reports },
]

function Sources() {
  return <div className="space-y-1 rounded-lg border border-gray-200 bg-white px-4 py-3 text-sm text-gray-600">
    <p><strong className="text-rally-navy">Derived metrics.</strong> {sourceNote.replace('Derived from Demo Mode. ', '')}</p>
    <p><strong className="text-rally-navy">Simulated history.</strong> {historyNote.replace('Simulated history. ', '')}</p>
  </div>
}

function readDate(value: string | null) {
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) ? value : ''
}

export default function AnalyticsPreview() {
  const { analyticsSection } = useParams()
  const [params, setParams] = useSearchParams()
  const context = useDepartmentPreview()
  if (!context || context.state.status === 'loading') return <LoadingState />
  if (context.state.status === 'error') return <div role="alert" className="space-y-3">
    <p>Could not load the sample workspace.</p><Button onClick={context.retry}>Retry</Button>
  </div>
  const { data } = context.state
  const section = sections.find((item) => item.id === analyticsSection) ?? sections[0]
  const Page = section.Page
  const eventId = data.events.find((event) => event.id === params.get('event'))?.id ?? ''
  const from = readDate(params.get('from'))
  const to = readDate(params.get('to'))
  const filters = { eventId, from, to }
  const resetDisabled = !eventId && !from && !to
  const valid = !from || !to || from <= to
  const dateParams = new URLSearchParams()
  if (from) dateParams.set('from', from)
  if (to) dateParams.set('to', to)
  function filter(key: string, value: string) {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    setParams(next, { replace: key !== 'event' })
  }
  return <div className="space-y-5">
    <PageHeader title={section.label} description="Organizer performance and management reports." />
    <nav aria-label="Analytics sections" className="flex flex-wrap gap-1 border-b border-gray-200 pb-2">
      {sections.map((item) => <PreviewLink key={item.id} to={analyticsPath(item.id, eventId, dateParams)}
        className={toggleStyle(item.id === section.id)} aria-current={item.id === section.id ? 'page' : undefined}>{item.label}</PreviewLink>)}
    </nav>
    <div className="grid items-end gap-3 sm:grid-cols-4">
      <div><Label htmlFor="analytics-event">Analytics event</Label>
        <Select id="analytics-event" value={eventId} onChange={(event) => filter('event', event.target.value)}>
          <option value="">All events</option>{data.events.map((event) => <option key={event.id} value={event.id}>{event.name}</option>)}
        </Select></div>
      <div><Label htmlFor="analytics-from">From date</Label><Input id="analytics-from" type="date" value={from} onChange={(event) => filter('from', event.target.value)} /></div>
      <div><Label htmlFor="analytics-to">To date</Label><Input id="analytics-to" type="date" value={to} onChange={(event) => filter('to', event.target.value)} /></div>
      <Button variant="secondary" disabled={resetDisabled} onClick={() => setParams({})}>Clear filters</Button>
    </div>
    <p className="text-sm text-gray-600">{dateScopeNote}</p>
    <Sources />
    {valid ? <Page data={data} eventId={eventId} result={analytics(data, filters)} filters={filters} /> :
      <p role="alert" className="text-sm text-error-700">Choose a To date on or after the From date.</p>}
  </div>
}

export function EventAnalytics({ data, eventId }: { data: Workspace; eventId: string }) {
  return <div className="space-y-5">
    <Sources />
    <Events data={data} eventId={eventId} result={analytics(data, { eventId, from: '', to: '' })} />
    <div className="flex flex-wrap gap-4 text-sm">
      <PreviewLink to={analyticsPath('events', eventId)} className={linkStyle}>Open filtered event analytics</PreviewLink>
      <PreviewLink to={analyticsPath('reports', eventId)} className={linkStyle}>Open event reports</PreviewLink>
    </div>
  </div>
}
