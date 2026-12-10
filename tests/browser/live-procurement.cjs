// B07 live Procurement against a stubbed API (no real project is contacted).
//
//   node tests/browser/live-procurement.cjs              dev server, VITE_RALLY_LIVE_PROCUREMENT=1
//   node tests/browser/live-procurement.cjs --production  production builds with the flag on and off
//
// The stub answers PostgREST, change_procurement and the two snapshot reads at the
// contract level and emulates the read policies (owners and admins read
// procurement; an event manager reads only their own requests and their history).
// It proves the screens send the right requests and show the right states. The
// authorization and integrity rules themselves are proven by the SQL suites.
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { randomUUID } = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { launchBrowser } = require('./launch.cjs')

const mode = process.argv[2] || '--live'
assert.ok(['--live', '--production'].includes(mode), 'Unknown live procurement mode')
const api = 'http://localhost:54321'
const owner = 'f0700000-0000-4000-8000-000000000001'
const admin = 'f0700000-0000-4000-8000-000000000002'
const manager = 'f0700000-0000-4000-8000-000000000003'
const org = 'f0700000-0000-4000-8000-000000000010'
const summit = 'f0700000-0000-4000-8000-000000000020'
const forum = 'f0700000-0000-4000-8000-000000000021'
const archivedEvent = 'f0700000-0000-4000-8000-000000000022'
const venue = 'f0700000-0000-4000-8000-000000000030'
const production = 'f0700000-0000-4000-8000-000000000031'
const tema = 'f0700000-0000-4000-8000-000000000040'
const movers = 'f0700000-0000-4000-8000-000000000041'
const caterer = 'f0700000-0000-4000-8000-000000000042'
const oldHaulage = 'f0700000-0000-4000-8000-000000000043'
const stalls = 'f0700000-0000-4000-8000-000000000050'
const lunch = 'f0700000-0000-4000-8000-000000000051'
const risers = 'f0700000-0000-4000-8000-000000000052'
const archivedRequest = 'f0700000-0000-4000-8000-000000000053'
const quoteTema = 'f0700000-0000-4000-8000-000000000060'
const quoteMovers = 'f0700000-0000-4000-8000-000000000061'
const quoteRisers = 'f0700000-0000-4000-8000-000000000062'
const risersDecision = 'f0700000-0000-4000-8000-000000000070'
const risersOrder = 'f0700000-0000-4000-8000-000000000080'
const names = { [owner]: 'Ama Owner', [admin]: 'Kofi Admin', [manager]: 'Esi Manager' }
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Accra', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
const checks = []
const errors = []
let browser

function done(name) {
  checks.push(name)
  console.log('PASS', name)
}

// ---- fixture state --------------------------------------------------------------
const event = (id, name, extra = {}) => ({
  id, name, organization_id: org, description: '', location: 'Accra', start_date: '2099-03-01', end_date: '2099-03-01',
  start_time: null, end_time: null, timezone: 'Africa/Accra', image_url: '', capacity: 200, status: 'upcoming',
  visibility: 'published', archived_at: null, created_by: owner, created_at: '2026-01-01', published_at: '2026-01-02', ...extra,
})
const supplier = (id, name, category, extra = {}) => ({ id, organization_id: org, name, service_category: category, location: 'Accra',
  contact_name: 'Desk', email: null, phone: null, active: true, deactivated_at: null, deactivated_by: null, deactivation_reason: null,
  version: 1, created_by: owner, ...extra })
const request = (id, title, extra = {}) => ({ id, organization_id: org, event_id: summit, department_id: venue, title,
  service_category: 'Logistics', quantity: 12, estimated_cost: 680_000, required_on: '2099-02-20', instructions: null, status: 'Pending',
  selected_quote_id: null, current_decision_id: null, requested_by: manager, requested_at: '2026-12-02T09:00:00Z', cancelled_by: null,
  cancel_reason: null, version: 1, ...extra })
const quote = (id, requestId, supplierId, total, extra = {}) => ({ id, organization_id: org, request_id: requestId, supplier_id: supplierId,
  quantity: 12, total_amount: total, delivery_on: '2099-02-15', terms: 'Deposit on confirmation.', recorded_by: owner, version: 1,
  voided_at: null, voided_by: null, void_reason: null, ...extra })

let state
function reset() {
  state = {
    events: [event(summit, 'Accra Summit'), event(forum, 'Founders Forum'), event(archivedEvent, 'Closed Expo', { archived_at: '2026-11-01' })],
    eventTeam: [{ user_id: manager, event_id: summit }],
    departments: [
      { id: venue, organization_id: org, name: 'Venue Operations', archived_at: null },
      { id: production, organization_id: org, name: 'Production', archived_at: null },
    ],
    departmentEvents: [{ organization_id: org, department_id: venue, event_id: summit }],
    suppliers: [
      supplier(tema, 'Tema Route Logistics', 'Logistics'), supplier(movers, 'Accra Movers', 'Logistics'),
      supplier(caterer, 'Osu Table Catering', 'Catering'),
      supplier(oldHaulage, 'Old Haulage', 'Logistics', { active: false, deactivated_at: '2026-10-01T00:00:00Z', deactivated_by: owner,
        deactivation_reason: 'Closed down' }),
    ],
    requests: [
      request(stalls, 'Transport vendor stalls'),
      request(lunch, 'Lunch for volunteers', { requested_by: owner, service_category: 'Catering', quantity: 90, estimated_cost: 550_000 }),
      request(risers, 'Stage risers', { status: 'Ordered', quantity: 10, estimated_cost: 1_000_000, selected_quote_id: quoteRisers,
        current_decision_id: risersDecision, version: 4 }),
      request(archivedRequest, 'Closed expo barriers', { event_id: archivedEvent, requested_by: admin }),
    ],
    quotes: [
      quote(quoteTema, stalls, tema, 600_000), quote(quoteMovers, stalls, movers, 720_000, { delivery_on: '2099-02-10' }),
      quote(quoteRisers, risers, tema, 1_000_000, { quantity: 10 }),
    ],
    decisions: [{ id: risersDecision, organization_id: org, request_id: risers, decision: 'Approved', quote_id: quoteRisers, supplier_id: tema,
      quantity: 10, total_amount: 1_000_000, comment: 'Within budget.', decided_by: admin, decided_at: '2026-12-03T10:00:00Z',
      superseded_at: null, superseded_by: null, supersede_reason: null }],
    orders: [{ id: risersOrder, organization_id: org, number: 'PO-0001', request_id: risers, decision_id: risersDecision, quote_id: quoteRisers,
      supplier_id: tema, event_id: summit, department_id: venue, service_category: 'Logistics', finance_category: 'Travel',
      title: 'Stage risers', quantity: 10, total_amount: 1_000_000, delivery_due: '2099-02-15', terms: 'Deposit on confirmation.',
      issued_by: owner, issued_on: '2026-12-04', issued_at: '2026-12-04T10:00:00Z', status: 'Open', cancelled_by: null, cancel_reason: null, version: 1 }],
    deliveries: [],
    payments: [],
    counter: 1,
    activity: [],
    finance_expenses: [],
    finance_activity: [],
    writes: [],
    reads: [],
    directReads: [],
    // Network faults for the next write of an action: 'drop-request' (never reaches the
    // database) or 'lose-response' (commits, then the connection fails).
    faults: [],
    failReads: 0,
    // Delays (ms) for the next procurement snapshot reads, one per read.
    slowReads: [],
    unavailable: false,
    deny: false,
  }
}
const procurementTables = ['procurement_suppliers', 'procurement_requests', 'procurement_quotes', 'procurement_decisions', 'purchase_orders',
  'procurement_deliveries', 'procurement_payments', 'procurement_activity', 'procurement_counters']
