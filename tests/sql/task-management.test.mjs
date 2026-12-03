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
const foreignEvent = await event('Foreign event', otherOrg, users.other)
await as(users.owner, 'SELECT assign_event_manager($1,$2)', [assignedEvent, users.assigned])

const id = () => first('SELECT gen_random_uuid() AS id')
const department = await id()
const outsideDepartment = await id()
const directTask = await id()
const deptTask = await id()
const eventTask = await id()
const otherTask = await id()
const hiddenTask = await id()
const asRole = (user, sql, params) => as(users[user], sql, params)
const change = (user, task, action, payload = {}, organization = org) =>
  asRole(user, 'SELECT change_organization_task($1,$2,$3,$4)', [organization, task, action, JSON.stringify(payload)])
const fields = { title: 'Review operations plan', description: 'Confirm the details', priority: 'Urgent', due: '2099-03-01' }
const read = (user, task) => asRole(user, 'SELECT * FROM organization_tasks WHERE id = $1', [task])
const denials = /access denied|permission denied|choose an event you manage/i
await asRole('owner', 'SELECT change_organization_department($1,$2,$3,$4)', [org, department, 'create', '{"name":"Operations"}'])
await asRole('other', 'SELECT change_organization_department($1,$2,$3,$4)', [otherOrg, outsideDepartment, 'create', '{"name":"Other Operations"}'])
await asRole('owner', 'SELECT change_organization_department($1,$2,$3,$4)', [org, department, 'add-members', JSON.stringify({ personIds: [users.assigned] })])
await asRole('owner', 'SELECT change_organization_department($1,$2,$3,$4)', [org, department, 'lead', JSON.stringify({ personId: users.assigned })])
await asRole('owner', 'SELECT change_organization_department($1,$2,$3,$4)', [org, department, 'add-events', JSON.stringify({ eventIds: [assignedEvent] })])
await asRole('owner', 'SELECT change_organization_department($1,$2,$3,$4)', [org, department, 'add-members', JSON.stringify({ personIds: [users.admin] })])

const eligible = async (user, departmentId, eventId, organization = org) =>
  (await asRole(user, 'SELECT user_id FROM task_eligible_assignees($1,$2,$3)', [organization, departmentId, eventId]))
    .map((row) => row.user_id).sort()
assert.deepEqual(await eligible('owner', null, null), [users.owner, users.admin, users.assigned, users.unassigned].sort())
assert.deepEqual(await eligible('owner', department, assignedEvent), [users.admin, users.assigned].sort())
assert.deepEqual(await eligible('assigned', null, assignedEvent), [users.owner, users.admin, users.assigned].sort())
assert.deepEqual(await eligible('assigned', department, assignedEvent), [users.assigned])
assert.deepEqual(await eligible('assigned', department, null), [])
assert.deepEqual(await eligible('assigned', null, hiddenEvent), [])
assert.deepEqual(await eligible('owner', outsideDepartment, assignedEvent), [])
assert.deepEqual(await eligible('owner', null, foreignEvent), [])
assert.deepEqual(await eligible('other', department, assignedEvent), [])
console.log('PASS eligible staff list respects event scope and restricted department rosters')

