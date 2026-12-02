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
import { changeOperations, type TaskAction, type Workspace } from '../operationsModel'
import { operationsPreviewEnabled } from '@/lib/departmentPreview'
import { Button } from '@/components/ui/Button'

type LoadState = { status: 'loading' } | { status: 'error' } | { status: 'ready'; data: Workspace }
interface DepartmentContextValue {
  state: LoadState
  retry: () => void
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

function DepartmentScope({ children, operations }: { children: ReactNode; operations: boolean }) {
  const [state, setState] = useState<LoadState>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let current = true
    Promise.resolve().then(() => createWorkspace(operations)).then(
      (data) => { if (current) setState({ status: 'ready', data }) },
      () => { if (current) setState({ status: 'error' }) },
    )
    return () => { current = false }
  }, [attempt, operations])

  return (
    <DepartmentContext.Provider value={{
      state,
      retry: () => {
        setState({ status: 'loading' })
        setAttempt((previous) => previous + 1)
      },
      change: (action) => setState((previous) => previous.status === 'ready'
        ? { status: 'ready', data: { ...previous.data, ...changeDepartments(previous.data, action) } }
        : previous),
      operate: (action) => setState((previous) => previous.status === 'ready'
        ? { status: 'ready', data: changeOperations(previous.data, action) }
        : previous),
      updateLogistics: (action) => setState((previous) => previous.status === 'ready'
        ? { status: 'ready', data: { ...previous.data, logistics: changeLogistics(previous.data, action) } }
        : previous),
      updateProcurement: (action) => setState((previous) => previous.status === 'ready'
        ? { status: 'ready', data: { ...previous.data, procurement: changeProcurement(previous.data, action) } }
        : previous),
      updateFinance: (action) => setState((previous) => previous.status === 'ready'
        ? { status: 'ready', data: { ...previous.data, finance: changeFinance(previous.data, action) } }
        : previous),
    }}>
      {operations && state.status === 'ready' && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-primary-200 bg-primary-50 p-3 text-sm text-primary-900">
          <div><strong>Sample data</strong><span className="ml-2">Accra Events Collective</span></div>
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="preview-person">Viewing as</label>
            <select id="preview-person" className="max-w-full rounded-md border border-gray-300 bg-white px-2 py-1.5" value={state.data.personId}
              onChange={(event) => setState({ status: 'ready', data: changeOperations(state.data, { type: 'person', personId: event.target.value }) })}>
              {state.data.people.map((person) => <option key={person.id} value={person.id}>{person.name}{state.data.departments.some((department) => department.lead?.personId === person.id) ? ' (Department lead)' : ''}</option>)}
            </select>
            <Button size="sm" variant="secondary" onClick={() => setState({ status: 'ready', data: createWorkspace(operations) })}>Reset demo</Button>
          </div>
        </div>
      )}
      {children}
    </DepartmentContext.Provider>
  )
}

export default function DepartmentPreviewScope({ children, operations = operationsPreviewEnabled }: { children: ReactNode; operations?: boolean }) {
  const { user } = useAuth()
  const { organization } = useOrganizer()
  // Only scope the lifetime. No user, membership or event data is copied.
  const scope = JSON.stringify([user?.id ?? null, organization?.id ?? null])
  if (!user || !organization) return <>{children}</>
  return <DepartmentScope key={scope} operations={operations}>{children}</DepartmentScope>
}

export function useDepartmentPreview() {
  return useContext(DepartmentContext)
}