const isManager = (id) => id === manager

const matches = (row, url) => [...url.searchParams].every(([key, value]) => {
  if (value.startsWith('eq.')) return String(row[key]) === value.slice(3)
  if (value.startsWith('in.(')) return value.slice(4, -1).split(',').map((item) => item.replace(/^"|"$/g, '')).includes(String(row[key]))
  return true
})

const live = (rows) => rows.filter((row) => !row.voided_at)
const delivered = (orderId) => live(state.deliveries).filter((row) => row.order_id === orderId).reduce((sum, row) => sum + row.quantity, 0)
const paid = (orderId) => live(state.payments).filter((row) => row.order_id === orderId).reduce((sum, row) => sum + row.amount, 0)

// get_procurement_snapshot with the read policies: an event manager receives only
// their own requests and those requests' history; no supplier, pricing or money.
function procurementSnapshot(id) {
  if (isManager(id)) {
    const requests = state.requests.filter((row) => row.requested_by === id)
    return { suppliers: [], quotes: [], decisions: [], orders: [], deliveries: [], payments: [], requests,
      activity: state.activity.filter((row) => row.entity === 'request' && requests.some((item) => item.id === row.entity_id)) }
  }
  return {
    suppliers: state.suppliers, requests: state.requests, quotes: state.quotes, decisions: state.decisions,
    orders: state.orders.map((row) => ({ ...row, delivered_quantity: delivered(row.id), paid_amount: paid(row.id) })),
    deliveries: state.deliveries,
    payments: state.payments.map((row) => ({ ...row, expense_id: state.finance_expenses.find((item) => item.supplier_payment_id === row.id)?.id ?? null })),
    activity: state.activity.slice(0, 300),
  }
}

// get_finance_snapshot, with the B07 additions: supplier payment expenses and purchase orders.
function financeSnapshot(id) {
  if (isManager(id)) return { budgets: [], allocations: [], expenses: [], requests: [], revenue: [], activity: [], purchase_orders: [] }
  return {
    budgets: [{ event_id: summit, total_amount: 5_000_000, version: 1, updated_by: owner, updated_at: '2026-12-01T10:00:00Z' }],
    allocations: [], expenses: state.finance_expenses, requests: [], revenue: [], activity: state.finance_activity,
    purchase_orders: state.orders.map((row) => ({ id: row.id, number: row.number, event_id: row.event_id, department_id: row.department_id,
      category: row.finance_category, title: row.title, total_amount: row.total_amount, status: row.status, paid_amount: paid(row.id) })),
  }
}

function audit(actor, entity, entityId, eventId, action, reason = null, after = null) {
  state.activity.unshift({ id: randomUUID(), event_id: eventId, entity, entity_id: entityId, action, actor_id: actor, reason,
    created_at: new Date().toISOString(), before: null, after })
}

const text = (value) => typeof value === 'string' ? value.trim() || null : value ?? null
// The details change_procurement records in a creation's history entry.
function creationDetails(action, p) {
  switch (action) {
    case 'supplier': return { name: text(p.name), service_category: p.category, location: text(p.location), contact_name: text(p.contactName),
      email: text(p.email), phone: text(p.phone) }
    case 'request': return { event_id: p.eventId, department_id: p.departmentId, title: text(p.title), service_category: p.category,
      quantity: p.quantity, estimated_cost: p.estimatedCost, required_on: p.requiredDate, instructions: text(p.instructions) }
    case 'quote': return { request_id: p.requestId, supplier_id: p.supplierId, quantity: p.quantity, total_amount: p.total,
      delivery_on: p.deliveryDate, terms: text(p.terms) }
    case 'issue-order': return { request_id: p.requestId, decision_id: p.decisionId }
    case 'delivery': return { order_id: p.orderId, quantity: p.quantity, delivered_on: p.date, note: text(p.note) }
    case 'payment': return { order_id: p.orderId, amount: p.amount, paid_on: p.date, reference: text(p.reference) }
  }
}
const creationTable = { supplier: 'suppliers', request: 'requests', quote: 'quotes', 'issue-order': 'orders', delivery: 'deliveries', payment: 'payments' }
const creationEntity = { supplier: 'supplier', request: 'request', quote: 'quote', 'issue-order': 'order', delivery: 'delivery', payment: 'payment' }