await change('owner', directTask, 'create', { ...fields, personId: users.unassigned, actor_id: users.other, status: 'Completed' })
await change('admin', deptTask, 'create', { ...fields, departmentId: department, personId: users.assigned })
await change('assigned', eventTask, 'create', { ...fields, eventId: assignedEvent, departmentId: department, personId: users.assigned })
await change('owner', hiddenTask, 'create', { ...fields, eventId: hiddenEvent })
await change('other', otherTask, 'create', fields, otherOrg)
assert.equal((await read('owner', directTask))[0].created_by, users.owner)
assert.equal((await read('owner', directTask))[0].status, 'To Do')
assert.equal((await read('owner', directTask))[0].priority, 'Urgent')
assert.match(String((await read('owner', directTask))[0].due_date), /2099/)
assert.equal((await read('assigned', deptTask))[0].department_id, department)
assert.equal((await read('assigned', eventTask))[0].event_id, assignedEvent)
await asRole('owner', 'SELECT unassign_event_manager($1,$2)', [assignedEvent, users.assigned])
assert.equal((await read('assigned', eventTask)).length, 0)
await assert.rejects(() => change('assigned', eventTask, 'progress', { text: 'Access revoked' }), denials)
await asRole('owner', 'SELECT assign_event_manager($1,$2)', [assignedEvent, users.assigned])
assert.equal((await read('assigned', hiddenTask)).length, 0)
assert.equal((await read('unassigned', eventTask)).length, 0)
assert.equal((await read('other', directTask)).length, 0)
assert.equal((await read('owner', otherTask)).length, 0)
await assert.rejects(() => change('assigned', hiddenTask, 'edit', fields), denials)
await assert.rejects(() => change('assigned', directTask, 'create', fields), denials)
const invalidTask = await id()
await assert.rejects(() => change('owner', invalidTask, 'create', { ...fields, departmentId: outsideDepartment }), /active department/)
await assert.rejects(() => change('owner', invalidTask, 'create', { ...fields, eventId: foreignEvent }), /active event/)
await assert.rejects(() => change('owner', invalidTask, 'create', { ...fields, personId: users.other }), /active staff/)
await assert.rejects(() => change('owner', invalidTask, 'create', { ...fields, personId: users.unassigned, departmentId: department }), /selected department/)
await assert.rejects(() => change('owner', invalidTask, 'create', { ...fields, personId: users.unassigned, eventId: assignedEvent }), /active staff/)
await assert.rejects(() => change('owner', eventTask, 'edit', { ...fields, eventId: hiddenEvent }), /event is fixed/)
await assert.rejects(() => change('unassigned', directTask, 'edit', fields), denials)
await assert.rejects(() => asRole('owner', "UPDATE organization_tasks SET status='Completed' WHERE id=$1", [directTask]), denials)
await assert.rejects(() => asRole('owner', "INSERT INTO organization_task_activity(task_id,kind,message) VALUES ($1,'comment','Forged')", [directTask]), denials)
console.log('PASS scoped reads, assignment validation, immutable event scope and API-only writes')

await change('unassigned', directTask, 'status', { status: 'In Progress' })
for (const status of ['To Do', 'In Review', 'Changes Requested', 'Completed']) {
  await assert.rejects(() => change('unassigned', directTask, 'status', { status }), /transition is unavailable/)
}
await assert.rejects(() => change('owner', directTask, 'status', { status: 'In Review' }), /transition is unavailable/)
await change('owner', directTask, 'status', { status: 'To Do' })
await change('unassigned', directTask, 'check-add', { text: 'Confirm venue' })
const checklist = await asRole('unassigned', 'SELECT * FROM organization_task_checklist WHERE task_id = $1', [directTask])
await change('unassigned', directTask, 'check', { itemId: checklist[0].id, done: true })
await change('unassigned', directTask, 'check', { itemId: checklist[0].id, done: true })
await assert.rejects(() => change('owner', eventTask, 'check', { itemId: checklist[0].id, done: true }), /Checklist item unavailable/)
assert.equal((await asRole('unassigned', 'SELECT done FROM organization_task_checklist WHERE id=$1', [checklist[0].id]))[0].done, true)
assert.equal((await asRole('other', 'SELECT id FROM organization_task_checklist WHERE id=$1', [checklist[0].id])).length, 0)
await change('unassigned', directTask, 'progress', { text: 'Venue confirmed', actor_id: users.other })
await change('owner', directTask, 'comment', { text: 'Thank you' })
const activity = (user, task) => asRole(user, 'SELECT kind,actor_id,message,changes FROM organization_task_activity WHERE task_id=$1', [task])
assert.equal((await activity('owner', directTask)).find((row) => row.kind === 'progress').actor_id, users.unassigned)
assert.equal((await activity('owner', directTask)).find((row) => row.kind === 'comment').message, 'Thank you')
assert.equal((await activity('owner', directTask)).filter((row) => row.kind === 'check').length, 1)
assert.equal((await activity('other', directTask)).length, 0)
await change('owner', directTask, 'edit', { ...fields, title: 'Plan updated', priority: 'Low', due: '', personId: users.assigned })
assert.equal((await read('unassigned', directTask)).length, 0)
const updated = (await read('assigned', directTask))[0]
assert.equal(updated.priority, 'Low')
assert.equal(updated.due_date, null)
assert.equal(updated.title, 'Plan updated')
assert.ok((await activity('owner', directTask)).some((row) => row.kind === 'edited' && row.changes.before.assignee_id === users.unassigned))
console.log('PASS lifecycle, checklist persistence, attributed comments, progress and reassignment')

