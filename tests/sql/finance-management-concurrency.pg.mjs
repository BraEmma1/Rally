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

// Starts a snapshot read whose statement (and so its MVCC snapshot) begins before
// `write` commits, but whose function body runs only after it has committed: the
// gate is an advisory lock the reader must wait for after its statement started.
async function pinnedSnapshot(f, write) {
  const key = randomInt(1, 2 ** 31 - 1)
  await admin.query('SELECT pg_advisory_lock($1)', [key])
  await begin(b, f.reviewer)
  const read = b.query('SELECT get_finance_snapshot($1) AS s FROM (SELECT pg_advisory_xact_lock_shared($2)) gate', [f.org, key])
  await waitForBlock(b, admin)
  await write()
  await admin.query('SELECT pg_advisory_unlock($1)', [key])
  const { rows: [{ s }] } = await read
  await b.query('COMMIT')
  return s
}

async function snapshotNow(f) {
  await begin(b, f.reviewer)
  const { rows: [{ s }] } = await b.query('SELECT get_finance_snapshot($1) AS s', [f.org])
  await b.query('COMMIT')
  return s
}

// The request's money is counted exactly once: as a commitment (Approved, no live
// settlement) or as an actual expense (Settled, one live settlement).
function countedOnce(s, f, amount = 1_850_000) {
  const request = s.requests.find((row) => row.id === f.request)
  const live = s.expenses.filter((row) => row.request_id === f.request && !row.voided_at)
  const committed = request.status === 'Approved' ? request.amount : 0
  const actual = live.reduce((sum, row) => sum + row.amount, 0)
  assert.equal(committed + actual, amount, JSON.stringify({ status: request.status, live: live.length }))
  assert.equal(request.status === 'Settled', live.length === 1)
  return request.status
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

  // ---- consistent reads while money moves ----------------------------------------------
  f = await fixture({ approved: true })
  // Control: separate statements (as separate client reads were) straddle a settlement and count it twice.
  await begin(b, f.reviewer)
  const { rows: [before] } = await b.query('SELECT status, amount FROM finance_expense_requests WHERE id=$1', [f.request])
  await as(a, f.owner, financeSql, finance(f, 'settle', { id: f.request, date: today }))
  const { rows: after } = await b.query('SELECT amount FROM finance_expenses WHERE request_id=$1 AND voided_at IS NULL', [f.request])
  await b.query('COMMIT')
  assert.equal(before.status, 'Approved')
  assert.equal((before.status === 'Approved' ? Number(before.amount) : 0) + after.reduce((sum, row) => sum + Number(row.amount), 0), 3_700_000)
  const { rows: [{ id: firstPayment }] } = await admin.query('SELECT id FROM finance_expenses WHERE request_id=$1', [f.request])
  await as(a, f.owner, financeSql, finance(f, 'void-expense', { id: firstPayment, version: 1, reason: 'Reset for the read test' }))
  // The snapshot read started before the settlement committed and finished after it: it sees the state before, whole.
  let s = await pinnedSnapshot(f, () => as(a, f.owner, financeSql, finance(f, 'settle', { id: f.request, date: today })))
  assert.equal(countedOnce(s, f), 'Approved')
  assert.equal(countedOnce(await snapshotNow(f), f), 'Settled')
  console.log('PASS a report read during a settlement counts the request once (before), never twice')

  const { rows: [{ id: livePayment }] } = await admin.query('SELECT id FROM finance_expenses WHERE request_id=$1 AND voided_at IS NULL', [f.request])
  s = await pinnedSnapshot(f, () => as(a, f.owner, financeSql, finance(f, 'void-expense', { id: livePayment, version: 1, reason: 'Wrong invoice' })))
  assert.equal(countedOnce(s, f), 'Settled')
  assert.equal(countedOnce(await snapshotNow(f), f), 'Approved')
  console.log('PASS a report read during a void counts the request once (before), never zero times')

  // Many reads interleaved with settle/void cycles on another connection: every snapshot is whole.
  let writing = true
  const writer = (async () => {
    try {
      for (let cycle = 0; cycle < 20; cycle++) {
        await as(a, f.owner, financeSql, finance(f, 'settle', { id: f.request, date: today }))
        const { rows: [{ id }] } = await admin.query('SELECT id FROM finance_expenses WHERE request_id=$1 AND voided_at IS NULL', [f.request])
        await as(a, f.owner, financeSql, finance(f, 'void-expense', { id, version: 1, reason: 'Cycle ' + cycle }))
      }
    } finally {
      writing = false
    }
  })()
  const seen = new Set()
  let reads = 0
  while (writing) {
    seen.add(countedOnce(await snapshotNow(f), f))
    reads++
  }
  await writer
  assert.ok(reads > 0)
  console.log('PASS', reads, 'snapshot reads during 20 settle/void cycles each counted the request exactly once (saw', [...seen].sort().join(' and ') + ')')

  // ---- idempotent creation under concurrency ---------------------------------------------
  f = await fixture({ pending: false })
  const cables = randomUUID()
  const create = (details = {}) => finance(f, 'expense', { id: cables, eventId: f.event, departmentId: f.department,
    category: 'Production', description: 'Cables', amount: 42_000, date: today, ...details })
  await begin(a, f.owner)
  await a.query(financeSql, create())
  await begin(b, f.owner)
  const resent = b.query(financeSql, create())
  await waitForBlock(b, a)
  await a.query('COMMIT')
  const { rows: [{ change_event_finance: returned }] } = await resent
  await b.query('COMMIT')
  assert.equal(returned, cables)
  assert.equal((await admin.query('SELECT count(*)::int AS n FROM finance_expenses WHERE id=$1', [cables])).rows[0].n, 1)
  assert.equal((await admin.query("SELECT count(*)::int AS n FROM finance_activity WHERE entity_id=$1 AND action='created'", [cables])).rows[0].n, 1)
  console.log('PASS a retry sent while the original creation is still in flight waits for it and returns the same record')

  // After the commit, the response is lost and the client resends: still one record.
  await as(b, f.owner, financeSql, create())
  assert.equal((await admin.query('SELECT count(*)::int AS n FROM finance_expenses WHERE id=$1', [cables])).rows[0].n, 1)
  for (const [secondActor, details] of [[f.reviewer, {}], [f.owner, { amount: 42_001 }]]) {
    const id = randomUUID()
    await race({ firstActor: f.owner, firstParams: create({ id }), secondActor, secondParams: create({ id, ...details }), code: '55000' })
    assert.equal((await admin.query('SELECT count(*)::int AS n FROM finance_expenses WHERE id=$1', [id])).rows[0].n, 1)
  }
  console.log('PASS a concurrent reuse of the id by someone else, or with different details, is refused')
} finally {
  await Promise.allSettled(clients.map((client) => client.end()))
  if (started) await server.stop()
  const resolved = fs.realpathSync(scratch)
  if (path.dirname(resolved) === temp && path.basename(resolved).startsWith('rally-b06-pg-')) {
    fs.rmSync(resolved, { recursive: true, force: true })
  }
}
