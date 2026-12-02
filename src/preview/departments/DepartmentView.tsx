import { useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'

import { Archive, ArrowLeft, ChevronRight, Layers3, Pencil, Plus, RotateCcw, Search, Users } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Input, Label, Select } from '@/components/ui/Input'
import { EmptyState, ErrorState } from '@/components/ui/States'

import { cn } from '@/lib/utils'
import { DepartmentConfirm, DepartmentForm, DepartmentPicker, LeadForm, PreviewSheet } from './DepartmentDialogs'

import {
  departmentTotals, visibleDepartments, type Department, type DepartmentChange,
  type DepartmentFilter, type DepartmentWorkspace, type PreviewEvent,
} from './model'

const panel = 'rounded-lg border border-gray-200 bg-white'
const linkStyle = 'inline-flex min-h-11 items-center gap-1 rounded text-sm font-medium text-primary-700 hover:text-primary-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-600'
const dateFormat = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' })

function eventDate(event: PreviewEvent) {
  return event.date ? dateFormat.format(new Date(event.date + 'T00:00:00Z')) : 'Date not set'
}

function Status({ archived }: { archived: boolean }) {
  return <Badge variant={archived ? 'default' : 'success'}>{archived ? 'Archived' : 'Active'}</Badge>
}

function DepartmentLink({ department, links }: { department: Department; links: DepartmentLinks }) {
  return <Link className={linkStyle} to={links.department(department.id)}
    aria-label={'View ' + department.name}>View details <ChevronRight className="h-4 w-4" aria-hidden="true" /></Link>
}

type Change = (change: DepartmentChange) => void | Promise<void>

export interface DepartmentLinks {
  department: (id?: string) => string
  member?: (id: string) => string
  event?: (id: string) => string
}

interface ViewOptions {
  data: DepartmentWorkspace
  change: Change
  links: DepartmentLinks
  manages: boolean
  createId: () => string
}

function useDepartmentMutation(change: Change) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef(false)
  async function run(action: DepartmentChange, onSuccess: () => void) {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      await change(action)
      onSuccess()
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not save the department change.')
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  return { busy, error, run, clear: () => setError('') }
}

