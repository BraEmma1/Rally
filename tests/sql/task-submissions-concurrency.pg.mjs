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
const scratch = fs.mkdtempSync(path.join(temp, 'rally-b04-pg-'))
const port = randomInt(55000, 59000)
const password = randomBytes(24).toString('hex')
const server = new EmbeddedPostgres({
  databaseDir: path.join(scratch, 'cluster'), port, user: 'postgres', password, persistent: true,
  initdbFlags: ['--encoding=UTF8', '--locale=C'], onLog: () => {},
})
const clients = []
let admin, a, b
const taskSql = 'SELECT change_organization_task($1,$2,$3,$4)'
const submissionSql = 'SELECT change_task_submission($1,$2,$3,$4,$5,$6,$7)'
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
const submit = (org, task) => [org, task, null, 'submit', 'Initial work', [], null]
const review = (f, action = 'approve') => [f.org, f.task, f.submission, action, null, [], 'Check the handoff.']

async function fixture({ eventScope = false, pending = true } = {}) {
  const createUser = () => first('INSERT INTO auth.users(id,email) VALUES (gen_random_uuid(),$1) RETURNING id', [randomUUID() + '@example.test'])
  const owner = await createUser()
  const staff = await createUser()
  const reviewer = await createUser()
  const org = await first("INSERT INTO organizations(name,org_type,approval_status,created_by) VALUES ($1,'organizer','approved',$2) RETURNING id",
    ['B04 race ' + randomUUID(), owner])
  await admin.query("INSERT INTO organization_members(organization_id,user_id,role) VALUES ($1,$2,$4),($1,$3,'manager')",
    [org, reviewer, staff, eventScope ? 'manager' : 'admin'])
  const event = eventScope ? await first(`INSERT INTO events(name,status,visibility,organization_id,created_by,start_date)
    VALUES ('B04 race','upcoming','draft',$1,$2,'2099-01-01') RETURNING id`, [org, owner]) : ''
  if (eventScope) {
    await as(a, owner, 'SELECT assign_event_manager($1,$2)', [event, reviewer])
    await as(a, owner, 'SELECT assign_event_manager($1,$2)', [event, staff])
  }
  const task = randomUUID()
  await as(a, owner, taskSql, [org, task, 'create', { title: 'Handoff', priority: 'Normal', eventId: event, personId: staff }])
  await as(a, staff, taskSql, [org, task, 'status', { status: 'In Progress' }])
  if (pending) await as(a, staff, submissionSql, submit(org, task))
  const submission = pending ? await first('SELECT id FROM organization_task_submissions WHERE task_id=$1', [task]) : null
  return { owner, staff, reviewer, org, task, event, submission }
}

async function race({ firstActor, firstSql, firstParams, secondActor, secondParams, code }) {
  await begin(a, firstActor)
  await a.query(firstSql, firstParams)
  await begin(b, secondActor)
  const second = outcome(b.query(submissionSql, secondParams))
  await waitForBlock(b, a)
  await a.query('COMMIT')
  const error = await second
  await b.query(error ? 'ROLLBACK' : 'COMMIT')
  assert.equal(error?.code, code, error?.message)
}

async function snapshot(f, taskStatus, submissions) {
  const { rows: [task] } = await admin.query('SELECT status FROM organization_tasks WHERE id=$1', [f.task])
  assert.equal(task.status, taskStatus)
  const result = await admin.query('SELECT status FROM organization_task_submissions WHERE task_id=$1 ORDER BY version', [f.task])
  assert.deepEqual(result.rows.map((row) => row.status), submissions)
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
  for (const file of fs.readdirSync(MIGRATIONS).filter((name) => name.endsWith('.sql')).sort()) {
    await admin.query(fs.readFileSync(path.join(MIGRATIONS, file), 'utf8'))
  }

  let f = await fixture({ pending: false })
  await race({ firstActor: f.staff, firstSql: submissionSql, firstParams: submit(f.org, f.task),
    secondActor: f.staff, secondParams: submit(f.org, f.task), code: '55000' })
  await snapshot(f, 'In Review', ['Pending'])
  console.log('PASS concurrent submission creates one pending version')

  for (const [first, second, taskStatus, result] of [
    ['approve', 'request-changes', 'Completed', 'Approved'],
    ['request-changes', 'approve', 'Changes Requested', 'Changes Requested'],
  ]) {
    f = await fixture()
    await race({ firstActor: f.owner, firstSql: submissionSql, firstParams: review(f, first),
      secondActor: f.reviewer, secondParams: review(f, second), code: '55000' })
    await snapshot(f, taskStatus, [result])
    console.log('PASS concurrent reviews with', first, 'first')
  }

  f = await fixture({ eventScope: true })
  await race({ firstActor: f.owner, firstSql: 'SELECT unassign_event_manager($1,$2)', firstParams: [f.event, f.reviewer],
    secondActor: f.reviewer, secondParams: review(f), code: '42501' })
  await snapshot(f, 'In Review', ['Pending'])
  await as(a, f.owner, submissionSql, review(f))
  await snapshot(f, 'Completed', ['Approved'])
  console.log('PASS event access revocation denies a blocked review and another reviewer can finish')

  f = await fixture()
  await race({ firstActor: f.owner, firstSql: "SELECT set_organization_member_role($1,$2,'manager')", firstParams: [f.org, f.reviewer],
    secondActor: f.reviewer, secondParams: review(f), code: '42501' })
  await snapshot(f, 'In Review', ['Pending'])
  console.log('PASS role demotion denies a blocked review')

  f = await fixture()
  await race({ firstActor: null, firstSql: "UPDATE user_accounts SET status='suspended' WHERE user_id=$1",
    firstParams: [f.reviewer], secondActor: f.reviewer, secondParams: review(f), code: '42501' })
  await snapshot(f, 'In Review', ['Pending'])
  console.log('PASS account suspension denies a blocked review')

  f = await fixture({ eventScope: true })
  await race({ firstActor: null, firstSql: 'UPDATE events SET archived_at=now() WHERE id=$1',
    firstParams: [f.event], secondActor: f.reviewer, secondParams: review(f), code: '55000' })
  await snapshot(f, 'In Review', ['Pending'])
  console.log('PASS archiving an event prevents a blocked review')

  f = await fixture()
  await race({ firstActor: f.owner, firstSql: 'SELECT remove_organization_member($1,$2)', firstParams: [f.org, f.staff],
    secondActor: f.reviewer, secondParams: review(f, 'request-changes') })
  await snapshot(f, 'Changes Requested', ['Changes Requested'])
  console.log('PASS concurrent assignee removal keeps history and permits review')
} finally {
  await Promise.allSettled(clients.map((client) => client.end()))
  if (started) await server.stop()
  const resolved = fs.realpathSync(scratch)
  if (path.dirname(resolved) === temp && path.basename(resolved).startsWith('rally-b04-pg-')) {
    fs.rmSync(resolved, { recursive: true, force: true })
  }
}
