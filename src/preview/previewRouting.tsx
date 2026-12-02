import { Link, useMatch, useNavigate, type LinkProps } from 'react-router-dom'
import { demoPath, departmentsPath, liveDepartmentsEnabled, sampleDepartmentsPath } from '@/lib/departmentPreview'
import { useDepartmentPreview } from './departments/DepartmentScope'

export function useIsolatedDemo() {
  return !!useMatch(demoPath + '/*')
}

export function usePreviewPath() {
  const isolated = useIsolatedDemo()
  const context = useDepartmentPreview()
  return (to: string) => {
    if (isolated) return demoPath + to.slice('/organizer'.length)
    if (liveDepartmentsEnabled && (to === departmentsPath || to.startsWith(departmentsPath + '/'))) {
      return sampleDepartmentsPath + to.slice(departmentsPath.length)
    }
    if (!context?.unified) return to
    if (to === '/organizer/team') return liveDepartmentsEnabled ? to + '/sample' : to + '?view=sample'
    if (to.startsWith('/organizer/team/')) return to.replace('/organizer/team/', '/organizer/team/sample/')
    const target = /^\/organizer\/events\/sample\/([^?/#]+)(\?.*)?$/.exec(to)
    if (target && context.state.status === 'ready') {
      for (const [eventId, sampleId] of context.state.bindings) {
        if (sampleId !== target[1]) continue
        const params = new URLSearchParams(target[2])
        if (!params.has('tab')) params.set('tab', 'operations')
        return '/organizer/events/' + encodeURIComponent(eventId) + '?' + params.toString()
      }
    }
    return to
  }
}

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
