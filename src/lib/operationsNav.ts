import { CalendarRange, ChartNoAxesCombined, Gauge, ClipboardCheck, ClipboardList, Handshake, Layers3, LayoutDashboard, ListTodo, PackageCheck, Truck, Wallet, Mail, Settings, UserCircle, Users } from 'lucide-react'
import { departmentsPath, financePath, liveApprovalsEnabled, liveFinanceEnabled, liveOperationsEnabled, liveProcurementEnabled, operationsPath, procurementPath } from '@/lib/departmentPreview'

const approvalNavItem = { to: '/organizer/approvals', label: 'Approvals', icon: ClipboardCheck, end: false }

export const taskNavItems = [
  { to: '/organizer/tasks', label: 'Tasks', icon: ClipboardList, end: false },
  { to: '/organizer/my-tasks', label: 'My Tasks', icon: ListTodo, end: false },
]
// Live only. The sample Operations Overview has no navigation entry.
const operationsNavItems = liveOperationsEnabled
  ? [{ to: operationsPath, label: 'Operations Overview', icon: Gauge, end: false }] : []
export const liveTaskNavItems = [...operationsNavItems, ...taskNavItems, ...(liveApprovalsEnabled ? [approvalNavItem] : [])]

// B06 live Finance for owners, admins and event managers (who see only their own requests).
// B07 live Procurement for owners, admins and event managers (who see only their own requests).
export const liveFinanceNavItems = [
  ...(liveFinanceEnabled ? [{ to: financePath, label: 'Finance', icon: Wallet, end: false }] : []),
  ...(liveProcurementEnabled ? [{ to: procurementPath, label: 'Procurement', icon: PackageCheck, end: false }] : []),
]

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
    { to: financePath, label: 'Finance', icon: Wallet },
    // The sample module stays reachable on its own route beside live Finance.
    ...(liveFinanceEnabled ? [{ to: '/organizer/sample-finance', label: 'Sample finance', icon: Wallet }] : []),
    { to: procurementPath, label: 'Procurement', icon: PackageCheck },
    // The sample module stays reachable on its own route beside live Procurement.
    ...(liveProcurementEnabled ? [{ to: '/organizer/sample-procurement', label: 'Sample procurement', icon: PackageCheck }] : []),
    { to: '/organizer/logistics', label: 'Logistics', icon: Truck },
    { to: '/organizer/analytics', label: 'Analytics & Reports', icon: ChartNoAxesCombined },
  ] },
  { label: 'Administration', items: [
    { to: '/organizer/invitations', label: 'My Invitations', icon: Mail },
    { to: '/organizer/settings', label: 'Settings', icon: Settings },
  ] },
]
