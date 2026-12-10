// B07 Procurement Management on a real PostgreSQL server with two sessions (not run by CI).
// Each schedule holds the first transaction open, confirms with pg_blocking_pids() that
// the second change_procurement call waits on it, commits, and checks the outcome and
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
const scratch = fs.mkdtempSync(path.join(temp, 'rally-b07-pg-'))
const port = randomInt(55000, 59000)
const password = randomBytes(24).toString('hex')
const server = new EmbeddedPostgres({
  databaseDir: path.join(scratch, 'cluster'), port, user: 'postgres', password, persistent: true,
  initdbFlags: ['--encoding=UTF8', '--locale=C'], onLog: () => {},
})
const clients = []
let admin, a, b
const procSql = 'SELECT change_procurement($1,$2,$3) AS id'
const outcome = (query) => query.then(() => null, (error) => error)
let today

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
  let result
  const error = await outcome(client.query(sql, params).then((value) => { result = value }))
  await client.query(error ? 'ROLLBACK' : 'COMMIT')
  if (error) throw error
  return result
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
const count = async (sql, params) => (await admin.query(sql, params)).rows[0].n
const proc = (f, action, payload) => [f.org, action, payload]
const change = async (actor, f, action, payload) => (await as(a, actor, procSql, proc(f, action, payload))).rows[0].id

// An organization with an owner, a second administrator (the reviewer), an assigned event
// manager, a department linked to the event and one active Logistics supplier.
async function fixture() {
  const createUser = () => first('INSERT INTO auth.users(id,email) VALUES (gen_random_uuid(),$1) RETURNING id', [randomUUID() + '@example.test'])
  const owner = await createUser()
  const reviewer = await createUser()
  const manager = await createUser()
  const org = await first("INSERT INTO organizations(name,org_type,approval_status,created_by) VALUES ($1,'organizer','approved',$2) RETURNING id",
    ['B07 race ' + randomUUID(), owner])
  await admin.query("INSERT INTO organization_members(organization_id,user_id,role) VALUES ($1,$2,'admin'),($1,$3,'manager')",
    [org, reviewer, manager])
  const event = await first(`INSERT INTO events(name,status,visibility,organization_id,created_by,start_date)
    VALUES ('B07 race','upcoming','draft',$1,$2,'2099-01-01') RETURNING id`, [org, owner])
  await as(a, owner, 'SELECT assign_event_manager($1,$2)', [event, manager])
  const department = randomUUID()
  await as(a, owner, 'SELECT change_organization_department($1,$2,$3,$4)', [org, department, 'create', { name: 'Logistics' }])
  await as(a, owner, 'SELECT change_organization_department($1,$2,$3,$4)', [org, department, 'add-events', { eventIds: [event] }])
  const f = { owner, reviewer, manager, org, event, department }
  f.supplier = await change(owner, f, 'supplier', { id: randomUUID(), name: 'Tema Route Logistics', category: 'Logistics',
    location: 'Tema', contactName: 'Ama Boateng', email: 'ama@example.test', phone: '+233 20 000 0101' })
  return f
}

const requestVersion = async (id) => (await admin.query('SELECT version FROM procurement_requests WHERE id=$1', [id])).rows[0].version
const quoteVersion = async (id) => (await admin.query('SELECT version FROM procurement_quotes WHERE id=$1', [id])).rows[0].version

// A request submitted by the manager with one selected quotation (10 units, GHS 10,000),
// approved by the reviewer unless `approved` is false.
async function purchase(f, { approved = true } = {}) {
  const request = await change(f.manager, f, 'request', { id: randomUUID(), eventId: f.event, departmentId: f.department,
    title: 'Transport vendor stalls', category: 'Logistics', quantity: 10, estimatedCost: 1_000_000, requiredDate: '2099-01-01' })
  const quote = { id: randomUUID(), requestId: request, supplierId: f.supplier, quantity: 10, total: 1_000_000,
    deliveryDate: '2099-01-01', terms: 'Deposit on confirmation.' }
  await change(f.owner, f, 'quote', quote)
  await change(f.owner, f, 'select-quote', { id: request, version: await requestVersion(request), quoteId: quote.id })
  if (approved) {
    await change(f.reviewer, f, 'approve', { id: request, version: await requestVersion(request), quoteId: quote.id, comment: 'Compliant.' })
  }
  return { request, quote }
}

