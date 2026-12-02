import { useParams } from 'react-router-dom'
import { PreviewLink as Link } from './previewRouting'
import { PageHeader } from '@/components/ui/PageHeader'
import { overdue, upcoming } from './operationsModel'
import { Empty, linkStyle, Metrics, paths, personName, Section, TaskRows } from './operationsUI'
import { TaskDetail, type TaskViewProps } from './TasksPreview'

export default function MyTasksPreview(props: TaskViewProps) {
  const { data } = props
  const { personalTaskId } = useParams()
  const tasks = data.tasks.filter((task) => task.personId === data.personId)
  if (personalTaskId) {
    const task = tasks.find((item) => item.id === personalTaskId)
    return task ? <TaskDetail key={data.personId + task.id} task={task} personal {...props} /> :
      <Empty>{props.live ? 'Task unavailable or access denied.' : 'This task is assigned to another staff member.'} <Link className={linkStyle} to={paths.mine}>Return to My Tasks</Link></Empty>
  }

  const active = tasks.filter((task) => !['In Review', 'Completed', 'Changes Requested'].includes(task.status))
  const late = active.filter(overdue)
  const next = upcoming(active)
  const revisions = tasks.filter((task) => task.status === 'Changes Requested')
  const review = tasks.filter((task) => task.status === 'In Review')
  const completed = tasks.filter((task) => task.status === 'Completed')
  return <div className="space-y-5">
    <PageHeader title="My Tasks" description={'Personal workspace for ' + personName(data, data.personId)} />
    <Metrics items={[
      { label: 'Assigned tasks', value: tasks.length }, { label: 'Overdue', value: tasks.filter(overdue).length },
      { label: 'Awaiting review', value: review.length }, { label: 'Completed', value: completed.length },
    ]} />
    <div className="grid gap-5 lg:grid-cols-2">
      <Section title="Upcoming deadlines"><TaskRows personal tasks={next} data={data} /></Section>
      <Section title="Overdue tasks"><TaskRows personal tasks={late} data={data} /></Section>
      <Section title="Revision requests"><TaskRows personal tasks={revisions} data={data} /></Section>
      <Section title="Awaiting review"><TaskRows personal tasks={review} data={data} /></Section>
      <Section title="Without a deadline"><TaskRows personal tasks={active.filter((task) => !task.due)} data={data} /></Section>
      <Section title="Completed history"><TaskRows personal tasks={completed} data={data} /></Section>
    </div>
  </div>
}
