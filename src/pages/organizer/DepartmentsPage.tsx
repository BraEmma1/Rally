import { useEffect, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import { useAuth } from '@/context/AuthContext'
import { useOrganizer } from '@/context/OrganizerContext'
import { ErrorState, LoadingState } from '@/components/ui/States'
import { canManageDepartments, DepartmentAccessError, loadDepartmentWorkspace, writeDepartment } from '@/lib/departments'
import { departmentsPath } from '@/lib/departmentPreview'
import type { OrgRole } from '@/lib/supabase'
import { DepartmentContent } from '@/preview/departments/DepartmentView'
import type { DepartmentChange, DepartmentWorkspace } from '@/preview/departments/model'

type Result =
  | { phase: 'loading' }
  | { phase: 'error'; message: string; denied: boolean }
  | { phase: 'ready'; data: DepartmentWorkspace }

export default function DepartmentsPage() {
  const { user } = useAuth()
  const { organization, role, loading, foreignSession } = useOrganizer()
  if (loading) return <LoadingState message="Loading departments…" />
  if (!user || !organization || !role || foreignSession) {
    return <ErrorState message="You do not have access to departments in this workspace." />
  }
  return <LiveDepartments key={JSON.stringify([user.id, organization.id, role])} organizationId={organization.id} role={role} />
}

function LiveDepartments({ organizationId, role }: { organizationId: string; role: OrgRole }) {
  const { departmentId } = useParams()
  const [result, setResult] = useState<Result>({ phase: 'loading' })
  const [retry, setRetry] = useState(0)
  const sequence = useRef(0)
  const writing = useRef(false)
  const manages = canManageDepartments(role)

  async function load(version: number) {
    try {
      const data = await loadDepartmentWorkspace(organizationId, role)
      if (version === sequence.current) setResult({ phase: 'ready', data })
    } catch (error) {
      if (version === sequence.current) setResult({
        phase: 'error',
        denied: error instanceof DepartmentAccessError,
        message: error instanceof Error ? error.message : 'Could not load departments.',
      })
    }
  }

  useEffect(() => {
    void load(++sequence.current)
    return () => { sequence.current++ }
  }, [retry])

  async function change(action: DepartmentChange) {
    if (!manages) throw new DepartmentAccessError('You do not have permission to manage departments.')
    if (writing.current) throw new Error('A department change is already being saved.')
    writing.current = true
    const version = ++sequence.current
    try {
      await writeDepartment(organizationId, action)
      if (version === sequence.current) await load(version)
    } finally {
      writing.current = false
    }
  }

  return <div className="mx-auto flex min-w-0 max-w-5xl flex-col gap-4 sm:gap-5">
    {result.phase === 'loading' ? <LoadingState message="Loading departments…" /> :
      result.phase === 'error' ? <ErrorState message={result.message} onRetry={result.denied ? undefined : () => {
        setResult({ phase: 'loading' })
        setRetry((value) => value + 1)
      }} /> :
      <DepartmentContent departmentId={departmentId} data={result.data} change={change} manages={manages} createId={() => crypto.randomUUID()} links={{
        department: (id) => departmentsPath + (id ? '/' + id : ''),
        event: (id) => '/organizer/events/' + id,
      }} />}
  </div>
}
