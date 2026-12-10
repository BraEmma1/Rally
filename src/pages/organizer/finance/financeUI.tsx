import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Label, Select } from '@/components/ui/Input'
import { LoadingState } from '@/components/ui/States'
import { departmentsPath, financePath } from '@/lib/departmentPreview'
import {
  changeFinance, FinanceAccessError, financeIdTaken, FinanceUnconfirmedError, financeWriteApplied, loadFinance,
  type FinanceAction, type FinanceWorkspace, type LiveExpense, type LiveRevenue,
} from '@/lib/finance'
import { financeBusinessDate, type RequestStatus } from '@/lib/financeMetrics'
import type { OrgRole } from '@/lib/supabase'
import { PreviewSheet } from '@/preview/departments/DepartmentDialogs'
import { linkStyle } from '@/preview/operationsUI'

export type Loaded =
  | { status: 'loading' }
  | { status: 'ready'; data: FinanceWorkspace }
  | { status: 'denied'; message: string }
  | { status: 'error'; message: string }

export type Operate = (action: FinanceAction, payload: Record<string, unknown>) => Promise<{ id: string } | { error: string }>

// Loads one person's view of one organization's finances. A result for another
// key (organization, role or person) is dropped, never shown. After a write the
// workspace reloads from the database, so every figure reflects stored records.
// When a write's outcome is unknown (the connection failed before the answer), the
// workspace reloads and checks whether it took effect; a retry is always safe,
// because creations keep their id and every other change is versioned or one-way.
// The write lock and the pending state are held until that check has finished, so
// no other financial change can start while an outcome is still being established.
export function useFinanceWorkspace(organizationId: string, role: OrgRole, personId: string) {
  const key = [organizationId, role, personId].join(':')
  const [state, setState] = useState<{ key: string; value: Loaded }>({ key, value: { status: 'loading' } })
  const [attempt, setAttempt] = useState(0)
  const [pending, setPending] = useState(false)
  const current = useRef(key)
  const writing = useRef(false)
  current.current = key

  const read = useCallback(() => loadFinance(organizationId, role, personId).then(
    (data): Loaded => ({ status: 'ready', data }),
    (error: unknown): Loaded => {
      const message = error instanceof Error ? error.message : 'Could not load financial records.'
      return error instanceof FinanceAccessError ? { status: 'denied', message } : { status: 'error', message }
    },
  ), [organizationId, role, personId])

  useEffect(() => {
    let active = true
    setState({ key, value: { status: 'loading' } })
    read().then((value) => { if (active) setState({ key, value }) })
    return () => { active = false }
  }, [key, attempt, read])

  const operate: Operate = async (action, payload) => {
    if (writing.current) return { error: 'Another financial change is still saving.' }
    writing.current = true
    setPending(true)
    const started = key
    try {
      const id = await changeFinance(organizationId, action, payload)
      const value = await read()
      if (current.current === started) setState({ key: started, value })
      return { id }
    } catch (error) {
      // Awaited inside the try, so the finally below releases the lock only afterwards.
      if (error instanceof FinanceUnconfirmedError) return await reconcile(started, action, payload)
      return { error: error instanceof Error ? error.message : 'Could not save the financial record.' }
    } finally {
      writing.current = false
      setPending(false)
    }
  }

  async function reconcile(started: string, action: FinanceAction, payload: Record<string, unknown>) {
    const value = await read()
    if (value.status !== 'ready') {
      return { error: 'The connection failed before the result arrived, and the latest records could not be loaded. '
        + 'Check your connection and try again: the change cannot be recorded twice.' }
    }
    if (current.current === started) setState({ key: started, value })
    if (financeWriteApplied(value.data, action, payload)) return { id: String(payload.id ?? '') }
    if (['expense', 'request', 'revenue'].includes(action) && financeIdTaken(value.data, payload)) {
      return { error: 'The connection failed before the result arrived. A record was already saved from this form with different '
        + 'details, so these details were not saved. Close the form and check the latest records.' }
    }
    if (['expense', 'request', 'revenue', 'settle'].includes(action)) {
      return { error: 'The connection failed before the result arrived, and the change is not in the latest records. '
        + 'Try again: it cannot be recorded twice.' }
    }
    return { error: 'The connection failed before the result arrived. The latest records are shown: '
      + 'check whether the change was saved before trying again.' }
  }

  const value: Loaded = state.key === key ? state.value : { status: 'loading' }
  return { state: value, pending, operate, retry: () => setAttempt((count) => count + 1) }
}

export function LoadedFinance({ state, retry, children }: { state: Loaded; retry: () => void; children: (data: FinanceWorkspace) => ReactNode }) {
  if (state.status === 'loading') return <LoadingState message="Loading finances…" />
  if (state.status === 'denied') return <p role="status" className="rounded-lg border border-gray-200 bg-white p-4 text-sm text-gray-700">{state.message}</p>
  if (state.status === 'error') return <div role="alert" className="space-y-3 rounded-lg border border-error-200 bg-error-50 p-4 text-sm text-error-800">
    <p>{state.message}</p>
    <Button variant="secondary" onClick={retry}>Retry</Button>
  </div>
  return <>{children(state.data)}</>
}

