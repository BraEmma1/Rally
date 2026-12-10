// B07 Procurement Management (migration 20261205000000) on PGlite. See boot.mjs for
// what this does and does not prove. Concurrency is in procurement-management-concurrency.pg.mjs.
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
const sup = async (sql, params = []) => (await db.query(sql, params)).rows
const first = async (sql, params) => (await sup(sql, params))[0].id
const uuid = () => first('SELECT gen_random_uuid() AS id')
async function fails(promise, code, pattern) {
  try {
    await promise
  } catch (error) {
    if (code) assert.equal(error.code, code, error.message)
    if (pattern) assert.match(error.message, pattern)
    return
  }
  assert.fail('Expected the operation to be refused')
}
let passed = 0
const done = (name) => { passed += 1; console.log('ok - ' + name) }

const users = {}
for (const name of ['owner', 'admin', 'admin2', 'manager', 'unassigned', 'lead', 'other', 'suspended', 'demoted']) {
  users[name] = await first('INSERT INTO auth.users (id,email) VALUES (gen_random_uuid(),$1) RETURNING id', [name + '@example.test'])
}
const makeOrg = (name, user) => first(
  "INSERT INTO organizations (name,org_type,approval_status,created_by) VALUES ($1,'organizer','approved',$2) RETURNING id", [name, user])