// Contract-level emulation of change_procurement.
function changeProcurement(actor, action, p) {
  const fail = (code, message) => ({ code, message })
  if (state.deny) return fail('42501', 'Procurement access denied.')
  if (isManager(actor) && action !== 'request') return fail('42501', 'Procurement access denied.')
  if (creationTable[action] && state[creationTable[action]].some((row) => row.id === p.id)) {
    // As in the database: the same person resending the same creation gets the original back.
    const details = creationDetails(action, p)
    const same = state.activity.some((row) => row.entity === creationEntity[action] && row.entity_id === p.id && row.actor_id === actor
      && Object.entries(details).every(([key, value]) => row.after?.[key] === value))
    return same ? p.id : fail('55000', 'This record was already saved with different details. Refresh to see it.')
  }
  const req = state.requests.find((row) => row.id === (p.requestId ?? p.id))
  const order = state.orders.find((row) => row.id === (p.orderId ?? p.id))
  const archived = (eventId) => state.events.find((row) => row.id === eventId)?.archived_at
  switch (action) {
    case 'supplier':
      state.suppliers.push(supplier(p.id, text(p.name), p.category, { location: text(p.location), contact_name: text(p.contactName),
        email: text(p.email), phone: text(p.phone), created_by: actor }))
      audit(actor, 'supplier', p.id, null, 'created', null, creationDetails(action, p))
      return p.id
    case 'set-supplier-active': {
      const row = state.suppliers.find((item) => item.id === p.id)
      if (row.version !== p.version) return fail('55000', 'This supplier changed since you opened it. Refresh and try again.')
      Object.assign(row, { active: p.active, deactivated_at: p.active ? null : new Date().toISOString(), deactivated_by: p.active ? null : actor,
        deactivation_reason: p.active ? null : p.reason, version: row.version + 1 })
      audit(actor, 'supplier', row.id, null, p.active ? 'activated' : 'deactivated', p.reason ?? null, { name: row.name })
      return row.id
    }
    case 'request':
      if (isManager(actor) && !state.eventTeam.some((row) => row.user_id === actor && row.event_id === p.eventId)) return fail('42501', 'Procurement access denied.')
      state.requests.unshift(request(p.id, text(p.title), { event_id: p.eventId, department_id: p.departmentId, service_category: p.category,
        quantity: p.quantity, estimated_cost: p.estimatedCost, required_on: p.requiredDate, instructions: text(p.instructions),
        requested_by: actor, requested_at: new Date().toISOString() }))
      audit(actor, 'request', p.id, p.eventId, 'submitted', null, creationDetails(action, p))
      return p.id
    case 'quote':
      state.quotes.push(quote(p.id, p.requestId, p.supplierId, p.total, { quantity: p.quantity, delivery_on: p.deliveryDate,
        terms: text(p.terms), recorded_by: actor }))
      req.version += 1
      audit(actor, 'quote', p.id, req.event_id, 'created', null, creationDetails(action, p))
      return p.id
    case 'select-quote':
      if (req.version !== p.version) return fail('55000', 'This request changed since you opened it. Refresh and try again.')
      Object.assign(req, { selected_quote_id: p.quoteId, status: 'Pending', current_decision_id: null, version: req.version + 1 })
      audit(actor, 'request', req.id, req.event_id, 'selected', p.reason ?? null, { title: req.title })
      return req.id
    case 'approve':
    case 'reject': {
      if (req.status !== 'Pending') return fail('55000', 'This purchase is already approved.')
      if (req.requested_by === actor) return fail('42501', 'You cannot review your own procurement request.')
      if (req.version !== p.version) return fail('55000', 'This request changed since you opened it. Review the current quotations and try again.')
      if (action === 'approve' && p.quoteId !== req.selected_quote_id) return fail('55000', 'The selected quotation changed since you opened it. Review it and try again.')
      const selected = state.quotes.find((row) => row.id === req.selected_quote_id)
      const decision = { id: randomUUID(), organization_id: org, request_id: req.id, decision: action === 'approve' ? 'Approved' : 'Rejected',
        quote_id: selected?.id ?? null, supplier_id: selected?.supplier_id ?? null, quantity: selected?.quantity ?? null,
        total_amount: selected?.total_amount ?? null, comment: p.comment, decided_by: actor, decided_at: new Date().toISOString(),
        superseded_at: null, superseded_by: null, supersede_reason: null }
      state.decisions.unshift(decision)
      Object.assign(req, { status: decision.decision, current_decision_id: decision.id, version: req.version + 1 })
      audit(actor, 'request', req.id, req.event_id, action === 'approve' ? 'approved' : 'rejected', p.comment, { title: req.title })
      return req.id
    }
    case 'issue-order': {
      if (req.status !== 'Approved') return fail('55000', 'This request already has a purchase order.')
      if (req.current_decision_id !== p.decisionId) return fail('55000', 'The approval changed since you opened it. Refresh and review it again.')
      const decision = state.decisions.find((row) => row.id === p.decisionId)
      const selected = state.quotes.find((row) => row.id === decision.quote_id)
      state.counter += 1
      const number = 'PO-' + String(state.counter).padStart(4, '0')
      state.orders.unshift({ id: p.id, organization_id: org, number, request_id: req.id, decision_id: decision.id, quote_id: selected.id,
        supplier_id: decision.supplier_id, event_id: req.event_id, department_id: req.department_id, service_category: req.service_category,
        finance_category: 'Travel', title: req.title, quantity: decision.quantity, total_amount: decision.total_amount,
        delivery_due: selected.delivery_on, terms: selected.terms, issued_by: actor, issued_on: today, issued_at: new Date().toISOString(),
        status: 'Open', cancelled_by: null, cancel_reason: null, version: 1 })
      Object.assign(req, { status: 'Ordered', version: req.version + 1 })
      audit(actor, 'order', p.id, req.event_id, 'issued', null, { ...creationDetails(action, p), number, title: req.title })
      return p.id
    }
    case 'cancel-order':
      if (order.version !== p.version) return fail('55000', 'This purchase order changed since you opened it. Refresh and try again.')
      if (delivered(order.id) > 0) return fail('55000', 'Deliveries are recorded against this purchase order, so it cannot be cancelled.')
      Object.assign(order, { status: 'Cancelled', cancelled_by: actor, cancel_reason: p.reason, version: order.version + 1 })
      audit(actor, 'order', order.id, order.event_id, 'cancelled', p.reason, { number: order.number, title: order.title })
      return order.id
    case 'delivery':
    case 'payment': {
      if (archived(order.event_id)) return fail('55000', 'This event is archived. Its procurement is read-only.')
      if (order.status !== 'Open') return fail('55000', 'This purchase order was cancelled.')
      if (p.date > today) return fail('23514', 'A ' + action + ' date cannot be later than today in Ghana (GMT).')
      if (action === 'delivery') {
        if (delivered(order.id) + p.quantity > order.quantity) return fail('23514', 'Deliveries cannot exceed the ordered quantity.')
        state.deliveries.unshift({ id: p.id, organization_id: org, order_id: order.id, quantity: p.quantity, delivered_on: p.date,
          note: text(p.note), recorded_by: actor, voided_at: null, voided_by: null, void_reason: null })
      } else {
        if (paid(order.id) + p.amount > order.total_amount) return fail('23514', 'This payment exceeds the outstanding balance.')
        state.payments.unshift({ id: p.id, organization_id: org, order_id: order.id, amount: p.amount, paid_on: p.date,
          reference: text(p.reference), recorded_by: actor, voided_at: null, voided_by: null, void_reason: null })
        // The actual expense, in the same change.
        state.finance_expenses.unshift({ id: randomUUID(), organization_id: org, event_id: order.event_id, department_id: order.department_id,
          category: order.finance_category, description: order.number + ' · ' + order.title, amount: p.amount, paid_on: p.date,
          source: 'purchase_order', request_id: null, purchase_order_id: order.id, supplier_payment_id: p.id, recorded_by: actor,
          version: 1, voided_at: null, voided_by: null, void_reason: null })
      }
      audit(actor, action, p.id, order.event_id, 'recorded', null, creationDetails(action, p))
      // Every recorded delivery or payment advances the order version once, closing it when complete.
      Object.assign(order, { status: delivered(order.id) === order.quantity && paid(order.id) === order.total_amount ? 'Closed' : 'Open',
        version: order.version + 1 })
      return p.id
    }
    case 'void-delivery':
    case 'void-payment': {
      const rows = action === 'void-delivery' ? state.deliveries : state.payments
      const row = rows.find((item) => item.id === p.id)
      if (row.voided_at) return fail('55000', 'This record was already voided.')
      Object.assign(row, { voided_at: new Date().toISOString(), voided_by: actor, void_reason: p.reason })
      const expense = state.finance_expenses.find((item) => item.supplier_payment_id === row.id)
      if (expense) Object.assign(expense, { voided_at: row.voided_at, voided_by: actor, void_reason: p.reason, version: expense.version + 1 })
      const parent = state.orders.find((item) => item.id === row.order_id)
      if (parent.status !== 'Cancelled') Object.assign(parent, { status: 'Open', version: parent.version + 1 })
      audit(actor, action === 'void-delivery' ? 'delivery' : 'payment', row.id, parent.event_id, 'voided', p.reason, { amount: row.amount, quantity: row.quantity })
      return row.id
    }
  }
  return fail('22023', 'Unsupported procurement operation.')
}

function testSession(id) {
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')
  const body = Buffer.from(JSON.stringify({ sub: id, role: 'authenticated', exp: 4102444800 })).toString('base64url')
  return {
    access_token: header + '.' + body + '.fixture', refresh_token: 'test-refresh-' + id, token_type: 'bearer',
    expires_in: 3600, expires_at: 4102444800,
    user: { id, aud: 'authenticated', role: 'authenticated', email: 'fixture@example.test', app_metadata: {}, user_metadata: {} },
  }
}

function membership(id, name, person, role) {
  return {
    organization_id: id, organization_name: name, organization_slug: id, organization_description: '', organization_logo_url: '',
    organization_website: '', organization_type: 'organizer', approval_status: 'approved', archived_at: null,
    organization_created_by: owner, organization_created_at: '2026-01-01', organization_updated_at: '2026-01-01',
    organization_role: role, joined_at: '2026-01-01', event_assignments: [],
  }
}
const roleOf = (id) => id === owner ? 'owner' : id === admin ? 'admin' : 'manager'

function caller(request) {
  try {
    return JSON.parse(Buffer.from(request.headers().authorization.split(' ')[1].split('.')[1], 'base64url')).sub
  } catch {
    return null
  }
}

