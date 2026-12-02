import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Input, Label, Select } from '@/components/ui/Input'
import { ErrorState, LoadingState } from '@/components/ui/States'
import { ConfirmDialog } from '@/components/organizer/SheetDialog'
import { departmentsPath } from '@/lib/departmentPreview'
import { loadDepartmentRecords, writeDepartment } from '@/lib/departments'
import type { OrganizerEvent, OrganizationMember, OrgRole } from '@/lib/supabase'
import type { Department, DepartmentChange } from '@/preview/departments/model'

type State = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; departments: Department[] }

export function StaffDepartments({ organizationId, role, member, events, eventsError }: {
  organizationId: string
  role: OrgRole
  member: OrganizationMember
  events: OrganizerEvent[]
  eventsError: string | null
}) {
  const [state, setState] = useState<State>({ status: 'loading' })
  const [selected, setSelected] = useState('')
  const [responsibility, setResponsibility] = useState('')
  const [editing, setEditing] = useState<{ id: string; responsibility: string } | null>(null)
  const [removing, setRemoving] = useState<Department | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const sequence = useRef(0)
  const writing = useRef(false)
  const field = useId()
  const personId = member.user_id

  const load = useCallback(async () => {
    const version = ++sequence.current
    try {
      const departments = await loadDepartmentRecords(organizationId, role, personId)
      if (version === sequence.current) setState({ status: 'ready', departments })
    } catch (error) {
      if (version === sequence.current) setState({ status: 'error', message: error instanceof Error ? error.message : 'Could not load department memberships.' })
    }
  }, [organizationId, role, personId])

  useEffect(() => {
    void load()
    return () => { sequence.current++ }
  }, [load])

  async function save(action: DepartmentChange, message: string) {
    if (writing.current) return
    writing.current = true
    setBusy(true)
    setError('')
    setNotice('')
    const version = sequence.current
    try {
      await writeDepartment(organizationId, action)
      if (version !== sequence.current) return
      setRemoving(null)
      setSelected('')
      setResponsibility('')
      setEditing(null)
      await load()
      setNotice(message)
    } catch (error) {
      if (version === sequence.current) setError(error instanceof Error ? error.message : 'Could not save department membership.')
    } finally {
      writing.current = false
      setBusy(false)
    }
  }

  const departments = state.status === 'ready' ? state.departments : []
  const assigned = departments.filter((row) => row.members.some((membership) => membership.personId === personId))
  const available = departments.filter((row) => row.status === 'active' && !row.members.length)
  const eventNames = new Map(events.map((event) => [event.id, event.name]))

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!available.some((row) => row.id === selected)) return
    void save({ type: 'add-members', id: selected, personIds: [personId], responsibility }, 'Department membership added.')
  }

  return <section aria-labelledby={field + '-heading'} className="space-y-3 border-t border-gray-200 pt-4">
    <h3 id={field + '-heading'} className="text-sm font-semibold text-gray-900">Departments</h3>
    <p className="text-xs text-gray-600">Department event assignments describe the department’s work. Individual event access is managed separately.</p>
    {state.status === 'loading' && <LoadingState message="Loading department memberships…" />}
    {state.status === 'error' && <ErrorState message={state.message} onRetry={() => void load()} />}
    {state.status === 'ready' && <>
      {!assigned.length && <p className="text-sm text-gray-600">No department memberships.</p>}
      <ul className="space-y-2">{assigned.map((department) => {
        const membership = department.members.find((row) => row.personId === personId)
        const lead = department.lead?.personId === personId
        const names = department.events.flatMap((row) => eventNames.get(row.eventId) ?? [])
        return <li key={department.id} className="space-y-2 rounded-lg border border-gray-200 p-3 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <Link to={departmentsPath + '/' + department.id} className="break-words font-semibold text-primary-700 hover:underline">{department.name}</Link>
            {lead && <Badge variant="primary">Department lead</Badge>}
            {department.status === 'archived' && <Badge>Archived</Badge>}
          </div>
          <p className="break-words">{membership?.responsibility || 'No individual responsibility recorded.'}</p>
          <p className="break-words text-xs text-gray-600">Department events · {eventsError ? 'Unavailable' : names.join(', ') || 'None'}</p>
          {department.status === 'active' && (editing?.id === department.id ?
            <form className="space-y-2" onSubmit={(event) => {
              event.preventDefault()
              void save({ type: 'responsibility', id: department.id, personId, responsibility: editing.responsibility }, 'Responsibility updated.')
            }}>
              <Label htmlFor={field + '-edit'}>Individual responsibility</Label>
              <Input id={field + '-edit'} value={editing.responsibility} maxLength={160} disabled={busy}
                onChange={(event) => setEditing({ id: department.id, responsibility: event.target.value })} />
              <div className="flex flex-wrap gap-2">
                <Button type="submit" size="sm" disabled={busy}>Save responsibility</Button>
                <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={() => setEditing(null)}>Cancel</Button>
              </div>
            </form> : <div className="flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" disabled={busy} aria-label={'Edit responsibility for ' + department.name}
                onClick={() => { setError(''); setEditing({ id: department.id, responsibility: membership?.responsibility ?? '' }) }}>Edit responsibility</Button>
              <Button variant="ghost" size="sm" disabled={busy} aria-label={'Remove from ' + department.name}
                onClick={() => { setError(''); setRemoving(department) }}>Remove</Button>
            </div>)}
        </li>
      })}</ul>
      {available.length > 0 && <form onSubmit={add} className="space-y-2">
        <Label htmlFor={field + '-department'}>Add to department</Label>
        <Select id={field + '-department'} value={selected} disabled={busy} required onChange={(event) => setSelected(event.target.value)}>
          <option value="">Select department</option>
          {available.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
        </Select>
        {selected && <div><Label htmlFor={field + '-responsibility'}>Responsibility (optional)</Label>
          <Input id={field + '-responsibility'} value={responsibility} maxLength={160} disabled={busy} onChange={(event) => setResponsibility(event.target.value)} /></div>}
        <Button type="submit" size="sm" disabled={busy || !selected}>Add department membership</Button>
      </form>}
    </>}
    {notice && <p role="status" className="text-sm text-accent-700">{notice}</p>}
    {error && <p role="alert" className="text-sm text-error-700">{error}</p>}
    {removing && <ConfirmDialog title="Remove department membership?" action="Remove membership" busy={busy}
      body={error || (removing.lead?.personId === personId
        ? 'The lead position will become vacant. Organization membership and individual event access are kept.'
        : 'Organization membership and individual event access are kept.')}
      onClose={() => { setRemoving(null); setError('') }}
      onConfirm={() => void save({ type: 'remove-member', id: removing.id, personId }, 'Department membership removed.')} />}
  </section>
}