await asRole('owner', 'SELECT change_organization_department($1,$2,$3,$4)', [org, department, 'archive', '{}'])
assert.deepEqual(await eligible('owner', department, null), [])
await assert.rejects(() => change('owner', invalidTask, 'create', { ...fields, departmentId: department }), /active department/)
await change('owner', deptTask, 'edit', { ...fields, title: 'Historical department', departmentId: department, personId: users.assigned })
assert.equal((await read('assigned', deptTask))[0].department_id, department)
await asRole('owner', 'SELECT change_organization_department($1,$2,$3,$4)', [org, department, 'restore', '{}'])
await asRole('owner', 'SELECT change_organization_department($1,$2,$3,$4)', [org, department, 'remove-member', JSON.stringify({ personId: users.assigned })])
assert.equal((await read('owner', deptTask))[0].assignee_id, null)
assert.equal((await read('assigned', deptTask)).length, 0)
await db.query('UPDATE events SET archived_at = now() WHERE id = $1', [assignedEvent])
assert.deepEqual(await eligible('owner', null, assignedEvent), [])
await assert.rejects(() => change('assigned', eventTask, 'comment', { text: 'Archived' }), /read-only/)
await assert.rejects(() => change('owner', invalidTask, 'create', { ...fields, eventId: assignedEvent }), /active event/)
assert.equal((await read('owner', eventTask))[0].event_id, assignedEvent)
await db.query("UPDATE user_accounts SET status = 'suspended' WHERE user_id = $1", [users.assigned])
assert.ok(!(await eligible('owner', null, null)).includes(users.assigned))
assert.equal((await read('assigned', directTask)).length, 0)
await assert.rejects(() => change('assigned', directTask, 'comment', { text: 'Suspended' }), denials)
await db.query("UPDATE user_accounts SET status = 'active' WHERE user_id = $1", [users.assigned])
await asRole('owner', 'SELECT remove_organization_member($1,$2)', [org, users.assigned])
assert.equal((await read('owner', directTask))[0].assignee_id, null)
assert.equal((await read('assigned', eventTask)).length, 0)
assert.equal((await read('assigned', directTask)).length, 0)
assert.ok((await activity('owner', directTask)).some((row) => row.kind === 'edited' && row.actor_id === users.owner &&
  row.changes.before.assignee_id === users.assigned && row.changes.after.assignee_id === null))
await assert.rejects(() => change('assigned', directTask, 'progress', { text: 'Removed' }), denials)
const grants = (await db.query(`SELECT
  has_function_privilege('anon','change_organization_task(uuid,uuid,text,jsonb)','EXECUTE') AS rpc,
  has_table_privilege('anon','organization_tasks','SELECT') AS tasks`)).rows[0]
assert.deepEqual(grants, { rpc: false, tasks: false })
console.log('PASS archives, department membership and organization membership removal preserve task history')
await db.close()