async function open(base, person, pathname, { width = 1440, height = 1000 } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' })
  await context.addInitScript((session) => {
    if (!sessionStorage.getItem('procurement-fixture')) {
      localStorage.setItem('sb-localhost-auth-token', JSON.stringify(session))
      sessionStorage.setItem('procurement-fixture', 'seeded')
    }
  }, testSession(person))
  await context.route('**/*', async (intercept) => {
    const req = intercept.request()
    const url = new URL(req.url())
    if (url.origin === base) return intercept.continue()
    if (url.origin !== api) return intercept.abort()
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'content-range': '0-0/0' }
    const method = req.method()
    if (method === 'OPTIONS' || method === 'HEAD') return intercept.fulfill({ status: 204, headers })
    const respond = (data) => intercept.fulfill({ status: 200, headers, json: data })
    const name = url.pathname.split('/').pop()
    const id = caller(req)
    // Sample identifiers must never reach the API.
    if (/sample-|proc-(vendor|request|quote|order)-/.test(decodeURIComponent(req.url()) + (req.postData() ?? ''))) {
      state.writes.push({ leak: method + ' ' + url.pathname })
      return intercept.abort()
    }
    if (name === 'token') return respond(testSession(person))
    if (name === 'logout') return intercept.fulfill({ status: 204, headers })
    if (method === 'GET' && (procurementTables.includes(name) || name.startsWith('finance_') || name.startsWith('event_budget'))) {
      // The app reads procurement and finances only through their snapshot functions.
      state.directReads.push(id + ' ' + name)
      return respond([])
    }
    if (method === 'GET' && name === 'organization_departments') {
      return respond(state.departments.filter((row) => matches(row, url) && (!isManager(id)
        || state.departmentEvents.some((link) => link.department_id === row.id && state.eventTeam.some((team) => team.user_id === id && team.event_id === link.event_id)))))
    }
    if (method === 'GET' && name === 'organization_department_events') {
      return respond(state.departmentEvents.filter((row) => matches(row, url) && (!isManager(id) || state.eventTeam.some((team) => team.user_id === id && team.event_id === row.event_id))))
    }
    if (method === 'POST' && name === 'get_procurement_snapshot') {
      state.reads.push(id + ' ' + name)
      if (state.slowReads.length) await delay(state.slowReads.shift())
      if (state.unavailable || state.failReads > 0) {
        state.failReads = Math.max(0, state.failReads - 1)
        return intercept.fulfill({ status: 404, headers, json: { code: 'PGRST202', message: 'function unavailable' } })
      }
      return respond(procurementSnapshot(id))
    }
    if (method === 'POST' && name === 'get_finance_snapshot') {
      state.reads.push(id + ' ' + name)
      return respond(financeSnapshot(id))
    }
    if (method === 'POST' && name === 'change_procurement') {
      const body = req.postDataJSON()
      state.writes.push({ actor: id, ...body })
      await delay(60)
      const at = state.faults.findIndex((row) => row.action === body.p_action)
      const fault = at === -1 ? null : state.faults.splice(at, 1)[0].mode
      if (fault === 'drop-request') return intercept.abort('failed')
      const result = changeProcurement(id, body.p_action, body.p_payload)
      if (fault === 'lose-response') return intercept.abort('failed')
      if (result && typeof result === 'object') return intercept.fulfill({ status: result.code === '42501' ? 403 : 400, headers, json: result })
      return respond(result)
    }
    if (method === 'POST') {
      const body = req.postDataJSON() ?? {}
      if (name === 'get_my_organization_access') return respond(id ? [membership(org, 'Procurement Workspace', id, roleOf(id))] : [])
      if (name === 'can_manage_event') return respond(!isManager(id) || state.eventTeam.some((row) => row.user_id === id && row.event_id === body.target_event_id))
      if (name === 'account_is_active') return respond(true)
      if (name === 'organization_member_directory') return respond(body.org_id === org ? [owner, admin, manager].map((user) => ({
        user_id: user, role: roleOf(user), created_at: '2026-01-01', full_name: names[user], job_title: '', company: '', photo_url: '', is_self: user === id,
      })) : [])
      if (name === 'event_activity_counts') return respond([{ registrations: 0, checked_in: 0 }])
      if (name === 'event_attendee_page') return respond([{ total_count: 0, attendees: [] }])
      return respond([])
    }
    if (method === 'GET') {
      const single = (req.headers().accept || '').includes('pgrst.object')
      const rows = name === 'user_accounts' ? [{ user_id: id, account_type: 'organizer', status: 'active' }]
        : name === 'profiles' ? [{ id, full_name: names[id], email: 'fixture@example.test', photo_url: '', job_title: '', company: '' }]
        : name === 'event_team' ? state.eventTeam.filter((row) => matches(row, url))
        : name === 'events' ? state.events.filter((row) => matches(row, url))
        : []
      return respond(single ? rows[0] ?? null : rows)
    }
    state.writes.push({ blocked: method + ' ' + url.pathname })
    return intercept.fulfill({ status: 403, headers, json: { message: 'Writes are blocked in this fixture.' } })
  })
  const page = await context.newPage()
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(base + pathname, { waitUntil: 'domcontentloaded' })
  return { context, page }
}

const main = (page) => page.getByRole('main')
const heading = (page, name) => page.getByRole('heading', { level: 1, name, exact: true })
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const dialog = (page, name) => page.getByRole('dialog', { name, exact: true })
const writesOf = (action) => state.writes.filter((row) => row.p_action === action)
const lastWrite = () => state.writes.filter((row) => row.p_action).at(-1)
const metric = async (page, label) => (await main(page).locator('dl > div').filter({ has: page.getByText(label, { exact: true }) }).first().locator('dd').innerText()).replace(/\s/g, ' ')
const noActor = (payload) => assert.equal(['actorId', 'personId', 'recordedBy', 'requestedBy', 'decidedBy', 'issuedBy'].some((key) => key in payload), false)

async function overflow(page, label) {
  const wide = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)
  assert.equal(wide, false, 'Horizontal overflow on ' + label)
}

async function until(check, what, timeout = 10_000) {
  const end = Date.now() + timeout
  while (!check()) {
    if (Date.now() > end) throw new Error('Timed out waiting until ' + what)
    await delay(20)
  }
}

