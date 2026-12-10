// B06 Finance Management (migration 20261204000000) on PGlite. See boot.mjs for
// what this does and does not prove. Concurrency is in finance-management-concurrency.pg.mjs.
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

const users = {}
for (const name of ['owner', 'admin', 'admin2', 'manager', 'unassigned', 'lead', 'other', 'suspended']) {
  users[name] = await first('INSERT INTO auth.users (id,email) VALUES (gen_random_uuid(),$1) RETURNING id', [name + '@example.test'])
}
const makeOrg = (name, user) => first(
  "INSERT INTO organizations (name,org_type,approval_status,created_by) VALUES ($1,'organizer','approved',$2) RETURNING id", [name, user])
const org = await makeOrg('Finance fixture', users.owner)
const otherOrg = await makeOrg('Other finance fixture', users.other)
for (const [orgId, name, role] of [
  [org, 'owner', 'owner'], [org, 'admin', 'admin'], [org, 'admin2', 'admin'], [org, 'manager', 'manager'],
  [org, 'unassigned', 'manager'], [org, 'lead', 'manager'], [org, 'suspended', 'admin'], [otherOrg, 'other', 'owner'],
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
const venue = await department(org, users.owner, 'Venue')
const marketing = await department(org, users.owner, 'Marketing')
const retired = await department(org, users.owner, 'Retired')
const foreignDepartment = await department(otherOrg, users.other, 'Foreign venue')
await as(users.owner, 'SELECT change_organization_department($1,$2,$3,$4)', [org, venue, 'add-events', JSON.stringify({ eventIds: [summit] })])
// A department lead with no event assignment holds no financial authority.
await as(users.owner, 'SELECT change_organization_department($1,$2,$3,$4)', [org, venue, 'add-members', JSON.stringify({ personIds: [users.lead] })])
await as(users.owner, 'SELECT change_organization_department($1,$2,$3,$4)', [org, venue, 'lead', JSON.stringify({ personId: users.lead })])
await as(users.owner, 'SELECT change_organization_department($1,$2,$3,$4)', [org, retired, 'archive', '{}'])

const change = (actor, action, payload, orgId = org) =>
  as(actor, 'SELECT change_event_finance($1,$2,$3) AS id', [orgId, action, JSON.stringify(payload)]).then((rows) => rows[0].id)
// The Ghana business date (Africa/Accra), not the session's current_date.
const today = (await sup("SELECT to_char(finance_business_date(),'YYYY-MM-DD') AS d"))[0].d
const tomorrow = (await sup("SELECT to_char(finance_business_date() + 1,'YYYY-MM-DD') AS d"))[0].d
const future = (await sup("SELECT to_char(finance_business_date() + 3,'YYYY-MM-DD') AS d"))[0].d
const count = async (actor, table) => (await as(actor, 'SELECT count(*)::int AS n FROM ' + table))[0].n

// ---- budgets and allocations ----------------------------------------------------
const allocations = [
  { departmentId: venue, category: 'Venue', amount: 5_000_000 },
  { departmentId: marketing, category: 'Marketing', amount: 2_000_000 },
]
await fails(change(users.manager, 'budget', { eventId: summit, total: 10_000_000, allocations, version: 0 }), '42501')
await fails(change(users.lead, 'budget', { eventId: summit, total: 10_000_000, allocations, version: 0 }), '42501')
await fails(change(users.owner, 'budget', { eventId: summit, total: 6_000_000, allocations, version: 0 }), '23514', /exceed/)
await fails(change(users.owner, 'budget', { eventId: summit, total: 10_000_000, version: 0,
  allocations: [...allocations, { departmentId: venue, category: 'Venue', amount: 1 }] }), '23514', /one allocation per/)
await fails(change(users.owner, 'budget', { eventId: summit, total: 10_000_000, version: 0,
  allocations: [{ departmentId: foreignDepartment, category: 'Venue', amount: 1 }] }), '23514', /active department/)
await fails(change(users.owner, 'budget', { eventId: summit, total: 10_000_000, version: 0,
  allocations: [{ departmentId: retired, category: 'Venue', amount: 1 }] }), '23514', /active department/)
await fails(change(users.owner, 'budget', { eventId: summit, total: 10_000_000, version: 0,
  allocations: [{ departmentId: venue, category: 'Catering', amount: 1 }] }), '23514', /category/)
for (const total of [0, -5, 1.5, 100_000_000_001, '1000']) {
  await fails(change(users.owner, 'budget', { eventId: summit, total, allocations: [], version: 0 }), '23514', /positive GHS amount/)
}
await fails(change(users.owner, 'budget', { eventId: foreign, total: 1000, allocations: [], version: 0 }), '23514', /event in this organization/)
await change(users.owner, 'budget', { eventId: summit, total: 10_000_000, allocations, version: 0 })
await fails(change(users.admin, 'budget', { eventId: summit, total: 12_000_000, allocations, version: 0 }), '55000', /changed since/)
await change(users.admin, 'budget', { eventId: summit, total: 12_000_000, version: 1, reason: 'Sponsor uplift',
  allocations: [...allocations, { departmentId: venue, category: 'Hospitality', amount: 1_000_000 }] })
let [budget] = await as(users.admin, 'SELECT * FROM event_budgets WHERE event_id=$1', [summit])
assert.equal(Number(budget.total_amount), 12_000_000)
assert.equal(budget.version, 2)
assert.equal(budget.currency, 'GHS')
assert.equal(budget.created_by, users.owner)
assert.equal(budget.updated_by, users.admin)
assert.equal((await as(users.admin, 'SELECT * FROM event_budget_allocations WHERE event_id=$1', [summit])).length, 3)
const budgetHistory = await as(users.owner, "SELECT * FROM finance_activity WHERE entity='budget' ORDER BY created_at")
assert.deepEqual(budgetHistory.map((row) => [row.action, row.actor_id, row.reason]),
  [['created', users.owner, null], ['updated', users.admin, 'Sponsor uplift']])
assert.equal(budgetHistory[1].before.total_amount, 10_000_000)
assert.equal(budgetHistory[1].before.allocations.length, 2)
assert.equal(budgetHistory[1].after.allocations.length, 3)
// Archive the retired department after it held an allocation: it may keep it, not gain one.
await as(users.owner, 'SELECT change_organization_department($1,$2,$3,$4)', [org, marketing, 'archive', '{}'])
await change(users.owner, 'budget', { eventId: summit, total: 12_000_000, version: 2, allocations: [
  ...allocations, { departmentId: venue, category: 'Hospitality', amount: 1_000_000 },
] })
await fails(change(users.owner, 'budget', { eventId: summit, total: 12_000_000, version: 3, allocations: [
  ...allocations, { departmentId: marketing, category: 'Travel', amount: 1 },
] }), '23514', /active department/)
await as(users.owner, 'SELECT change_organization_department($1,$2,$3,$4)', [org, marketing, 'restore', '{}'])
console.log('PASS budgets: owner/admin only, allocations within the budget, unique pairs, organization departments, versions and history')

// ---- direct expenses ------------------------------------------------------------
const venueDeposit = await uuid()
for (const amount of [0, -1, 2.5, 100_000_000_001, null]) {
  await fails(change(users.owner, 'expense', { id: venueDeposit, eventId: summit, departmentId: venue, category: 'Venue',
    description: 'Deposit', amount, date: today }), '23514', /positive GHS amount/)
}
for (const date of [future, tomorrow, '2026-02-30', '2026-13-01', '2026-00-10', '2026-1-5', '20261210', 20261210,
  '2026-12-10T00:00:00Z', ' 2026-12-10', '', '1999-12-31', '2101-01-01', 'yesterday', null, undefined]) {
  await fails(change(users.owner, 'expense', { id: venueDeposit, eventId: summit, departmentId: venue, category: 'Venue',
    description: 'Deposit', amount: 100, date }), '23514', /date/)
}
await fails(change(users.owner, 'expense', { id: venueDeposit, eventId: summit, category: 'Venue', description: '   ',
  amount: 100, date: today }), '23514', /description/)
await fails(change(users.owner, 'expense', { id: venueDeposit, eventId: summit, departmentId: foreignDepartment, category: 'Venue',
  description: 'Deposit', amount: 100, date: today }), '23514', /department in this organization/)
await fails(change(users.manager, 'expense', { id: venueDeposit, eventId: summit, category: 'Venue',
  description: 'Deposit', amount: 100, date: today }), '42501')
await change(users.owner, 'expense', { id: venueDeposit, eventId: summit, departmentId: venue, category: 'Venue',
  description: ' Venue deposit ', amount: 3_000_000, date: today })
await fails(change(users.owner, 'expense', { id: venueDeposit, eventId: summit, category: 'Venue', description: 'Again',
  amount: 1, date: today }), '55000', /already saved/)
// Unbudgeted spending (no allocation for this department and category) is recorded, not blocked.
const travel = await uuid()
await change(users.admin, 'expense', { id: travel, eventId: summit, category: 'Travel', description: 'Speaker flights',
  amount: 900_000, date: today })
// Overspending beyond the budget is recorded, not blocked.
const marketExpense = await uuid()
await change(users.admin, 'expense', { id: marketExpense, eventId: market, departmentId: venue, category: 'Venue',
  description: 'Hall without a budget', amount: 50_000, date: today })
let [expense] = await as(users.owner, 'SELECT * FROM finance_expenses WHERE id=$1', [venueDeposit])
assert.equal(expense.description, 'Venue deposit')
assert.equal(expense.recorded_by, users.owner)
assert.equal(expense.source, 'direct')
console.log('PASS direct expenses: amount, date, description and department validation, actor from the session, no budget block')

// ---- the business date --------------------------------------------------------------
const businessDate = async (at) => (await sup("SELECT to_char(finance_business_date($1::timestamptz),'YYYY-MM-DD') AS d", [at]))[0].d
assert.equal(await businessDate('2026-12-10 23:59:59+00'), '2026-12-10')
assert.equal(await businessDate('2026-12-11 00:00:00+00'), '2026-12-11')
assert.equal(await businessDate('2026-12-11 08:00:00+14'), '2026-12-10') // morning in Kiritimati is still yesterday in Accra
assert.equal(await businessDate('2026-12-10 20:00:00-05'), '2026-12-11') // evening in New York is already tomorrow in Accra
assert.equal(await businessDate('2026-03-29 00:30:00+00'), '2026-03-29') // no daylight saving (Europe changes that night)
const sessionDate = async () => (await sup("SELECT to_char(current_date,'YYYY-MM-DD') AS d"))[0].d
let aheadOfAccra = false
for (const zone of ['UTC', 'Pacific/Kiritimati', 'Pacific/Pago_Pago', 'America/New_York', 'Asia/Tokyo']) {
  await db.exec("SET TimeZone = '" + zone + "'")
  assert.equal((await sup("SELECT to_char(finance_business_date(),'YYYY-MM-DD') AS d"))[0].d, today, zone)
  await fails(change(users.owner, 'expense', { id: await uuid(), eventId: market, category: 'Other', description: 'Tomorrow',
    amount: 100, date: tomorrow }), '23514', /later than today/)
  // A session whose own date is already tomorrow never widens the rule.
  const local = await sessionDate()
  if (local > today) {
    aheadOfAccra = true
    await fails(change(users.owner, 'expense', { id: await uuid(), eventId: market, category: 'Other', description: 'Session date',
      amount: 100, date: local }), '23514', /later than today/)
  }
}
assert.ok(aheadOfAccra || (await sup("SELECT extract(hour FROM now() AT TIME ZONE 'UTC') < 10 AS early"))[0].early,
  'from 10:00 UTC, the UTC+14 session date is already tomorrow in Accra')
await db.exec("SET TimeZone = 'Pacific/Kiritimati'")
const accraToday = await uuid()
await change(users.owner, 'expense', { id: accraToday, eventId: market, category: 'Other', description: 'Paid today in Accra',
  amount: 100, date: today })
await db.exec('RESET TimeZone')
await fails(change(users.owner, 'revenue', { id: await uuid(), eventId: market, source: 'Other income', description: 'Tomorrow',
  amount: 100, status: 'Received', date: tomorrow }), '23514', /later than today/)
// Expected revenue may be expected in the future; only payments and receipts are bounded.
await change(users.owner, 'revenue', { id: await uuid(), eventId: market, source: 'Other income', description: 'Pledge',
  amount: 100, status: 'Expected', date: tomorrow })
await fails(change(users.owner, 'correct-expense', { id: accraToday, version: 1, description: 'Paid today in Accra', category: 'Other',
  amount: 100, date: tomorrow, reason: 'Date' }), '23514', /later than today/)
console.log('PASS business date: Ghana calendar date whatever the session time zone; tomorrow and invalid dates are refused')

// ---- idempotent creation --------------------------------------------------------------
const popup = await department(org, users.owner, 'Pop-up')
const created = async (id) => (await sup("SELECT count(*)::int AS n FROM finance_activity WHERE entity_id=$1 AND action IN ('created','submitted')", [id]))[0].n
const hall = { eventId: market, departmentId: popup, category: 'Venue', description: 'Hall deposit', amount: 120_000, date: today }
const hallId = await uuid()
assert.equal(await change(users.admin, 'expense', { id: hallId, ...hall }), hallId)
// The response was lost and the client resends the same creation: the original comes back, nothing is added.
assert.equal(await change(users.admin, 'expense', { id: hallId, ...hall, description: ' Hall deposit ' }), hallId)
assert.equal((await sup('SELECT count(*)::int AS n FROM finance_expenses WHERE id=$1', [hallId]))[0].n, 1)
assert.equal(await created(hallId), 1)
// Different details, another person, or another kind of record never reuse the identifier.
await fails(change(users.admin, 'expense', { id: hallId, ...hall, amount: 120_001 }), '55000', /different details/)
await fails(change(users.admin, 'expense', { id: hallId, ...hall, date: '2026-01-01' }), '55000', /different details/)
await fails(change(users.owner, 'expense', { id: hallId, ...hall }), '55000', /different details/)
await fails(change(users.admin, 'revenue', { id: hallId, eventId: market, source: 'Other income', description: 'Hall deposit',
  amount: 120_000, status: 'Expected', date: today }), '55000', /different details/)
await fails(change(users.admin, 'request', { id: hallId, eventId: market, category: 'Venue', description: 'Hall deposit',
  amount: 120_000 }), '55000', /different details/)
// A late retry still matches after a correction and after the department was archived, and changes nothing.
await change(users.admin, 'correct-expense', { id: hallId, version: 1, ...hall, amount: 110_000, reason: 'Discount' })
await as(users.owner, 'SELECT change_organization_department($1,$2,$3,$4)', [org, popup, 'archive', '{}'])
assert.equal(await change(users.admin, 'expense', { id: hallId, ...hall }), hallId)
const [hallRow] = await sup('SELECT amount, version FROM finance_expenses WHERE id=$1', [hallId])
assert.deepEqual([Number(hallRow.amount), hallRow.version], [110_000, 2])
assert.equal(await created(hallId), 1)
const posters = { id: await uuid(), eventId: market, category: 'Marketing', description: 'Posters', amount: 15_000 }
await change(users.owner, 'request', posters)
assert.equal(await change(users.owner, 'request', posters), posters.id)
await fails(change(users.owner, 'request', { ...posters, amount: 15_001 }), '55000', /different details/)
assert.equal(await created(posters.id), 1)
const gate = { id: await uuid(), eventId: market, source: 'Ticket sales', description: 'Gate takings', amount: 33_000, status: 'Received', date: today }
await change(users.admin, 'revenue', gate)
assert.equal(await change(users.admin, 'revenue', gate), gate.id)
await fails(change(users.admin, 'revenue', { ...gate, status: 'Expected' }), '55000', /different details/)
assert.equal(await created(gate.id), 1)
assert.equal((await sup('SELECT count(*)::int AS n FROM finance_revenue WHERE id=$1', [gate.id]))[0].n, 1)
console.log('PASS creation is idempotent per id: a resent creation returns the original; any other reuse is refused')

// ---- expense requests, decisions and settlement ------------------------------------
const request = (actor, payload) => change(actor, 'request', { category: 'Production', description: 'Stage sound',
  amount: 1_850_000, eventId: summit, ...payload })
const sound = await uuid()
await fails(request(users.unassigned, { id: sound }), '42501')
await fails(request(users.lead, { id: sound, departmentId: venue }), '42501')
await fails(request(users.manager, { id: sound, eventId: market }), '42501')
await fails(request(users.manager, { id: sound, departmentId: marketing }), '23514', /assigned to this event/)
await request(users.manager, { id: sound, departmentId: venue })
const ownerRequest = await uuid()
await request(users.owner, { id: ownerRequest, description: 'Owner reception', category: 'Hospitality', amount: 300_000 })
const rejected = await uuid()
await request(users.manager, { id: rejected, description: 'Lighting upgrade', amount: 740_000 })

assert.equal(await count(users.manager, 'event_budgets'), 0)
assert.equal(await count(users.manager, 'event_budget_allocations'), 0)
assert.equal(await count(users.manager, 'finance_expenses'), 0)
assert.equal(await count(users.manager, 'finance_revenue'), 0)
assert.deepEqual((await as(users.manager, 'SELECT id FROM finance_expense_requests ORDER BY requested_at')).map((row) => row.id), [sound, rejected])
assert.equal(await count(users.lead, 'finance_expense_requests'), 0)
assert.equal(await count(users.unassigned, 'finance_expense_requests'), 0)
console.log('PASS event managers submit for events they manage and read only their own requests; leadership grants nothing')

await fails(change(users.manager, 'approve', { id: sound, comment: 'Fine' }), '42501')
await fails(change(users.owner, 'approve', { id: ownerRequest, comment: 'Mine' }), '42501', /your own/)
await fails(change(users.owner, 'approve', { id: sound, comment: '  ' }), '23514', /review comment/)
await fails(change(users.owner, 'settle', { id: sound, date: today }), '55000', /Approve this request/)
await change(users.owner, 'approve', { id: sound, comment: 'Quote confirmed.' })
await fails(change(users.admin, 'reject', { id: sound, comment: 'Second opinion' }), '55000', /no longer pending/)
await change(users.admin, 'approve', { id: ownerRequest, comment: 'Within the hospitality line.' })
await change(users.admin, 'reject', { id: rejected, comment: 'Use the venue lighting.' })
await fails(change(users.owner, 'settle', { id: rejected, date: today }), '55000', /rejected/)
await fails(change(users.owner, 'settle', { id: sound, date: future }), '23514', /later than today/)
const soundPayment = await change(users.admin, 'settle', { id: sound, date: today })
await fails(change(users.owner, 'settle', { id: sound, date: today }), '55000', /already settled/)
const [settled] = await as(users.manager, 'SELECT * FROM finance_expense_requests WHERE id=$1', [sound])
assert.equal(settled.status, 'Settled')
assert.equal(settled.reviewed_by, users.owner)
assert.equal(settled.review_comment, 'Quote confirmed.')
;[expense] = await as(users.owner, 'SELECT * FROM finance_expenses WHERE id=$1', [soundPayment])
assert.deepEqual([expense.source, expense.request_id, Number(expense.amount), expense.department_id, expense.category, expense.recorded_by],
  ['request', sound, 1_850_000, venue, 'Production', users.admin])
const requestHistory = await as(users.manager, "SELECT action, actor_id FROM finance_activity WHERE entity_id=$1 ORDER BY created_at", [sound])
assert.deepEqual(requestHistory.map((row) => [row.action, row.actor_id]),
  [['submitted', users.manager], ['approved', users.owner], ['settled', users.admin]])
assert.equal((await as(users.manager, "SELECT * FROM finance_activity WHERE entity <> 'request'")).length, 0)
assert.equal((await as(users.manager, 'SELECT * FROM finance_activity WHERE entity_id=$1', [ownerRequest])).length, 0)
console.log('PASS review decisions: no self-approval, one decision, comments, settlement only once and only when approved')

// ---- calculations from the stored records ------------------------------------------
const totals = async (eventId) => (await as(users.owner, `
  SELECT
    coalesce((SELECT total_amount FROM event_budgets WHERE event_id=$1), 0)::bigint AS budget,
    coalesce((SELECT sum(amount) FROM finance_expenses WHERE event_id=$1 AND voided_at IS NULL), 0)::bigint AS actual,
    coalesce((SELECT sum(amount) FROM finance_expense_requests WHERE event_id=$1 AND status='Approved'), 0)::bigint AS committed,
    coalesce((SELECT sum(amount) FROM finance_revenue WHERE event_id=$1 AND voided_at IS NULL AND status='Expected'), 0)::bigint AS expected,
    coalesce((SELECT sum(amount) FROM finance_revenue WHERE event_id=$1 AND voided_at IS NULL AND status='Received'), 0)::bigint AS received`,
[eventId]))[0]
let summitTotals = await totals(summit)
// actual 3,000,000 + 900,000 + 1,850,000; committed: the owner's approved reception only (pending and rejected excluded).
assert.deepEqual(Object.values(summitTotals).map(Number), [12_000_000, 5_750_000, 300_000, 0, 0])
assert.equal(Number(summitTotals.budget) - Number(summitTotals.actual) - Number(summitTotals.committed), 5_950_000)

// Voiding a settlement reinstates the approved commitment, never both.
await fails(change(users.owner, 'void-expense', { id: soundPayment, version: 1 }), '23514', /reason/)
await fails(change(users.owner, 'void-expense', { id: soundPayment, version: 7, reason: 'Wrong' }), '55000', /changed since/)
await change(users.owner, 'void-expense', { id: soundPayment, version: 1, reason: 'Recorded against the wrong invoice' })
assert.equal((await as(users.manager, 'SELECT status FROM finance_expense_requests WHERE id=$1', [sound]))[0].status, 'Approved')
summitTotals = await totals(summit)
assert.deepEqual([summitTotals.actual, summitTotals.committed].map(Number), [3_900_000, 2_150_000])
await fails(change(users.owner, 'correct-expense', { id: soundPayment, version: 2, description: 'x', date: today, reason: 'y' }),
  '55000', /voided/)
const resettled = await change(users.owner, 'settle', { id: sound, date: today })
summitTotals = await totals(summit)
assert.deepEqual([summitTotals.actual, summitTotals.committed].map(Number), [5_750_000, 300_000])
console.log('PASS calculations: actual, commitments and available never double-count; pending and rejected are not commitments')

// ---- corrections are traceable ---------------------------------------------------
await fails(change(users.owner, 'correct-expense', { id: venueDeposit, version: 1, description: 'Venue deposit',
  category: 'Venue', departmentId: venue, amount: 2_800_000, date: today }), '23514', /reason/)
await fails(change(users.owner, 'correct-expense', { id: venueDeposit, version: 1, description: 'Venue deposit',
  category: 'Venue', departmentId: venue, amount: 3_000_000, date: today, reason: 'Nothing' }), '23514', /Change at least one/)
await change(users.owner, 'correct-expense', { id: venueDeposit, version: 1, description: 'Venue deposit',
  category: 'Venue', departmentId: venue, amount: 2_800_000, date: today, reason: 'Venue refunded a discount' })
await fails(change(users.owner, 'correct-expense', { id: resettled, version: 1, description: 'Stage sound', amount: 1,
  date: today, reason: 'Lower' }), '23514', /approved amount/)
await change(users.owner, 'correct-expense', { id: resettled, version: 1, description: 'Stage sound hire (invoice 44)',
  date: today, reason: 'Invoice number' })
const correction = (await as(users.owner, "SELECT * FROM finance_activity WHERE entity_id=$1 AND action='corrected'", [venueDeposit]))[0]
assert.equal(correction.reason, 'Venue refunded a discount')
assert.equal(correction.before.amount, 3_000_000)
assert.equal(correction.after.amount, 2_800_000)
assert.equal(correction.actor_id, users.owner)
console.log('PASS corrections need a reason, keep before and after, and settlements keep their approved amount')

// ---- revenue ----------------------------------------------------------------------
const sponsor = await uuid()
await fails(change(users.manager, 'revenue', { id: sponsor, eventId: summit, source: 'Sponsorship', description: 'Headline',
  amount: 6_000_000, status: 'Expected', date: future }), '42501')
await fails(change(users.owner, 'revenue', { id: sponsor, eventId: summit, source: 'Grant', description: 'Headline',
  amount: 6_000_000, status: 'Expected', date: future }), '23514', /revenue source/)
await fails(change(users.owner, 'revenue', { id: sponsor, eventId: summit, source: 'Sponsorship', description: 'Headline',
  amount: 6_000_000, status: 'Received', date: future }), '23514', /later than today/)
await change(users.owner, 'revenue', { id: sponsor, eventId: summit, source: 'Sponsorship', description: 'Headline',
  amount: 6_000_000, status: 'Expected', date: future })
const tickets = await uuid()
await change(users.admin, 'revenue', { id: tickets, eventId: summit, source: 'Ticket sales', description: 'Early bird',
  amount: 2_450_000, status: 'Received', date: today })
summitTotals = await totals(summit)
assert.deepEqual([summitTotals.expected, summitTotals.received].map(Number), [6_000_000, 2_450_000])
await fails(change(users.owner, 'receive-revenue', { id: sponsor, version: 1, date: future }), '23514', /later than today/)
await change(users.owner, 'receive-revenue', { id: sponsor, version: 1, date: today })
await fails(change(users.admin, 'receive-revenue', { id: sponsor, version: 2, date: today }), '55000', /already been received/)
await fails(change(users.admin, 'correct-revenue', { id: sponsor, version: 2, source: 'Sponsorship', description: 'Headline',
  amount: 5_500_000, date: today }), '23514', /reason/)
await change(users.admin, 'correct-revenue', { id: sponsor, version: 2, source: 'Sponsorship', description: 'Headline',
  amount: 5_500_000, date: today, reason: 'Bank charges deducted' })
await fails(change(users.admin, 'void-revenue', { id: tickets, version: 1 }), '23514', /reason/)
await change(users.admin, 'void-revenue', { id: tickets, version: 1, reason: 'Duplicate of the box office report' })
summitTotals = await totals(summit)
assert.deepEqual([summitTotals.expected, summitTotals.received].map(Number), [0, 5_500_000])
const [received] = await as(users.owner, 'SELECT * FROM finance_revenue WHERE id=$1', [sponsor])
assert.deepEqual([received.status, received.received_by, received.recorded_by], ['Received', users.owner, users.owner])
console.log('PASS revenue: expected, receipt once, reasons for corrections of received revenue and voids')

// ---- one consistent read, decided by RLS ------------------------------------------------
const snapshot = async (actor, orgId = org) => (await as(actor, 'SELECT get_finance_snapshot($1) AS s', [orgId]))[0].s
let ownerView = await snapshot(users.owner)
for (const [key, table] of [['budgets', 'event_budgets'], ['allocations', 'event_budget_allocations'], ['expenses', 'finance_expenses'],
  ['requests', 'finance_expense_requests'], ['revenue', 'finance_revenue'], ['activity', 'finance_activity']]) {
  assert.equal(ownerView[key].length, await count(users.owner, table), key)
}
const voidedPayment = ownerView.expenses.find((row) => row.id === soundPayment)
assert.deepEqual([voidedPayment.amount, voidedPayment.source, voidedPayment.request_id, voidedPayment.void_reason],
  [1_850_000, 'request', sound, 'Recorded against the wrong invoice'])
assert.deepEqual(ownerView.budgets.find((row) => row.event_id === summit).total_amount, 12_000_000)
const managerView = await snapshot(users.manager)
assert.deepEqual([managerView.budgets, managerView.allocations, managerView.expenses, managerView.revenue].map((rows) => rows.length), [0, 0, 0, 0])
assert.deepEqual(managerView.requests.map((row) => row.id).sort(), [sound, rejected].sort())
assert.ok(managerView.activity.length > 0 && managerView.activity.every((row) => row.entity === 'request' && [sound, rejected].includes(row.entity_id)))
assert.equal(managerView.activity.length, await count(users.manager, 'finance_activity'))
const leadView = await snapshot(users.lead)
assert.deepEqual([leadView.requests.length, leadView.activity.length, leadView.expenses.length], [0, 0, 0])
await fails(snapshot(users.other), '42501')
const otherView = await snapshot(users.other, otherOrg)
assert.ok(['budgets', 'allocations', 'expenses', 'requests', 'revenue', 'activity'].every((key) => otherView[key].length === 0))
// Owners and administrators get the latest 200 history entries; a requester gets all of their requests' history.
await sup(`INSERT INTO finance_activity(organization_id,event_id,entity,entity_id,action,actor_id,created_at)
  SELECT $1,$2,'budget',$2,'updated',$3,now() + make_interval(secs => g) FROM generate_series(1,205) g`, [org, market, users.owner])
ownerView = await snapshot(users.owner)
assert.equal(ownerView.activity.length, 200)
assert.ok(ownerView.activity.every((row, index, rows) => index === 0 || rows[index - 1].created_at >= row.created_at))
assert.equal((await snapshot(users.manager)).activity.length, managerView.activity.length)
console.log('PASS the snapshot returns exactly what RLS allows: everything for owners and admins, own requests for others, nothing across organizations')

// ---- no direct writes, no deletion, no silent modification ----------------------------
for (const sql of [
  'INSERT INTO finance_expenses(id,organization_id,event_id,category,description,amount,paid_on,source,recorded_by,updated_by) VALUES (gen_random_uuid(),$1,$2,\'Venue\',\'x\',1,current_date,\'direct\',$3,$3)',
  'UPDATE finance_expense_requests SET status=\'Approved\' WHERE organization_id=$1 AND $2::uuid IS NOT NULL AND $3::uuid IS NOT NULL',
  'DELETE FROM finance_expenses WHERE organization_id=$1 AND $2::uuid IS NOT NULL AND $3::uuid IS NOT NULL',
  'UPDATE event_budgets SET total_amount=1 WHERE organization_id=$1 AND $2::uuid IS NOT NULL AND $3::uuid IS NOT NULL',
]) {
  await fails(as(users.owner, sql, [org, summit, users.owner]), '42501', /permission denied/)
}
await fails(sup('DELETE FROM finance_expenses WHERE id=$1', [venueDeposit]), '55000', /never deleted/)
await fails(sup('DELETE FROM finance_expense_requests WHERE id=$1', [rejected]), '55000', /never deleted/)
await fails(sup('DELETE FROM event_budgets WHERE event_id=$1', [summit]), '55000', /never deleted/)
await fails(sup('DELETE FROM finance_activity WHERE organization_id=$1', [org]), '55000', /never deleted/)
await fails(sup('UPDATE finance_activity SET reason=$2 WHERE entity_id=$1', [venueDeposit, 'Rewritten']), '55000', /history/)
await fails(sup('UPDATE finance_expense_requests SET amount=1 WHERE id=$1', [sound]), '55000', /cannot change after submission/)
await fails(sup("UPDATE finance_expense_requests SET status='Approved' WHERE id=$1", [rejected]), '55000', /status change/)
await fails(sup("UPDATE finance_expense_requests SET review_comment='Edited' WHERE id=$1", [ownerRequest]), '55000', /decision/)
await fails(sup('UPDATE finance_expenses SET amount=amount+1, version=version+1 WHERE id=$1', [resettled]), '55000', /approved amount/)
await fails(sup('UPDATE finance_expenses SET amount=1 WHERE id=$1', [venueDeposit]), '55000', /not allowed/)
await fails(sup('UPDATE finance_expenses SET description=$2, version=version+1 WHERE id=$1', [soundPayment, 'Revived']), '55000', /voided/)
await fails(sup("UPDATE finance_revenue SET status='Expected', received_on=NULL, received_by=NULL, received_at=NULL, version=version+1 WHERE id=$1", [sponsor]), '55000', /Received revenue/)
await fails(sup('UPDATE finance_expense_requests SET reviewed_by=requested_by WHERE id=$1', [rejected]), undefined, /decision/)
// Database-level settlement invariants, even for the table owner.
await fails(sup(`INSERT INTO finance_expenses(id,organization_id,event_id,department_id,category,description,amount,paid_on,source,request_id,recorded_by,updated_by)
  SELECT gen_random_uuid(),organization_id,event_id,department_id,category,description,amount,current_date,'request',id,requested_by,requested_by
  FROM finance_expense_requests WHERE id=$1`, [sound]), '23505')
await fails(sup("UPDATE finance_expense_requests SET status='Settled' WHERE id=$1", [ownerRequest]), '23514', /exactly one recorded expense/)
await fails(sup("UPDATE event_budget_allocations SET amount=amount+20000000 WHERE event_id=$1 AND category='Venue'", [summit]), '23514', /exceed/)
await fails(sup("UPDATE event_budgets SET total_amount=1, version=version+1 WHERE event_id=$1", [summit]), '23514', /exceed/)
await fails(sup(`INSERT INTO finance_expense_requests(id,organization_id,event_id,department_id,category,description,amount,requested_by)
  VALUES (gen_random_uuid(),$1,$2,$3,'Venue','Cross',1,$4)`, [org, summit, foreignDepartment, users.owner]), '23503')
await fails(sup(`INSERT INTO finance_expenses(id,organization_id,event_id,category,description,amount,paid_on,source,recorded_by,updated_by)
  VALUES (gen_random_uuid(),$1,$2,'Venue','Cross',1,current_date,'direct',$3,$3)`, [org, foreign, users.owner]), '23503')
console.log('PASS clients cannot write tables directly; deletion, decision edits, status jumps and double settlement are refused')

// ---- organization isolation -----------------------------------------------------------
for (const table of ['event_budgets', 'event_budget_allocations', 'finance_expenses', 'finance_expense_requests', 'finance_revenue', 'finance_activity']) {
  assert.equal(await count(users.other, table), 0, table)
}
await fails(change(users.other, 'approve', { id: ownerRequest, comment: 'x' }, otherOrg), '42501')
await fails(change(users.other, 'approve', { id: ownerRequest, comment: 'x' }), '42501')
await fails(change(users.other, 'budget', { eventId: summit, total: 1, allocations: [], version: 0 }, otherOrg), '23514', /event in this organization/)
await fails(change(users.owner, 'void-expense', { id: venueDeposit, version: 2, reason: 'x' }, otherOrg), '42501')
const foreignBudget = { eventId: foreign, total: 100, allocations: [{ departmentId: venue, category: 'Venue', amount: 10 }], version: 0 }
await fails(change(users.other, 'budget', foreignBudget, otherOrg), '23514', /active department/)
console.log('PASS organization isolation for reads, writes, record identifiers and departments')

// ---- archived events, revocation and suspension -------------------------------------------
const late = await uuid()
await sup('UPDATE events SET archived_at=now() WHERE id=$1', [summit])
await fails(request(users.manager, { id: late }), '55000', /archived/)
await fails(change(users.owner, 'settle', { id: ownerRequest, date: today }), '55000', /archived/)
await fails(change(users.owner, 'budget', { eventId: summit, total: 12_000_000, version: 3, allocations }), '55000', /archived/)
await fails(change(users.owner, 'receive-revenue', { id: sponsor, version: 3, date: today }), '55000', /archived/)
assert.ok(await count(users.owner, 'finance_expenses') > 0)
await sup('UPDATE events SET archived_at=NULL WHERE id=$1', [summit])

await as(users.owner, 'SELECT unassign_event_manager($1,$2)', [summit, users.manager])
await fails(request(users.manager, { id: late }), '42501')
assert.equal(await count(users.manager, 'finance_expense_requests'), 2)
await as(users.owner, 'SELECT remove_organization_member($1,$2)', [org, users.manager])
assert.equal(await count(users.manager, 'finance_expense_requests'), 0)
assert.equal((await as(users.owner, 'SELECT requested_by FROM finance_expense_requests WHERE id=$1', [sound]))[0].requested_by, users.manager)

await as(users.owner, "SELECT set_organization_member_role($1,$2,'manager')", [org, users.admin2])
await fails(change(users.admin2, 'approve', { id: late, comment: 'x' }), '42501')
assert.equal(await count(users.admin2, 'finance_expenses'), 0)
await sup("UPDATE user_accounts SET status='suspended' WHERE user_id=$1", [users.suspended])
await fails(change(users.suspended, 'expense', { id: late, eventId: market, category: 'Other', description: 'x', amount: 1, date: today }), '42501')
assert.equal(await count(users.suspended, 'finance_expenses'), 0)
console.log('PASS archived events are read-only; revoked, demoted, removed and suspended people lose access; attribution survives')

// ---- grants and function security ----------------------------------------------------------
const grants = await sup(`SELECT c.relname, has_table_privilege('anon', c.oid, 'SELECT') AS anon_read,
    has_table_privilege('authenticated', c.oid, 'INSERT') OR has_table_privilege('authenticated', c.oid, 'UPDATE')
      OR has_table_privilege('authenticated', c.oid, 'DELETE') OR has_table_privilege('authenticated', c.oid, 'TRUNCATE') AS client_write
  FROM pg_class c WHERE c.relname IN ('event_budgets','event_budget_allocations','finance_expenses','finance_expense_requests','finance_revenue','finance_activity')`)
assert.equal(grants.length, 6)
assert.ok(grants.every((row) => !row.anon_read && !row.client_write), JSON.stringify(grants))
const functions = await sup(`SELECT p.proname, p.prosecdef, has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authed,
    has_function_privilege('anon', p.oid, 'EXECUTE') AS anon
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='public' AND (p.proname LIKE '%finance%' OR p.proname = 'check_event_budget_allocations')
  ORDER BY p.proname`)
assert.deepEqual(functions.filter((row) => row.authed || row.anon).map((row) => [row.proname, row.prosecdef, row.anon]),
  [['change_event_finance', true, false], ['get_finance_snapshot', false, false]])
const [reader] = await sup("SELECT provolatile FROM pg_proc WHERE proname='get_finance_snapshot'")
assert.equal(reader.provolatile, 's', 'the snapshot read is STABLE, so all of it uses the calling statement\'s snapshot')
console.log('PASS grants: SELECT only through RLS, one SECURITY DEFINER write function, an invoker snapshot read, no anonymous access')
await db.close()
