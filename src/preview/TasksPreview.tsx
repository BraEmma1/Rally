import { useEffect, useState, type FormEvent } from 'react'
import { useParams } from 'react-router-dom'
import { PreviewLink as Link, usePreviewNavigate } from './previewRouting'
import { Button } from '@/components/ui/Button'
import { Input, Label, Select, Textarea } from '@/components/ui/Input'
import { PageHeader } from '@/components/ui/PageHeader'
import { PreviewSheet } from './departments/DepartmentDialogs'
import { overdue, priorities, statuses, type Status, type Task, type TaskAction, type TaskFields } from './operationsModel'
import type { TaskWorkspace } from '@/lib/tasks'
import {
  dateLabel, departmentName, departmentPath, Empty, eventName, eventPath, linkStyle, Metrics, paths, personName,
  personPath, rowStyle, Section, submissionPath, taskPath, TaskRows, TaskStatus, toggleStyle,
} from './operationsUI'

export interface TaskViewProps {
  data: TaskWorkspace
  operate: (action: TaskAction) => void | Promise<boolean>
  live?: {
    approvals: boolean
    pending: boolean
    error: string
    canCreate: boolean
    canManage: (task: Task) => boolean
    canProgress: (task: Task) => boolean
    requiresEvent: boolean
    loadEligibleAssignees: (organizationId: string, departmentId: string, eventId: string) => Promise<string[]>
  }
}

export default function TasksPreview(props: TaskViewProps) {
  const { taskId } = useParams()
  const navigate = usePreviewNavigate()
  const task = props.data.tasks.find((item) => item.id === taskId)
  if (!taskId) return <TaskDirectory {...props} />
  if (taskId === 'new' && (!props.live || props.live.canCreate)) return <TaskEditor {...props} onClose={() => navigate(paths.tasks)} />
  if (!task) return <Empty>{props.live ? 'Task unavailable or access denied.' : 'Task unavailable.'} <Link className={linkStyle} to={paths.tasks}>Return to Tasks</Link></Empty>
  return <TaskDetail key={task.id} task={task} {...props} />
}

