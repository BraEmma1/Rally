import type { DepartmentWorkspace, PreviewPerson } from './departments/model'
import { dateIn, type Operations, type Status, type Task } from './operationsModel'

const additionalStaff = [
  'Kwame Asare', 'Akosua Boateng', 'Ama Addo', 'Kojo Owusu', 'Yaa Ofori', 'Kofi Appiah',
  'Abena Sarpong', 'Esi Anane', 'Nana Bediako', 'Afia Darko', 'Yaw Frimpong',
  'Adjoa Tetteh', 'Kweku Aidoo', 'Efua Quaye',
]

export function createOperations(base: DepartmentWorkspace): DepartmentWorkspace & Operations {
  const people = [...base.people, ...additionalStaff.map((name, i): PreviewPerson => ({
    id: 'sample-staff-' + i, name, role: 'Manager',
  }))]
  const events = base.events.filter((event) => ['sample-event-forum', 'sample-event-market', 'sample-event-showcase'].includes(event.id))
    .map((event, i) => ({ ...event, date: dateIn([9, 26, 55][i]), name: i === 0 ? 'Ghana Business and Innovation Summit' : event.name }))
  const departments = [...base.departments, {
    id: 'sample-production', organizationId: base.organizationId, name: 'Technical Production',
    description: 'Deliver venue technology and production support.',
    responsibilities: 'Coordinate audiovisual rehearsals, equipment and event-day technical support.',
    status: 'active' as const, lead: null, members: [], events: [],
  }].map((department, index) => {
    const newMembers = [[0, 1], [2, 3, 4], [5, 6], [7, 8, 9], [10, 11], [12, 13, 1]][index]
    const members = [...department.members, ...newMembers.map((id) => ({
      personId: 'sample-staff-' + id,
      responsibility: [
        'Venue setup and attendee check-in', 'Campaign delivery and community outreach', 'Signage and design production',
        'Speaker and guest coordination', 'Budget tracking and partner reporting', 'Equipment checks and rehearsal support',
      ][index],
    }))]
    return {
      ...department, members, status: 'active' as const,
      lead: department.lead ?? { personId: members[0].personId },
      events: [[0, 1], [0, 2], [0, 2], [0, 1], [0, 1, 2], [0, 1]][index].map((eventIndex) => ({ eventId: events[eventIndex].id })),
    }
  })

  const titles = [
    ['Prepare the event registration desk', 'Publish the venue run of show', 'Confirm the floor plan', 'Schedule check-in volunteers', 'Finalize attendee arrival instructions'],
    ['Publish social media campaigns', 'Prepare the launch email', 'Draft the press release', 'Schedule the campaign announcement', 'Share the attendee reminder'],
    ['Design promotional materials', 'Prepare entrance signage', 'Review sponsor logo placement', 'Deliver stage presentation templates', 'Export the social artwork'],
    ['Confirm keynote speakers', 'Collect speaker biographies', 'Arrange the speaker briefing', 'Review VIP arrival plans', 'Confirm accessibility requests'],
    ['Prepare the event budget', 'Confirm sponsor branding requirements', 'Review supplier quotes', 'Reconcile venue deposits', 'Draft sponsor follow-up materials'],
    ['Test audio and visual equipment', 'Confirm network availability', 'Run the stage rehearsal', 'Prepare the equipment inventory', 'Test the backup microphones'],
  ]
  const taskStatuses: Status[][] = [
    ['In Progress', 'In Review', 'Completed', 'To Do', 'Changes Requested'],
    ['In Review', 'Completed', 'To Do', 'In Progress', 'To Do'],
    ['In Progress', 'In Review', 'Changes Requested', 'To Do', 'Completed'],
    ['Completed', 'In Progress', 'To Do', 'In Review', 'To Do'],
    ['In Review', 'In Progress', 'Completed', 'To Do', 'Changes Requested'],
    ['To Do', 'Completed', 'In Progress', 'To Do', 'In Review'],
  ]
  const tasks: Task[] = departments.flatMap((department, index) => titles[index].map((title, offset) => {
    const id = 'sample-task-' + index + '-' + offset
    const person = department.members[offset % department.members.length]
    return {
      id, title, personId: person.personId, departmentId: index === 5 && offset === 3 ? '' : department.id,
      eventId: department.events[offset % department.events.length].eventId,
      description: person.responsibility + '. Coordinate with the event team, then submit the final materials and note any open items for review.',
      due: dateIn([-2, 2, 5, 12, 19][offset] + index), priority: offset === 0 ? 'High' : 'Normal',
      status: taskStatuses[index][offset],
      checklist: [
        { id: id + '-1', title: 'Confirm requirements with the event team', done: offset !== 3 },
        { id: id + '-2', title: 'Prepare final materials and review notes', done: ['Completed', 'In Review'].includes(taskStatuses[index][offset]) },
      ],
      activity: [{ id, text: 'Assigned ' + title.toLowerCase(), author: department.lead.personId, at: new Date().toISOString() }],
    }
  }))
  const submissions: Operations['submissions'] = tasks.flatMap((task) => {
    if (task.status === 'To Do' || task.status === 'In Progress') return []
    const status = task.status === 'Completed' ? 'Approved' : task.status === 'In Review' ? 'Pending' : 'Changes Requested'
    return [{
      id: task.id + '-submission', taskId: task.id, personId: task.personId, status,
      description: 'The working materials and checklist are ready for review. The attached handoff lists the final deliverables and outstanding questions.',
      attachments: [task.title.toLowerCase().replace(/ /g, '-') + '.pdf'],
      at: new Date().toISOString(),
      ...(status !== 'Pending' ? {
        reviewer: base.people[2].id, reviewedAt: new Date().toISOString(),
        feedback: status === 'Approved' ? 'Reviewed and ready for delivery.' : 'Please confirm the final details with the event lead and attach the revised handoff.',
      } : {}),
    }]
  })

  return { ...base, people, events, departments, tasks, submissions, invitations: [], personId: people[0].id }
}
