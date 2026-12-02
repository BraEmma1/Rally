import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { useAuth } from '@/context/AuthContext'
import { useOrganizer } from '@/context/OrganizerContext'
import { createDepartmentWorkspace } from './fixtures'
import { changeDepartments, type DepartmentChange, type DepartmentWorkspace } from './model'

type LoadState = { status: 'loading' } | { status: 'error' } | { status: 'ready'; data: DepartmentWorkspace }
interface DepartmentContextValue {
  state: LoadState
  retry: () => void
  change: (action: DepartmentChange) => void
}

const DepartmentContext = createContext<DepartmentContextValue | null>(null)

function DepartmentScope({ children }: { children: ReactNode }) {
  const [state, setState] = useState<LoadState>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let current = true
    Promise.resolve().then(createDepartmentWorkspace).then(
      (data) => { if (current) setState({ status: 'ready', data }) },
      () => { if (current) setState({ status: 'error' }) },
    )
    return () => { current = false }
  }, [attempt])

  return (
    <DepartmentContext.Provider value={{
      state,
      retry: () => {
        setState({ status: 'loading' })
        setAttempt((previous) => previous + 1)
      },
      change: (action) => setState((previous) => previous.status === 'ready'
        ? { status: 'ready', data: changeDepartments(previous.data, action) }
        : previous),
    }}>
      {children}
    </DepartmentContext.Provider>
  )
}

export default function DepartmentPreviewScope({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  const { organization } = useOrganizer()
  // Only scope the lifetime. No user, membership or event data is copied.
  const scope = JSON.stringify([user?.id ?? null, organization?.id ?? null])
  if (!user || !organization) return <>{children}</>
  return <DepartmentScope key={scope}>{children}</DepartmentScope>
}

export function useDepartmentPreview() {
  return useContext(DepartmentContext)
}
