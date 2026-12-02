import { CalendarRange, ClipboardCheck, ClipboardList, Handshake, Layers3, LayoutDashboard, ListTodo, Mail, Settings, UserCircle, Users } from 'lucide-react'
import { departmentsPath } from '@/lib/departmentPreview'

export const operationsNav = [
  { label: 'Workspace', items: [
    { to: '/organizer', label: 'Dashboard', icon: LayoutDashboard, end: true },
    { to: '/organizer/events', label: 'Events', icon: CalendarRange },
    { to: '/organizer/people', label: 'People', icon: UserCircle },
    { to: '/organizer/partners', label: 'Partners', icon: Handshake },
  ] },
  { label: 'Operations', items: [
    { to: '/organizer/operations', label: 'Operations Overview', icon: LayoutDashboard },
    { to: '/organizer/team', label: 'Team', icon: Users },
    { to: departmentsPath, label: 'Departments', icon: Layers3 },
    { to: '/organizer/tasks', label: 'Tasks', icon: ClipboardList },
    { to: '/organizer/my-tasks', label: 'My Tasks', icon: ListTodo },
    { to: '/organizer/approvals', label: 'Approvals', icon: ClipboardCheck },
  ] },
  { label: 'Administration', items: [
    { to: '/organizer/invitations', label: 'My Invitations', icon: Mail },
    { to: '/organizer/settings', label: 'Settings', icon: Settings },
  ] },
]
