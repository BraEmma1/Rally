import assert from 'node:assert/strict'
import { randomBytes, randomInt, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { STUBS, MIGRATIONS } from './boot.mjs'

const require = createRequire(path.join(path.resolve(process.env.RALLY_PG_MODULES || '.'), 'noop.js'))
const { Client } = require('pg')
const { default: EmbeddedPostgres } = await import(pathToFileURL(require.resolve('embedded-postgres')).href)
const temp = fs.realpathSync(os.tmpdir())
const scratch = fs.mkdtempSync(path.join(temp, 'rally-b03-pg-'))
const port = randomInt(55000, 59000)
const password = randomBytes(24).toString('hex')
const server = new EmbeddedPostgres({
  databaseDir: path.join(scratch, 'cluster'), port, user: 'postgres', password, persistent: true,
  initdbFlags: ['--encoding=UTF8', '--locale=C'], onLog: () => {},
})
const clients = []
let admin, a, b
const taskSql = 'SELECT change_organization_task($1,$2,$3,$4)'
const departmentSql = 'SELECT change_organization_department($1,$2,$3,$4)'
const outcome = (query) => query.then(() => null, (error) => error)

async function connect() {
  const client = new Client({ host: '127.0.0.1', port, database: 'postgres', user: 'postgres', password })
  await client.connect()
  clients.push(client)
  return client
}

async function begin(client, actor) {
  await client.query("BEGIN; SET LOCAL statement_timeout='8s'; SET LOCAL deadlock_timeout='200ms'")
  if (actor) {
    await client.query('SET LOCAL ROLE authenticated')
    await client.query("SELECT set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: actor })])
  }
}

async function as(client, actor, sql, params) {
  await begin(client, actor)
  const error = await outcome(client.query(sql, params))
  await client.query(error ? 'ROLLBACK' : 'COMMIT')
  if (error) throw error
}

async function waitForBlock(waiter, holder) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const { rows: [row] } = await admin.query('SELECT $1::int = ANY(pg_blocking_pids($2::int)) AS blocked',
      [holder.processID, waiter.processID])
    if (row.blocked) return
    await delay(15)
  }
  assert.fail('Expected the other transaction to wait on a PostgreSQL lock')
}

const first = async (sql, params) => (await admin.query(sql, params)).rows[0].id
const fields = { title: 'Venue setup', description: 'Inspect the venue', priority: 'Normal' }
async function fixture({ actorRole = 'manager', event = false, department = false, assign = false } = {}) {
  const createUser = () => first('INSERT INTO auth.users(id,email) VALUES (gen_random_uuid(),$1) RETURNING id', [randomUUID() + '@example.test'])
  const owner = await createUser()
  const actor = await createUser()
  const org = await first("INSERT INTO organizations(name,org_type,approval_status,created_by) VALUES ($1,'organizer','approved',$2) RETURNING id",
    ['Race ' + randomUUID(), owner])
  await admin.query('INSERT INTO organization_members(organization_id,user_id,role) VALUES ($1,$2,$3)', [org, actor, actorRole])
  const eventId = event ? await first(`INSERT INTO events(name,status,visibility,organization_id,created_by,start_date)
    VALUES ('Race event','upcoming','draft',$1,$2,'2099-01-01') RETURNING id`, [org, owner]) : ''
  if (event && actorRole === 'manager') await as(a, owner, 'SELECT assign_event_manager($1,$2)', [eventId, actor])
  const departmentId = department ? randomUUID() : ''
  if (department) {
    await as(a, owner, departmentSql, [org, departmentId, 'create', { name: 'Crew' }])
    await as(a, owner, departmentSql, [org, departmentId, 'add-members', { personIds: [actor] }])
  }
  const task = randomUUID()
  await as(a, owner, taskSql, [org, task, 'create', { ...fields, eventId, departmentId, personId: assign ? actor : '' }])
  return { org, task, owner, actor, eventId, departmentId }
}

async function revokeFirst(label, f, { actor = f.owner, sql, params, code = '42501', action = 'comment', payload = { text: 'Must be refused' }, writer = f.actor }) {
  await begin(a, actor)
  await a.query(sql, params)
  await begin(b, writer)
  const write = outcome(b.query(taskSql, [f.org, f.task, action, payload]))
  await waitForBlock(b, a)
  await a.query('COMMIT')
  const error = await write
  await b.query('ROLLBACK')
  assert.equal(error?.code, code, error?.message ?? 'Task mutation unexpectedly succeeded')
  const { rows } = await admin.query("SELECT 1 FROM organization_task_activity WHERE task_id=$1 AND (kind='comment' OR actor_id=$2)", [f.task, f.actor])
  assert.deepEqual(rows, [])
  console.log('PASS', label)
}

