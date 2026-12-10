import { pathAfterSwitch } from './workspaces'

export const departmentsPath = '/organizer/departments'
export const liveDepartmentsEnabled = import.meta.env.VITE_RALLY_LIVE_DEPARTMENTS === '1'
export const liveTasksEnabled = import.meta.env.VITE_RALLY_LIVE_TASKS === '1'
export const liveApprovalsEnabled = liveTasksEnabled && import.meta.env.VITE_RALLY_LIVE_APPROVALS === '1'
// B05 reads B01 departments, B03 tasks and B04 submissions, so it needs all three.
export const liveOperationsEnabled = liveDepartmentsEnabled && liveApprovalsEnabled &&
  import.meta.env.VITE_RALLY_LIVE_OPERATIONS === '1'
export const operationsPath = '/organizer/operations'
// B06 attributes spending to live departments, so it needs them as well.
export const liveFinanceEnabled = liveDepartmentsEnabled && import.meta.env.VITE_RALLY_LIVE_FINANCE === '1'
export const financePath = '/organizer/finance'
// B07 posts supplier payments to live Finance, so it needs live Finance (and Departments).
export const liveProcurementEnabled = liveFinanceEnabled && import.meta.env.VITE_RALLY_LIVE_PROCUREMENT === '1'
export const procurementPath = '/organizer/procurement'
// Live Procurement destinations; these never pass through the sample route adapter.
export function procurementLink(section = '', eventId = '', selection: Record<string, string | undefined> = {}) {
  const params = new URLSearchParams(eventId ? { event: eventId } : {})
  for (const [key, value] of Object.entries(selection)) if (value) params.set(key, value)
  const query = params.toString()
  return procurementPath + (section ? '/' + section : '') + (query ? '?' + query : '')
}
export const sampleDepartmentsPath = liveDepartmentsEnabled ? '/organizer/sample-departments' : departmentsPath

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

export const demoPath = '/organizer/demo'
export const demoEntryEnabled = import.meta.env.DEV &&
  typeof window !== 'undefined' && isLoopback(window.location.hostname)

const previewMode = import.meta.env.VITE_RALLY_DEPARTMENTS_PREVIEW

export const departmentPreviewEnabled = import.meta.env.DEV &&
  (previewMode === '1' || previewMode === 'operations') &&
  typeof window !== 'undefined' && isLoopback(window.location.hostname) && usesLocalBackend()

export const unifiedOrganizerEnabled = demoEntryEnabled && !(departmentPreviewEnabled && previewMode === '1')

export function workspaceDestination(pathname: string): string {
  if (liveDepartmentsEnabled && (pathname === departmentsPath || pathname.startsWith(departmentsPath + '/'))) return departmentsPath
  const taskSection = /^\/organizer\/(tasks|my-tasks)(?:\/|$)/.exec(pathname)
  if (liveTasksEnabled && taskSection) return '/organizer/' + taskSection[1]
  if (liveApprovalsEnabled && /^\/organizer\/approvals(?:\/|$)/.test(pathname)) return '/organizer/approvals'
  if (liveOperationsEnabled && /^\/organizer\/operations(?:\/|$)/.test(pathname)) return operationsPath
  if (liveFinanceEnabled && /^\/organizer\/finance(?:\/|$)/.test(pathname)) return financePath
  if (liveProcurementEnabled && /^\/organizer\/procurement(?:\/|$)/.test(pathname)) return procurementPath
  if (unifiedOrganizerEnabled) {
    const match = /^\/organizer\/(departments|sample-departments|tasks|my-tasks|sample-tasks|sample-my-tasks|approvals|sample-approvals|finance|sample-finance|procurement|sample-procurement|logistics|analytics|operations|sample-operations)(?:\/|$)/.exec(pathname)
    if (match) return '/organizer/' + match[1]
    if (pathname.startsWith('/organizer/team/sample')) return '/organizer/team'
  }
  if (departmentPreviewEnabled && (pathname === departmentsPath || pathname.startsWith(departmentsPath + '/'))) {
    return departmentsPath
  }
  return pathAfterSwitch(pathname)
}
