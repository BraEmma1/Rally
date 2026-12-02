import { Link, useMatch, useNavigate, type LinkProps } from 'react-router-dom'
import { demoPath } from '@/lib/departmentPreview'

export function useIsolatedDemo() {
  return !!useMatch(demoPath + '/*')
}

function scopePath(to: string, isolated: boolean) {
  return isolated ? demoPath + to.slice('/organizer'.length) : to
}

// Preview pages also run in the original fixture harness. Scope their routes
// when opened in Demo Mode so links and form redirects stay in the sample shell.
export function PreviewLink({ to, ...props }: Omit<LinkProps, 'to'> & { to: string }) {
  const isolated = useIsolatedDemo()
  return <Link to={scopePath(to, isolated)} {...props} />
}

export function usePreviewNavigate() {
  const isolated = useIsolatedDemo()
  const navigate = useNavigate()
  return (to: string) => navigate(scopePath(to, isolated))
}