function DepartmentDirectory({ data, change, links, manages, createId }: ViewOptions) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<DepartmentFilter>('all')
  const [creating, setCreating] = useState(false)
  const [notice, setNotice] = useState('')
  const mutation = useDepartmentMutation(change)
  const rows = visibleDepartments(data.departments, query, filter)
  const totals = departmentTotals(data.departments)
  const leadName = (department: Department) => !manages ? 'Restricted' : data.people.find((person) => person.id === department.lead?.personId)?.name ?? 'Unassigned'
  const metrics = [
    { label: 'Total departments', value: totals.total },
    { label: 'Active departments', value: totals.active },
    { label: 'Unique assigned members', value: manages ? totals.members : '—' },
  ]

  return (
    <>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 id="department-heading" tabIndex={-1} className="text-xl font-bold text-gray-900">Departments</h1>
          <p className="mt-1 text-sm text-gray-600">Organize your team and assign departments to events.</p>
        </div>
        {manages && <Button size="lg" className="self-start sm:shrink-0" onClick={() => { mutation.clear(); setCreating(true) }}>
          <Plus className="h-4 w-4" aria-hidden="true" /> New department
        </Button>}
      </div>

      <dl aria-label="Department summary" className={cn(panel, 'grid grid-cols-3 divide-x divide-gray-200')}>
        {metrics.map((metric) => <div key={metric.label} className="min-w-0 px-2.5 py-3 sm:p-4">
          <dt className="text-xs font-medium leading-4 text-gray-600 sm:text-sm">{metric.label}</dt>
          <dd className="mt-1 text-xl font-semibold tabular-nums text-gray-900 sm:text-2xl">{metric.value}</dd>
        </div>)}
      </dl>
      {notice && <p role="status" className="rounded-md border border-accent-200 bg-accent-50 p-3 text-sm text-accent-700">{notice}</p>}

      {!data.departments.length ? (
        <div className={cn(panel, 'px-4')}>
          <EmptyState icon={<Layers3 className="h-8 w-8" aria-hidden="true" />} title="No departments yet"
            description={manages ? "Create a department when you need to coordinate responsibilities across your organization." : "No departments are linked to the events you manage."}
            action={manages && <Button size="lg" onClick={() => { mutation.clear(); setCreating(true) }}>Create a department</Button>} />
        </div>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_10rem]">
            <div className="min-w-0">
              <Label htmlFor="department-search">Search departments</Label>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-gray-400" aria-hidden="true" />
                <Input id="department-search" className="min-h-11 pl-9" type="search" value={query}
                  placeholder="Search by name or description" onChange={(event) => setQuery(event.target.value)} />
              </div>
            </div>
            <div>
              <Label htmlFor="department-filter">Status</Label>
              <Select id="department-filter" className="min-h-11" value={filter}
                onChange={(event) => setFilter(event.target.value as DepartmentFilter)}>
                <option value="all">All statuses</option>
                <option value="active">Active</option>
                <option value="archived">Archived</option>
              </Select>
            </div>
          </div>
          {rows.length === 0 ? (
            <div className={cn(panel, 'px-4')}>
              <EmptyState title="No departments match your filters" description="Try another search or change the status filter."
                action={<Button variant="secondary" size="lg" onClick={() => { setQuery(''); setFilter('all') }}>Clear filters</Button>} />
            </div>
          ) : (
            <>
              <div className={cn(panel, 'hidden overflow-hidden xl:block')}>
                <table aria-label="Departments" className="w-full table-fixed text-left text-sm">
                  <thead className="border-b border-gray-200 bg-gray-50 text-xs text-gray-600">
                    <tr>
                      <th scope="col" className="w-[35%] px-4 py-3 font-semibold">Department</th>
                      <th scope="col" className="w-[18%] px-3 py-3 font-semibold">Lead</th>
                      <th scope="col" className="w-[9%] px-2 py-3 text-center font-semibold">Members</th>
                      <th scope="col" className="w-[8%] px-2 py-3 text-center font-semibold">Events</th>
                      <th scope="col" className="w-[13%] px-3 py-3 font-semibold">Status</th>
                      <th scope="col" className="w-[17%] px-3 py-3"><span className="sr-only">Details</span></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {rows.map((department) => <tr key={department.id} className="align-middle hover:bg-gray-50/60">
                      <td className="break-words px-4 py-4">
                        <p className="font-semibold text-gray-900">{department.name}</p>
                        {department.description && <p className="mt-0.5 text-xs leading-5 text-gray-600">{department.description}</p>}
                      </td>
                      <td className="break-words px-3 py-4 text-gray-700">{leadName(department)}</td>
                      <td className="px-2 py-4 text-center tabular-nums">{manages ? department.members.length : '—'}</td>
                      <td className="px-2 py-4 text-center tabular-nums">{department.events.length}</td>
                      <td className="px-3 py-4"><Status archived={department.status === 'archived'} /></td>
                      <td className="px-3 py-4"><DepartmentLink department={department} links={links} /></td>
                    </tr>)}
                  </tbody>
                </table>
              </div>
              <ul aria-label="Departments" className={cn(panel, 'divide-y divide-gray-100 xl:hidden')}>
                {rows.map((department) => <li key={department.id} className="min-w-0 px-4 py-3">
                  <div className="flex items-start justify-between gap-2">
                    <h2 className="min-w-0 break-words text-sm font-semibold text-gray-900">{department.name}</h2>
                    <Status archived={department.status === 'archived'} />
                  </div>
                  {department.description && <p className="mt-1 break-words text-sm text-gray-600">{department.description}</p>}
                  <dl className="mt-3 grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)] gap-2 text-xs">
                    <div className="min-w-0"><dt className="text-gray-500">Lead</dt><dd className="mt-0.5 break-words font-medium">{leadName(department)}</dd></div>
                    <div><dt className="text-gray-500">Members</dt><dd className="mt-0.5 font-medium">{manages ? department.members.length : '—'}</dd></div>
                    <div><dt className="text-gray-500">Events</dt><dd className="mt-0.5 font-medium">{department.events.length}</dd></div>
                  </dl>
                  <DepartmentLink department={department} links={links} />
                </li>)}
              </ul>
            </>
          )}
        </>
      )}
      {creating && <DepartmentForm departments={data.departments} busy={mutation.busy} saveError={mutation.error}
        onClose={() => { if (!mutation.busy) setCreating(false) }} onSave={(fields) => {
          const id = createId()
          void mutation.run({ type: 'save', id, fields, create: true }, () => {
            setCreating(false)
            setQuery('')
            setFilter('all')
            setNotice('Department created.')
          })
        }} />}
    </>
  )
}

