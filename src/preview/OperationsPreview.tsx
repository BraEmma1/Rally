import { Button } from '@/components/ui/Button'
import { LoadingState } from '@/components/ui/States'
import { useDepartmentPreview } from './departments/DepartmentScope'
import ApprovalsPreview from './ApprovalsPreview'
import EventsPreview from './EventsPreview'
import MyTasksPreview from './MyTasksPreview'
import OperationsOverview from './OperationsOverview'
import TasksPreview from './TasksPreview'
import TeamPreview from './TeamPreview'

const pages = {
  approvals: ApprovalsPreview, events: EventsPreview, mine: MyTasksPreview,
  overview: OperationsOverview, tasks: TasksPreview, team: TeamPreview,
}

export default function OperationsPreview({ module }: { module: keyof typeof pages }) {
  const context = useDepartmentPreview()
  if (!context || context.state.status === 'loading') return <LoadingState />
  if (context.state.status === 'error') return <div role="alert" className="space-y-3">
    <p>Could not load the sample workspace.</p><Button onClick={context.retry}>Retry</Button>
  </div>
  const Page = pages[module]
  return <Page data={context.state.data} operate={context.operate} />
}
