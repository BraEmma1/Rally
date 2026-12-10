// B06 Finance Management on a real PostgreSQL server with two sessions (not run by CI).
// Each schedule holds the first transaction open, confirms with pg_blocking_pids() that
// the second change_event_finance call waits on it, commits, and checks the outcome and
// the committed rows. See tests/sql/README.md for the native dependencies.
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
const scratch = fs.mkdtempSync(path.join(temp, 'rally-b06-pg-'))
const port = randomInt(55000, 59000)
const password = randomBytes(24).toString('hex')
const server = new EmbeddedPostgres({
  databaseDir: path.join(scratch, 'cluster'), port, user: 'postgres', password, persistent: true,
  initdbFlags: ['--encoding=UTF8', '--locale=C'], onLog: () => {},
})
const clients = []
let admin, a, b
const financeSql = 'SELECT change_event_finance($1,$2,$3)'
const outcome = (query) => query.then(() => null, (error) => error)
const today = new Date().toISOString().slice(0, 10)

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
const finance = (f, action, payload) => [f.org, action, payload]

async function fixture({ pending = true, approved = false } = {}) {
  const createUser = () => first('INSERT INTO auth.users(id,email) VALUES (gen_random_uuid(),$1) RETURNING id', [randomUUID() + '@example.test'])
  const owner = await createUser()
  const reviewer = await createUser()
  const manager = await createUser()
  const org = await first("INSERT INTO organizations(name,org_type,approval_status,created_by) VALUES ($1,'organizer','approved',$2) RETURNING id",
    ['B06 race ' + randomUUID(), owner])
  await admin.query("INSERT INTO organization_members(organization_id,user_id,role) VALUES ($1,$2,'admin'),($1,$3,'manager')",
    [org, reviewer, manager])
  const event = await first(`INSERT INTO events(name,status,visibility,organization_id,created_by,start_date)
    VALUES ('B06 race','upcoming','draft',$1,$2,'2099-01-01') RETURNING id`, [org, owner])
  await as(a, owner, 'SELECT assign_event_manager($1,$2)', [event, manager])
  const department = randomUUID()
  await as(a, owner, 'SELECT change_organization_department($1,$2,$3,$4)', [org, department, 'create', { name: 'Production' }])
  await as(a, owner, 'SELECT change_organization_department($1,$2,$3,$4)', [org, department, 'add-events', { eventIds: [event] }])
  const request = randomUUID()
  const f = { owner, reviewer, manager, org, event, department, request }
  if (pending) {
    await as(a, manager, financeSql, finance(f, 'request', { id: request, eventId: event, departmentId: department,
      category: 'Production', description: 'Stage sound', amount: 1_850_000 }))
  }
  if (approved) await as(a, owner, financeSql, finance(f, 'approve', { id: request, comment: 'Quote confirmed.' }))
  return f
}

async function race({ firstActor, firstSql = financeSql, firstParams, secondActor, secondParams, code }) {
  await begin(a, firstActor)
  await a.query(firstSql, firstParams)
  await begin(b, secondActor)
  const second = outcome(b.query(financeSql, secondParams))
  await waitForBlock(b, a)
  await a.query('COMMIT')
  const error = await second
  await b.query(error ? 'ROLLBACK' : 'COMMIT')
  assert.equal(error?.code, code, error?.message)
}

