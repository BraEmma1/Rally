import { CalendarRange, ChartNoAxesCombined, Gauge, ClipboardCheck, ClipboardList, Handshake, Layers3, LayoutDashboard, ListTodo, PackageCheck, Truck, Wallet, Mail, Settings, UserCircle, Users } from 'lucide-react'
import { departmentsPath, liveApprovalsEnabled, liveOperationsEnabled, operationsPath } from '@/lib/departmentPreview'

const approvalNavItem = { to: '/organizer/approvals', label: 'Approvals', icon: ClipboardCheck, end: false }

export const taskNavItems = [
  { to: '/organizer/tasks', label: 'Tasks', icon: ClipboardList, end: false },
  { to: '/organizer/my-tasks', label: 'My Tasks', icon: ListTodo, end: false },
]
// Live only. The sample Operations Overview has no navigation entry.
const operationsNavItems = liveOperationsEnabled
  ? [{ to: operationsPath, label: 'Operations Overview', icon: Gauge, end: false }] : []
export const liveTaskNavItems = [...operationsNavItems, ...taskNavItems, ...(liveApprovalsEnabled ? [approvalNavItem] : [])]

export const operationsNav = [
  { label: 'Workspace', items: [
    { to: '/organizer', label: 'Dashboard', icon: LayoutDashboard, end: true },
    { to: '/organizer/events', label: 'Events', icon: CalendarRange },
    { to: '/organizer/people', label: 'People', icon: UserCircle },
    { to: '/organizer/partners', label: 'Partners', icon: Handshake },
  ] },
  { label: 'Operations', items: [
    ...operationsNavItems,
    { to: '/organizer/team', label: 'Team', icon: Users },
    { to: departmentsPath, label: 'Departments', icon: Layers3 },
    ...taskNavItems,
    approvalNavItem,
  ] },
  { label: 'Business Management', items: [
    { to: '/organizer/finance', label: 'Finance', icon: Wallet },
    { to: '/organizer/procurement', label: 'Procurement', icon: PackageCheck },
    { to: '/organizer/logistics', label: 'Logistics', icon: Truck },
    { to: '/organizer/analytics', label: 'Analytics & Reports', icon: ChartNoAxesCombined },
  ] },
  { label: 'Administration', items: [
    { to: '/organizer/invitations', label: 'My Invitations', icon: Mail },
    { to: '/organizer/settings', label: 'Settings', icon: Settings },
  ] },
]