function TaskDirectory({ data, operate, live }: TaskViewProps) {
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('')
  const [department, setDepartment] = useState('')
  const [eventId, setEventId] = useState('')
  const [priority, setPriority] = useState('')
  const [board, setBoard] = useState(false)
  const [creating, setCreating] = useState(false)
  const tasks = data.tasks.filter((task) => (!status || task.status === status) &&
    (!department || (department === 'none' ? !task.departmentId : task.departmentId === department)) &&
    (!eventId || task.eventId === eventId) && (!priority || task.priority === priority) &&
    [task.title, task.description, personName(data, task.personId)].some((text) => text.toLowerCase().includes(query.trim().toLowerCase())))
  return <div className="space-y-5">
    <PageHeader title="Tasks" description="Plan deliverables and track progress across events."
      actions={(!live || live.canCreate) && <Button onClick={() => setCreating(true)}>Create task</Button>} />
    <Metrics items={[
      { label: 'Total tasks', value: data.tasks.length },
      { label: 'In progress', value: data.tasks.filter((task) => task.status === 'In Progress').length },
      { label: 'In review', value: data.tasks.filter((task) => task.status === 'In Review').length },
      { label: 'Overdue', value: data.tasks.filter(overdue).length },
    ]} />
    <div className="flex flex-wrap items-center justify-between gap-3">
      <Input className="max-w-sm" aria-label="Search tasks" placeholder="Search tasks or assignees" value={query} onChange={(event) => setQuery(event.target.value)} />
      <div aria-label="Task view" role="group" className="flex gap-1 rounded-lg border border-gray-200 bg-white p-1">
        <button type="button" className={toggleStyle(!board)} aria-pressed={!board} onClick={() => setBoard(false)}>List</button>
        <button type="button" className={toggleStyle(board)} aria-pressed={board} onClick={() => setBoard(true)}>Board</button>
      </div>
    </div>
    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      <Select aria-label="Task status filter" value={status} onChange={(event) => setStatus(event.target.value)}>
        <option value="">All statuses</option>{statuses.map((item) => <option key={item}>{item}</option>)}
      </Select>
      <Select aria-label="Task department filter" value={department} onChange={(event) => setDepartment(event.target.value)}>
        <option value="">All departments</option><option value="none">No department</option>
        {data.departments.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
      </Select>
      <Select aria-label="Task event filter" value={eventId} onChange={(event) => setEventId(event.target.value)}>
        <option value="">All events</option>{data.events.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
      </Select>
      <Select aria-label="Task priority filter" value={priority} onChange={(event) => setPriority(event.target.value)}>
        <option value="">All priorities</option>{priorities.map((item) => <option key={item}>{item}</option>)}
      </Select>
    </div>
    {board ? <div aria-label="Task board" className="grid grid-cols-[repeat(5,minmax(11rem,1fr))] gap-2 overflow-x-auto pb-2">
      {statuses.map((item) => <BoardColumn key={item} status={item} tasks={tasks.filter((task) => task.status === item)} data={data} />)}
    </div> : <Section title={tasks.length + (tasks.length === 1 ? ' task' : ' tasks')}><TaskRows tasks={tasks} data={data} /></Section>}
    {creating && <TaskEditor data={data} operate={operate} live={live} onClose={() => setCreating(false)} />}
  </div>
}

function BoardColumn({ status, tasks, data }: { status: Status; tasks: Task[]; data: TaskWorkspace }) {
  return <section className="space-y-2 rounded-lg border border-gray-200 bg-gray-100 p-2">
    <h2 className="px-1 py-1 text-sm font-semibold text-gray-800">{status} <span className="ml-1 text-gray-500">{tasks.length}</span></h2>
    {tasks.map((task) => <div key={task.id} className="space-y-1 rounded-md border border-gray-200 bg-white p-3 text-sm">
      <Link to={taskPath(task.id)} className={linkStyle}>{task.title}</Link>
      <p className="text-gray-600">{personName(data, task.personId)}</p>
      <p className={overdue(task) ? 'text-error-700' : 'text-gray-600'}>{dateLabel(task.due)} · {task.priority}</p>
    </div>)}
  </section>
}

function TaskEditor({ task, data, operate, live, onClose }: TaskViewProps & { task?: Task; onClose: () => void }) {
  const navigate = usePreviewNavigate()
  const [error, setError] = useState('')
  const [attempted, setAttempted] = useState(false)
  const [createId] = useState(() => crypto.randomUUID())
  const [departmentId, setDepartmentId] = useState(task?.departmentId ?? '')
  const [eventId, setEventId] = useState(task?.eventId ?? '')
  const [personId, setPersonId] = useState(task?.personId ?? '')
  const [retry, setRetry] = useState(0)
  const [loaded, setLoaded] = useState<{ key: string; ids: string[]; failed?: boolean }>()
  const eligibilityKey = JSON.stringify([departmentId, eventId, retry])
  const loadEligible = live?.loadEligibleAssignees
  const requiresEvent = live?.requiresEvent ?? false
  const assignmentLocked = task?.status === 'In Review'
  const departmentAllowed = (department: TaskWorkspace['departments'][number], selectedEvent: string) =>
    !requiresEvent || department.events.some((entry) => entry.eventId === selectedEvent)
  const eligible = loaded?.key === eligibilityKey ? loaded : undefined
  const canLoadStaff = !!live && !assignmentLocked && (!requiresEvent || !!eventId)
  const historicalPerson = !!task?.personId && departmentId === task.departmentId && eventId === task.eventId
  const invalidPerson = !!live && !!personId && personId !== (historicalPerson ? task?.personId : undefined) &&
    !eligible?.ids.includes(personId)

  useEffect(() => {
    if (!canLoadStaff || !loadEligible) return
    let current = true
    loadEligible(data.organizationId, departmentId, eventId).then(
      (ids) => { if (current) setLoaded({ key: eligibilityKey, ids }) },
      () => { if (current) setLoaded({ key: eligibilityKey, ids: [], failed: true }) },
    )
    return () => { current = false }
  }, [canLoadStaff, loadEligible, data.organizationId, departmentId, eventId, eligibilityKey])

  const people = live ? data.people.filter((person) => eligible?.ids.includes(person.id) ||
    (historicalPerson && person.id === task?.personId)) : data.people
  const departments = data.departments.filter((department) =>
    department.id === task?.departmentId || (department.status === 'active' && departmentAllowed(department, eventId)))

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (invalidPerson || (requiresEvent && !eventId)) return
    const fields = new FormData(event.currentTarget)
    const value = (name: string) => String(fields.get(name) ?? '').trim()
    const values: TaskFields = {
      title: value('title'), description: value('description'), departmentId: live ? departmentId : value('department'),
      personId: live ? personId : assignmentLocked ? task.personId : value('assignee'),
      eventId: live ? eventId : value('event'), priority: value('priority') as TaskFields['priority'], due: value('due'),
    }
    if (!values.title || (!live && !values.description)) {
      setError('Enter a title and instructions.')
      return
    }
    if (!live && !values.departmentId && !values.personId) {
      setError('Assign the task to a department or a staff member.')
      return
    }
    const id = task?.id ?? createId
    setError('')
    setAttempted(true)
    if (await operate({ type: 'save', id, fields: values }) === false) return
    onClose()
    if (!task) navigate(taskPath(id))
  }
  return <PreviewSheet title={task ? 'Edit task' : 'Create task'} onClose={() => { if (!live?.pending) onClose() }}>
    <form className="space-y-4" onSubmit={save}>
      <div><Label htmlFor="task-title">Task title</Label><Input id="task-title" name="title" required maxLength={140} defaultValue={task?.title} data-preview-focus /></div>
      <div><Label htmlFor="task-description">Description and instructions</Label>
        <Textarea id="task-description" name="description" required={!live} rows={4} defaultValue={task?.description} /></div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div><Label htmlFor="task-department">Department</Label><Select id="task-department" name="department"
          defaultValue={live ? undefined : task?.departmentId ?? ''} value={live ? departmentId : undefined}
          disabled={!!live && (assignmentLocked || (requiresEvent && !eventId))} onChange={(event) => setDepartmentId(event.target.value)}>
          <option value="">No department</option>{task?.departmentId && !data.departments.some((item) => item.id === task.departmentId) &&
            <option value={task.departmentId}>Department unavailable</option>}{departments
            .map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </Select></div>
        <div><Label htmlFor="task-assignee">Assignee</Label><Select id="task-assignee" name="assignee"
          defaultValue={live ? undefined : task?.personId ?? ''} value={live ? personId : undefined}
          disabled={assignmentLocked || (!!live && requiresEvent && !eventId)} onChange={(event) => setPersonId(event.target.value)}>
          <option value="">No individual assignee</option>
          {live && personId && !people.some((item) => item.id === personId) &&
            <option value={personId}>{personName(data, personId)}</option>}
          {people.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </Select>
        {canLoadStaff && !eligible && <p role="status" className="mt-1 text-sm text-gray-600">Loading eligible staff…</p>}
        {canLoadStaff && eligible?.failed && <div className="mt-1 text-sm">
          <p role="alert">Could not load eligible staff.</p>
          <Button size="sm" variant="secondary" type="button" onClick={() => setRetry((value) => value + 1)}>Retry staff list</Button>
        </div>}
        {invalidPerson && eligible && !eligible.failed && <p role="alert" className="mt-1 text-sm text-error-700">
          Choose an eligible staff member or clear the individual assignment.
        </p>}
        {requiresEvent && departmentId && canLoadStaff && eligible && !eligible.failed && <p className="mt-1 text-sm text-gray-600">
          You can select yourself if eligible. An owner or admin can select other department members.
        </p>}
        </div>
        <div><Label htmlFor="task-event">Event</Label><Select id="task-event" name="event"
          defaultValue={live ? undefined : task?.eventId ?? ''} value={live ? eventId : undefined}
          disabled={!!live && !!task} required={requiresEvent} onChange={(event) => {
            const next = event.target.value
            setEventId(next)
            const selected = departments.find((department) => department.id === departmentId)
            if (selected && !departmentAllowed(selected, next)) setDepartmentId('')
          }}>
          <option value="">{live?.requiresEvent ? 'Select an event' : 'No event'}</option>{data.events.filter((item) => !live || item.status !== 'Archived')
            .map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </Select></div>
        <div><Label htmlFor="task-priority">Priority</Label><Select id="task-priority" name="priority" defaultValue={task?.priority ?? 'Normal'}>
          {priorities.map((item) => <option key={item}>{item}</option>)}
        </Select></div>
        <div><Label htmlFor="task-due">Due date</Label><Input id="task-due" name="due" type="date" defaultValue={task?.due} /></div>
      </div>
      {(error || (attempted && live?.error)) && <p role="alert" className="text-sm text-error-700">{error || live?.error}</p>}
      <Button type="submit" disabled={live?.pending || invalidPerson || (requiresEvent && !eventId)}>{live?.pending ? 'Saving…' : task ? 'Save task' : 'Create task'}</Button>
    </form>
  </PreviewSheet>
}

export function TextAction({ label, button, onSave, pending }: {
  label: string; button: string; onSave: (text: string) => void | Promise<boolean>; pending?: boolean
}) {
  const [text, setText] = useState('')
  return <form className="space-y-2" onSubmit={async (event) => {
    event.preventDefault()
    if (!pending && text.trim() && await onSave(text.trim()) !== false) setText('')
  }}>
    <Input aria-label={label} placeholder={label} required disabled={pending} value={text} onChange={(event) => setText(event.target.value)} />
    <Button type="submit" size="sm" variant="secondary" disabled={pending || !text.trim()}>{button}</Button>
  </form>
}

export function TaskDetail({ task, data, operate, live, personal = false }: TaskViewProps & { task: Task; personal?: boolean }) {
  const [editing, setEditing] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const history = data.submissions.filter((item) => item.taskId === task.id)
  const latest = history[0]
  const isAssignee = task.personId === data.personId
  const canManage = live ? live.canManage(task) : !personal
  const canProgress = live ? live.canProgress(task) : true
  const checklistOpen = canProgress && !['Completed', 'In Review'].includes(task.status)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const text = String(form.get('description')).trim()
    if (!text) return
    const attachments = String(form.get('attachments') ?? '').split(live ? /\r?\n/ : ',').map((item) => item.trim()).filter(Boolean)
    if (await operate({ type: 'submit', id: task.id, text, attachments, previousSubmissionId: latest?.id }) === false) return
    setSubmitting(false)
  }
  return <div className="space-y-5">
    <Link className={linkStyle} to={personal ? paths.mine : paths.tasks}>← {personal ? 'My Tasks' : 'Tasks'}</Link>
    <PageHeader title={task.title} actions={<>
      <TaskStatus status={task.status} />
      {!personal && canManage && <Button variant="secondary" disabled={live?.pending} onClick={() => setEditing(true)}>Edit task</Button>}
      {task.status === 'To Do' && canProgress && (isAssignee || canManage) &&
        <Button disabled={live?.pending} onClick={() => operate({ type: 'status', id: task.id, status: 'In Progress' })}>Start task</Button>}
      {task.status === 'In Progress' && !personal && canManage &&
        <Button variant="secondary" disabled={live?.pending} onClick={() => operate({ type: 'status', id: task.id, status: 'To Do' })}>Move to To Do</Button>}
      {(!live || (live.approvals && canProgress)) && isAssignee && ['In Progress', 'Changes Requested'].includes(task.status) &&
        <Button onClick={() => setSubmitting(true)}>{task.status === 'Changes Requested' ? 'Resubmit for review' : 'Submit for review'}</Button>}
    </>} />
    {latest?.status === 'Changes Requested' && <div role="status" className="rounded-md border border-warning-200 bg-warning-50 p-4 text-sm text-warning-800">
      <strong>Reviewer feedback</strong><p className="mt-1 whitespace-pre-wrap break-words">{latest.feedback}</p>
    </div>}
    <div className="grid gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <Section title="Instructions">
        <p className="whitespace-pre-wrap break-words text-sm text-gray-700">{task.description}</p>
      </Section>
      <Section title="Assignment">
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm">
          <dt className="text-gray-500">Department</dt><dd>{task.departmentId && !live ? <Link className={linkStyle} to={departmentPath(task.departmentId)}>{departmentName(data, task.departmentId)}</Link> : departmentName(data, task.departmentId)}</dd>
          <dt className="text-gray-500">Assignee</dt><dd>{task.personId && !live ? <Link className={linkStyle} to={personPath(task.personId)}>{personName(data, task.personId)}</Link> : personName(data, task.personId)}</dd>
          <dt className="text-gray-500">Event</dt><dd>{task.eventId ? <Link className={linkStyle} to={live ? paths.events + '/' + task.eventId : eventPath(task.eventId)}>{eventName(data, task.eventId)}</Link> : 'No event'}</dd>
          <dt className="text-gray-500">Priority</dt><dd>{task.priority}</dd>
          <dt className="text-gray-500">Due date</dt><dd className={overdue(task) ? 'font-medium text-error-700' : ''}>{dateLabel(task.due)}{overdue(task) && ' · Overdue'}</dd>
        </dl>
      </Section>
    </div>
    <div className="grid gap-5 lg:grid-cols-2">
      <Section title={'Checklist · ' + task.checklist.filter((item) => item.done).length + '/' + task.checklist.length}>
        <ul className="mb-3 divide-y divide-gray-100">{task.checklist.map((item) => <li key={item.id} className="py-2">
          <label className="flex items-start gap-2 text-sm text-gray-700"><input type="checkbox" className="mt-0.5 accent-primary-600"
            checked={item.done} disabled={!checklistOpen || live?.pending}
            onChange={(event) => operate({ type: 'check', id: task.id, itemId: item.id, done: event.target.checked })} />{item.title}</label>
        </li>)}</ul>
        {checklistOpen &&
          <TextAction label="New checklist item" button="Add item" pending={live?.pending} onSave={(text) => operate({ type: 'check-add', id: task.id, text })} />}
      </Section>
      {(!live || live.approvals) && <Section title="Submission history">
        {!history.length && <Empty>No submissions yet.</Empty>}
        <ul className="divide-y divide-gray-100">{history.map((item) => <li key={item.id} className={rowStyle}>
          <Link className={linkStyle} to={submissionPath(item.id)}>{item.version ? 'Version ' + item.version + ' · ' : ''}{dateLabel(item.at)} · {item.status}</Link>
          <span className="text-sm text-gray-600">{personName(data, item.personId)}</span>
        </li>)}</ul>
      </Section>}
    </div>
    <Section title="Comments and activity">
      {canProgress && (!live || !personal || checklistOpen) && <TextAction pending={live?.pending} label={personal ? 'Progress update' : 'Write a comment'} button={personal ? 'Post progress update' : 'Post comment'}
        onSave={(text) => operate({ type: personal ? 'progress' : 'comment', id: task.id, text })} />}
      <ul className="mt-3 divide-y divide-gray-100">{task.activity.map((item) => <li key={item.id} className="py-3 text-sm">
        <p className="break-words">{item.text}</p><p className="mt-0.5 text-gray-500">{live && !item.author ? 'System' : personName(data, item.author)} · {dateLabel(item.at)}</p>
      </li>)}</ul>
    </Section>
    {editing && canManage && <TaskEditor task={task} data={data} operate={operate} live={live} onClose={() => setEditing(false)} />}
    {submitting && <PreviewSheet title="Submit work for review" onClose={() => { if (!live?.pending) setSubmitting(false) }}>
      <form className="space-y-4" onSubmit={submit}>
        <div><Label htmlFor="submit-description">Submitted work description</Label>
          <Textarea id="submit-description" name="description" required maxLength={live ? 8000 : undefined} rows={4} data-preview-focus /></div>
        {live ? <div><Label htmlFor="submit-attachments">Supporting links</Label>
          <Textarea id="submit-attachments" name="attachments" rows={3} aria-describedby="submission-link-help" />
          <p id="submission-link-help" className="mt-1 text-sm text-gray-600">
            Add one HTTPS link per line, up to 10. Use links without query strings or fragments. Set file access in the source service.
          </p></div> : <div><Label htmlFor="submit-attachments">Simulated attachment names</Label>
          <Input id="submit-attachments" name="attachments" placeholder="handoff.pdf, checklist.xlsx" /></div>}
        {live?.error && <p role="alert" className="text-sm text-error-700">{live.error}</p>}
        <Button type="submit" disabled={live?.pending}>{live?.pending ? 'Sending…' : 'Send for review'}</Button>
      </form>
    </PreviewSheet>}
  </div>
}