async function requestState(f, status, settlements) {
  const { rows: [row] } = await admin.query('SELECT status FROM finance_expense_requests WHERE id=$1', [f.request])
  assert.equal(row.status, status)
  const { rows } = await admin.query('SELECT amount FROM finance_expenses WHERE request_id=$1 AND voided_at IS NULL', [f.request])
  assert.equal(rows.length, settlements)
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

  for (const [firstAction, secondAction, status] of [['approve', 'reject', 'Approved'], ['reject', 'approve', 'Rejected']]) {
    const f = await fixture()
    await race({ firstActor: f.owner, firstParams: finance(f, firstAction, { id: f.request, comment: 'First review' }),
      secondActor: f.reviewer, secondParams: finance(f, secondAction, { id: f.request, comment: 'Second review' }), code: '55000' })
    await requestState(f, status, 0)
    const { rows } = await admin.query("SELECT actor_id FROM finance_activity WHERE entity_id=$1 AND action IN ('approved','rejected')", [f.request])
    assert.deepEqual(rows.map((row) => row.actor_id), [f.owner])
    console.log('PASS concurrent reviews record one decision with', firstAction, 'first')
  }

  let f = await fixture({ approved: true })
  await race({ firstActor: f.owner, firstParams: finance(f, 'settle', { id: f.request, date: today }),
    secondActor: f.reviewer, secondParams: finance(f, 'settle', { id: f.request, date: today }), code: '55000' })
  await requestState(f, 'Settled', 1)
  console.log('PASS concurrent settlements create one expense and no outstanding commitment')

  f = await fixture({ approved: true })
  await as(a, f.owner, financeSql, finance(f, 'settle', { id: f.request, date: today }))
  const { rows: [{ id: payment }] } = await admin.query('SELECT id FROM finance_expenses WHERE request_id=$1', [f.request])
  await race({ firstActor: f.owner, firstParams: finance(f, 'void-expense', { id: payment, version: 1, reason: 'Wrong invoice' }),
    secondActor: f.reviewer, secondParams: finance(f, 'settle', { id: f.request, date: today }) })
  await requestState(f, 'Settled', 1)
  console.log('PASS voiding a settlement while another settlement waits leaves exactly one live settlement')

  f = await fixture({ approved: true })
  await as(a, f.owner, financeSql, finance(f, 'settle', { id: f.request, date: today }))
  const { rows: [{ id: settled }] } = await admin.query('SELECT id FROM finance_expenses WHERE request_id=$1', [f.request])
  await race({ firstActor: f.owner, firstParams: finance(f, 'void-expense', { id: settled, version: 1, reason: 'Wrong invoice' }),
    secondActor: f.reviewer, secondParams: finance(f, 'correct-expense', { id: settled, version: 1, description: 'Stage', date: today, reason: 'Typo' }),
    code: '55000' })
  await requestState(f, 'Approved', 0)
  console.log('PASS a correction racing a void of the same version is refused')

  f = await fixture()
  await race({ firstActor: f.owner, firstSql: "SELECT set_organization_member_role($1,$2,'manager')", firstParams: [f.org, f.reviewer],
    secondActor: f.reviewer, secondParams: finance(f, 'approve', { id: f.request, comment: 'Late' }), code: '42501' })
  await requestState(f, 'Pending', 0)
  console.log('PASS role demotion denies a blocked approval')

  f = await fixture()
  await race({ firstActor: null, firstSql: "UPDATE user_accounts SET status='suspended' WHERE user_id=$1", firstParams: [f.reviewer],
    secondActor: f.reviewer, secondParams: finance(f, 'approve', { id: f.request, comment: 'Late' }), code: '42501' })
  await requestState(f, 'Pending', 0)
  console.log('PASS account suspension denies a blocked approval')

  f = await fixture({ approved: true })
  await race({ firstActor: null, firstSql: 'UPDATE events SET archived_at=now() WHERE id=$1', firstParams: [f.event],
    secondActor: f.reviewer, secondParams: finance(f, 'settle', { id: f.request, date: today }), code: '55000' })
  await requestState(f, 'Approved', 0)
  console.log('PASS archiving the event prevents a blocked settlement')

  f = await fixture({ pending: false })
  const submit = (f) => finance(f, 'request', { id: f.request, eventId: f.event, departmentId: f.department, category: 'Production',
    description: 'Stage sound', amount: 1_850_000 })
  await race({ firstActor: f.owner, firstSql: 'SELECT unassign_event_manager($1,$2)', firstParams: [f.event, f.manager],
    secondActor: f.manager, secondParams: submit(f), code: '42501' })
  assert.equal((await admin.query('SELECT count(*)::int AS n FROM finance_expense_requests WHERE id=$1', [f.request])).rows[0].n, 0)
  console.log('PASS event manager unassignment denies a blocked request submission')

  f = await fixture({ pending: false })
  await race({ firstActor: f.owner, firstSql: 'SELECT change_organization_department($1,$2,$3,$4)',
    firstParams: [f.org, f.department, 'remove-event', { eventId: f.event }],
    secondActor: f.manager, secondParams: submit(f), code: '23514' })
  console.log('PASS unlinking a department from the event refuses a blocked request that names it')

  f = await fixture()
  // The review does not depend on the requester's membership, so it neither waits for nor blocks the removal.
  await begin(a, f.owner)
  await a.query('SELECT remove_organization_member($1,$2)', [f.org, f.manager])
  await as(b, f.reviewer, financeSql, finance(f, 'approve', { id: f.request, comment: 'Still owed' }))
  await a.query('COMMIT')
  await requestState(f, 'Approved', 0)
  const { rows: [kept] } = await admin.query('SELECT requested_by FROM finance_expense_requests WHERE id=$1', [f.request])
  assert.equal(kept.requested_by, f.manager)
  console.log('PASS removing the requester keeps attribution and still permits review')

  f = await fixture({ pending: false })
  const budget = (total) => finance(f, 'budget', { eventId: f.event, total, version: 0,
    allocations: [{ departmentId: f.department, category: 'Production', amount: 1_000 }] })
  await race({ firstActor: f.owner, firstParams: budget(10_000), secondActor: f.reviewer, secondParams: budget(20_000), code: '55000' })
  let { rows: [saved] } = await admin.query('SELECT total_amount, version, updated_by FROM event_budgets WHERE event_id=$1', [f.event])
  assert.deepEqual([Number(saved.total_amount), saved.version, saved.updated_by], [10_000, 1, f.owner])
  const edit = (total) => finance(f, 'budget', { eventId: f.event, total, version: 1, allocations: [] })
  await race({ firstActor: f.owner, firstParams: edit(30_000), secondActor: f.reviewer, secondParams: edit(40_000), code: '55000' })
  ;({ rows: [saved] } = await admin.query('SELECT total_amount, version FROM event_budgets WHERE event_id=$1', [f.event]))
  assert.deepEqual([Number(saved.total_amount), saved.version], [30_000, 2])
  console.log('PASS concurrent budget creation and edits never lose an update')
} finally {
  await Promise.allSettled(clients.map((client) => client.end()))
  if (started) await server.stop()
  const resolved = fs.realpathSync(scratch)
  if (path.dirname(resolved) === temp && path.basename(resolved).startsWith('rally-b06-pg-')) {
    fs.rmSync(resolved, { recursive: true, force: true })
  }
}