const decisionOf = async (request) =>
  (await admin.query('SELECT current_decision_id AS id FROM procurement_requests WHERE id=$1', [request])).rows[0].id

async function order(f) {
  const p = await purchase(f)
  p.order = await change(f.owner, f, 'issue-order', { id: randomUUID(), requestId: p.request, decisionId: await decisionOf(p.request) })
  return p
}

async function race({ firstActor, firstSql = procSql, firstParams, secondActor, secondParams, code }) {
  await begin(a, firstActor)
  await a.query(firstSql, firstParams)
  await begin(b, secondActor)
  let result
  const second = outcome(b.query(procSql, secondParams).then((value) => { result = value }))
  await waitForBlock(b, a)
  await a.query('COMMIT')
  const error = await second
  await b.query(error ? 'ROLLBACK' : 'COMMIT')
  assert.equal(error?.code, code, error?.message)
  return result?.rows[0].id
}

async function orderState(id) {
  const { rows: [row] } = await admin.query(`SELECT o.status,
      (SELECT coalesce(sum(quantity),0)::int FROM procurement_deliveries WHERE order_id=o.id AND voided_at IS NULL) AS delivered,
      (SELECT coalesce(sum(amount),0)::bigint FROM procurement_payments WHERE order_id=o.id AND voided_at IS NULL) AS paid,
      (SELECT coalesce(sum(amount),0)::bigint FROM finance_expenses WHERE purchase_order_id=o.id AND voided_at IS NULL) AS expensed,
      (SELECT count(*)::int FROM finance_expenses WHERE purchase_order_id=o.id AND voided_at IS NULL) AS expenses
    FROM purchase_orders o WHERE o.id=$1`, [id])
  return { status: row.status, delivered: row.delivered, paid: Number(row.paid), expensed: Number(row.expensed), expenses: row.expenses }
}

// Starts a snapshot read whose statement (and so its MVCC snapshot) begins before
// `write` commits, but whose function body runs only after it has committed.
async function pinnedSnapshot(f, write, reader = 'get_finance_snapshot') {
  const key = randomInt(1, 2 ** 31 - 1)
  await admin.query('SELECT pg_advisory_lock($1)', [key])
  await begin(b, f.reviewer)
  const read = b.query(`SELECT ${reader}($1) AS s FROM (SELECT pg_advisory_xact_lock_shared($2)) gate`, [f.org, key])
  await waitForBlock(b, admin)
  await write()
  await admin.query('SELECT pg_advisory_unlock($1)', [key])
  const { rows: [{ s }] } = await read
  await b.query('COMMIT')
  return s
}

async function snapshotNow(f, reader = 'get_finance_snapshot') {
  await begin(b, f.reviewer)
  const { rows: [{ s }] } = await b.query(`SELECT ${reader}($1) AS s`, [f.org])
  await b.query('COMMIT')
  return s
}

