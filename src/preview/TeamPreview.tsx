import { useState, type FormEvent } from 'react'
import { useParams } from 'react-router-dom'
import { PreviewLink as Link } from './previewRouting'
import { Avatar } from '@/components/ui/Avatar'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Input, Label, Select } from '@/components/ui/Input'
import { PageHeader } from '@/components/ui/PageHeader'
import { PreviewSheet } from './departments/DepartmentDialogs'
import { overdue } from './operationsModel'
import { departmentName, departmentPath, Empty, eventPath, linkStyle, Metrics, paths, personPath, rowStyle, Section, TaskRows, type PreviewProps } from './operationsUI'

export default function TeamPreview(props: PreviewProps) {
  const { personId } = useParams()
  return personId ? <StaffDetail key={personId} personId={personId} {...props} /> : <TeamDirectory {...props} />
}

function TeamDirectory({ data, operate }: PreviewProps) {
  const [query, setQuery] = useState('')
  const [departmentId, setDepartmentId] = useState('')
  const [inviting, setInviting] = useState(false)
  const department = data.departments.find((item) => item.id === departmentId)
  const people = data.people.filter((person) => person.name.toLowerCase().includes(query.trim().toLowerCase()) &&
    (!department || department.members.some((member) => member.personId === person.id)))
  const open = data.tasks.filter((task) => !!task.personId && task.status !== 'Completed')
  const [invitationError, setInvitationError] = useState('')

  function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const name = String(fields.get('name')).trim()
    const email = String(fields.get('email')).trim().toLowerCase()
    if (!name || data.invitations.some((item) => item.email === email)) {
      setInvitationError(name ? 'An invitation already exists for this email.' : 'Enter a staff name.')
      return
    }
    operate({ type: 'invite', name, email, departmentId: String(fields.get('department')) })
    setInviting(false)
  }

  return <div className="space-y-5">
    <PageHeader title="Team" description="Manage staff, department responsibilities and workload."
      actions={<Button onClick={() => { setInvitationError(''); setInviting(true) }}>Invite staff</Button>} />
    <Metrics items={[
      { label: 'Staff', value: data.people.length }, { label: 'Open assigned tasks', value: open.length },
      { label: 'Overdue assignments', value: open.filter(overdue).length },
      { label: 'Simulated invitations', value: data.invitations.length },
    ]} />
    <Section title="Staff directory">
      <div className="mb-2 grid gap-3 sm:grid-cols-2">
        <Input aria-label="Search staff" placeholder="Search staff" value={query} onChange={(event) => setQuery(event.target.value)} />
        <Select aria-label="Filter staff by department" value={departmentId} onChange={(event) => setDepartmentId(event.target.value)}>
          <option value="">All departments</option>
          {data.departments.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </Select>
      </div>
      {people.length === 0 && <Empty>No staff match these filters.</Empty>}
      <ul className="divide-y divide-gray-100">
        {people.map((person) => {
          const memberships = data.departments.filter((item) => item.members.some((member) => member.personId === person.id))
          const tasks = open.filter((task) => task.personId === person.id)
          return <li key={person.id} className={rowStyle}>
            <div className="flex min-w-0 items-center gap-3">
              <Avatar name={person.name} size="sm" />
              <div className="min-w-0 break-words">
                <Link className={linkStyle} to={personPath(person.id)}>{person.name}</Link>
                <p className="text-sm text-gray-600">{memberships.map((item) => item.name).join(' · ') || 'No departments'}</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2"><Badge>{tasks.length} open</Badge>
              {tasks.some(overdue) && <Badge variant="warning">{tasks.filter(overdue).length} overdue</Badge>}
            </div>
          </li>
        })}
      </ul>
    </Section>
    {!!data.invitations.length && <Section title="Simulated invitations">
      <ul className="divide-y divide-gray-100">{data.invitations.map((item) => <li key={item.email} className={rowStyle}>
        <div className="min-w-0 break-words"><strong>{item.name}</strong><p className="text-sm text-gray-600">{item.email} · {departmentName(data, item.departmentId)}</p></div>
        <Badge variant="warning">Pending</Badge>
      </li>)}</ul>
    </Section>}
    {inviting && <PreviewSheet title="Invite staff" onClose={() => setInviting(false)}>
      <form onSubmit={invite} className="space-y-4">
        <p className="text-sm text-gray-600">This invitation is simulated. No email is sent.</p>
        <div><Label htmlFor="invite-name">Full name</Label><Input id="invite-name" name="name" required data-preview-focus /></div>
        <div><Label htmlFor="invite-email">Email address</Label><Input id="invite-email" name="email" type="email" required /></div>
        <div><Label htmlFor="invite-department">Department</Label><Select id="invite-department" name="department">
          <option value="">No department</option>{data.departments.filter((item) => item.status === 'active')
            .map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </Select></div>
        {invitationError && <p role="alert" className="text-sm text-error-700">{invitationError}</p>}
        <Button type="submit">Create simulated invitation</Button>
      </form>
    </PreviewSheet>}
  </div>
}

function StaffDetail({ data, personId }: PreviewProps & { personId: string }) {
  const person = data.people.find((item) => item.id === personId)
  if (!person) return <Empty>Staff member unavailable. <Link to={paths.team} className={linkStyle}>Return to Team</Link></Empty>
  const memberships = data.departments.filter((item) => item.members.some((member) => member.personId === personId))
  const tasks = data.tasks.filter((task) => task.personId === personId)
  const events = data.events.filter((event) => tasks.some((task) => task.eventId === event.id)
    || memberships.some((department) => department.events.some((assignment) => assignment.eventId === event.id)))
  return <div className="space-y-5">
    <Link className={linkStyle} to={paths.team}>← Team</Link>
    <PageHeader title={person.name} description="Staff responsibilities and assignments" />
    <Metrics items={[
      { label: 'Departments', value: memberships.length },
      { label: 'Open tasks', value: tasks.filter((task) => task.status !== 'Completed').length },
      { label: 'Overdue', value: tasks.filter(overdue).length },
      { label: 'Completed', value: tasks.filter((task) => task.status === 'Completed').length },
    ]} />
    <div className="grid gap-5 lg:grid-cols-2">
      <Section title="Department memberships">
        {memberships.length === 0 && <Empty>No department memberships.</Empty>}
        <ul className="divide-y divide-gray-100">{memberships.map((item) => <li key={item.id} className={rowStyle}>
          <div><Link className={linkStyle} to={departmentPath(item.id)}>{item.name}</Link>
            <p className="text-sm text-gray-600">{item.members.find((member) => member.personId === personId)?.responsibility || 'No responsibilities recorded'}</p></div>
          <Badge>{item.lead?.personId === personId ? 'Department lead' : 'Member'}</Badge>
        </li>)}</ul>
      </Section>
      <Section title="Assigned events">
        {events.length === 0 && <Empty>No assigned events.</Empty>}
        <ul className="divide-y divide-gray-100">{events.map((event) => <li key={event.id} className={rowStyle}>
          <Link className={linkStyle} to={eventPath(event.id)}>{event.name}</Link>
          <Badge>{tasks.some((task) => task.eventId === event.id) ? 'Task assignment' : 'Department assignment'}</Badge>
        </li>)}</ul>
      </Section>
    </div>
    <Section title="Assigned tasks"><TaskRows tasks={tasks} data={data} /></Section>
  </div>
}