async function startServer(port, env, { build = false } = {}) {
  const vite = require.resolve('vite/package.json').replace(/package\.json$/, 'bin/vite.js')
  const outDir = build ? fs.mkdtempSync(path.join(os.tmpdir(), 'rally-procurement-build-')) : null
  let log = ''
  if (build) {
    const code = await new Promise((resolve) => {
      const child = spawn(process.execPath, [vite, 'build', '--outDir', outDir, '--emptyOutDir', '--logLevel', 'error'], { env, windowsHide: true })
      child.stdout.on('data', (value) => { log += value })
      child.stderr.on('data', (value) => { log += value })
      child.on('exit', resolve)
    })
    assert.equal(code, 0, 'Production build failed: ' + log)
  }
  const server = spawn(process.execPath, [vite, ...(build ? ['preview', '--outDir', outDir] : []), '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    { env, windowsHide: true })
  server.stdout.on('data', (value) => { log += value })
  server.stderr.on('data', (value) => { log += value })
  const base = 'http://127.0.0.1:' + port
  for (let attempt = 0; ; attempt++) {
    try { if ((await fetch(base)).ok) break } catch { /* starting */ }
    if (attempt > 600) throw new Error('Vite did not start: ' + log)
    await delay(100)
  }
  return { base, outDir, stop: () => server.kill() }
}

const envFor = (procurement) => ({
  ...process.env, VITE_SUPABASE_URL: api, VITE_SUPABASE_ANON_KEY: 'procurement-browser-stub', VITE_RALLY_LIVE_DEPARTMENTS: '1',
  VITE_RALLY_LIVE_FINANCE: '1', VITE_RALLY_LIVE_PROCUREMENT: procurement ? '1' : '0', VITE_RALLY_LIVE_TASKS: '0',
  VITE_RALLY_LIVE_APPROVALS: '0', VITE_RALLY_LIVE_OPERATIONS: '0', VITE_RALLY_DEPARTMENTS_PREVIEW: '0',
})

// ---- owner and administrator flows ----------------------------------------------
async function ownerFlows(base) {
  reset()
  let { context, page } = await open(base, owner, '/organizer/procurement')
  await heading(page, 'Procurement Overview').waitFor()
  await main(page).getByRole('table', { name: 'Open orders' }).waitFor()
  assert.equal(await metric(page, 'Active suppliers'), '3')
  assert.equal(await metric(page, 'Pending requests'), '3')
  assert.equal(await metric(page, 'Open purchase orders'), '1')
  assert.equal(await metric(page, 'Outstanding supplier payments'), 'GHS 10,000.00')
  for (const name of ['Procurement Overview', 'Vendor Directory', 'Procurement Requests', 'Quotations', 'Purchase Orders', 'Delivery Tracking', 'Vendor Payments']) {
    await page.getByRole('navigation', { name: 'Procurement sections' }).getByRole('link', { name, exact: true }).waitFor()
  }
  await page.getByRole('link', { name: 'Procurement', exact: true }).first().waitFor()
  assert.equal(await main(page).getByText(/Demo (manager|staff)/).count(), 0, 'no sample identity selector')
  assert.ok(state.reads.includes(owner + ' get_procurement_snapshot'))
  await overflow(page, 'procurement overview')
  done('owner overview: live totals, seven sections, navigation and no sample identity')

  // Suppliers: validation sends nothing; a creation sends its own id and no actor.
  await page.getByRole('navigation', { name: 'Procurement sections' }).getByRole('link', { name: 'Vendor Directory', exact: true }).click()
  await heading(page, 'Vendor Directory').waitFor()
  assert.equal(await main(page).getByRole('link', { name: 'Old Haulage', exact: true }).count(), 0, 'inactive suppliers are hidden by default')
  await main(page).getByLabel('Show 1 inactive supplier').check()
  await main(page).getByRole('link', { name: 'Old Haulage', exact: true }).waitFor()
  await button(main(page), 'Add supplier').click()
  let sheet = dialog(page, 'Add supplier')
  let before = state.writes.length
  await button(sheet, 'Save supplier').click()
  await sheet.getByRole('alert').filter({ hasText: 'Enter a supplier name, location and contact name.' }).waitFor()
  await sheet.getByLabel('Supplier name').fill('  Kumasi Haulage ')
  await sheet.getByLabel('Service category').selectOption('Logistics')
  await sheet.getByLabel('Location').fill('Kumasi')
  await sheet.getByLabel('Contact name').fill('Yaw Boateng')
  await sheet.getByLabel('Email (optional)').fill('not-an-email')
  await button(sheet, 'Save supplier').click()
  await sheet.getByRole('alert').filter({ hasText: 'Enter a valid email address.' }).waitFor()
  assert.equal(state.writes.length, before)
  await sheet.getByLabel('Email (optional)').fill('desk@kumasi.example.test')
  await button(sheet, 'Save supplier').click()
  await sheet.waitFor({ state: 'detached' })
  const created = lastWrite()
  assert.equal(created.p_action, 'supplier')
  assert.match(created.p_payload.id, /^[0-9a-f-]{36}$/)
  assert.deepEqual({ ...created.p_payload, id: '' }, { id: '', name: 'Kumasi Haulage', category: 'Logistics', location: 'Kumasi',
    contactName: 'Yaw Boateng', email: 'desk@kumasi.example.test', phone: '' })
  noActor(created.p_payload)
  await main(page).getByRole('link', { name: 'Kumasi Haulage', exact: true }).click()
  await button(main(page), 'Deactivate supplier').click()
  sheet = dialog(page, 'Deactivate supplier')
  before = state.writes.length
  await button(sheet, 'Deactivate supplier').click()
  await sheet.getByRole('alert').filter({ hasText: 'Enter the reason for deactivating this supplier.' }).waitFor()
  assert.equal(state.writes.length, before)
  await sheet.getByLabel('Reason').fill('Failed the vehicle inspection')
  await button(sheet, 'Deactivate supplier').click()
  await sheet.waitFor({ state: 'detached' })
  assert.deepEqual(lastWrite().p_payload, { id: created.p_payload.id, version: 1, active: false, reason: 'Failed the vehicle inspection' })
  await main(page).getByText('Deactivated by Ama Owner on ' + today + ': Failed the vehicle inspection').waitFor()
  await main(page).getByRole('table', { name: 'Supplier history' }).getByText('Deactivated', { exact: true }).waitFor()
  await button(main(page), 'Reactivate supplier').waitFor()
  done('suppliers: validation before saving, idempotent creation id, deactivation with a reason and kept history')

  // Quotations: comparison, recording, then selection.
  await page.goto(base + '/organizer/procurement/quotes?request=' + stalls, { waitUntil: 'domcontentloaded' })
  await heading(page, 'Quotations').waitFor()
  const comparison = main(page).getByRole('table', { name: 'Supplier quotation comparison' })
  await comparison.waitFor()
  const rows = comparison.locator('tbody tr')
  assert.equal(await rows.count(), 2)
  // Amounts are formatted with a non-breaking space after the currency code.
  assert.match(await rows.nth(0).innerText(), /Tema Route Logistics[\s\S]*GHS\s6,000.00[\s\S]*Lowest/)
  assert.match(await rows.nth(1).innerText(), /Accra Movers[\s\S]*GHS\s7,200.00[\s\S]*\+GHS\s400.00[\s\S]*Earliest/)
  await button(main(page), 'Record quotation').click()
  sheet = dialog(page, 'Record quotation')
  const options = await sheet.getByLabel('Supplier').locator('option').allInnerTexts()
  assert.deepEqual(options, ['Select supplier', 'Tema Route Logistics', 'Accra Movers'], 'only active suppliers in the service category')
  await sheet.getByLabel('Supplier').selectOption(movers)
  await sheet.getByLabel('Quoted total (GHS)').fill('0')
  await sheet.getByLabel('Quoted delivery date').fill('2099-02-12')
  await sheet.getByLabel('Payment terms').fill('Half on order, half on delivery.')
  before = state.writes.length
  await button(sheet, 'Save quotation').click()
  await sheet.getByRole('alert').filter({ hasText: 'positive GHS total' }).waitFor()
  assert.equal(state.writes.length, before)
  await sheet.getByLabel('Quoted total (GHS)').fill('6,500.50')
  await button(sheet, 'Save quotation').click()
  await sheet.waitFor({ state: 'detached' })
  const recordedQuote = lastWrite().p_payload
  assert.deepEqual({ ...recordedQuote, id: '' }, { id: '', requestId: stalls, supplierId: movers, quantity: 12, total: 650_050,
    deliveryDate: '2099-02-12', terms: 'Half on order, half on delivery.' })
  assert.equal(await rows.count(), 3)
  await button(main(page), 'Select quotation from Tema Route Logistics').click()
  await until(() => writesOf('select-quote').length === 1, 'the selection is sent')
  assert.deepEqual(writesOf('select-quote')[0].p_payload, { id: stalls, version: 2, quoteId: quoteTema })
  await comparison.getByText('Selected', { exact: true }).waitFor()
  done('quotations compare cheapest first, record only from active suppliers in the category, and select one')

  // Review: an approval names the selected quotation; an owner cannot review their own request.
  await page.goto(base + '/organizer/procurement/requests?request=' + lunch, { waitUntil: 'domcontentloaded' })
  await main(page).getByText('You submitted this request, so another owner or administrator must review it.').waitFor()
  assert.equal(await button(main(page), 'Approve purchase').count(), 0)
  await page.goto(base + '/organizer/procurement/requests?request=' + stalls, { waitUntil: 'domcontentloaded' })
  await main(page).getByText('Approving authorizes exactly the selected quotation: Tema Route Logistics, 12 units for GHS 6,000.00.', { exact: false }).waitFor()
  before = state.writes.length
  await button(main(page), 'Approve purchase').click()
  await main(page).getByRole('alert').filter({ hasText: 'Enter a review comment.' }).waitFor()
  assert.equal(state.writes.length, before)
  await main(page).getByLabel('Review comment').fill('Cheapest compliant quotation.')
  await button(main(page), 'Approve purchase').click()
  await main(page).getByText('Approved · awaiting order').waitFor()
  assert.deepEqual(lastWrite().p_payload, { id: stalls, version: 3, comment: 'Cheapest compliant quotation.', quoteId: quoteTema })
  done('approval sends the request version, the selected quotation and the comment; self-review is not offered')

  // Issuing the order from the approval: one id kept for retries, then a Finance commitment.
  await button(main(page), 'Issue purchase order').click()
  sheet = dialog(page, 'Issue purchase order')
  await sheet.getByText('outstanding commitment in Finance', { exact: false }).waitFor()
  await button(sheet, 'Issue purchase order').click()
  await sheet.waitFor({ state: 'detached' })
  const issued = lastWrite().p_payload
  assert.deepEqual({ ...issued, id: '' }, { id: '', requestId: stalls, decisionId: state.decisions[0].id })
  await main(page).getByRole('link', { name: 'View PO-0002', exact: true }).waitFor()
  await page.goto(base + '/organizer/finance', { waitUntil: 'domcontentloaded' })
  await heading(page, 'Financial Overview').waitFor()
  await main(page).getByText('unpaid balance of open purchase orders', { exact: false }).waitFor()
  assert.equal(await metric(page, 'Outstanding commitments'), 'GHS 16,000.00')
  assert.equal(await metric(page, 'Actual expenses'), 'GHS 0.00')
  done('an issued purchase order becomes a Finance commitment; requests and quotations never were')

  // Deliveries and payments on PO-0001, including a deposit before delivery.
  await page.goto(base + '/organizer/procurement/deliveries?order=' + risersOrder, { waitUntil: 'domcontentloaded' })
  await main(page).getByRole('heading', { name: 'PO-0001 · Stage risers' }).waitFor()
  await button(main(page), 'Record delivery').click()
  sheet = dialog(page, 'Record delivery')
  assert.equal(await sheet.getByLabel('Quantity delivered').inputValue(), '10')
  assert.equal(await sheet.getByLabel('Delivery date').getAttribute('max'), today)
  await sheet.getByLabel('Quantity delivered').fill('11')
  before = state.writes.length
  await button(sheet, 'Record delivery').click()
  await sheet.getByRole('alert').filter({ hasText: 'Enter a whole quantity up to the 10 units still due.' }).waitFor()
  assert.equal(state.writes.length, before)
  await sheet.getByLabel('Quantity delivered').fill('4')
  await sheet.getByLabel('Delivery notes (optional)').fill('First batch')
  await button(sheet, 'Record delivery').click()
  await sheet.waitFor({ state: 'detached' })
  assert.deepEqual({ ...lastWrite().p_payload, id: '' }, { id: '', orderId: risersOrder, quantity: 4, date: today, note: 'First batch' })
  await main(page).getByText('4 of 10 units').waitFor()
  await page.goto(base + '/organizer/procurement/payments?order=' + risersOrder, { waitUntil: 'domcontentloaded' })
  await button(main(page), 'Record supplier payment').click()
  sheet = dialog(page, 'Record supplier payment')
  await sheet.getByLabel('Payment amount (GHS)').fill('10,000.01')
  before = state.writes.length
  await button(sheet, 'Record supplier payment').click()
  await sheet.getByRole('alert').filter({ hasText: 'up to the outstanding balance of GHS 10,000.00' }).waitFor()
  assert.equal(state.writes.length, before)
  await sheet.getByLabel('Payment amount (GHS)').fill('3000')
  await sheet.getByLabel('Payment reference (optional)').fill('MoMo 4411')
  await button(sheet, 'Record supplier payment').click()
  await sheet.waitFor({ state: 'detached' })
  const deposit = lastWrite().p_payload
  assert.deepEqual({ ...deposit, id: '' }, { id: '', orderId: risersOrder, amount: 300_000, date: today, reference: 'MoMo 4411' })
  noActor(deposit)
  await main(page).getByRole('table', { name: 'Payment history' }).getByText('MoMo 4411').waitFor()
  done('partial delivery and a deposit before delivery; overdelivery and overpayment are refused before sending')

  // Finance shows the payment as an actual expense it cannot correct or void itself.
  await page.goto(base + '/organizer/finance/expenses', { waitUntil: 'domcontentloaded' })
  const expenses = main(page).getByRole('table', { name: 'Recorded expenses' })
  await expenses.getByText('PO-0001 · Stage risers').waitFor()
  await expenses.getByText('Supplier payment', { exact: true }).waitFor()
  assert.equal(await main(page).getByRole('button', { name: 'Correct expense PO-0001 · Stage risers', exact: true }).count(), 0)
  assert.equal(await main(page).getByRole('button', { name: 'Void expense PO-0001 · Stage risers', exact: true }).count(), 0)
  const link = main(page).getByRole('link', { name: 'View supplier payments for PO-0001', exact: true })
  assert.equal(await link.getAttribute('href'), '/organizer/procurement/payments?event=' + summit + '&order=' + risersOrder)
  await main(page).getByLabel('Expense source filter').selectOption('purchase_order')
  assert.equal(await expenses.locator('tbody tr').count(), 1)
  await page.goto(base + '/organizer/finance', { waitUntil: 'domcontentloaded' })
  await heading(page, 'Financial Overview').waitFor()
  assert.equal(await metric(page, 'Actual expenses'), 'GHS 3,000.00')
  assert.equal(await metric(page, 'Outstanding commitments'), 'GHS 13,000.00')
  done('each supplier payment is one Finance expense, moved from commitment to actual, changed only in Procurement')

  // Voiding the payment reverses its expense; cancelling an order keeps history.
  await page.goto(base + '/organizer/procurement/payments?order=' + risersOrder, { waitUntil: 'domcontentloaded' })
  await button(main(page), 'Void payment of GHS 3,000.00 on ' + today).click()
  sheet = dialog(page, 'Void supplier payment')
  await sheet.getByText('Voiding also voids its Finance expense in the same change', { exact: false }).waitFor()
  before = state.writes.length
  await button(sheet, 'Void payment').click()
  await sheet.getByRole('alert').filter({ hasText: 'Enter the reason.' }).waitFor()
  assert.equal(state.writes.length, before)
  await sheet.getByLabel('Reason').fill('Recorded against the wrong order.')
  await button(sheet, 'Void payment').click()
  await sheet.waitFor({ state: 'detached' })
  assert.deepEqual(lastWrite().p_payload, { id: deposit.id, reason: 'Recorded against the wrong order.' })
  await main(page).getByRole('table', { name: 'Payment history' }).getByText('Voided', { exact: true }).waitFor()
  assert.equal(state.finance_expenses[0].voided_at !== null, true)
  // An order with a recorded delivery offers no cancellation and says why.
  await main(page).getByText('Deliveries are recorded against this order, so it cannot be cancelled', { exact: false }).waitFor()
  assert.equal(await button(main(page), 'Cancel purchase order').count(), 0)
  const second =state.orders.find((row) => row.number === 'PO-0002')
  await page.goto(base + '/organizer/procurement/orders?order=' + second.id, { waitUntil: 'domcontentloaded' })
  await button(main(page), 'Cancel purchase order').click()
  sheet = dialog(page, 'Cancel purchase order')
  await sheet.getByText('ends the order’s outstanding commitment of GHS 6,000.00', { exact: false }).waitFor()
  await sheet.getByLabel('Reason').fill('Event scaled down.')
  await button(sheet, 'Cancel purchase order').click()
  await sheet.waitFor({ state: 'detached' })
  assert.deepEqual(lastWrite().p_payload, { id: second.id, version: 1, reason: 'Event scaled down.' })
  await main(page).getByText('Cancelled by Ama Owner: Event scaled down.', { exact: false }).waitFor()
  assert.equal(await button(main(page), 'Record supplier payment').count(), 0)
  done('voiding a payment and cancelling an order need reasons and keep their history; an order with a delivery cannot be cancelled')

  // Archived events are read-only; real event pages carry a live Procurement tab.
  await page.goto(base + '/organizer/procurement/requests?request=' + archivedRequest, { waitUntil: 'domcontentloaded' })
  await main(page).getByText('This event is archived. Its procurement is read-only.').waitFor()
  assert.equal(await button(main(page), 'Correct request').count(), 0)
  assert.equal(await button(main(page), 'Approve purchase').count(), 0)
  await page.goto(base + '/organizer/events/' + summit + '?tab=procurement', { waitUntil: 'domcontentloaded' })
  const panel = main(page).getByRole('region', { name: 'Event procurement' })
  await panel.getByRole('table', { name: 'Open orders' }).waitFor()
  await panel.getByRole('link', { name: 'Vendor payments', exact: true }).waitFor()
  await context.close()
  ;({ context, page } = await open(base, owner, '/organizer/procurement', { width: 390, height: 844 }))
  await heading(page, 'Procurement Overview').waitFor()
  await main(page).getByRole('table', { name: 'Open orders' }).waitFor()
  await overflow(page, 'procurement overview on a phone')
  await context.close()
  done('archived events are read-only; the event Procurement tab shows live records; the phone layout fits')
}

// ---- event manager flows ------------------------------------------------------------
async function managerFlows(base) {
  reset()
  const { context, page } = await open(base, manager, '/organizer/procurement')
  await heading(page, 'Procurement Overview').waitFor()
  const mine = main(page).getByRole('table', { name: 'My procurement requests' })
  await mine.waitFor()
  await mine.getByText('Transport vendor stalls').waitFor()
  assert.equal(await mine.getByText('Lunch for volunteers').count(), 0, 'only their own requests')
  assert.equal(await main(page).getByText('Tema Route Logistics').count(), 0, 'no supplier or pricing records')
  for (const section of ['vendors', 'quotes', 'orders', 'payments']) {
    await page.goto(base + '/organizer/procurement/' + section, { waitUntil: 'domcontentloaded' })
    await main(page).getByText('available to organization owners and administrators', { exact: false }).waitFor()
  }
  await page.goto(base + '/organizer/procurement/requests', { waitUntil: 'domcontentloaded' })
  await button(main(page), 'Create procurement request').click()
  const sheet = dialog(page, 'Create procurement request')
  assert.deepEqual(await sheet.getByLabel('Event').locator('option').allInnerTexts(), ['Select event', 'Accra Summit'])
  await sheet.getByLabel('Event').selectOption(summit)
  assert.deepEqual(await sheet.getByLabel('Department').locator('option').allInnerTexts(), ['Select department', 'Venue Operations'])
  await sheet.getByLabel('Request title').fill('Generator hire')
  await sheet.getByLabel('Department').selectOption(venue)
  await sheet.getByLabel('Service category').selectOption('Audiovisual')
  await sheet.getByLabel('Quantity').fill('2.5')
  await sheet.getByLabel('Estimated total (GHS)').fill('4,800')
  await sheet.getByLabel('Required by').fill('2099-02-25')
  const before = state.writes.length
  await button(sheet, 'Submit procurement request').click()
  await sheet.getByRole('alert').filter({ hasText: 'whole quantity' }).waitFor()
  assert.equal(state.writes.length, before)
  await sheet.getByLabel('Quantity').fill('2')
  await button(sheet, 'Submit procurement request').click()
  await sheet.waitFor({ state: 'detached' })
  const submitted = lastWrite()
  assert.equal(submitted.actor, manager)
  assert.deepEqual({ ...submitted.p_payload, id: '' }, { id: '', eventId: summit, category: 'Audiovisual', title: 'Generator hire',
    departmentId: venue, quantity: 2, estimatedCost: 480_000, requiredDate: '2099-02-25', instructions: '' })
  noActor(submitted.p_payload)
  await main(page).getByRole('link', { name: 'Generator hire', exact: true }).click()
  await main(page).getByText('Pending approval').waitFor()
  assert.equal(await main(page).getByRole('heading', { name: 'Selected quotation' }).count(), 0)
  assert.equal(await button(main(page), 'Approve purchase').count(), 0)
  await main(page).getByRole('table', { name: 'Request history' }).getByText('Submitted').waitFor()
  assert.ok(state.reads.filter((row) => row.startsWith(manager)).every((row) => row.endsWith('get_procurement_snapshot')))
  await context.close()
  done('event managers submit for their events and linked departments, and see only their own requests without pricing')
}

// ---- retries, lost responses and the write lock ------------------------------------
async function retryFlows(base) {
  reset()
  const { context, page } = await open(base, owner, '/organizer/procurement/payments?order=' + risersOrder)
  await button(main(page), 'Record supplier payment').click()
  let sheet = dialog(page, 'Record supplier payment')
  // The payment commits but its response is lost; the confirming read is slow. The form
  // stays pending (and the write lock held) until the reload confirms it.
  state.faults.push({ action: 'payment', mode: 'lose-response' })
  state.slowReads.push(800)
  await sheet.getByLabel('Payment amount (GHS)').fill('2500')
  await button(sheet, 'Record supplier payment').click()
  await until(() => writesOf('payment').length === 1, 'the payment is sent')
  await button(sheet, 'Saving…').waitFor()
  assert.equal(await button(sheet, 'Saving…').isDisabled(), true)
  await sheet.waitFor({ state: 'detached' })
  const lost = writesOf('payment')[0].p_payload
  assert.equal(writesOf('payment').length, 1, 'confirmed from the reloaded records without a resend')
  assert.deepEqual(state.payments.map((row) => [row.id, row.amount]), [[lost.id, 250_000]])
  assert.equal(state.finance_expenses.filter((row) => row.supplier_payment_id === lost.id).length, 1)
  done('a lost payment response is confirmed from the reloaded records, holding the write lock until then')

  // The response is lost and the reload fails: a resend with the same id is replayed, never doubled.
  await button(main(page), 'Record supplier payment').click()
  sheet = dialog(page, 'Record supplier payment')
  state.faults.push({ action: 'payment', mode: 'lose-response' })
  state.failReads = 1
  await sheet.getByLabel('Payment amount (GHS)').fill('1000')
  await button(sheet, 'Record supplier payment').click()
  await sheet.getByRole('alert').filter({ hasText: 'the latest records could not be loaded' }).waitFor()
  await button(sheet, 'Record supplier payment').click()
  await sheet.waitFor({ state: 'detached' })
  const [firstTry, retry] = writesOf('payment').slice(-2).map((row) => row.p_payload)
  assert.deepEqual(retry, firstTry)
  assert.equal(state.payments.filter((row) => row.id === firstTry.id).length, 1)
  assert.equal(state.finance_expenses.filter((row) => row.supplier_payment_id === firstTry.id).length, 1)
  done('a retry after an unknown outcome reuses the id and records one payment and one expense')

  // Changed details under an id that is already saved are never confirmed.
  await button(main(page), 'Record supplier payment').click()
  sheet = dialog(page, 'Record supplier payment')
  state.faults.push({ action: 'payment', mode: 'lose-response' })
  state.failReads = 1
  await sheet.getByLabel('Payment amount (GHS)').fill('300')
  await button(sheet, 'Record supplier payment').click()
  await sheet.getByRole('alert').filter({ hasText: 'the latest records could not be loaded' }).waitFor()
  const saved = writesOf('payment').at(-1).p_payload
  await sheet.getByLabel('Payment amount (GHS)').fill('450')
  state.faults.push({ action: 'payment', mode: 'drop-request' })
  state.slowReads.push(800)
  await button(sheet, 'Record supplier payment').click()
  await sheet.getByRole('alert').filter({ hasText: 'already saved from this form with different details' }).waitFor()
  const changed = writesOf('payment').at(-1).p_payload
  assert.equal(changed.id, saved.id)
  assert.notEqual(changed.amount, saved.amount)
  assert.equal(await sheet.isVisible(), true, 'the form stays open: these details were not saved')
  assert.deepEqual(state.payments.filter((row) => row.id === saved.id).map((row) => row.amount), [30_000])
  done('reconciliation never confirms different details because the payment id already exists')
  await context.close()
}

// ---- failure, permission and empty states; sample isolation -------------------------
async function failureStates(base) {
  reset()
  state.unavailable = true
  let { context, page } = await open(base, owner, '/organizer/procurement')
  await main(page).getByRole('alert').getByText('Could not load procurement records.', { exact: false }).waitFor()
  state.unavailable = false
  await button(main(page), 'Retry').click()
  await main(page).getByRole('table', { name: 'Open orders' }).waitFor()
  state.deny = true
  await page.goto(base + '/organizer/procurement/requests?request=' + stalls, { waitUntil: 'domcontentloaded' })
  await button(main(page), 'Cancel request').click()
  const sheet = dialog(page, 'Cancel procurement request')
  await sheet.getByLabel('Reason').fill('No longer needed')
  await button(sheet, 'Cancel request').click()
  await sheet.getByRole('alert').filter({ hasText: 'You do not have permission for this procurement operation.' }).waitFor()
  await context.close()
  done('load failure offers Retry; a refused write shows a permission message')

  reset()
  for (const table of ['suppliers', 'requests', 'quotes', 'decisions', 'orders', 'deliveries', 'payments', 'activity']) state[table] = []
  ;({ context, page } = await open(base, owner, '/organizer/procurement/vendors'))
  await main(page).getByText('No suppliers yet.', { exact: false }).waitFor()
  await page.goto(base + '/organizer/procurement/requests', { waitUntil: 'domcontentloaded' })
  await main(page).getByText('No procurement requests yet.').waitFor()
  await page.goto(base + '/organizer/procurement/orders', { waitUntil: 'domcontentloaded' })
  await main(page).getByText('No purchase orders yet.', { exact: false }).waitFor()
  await page.goto(base + '/organizer/procurement', { waitUntil: 'domcontentloaded' })
  await main(page).getByText('No history yet.').waitFor()
  await context.close()
  done('empty suppliers, requests, orders and history show empty states')

  reset()
  ;({ context, page } = await open(base, owner, '/organizer/sample-procurement'))
  await main(page).getByText(/Demo (manager|staff)/).first().waitFor()
  assert.equal(state.reads.length, 0, 'sample Procurement reads no live records')
  await page.goto(base + '/organizer/events/' + summit, { waitUntil: 'domcontentloaded' })
  const sampleNav = main(page).getByRole('navigation', { name: 'Sample event features' })
  await sampleNav.waitFor()
  assert.equal(await sampleNav.getByRole('button', { name: 'Procurement', exact: true }).count(), 0)
  assert.deepEqual(state.writes.filter((row) => row.leak), [])
  await context.close()
  done('sample Procurement stays on its own route; real events show only the live Procurement tab')
}

async function productionChecks() {
  for (const procurement of [true, false]) {
    const server = await startServer(procurement ? 5272 : 5273, envFor(procurement), { build: true })
    try {
      reset()
      const { context, page } = await open(server.base, owner, '/organizer/procurement')
      if (procurement) {
        await heading(page, 'Procurement Overview').waitFor()
        await page.getByRole('link', { name: 'Procurement', exact: true }).first().waitFor()
        await main(page).getByRole('table', { name: 'Open orders' }).waitFor()
        assert.ok(state.reads.includes(owner + ' get_procurement_snapshot'))
        assert.deepEqual(state.directReads, [])
        done('production build with VITE_RALLY_LIVE_PROCUREMENT=1 serves live Procurement')
      } else {
        await page.waitForURL(server.base + '/organizer')
        assert.equal(await page.getByRole('link', { name: 'Procurement', exact: true }).count(), 0)
        await page.getByRole('link', { name: 'Finance', exact: true }).first().waitFor()
        await page.goto(server.base + '/organizer/events/' + summit + '?tab=procurement', { waitUntil: 'domcontentloaded' })
        await heading(page, 'Accra Summit').waitFor()
        assert.equal(await main(page).getByRole('button', { name: 'Procurement', exact: true }).count(), 0)
        assert.equal(state.reads.filter((row) => row.endsWith('get_procurement_snapshot')).length, 0)
        const assets = fs.readdirSync(path.join(server.outDir, 'assets')).map((file) => fs.readFileSync(path.join(server.outDir, 'assets', file), 'utf8')).join('\n')
        assert.equal(assets.includes('change_procurement'), false)
        assert.equal(assets.includes('get_procurement_snapshot'), false)
        done('production build with the flag off has no Procurement route, link, tab, reads or RPC')
      }
      await context.close()
    } finally {
      server.stop()
      fs.rmSync(server.outDir, { recursive: true, force: true })
    }
  }
}

async function run() {
  browser = await launchBrowser()
  if (mode === '--production') {
    await productionChecks()
  } else {
    const server = await startServer(5271, envFor(true))
    try {
      await ownerFlows(server.base)
      await managerFlows(server.base)
      await retryFlows(server.base)
      await failureStates(server.base)
    } finally {
      server.stop()
    }
  }
  assert.deepEqual(errors, [])
  assert.deepEqual(state.writes.filter((row) => row.leak || row.blocked), [])
  assert.deepEqual(state.directReads, [], 'procurement and finances are read through their snapshot functions only')
  done('no page errors, sample data leaks, direct table reads or unexpected writes')
  console.log('TOTAL', checks.length, 'PASS')
}

run().catch((error) => {
  console.error(error)
  process.exitCode = 1
}).finally(async () => {
  await browser?.close().catch(() => {})
})