const org = await makeOrg('Procurement fixture', users.owner)
const otherOrg = await makeOrg('Other procurement fixture', users.other)
for (const [orgId, name, role] of [
  [org, 'owner', 'owner'], [org, 'admin', 'admin'], [org, 'admin2', 'admin'], [org, 'manager', 'manager'],
  [org, 'unassigned', 'manager'], [org, 'lead', 'manager'], [org, 'suspended', 'admin'], [org, 'demoted', 'admin'],
  [otherOrg, 'other', 'owner'],
]) {
  await sup('INSERT INTO organization_members (organization_id,user_id,role) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [orgId, users[name], role])
}
const makeEvent = (name, orgId, user) => first(
  "INSERT INTO events (name,status,visibility,organization_id,created_by,start_date) VALUES ($1,'upcoming','draft',$2,$3,'2099-01-01') RETURNING id",
  [name, orgId, user])
const summit = await makeEvent('Summit', org, users.owner)
const market = await makeEvent('Market', org, users.owner)
const foreign = await makeEvent('Foreign', otherOrg, users.other)
await as(users.owner, 'SELECT assign_event_manager($1,$2)', [summit, users.manager])

const department = async (orgId, actor, name) => {
  const id = await uuid()
  await as(actor, 'SELECT change_organization_department($1,$2,$3,$4)', [orgId, id, 'create', JSON.stringify({ name })])
  return id
}
const logistics = await department(org, users.owner, 'Logistics')
const marketing = await department(org, users.owner, 'Marketing')
const retired = await department(org, users.owner, 'Retired')
const foreignDepartment = await department(otherOrg, users.other, 'Foreign logistics')
await as(users.owner, 'SELECT change_organization_department($1,$2,$3,$4)', [org, logistics, 'add-events', JSON.stringify({ eventIds: [summit] })])
// A department lead with no event assignment holds no purchasing authority.
await as(users.owner, 'SELECT change_organization_department($1,$2,$3,$4)', [org, logistics, 'add-members', JSON.stringify({ personIds: [users.lead] })])
await as(users.owner, 'SELECT change_organization_department($1,$2,$3,$4)', [org, logistics, 'lead', JSON.stringify({ personId: users.lead })])
await as(users.owner, 'SELECT change_organization_department($1,$2,$3,$4)', [org, retired, 'archive', '{}'])

const proc = (actor, action, payload, orgId = org) =>
  as(actor, 'SELECT change_procurement($1,$2,$3) AS id', [orgId, action, JSON.stringify(payload)]).then((rows) => rows[0].id)
const finance = (actor, action, payload) =>
  as(actor, 'SELECT change_event_finance($1,$2,$3) AS id', [org, action, JSON.stringify(payload)]).then((rows) => rows[0].id)
const snapshot = async (actor, orgId = org) => (await as(actor, 'SELECT get_procurement_snapshot($1) AS s', [orgId]))[0].s
const financeSnapshot = async (actor) => (await as(actor, 'SELECT get_finance_snapshot($1) AS s', [org]))[0].s
const today = (await sup("SELECT to_char(finance_business_date(),'YYYY-MM-DD') AS d"))[0].d
const tomorrow = (await sup("SELECT to_char(finance_business_date() + 1,'YYYY-MM-DD') AS d"))[0].d
const later = (await sup("SELECT to_char(finance_business_date() + 14,'YYYY-MM-DD') AS d"))[0].d
const history = (entityId) => sup('SELECT entity, action, actor_id, reason FROM procurement_activity WHERE entity_id=$1 ORDER BY created_at, id', [entityId])
const request = (id) => sup('SELECT * FROM procurement_requests WHERE id=$1', [id]).then((rows) => rows[0])
const order = (id) => sup('SELECT * FROM purchase_orders WHERE id=$1', [id]).then((rows) => rows[0])

// ---- suppliers ------------------------------------------------------------------
const routeId = await uuid()
const route = { id: routeId, name: 'Tema Route Logistics', category: 'Logistics', location: 'Tema', contactName: 'Daniel Quaye',
  email: 'orders@route.example.test', phone: '+233 20 000 0101' }
for (const actor of ['manager', 'unassigned', 'lead', 'other']) await fails(proc(users[actor], 'supplier', route), '42501')
await fails(proc(users.owner, 'supplier', { ...route, category: 'Plumbing' }), '23514', /service category/)
await fails(proc(users.owner, 'supplier', { ...route, email: 'not-an-email' }), '23514', /valid email/)
await fails(proc(users.owner, 'supplier', { ...route, name: '   ' }), '23514', /supplier name/)
assert.equal(await proc(users.owner, 'supplier', route), routeId)
assert.equal(await proc(users.owner, 'supplier', { ...route, name: '  Tema Route Logistics ' }), routeId, 'a resent creation returns the original')
await fails(proc(users.owner, 'supplier', { ...route, location: 'Accra' }), '55000', /different details/)
await fails(proc(users.admin, 'supplier', route), '55000', /different details/)
await fails(proc(users.owner, 'supplier', { ...route, id: await uuid(), name: 'tema  route LOGISTICS' }), '23505', /already uses this name/)
const backupId = await proc(users.admin, 'supplier', { id: await uuid(), name: 'Kumasi Haulage', category: 'Logistics',
  location: 'Kumasi', contactName: 'Ama Boateng' })
const caterer = await proc(users.admin, 'supplier', { id: await uuid(), name: 'Osu Table Catering', category: 'Catering',
  location: 'Accra', contactName: 'Efua Agyapong' })
await fails(proc(users.owner, 'update-supplier', { ...route, version: 2, phone: '+233 20 000 0202' }), '55000', /changed since/)
await fails(proc(users.owner, 'update-supplier', { ...route, version: 1 }), '23514', /Change at least one detail/)
await proc(users.owner, 'update-supplier', { ...route, version: 1, phone: '+233 20 000 0202' })
await fails(proc(users.owner, 'set-supplier-active', { id: backupId, version: 1, active: false }), '23514', /reason for deactivating/)
await proc(users.owner, 'set-supplier-active', { id: backupId, version: 1, active: false, reason: 'Failed the vehicle inspection' })
await fails(proc(users.owner, 'set-supplier-active', { id: backupId, version: 2, active: false, reason: 'Again' }), '55000', /already inactive/)
let [backup] = await sup('SELECT * FROM procurement_suppliers WHERE id=$1', [backupId])
assert.deepEqual([backup.active, backup.deactivation_reason, backup.deactivated_by], [false, 'Failed the vehicle inspection', users.owner])
assert.deepEqual((await history(routeId)).map((row) => row.action), ['created', 'updated'])
done('suppliers: owners and admins create, edit and deactivate with reasons; names unique among active suppliers; idempotent creation')

// ---- requests --------------------------------------------------------------------
const stallsId = await uuid()
const stalls = { id: stallsId, eventId: summit, departmentId: logistics, title: 'Transport modular vendor stalls', category: 'Logistics',
  quantity: 12, estimatedCost: 680_000, requiredDate: later, instructions: 'Deliver in two batches.' }
for (const actor of ['unassigned', 'lead', 'other']) await fails(proc(users[actor], 'request', stalls), '42501')
await fails(proc(users.manager, 'request', { ...stalls, eventId: market }), '42501')
await fails(proc(users.manager, 'request', { ...stalls, departmentId: marketing }), '23514', /assigned to this event/)
await fails(proc(users.manager, 'request', { ...stalls, departmentId: retired }), '23514', /active department/)
await fails(proc(users.manager, 'request', { ...stalls, departmentId: foreignDepartment }), '23514', /department in this organization/)
await fails(proc(users.manager, 'request', { ...stalls, eventId: foreign }), '42501')
for (const quantity of [0, -1, 1.5, 1_000_001, '12']) await fails(proc(users.manager, 'request', { ...stalls, quantity }), '23514', /whole quantity/)
for (const estimatedCost of [0, 1.5, 100_000_000_001]) await fails(proc(users.manager, 'request', { ...stalls, estimatedCost }), '23514', /positive GHS amount/)
for (const requiredDate of ['2026-02-30', 'soon', '1999-12-31']) await fails(proc(users.manager, 'request', { ...stalls, requiredDate }), '23514', /valid date/)
assert.equal(await proc(users.manager, 'request', stalls), stallsId)
assert.equal(await proc(users.manager, 'request', stalls), stallsId, 'a resent request returns the original')
await fails(proc(users.manager, 'request', { ...stalls, quantity: 13 }), '55000', /different details/)
assert.equal((await sup('SELECT count(*)::int AS n FROM procurement_requests WHERE id=$1', [stallsId]))[0].n, 1)
const ownerRequestId = await proc(users.owner, 'request', { id: await uuid(), eventId: summit, departmentId: marketing,
  title: 'Lunch for volunteers', category: 'Catering', quantity: 90, estimatedCost: 550_000, requiredDate: later })
let managerView = await snapshot(users.manager)
assert.deepEqual(managerView.requests.map((row) => row.id), [stallsId], 'a requester reads only their own requests')
for (const key of ['suppliers', 'quotes', 'decisions', 'orders', 'deliveries', 'payments']) assert.deepEqual(managerView[key], [], key)
assert.deepEqual(managerView.activity.map((row) => [row.entity, row.action]), [['request', 'submitted']])
assert.equal((await snapshot(users.lead)).requests.length, 0)
done('requests: assigned managers for their events and linked departments; validation; idempotent; requesters read only their own')

// ---- quotations, selection and approval ----------------------------------------------
const quoteA = { id: await uuid(), requestId: stallsId, supplierId: routeId, quantity: 12, total: 600_000, deliveryDate: later,
  terms: 'Deposit on confirmation, balance after delivery.' }
await fails(proc(users.manager, 'quote', quoteA), '42501')
await fails(proc(users.owner, 'quote', { ...quoteA, supplierId: backupId }), '23514', /active supplier/)
await fails(proc(users.owner, 'quote', { ...quoteA, supplierId: caterer }), '23514', /service category/)
const foreignSupplier = await proc(users.other, 'supplier', { id: await uuid(), name: 'Foreign Haulage', category: 'Logistics',
  location: 'Lomé', contactName: 'K. Mensah' }, otherOrg)
await fails(proc(users.owner, 'quote', { ...quoteA, supplierId: foreignSupplier }), '23514', /supplier in this organization/)
assert.equal(await proc(users.owner, 'quote', quoteA), quoteA.id)
assert.equal(await proc(users.owner, 'quote', quoteA), quoteA.id)
const quoteB = { ...quoteA, id: await uuid(), supplierId: await proc(users.owner, 'supplier', { id: await uuid(), name: 'Accra Movers',
  category: 'Logistics', location: 'Accra', contactName: 'Yaw Owusu' }), total: 640_000, terms: 'Pay on delivery.' }
await proc(users.admin, 'quote', quoteB)
let stallsRow = await request(stallsId)
await fails(proc(users.admin, 'approve', { id: stallsId, version: stallsRow.version, quoteId: quoteA.id, comment: 'Fine' }), '55000', /Select a quotation/)
await fails(proc(users.manager, 'select-quote', { id: stallsId, version: stallsRow.version, quoteId: quoteA.id }), '42501')
await proc(users.admin, 'select-quote', { id: stallsId, version: stallsRow.version, quoteId: quoteA.id })
stallsRow = await request(stallsId)
await fails(proc(users.manager, 'approve', { id: stallsId, version: stallsRow.version, quoteId: quoteA.id, comment: 'Self' }), '42501')
await fails(proc(users.admin, 'approve', { id: stallsId, version: stallsRow.version - 1, quoteId: quoteA.id, comment: 'Fine' }), '55000', /changed since/)
await fails(proc(users.admin, 'approve', { id: stallsId, version: stallsRow.version, quoteId: quoteB.id, comment: 'Fine' }), '55000', /selected quotation changed/)
await fails(proc(users.admin, 'approve', { id: stallsId, version: stallsRow.version, quoteId: quoteA.id, comment: '  ' }), '23514', /review comment/)
await proc(users.admin, 'approve', { id: stallsId, version: stallsRow.version, quoteId: quoteA.id, comment: 'Cheapest compliant quotation.' })
stallsRow = await request(stallsId)
await fails(proc(users.admin2, 'approve', { id: stallsId, version: stallsRow.version, quoteId: quoteA.id, comment: 'Again' }), '55000', /already approved/)
let [decision] = await sup('SELECT * FROM procurement_decisions WHERE id=$1', [stallsRow.current_decision_id])
assert.deepEqual([decision.decision, decision.quote_id, decision.supplier_id, decision.quantity, Number(decision.total_amount), decision.decided_by],
  ['Approved', quoteA.id, routeId, 12, 600_000, users.admin])
// No self-review, for administrators too.
const ownerRow = await request(ownerRequestId)
await fails(proc(users.owner, 'reject', { id: ownerRequestId, version: ownerRow.version, comment: 'Mine' }), '42501', /your own/)
done('quotations from active suppliers in the category; selection; approval authorizes the exact quotation, supplier, quantity and amount; no self-review; stale and mismatched approvals refused')

// ---- approved terms need fresh authorization ------------------------------------------
const quoteAVersion = (await sup('SELECT version FROM procurement_quotes WHERE id=$1', [quoteA.id]))[0].version
await fails(proc(users.owner, 'correct-quote', { ...quoteA, version: quoteAVersion, total: 590_000 }), '23514', /reason/)
await proc(users.owner, 'correct-quote', { ...quoteA, version: quoteAVersion, total: 590_000, reason: 'Supplier revised the price.' })
stallsRow = await request(stallsId)
assert.deepEqual([stallsRow.status, stallsRow.current_decision_id, stallsRow.selected_quote_id], ['Pending', null, quoteA.id])
;[decision] = await sup('SELECT * FROM procurement_decisions WHERE id=$1', [decision.id])
assert.deepEqual([decision.superseded_by, decision.supersede_reason], [users.owner, 'Supplier revised the price.'])
await fails(proc(users.owner, 'issue-order', { id: await uuid(), requestId: stallsId, decisionId: decision.id }), '55000', /Approve this purchase/)
await proc(users.admin2, 'approve', { id: stallsId, version: stallsRow.version, quoteId: quoteA.id, comment: 'Revised price accepted.' })
stallsRow = await request(stallsId)
// Replacing the approved quotation needs a reason and withdraws the approval.
await fails(proc(users.owner, 'select-quote', { id: stallsId, version: stallsRow.version, quoteId: quoteB.id }), '23514', /reason for replacing/)
await proc(users.owner, 'select-quote', { id: stallsId, version: stallsRow.version, quoteId: quoteB.id, reason: 'Faster delivery.' })
stallsRow = await request(stallsId)
assert.deepEqual([stallsRow.status, stallsRow.selected_quote_id], ['Pending', quoteB.id])
await proc(users.owner, 'select-quote', { id: stallsId, version: stallsRow.version, quoteId: quoteA.id })
stallsRow = await request(stallsId)
// Voiding the selected quotation clears the selection.
const quoteBVersion = (await sup('SELECT version FROM procurement_quotes WHERE id=$1', [quoteB.id]))[0].version
await proc(users.owner, 'void-quote', { id: quoteB.id, version: quoteBVersion, reason: 'Supplier withdrew.' })
await fails(proc(users.owner, 'select-quote', { id: stallsId, version: (await request(stallsId)).version, quoteId: quoteB.id }), '23514', /not been voided/)
stallsRow = await request(stallsId)
await proc(users.admin, 'approve', { id: stallsId, version: stallsRow.version, quoteId: quoteA.id, comment: 'Approved at GHS 5,900.' })
stallsRow = await request(stallsId)
const decisions = await sup('SELECT decision, superseded_at IS NOT NULL AS superseded FROM procurement_decisions WHERE request_id=$1 ORDER BY decided_at', [stallsId])
assert.deepEqual(decisions.map((row) => row.superseded), [true, true, false], 'every earlier decision is kept, superseded')
// The database refuses approved terms changed without a fresh decision, whoever writes them.
await fails(db.transaction(async (tx) => {
  await tx.query('UPDATE procurement_quotes SET total_amount=1, version=version+1 WHERE id=$1', [quoteA.id])
}), '23514', /fresh approval/)
await fails(db.transaction(async (tx) => {
  await tx.query('UPDATE procurement_decisions SET quantity=1 WHERE id=$1', [stallsRow.current_decision_id])
}), '55000', /cannot be changed/)
done('changing approved terms (quotation correction, a new selection, voiding) withdraws the approval and keeps it as superseded; the database refuses changed terms without a fresh decision')

// ---- purchase orders and Finance commitments -----------------------------------------------
const orderId = await uuid()
await fails(proc(users.manager, 'issue-order', { id: orderId, requestId: stallsId, decisionId: stallsRow.current_decision_id }), '42501')
await fails(proc(users.owner, 'issue-order', { id: orderId, requestId: stallsId, decisionId: decision.id }), '55000', /approval changed/)
assert.equal(await proc(users.owner, 'issue-order', { id: orderId, requestId: stallsId, decisionId: stallsRow.current_decision_id }), orderId)
assert.equal(await proc(users.owner, 'issue-order', { id: orderId, requestId: stallsId, decisionId: stallsRow.current_decision_id }), orderId,
  'a resent issue returns the same order')
await fails(proc(users.admin, 'issue-order', { id: await uuid(), requestId: stallsId, decisionId: stallsRow.current_decision_id }), '55000', /already has a purchase order/)
let po = await order(orderId)
assert.deepEqual([po.number, po.status, po.quantity, Number(po.total_amount), po.supplier_id, po.finance_category, po.department_id, po.issued_on.toISOString?.().slice(0, 10) ?? po.issued_on],
  ['PO-0001', 'Open', 12, 590_000, routeId, 'Travel', logistics, today])
assert.equal((await request(stallsId)).status, 'Ordered')
await fails(proc(users.owner, 'correct-quote', { ...quoteA, version: quoteAVersion + 1, total: 1, reason: 'x' }), '55000', /purchase order/)
await fails(proc(users.owner, 'cancel-request', { id: stallsId, version: (await request(stallsId)).version, reason: 'x' }), '55000', /Cancel the purchase order/)
let fin = await financeSnapshot(users.owner)
assert.deepEqual(fin.purchase_orders.map((row) => [row.number, Number(row.total_amount), Number(row.paid_amount), row.category, row.status]),
  [['PO-0001', 590_000, 0, 'Travel', 'Open']])
assert.equal((await financeSnapshot(users.manager)).purchase_orders.length, 0)
// Order numbers are per organization.
const otherRequest = await proc(users.other, 'request', { id: await uuid(), eventId: foreign, departmentId: foreignDepartment, title: 'Trucks',
  category: 'Logistics', quantity: 1, estimatedCost: 1000, requiredDate: later }, otherOrg)
const otherQuote = await proc(users.other, 'quote', { id: await uuid(), requestId: otherRequest, supplierId: foreignSupplier, quantity: 1,
  total: 1000, deliveryDate: later, terms: 'Cash' }, otherOrg)
await proc(users.other, 'select-quote', { id: otherRequest, version: 2, quoteId: otherQuote }, otherOrg)
// The other organization has a single member, who cannot approve their own request.
await fails(proc(users.other, 'approve', { id: otherRequest, version: 3, quoteId: otherQuote, comment: 'Self' }, otherOrg), '42501')
const otherAdmin = await first("INSERT INTO auth.users (id,email) VALUES (gen_random_uuid(),'otheradmin@example.test') RETURNING id")
await sup("INSERT INTO organization_members (organization_id,user_id,role) VALUES ($1,$2,'admin')", [otherOrg, otherAdmin])
await proc(otherAdmin, 'approve', { id: otherRequest, version: 3, quoteId: otherQuote, comment: 'Fine' }, otherOrg)
const otherOrder = await proc(otherAdmin, 'issue-order', { id: await uuid(), requestId: otherRequest,
  decisionId: (await request(otherRequest)).current_decision_id }, otherOrg)
assert.equal((await order(otherOrder)).number, 'PO-0001')
// Numbers keep at least four digits and are never truncated past PO-9999.
const approvedInOther = async (title) => {
  const id = await proc(users.other, 'request', { id: await uuid(), eventId: foreign, departmentId: foreignDepartment, title,
    category: 'Logistics', quantity: 1, estimatedCost: 1000, requiredDate: later }, otherOrg)
  const quoteId = await proc(users.other, 'quote', { id: await uuid(), requestId: id, supplierId: foreignSupplier, quantity: 1,
    total: 1000, deliveryDate: later, terms: 'Cash' }, otherOrg)
  await proc(users.other, 'select-quote', { id, version: (await request(id)).version, quoteId }, otherOrg)
  await proc(otherAdmin, 'approve', { id, version: (await request(id)).version, quoteId, comment: 'Fine' }, otherOrg)
  return proc(otherAdmin, 'issue-order', { id: await uuid(), requestId: id, decisionId: (await request(id)).current_decision_id }, otherOrg)
}
await sup('ALTER TABLE procurement_counters DISABLE TRIGGER guard_procurement_counter_update')
await sup('UPDATE procurement_counters SET last_order_number = 9998 WHERE organization_id = $1', [otherOrg])
await sup('ALTER TABLE procurement_counters ENABLE TRIGGER guard_procurement_counter_update')
const numbered = []
for (const title of ['Crates', 'Pallets', 'Ramps']) numbered.push((await order(await approvedInOther(title))).number)
assert.deepEqual(numbered, ['PO-9999', 'PO-10000', 'PO-10001'], 'PO-9999 is followed by PO-10000 and PO-10001, untruncated')
assert.equal((await sup('SELECT last_order_number FROM procurement_counters WHERE organization_id = $1', [otherOrg]))[0].last_order_number, 10001)
done('one purchase order per approved request, from the current approval only; numbers unique per organization, PO-9999 then PO-10000; an open order is a Finance commitment; requests and quotations are not')

// ---- deliveries and payments -------------------------------------------------------------
const delivery1 = { id: await uuid(), orderId, quantity: 5, date: today, note: 'First batch checked in.' }
await fails(proc(users.manager, 'delivery', delivery1), '42501')
await fails(proc(users.owner, 'delivery', { ...delivery1, date: tomorrow }), '23514', /later than today in Ghana/)
await fails(proc(users.owner, 'delivery', { ...delivery1, quantity: 13 }), '23514', /Only 12 of 12 units remain/)
assert.equal(await proc(users.owner, 'delivery', delivery1), delivery1.id)
assert.equal(await proc(users.owner, 'delivery', delivery1), delivery1.id, 'a resent delivery is recorded once')
assert.equal((await order(orderId)).version, 2, 'a recorded delivery advances the order version once; a resent one does not')
await fails(proc(users.owner, 'delivery', { ...delivery1, quantity: 6 }), '55000', /different details/)
await fails(proc(users.owner, 'delivery', { id: await uuid(), orderId, quantity: 8, date: today }), '23514', /Only 7 of 12/)
// A deposit before the rest is delivered.
const deposit = { id: await uuid(), orderId, amount: 200_000, date: today, reference: 'MoMo 4411' }
await fails(proc(users.manager, 'payment', deposit), '42501')
await fails(proc(users.owner, 'payment', { ...deposit, date: tomorrow }), '23514', /payment date cannot be later than today in Ghana/)
await fails(proc(users.owner, 'payment', { ...deposit, amount: 590_001 }), '23514', /outstanding balance of GHS 5,900.00/)
assert.equal(await proc(users.owner, 'payment', deposit), deposit.id)
assert.equal(await proc(users.owner, 'payment', deposit), deposit.id, 'a resent payment is recorded once')
assert.equal((await order(orderId)).version, 3, 'a recorded payment advances the open order version once; a resent one does not')
await fails(proc(users.owner, 'payment', { ...deposit, amount: 1 }), '55000', /different details/)
let expenses = await sup("SELECT * FROM finance_expenses WHERE source='purchase_order'")
assert.equal(expenses.length, 1, 'one expense per supplier payment')
assert.deepEqual([Number(expenses[0].amount), expenses[0].category, expenses[0].department_id, expenses[0].event_id,
  expenses[0].purchase_order_id, expenses[0].supplier_payment_id, expenses[0].description],
[200_000, 'Travel', logistics, summit, orderId, deposit.id, 'PO-0001 · Transport modular vendor stalls'])
fin = await financeSnapshot(users.owner)
const actualPo = fin.expenses.filter((row) => row.source === 'purchase_order' && !row.voided_at).reduce((sum, row) => sum + Number(row.amount), 0)
const outstanding = fin.purchase_orders.filter((row) => row.status === 'Open').reduce((sum, row) => sum + Number(row.total_amount) - Number(row.paid_amount), 0)
assert.deepEqual([actualPo, outstanding], [200_000, 390_000], 'the payment moved exactly its amount from commitment to actual')
assert.equal(fin.expenses.find((row) => row.supplier_payment_id === deposit.id).purchase_order_id, orderId)
// Finance cannot correct or void a supplier payment's expense on its own.
const expense = expenses[0]
await fails(finance(users.owner, 'void-expense', { id: expense.id, version: expense.version, reason: 'Wrong' }), '55000', /Void the payment in Procurement/)
await fails(finance(users.owner, 'correct-expense', { id: expense.id, version: expense.version, description: 'Edited', date: today,
  departmentId: logistics, category: 'Travel', amount: 1, reason: 'Wrong' }), '55000', /Void the payment in Procurement/)
await fails(proc(users.owner, 'void-payment', { id: deposit.id }), '23514', /reason for voiding/)
await proc(users.owner, 'void-payment', { id: deposit.id, reason: 'Recorded against the wrong order.' })
await fails(proc(users.owner, 'void-payment', { id: deposit.id, reason: 'Again' }), '55000', /already voided/)
assert.equal((await order(orderId)).version, 4, 'a void advances the open order version once')
;[expenses[0]] = await sup('SELECT * FROM finance_expenses WHERE id=$1', [expense.id])
assert.deepEqual([!!expenses[0].voided_at, expenses[0].void_reason], [true, 'Recorded against the wrong order.'], 'the expense is voided with the payment')
assert.deepEqual((await sup("SELECT action FROM finance_activity WHERE entity_id=$1 ORDER BY created_at", [expense.id])).map((row) => row.action), ['created', 'voided'])
fin = await financeSnapshot(users.owner)
assert.equal(Number(fin.purchase_orders[0].paid_amount), 0)
const payment2 = { id: await uuid(), orderId, amount: 590_000, date: today, reference: 'Bank transfer 88' }
await proc(users.owner, 'payment', payment2)
await fails(proc(users.owner, 'payment', { id: await uuid(), orderId, amount: 1, date: today }), '23514', /already fully paid/)
assert.equal((await order(orderId)).status, 'Open', 'fully paid but not yet fully delivered')
await proc(users.owner, 'delivery', { id: await uuid(), orderId, quantity: 7, date: today })
po = await order(orderId)
assert.equal(po.status, 'Closed', 'closed when fully delivered and fully paid')
assert.equal(po.version, 6, 'the delivery that closes the order advances its version once, not twice')
await fails(proc(users.owner, 'delivery', { id: await uuid(), orderId, quantity: 1, date: today }), '55000', /fully delivered and paid/)
await fails(proc(users.owner, 'cancel-order', { id: orderId, version: po.version, reason: 'x' }), '55000', /closed order/)
await proc(users.owner, 'void-delivery', { id: delivery1.id, reason: 'Five units were damaged.' })
po = await order(orderId)
assert.equal(po.status, 'Open', 'voiding a delivery reopens a closed order')
assert.equal(po.version, 7, 'the void that reopens the order advances its version once, not twice')
await proc(users.owner, 'delivery', { id: await uuid(), orderId, quantity: 5, date: today, note: 'Replacements' })
assert.deepEqual([(await order(orderId)).status, (await order(orderId)).version], ['Closed', 8])
assert.deepEqual((await history(orderId)).map((row) => row.action), ['issued', 'closed', 'reopened', 'closed'])
done('partial deliveries and payments in either order; no overdelivery or overpayment; each payment is one finance expense; voiding reverses it atomically; Finance cannot alter it; orders close and reopen')

// ---- cancellation and correction ------------------------------------------------------------
const lunchRequest = await proc(users.manager, 'request', { id: await uuid(), eventId: summit, departmentId: logistics, title: 'Shuttle buses',
  category: 'Logistics', quantity: 3, estimatedCost: 300_000, requiredDate: later })
const lunchQuote = await proc(users.owner, 'quote', { id: await uuid(), requestId: lunchRequest, supplierId: routeId, quantity: 3,
  total: 300_000, deliveryDate: later, terms: '50% deposit' })
await proc(users.owner, 'select-quote', { id: lunchRequest, version: (await request(lunchRequest)).version, quoteId: lunchQuote })
await proc(users.admin, 'approve', { id: lunchRequest, version: (await request(lunchRequest)).version, quoteId: lunchQuote, comment: 'OK' })
let lunch = await request(lunchRequest)
await fails(proc(users.owner, 'update-request', { id: lunchRequest, version: lunch.version, departmentId: logistics, title: 'Shuttle buses',
  quantity: 3, estimatedCost: 300_000, requiredDate: later, reason: 'Nothing changed' }), '23514', /Change at least one detail/)
await proc(users.owner, 'update-request', { id: lunchRequest, version: lunch.version, departmentId: logistics, title: 'Shuttle buses (airport)',
  quantity: 3, estimatedCost: 300_000, requiredDate: later, reason: 'Clarified the route.' })
lunch = await request(lunchRequest)
assert.deepEqual([lunch.status, lunch.title], ['Pending', 'Shuttle buses (airport)'], 'a correction to an approved request withdraws the approval')
await proc(users.admin, 'approve', { id: lunchRequest, version: lunch.version, quoteId: lunchQuote, comment: 'OK again' })
const lunchOrder = await proc(users.owner, 'issue-order', { id: await uuid(), requestId: lunchRequest, decisionId: (await request(lunchRequest)).current_decision_id })
assert.equal((await order(lunchOrder)).number, 'PO-0002')
const lunchIssued = await order(lunchOrder)
const lunchDeposit = await proc(users.owner, 'payment', { id: await uuid(), orderId: lunchOrder, amount: 150_000, date: today })
await fails(proc(users.owner, 'cancel-order', { id: lunchOrder, version: lunchIssued.version, reason: 'Prepared before the deposit' }), '55000',
  /changed since/, 'a cancellation prepared before a payment is refused as stale')
// Received goods are owed for: an order with a recorded delivery cannot be cancelled.
const lunchDelivery = await proc(users.owner, 'delivery', { id: await uuid(), orderId: lunchOrder, quantity: 1, date: today })
let lunchPo = await order(lunchOrder)
await fails(proc(users.owner, 'cancel-order', { id: lunchOrder, version: lunchPo.version - 1, reason: 'Prepared before the delivery' }), '55000',
  /changed since/, 'a cancellation prepared before a delivery is refused as stale')
await fails(proc(users.owner, 'cancel-order', { id: lunchOrder, version: lunchPo.version, reason: 'Event moved' }), '55000',
  /Deliveries are recorded against this purchase order, so it cannot be cancelled/)
// The database enforces it at commit, whoever writes the row.
await fails(sup("UPDATE purchase_orders SET status='Cancelled', cancelled_at=now(), cancelled_by=$2, cancel_reason='Direct', version=version+1 WHERE id=$1",
  [lunchOrder, users.owner]), '23514', /recorded deliveries cannot be cancelled/)
// Voiding the delivery (recorded in error) makes cancellation possible again, at the new version.
await proc(users.owner, 'void-delivery', { id: lunchDelivery, reason: 'Recorded against the wrong order.' })
await fails(proc(users.owner, 'cancel-order', { id: lunchOrder, version: lunchPo.version, reason: 'Event moved' }), '55000', /changed since/)
lunchPo = await order(lunchOrder)
await fails(proc(users.owner, 'cancel-order', { id: lunchOrder, version: lunchPo.version + 1, reason: 'Event moved' }), '55000', /changed since/)
await fails(proc(users.owner, 'cancel-order', { id: lunchOrder, version: lunchPo.version }), '23514', /reason for cancelling/)
await proc(users.owner, 'cancel-order', { id: lunchOrder, version: lunchPo.version, reason: 'Supplier cannot meet the date.' })
await fails(proc(users.owner, 'payment', { id: await uuid(), orderId: lunchOrder, amount: 1, date: today }), '55000', /cancelled/)
await fails(proc(users.owner, 'cancel-order', { id: lunchOrder, version: lunchPo.version + 1, reason: 'Again' }), '55000', /already cancelled/)
fin = await financeSnapshot(users.owner)
const cancelled = fin.purchase_orders.find((row) => row.id === lunchOrder)
assert.deepEqual([cancelled.status, Number(cancelled.paid_amount)], ['Cancelled', 150_000], 'a cancelled order is no commitment; its deposit stays an actual expense')
assert.equal(fin.expenses.filter((row) => row.supplier_payment_id === lunchDeposit && !row.voided_at).length, 1)
const rejectId = await proc(users.manager, 'request', { id: await uuid(), eventId: summit, departmentId: logistics, title: 'Generators',
  category: 'Logistics', quantity: 1, estimatedCost: 10_000, requiredDate: later })
await proc(users.owner, 'reject', { id: rejectId, version: 1, comment: 'Use the venue generator.' })
assert.equal((await request(rejectId)).status, 'Rejected')
await fails(proc(users.owner, 'cancel-request', { id: rejectId, version: 2, reason: 'x' }), '55000', /rejected request is closed/)
await fails(proc(users.owner, 'quote', { id: await uuid(), requestId: rejectId, supplierId: routeId, quantity: 1, total: 1, deliveryDate: later, terms: 'x' }), '55000', /pending or approved/)
const cancelId = await proc(users.manager, 'request', { id: await uuid(), eventId: summit, departmentId: logistics, title: 'Forklift',
  category: 'Logistics', quantity: 1, estimatedCost: 10_000, requiredDate: later })
await proc(users.owner, 'cancel-request', { id: cancelId, version: 1, reason: 'Venue provides one.' })
assert.deepEqual(Object.values(await sup('SELECT status, cancel_reason FROM procurement_requests WHERE id=$1', [cancelId]).then((rows) => rows[0])),
  ['Cancelled', 'Venue provides one.'])
const managerHistory = (await snapshot(users.manager)).activity.filter((row) => row.entity_id === rejectId)
assert.deepEqual(managerHistory.map((row) => [row.action, row.reason]), [['rejected', 'Use the venue generator.'], ['submitted', null]],
  'a requester sees the decision and comment on their own request')
done('cancellation and correction with reasons and preserved history; no cancellation after a recorded delivery or against a stale order; cancelled orders stop commitments but keep paid expenses; rejected and cancelled requests are closed')

// ---- inactive suppliers, archived events, revoked authority, isolation ------------------------
const vanRequest = await proc(users.owner, 'request', { id: await uuid(), eventId: market, departmentId: marketing, title: 'Vans',
  category: 'Logistics', quantity: 2, estimatedCost: 50_000, requiredDate: later })
const vanQuote = await proc(users.admin, 'quote', { id: await uuid(), requestId: vanRequest, supplierId: routeId, quantity: 2, total: 40_000,
  deliveryDate: later, terms: 'Net 7' })
await proc(users.admin, 'select-quote', { id: vanRequest, version: 2, quoteId: vanQuote })
await proc(users.admin, 'approve', { id: vanRequest, version: 3, quoteId: vanQuote, comment: 'OK' })
const routeVersion = (await sup('SELECT version FROM procurement_suppliers WHERE id=$1', [routeId]))[0].version
await proc(users.owner, 'set-supplier-active', { id: routeId, version: routeVersion, active: false, reason: 'Licence lapsed' })
await fails(proc(users.owner, 'issue-order', { id: await uuid(), requestId: vanRequest, decisionId: (await request(vanRequest)).current_decision_id }), '55000', /supplier is inactive/)
// Existing orders with the supplier carry on.
assert.equal((await order(orderId)).status, 'Closed')
await proc(users.owner, 'set-supplier-active', { id: routeId, version: routeVersion + 1, active: true })
const vanOrder = await proc(users.owner, 'issue-order', { id: await uuid(), requestId: vanRequest, decisionId: (await request(vanRequest)).current_decision_id })

await sup('UPDATE events SET archived_at=now() WHERE id=$1', [market])
await fails(proc(users.owner, 'payment', { id: await uuid(), orderId: vanOrder, amount: 1, date: today }), '55000', /archived/)
await fails(proc(users.owner, 'delivery', { id: await uuid(), orderId: vanOrder, quantity: 1, date: today }), '55000', /archived/)
await fails(proc(users.owner, 'cancel-order', { id: vanOrder, version: 1, reason: 'x' }), '55000', /archived/)
await fails(proc(users.owner, 'request', { id: await uuid(), eventId: market, departmentId: marketing, title: 'More', category: 'Logistics',
  quantity: 1, estimatedCost: 1, requiredDate: later }), '55000', /archived/)
assert.ok((await snapshot(users.owner)).orders.some((row) => row.id === vanOrder), 'archived events stay readable')
await sup('UPDATE events SET archived_at=NULL WHERE id=$1', [market])

await as(users.owner, 'SELECT unassign_event_manager($1,$2)', [summit, users.manager])
await fails(proc(users.manager, 'request', { id: await uuid(), eventId: summit, departmentId: logistics, title: 'After removal',
  category: 'Logistics', quantity: 1, estimatedCost: 1, requiredDate: later }), '42501')
assert.equal((await snapshot(users.manager)).requests.length, 4, 'a former event manager still tracks their own requests while a member')
await sup("UPDATE organization_members SET role='manager' WHERE organization_id=$1 AND user_id=$2", [org, users.demoted])
await fails(proc(users.demoted, 'cancel-order', { id: vanOrder, version: 1, reason: 'x' }), '42501')
assert.equal((await snapshot(users.demoted)).orders.length, 0)
await sup("UPDATE user_accounts SET status='suspended' WHERE user_id=$1", [users.suspended])
await fails(proc(users.suspended, 'cancel-order', { id: vanOrder, version: 1, reason: 'x' }), '42501')
await fails(proc(users.other, 'cancel-order', { id: vanOrder, version: 1, reason: 'x' }), '42501')
await fails(proc(users.other, 'cancel-order', { id: vanOrder, version: 1, reason: 'x' }, otherOrg), '42501')
await fails(proc(users.owner, 'payment', { id: await uuid(), orderId: otherOrder, amount: 1, date: today }), '42501')
await fails(snapshot(users.other), '42501')
const otherView = await snapshot(users.other, otherOrg)
assert.deepEqual(otherView.orders.map((row) => row.id).sort(),
  (await sup('SELECT id FROM purchase_orders WHERE organization_id = $1', [otherOrg])).map((row) => row.id).sort(),
  'organizations never see each other\'s procurement')
assert.ok(otherView.orders.some((row) => row.id === otherOrder) && !otherView.orders.some((row) => row.id === orderId))
await fails(snapshot(users.lead, otherOrg), '42501')
done('inactive suppliers block new orders only; archived events are read-only; revoked, demoted, suspended and other-organization actors are refused')

// ---- direct writes, deletes and history -----------------------------------------------------
for (const table of ['procurement_suppliers', 'procurement_requests', 'procurement_quotes', 'procurement_decisions', 'purchase_orders',
  'procurement_deliveries', 'procurement_payments', 'procurement_counters', 'procurement_activity']) {
  await fails(as(users.owner, `UPDATE ${table} SET organization_id = organization_id`), '42501')
  await fails(as(users.owner, `DELETE FROM ${table}`), '42501')
}
await fails(as(users.owner, "INSERT INTO procurement_suppliers (id,organization_id,name,service_category,location,contact_name,created_by,updated_by) VALUES (gen_random_uuid(),$1,'X','Catering','Accra','Y',$2,$2)",
  [org, users.owner]), '42501')
await fails(sup('DELETE FROM procurement_payments WHERE id=$1', [payment2.id]), '55000', /never deleted/)
await fails(sup('DELETE FROM purchase_orders WHERE id=$1', [orderId]), '55000', /never deleted/)
await fails(sup("UPDATE procurement_activity SET reason='edited' WHERE entity_id=$1", [orderId]), '55000', /cannot be changed/)
await fails(sup('UPDATE procurement_payments SET amount=1 WHERE id=$1', [payment2.id]), '55000', /only be voided/)
await fails(sup("UPDATE purchase_orders SET total_amount=1, version=version+1 WHERE id=$1", [vanOrder]), '55000', /not allowed/)
await fails(db.transaction(async (tx) => {
  await tx.query("INSERT INTO procurement_deliveries (id,organization_id,order_id,quantity,delivered_on,recorded_by) VALUES (gen_random_uuid(),$1,$2,3,current_date,$3)",
    [org, vanOrder, users.owner])
}), '23514', /exceed the ordered quantity/)
await fails(db.transaction(async (tx) => {
  await tx.query("INSERT INTO procurement_payments (id,organization_id,order_id,amount,paid_on,recorded_by) VALUES (gen_random_uuid(),$1,$2,100,current_date,$3)",
    [org, vanOrder, users.owner])
}), '23514', /one finance expense/)
done('no direct writes or deletes; history immutable; payments only voided; order terms fixed; the database checks totals and payment expenses at commit')

// ---- grants and the read --------------------------------------------------------------------
const functions = await sup(`SELECT p.proname, p.prosecdef, has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authed,
    has_function_privilege('anon', p.oid, 'EXECUTE') AS anon
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND (p.proname LIKE '%procurement%' OR p.proname IN ('get_finance_snapshot', 'guard_finance_update'))
  ORDER BY p.proname`)
assert.deepEqual(functions.filter((row) => row.authed || row.anon).map((row) => [row.proname, row.prosecdef, row.anon]),
  [['change_procurement', true, false], ['get_finance_snapshot', false, false], ['get_procurement_snapshot', false, false]])
const readers = await sup("SELECT proname, provolatile FROM pg_proc WHERE proname IN ('get_procurement_snapshot','get_finance_snapshot') ORDER BY proname")
assert.deepEqual(readers.map((row) => row.provolatile), ['s', 's'], 'both reads are STABLE: one statement snapshot')
const ownerView = await snapshot(users.owner)
assert.equal(ownerView.orders.find((row) => row.id === orderId).delivered_quantity, 12)
assert.equal(Number(ownerView.orders.find((row) => row.id === orderId).paid_amount), 590_000)
assert.ok(ownerView.payments.find((row) => row.id === payment2.id).expense_id)
assert.equal(ownerView.decisions.filter((row) => row.request_id === stallsId).length, 3)
const policies = await sup("SELECT tablename, count(*)::int AS n FROM pg_policies WHERE tablename LIKE 'procurement%' OR tablename='purchase_orders' GROUP BY 1 ORDER BY 1")
assert.ok(policies.every((row) => row.n === 1), 'one read policy per table')
const tables = await sup(`SELECT c.relname, c.relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND (c.relname LIKE 'procurement\\_%' OR c.relname='purchase_orders') AND c.relkind='r'`)
assert.ok(tables.length === 9 && tables.every((row) => row.relrowsecurity))
done('grants: one definer write, two invoker reads, internal helpers unreachable; RLS on every table; the snapshot reports delivered and paid totals')

console.log(`\n${passed} procurement checks passed`)