const tabs = ['Overview', 'Members', 'Events'] as const
type DetailTab = typeof tabs[number]
type DetailDialog = 'edit' | 'members' | 'events' | 'lead'
interface Confirmation {
  title: string
  text: string
  label: string
  action: DepartmentChange
  notice: string
  danger?: boolean
}

function DepartmentDetails({ data, department, change, links, manages }: ViewOptions & {
  department: Department
}) {
  const [params, setParams] = useSearchParams()
  const mutation = useDepartmentMutation(change)
  const [responsibilityEditor, setResponsibilityEditor] = useState<{ personId: string; text: string } | null>(null)
  const tab = tabs.find((candidate) => candidate.toLowerCase() === params.get('tab')) ?? 'Overview'
  const [dialog, setDialog] = useState<DetailDialog | null>(null)
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null)
  const [notice, setNotice] = useState('')
  const editable = manages && department.status === 'active'
  const archived = department.status === 'archived'
  const members = department.members.flatMap((member) => {
    const person = data.people.find((row) => row.id === member.personId)
    return person ? [{ person, responsibility: member.responsibility }] : []
  })
  const events = data.events.filter((event) => department.events.some((assignment) => assignment.eventId === event.id))
  const lead = members.find(({ person }) => person.id === department.lead?.personId)?.person

  function chooseTab(next: DetailTab) {
    setParams(next === 'Overview' ? {} : { tab: next.toLowerCase() }, { replace: true })
  }

  function tabKeys(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next: number
    switch (event.key) {
      case 'ArrowRight': next = (index + 1) % tabs.length; break
      case 'ArrowLeft': next = (index - 1 + tabs.length) % tabs.length; break
      case 'Home': next = 0; break
      case 'End': next = tabs.length - 1; break
      default: return
    }
    event.preventDefault()
    chooseTab(tabs[next])
    document.getElementById('department-tab-' + tabs[next])?.focus()
  }

  function apply(action: DepartmentChange, message: string) {
    void mutation.run(action, () => {
      setDialog(null)
      setConfirmation(null)
      setResponsibilityEditor(null)
      setNotice(message)
    })
  }
  function changeStatus() {
    mutation.clear()
    const action: DepartmentChange = { type: 'status', id: department.id, status: archived ? 'active' : 'archived' }
    if (archived) apply(action, 'Department restored.')
    else setConfirmation({
      title: 'Archive department?', label: 'Archive department', action,
      text: 'Members, the lead and event assignments will be kept. Restore the department before making further changes.',
      notice: 'Department archived.',
    })
  }

  return (
    <>
      <Link to={links.department()} className={cn(linkStyle, 'self-start')}><ArrowLeft className="h-4 w-4" aria-hidden="true" /> Departments</Link>
      <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 id="department-heading" tabIndex={-1} className="min-w-0 break-words text-xl font-bold text-gray-900">{department.name}</h1>
            <Status archived={archived} />
          </div>
          {department.description && <p className="mt-1 break-words text-sm text-gray-600">{department.description}</p>}
        </div>
        <div className="flex flex-wrap gap-2 sm:shrink-0">
          {editable && <Button size="lg" className="px-3" variant="secondary" onClick={() => { mutation.clear(); setDialog('edit') }}>
            <Pencil className="h-4 w-4" aria-hidden="true" /> Edit department
          </Button>}
          {manages && <Button size="lg" className="px-3" variant="secondary" disabled={mutation.busy} onClick={changeStatus}>
            {archived ? <RotateCcw className="h-4 w-4" aria-hidden="true" /> : <Archive className="h-4 w-4" aria-hidden="true" />}
            {archived ? 'Restore' : 'Archive'}
          </Button>}
        </div>
      </div>

      {archived && <p className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2.5 text-sm text-gray-700">
        This department is archived. Its members, lead, and event assignments are preserved.
      </p>}
      {notice && <p role="status" className="rounded-md border border-accent-200 bg-accent-50 p-3 text-sm text-accent-700">{notice}</p>}

      <div>
        <div role="tablist" aria-label="Department detail" className="flex gap-1 border-b border-gray-200 sm:gap-4">
          {tabs.map((name, index) => <button key={name} type="button" role="tab" id={'department-tab-' + name}
            aria-controls="department-tab-panel" aria-selected={tab === name} tabIndex={tab === name ? 0 : -1}
            className={cn('min-h-11 border-b-2 px-2 text-sm font-medium outline-offset-[-2px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-600 sm:px-3',
              tab === name ? 'border-primary-600 text-primary-700' : 'border-transparent text-gray-600 hover:text-gray-900')}
            onClick={() => chooseTab(name)} onKeyDown={(event) => tabKeys(event, index)}>{name}</button>)}
        </div>

        <div role="tabpanel" id="department-tab-panel" aria-labelledby={'department-tab-' + tab} tabIndex={0}
          className="mt-4 min-w-0 rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-600">
          {tab === 'Overview' && <div className={cn(panel, 'divide-y divide-gray-100')}>
            <section className="p-4 sm:p-5">
              <h2 className="text-sm font-semibold text-gray-900">Department summary</h2>
              <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-sm sm:grid-cols-[2fr_1fr_1fr]">
                <div className="col-span-2 min-w-0 sm:col-span-1">
                  <dt className="text-gray-500">Department lead</dt><dd className="mt-1 break-words font-medium">{manages ? lead?.name ?? 'Unassigned' : 'Restricted'}</dd>
                </div>
                <div><dt className="text-gray-500">Members</dt><dd className="mt-1 font-medium">{manages ? members.length : '—'}</dd></div>
                <div><dt className="text-gray-500">Assigned events</dt><dd className="mt-1 font-medium">{events.length}</dd></div>
              </dl>
            </section>
            <section className="p-4 sm:p-5">
              <h2 className="text-sm font-semibold text-gray-900">Responsibilities</h2>
              <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-gray-700">{department.responsibilities || 'No responsibilities recorded.'}</p>
            </section>
          </div>}

          {tab === 'Members' && !manages && <p className="text-sm text-gray-600">Only organization owners and administrators can view this department’s roster.</p>}
          {tab === 'Members' && manages && <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div><h2 className="text-sm font-semibold">Department members</h2><p className="mt-0.5 text-sm text-gray-600">{members.length} assigned</p></div>
              {editable && <div className="flex flex-wrap gap-2">
                <Button size="lg" className="px-3" variant="secondary" disabled={!members.length} onClick={() => { mutation.clear(); setDialog('lead') }}>Manage lead</Button>
                <Button size="lg" className="px-3" onClick={() => { mutation.clear(); setDialog('members') }}><Plus className="h-4 w-4" aria-hidden="true" /> Add members</Button>
              </div>}
            </div>
            <div className={panel}>
              {members.length === 0 ? <div className="px-4">
                <EmptyState icon={<Users className="h-8 w-8" aria-hidden="true" />} title="No members assigned"
                  description="Add organization members to start assigning departmental responsibilities." />
              </div> : <ul aria-label="Department members" className="divide-y divide-gray-100">
                {members.map(({ person, responsibility }) => <li key={person.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-3">
                  <div className="min-w-0 flex-1 basis-44">
                    <div className="flex flex-wrap items-center gap-2">
                      {links.member ? <Link className={cn(linkStyle, 'min-w-0 break-words')} to={links.member(person.id)}>{person.name}</Link> :
                        <p className="min-w-0 break-words text-sm font-semibold">{person.name}</p>}
                      {lead?.id === person.id && <Badge variant="primary">Lead</Badge>}
                    </div>
                    <p className="mt-0.5 break-words text-xs text-gray-600">{person.role} · {responsibility || 'No departmental responsibility recorded'}</p>
                  </div>
                  {editable && <Button size="sm" variant="secondary" aria-label={'Edit responsibility for ' + person.name}
                    onClick={() => { mutation.clear(); setResponsibilityEditor({ personId: person.id, text: responsibility }) }}>Edit responsibility</Button>}
                  {editable && <Button size="lg" className="px-3" variant="ghost" aria-label={'Remove ' + person.name}
                    onClick={() => { mutation.clear(); setConfirmation({
                      title: 'Remove department member?', label: 'Remove member',
                      text: person.name + ' will remain in the organization and keep their individual event assignments.' +
                        (lead?.id === person.id ? ' The department lead position will become unassigned.' : ''),
                      action: { type: 'remove-member', id: department.id, personId: person.id },
                      notice: lead?.id === person.id ? 'Member removed. The department lead is now unassigned.' : 'Department member removed.',
                    }) }}>Remove</Button>}
                </li>)}
              </ul>}
            </div>
          </div>}

          {tab === 'Events' && <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div><h2 className="text-sm font-semibold">Assigned events</h2><p className="mt-0.5 text-sm text-gray-600">{events.length} assigned</p></div>
              {editable && <Button size="lg" className="px-3" onClick={() => { mutation.clear(); setDialog('events') }}><Plus className="h-4 w-4" aria-hidden="true" /> Assign events</Button>}
            </div>
            <div className={panel}>
              {events.length === 0 ? <div className="px-4">
                <EmptyState title="No events assigned" description="Assign the department to the events it will support." />
              </div> : <ul aria-label="Department events" className="divide-y divide-gray-100">
                {events.map((event) => <li key={event.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                  <div className="min-w-0 flex-1 basis-48">
                    {links.event ? <Link className={cn(linkStyle, 'break-words')} to={links.event(event.id)}>{event.name}</Link> :
                      <p className="break-words text-sm font-semibold">{event.name}</p>}
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-gray-600">
                      <time dateTime={event.date}>{eventDate(event)}</time>
                      <Badge variant={event.status === 'Live' ? 'success' : 'default'}>{event.status}</Badge>
                      <Badge variant="primary">Assigned</Badge>
                    </div>
                  </div>
                  {editable && <Button size="lg" className="px-3" variant="ghost" aria-label={'Remove assignment for ' + event.name}
                    onClick={() => { mutation.clear(); setConfirmation({
                      title: 'Remove event assignment?', label: 'Remove assignment',
                      text: 'The department will no longer be assigned to ' + event.name + '. The event and individual event-team assignments will be kept.',
                      action: { type: 'remove-event', id: department.id, eventId: event.id }, notice: 'Event assignment removed.',
                    }) }}>Remove</Button>}
                </li>)}
              </ul>}
            </div>
          </div>}
        </div>
      </div>

      {mutation.error && !dialog && !confirmation && !responsibilityEditor && <p role="alert" className="text-sm text-error-700">{mutation.error}</p>}
      {responsibilityEditor && <ResponsibilityForm initial={responsibilityEditor.text} busy={mutation.busy} error={mutation.error}
        onClose={() => { if (!mutation.busy) setResponsibilityEditor(null) }}
        onSave={(text) => apply({ type: 'responsibility', id: department.id, personId: responsibilityEditor.personId, responsibility: text }, 'Responsibility updated.')} />}
      {dialog === 'edit' && <DepartmentForm department={department} departments={data.departments} busy={mutation.busy} saveError={mutation.error} onClose={() => { if (!mutation.busy) setDialog(null) }}
        onSave={(fields) => apply({ type: 'save', id: department.id, fields }, 'Department updated.')} />}
      {dialog === 'members' && <DepartmentPicker kind="members" busy={mutation.busy} saveError={mutation.error} onClose={() => { if (!mutation.busy) setDialog(null) }}
        options={data.people.filter((person) => !members.some((item) => item.person.id === person.id))
          .map((person) => ({ ...person, description: person.role }))}
        onSave={(personIds, responsibility) => apply({ type: 'add-members', id: department.id, personIds, responsibility }, 'Department members added.')} />}
      {dialog === 'events' && <DepartmentPicker kind="events" busy={mutation.busy} saveError={mutation.error} onClose={() => { if (!mutation.busy) setDialog(null) }}
        options={data.events.filter((event) => event.status !== 'Archived' && !events.some((item) => item.id === event.id))
          .map((event) => ({ ...event, description: eventDate(event) + ' · ' + event.status }))}
        onSave={(eventIds) => apply({ type: 'add-events', id: department.id, eventIds }, 'Events assigned.')} />}
      {dialog === 'lead' && <LeadForm people={members.map((member) => member.person)} lead={lead} busy={mutation.busy} saveError={mutation.error} onClose={() => { if (!mutation.busy) setDialog(null) }}
        onSave={(personId) => apply({ type: 'lead', id: department.id, personId }, personId ? 'Department lead updated.' : 'Department lead unassigned.')} />}
      {confirmation && <DepartmentConfirm title={confirmation.title} text={confirmation.text} action={confirmation.label}
        danger={confirmation.danger} busy={mutation.busy} saveError={mutation.error} onClose={() => { if (!mutation.busy) setConfirmation(null) }}
        onConfirm={() => apply(confirmation.action, confirmation.notice)} />}
    </>
  )
}

function ResponsibilityForm({ initial, busy, error, onClose, onSave }: {
  initial: string; busy: boolean; error: string; onClose: () => void; onSave: (text: string) => void
}) {
  const [text, setText] = useState(initial)
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!busy) onSave(text)
  }
  return <PreviewSheet title="Edit individual responsibility" onClose={onClose}>
    <form onSubmit={submit} className="space-y-3">
      <Label htmlFor="individual-responsibility">Responsibility</Label>
      <Input id="individual-responsibility" data-preview-focus maxLength={160} value={text} onChange={(event) => setText(event.target.value)} />
      {error && <p role="alert" className="text-sm text-error-700">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button type="submit" disabled={busy}>Save responsibility</Button>
      </div>
    </form>
  </PreviewSheet>
}

export function DepartmentContent({ departmentId, ...props }: ViewOptions & { departmentId?: string }) {
  if (!departmentId) return <DepartmentDirectory {...props} />
  const department = props.data.departments.find((item) => item.id === departmentId)
  return department ? <DepartmentDetails key={department.id} department={department} {...props} /> : (
    <>
      <Link to={props.links.department()} className={cn(linkStyle, 'self-start')}><ArrowLeft className="h-4 w-4" aria-hidden="true" /> Departments</Link>
      <ErrorState message={props.manages ? 'This department is unavailable in the current workspace.' : 'You do not have access to this department.'} />
    </>
  )
}
