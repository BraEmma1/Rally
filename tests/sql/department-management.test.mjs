import assert from 'node:assert/strict'
import { boot, MIGRATIONS } from './boot.mjs'

const { db, failures } = await boot(MIGRATIONS)
assert.deepEqual(failures, [])
async function as(user, sql, params = []) {
  await db.exec('SET ROLE authenticated')
  try {
    await db.query("SELECT set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub: user, role: 'authenticated' })])
    return (await db.query(sql, params)).rows
  } finally {
    await db.exec('RESET ROLE')
    await db.query("SELECT set_config('request.jwt.claims', '', false)")
  }
}
const first = async (sql, params) => (await db.query(sql, params)).rows[0].id
const users = {}
for (const name of ['owner', 'admin', 'assigned', 'unassigned', 'other']) {
  users[name] = await first('INSERT INTO auth.users (id,email) VALUES (gen_random_uuid(),$1) RETURNING id', [name + '@example.test'])
}
const makeOrg = (name, user) => first(
  "INSERT INTO organizations (name,org_type,approval_status,created_by) VALUES ($1,'organizer','approved',$2) RETURNING id", [name, user])
const org = await makeOrg('Department fixture', users.owner)
const otherOrg = await makeOrg('Other department fixture', users.other)
for (const [orgId, name, role] of [
  [org, 'owner', 'owner'], [org, 'admin', 'admin'], [org, 'assigned', 'manager'],
  [org, 'unassigned', 'manager'], [otherOrg, 'other', 'owner'],
]) {
  await db.query('INSERT INTO organization_members (organization_id,user_id,role) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING',
    [orgId, users[name], role])
}
const event = (name, orgId, user) => first(
  "INSERT INTO events (name,status,visibility,organization_id,created_by,start_date) VALUES ($1,'upcoming','draft',$2,$3,'2099-01-01') RETURNING id",
  [name, orgId, user])
const assignedEvent = await event('Assigned event', org, users.owner)
const hiddenEvent = await event('Unassigned event', org, users.owner)
const foreignEvent = await event('Other event', otherOrg, users.other)
await as(users.owner, 'SELECT assign_event_manager($1,$2)', [assignedEvent, users.assigned])

const id = '42000000-0000-4000-8000-000000000001'
const second = '42000000-0000-4000-8000-000000000002'
const write = (user, action, payload = {}, department = id, orgId = org) =>
  as(users[user], 'SELECT change_organization_department($1,$2,$3,$4)', [orgId, department, action, JSON.stringify(payload)])
const departments = (user) => as(users[user], 'SELECT id,name,description,archived_at FROM organization_departments ORDER BY id')
const members = (user) => as(users[user], 'SELECT user_id,responsibility,is_lead FROM organization_department_members WHERE department_id=$1 ORDER BY user_id', [id])
const assignments = (user) => as(users[user], 'SELECT event_id FROM organization_department_events WHERE department_id=$1 ORDER BY event_id', [id])

await write('owner', 'create', { name: 'Event   Coordination' })
assert.equal((await departments('owner'))[0].name, 'Event Coordination')
await assert.rejects(write('admin', 'create', { name: ' EVENT coordination ' }, second), { code: '23505' })
await write('admin', 'edit', { name: 'Event Coordination', description: 'Venue handoff' })
assert.equal((await departments('owner'))[0].description, 'Venue handoff')
await write('admin', 'create', { name: 'Other department' }, second)
await assert.rejects(write('other', 'edit', { name: 'Unauthorized' }), { code: '42501' })
await assert.rejects(write('other', 'edit', { name: 'Unauthorized' }, id, otherOrg), { code: 'P0002' })
console.log('PASS create, edit, normalized uniqueness and cross-organization mutation denial')

await assert.rejects(db.query(
  'INSERT INTO organization_department_members (organization_id,department_id,user_id) VALUES ($1,$2,$3)',
  [org, id, users.other]), { code: '23503' })
await assert.rejects(db.query(
  'INSERT INTO organization_department_events (organization_id,department_id,event_id) VALUES ($1,$2,$3)',
  [org, id, foreignEvent]), { code: '23503' })
await assert.rejects(write('owner', 'add-members', { personIds: [users.assigned, users.other] }), { code: '23503' })
assert.equal((await members('owner')).length, 0)
await write('admin', 'add-members', { personIds: [users.assigned, users.unassigned, users.assigned], responsibility: 'Setup' })
await write('admin', 'responsibility', { personId: users.assigned, responsibility: 'Load in' })
await write('admin', 'lead', { personId: users.assigned })
await assert.rejects(write('admin', 'lead', { personId: users.admin }), { code: '23514' })
assert.equal((await members('owner')).find((row) => row.is_lead).user_id, users.assigned)
await write('admin', 'lead', { personId: users.unassigned })
assert.equal((await members('owner')).find((row) => row.is_lead).user_id, users.unassigned)
await write('admin', 'lead', { personId: null })
assert.equal((await members('owner')).filter((row) => row.is_lead).length, 0)
await write('admin', 'lead', { personId: users.assigned })
assert.equal((await members('owner')).find((row) => row.user_id === users.assigned).responsibility, 'Load in')
assert.equal((await departments('unassigned')).length, 0)
await assert.rejects(write('assigned', 'archive'), { code: '42501' })
console.log('PASS membership, individual responsibilities, leader eligibility, replacement and removal')

await assert.rejects(write('admin', 'add-events', { eventIds: [assignedEvent, foreignEvent] }), { code: '23514' })
assert.equal((await assignments('owner')).length, 0)
await write('admin', 'add-events', { eventIds: [assignedEvent, hiddenEvent, assignedEvent] })
assert.equal((await assignments('owner')).length, 2)
assert.deepEqual((await departments('assigned')).map((row) => row.id), [id])
assert.deepEqual(await assignments('assigned'), [{ event_id: assignedEvent }])
assert.deepEqual(await members('assigned'), [])
assert.deepEqual(await departments('other'), [])
assert.deepEqual(await departments('unassigned'), [])
await assert.rejects(as(users.owner, 'UPDATE organization_departments SET name=$1 WHERE id=$2', ['Direct write', id]), { code: '42501' })
await assert.rejects(as(users.assigned, 'DELETE FROM organization_department_events WHERE department_id=$1', [id]), { code: '42501' })
await as(users.owner, 'SELECT unassign_event_manager($1,$2)', [assignedEvent, users.assigned])
assert.equal((await members('owner')).find((row) => row.is_lead).user_id, users.assigned)
assert.deepEqual(await departments('assigned'), [])
assert.deepEqual(await assignments('assigned'), [])
await assert.rejects(write('assigned', 'responsibility', { personId: users.assigned, responsibility: 'Unauthorized' }), { code: '42501' })
await as(users.owner, 'SELECT assign_event_manager($1,$2)', [assignedEvent, users.assigned])
console.log('PASS department leadership grants neither event visibility nor department write authority')
console.log('PASS scoped manager reads and table grants, cross-organization and duplicate assignment checks')

await write('owner', 'archive')
assert.ok((await departments('owner'))[0].archived_at)
const archivedVersion = await as(users.owner, 'SELECT updated_at FROM organization_departments WHERE id=$1', [id])
await write('owner', 'archive')
assert.deepEqual(await as(users.owner, 'SELECT updated_at FROM organization_departments WHERE id=$1', [id]), archivedVersion)
for (const [action, data] of [['edit', { name: 'Archived rename' }], ['remove-member', { personId: users.assigned }],
  ['remove-event', { eventId: assignedEvent }], ['lead', { personId: null }]]) {
  await assert.rejects(write('admin', action, data), { code: '55000' })
}
assert.equal((await assignments('owner')).length, 2)
await write('owner', 'restore')
assert.equal((await departments('owner'))[0].archived_at, null)
await write('owner', 'remove-event', { eventId: hiddenEvent })
assert.equal((await assignments('owner')).length, 1)
assert.equal((await db.query('SELECT id FROM events WHERE id=$1', [hiddenEvent])).rows.length, 1)
await write('owner', 'remove-member', { personId: users.unassigned })
assert.equal((await db.query('SELECT user_id FROM organization_members WHERE organization_id=$1 AND user_id=$2',
  [org, users.unassigned])).rows.length, 1)
await write('owner', 'archive')
await db.query('DELETE FROM organization_members WHERE organization_id=$1 AND user_id=$2', [org, users.assigned])
assert.deepEqual(await members('owner'), [])
assert.deepEqual(await departments('assigned'), [])
assert.equal((await departments('owner')).length, 2)
console.log('PASS archive and restore, safe removal, membership cascade and leadership vacancy')

const grants = await db.query(`SELECT
  has_function_privilege('anon','change_organization_department(uuid,uuid,text,jsonb)','EXECUTE') AS anon_rpc,
  has_table_privilege('anon','organization_departments','SELECT') AS anon_read`)
assert.deepEqual(grants.rows, [{ anon_rpc: false, anon_read: false }])
await db.query("UPDATE user_accounts SET status='suspended' WHERE user_id=$1", [users.admin])
assert.deepEqual(await departments('admin'), [])
await assert.rejects(write('admin', 'restore'), { code: '42501' })
console.log('PASS anonymous and suspended accounts')
await db.close()
