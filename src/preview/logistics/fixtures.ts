import { dateIn, type Operations } from '../operationsModel'
import type { DepartmentWorkspace } from '../departments/model'
import type { LogisticsState } from './model'

export const emptyLogistics = (): LogisticsState => ({
  resources: [], allocations: [], venues: [], bookings: [], vehicles: [], transport: [], setup: [], incidents: [], taskIds: [],
})

export function createLogistics({ events, departments, people, tasks }: DepartmentWorkspace & Operations): LogisticsState {
  const [summit, market, showcase] = events
  const operations = departments[0].id
  const production = departments[5].id
  const vehicles = ['Sprinter passenger van', 'Tema delivery truck', 'Accra shuttle bus']
  return {
    resources: [
      { id: 'sample-logistics-chairs', name: 'Stackable conference chairs', category: 'Furniture', quantity: 420, usable: 400,
        condition: 'Limited', location: 'Tema warehouse A', details: 'Twenty chairs are awaiting repairs. Stack on trolleys for transport.' },
      { id: 'sample-logistics-mics', name: 'Wireless microphone kits', category: 'Audiovisual', quantity: 12, usable: 10,
        condition: 'Limited', location: 'Accra production store', details: 'Each kit includes a receiver, handheld mic and charging dock.' },
      { id: 'sample-logistics-banners', name: 'Reusable wayfinding frames', category: 'Branding', quantity: 30, usable: 30,
        condition: 'Good', location: 'Tema warehouse B', details: 'A1 frames with weighted bases for entrances and corridors.' },
      { id: 'sample-logistics-radios', name: 'Event crew radios', category: 'Equipment', quantity: 24, usable: 24,
        condition: 'Good', location: 'Accra production store', details: 'Pre-programmed crew channels and spare batteries.' },
      { id: 'sample-logistics-trunks', name: 'Cable transport trunks', category: 'Other', quantity: 6, usable: 0,
        condition: 'Maintenance', location: 'Tema repair bay', details: 'Replace damaged castors before dispatching.' },
    ],
    allocations: [
      { id: 'sample-logistics-summit-chairs', resourceId: 'sample-logistics-chairs', eventId: summit.id, departmentId: operations,
        quantity: 320, start: dateIn(7), end: dateIn(10), ready: false },
      { id: 'sample-logistics-summit-av', resourceId: 'sample-logistics-mics', eventId: summit.id, departmentId: production,
        quantity: 8, start: dateIn(7), end: dateIn(10), ready: true },
      { id: 'sample-logistics-market-banners', resourceId: 'sample-logistics-banners', eventId: market.id, departmentId: operations,
        quantity: 12, start: dateIn(24), end: dateIn(27), ready: false },
    ],
    venues: [{
      id: 'sample-logistics-venue-accra', name: 'Accra Harbour Events Centre', location: 'Osu, Accra',
      description: 'Conference venue with a covered loading bay and separate speaker entrance.',
      halls: [
        { id: 'sample-hall-harbour', name: 'Harbour Hall', capacity: 480, facilities: ['Loading bay', 'Accessible stage', 'Backup generator'],
          requirements: ['Confirm access with venue manager', 'Sign off stage and seating plan', 'Test backup power and Wi-Fi'] },
        { id: 'sample-hall-coast', name: 'Coast Studio', capacity: 110, facilities: ['Projector', 'Accessible entrance'],
          requirements: ['Confirm workshop layout', 'Test presentation equipment'] },
      ],
    }, {
      id: 'sample-logistics-venue-tema', name: 'Tema Foundry Pavilion', location: 'Community 1, Tema',
      description: 'Covered market pavilion with floor markings for exhibition stalls.',
      halls: [{ id: 'sample-hall-foundry', name: 'Foundry Pavilion', capacity: 280, facilities: ['Loading ramp', 'Vendor power points'],
        requirements: ['Mark vendor stall positions', 'Keep fire lanes clear'] }],
    }],
    bookings: [
      { id: 'sample-logistics-summit-hall', hallId: 'sample-hall-harbour', eventId: summit.id, attendees: 350,
        start: dateIn(8), end: dateIn(9), checked: [0] },
      { id: 'sample-logistics-market-hall', hallId: 'sample-hall-foundry', eventId: market.id, attendees: 220,
        start: dateIn(25), end: dateIn(26), checked: [0, 1] },
    ],
    vehicles,
    transport: [
      { id: 'sample-logistics-trip-summit', title: 'Summit equipment transfer', eventId: summit.id, vehicle: vehicles[0], driverId: people[1].id,
        pickup: 'Accra production store', destination: 'Harbour Hall loading bay', start: dateIn(8) + 'T07:30', end: dateIn(8) + 'T09:00', status: 'Scheduled' },
      { id: 'sample-logistics-trip-market', title: 'Market stall delivery run', eventId: market.id, vehicle: vehicles[1], driverId: people[6].id,
        pickup: 'Tema warehouse A', destination: 'Foundry Pavilion', start: dateIn(2) + 'T08:00', end: dateIn(2) + 'T10:00', status: 'Scheduled' },
    ],
    setup: [
      { id: 'sample-logistics-setup-summit', eventId: summit.id, title: 'Mark loading bay and crew entrance',
        at: dateIn(8) + 'T06:30', personId: people[0].id, departmentId: operations, done: true },
      { id: 'sample-logistics-setup-tech', eventId: summit.id, title: 'Confirm room handover with venue crew',
        at: dateIn(8) + 'T15:00', personId: people[3].id, departmentId: production, done: false },
      { id: 'sample-logistics-setup-market', eventId: market.id, title: 'Inspect unloading ramp and queue barriers',
        at: dateIn(25) + 'T07:00', personId: people[1].id, departmentId: operations, done: false },
      { id: 'sample-logistics-setup-showcase', eventId: showcase.id, title: 'Walk the exhibition floor with the venue team',
        at: dateIn(54) + 'T14:00', personId: people[4].id, departmentId: departments[2].id, done: false },
    ],
    incidents: [{ id: 'sample-logistics-incident-cables', eventId: summit.id, title: 'Spare power cables missing from kit',
      notes: 'Two cables were missing from the rehearsal inventory. Confirm replacements before load-in.', severity: 'Routine',
      personId: people[3].id, reportedBy: people[1].id, reportedAt: dateIn(-1) }],
    taskIds: tasks.filter((task) => ['sample-task-0-0', 'sample-task-0-1', 'sample-task-0-2', 'sample-task-5-0', 'sample-task-5-2'].includes(task.id))
      .map((task) => task.id),
  }
}