export interface SectionProps {
  data: FinanceWorkspace
  eventId: string
  operate: Operate
  pending: boolean
}

// Live destinations only; these never pass through the sample route adapter.
export const financeLink = (section = '', eventId = '') =>
  financePath + (section ? '/' + section : '') + (eventId ? '?event=' + encodeURIComponent(eventId) : '')
export const eventFinanceLink = (id: string) => '/organizer/events/' + encodeURIComponent(id) + '?tab=finance'

export const eventName = (data: FinanceWorkspace, id: string) => data.events.find((event) => event.id === id)?.name ?? 'Event unavailable'
export const departmentName = (data: FinanceWorkspace, id: string | null) =>
  id ? data.departments.find((department) => department.id === id)?.name ?? 'Department unavailable' : 'No department'
export const personName = (data: FinanceWorkspace, id: string | null) =>
  id ? data.people[id] ?? 'Former staff member' : 'Unknown'
export const writableEvents = (data: FinanceWorkspace) => data.events.filter((event) => !event.archived)
export const isArchived = (data: FinanceWorkspace, eventId: string) => data.events.find((event) => event.id === eventId)?.archived ?? false

export function EventLink({ data, id }: { data: FinanceWorkspace; id: string }) {
  const event = data.events.find((item) => item.id === id)
  if (!event) return <span>Event unavailable</span>
  return <span className="inline-flex flex-wrap items-center gap-1">
    <Link className={linkStyle} to={eventFinanceLink(id)}>{event.name}</Link>
    {event.archived && <Badge variant="gray">Archived</Badge>}
  </span>
}

export function DepartmentLink({ data, id }: { data: FinanceWorkspace; id: string | null }) {
  if (!id) return <span className="text-gray-600">No department</span>
  const department = data.departments.find((item) => item.id === id)
  if (!department) return <span>Department unavailable</span>
  return <Link className={linkStyle} to={departmentsPath + '/' + encodeURIComponent(id)}>{department.name}</Link>
}

export function RequestStatusBadge({ status }: { status: RequestStatus }) {
  return <Badge variant={status === 'Settled' ? 'success' : status === 'Approved' ? 'primary' : status === 'Rejected' ? 'error' : 'warning'}>
    {status === 'Approved' ? 'Approved · unsettled' : status}
  </Badge>
}

export function ManagerOnly({ children }: { children?: ReactNode }) {
  return <div role="status" className="space-y-2 rounded-lg border border-gray-200 bg-white p-4 text-sm text-gray-700">
    <p>{children ?? 'Financial overviews, budgets, expenses, revenue and reports are available to organization owners and administrators.'}</p>
    <p>You can submit and track your own <Link className={linkStyle} to={financeLink('requests')}>expense requests</Link> for events you manage.</p>
  </div>
}

export function ReadOnlyNote() {
  return <p role="note" className="rounded-lg border border-gray-200 bg-gray-50 p-3 text-sm text-gray-700">
    This event is archived. Its finances are read-only.
  </p>
}

export function FormError({ message }: { message: string }) {
  return message ? <p role="alert" className="text-sm text-error-700">{message}</p> : null
}

export function SaveButton({ pending, children }: { pending: boolean; children: ReactNode }) {
  return <Button type="submit" disabled={pending}>{pending ? 'Saving…' : children}</Button>
}

export function FinanceSheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return <PreviewSheet title={title} onClose={onClose}>{children}</PreviewSheet>
}

export function Picker({ label, name, items, initial = '', onChange, placeholder, required = true, disabled }: {
  label: string
  name: string
  items: { id: string; name: string }[]
  initial?: string
  onChange?: (value: string) => void
  placeholder?: string
  required?: boolean
  disabled?: boolean
}) {
  const id = useId()
  return <div className="min-w-0">
    <Label htmlFor={id}>{label}</Label>
    <Select id={id} name={name} defaultValue={initial} required={required} disabled={disabled}
      onChange={onChange ? (event) => onChange(event.target.value) : undefined}>
      <option value="">{placeholder ?? 'Select ' + label.toLowerCase()}</option>
      {items.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
    </Select>
  </div>
}

export const choices = (values: readonly string[]) => values.map((name) => ({ id: name, name }))

// Departments a record may be attributed to: active ones (plus the current one, if
// archived). Event managers may choose only departments assigned to the event.
export function departmentChoices(data: FinanceWorkspace, eventId: string, current: string | null = null) {
  return data.departments.filter((department) => (!department.archived || department.id === current)
    && (data.canManage || (eventId && data.departmentEvents[department.id]?.includes(eventId))))
}

// Payment and receipt dates may not be later than today in Ghana (see financeBusinessDate).
export const businessToday = () => financeBusinessDate()

export const shortDate = (value: string | null) => value ? value.slice(0, 10) : ''

export function VoidedBadge({ record }: { record: LiveExpense | LiveRevenue }) {
  return record.voided ? <Badge variant="gray">Voided</Badge> : null
}
