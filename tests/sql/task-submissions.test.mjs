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
await as(users.owner, 'SELECT assign_event_manager($1,$2)', [assignedEvent, users.assigned])

const task = async (actor = users.unassigned, eventId = '', departmentId = '') => {
  const id = await first('SELECT gen_random_uuid() AS id')
  await as(users.owner, 'SELECT change_organization_task($1,$2,$3,$4)', [
    org, id, 'create', JSON.stringify({ title: 'File the handoff', priority: 'Normal', personId: actor, departmentId, eventId }),
  ])
  await as(actor, 'SELECT change_organization_task($1,$2,$3,$4)', [org, id, 'status', '{"status":"In Progress"}'])
  return id
}
const change = (actor, id, submission, action, { description = null, links = [], feedback = null } = {}, organization = org) =>
  as(actor, 'SELECT change_task_submission($1,$2,$3,$4,$5,$6,$7)', [organization, id, submission, action, description, links, feedback])
const rows = (actor, id) => as(actor, 'SELECT * FROM organization_task_submissions WHERE task_id=$1 ORDER BY version', [id])
const status = async (id) => (await db.query('SELECT status FROM organization_tasks WHERE id=$1', [id])).rows[0].status

const id = await task()
const description = 'Initial handoff notes'
await assert.rejects(() => change(users.owner, id, null, 'submit', { description }), /assignee/)
for (const link of ['http://docs.example.org/file', 'https://secret@docs.example.org/file', 'https://docs.example.org/file?token=secret',
  'https://docs.example.org/file#secret', 'javascript:alert(1)', 'https://docs.example.org\\@other.example.org/']) {
  await assert.rejects(() => change(users.unassigned, id, null, 'submit', { description, links: [link] }), /HTTPS supporting links/)
}
await assert.rejects(() => change(users.unassigned, id, null, 'submit',
  { description, links: [['https://docs.example.org/file']] }), /HTTPS supporting links/)
assert.equal(await status(id), 'In Progress')
await assert.rejects(() => as(users.owner, 'SELECT change_organization_task($1,$2,$3,$4)',
  [org, id, 'status', '{"status":"In Review"}']), /transition is unavailable/)
await change(users.unassigned, id, null, 'submit', { description, links: ['https://docs.example.org/initial'] })
const [initial] = await rows(users.unassigned, id)
assert.equal(initial.version, 1)
assert.equal(initial.submitted_by, users.unassigned)
assert.equal(initial.status, 'Pending')
assert.equal(await status(id), 'In Review')
await assert.rejects(() => as(users.owner, 'SELECT change_organization_task($1,$2,$3,$4)',
  [org, id, 'status', '{"status":"Completed"}']), /closed to progress changes/)
assert.equal((await rows(users.assigned, id)).length, 0)
assert.equal((await rows(users.other, id)).length, 0)
await assert.rejects(() => change(users.other, id, initial.id, 'approve', {}, otherOrg), /access denied/)
await assert.rejects(() => change(users.assigned, id, initial.id, 'approve'), /access denied/)
await assert.rejects(() => change(users.unassigned, id, null, 'submit', { description }), /no longer ready/)
await assert.rejects(() => change(users.owner, id, initial.id, 'request-changes', { feedback: ' \t\n ' }), /Describe the changes/)
await change(users.owner, id, initial.id, 'request-changes', { feedback: 'Add the owner of each step.' })
await assert.rejects(() => change(users.admin, id, initial.id, 'approve'), /no longer pending/)
assert.equal(await status(id), 'Changes Requested')
await change(users.unassigned, id, initial.id, 'submit', { description: 'Owners added.' })
const [previous, revision] = await rows(users.owner, id)
assert.equal(previous.description, description)
assert.deepEqual(previous.supporting_links, ['https://docs.example.org/initial'])
assert.equal(previous.feedback, 'Add the owner of each step.')
assert.equal(previous.reviewed_by, users.owner)
assert.equal(revision.version, 2)
await assert.rejects(() => change(users.admin, id, initial.id, 'approve'), /no longer pending/)
await change(users.admin, id, revision.id, 'approve', { feedback: 'Ready.' })
assert.equal(await status(id), 'Completed')
assert.equal((await rows(users.owner, id))[1].reviewed_by, users.admin)
await assert.rejects(() => as(users.owner, 'UPDATE organization_task_submissions SET description=$2 WHERE id=$1', [revision.id, 'Forged']), /permission denied/)
const actions = (await as(users.owner, "SELECT actor_id,message FROM organization_task_activity WHERE task_id=$1 AND message LIKE ANY(ARRAY['%work for review','%submission']) ORDER BY created_at", [id]))
assert.deepEqual(actions.map(({ actor_id, message }) => [actor_id, message]), [
  [users.unassigned, 'Submitted work for review'], [users.owner, 'Requested changes to submission'],
  [users.unassigned, 'Resubmitted work for review'], [users.admin, 'Approved submission'],
])
console.log('PASS submission lifecycle, immutable versions, actor attribution and supporting link isolation')

