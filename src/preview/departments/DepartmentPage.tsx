import { useParams } from 'react-router-dom'
import { ErrorState, LoadingState } from '@/components/ui/States'
import { departmentsPath, unifiedOrganizerEnabled } from '@/lib/departmentPreview'
import { eventPath, personPath } from '../operationsUI'
import { useIsolatedDemo, usePreviewPath } from '../previewRouting'
import { useDepartmentPreview } from './DepartmentScope'
import { DepartmentContent } from './DepartmentView'

export default function DepartmentPreviewPage() {
  const context = useDepartmentPreview()
  const { departmentId } = useParams()
  const path = usePreviewPath()
  const isolated = useIsolatedDemo()
  const canLink = unifiedOrganizerEnabled || isolated
  return (
    <div className="mx-auto flex min-w-0 max-w-5xl flex-col gap-4 sm:gap-5">
      <p className="self-start rounded border border-gray-200 bg-gray-50 px-2.5 py-1 text-xs font-medium text-gray-600">
        Development preview — sample data
      </p>
      {!context ? <ErrorState message="The selected workspace is unavailable." /> :
        context.state.status === 'loading' ? <LoadingState message="Loading departments…" /> :
        context.state.status === 'error' ? <ErrorState message="Could not load the department preview." onRetry={context.retry} /> :
        <DepartmentContent data={context.state.data} departmentId={departmentId} change={context.change} manages createId={() => 'sample-department-' + crypto.randomUUID()} links={{
          department: (id) => path(departmentsPath + (id ? '/' + id : '')),
          member: canLink ? (id) => path(personPath(id)) : undefined,
          event: canLink ? (id) => path(eventPath(id) + '?tab=operations') : undefined,
        }} />}
    </div>
  )
}
