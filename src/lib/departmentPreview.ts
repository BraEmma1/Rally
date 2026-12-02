import { pathAfterSwitch } from './workspaces'

export const departmentsPath = '/organizer/departments'

function isLoopback(hostname: string) {
  return ['localhost', '127.0.0.1', '[::1]'].includes(hostname)
}

function usesLocalBackend() {
  try {
    return isLoopback(new URL(import.meta.env.VITE_SUPABASE_URL).hostname)
  } catch {
    return false
  }
}

export const departmentPreviewEnabled = import.meta.env.DEV &&
  import.meta.env.VITE_RALLY_DEPARTMENTS_PREVIEW === '1' &&
  typeof window !== 'undefined' && isLoopback(window.location.hostname) && usesLocalBackend()

export function workspaceDestination(pathname: string): string {
  if (departmentPreviewEnabled && (pathname === departmentsPath || pathname.startsWith(departmentsPath + '/'))) {
    return departmentsPath
  }
  return pathAfterSwitch(pathname)
}