const own = await task(users.owner, assignedEvent)
await change(users.owner, own, null, 'submit', { description })
const [ownSubmission] = await rows(users.owner, own)
await assert.rejects(() => change(users.owner, own, ownSubmission.id, 'approve'), /own submission/)
await assert.rejects(() => change(users.unassigned, own, ownSubmission.id, 'approve'), /access denied/)
await change(users.assigned, own, ownSubmission.id, 'approve')

const eventTask = await task(users.assigned, assignedEvent)
await change(users.assigned, eventTask, null, 'submit', { description })
const [eventSubmission] = await rows(users.owner, eventTask)
await as(users.owner, 'SELECT unassign_event_manager($1,$2)', [assignedEvent, users.assigned])
assert.equal((await rows(users.assigned, eventTask)).length, 0)
await db.query('UPDATE events SET archived_at=now() WHERE id=$1', [assignedEvent])
await assert.rejects(() => change(users.owner, eventTask, eventSubmission.id, 'approve'), /read-only/)
await db.query('UPDATE events SET archived_at=NULL WHERE id=$1', [assignedEvent])
await change(users.owner, eventTask, eventSubmission.id, 'approve')
console.log('PASS self-review, event access revocation, restricted reads and archive')

const department = await first('SELECT gen_random_uuid() AS id')
await as(users.owner, 'SELECT change_organization_department($1,$2,$3,$4)', [org, department, 'create', '{"name":"Review department"}'])
await as(users.owner, 'SELECT change_organization_department($1,$2,$3,$4)', [
  org, department, 'add-members', JSON.stringify({ personIds: [users.unassigned, users.assigned] }),
])
await as(users.owner, 'SELECT change_organization_department($1,$2,$3,$4)', [org, department, 'lead', JSON.stringify({ personId: users.assigned })])
const removed = await task(users.unassigned, '', department)
await change(users.unassigned, removed, null, 'submit', { description })
const [removedSubmission] = await rows(users.owner, removed)
await assert.rejects(() => change(users.assigned, removed, removedSubmission.id, 'approve'), /access denied/)
await as(users.owner, 'SELECT change_organization_department($1,$2,$3,$4)', [org, department, 'remove-member', JSON.stringify({ personId: users.unassigned })])
assert.equal((await rows(users.unassigned, removed)).length, 0)
await as(users.owner, 'SELECT remove_organization_member($1,$2)', [org, users.unassigned])
await change(users.owner, removed, removedSubmission.id, 'request-changes', { feedback: 'Assign this to a replacement.' })
await as(users.owner, 'SELECT change_organization_task($1,$2,$3,$4)', [org, removed, 'edit', JSON.stringify({
  title: 'File the handoff', priority: 'Normal', departmentId: department, personId: users.assigned,
})])
await change(users.assigned, removed, removedSubmission.id, 'submit', { description: 'Replacement work' })
assert.deepEqual((await rows(users.owner, removed)).map((row) => row.submitted_by), [users.unassigned, users.assigned])
console.log('PASS department lead restrictions and recovery after membership removal')
await db.close()
