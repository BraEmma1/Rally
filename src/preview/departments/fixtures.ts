import type { Department, DepartmentWorkspace } from './model'

// The selected Rally organization and user are lifecycle keys only. Their data
// never enters this workspace. Each new scope receives its own fictional seed.
export function createDepartmentWorkspace(): DepartmentWorkspace {
  const organizationId = 'sample-department-organization'
  const department = (fields: Omit<Department, 'organizationId'>): Department => ({ ...fields, organizationId })
  return {
    organizationId,
    people: [
      { id: 'sample-person-nadia', name: 'Nadia Mensah', role: 'Admin' },
      { id: 'sample-person-jordan', name: 'Jordan Okafor', role: 'Manager' },
      { id: 'sample-person-samira', name: 'Samira Chen', role: 'Owner' },
      { id: 'sample-person-eli', name: 'Eli Duarte de la Cruz-Santiago', role: 'Manager' },
      { id: 'sample-person-amara', name: 'Amara Bello', role: 'Manager' },
      { id: 'sample-person-devon', name: 'Devon Kwan', role: 'Admin' },
    ],
    events: [
      { id: 'sample-event-forum', name: 'Regional Founders Forum', date: '2027-02-18', status: 'Upcoming' },
      { id: 'sample-event-market', name: 'City Makers Market', date: '2027-03-06', status: 'Upcoming' },
      { id: 'sample-event-showcase', name: 'Community Design Showcase', date: '2027-04-10', status: 'Upcoming' },
      { id: 'sample-event-summit', name: 'Operations & Logistics Summit', date: '2027-05-20', status: 'Upcoming' },
      { id: 'sample-event-retreat', name: 'Partner Planning Retreat', date: '2026-10-23', status: 'Archived' },
    ],
    departments: [
      department({
        id: 'sample-event-operations', name: 'Event Operations', status: 'active',
        description: 'Coordinate schedules, venues, check-in, and on-site delivery.',
        responsibilities: 'Maintain the run of show and venue checklist.\nCoordinate setup, check-in, and on-site escalation.',
        lead: { personId: 'sample-person-nadia' },
        members: [
          { personId: 'sample-person-nadia', responsibility: 'Venue coordination and run of show' },
          { personId: 'sample-person-jordan', responsibility: 'Check-in and arrival logistics' },
          { personId: 'sample-person-eli', responsibility: 'On-site setup and equipment checks' },
        ],
        events: [{ eventId: 'sample-event-forum' }, { eventId: 'sample-event-market' }],
      }),
      department({
        id: 'sample-marketing', name: 'Marketing and Promotions', status: 'active',
        description: 'Plan campaigns and coordinate event communications.',
        responsibilities: 'Publish event announcements and track campaign milestones.',
        lead: { personId: 'sample-person-samira' },
        members: [
          { personId: 'sample-person-samira', responsibility: 'Campaign planning' },
          { personId: 'sample-person-amara', responsibility: 'Community outreach' },
        ],
        events: [{ eventId: 'sample-event-forum' }],
      }),
      department({
        id: 'sample-creative', name: 'Creative and Design', status: 'active',
        description: 'Prepare event artwork, signage, and presentation assets.',
        responsibilities: 'Deliver production-ready assets and maintain the asset checklist.',
        lead: null,
        members: [{ personId: 'sample-person-amara', responsibility: 'Signage and print artwork' }],
        events: [{ eventId: 'sample-event-showcase' }],
      }),
      department({
        id: 'sample-guest-relations', name: 'Guest Relations', status: 'active',
        description: 'Support guests, speakers, and accessibility requests.',
        responsibilities: 'Coordinate arrival information and respond to guest requests.',
        lead: null, members: [], events: [],
      }),
      department({
        id: 'sample-finance', name: 'Finance and Administration', status: 'archived',
        description: 'Maintain the event budget and supplier paperwork.',
        responsibilities: 'Keep supplier records and track approved event expenses.',
        lead: { personId: 'sample-person-devon' },
        members: [{ personId: 'sample-person-devon', responsibility: 'Expense tracking' }],
        events: [{ eventId: 'sample-event-retreat' }],
      }),
    ],
  }
}
