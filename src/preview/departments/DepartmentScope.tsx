import { createHistory, emptyHistory } from '../analytics/history'
import { createLogistics, emptyLogistics } from '../logistics/fixtures'
import { changeLogistics, type LogisticsAction } from '../logistics/model'
import { createProcurement } from '../procurement/fixtures'
import { changeProcurement, type ProcurementAction } from '../procurement/model'
import { createFinance } from '../finance/fixtures'
import { changeFinance, type FinanceAction } from '../finance/model'
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { useAuth } from '@/context/AuthContext'
import { useOrganizer } from '@/context/OrganizerContext'
import { createDepartmentWorkspace } from './fixtures'
import { changeDepartments, type DepartmentChange } from './model'
import { createOperations } from '../operationsFixtures'
import { changeOperations, dateIn, type TaskAction, type Workspace } from '../operationsModel'

import { Button } from '@/components/ui/Button'

type LoadState = { status: 'loading' } | { status: 'error' } | { status: 'ready'; data: Workspace; bindings: ReadonlyMap<string, string> }
const loading: LoadState = { status: 'loading' }
const ready = (data: Workspace): LoadState => ({ status: 'ready', data, bindings: new Map() })
interface DepartmentContextValue {
  state: LoadState
  retry: () => void
  reset: () => void
  unified: boolean
  bindEvent: (eventId: string, organizationId: string) => void
  change: (action: DepartmentChange) => void
  operate: (action: TaskAction) => void
  updateFinance: (action: FinanceAction) => void
  updateProcurement: (action: ProcurementAction) => void
  updateLogistics: (action: LogisticsAction) => void
}

function createWorkspace(operations: boolean): Workspace {
  const departments = createDepartmentWorkspace()
  if (operations) {
    const workspace = createOperations(departments)
    return { ...workspace, finance: createFinance(workspace), procurement: createProcurement(workspace), logistics: createLogistics(workspace), analyticsHistory: createHistory(workspace) }
  }
  return {
    finance: { budgets: [], expenses: [], revenue: [], requests: [] },
    procurement: { vendors: [], requests: [], quotes: [], orders: [] },
    logistics: emptyLogistics(), analyticsHistory: emptyHistory(),
    ...departments, tasks: [], submissions: [], invitations: [], personId: departments.people[0].id,
  }
}

const DepartmentContext = createContext<DepartmentContextValue | null>(null)

function DepartmentScope({ children, operations, unified, scope, organizationId }: {
  children: ReactNode; operations: boolean; unified: boolean; scope: string; organizationId: string
}) {
  const [stored, setStored] = useState<{ scope: string; state: LoadState }>({ scope, state: loading })
  const scopeChanged = stored.scope !== scope
  if (scopeChanged) setStored({ scope, state: loading })
  const state = scopeChanged ? loading : stored.state
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let current = true
    Promise.resolve().then(() => createWorkspace(operations)).then(
      (data) => { if (current) setStored({ scope, state: ready(data) }) },
      () => { if (current) setStored({ scope, state: { status: 'error' } }) },
    )
    return () => { current = false }
  }, [attempt, operations, scope])

  function changeReady(update: (previous: Extract<LoadState, { status: 'ready' }>) => LoadState) {
    setStored((previous) => previous.scope === scope && previous.state.status === 'ready'
      ? { scope, state: update(previous.state) } : previous)
  }

  function updateData(update: (data: Workspace) => Workspace) {
    changeReady((previous) => ({ ...previous, data: update(previous.data) }))
  }

  return <DepartmentContext.Provider value={{
    state, unified,
    retry: () => { setStored({ scope, state: loading }); setAttempt((value) => value + 1) },
    reset: () => changeReady(() => ready(createWorkspace(operations))),
    bindEvent: (eventId, eventOrganizationId) => {
      if (!unified || eventOrganizationId !== organizationId) return
      changeReady((previous) => {
        if (previous.bindings.has(eventId)) return previous
        const assigned = new Set(previous.bindings.values())
        const sample = previous.data.events.find((event) => !assigned.has(event.id))
        const id = sample?.id ?? 'sample-organizer-event-' + String(previous.bindings.size + 1)
        return {
          ...previous,
          bindings: new Map(previous.bindings).set(eventId, id),
          data: sample ? previous.data : { ...previous.data, events: [...previous.data.events, {
            id, name: 'Event scenario ' + String(previous.bindings.size + 1), date: dateIn(28), status: 'Upcoming',
          }] },
        }
      })
    },
    change: (action) => updateData((data) => ({ ...data, ...changeDepartments(data, action) })),
    operate: (action) => updateData((data) => changeOperations(data, action)),
    updateLogistics: (action) => updateData((data) => ({ ...data, logistics: changeLogistics(data, action) })),
    updateProcurement: (action) => updateData((data) => ({ ...data, procurement: changeProcurement(data, action) })),
    updateFinance: (action) => updateData((data) => ({ ...data, finance: changeFinance(data, action) })),
  }}>
    {operations && !unified && <SampleWorkspaceControls />}
    {children}
  </DepartmentContext.Provider>
}

export function SampleWorkspaceControls() {
  const context = useDepartmentPreview()
  const { state } = context ?? {}
  if (!context || state?.status !== 'ready') return null
  return <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-primary-200 bg-primary-50 p-3 text-sm text-primary-900">
    <div><strong>Sample data</strong><span className="ml-2">Accra Events Collective</span></div>
    <div className="flex flex-wrap items-center gap-2">
      <label htmlFor="preview-person">Viewing as</label>
      <select id="preview-person" className="max-w-full rounded-md border border-gray-300 bg-white px-2 py-1.5" value={state.data.personId}
        onChange={(event) => context.operate({ type: 'person', personId: event.target.value })}>
        {state.data.people.map((person) => <option key={person.id} value={person.id}>{person.name}{state.data.departments.some((department) => department.lead?.personId === person.id) ? ' (Department lead)' : ''}</option>)}
      </select>
      <Button size="sm" variant="secondary" onClick={context.reset}>Reset demo</Button>
    </div>
  </div>
}

export default function DepartmentPreviewScope({ children, operations = false, unified = false }: {
  children: ReactNode; operations?: boolean; unified?: boolean
}) {
  const { user } = useAuth()
  const { organization } = useOrganizer()
  // The live identity and organization control lifetime only. A scope change
  // discards synthetic records while leaving the live event outlet mounted.
  if (!user || !organization) return <>{children}</>
  const scope = JSON.stringify([user.id, organization.id])
  return <DepartmentScope scope={scope} organizationId={organization.id} operations={operations} unified={unified}>{children}</DepartmentScope>
}

export function useDepartmentPreview() {
  return useContext(DepartmentContext)
}
