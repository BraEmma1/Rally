import { Link, NavLink, Navigate, Route, Routes } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { useOrganizer } from '@/context/OrganizerContext'
import { demoPath } from '@/lib/departmentPreview'
import { cn } from '@/lib/utils'
import DepartmentPage from './departments/DepartmentPage'
import DepartmentScope from './departments/DepartmentScope'
import OperationsPreview from './OperationsPreview'
import FinancePreview from './finance/FinancePreview'
import ProcurementPreview from './procurement/ProcurementPreview'
import LogisticsPreview from './logistics/LogisticsPreview'
import AnalyticsPreview from './analytics/AnalyticsPreview'

const sections = [
  { path: 'operations', label: 'Operations Overview' },
  { path: 'events', label: 'Events' },
  { path: 'team', label: 'Team' },
  { path: 'departments', label: 'Departments' },
  { path: 'tasks', label: 'Tasks' },
  { path: 'my-tasks', label: 'My Tasks' },
  { path: 'approvals', label: 'Approvals' },
  { path: 'finance', label: 'Finance' },
  { path: 'procurement', label: 'Procurement' },
  { path: 'logistics', label: 'Logistics' },
  { path: 'analytics', label: 'Analytics & Reports' },
]

export default function DemoWorkspace() {
  const { foreignSession } = useOrganizer()
  if (foreignSession) return <Navigate to="/organizer" replace />
  return <div className="min-h-screen bg-gray-50 md:grid md:grid-cols-[15rem_minmax(0,1fr)]">
    <aside className="border-b border-gray-200 bg-white p-4 md:sticky md:top-0 md:h-screen md:overflow-y-auto md:border-b-0 md:border-r">
      <div className="flex flex-wrap items-center justify-between gap-2 md:mb-5 md:flex-col md:items-start">
        <p className="text-lg font-bold text-rally-navy">Rally <span className="ml-1 text-sm text-primary-700">Demo Mode</span></p>
        <Link to="/organizer" className="inline-flex items-center gap-1 text-sm font-medium text-gray-600 hover:text-primary-700">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Exit demo
        </Link>
      </div>
      <nav aria-label="Demo workspace" className="mt-3 flex flex-wrap gap-1 md:flex-col">
        {sections.map((section) => <NavLink key={section.path} to={demoPath + '/' + section.path}
          className={({ isActive }) => cn('rounded-md px-3 py-2 text-sm font-medium',
            isActive ? 'bg-primary-50 text-primary-700' : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900')}>
          {section.label}
        </NavLink>)}
      </nav>
    </aside>
    <main className="mx-auto w-full min-w-0 max-w-6xl p-4 md:p-8">
      <DepartmentScope operations>
        <Routes>
          <Route index element={<Navigate to="operations" replace />} />
          <Route path="operations" element={<OperationsPreview module="overview" />} />
          <Route path="team/:personId?" element={<OperationsPreview module="team" />} />
          <Route path="departments/:departmentId?" element={<DepartmentPage />} />
          <Route path="tasks/:taskId?" element={<OperationsPreview module="tasks" />} />
          <Route path="my-tasks/:personalTaskId?" element={<OperationsPreview module="mine" />} />
          <Route path="approvals/:submissionId?" element={<OperationsPreview module="approvals" />} />
          <Route path="finance/:financeSection?" element={<FinancePreview />} />
          <Route path="procurement/:procurementSection?" element={<ProcurementPreview />} />
          <Route path="logistics/:logisticsSection?" element={<LogisticsPreview />} />
          <Route path="analytics/:analyticsSection?" element={<AnalyticsPreview />} />
          <Route path="events" element={<OperationsPreview module="events" />} />
          <Route path="events/sample/:sampleEventId" element={<OperationsPreview module="events" />} />
          <Route path="*" element={<Navigate to={demoPath} replace />} />
        </Routes>
      </DepartmentScope>
    </main>
  </div>
}
