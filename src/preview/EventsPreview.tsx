import { useParams, useSearchParams } from 'react-router-dom'
import { PreviewLink as Link, useIsolatedDemo } from './previewRouting'
import { useDepartmentPreview } from './departments/DepartmentScope'
import { EventAnalytics } from './analytics/AnalyticsPreview'
import { LogisticsOverview } from './logistics/LogisticsPreview'
import { ProcurementOverview } from './procurement/ProcurementPreview'
import { FinanceOverview } from './finance/Reports'
import { Badge } from '@/components/ui/Badge'
import { PageHeader } from '@/components/ui/PageHeader'
import { completion, overdue, upcoming } from './operationsModel'
import { dateLabel, departmentPath, Empty, eventPath, linkStyle, Metrics, paths, personName, personPath, rowStyle, Section, submissionPath, TaskRows, toggleStyle, type PreviewProps } from './operationsUI'

const stages = ['Final preparation', 'Planning in progress', 'Early planning']
export default function EventsPreview({ data, sampleEventId: override }: PreviewProps & { sampleEventId?: string }) {
  const isolated = useIsolatedDemo()
  const { sampleEventId: routeId } = useParams()
  const sampleEventId = override ?? routeId
  const context = useDepartmentPreview()
  const extended = isolated || !!context?.unified
  const [params, setParams] = useSearchParams()
  const eventId = sampleEventId ?? ''
  const event = data.events.find((item) => item.id === eventId)
  const operations = params.get('tab') === 'operations'
  const finance = extended && params.get('tab') === 'finance'
  const procurement = extended && params.get('tab') === 'procurement'
  const logistics = extended && params.get('tab') === 'logistics'
  const analytics = extended && params.get('tab') === 'analytics'

  if (!sampleEventId) return <div className="space-y-5">
    <PageHeader title="Events" description="Explore the Accra Events Collective event portfolio." />
    <Section title="Sample events"><ul className="divide-y divide-gray-100">{data.events.map((item, index) => <li className={rowStyle} key={item.id}>
      <div><Link to={eventPath(item.id)} className={linkStyle}>{item.name}</Link>
        <p className="text-sm text-gray-600">{dateLabel(item.date)}</p></div>
      <Badge variant="primary">{stages[index]}</Badge>
    </li>)}</ul></Section>
    {!isolated && <Link className={linkStyle} to={paths.events + '?view=workspace'}>Open workspace events</Link>}
  </div>

  if (!event) return <Empty>Event unavailable. <Link className={linkStyle} to={paths.events}>Return to Events</Link></Empty>
  const departments = data.departments.filter((item) => item.events.some((assignment) => assignment.eventId === event.id))
  const tasks = data.tasks.filter((task) => task.eventId === event.id)
  const staff = data.people.filter((person) => departments.some((department) => department.members.some((member) => member.personId === person.id))
    || tasks.some((task) => task.personId === person.id))
  const pending = data.submissions.filter((item) => item.status === 'Pending' && tasks.some((task) => task.id === item.taskId))
  const late = tasks.filter(overdue)
  const stage = stages[data.events.indexOf(event)]

  const operationsPanel = <>
      <Metrics items={[
        { label: 'Overall readiness', value: completion(tasks) + '%' },
        { label: 'Event tasks', value: tasks.length },
        { label: 'Pending approvals', value: pending.length },
        { label: 'Overdue deliverables', value: late.length },
      ]} />
      <div className="grid gap-5 lg:grid-cols-2">
        <Section title="Assigned departments and leads">
          {!departments.length && <Empty>No departments assigned.</Empty>}
          <ul className="divide-y divide-gray-100">{departments.map((item) => {
            const departmentTasks = tasks.filter((task) => task.departmentId === item.id)
            const progress = completion(departmentTasks)
            return <li key={item.id} className="space-y-2 py-3 text-sm">
              <div className="flex flex-wrap justify-between gap-1"><Link className={linkStyle} to={departmentPath(item.id)}>{item.name}</Link>
                {item.lead ? <Link className={linkStyle} to={personPath(item.lead.personId)}>{personName(data, item.lead.personId)}</Link> : <span>Lead unassigned</span>}
              </div>
              <div className="flex items-center gap-2"><progress className="h-2 w-full accent-primary-600" value={progress} max={100} aria-label={item.name + ' completion'} />
                <span>{progress}%</span></div>
            </li>
          })}</ul>
        </Section>
        <Section title="Assigned staff">
          {!staff.length && <Empty>No staff assigned.</Empty>}
          <ul className="grid gap-2 text-sm sm:grid-cols-2">{staff.map((person) => <li key={person.id}>
            <Link className={linkStyle} to={personPath(person.id)}>{person.name}</Link>
          </li>)}</ul>
        </Section>
        <Section title="Upcoming deadlines"><TaskRows data={data} tasks={upcoming(tasks)} /></Section>
        <Section title="Overdue deliverables"><TaskRows data={data} tasks={late} /></Section>
        <Section title="Pending approvals">
          {!pending.length && <Empty>No pending approvals.</Empty>}
          <ul className="divide-y divide-gray-100">{pending.map((item) => <li className={rowStyle} key={item.id}>
            <Link className={linkStyle} to={submissionPath(item.id)}>{tasks.find((task) => task.id === item.taskId)?.title}</Link>
            <span className="text-sm text-gray-600">{personName(data, item.personId)}</span>
          </li>)}</ul>
        </Section>
      </div>
      <Section title="Event tasks"><TaskRows data={data} tasks={tasks} /></Section>
    </>
  if (override) return operationsPanel

  return <div className="space-y-5">
    <Link className={linkStyle} to={paths.events}>← Events</Link>
    <PageHeader title={event.name} description={dateLabel(event.date)} actions={<Badge variant="primary">{stage}</Badge>} />
    <nav aria-label="Event detail" className="flex flex-wrap gap-2 border-b border-gray-200">
      <button type="button" className={toggleStyle(!operations && !finance && !procurement && !logistics && !analytics)} aria-pressed={!operations && !finance && !procurement && !logistics && !analytics} onClick={() => setParams({})}>Overview</button>
      <button type="button" className={toggleStyle(operations)} aria-pressed={operations} onClick={() => setParams({ tab: 'operations' })}>Operations</button>
      {extended && <button type="button" className={toggleStyle(finance)} aria-pressed={finance} onClick={() => setParams({ tab: 'finance' })}>Finance</button>}
      {extended && <button type="button" className={toggleStyle(procurement)} aria-pressed={procurement} onClick={() => setParams({ tab: 'procurement' })}>Procurement</button>}
      {extended && <button type="button" className={toggleStyle(logistics)} aria-pressed={logistics} onClick={() => setParams({ tab: 'logistics' })}>Logistics</button>}
      {extended && <button type="button" className={toggleStyle(analytics)} aria-pressed={analytics} onClick={() => setParams({ tab: 'analytics' })}>Analytics</button>}
    </nav>
    {analytics ? <EventAnalytics data={data} eventId={event.id} /> : logistics ? <LogisticsOverview data={data} eventId={event.id} /> : procurement ? <ProcurementOverview data={data} eventId={event.id} /> : finance ? <FinanceOverview data={data} eventId={event.id} /> : operations ? operationsPanel : <Section title="Event overview">
      <p className="text-sm text-gray-700">{stage} · {departments.length} departments · {staff.length} assigned staff</p>
      <button className={linkStyle + ' mt-3 text-sm'} onClick={() => setParams({ tab: 'operations' })}>View event operations</button>
    </Section>}
  </div>
}