let started = false
try {
  await server.initialise()
  await server.start()
  started = true
  admin = await connect()
  a = await connect()
  b = await connect()
  await admin.query(STUBS)
  for (const name of fs.readdirSync(MIGRATIONS).filter((file) => file.endsWith('.sql')).sort()) {
    await admin.query(fs.readFileSync(path.join(MIGRATIONS, name), 'utf8'))
  }

  let f = await fixture({ actorRole: 'admin' })
  await revokeFirst('role demotion commits before a blocked task mutation', f, {
    sql: "SELECT set_organization_member_role($1,$2,'manager')", params: [f.org, f.actor],
  })

  f = await fixture({ actorRole: 'admin' })
  await revokeFirst('role demotion also prevents a blocked task creation', { ...f, task: randomUUID() }, {
    sql: "SELECT set_organization_member_role($1,$2,'manager')", params: [f.org, f.actor], action: 'create', payload: fields,
  })

  f = await fixture({ assign: true })
  await revokeFirst('membership removal clears the assignee before a blocked progress write', f, {
    sql: 'SELECT remove_organization_member($1,$2)', params: [f.org, f.actor],
  })

  f = await fixture({ assign: true })
  await revokeFirst('account suspension commits before a blocked progress write', f, {
    actor: null, sql: "UPDATE user_accounts SET status='suspended' WHERE user_id=$1", params: [f.actor],
  })

  f = await fixture({ event: true })
  await revokeFirst('event-team revocation commits before a blocked event task write', f, {
    sql: 'SELECT unassign_event_manager($1,$2)', params: [f.eventId, f.actor],
  })

  f = await fixture({ event: true })
  await begin(a, f.actor)
  await a.query(taskSql, [f.org, f.task, 'comment', { text: 'Written while authorized' }])
  await begin(b, f.owner)
  const revoke = outcome(b.query('SELECT unassign_event_manager($1,$2)', [f.eventId, f.actor]))
  await waitForBlock(b, a)
  await a.query('COMMIT')
  assert.equal(await revoke, null)
  await b.query('COMMIT')
  const saved = await admin.query("SELECT actor_id FROM organization_task_activity WHERE task_id=$1 AND kind='comment'", [f.task])
  assert.deepEqual(saved.rows, [{ actor_id: f.actor }])
  await assert.rejects(() => as(a, f.actor, taskSql, [f.org, f.task, 'comment', { text: 'Access revoked' }]), { code: '42501' })
  console.log('PASS event revocation waits for an already-authorized write and bars the next write')

  f = await fixture({ department: true, assign: true })
  await revokeFirst('department removal wins an edit without deadlocking against the task FK', f, {
    sql: departmentSql, params: [f.org, f.departmentId, 'remove-member', { personId: f.actor }],
    code: '23514', action: 'edit', writer: f.owner,
    payload: { ...fields, departmentId: f.departmentId, personId: f.actor },
  })

  f = await fixture({ assign: true })
  await revokeFirst('after waiting on the task row, direct assignee authority uses the latest assignment', f, {
    sql: taskSql, params: [f.org, f.task, 'edit', fields],
  })

  f = await fixture({ department: true })
  await begin(a, f.owner)
  await a.query(taskSql, [f.org, f.task, 'edit', { ...fields, departmentId: f.departmentId, personId: f.actor }])
  await begin(b, f.owner)
  const remove = outcome(b.query(departmentSql, [f.org, f.departmentId, 'remove-member', { personId: f.actor }]))
  await waitForBlock(b, a)
  await a.query('COMMIT')
  assert.equal(await remove, null)
  await b.query('COMMIT')
  const { rows: [task] } = await admin.query('SELECT assignee_id, department_id FROM organization_tasks WHERE id=$1', [f.task])
  assert.deepEqual(task, { assignee_id: null, department_id: f.departmentId })
  console.log('PASS edit wins before department removal, which clears the committed assignment')
} finally {
  // Roll back on assertion failure before closing clients with queued statements.
  await Promise.allSettled(clients.map((client) => client.end()))
  if (started) await server.stop()
  const resolved = fs.realpathSync(scratch)
  if (path.dirname(resolved) === temp && path.basename(resolved).startsWith('rally-b03-pg-')) {
    fs.rmSync(resolved, { recursive: true, force: true })
  }
}