// Finance counts the order's money exactly once: what is paid as actual expenses
// (one per live supplier payment), the rest of an open order as a commitment.
function countedOnce(s, orderId, total = 1_000_000) {
  const po = s.purchase_orders.find((row) => row.id === orderId)
  const actual = s.expenses.filter((row) => row.purchase_order_id === orderId && !row.voided_at)
    .reduce((sum, row) => sum + Number(row.amount), 0)
  const committed = po.status === 'Open' ? Number(po.total_amount) - Number(po.paid_amount) : 0
  assert.equal(Number(po.paid_amount), actual, 'the order reports exactly the actual expenses')
  assert.equal(committed + actual, total, JSON.stringify({ status: po.status, paid: po.paid_amount, actual }))
  return actual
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
  today = (await admin.query("SELECT to_char(finance_business_date(),'YYYY-MM-DD') AS d")).rows[0].d

  // ---- approvals ----------------------------------------------------------------------
  let f = await fixture()
  let p = await purchase(f, { approved: false })
  let version = await requestVersion(p.request)
  await race({ firstActor: f.owner, firstParams: proc(f, 'approve', { id: p.request, version, quoteId: p.quote.id, comment: 'First' }),
    secondActor: f.reviewer, secondParams: proc(f, 'reject', { id: p.request, version, comment: 'Second' }), code: '55000' })
  assert.equal(await count("SELECT count(*)::int AS n FROM procurement_decisions WHERE request_id=$1", [p.request]), 1)
  console.log('PASS concurrent reviews record one decision')

  p = await purchase(f, { approved: false })
  version = await requestVersion(p.request)
  await race({ firstActor: f.owner,
    firstParams: proc(f, 'correct-quote', { ...p.quote, version: await quoteVersion(p.quote.id), total: 1_200_000, reason: 'Fuel surcharge' }),
    secondActor: f.reviewer, secondParams: proc(f, 'approve', { id: p.request, version, quoteId: p.quote.id, comment: 'At GHS 10,000' }),
    code: '55000' })
  assert.equal(await count("SELECT count(*)::int AS n FROM procurement_decisions WHERE request_id=$1", [p.request]), 0)
  console.log('PASS an approval racing a quotation correction is refused as stale, never applied to the new price')

  p = await purchase(f, { approved: false })
  version = await requestVersion(p.request)
  await race({ firstActor: f.reviewer, firstParams: proc(f, 'approve', { id: p.request, version, quoteId: p.quote.id, comment: 'At GHS 10,000' }),
    secondActor: f.owner,
    secondParams: proc(f, 'correct-quote', { ...p.quote, version: await quoteVersion(p.quote.id), total: 1_200_000, reason: 'Fuel surcharge' }) })
  let { rows: decisions } = await admin.query('SELECT decision, total_amount, superseded_at FROM procurement_decisions WHERE request_id=$1', [p.request])
  assert.deepEqual(decisions.map((row) => [row.decision, Number(row.total_amount), !!row.superseded_at]), [['Approved', 1_000_000, true]])
  assert.equal((await admin.query('SELECT status FROM procurement_requests WHERE id=$1', [p.request])).rows[0].status, 'Pending')
  console.log('PASS a correction committed after an approval withdraws it and keeps it as superseded history')

  // ---- purchase orders ----------------------------------------------------------------
  f = await fixture()
  p = await purchase(f)
  let decision = await decisionOf(p.request)
  await race({ firstActor: f.owner, firstParams: proc(f, 'issue-order', { id: randomUUID(), requestId: p.request, decisionId: decision }),
    secondActor: f.reviewer, secondParams: proc(f, 'issue-order', { id: randomUUID(), requestId: p.request, decisionId: decision }), code: '55000' })
  assert.equal(await count('SELECT count(*)::int AS n FROM purchase_orders WHERE request_id=$1', [p.request]), 1)
  assert.equal(await count('SELECT last_order_number AS n FROM procurement_counters WHERE organization_id=$1', [f.org]), 1)
  console.log('PASS concurrent order issuance for one request creates one purchase order and consumes one number')

  const [one, two] = [await purchase(f), await purchase(f)]
  await race({ firstActor: f.owner, firstParams: proc(f, 'issue-order', { id: randomUUID(), requestId: one.request, decisionId: await decisionOf(one.request) }),
    secondActor: f.reviewer, secondParams: proc(f, 'issue-order', { id: randomUUID(), requestId: two.request, decisionId: await decisionOf(two.request) }) })
  let { rows: numbers } = await admin.query('SELECT number FROM purchase_orders WHERE organization_id=$1 ORDER BY number', [f.org])
  assert.deepEqual(numbers.map((row) => row.number), ['PO-0001', 'PO-0002', 'PO-0003'])
  console.log('PASS concurrent orders for different requests take consecutive, unique numbers')

  // A fresh organization: the first two orders race to create its number counter.
  f = await fixture()
  const [three, four] = [await purchase(f), await purchase(f)]
  await race({ firstActor: f.owner, firstParams: proc(f, 'issue-order', { id: randomUUID(), requestId: three.request, decisionId: await decisionOf(three.request) }),
    secondActor: f.reviewer, secondParams: proc(f, 'issue-order', { id: randomUUID(), requestId: four.request, decisionId: await decisionOf(four.request) }) })
  ;({ rows: numbers } = await admin.query('SELECT number FROM purchase_orders WHERE organization_id=$1 ORDER BY number', [f.org]))
  assert.deepEqual(numbers.map((row) => row.number), ['PO-0001', 'PO-0002'])
  console.log('PASS the first orders of an organization race safely to create its number counter')

  p = await purchase(f)
  decision = await decisionOf(p.request)
  await race({ firstActor: f.owner, firstParams: proc(f, 'cancel-request', { id: p.request, version: await requestVersion(p.request), reason: 'Event scaled down' }),
    secondActor: f.reviewer, secondParams: proc(f, 'issue-order', { id: randomUUID(), requestId: p.request, decisionId: decision }), code: '55000' })
  assert.equal(await count('SELECT count(*)::int AS n FROM purchase_orders WHERE request_id=$1', [p.request]), 0)
  console.log('PASS cancelling a request refuses an order issuance waiting on it')

  p = await purchase(f)
  decision = await decisionOf(p.request)
  await race({ firstActor: f.owner, firstParams: proc(f, 'set-supplier-active', { id: f.supplier, version: 1, active: false, reason: 'Failed inspection' }),
    secondActor: f.reviewer, secondParams: proc(f, 'issue-order', { id: randomUUID(), requestId: p.request, decisionId: decision }), code: '55000' })
  assert.equal(await count('SELECT count(*)::int AS n FROM purchase_orders WHERE request_id=$1', [p.request]), 0)
  console.log('PASS deactivating the supplier refuses an order issuance waiting on it')

  // ---- deliveries and payments --------------------------------------------------------
  f = await fixture()
  p = await order(f)
  await race({ firstActor: f.owner, firstParams: proc(f, 'delivery', { id: randomUUID(), orderId: p.order, quantity: 6, date: today }),
    secondActor: f.reviewer, secondParams: proc(f, 'delivery', { id: randomUUID(), orderId: p.order, quantity: 6, date: today }), code: '23514' })
  assert.deepEqual(await orderState(p.order), { status: 'Open', delivered: 6, paid: 0, expensed: 0, expenses: 0 })
  console.log('PASS concurrent deliveries never exceed the ordered quantity')

  await race({ firstActor: f.owner, firstParams: proc(f, 'payment', { id: randomUUID(), orderId: p.order, amount: 600_000, date: today }),
    secondActor: f.reviewer, secondParams: proc(f, 'payment', { id: randomUUID(), orderId: p.order, amount: 600_000, date: today }), code: '23514' })
  assert.deepEqual(await orderState(p.order), { status: 'Open', delivered: 6, paid: 600_000, expensed: 600_000, expenses: 1 })
  console.log('PASS concurrent payments never exceed the order total and leave one expense per payment')

  // The final delivery and the final payment race: whichever commits second closes the order.
  await race({ firstActor: f.owner, firstParams: proc(f, 'payment', { id: randomUUID(), orderId: p.order, amount: 400_000, date: today }),
    secondActor: f.reviewer, secondParams: proc(f, 'delivery', { id: randomUUID(), orderId: p.order, quantity: 4, date: today }) })
  assert.deepEqual(await orderState(p.order), { status: 'Closed', delivered: 10, paid: 1_000_000, expensed: 1_000_000, expenses: 2 })
  console.log('PASS the last delivery and the last payment racing close the order exactly once')

  const { rows: [{ id: lastPayment }] } = await admin.query('SELECT id FROM procurement_payments WHERE order_id=$1 AND amount=400000', [p.order])
  await race({ firstActor: f.owner, firstParams: proc(f, 'void-payment', { id: lastPayment, reason: 'Bounced transfer' }),
    secondActor: f.reviewer, secondParams: proc(f, 'void-payment', { id: lastPayment, reason: 'Duplicate' }), code: '55000' })
  assert.deepEqual(await orderState(p.order), { status: 'Open', delivered: 10, paid: 600_000, expensed: 600_000, expenses: 1 })
  assert.equal(await count("SELECT count(*)::int AS n FROM finance_activity a JOIN finance_expenses e ON e.id=a.entity_id WHERE e.supplier_payment_id=$1 AND a.action='voided'", [lastPayment]), 1)
  console.log('PASS concurrent voids reverse a payment and its expense once and reopen the order')

  // A void frees the balance: a payment waiting on it then fits.
  const { rows: [{ id: deposit }] } = await admin.query('SELECT id FROM procurement_payments WHERE order_id=$1 AND voided_at IS NULL', [p.order])
  await race({ firstActor: f.owner, firstParams: proc(f, 'void-payment', { id: deposit, reason: 'Wrong order' }),
    secondActor: f.reviewer, secondParams: proc(f, 'payment', { id: randomUUID(), orderId: p.order, amount: 1_000_000, date: today }) })
  assert.deepEqual(await orderState(p.order), { status: 'Closed', delivered: 10, paid: 1_000_000, expensed: 1_000_000, expenses: 1 })
  console.log('PASS a payment waiting on a void sees the freed balance and never overpays')

  p = await order(f)
  const { rows: [{ version: orderVersion }] } = await admin.query('SELECT version FROM purchase_orders WHERE id=$1', [p.order])
  await race({ firstActor: f.owner, firstParams: proc(f, 'cancel-order', { id: p.order, version: orderVersion, reason: 'Supplier withdrew' }),
    secondActor: f.reviewer, secondParams: proc(f, 'payment', { id: randomUUID(), orderId: p.order, amount: 100_000, date: today }), code: '55000' })
  assert.deepEqual(await orderState(p.order), { status: 'Cancelled', delivered: 0, paid: 0, expensed: 0, expenses: 0 })
  console.log('PASS cancelling an order refuses a payment waiting on it')

  const orderVersionOf = async (id) => (await admin.query('SELECT version FROM purchase_orders WHERE id=$1', [id])).rows[0].version
  p = await order(f)
  await race({ firstActor: f.owner, firstParams: proc(f, 'cancel-order', { id: p.order, version: await orderVersionOf(p.order), reason: 'Supplier withdrew' }),
    secondActor: f.reviewer, secondParams: proc(f, 'delivery', { id: randomUUID(), orderId: p.order, quantity: 2, date: today }), code: '55000' })
  assert.deepEqual(await orderState(p.order), { status: 'Cancelled', delivered: 0, paid: 0, expensed: 0, expenses: 0 })
  console.log('PASS cancelling an order refuses a delivery waiting on it')

  // The other direction: a partial payment or delivery commits first, and a
  // cancellation prepared against the order's earlier version waits on it.
  p = await order(f)
  let staleVersion = await orderVersionOf(p.order)
  await race({ firstActor: f.reviewer, firstParams: proc(f, 'payment', { id: randomUUID(), orderId: p.order, amount: 250_000, date: today }),
    secondActor: f.owner, secondParams: proc(f, 'cancel-order', { id: p.order, version: staleVersion, reason: 'Supplier withdrew' }), code: '55000' })
  assert.deepEqual(await orderState(p.order), { status: 'Open', delivered: 0, paid: 250_000, expensed: 250_000, expenses: 1 })
  assert.equal(await orderVersionOf(p.order), staleVersion + 1, 'a partial payment advances the open order version once')
  console.log('PASS a cancellation prepared before a partial payment is refused as stale; the deposit stands')

  staleVersion = await orderVersionOf(p.order)
  await race({ firstActor: f.reviewer, firstParams: proc(f, 'delivery', { id: randomUUID(), orderId: p.order, quantity: 3, date: today }),
    secondActor: f.owner, secondParams: proc(f, 'cancel-order', { id: p.order, version: staleVersion, reason: 'Supplier withdrew' }), code: '55000' })
  assert.deepEqual(await orderState(p.order), { status: 'Open', delivered: 3, paid: 250_000, expensed: 250_000, expenses: 1 })
  assert.equal(await orderVersionOf(p.order), staleVersion + 1, 'a partial delivery advances the open order version once')
  // Even at the current version, an order with a recorded delivery cannot be cancelled.
  const refused = await outcome(change(f.owner, f, 'cancel-order', { id: p.order, version: await orderVersionOf(p.order), reason: 'Supplier withdrew' }))
  assert.equal(refused?.code, '55000')
  assert.match(refused.message, /Deliveries are recorded against this purchase order/)
  assert.equal((await orderState(p.order)).status, 'Open')
  console.log('PASS a cancellation prepared before a partial delivery is refused as stale, and no order with a delivery can be cancelled')

  // Numbers past PO-9999 keep every digit, also when issued concurrently.
  f = await fixture()
  await order(f)
  await admin.query('ALTER TABLE procurement_counters DISABLE TRIGGER guard_procurement_counter_update')
  await admin.query('UPDATE procurement_counters SET last_order_number = 9998 WHERE organization_id=$1', [f.org])
  await admin.query('ALTER TABLE procurement_counters ENABLE TRIGGER guard_procurement_counter_update')
  const [five, six] = [await purchase(f), await purchase(f)]
  await race({ firstActor: f.owner, firstParams: proc(f, 'issue-order', { id: randomUUID(), requestId: five.request, decisionId: await decisionOf(five.request) }),
    secondActor: f.reviewer, secondParams: proc(f, 'issue-order', { id: randomUUID(), requestId: six.request, decisionId: await decisionOf(six.request) }) })
  await order(f)
  ;({ rows: numbers } = await admin.query('SELECT number FROM purchase_orders WHERE organization_id=$1', [f.org]))
  assert.deepEqual(numbers.map((row) => row.number).sort(), ['PO-0001', 'PO-10000', 'PO-10001', 'PO-9999'])
  assert.equal(await count('SELECT last_order_number AS n FROM procurement_counters WHERE organization_id=$1', [f.org]), 10001)
  console.log('PASS concurrent issuance across PO-9999 takes PO-9999 and PO-10000, then PO-10001, untruncated')

  // ---- permission changes while a write waits ----------------------------------------
  f = await fixture()
  p = await purchase(f, { approved: false })
  version = await requestVersion(p.request)
  await race({ firstActor: f.owner, firstSql: "SELECT set_organization_member_role($1,$2,'manager')", firstParams: [f.org, f.reviewer],
    secondActor: f.reviewer, secondParams: proc(f, 'approve', { id: p.request, version, quoteId: p.quote.id, comment: 'Late' }), code: '42501' })
  assert.equal(await count("SELECT count(*)::int AS n FROM procurement_decisions WHERE request_id=$1", [p.request]), 0)
  console.log('PASS role demotion denies a blocked approval')

  f = await fixture()
  p = await order(f)
  await race({ firstActor: null, firstSql: "UPDATE user_accounts SET status='suspended' WHERE user_id=$1", firstParams: [f.reviewer],
    secondActor: f.reviewer, secondParams: proc(f, 'payment', { id: randomUUID(), orderId: p.order, amount: 100_000, date: today }), code: '42501' })
  assert.equal((await orderState(p.order)).expenses, 0)
  console.log('PASS account suspension denies a blocked payment')

  f = await fixture()
  p = await order(f)
  await race({ firstActor: null, firstSql: 'UPDATE events SET archived_at=now() WHERE id=$1', firstParams: [f.event],
    secondActor: f.reviewer, secondParams: proc(f, 'delivery', { id: randomUUID(), orderId: p.order, quantity: 1, date: today }), code: '55000' })
  assert.equal((await orderState(p.order)).delivered, 0)
  console.log('PASS archiving the event prevents a blocked delivery')

  f = await fixture()
  const submit = (id) => proc(f, 'request', { id, eventId: f.event, departmentId: f.department, title: 'Vans', category: 'Logistics',
    quantity: 2, estimatedCost: 300_000, requiredDate: '2099-01-01' })
  let id = randomUUID()
  await race({ firstActor: f.owner, firstSql: 'SELECT unassign_event_manager($1,$2)', firstParams: [f.event, f.manager],
    secondActor: f.manager, secondParams: submit(id), code: '42501' })
  assert.equal(await count('SELECT count(*)::int AS n FROM procurement_requests WHERE id=$1', [id]), 0)
  console.log('PASS event manager unassignment denies a blocked request submission')

  f = await fixture()
  id = randomUUID()
  await race({ firstActor: f.owner, firstSql: 'SELECT change_organization_department($1,$2,$3,$4)',
    firstParams: [f.org, f.department, 'remove-event', { eventId: f.event }],
    secondActor: f.manager, secondParams: proc(f, 'request', { id, eventId: f.event, departmentId: f.department, title: 'Vans',
      category: 'Logistics', quantity: 2, estimatedCost: 300_000, requiredDate: '2099-01-01' }), code: '23514' })
  assert.equal(await count('SELECT count(*)::int AS n FROM procurement_requests WHERE id=$1', [id]), 0)
  console.log('PASS unlinking the department from the event refuses a blocked request that names it')

  // ---- idempotent creation under concurrency ------------------------------------------
  f = await fixture()
  p = await order(f)
  const pay = { id: randomUUID(), orderId: p.order, amount: 250_000, date: today, reference: 'MoMo 4411' }
  assert.equal(await race({ firstActor: f.owner, firstParams: proc(f, 'payment', pay), secondActor: f.owner, secondParams: proc(f, 'payment', pay) }), pay.id)
  assert.deepEqual(await orderState(p.order), { status: 'Open', delivered: 0, paid: 250_000, expensed: 250_000, expenses: 1 })
  console.log('PASS a payment retried while the original is in flight waits for it and records it once')

  // The response was lost after the commit and the client resends: still one payment and one expense.
  assert.equal(await change(f.owner, f, 'payment', pay), pay.id)
  assert.deepEqual(await orderState(p.order), { status: 'Open', delivered: 0, paid: 250_000, expensed: 250_000, expenses: 1 })
  for (const [secondActor, details] of [[f.reviewer, {}], [f.owner, { amount: 250_001 }]]) {
    const again = { ...pay, id: randomUUID() }
    await race({ firstActor: f.owner, firstParams: proc(f, 'payment', again), secondActor, secondParams: proc(f, 'payment', { ...again, ...details }), code: '55000' })
    assert.equal(await count('SELECT count(*)::int AS n FROM procurement_payments WHERE id=$1', [again.id]), 1)
  }
  assert.equal((await orderState(p.order)).expenses, 3)
  console.log('PASS a concurrent reuse of a payment id by someone else, or with different details, is refused')

  p = await purchase(f)
  const issue = { id: randomUUID(), requestId: p.request, decisionId: await decisionOf(p.request) }
  assert.equal(await race({ firstActor: f.owner, firstParams: proc(f, 'issue-order', issue), secondActor: f.owner, secondParams: proc(f, 'issue-order', issue) }), issue.id)
  assert.equal(await count('SELECT count(*)::int AS n FROM purchase_orders WHERE request_id=$1', [p.request]), 1)
  console.log('PASS an order issuance retried while the original is in flight returns the same order')

  const delivery = { id: randomUUID(), orderId: issue.id, quantity: 3, date: today }
  assert.equal(await race({ firstActor: f.owner, firstParams: proc(f, 'delivery', delivery), secondActor: f.owner, secondParams: proc(f, 'delivery', delivery) }), delivery.id)
  assert.equal((await orderState(issue.id)).delivered, 3)
  console.log('PASS a delivery retried while the original is in flight is recorded once')

  // ---- consistent Finance reads while supplier payments move -------------------------
  f = await fixture()
  p = await order(f)
  const settle = { id: randomUUID(), orderId: p.order, amount: 400_000, date: today }
  let s = await pinnedSnapshot(f, () => change(f.owner, f, 'payment', settle))
  assert.equal(countedOnce(s, p.order), 0)
  assert.equal(countedOnce(await snapshotNow(f), p.order), 400_000)
  console.log('PASS a Finance read during a supplier payment counts the order once (before), never twice')

  s = await pinnedSnapshot(f, () => change(f.owner, f, 'void-payment', { id: settle.id, reason: 'Bounced' }))
  assert.equal(countedOnce(s, p.order), 400_000)
  assert.equal(countedOnce(await snapshotNow(f), p.order), 0)
  console.log('PASS a Finance read during a payment void counts the order once (before), never zero times')

  s = await pinnedSnapshot(f, () => change(f.owner, f, 'payment', { id: randomUUID(), orderId: p.order, amount: 100_000, date: today }),
    'get_procurement_snapshot')
  const po = s.orders.find((row) => row.id === p.order)
  assert.equal(Number(po.paid_amount), s.payments.filter((row) => row.order_id === p.order && !row.voided_at)
    .reduce((sum, row) => sum + Number(row.amount), 0))
  console.log('PASS a Procurement read during a payment reports paid totals that match its payments')

  // Many reads interleaved with payment/void cycles on another connection: every snapshot is whole.
  let writing = true
  const writer = (async () => {
    try {
      for (let cycle = 0; cycle < 20; cycle++) {
        const payment = randomUUID()
        await change(f.owner, f, 'payment', { id: payment, orderId: p.order, amount: 300_000, date: today })
        await change(f.owner, f, 'void-payment', { id: payment, reason: 'Cycle ' + cycle })
      }
    } finally {
      writing = false
    }
  })()
  const seen = new Set()
  let reads = 0
  while (writing) {
    seen.add(countedOnce(await snapshotNow(f), p.order))
    reads++
  }
  await writer
  assert.ok(reads > 0)
  console.log('PASS', reads, 'Finance reads during 20 payment/void cycles each counted the order exactly once (saw actual',
    [...seen].sort((x, y) => x - y).join(' and ') + ')')
} finally {
  await Promise.allSettled(clients.map((client) => client.end()))
  if (started) await server.stop()
  const resolved = fs.realpathSync(scratch)
  if (path.dirname(resolved) === temp && path.basename(resolved).startsWith('rally-b07-pg-')) {
    fs.rmSync(resolved, { recursive: true, force: true })
  }
}
