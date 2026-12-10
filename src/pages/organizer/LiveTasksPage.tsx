import { useEffect, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import { Button } from '@/components/ui/Button'
import { LoadingState } from '@/components/ui/States'
import { useAuth } from '@/context/AuthContext'
import { useOrganizer } from '@/context/OrganizerContext'
import { canManageDepartments } from '@/lib/departments'
import { liveApprovalsEnabled } from '@/lib/departmentPreview'
import { canCreateTask, canManageTask, loadEligibleTaskAssignees, loadTasks, writeTask, type TaskWorkspace } from '@/lib/tasks'
import type { OrgRole } from '@/lib/supabase'
import MyTasksPreview from '@/preview/MyTasksPreview'
import ApprovalsPreview from '@/preview/ApprovalsPreview'
import TasksPreview from '@/preview/TasksPreview'
import type { TaskAction } from '@/preview/operationsModel'

export default function LiveTasksPage({ personal = false, approvals = false }: { personal?: boolean; approvals?: boolean }) {
  const { user } = useAuth()
  const { organization, role, loading } = useOrganizer()
  const { taskId, personalTaskId, submissionId } = useParams()
  const detailId = personal ? personalTaskId : taskId
  if (loading) return <LoadingState message="Loading workspace…" />
  if (!organization || !role || !user) return <p role="alert">Select an organization you belong to before opening tasks.</p>
  return <LiveTaskWorkspace key={JSON.stringify([user.id, organization.id, role, personal, approvals, detailId, submissionId])}
    organizationId={organization.id} personId={user.id} role={role} personal={personal} detailId={detailId} approvals={approvals} />
}

function LiveTaskWorkspace({ organizationId, personId, role, personal, detailId, approvals }: {
  organizationId: string; personId: string; role: OrgRole; personal: boolean; detailId?: string; approvals: boolean
}) {
  const [data, setData] = useState<TaskWorkspace>()
  const [loadError, setLoadError] = useState('')
  const [mutationError, setMutationError] = useState('')
  const [pending, setPending] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const writing = useRef(false)
  const mounted = useRef(false)

  useEffect(() => {
    let current = true
    mounted.current = true
    loadTasks(organizationId, role, personId, personal, detailId, approvals).then(
      (result) => { if (current) setData(result) },
      (error: Error) => { if (current) setLoadError(error.message) },
    )
    return () => { current = false; mounted.current = false }
  }, [organizationId, role, personId, personal, detailId, approvals, attempt])

  async function operate(action: TaskAction) {
    if (writing.current) return false
    writing.current = true
    setPending(true)
    setMutationError('')
    try {
      const create = action.type === 'save' && !data?.tasks.some((task) => task.id === action.id)
      await writeTask(organizationId, action, create)
      if (!mounted.current) return false
      try {
        setData(await loadTasks(organizationId, role, personId, personal, detailId, approvals))
      } catch (error) {
        setLoadError(error instanceof Error ? error.message : 'Could not refresh tasks.')
      }
      return mounted.current
    } catch (error) {
      setMutationError(error instanceof Error ? error.message : 'Could not update the task.')
      return false
    } finally {
      writing.current = false
      setPending(false)
    }
  }

  if (loadError) return <div role="alert" className="space-y-3">
    <p>{loadError}</p>
    <Button onClick={() => { setLoadError(''); setData(undefined); setAttempt((value) => value + 1) }}>Retry</Button>
  </div>
  if (!data) return <LoadingState message="Loading tasks…" />

  const Page = personal ? MyTasksPreview : TasksPreview
  return <>
    {mutationError && <p role="alert" className="mb-4 text-sm text-error-700">{mutationError}</p>}
    {pending && <p role="status" className="mb-4 text-sm text-gray-600">Saving task changes…</p>}
    {liveApprovalsEnabled && approvals ? <ApprovalsPreview data={data} operate={operate} live={{
      pending, error: mutationError, canReview: (task) => canManageTask(data, role, task),
    }} /> : <Page data={data} operate={operate} live={{
      approvals: liveApprovalsEnabled,
      pending, error: mutationError, canCreate: canCreateTask(data, role), requiresEvent: !canManageDepartments(role),
      loadEligibleAssignees: loadEligibleTaskAssignees,
      canManage: (task) => canManageTask(data, role, task),
      canProgress: (task) => canManageTask(data, role, task) || (!task.eventId && task.personId === personId),
    }} />}
  </>
}
