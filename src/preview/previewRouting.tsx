import { Link, useMatch, useNavigate, type LinkProps } from 'react-router-dom'
import { demoPath, departmentsPath, liveApprovalsEnabled, liveDepartmentsEnabled, liveFinanceEnabled, liveOperationsEnabled, liveProcurementEnabled, liveTasksEnabled, sampleDepartmentsPath } from '@/lib/departmentPreview'
import { useDepartmentPreview } from './departments/DepartmentScope'

export function useIsolatedDemo() {
  return !!useMatch(demoPath + '/*')
}

function useSamplePreviewPath() {
  const isolated = useIsolatedDemo()
  const context = useDepartmentPreview()
  const liveTaskRoute = useMatch('/organizer/tasks/*')
  const liveMineRoute = useMatch('/organizer/my-tasks/*')
  const liveApprovalRoute = useMatch('/organizer/approvals/*')
  return (to: string) => {
    if (isolated) return demoPath + to.slice('/organizer'.length)
    if (liveTasksEnabled && (liveTaskRoute || liveMineRoute)) return to
    if (liveApprovalsEnabled && liveApprovalRoute) return to
    if (liveTasksEnabled && context?.unified) to = to.replace(/^\/organizer\/(tasks|my-tasks)(?=\/|$)/, '/organizer/sample-$1')
    if (liveApprovalsEnabled && context?.unified) to = to.replace(/^\/organizer\/approvals(?=\/|$)/, '/organizer/sample-approvals')
    if (liveOperationsEnabled && context?.unified) to = to.replace(/^\/organizer\/operations(?=\/|$)/, '/organizer/sample-operations')
    // Sample Finance never links into live Finance.
    if (liveFinanceEnabled && context?.unified) to = to.replace(/^\/organizer\/finance(?=[/?#]|$)/, '/organizer/sample-finance')
    // Sample Procurement never links into live Procurement.
    if (liveProcurementEnabled && context?.unified) to = to.replace(/^\/organizer\/procurement(?=[/?#]|$)/, '/organizer/sample-procurement')
    if (liveDepartmentsEnabled && (to === departmentsPath || to.startsWith(departmentsPath + '/'))) {
      return sampleDepartmentsPath + to.slice(departmentsPath.length)
    }
    if (!context?.unified) return to
    if (to === '/organizer/team') return liveDepartmentsEnabled ? to + '/sample' : to + '?view=sample'
    if (to.startsWith('/organizer/team/')) return to.replace('/organizer/team/', '/organizer/team/sample/')
    // With live Event Operations, a real event's Operations tab holds only its
    // own records, so sample event links stay on the sample scenario route.
    const target = liveOperationsEnabled ? null : /^\/organizer\/events\/sample\/([^?/#]+)(\?.*)?$/.exec(to)
    if (target && context.state.status === 'ready') {
      for (const [eventId, sampleId] of context.state.bindings) {
        if (sampleId !== target[1]) continue
        const params = new URLSearchParams(target[2])
        // A real event's Finance tab holds live records only.
        if (liveFinanceEnabled && params.get('tab') === 'finance') return to
        if (liveProcurementEnabled && params.get('tab') === 'procurement') return to
        if (!params.has('tab')) params.set('tab', 'operations')
        return '/organizer/events/' + encodeURIComponent(eventId) + '?' + params.toString()
      }
    }
    return to
  }
}

const livePath = (to: string) => to
export const usePreviewPath = import.meta.env.DEV ? useSamplePreviewPath : () => livePath

// Only links originating in the sample views go through the sample route adapter.
export function PreviewLink({ to, ...props }: Omit<LinkProps, 'to'> & { to: string }) {
  const resolve = usePreviewPath()
  return <Link to={resolve(to)} {...props} />
}

export function usePreviewNavigate() {
  const resolve = usePreviewPath()
  const navigate = useNavigate()
  return (to: string) => navigate(resolve(to))
}
