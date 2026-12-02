import { PreviewLink as Link } from './previewRouting'
import { PageHeader } from '@/components/ui/PageHeader'
import { completion, overdue, upcoming } from './operationsModel'
import { dateLabel, departmentPath, linkStyle, Metrics, paths, personName, rowStyle, Section, taskPath, TaskRows, type PreviewProps } from './operationsUI'

export default function OperationsOverview({ data }: PreviewProps) {
  const active = data.departments.filter((item) => item.status === 'active')
  const activity = data.tasks.flatMap((task) => task.activity.map((item) => ({ ...item, task })))
    .sort((a, b) => b.at.localeCompare(a.at)).slice(0, 7)
  return <div className="space-y-5">
    <PageHeader title="Operations Overview" description="Track event preparation, team workload and work awaiting review." />
    <Metrics items={[
      { label: 'Active departments', value: active.length, to: paths.departments },
      { label: 'Total staff', value: data.people.length, to: paths.team },
      { label: 'Active events', value: data.events.filter((item) => ['Upcoming', 'Live'].includes(item.status)).length, to: paths.events },
      { label: 'Total tasks', value: data.tasks.length, to: paths.tasks },
      { label: 'Tasks in progress', value: data.tasks.filter((task) => task.status === 'In Progress').length },
      { label: 'Overdue tasks', value: data.tasks.filter(overdue).length },
      { label: 'Pending approvals', value: data.submissions.filter((item) => item.status === 'Pending').length, to: paths.approvals },
      { label: 'Completed tasks', value: data.tasks.filter((task) => task.status === 'Completed').length },
    ]} />
    <div className="grid gap-5 lg:grid-cols-2">
      <Section title="Department performance">
        <ul className="divide-y divide-gray-100">{active.map((item) => {
          const tasks = data.tasks.filter((task) => task.departmentId === item.id)
          const percent = completion(tasks)
          return <li key={item.id} className="py-3 text-sm">
            <div className="flex flex-wrap justify-between gap-1">
              <Link className={linkStyle} to={departmentPath(item.id)}>{item.name}</Link>
              <span className="text-gray-600">{tasks.filter((task) => task.status === 'Completed').length}/{tasks.length} complete</span>
            </div>
            <div className="mt-2 flex items-center gap-2"><progress className="h-2 w-full accent-primary-600" value={percent} max={100} aria-label={item.name + ' completion'} />
              <span>{percent}%</span></div>
          </li>
        })}</ul>
      </Section>
      <Section title="Upcoming deadlines"><TaskRows tasks={upcoming(data.tasks).slice(0, 6)} data={data} /></Section>
    </div>
    <Section title="Recent operational activity">
      <ul className="divide-y divide-gray-100">{activity.map((item) => <li className={rowStyle + ' text-sm'} key={item.id}>
        <div className="min-w-0 break-words"><Link className={linkStyle} to={taskPath(item.task.id)}>{item.task.title}</Link>
          <p className="text-gray-600">{personName(data, item.author)} · {item.text}</p></div>
        <time dateTime={item.at} className="text-gray-500">{dateLabel(item.at)}</time>
      </li>)}</ul>
    </Section>
  </div>
}
