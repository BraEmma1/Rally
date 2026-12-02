import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createDepartmentWorkspace } from '../src/preview/departments/fixtures.ts'
import {
  changeDepartments, departmentTotals, validateDepartmentName, visibleDepartments,
} from '../src/preview/departments/model.ts'

const fields = { name: ' Technical   Support ', description: ' Help the team ', responsibilities: ' Check audio ' }

test('creates an active department without requiring membership or a lead, then edits it', () => {
  const original = createDepartmentWorkspace()
  const created = changeDepartments(original, { type: 'save', id: 'sample-new', fields })
  const department = created.departments.find((row) => row.id === 'sample-new')
  assert.deepEqual(department, {
    id: 'sample-new', organizationId: original.organizationId,
    name: 'Technical Support', description: 'Help the team', responsibilities: 'Check audio',
    status: 'active', lead: null, members: [], events: [],
  })
  assert.equal(original.departments.length, 5)
  const edited = changeDepartments(created, { type: 'save', id: 'sample-new', fields: { ...fields, name: 'Production Support' } })
  assert.equal(edited.departments.find((row) => row.id === 'sample-new').name, 'Production Support')
})

test('validates normalized duplicates among both active and archived departments', () => {
  const data = createDepartmentWorkspace()
  assert.match(validateDepartmentName(data.departments, ' ', ''), /Enter/)
  assert.match(validateDepartmentName(data.departments, 'a'.repeat(121), ''), /120 characters/)
  for (const name of [' EVENT  operations ', ' finance AND Administration ']) {
    assert.match(validateDepartmentName(data.departments, name, ''), /already exists/)
    assert.equal(changeDepartments(data, { type: 'save', id: 'sample-new', fields: { ...fields, name } }), data)
  }
  assert.equal(validateDepartmentName(data.departments, ' EVENT operations ', 'sample-event-operations'), null)
})

test('filters by status and text and counts shared members once', () => {
  const { departments } = createDepartmentWorkspace()
  assert.deepEqual(departmentTotals(departments), { total: 5, active: 4, members: 6 })
  assert.deepEqual(visibleDepartments(departments, '  paperwork ', 'archived').map((row) => row.name), ['Finance and Administration'])
  assert.equal(visibleDepartments(departments, 'paperwork', 'active').length, 0)
  assert.equal(visibleDepartments(departments, 'no results', 'all').length, 0)
})

test('adds multiple valid members once and clears a lead vacancy without changing the roster', () => {
  const data = createDepartmentWorkspace()
  const id = 'sample-event-operations'
  const jordan = 'sample-person-jordan'
  const amara = 'sample-person-amara'
  const samira = 'sample-person-samira'
  const nadia = 'sample-person-nadia'
  const added = changeDepartments(data, { type: 'add-members', id, personIds: [jordan, amara, samira, amara, 'not-in-organization'], responsibility: 'Operations support' })
  let department = added.departments.find((row) => row.id === id)
  assert.equal(department.members.length, 5)
  assert.deepEqual(department.members.filter((row) => [amara, samira].includes(row.personId)), [
    { personId: samira, responsibility: 'Operations support' },
    { personId: amara, responsibility: 'Operations support' },
  ])
  assert.equal(changeDepartments(added, { type: 'lead', id, personId: 'sample-person-devon' }), added)
  assert.equal(department.lead.personId, nadia)
  const replaced = changeDepartments(added, { type: 'lead', id, personId: jordan })
  department = replaced.departments.find((row) => row.id === id)
  assert.deepEqual(department.lead, { personId: jordan })
  assert.equal(department.members.length, 5)
  const removed = changeDepartments(replaced, { type: 'remove-member', id, personId: jordan })
  department = removed.departments.find((row) => row.id === id)
  assert.equal(department.lead, null)
  assert.equal(department.members.length, 4)
  assert.deepEqual(removed.people, data.people)
  assert.deepEqual(department.events, data.departments.find((row) => row.id === id).events)
  assert.ok(removed.departments.find((row) => row.id === 'sample-marketing').members.some((m) => m.personId === amara))
})

test('adds eligible event assignments without duplicates or changing the underlying event', () => {
  const data = createDepartmentWorkspace()
  const id = 'sample-event-operations'
  const forum = 'sample-event-forum'
  const showcase = 'sample-event-showcase'
  const assigned = changeDepartments(data, {
    type: 'add-events', id, eventIds: [forum, showcase, showcase, 'sample-event-retreat', 'invalid'],
  })
  assert.deepEqual(assigned.departments[0].events.map((row) => row.eventId), [forum, 'sample-event-market', showcase])
  const removed = changeDepartments(assigned, { type: 'remove-event', id, eventId: forum })
  assert.ok(removed.events.some((event) => event.id === forum))
  assert.ok(removed.departments[1].events.some((row) => row.eventId === forum))
  assert.equal(removed.departments[0].events.length, 2)
})

test('archive preserves history, prevents mutations and restores the original active department', () => {
  const data = createDepartmentWorkspace()
  const id = 'sample-event-operations'
  const archived = changeDepartments(data, { type: 'status', id, status: 'archived' })
  assert.deepEqual(archived.departments[0], { ...data.departments[0], status: 'archived' })
  for (const action of [
    { type: 'add-members', id, personIds: ['sample-person-amara'], responsibility: '' },
    { type: 'add-events', id, eventIds: ['sample-event-showcase'] },
    { type: 'save', id, fields },
    { type: 'remove-member', id, personId: 'sample-person-nadia' },
  ]) assert.equal(changeDepartments(archived, action), archived)
  const restored = changeDepartments(archived, { type: 'status', id, status: 'active' })
  assert.deepEqual(restored, data)
})

test('independent preview scopes receive fresh synthetic data with no persisted mutations', () => {
  const before = createDepartmentWorkspace()
  const changed = changeDepartments(before, { type: 'save', id: 'sample-new', fields })
  const fresh = createDepartmentWorkspace()
  assert.deepEqual(fresh, before)
  assert.notDeepEqual(fresh, changed)
  assert.ok(fresh.departments.every((row) => row.organizationId.startsWith('sample-')))
  assert.ok([...fresh.events, ...fresh.people].every((row) => row.id.startsWith('sample-')))
})
