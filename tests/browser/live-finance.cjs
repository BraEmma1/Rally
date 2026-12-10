// B06 live Finance against a stubbed API (no real project is contacted).
//
//   node tests/browser/live-finance.cjs              dev server, VITE_RALLY_LIVE_FINANCE=1
//   node tests/browser/live-finance.cjs --production  production builds with the flag on and off
//
// The stub answers PostgREST and change_event_finance at the contract level and
// emulates the read policies (owners and admins read finances; an event manager
// reads only their own requests). It proves the screens send the right requests
// and show the right states. The authorization itself is proven by the SQL suites.
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { randomUUID } = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { launchBrowser } = require('./launch.cjs')

const mode = process.argv[2] || '--live'
assert.ok(['--live', '--production'].includes(mode), 'Unknown live finance mode')
const api = 'http://localhost:54321'
const owner = 'f0600000-0000-4000-8000-000000000001'
const admin = 'f0600000-0000-4000-8000-000000000002'
const manager = 'f0600000-0000-4000-8000-000000000003'
const org = 'f0600000-0000-4000-8000-000000000010'
const summit = 'f0600000-0000-4000-8000-000000000020'
const forum = 'f0600000-0000-4000-8000-000000000021'
const archivedEvent = 'f0600000-0000-4000-8000-000000000022'
const venue = 'f0600000-0000-4000-8000-000000000030'
const production = 'f0600000-0000-4000-8000-000000000031'
const names = { [owner]: 'Ama Owner', [admin]: 'Kofi Admin', [manager]: 'Esi Manager' }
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
    event_budgets: [{ organization_id: org, event_id: summit, total_amount: 10_000_000, version: 1, updated_by: owner, updated_at: '2026-12-01T10:00:00Z' },
      { organization_id: org, event_id: archivedEvent, total_amount: 500_000, version: 1, updated_by: owner, updated_at: '2026-10-01T10:00:00Z' }],
    event_budget_allocations: [
      { organization_id: org, event_id: summit, department_id: venue, category: 'Venue', amount: 5_000_000 },
      { organization_id: org, event_id: summit, department_id: production, category: 'Production', amount: 1_000_000 },
    ],
    finance_expenses: [
      expense({ id: randomUUID(), event_id: summit, department_id: venue, category: 'Venue', description: 'Venue deposit', amount: 3_000_000 }),
      expense({ id: randomUUID(), event_id: summit, department_id: null, category: 'Travel', description: 'Speaker flights', amount: 400_000 }),
    ],
    finance_expense_requests: [
      request({ id: 'f0600000-0000-4000-8000-000000000040', requested_by: manager, description: 'Stage sound', amount: 1_200_000, category: 'Production', department_id: venue }),
      request({ id: 'f0600000-0000-4000-8000-000000000041', requested_by: owner, description: 'Owner reception', amount: 300_000, category: 'Hospitality' }),
      request({ id: 'f0600000-0000-4000-8000-000000000042', requested_by: admin, description: 'Admin signage', amount: 50_000, category: 'Marketing' }),
    ],
    finance_revenue: [revenue({ id: randomUUID(), description: 'Headline sponsorship', amount: 6_000_000, status: 'Expected' })],
    finance_activity: [],
    writes: [],
    reads: [],
    directReads: [],
    // Network faults for the next write of an action: 'drop-request' (never reaches the
    // database) or 'lose-response' (commits, then the connection fails).
    faults: [],
    failReads: 0,
    // Delays (ms) for the next snapshot reads, one per read: a slow confirming read.
    slowReads: [],
    unavailable: false,
    deny: false,
  }
}
function expense(row) {
  return { organization_id: org, paid_on: '2026-12-01', source: 'direct', request_id: null, recorded_by: owner, version: 1,
    voided_at: null, voided_by: null, void_reason: null, ...row }
}
function request(row) {
  return { organization_id: org, event_id: summit, department_id: null, status: 'Pending', requested_at: '2026-12-02T09:00:00Z',
    reviewed_by: null, reviewed_at: null, review_comment: null, ...row }
}
function revenue(row) {
  return { organization_id: org, event_id: summit, department_id: null, source: 'Sponsorship', expected_on: '2099-02-01',
    received_on: null, received_by: null, recorded_by: owner, version: 1, voided_at: null, voided_by: null, void_reason: null, ...row }
}
const financeTables = ['event_budgets', 'event_budget_allocations', 'finance_expenses', 'finance_expense_requests', 'finance_revenue', 'finance_activity']
const isManager = (id) => id === manager

// PostgREST eq. and in.() filters; select, order, range and limit are ignored.
const matches = (row, url) => [...url.searchParams].every(([key, value]) => {
  if (value.startsWith('eq.')) return String(row[key]) === value.slice(3)
  if (value.startsWith('in.(')) return value.slice(4, -1).split(',').map((item) => item.replace(/^"|"$/g, '')).includes(String(row[key]))
  return true
})

// get_finance_snapshot: everything in one answer, with the same visibility as the
// read policies (an event manager receives only their own requests and their history).
function snapshotFor(id, orgId) {
  const visible = (table) => state[table].filter((row) => row.organization_id === orgId)
  if (isManager(id)) {
    const requests = visible('finance_expense_requests').filter((row) => row.requested_by === id)
    return { budgets: [], allocations: [], expenses: [], revenue: [], requests,
      activity: visible('finance_activity').filter((row) => row.entity === 'request' && requests.some((item) => item.id === row.entity_id)) }
  }
  return { budgets: visible('event_budgets'), allocations: visible('event_budget_allocations'), expenses: visible('finance_expenses'),
    requests: visible('finance_expense_requests'), revenue: visible('finance_revenue'), activity: visible('finance_activity').slice(0, 200) }
}

function audit(actor, entity, entityId, eventId, action, reason = null, after = null) {
  state.finance_activity.unshift({ id: randomUUID(), organization_id: org, event_id: eventId, entity, entity_id: entityId, action,
    actor_id: actor, reason, created_at: new Date().toISOString(), before: null, after })
}

// The details change_event_finance records in a creation's history entry.
function creationDetails(actor, action, p) {
  const base = { event_id: p.eventId, department_id: p.departmentId ?? null, description: p.description, amount: p.amount }
  if (action === 'request') return { ...base, category: p.category, requested_by: actor }
  if (action === 'expense') return { ...base, category: p.category, paid_on: p.date, source: 'direct', recorded_by: actor }
  return { ...base, source: p.source, status: p.status, expected_on: p.date, received_on: p.status === 'Received' ? p.date : null, recorded_by: actor }
}

// Contract-level emulation of change_event_finance.
function changeFinance(actor, action, p) {
  const fail = (code, message) => ({ code, message })
  if (state.deny) return fail('42501', 'Finance access denied.')
  const managerAction = action === 'request'
  if (isManager(actor) && !managerAction) return fail('42501', 'Finance access denied.')
  const eventOf = (id) => state.events.find((row) => row.id === id)
  if (['expense', 'request', 'revenue'].includes(action)) {
    // As in the database: the same person resending the same creation gets the original
    // back (its creation history entry holds these details); any other reuse is refused.
    const saved = [...state.finance_expenses, ...state.finance_expense_requests, ...state.finance_revenue].find((row) => row.id === p.id)
    if (saved) {
      const details = creationDetails(actor, action, p)
      const same = state.finance_activity.some((row) => row.entity_id === p.id && ['created', 'submitted'].includes(row.action)
        && row.actor_id === actor && Object.entries(details).every(([key, value]) => row.after?.[key] === value))
      return same ? p.id : fail('55000', 'This record was already saved with different details. Refresh to see it.')
    }
  }
  if (action === 'budget') {
    const current = state.event_budgets.find((row) => row.event_id === p.eventId)
    if ((current?.version ?? 0) !== p.version) return fail('55000', 'This budget changed since you opened it. Refresh and try again.')
    if (current) Object.assign(current, { total_amount: p.total, version: current.version + 1, updated_by: actor })
    else state.event_budgets.push({ organization_id: org, event_id: p.eventId, total_amount: p.total, version: 1, updated_by: actor, updated_at: new Date().toISOString() })
    state.event_budget_allocations = state.event_budget_allocations.filter((row) => row.event_id !== p.eventId)
    for (const row of p.allocations) state.event_budget_allocations.push({ organization_id: org, event_id: p.eventId, department_id: row.departmentId, category: row.category, amount: row.amount })
    audit(actor, 'budget', p.eventId, p.eventId, current ? 'updated' : 'created', p.reason || null)
    return p.eventId
  }
  if (action === 'expense') {
    state.finance_expenses.unshift(expense({ id: p.id, event_id: p.eventId, department_id: p.departmentId, category: p.category,
      description: p.description, amount: p.amount, paid_on: p.date, recorded_by: actor }))
    audit(actor, 'expense', p.id, p.eventId, 'created', null, creationDetails(actor, action, p))
    return p.id
  }
  if (action === 'request') {
    if (isManager(actor) && !state.eventTeam.some((row) => row.user_id === actor && row.event_id === p.eventId)) return fail('42501', 'Finance access denied.')
    state.finance_expense_requests.unshift(request({ id: p.id, event_id: p.eventId, department_id: p.departmentId, category: p.category,
      description: p.description, amount: p.amount, requested_by: actor, requested_at: new Date().toISOString() }))
    audit(actor, 'request', p.id, p.eventId, 'submitted', null, creationDetails(actor, action, p))
    return p.id
  }
  if (['approve', 'reject', 'settle'].includes(action)) {
    const row = state.finance_expense_requests.find((item) => item.id === p.id)
    if (action === 'settle') {
      if (row.status !== 'Approved') return fail('55000', 'This request is already settled.')
      const id = randomUUID()
      state.finance_expenses.unshift(expense({ id, event_id: row.event_id, department_id: row.department_id, category: row.category,
        description: row.description, amount: row.amount, paid_on: p.date, source: 'request', request_id: row.id, recorded_by: actor }))
      row.status = 'Settled'
      audit(actor, 'request', row.id, row.event_id, 'settled', null, { description: row.description })
      return id
    }
    if (row.status !== 'Pending') return fail('55000', 'This request is no longer pending.')
    if (row.requested_by === actor) return fail('42501', 'You cannot review your own expense request.')
    Object.assign(row, { status: action === 'approve' ? 'Approved' : 'Rejected', reviewed_by: actor, reviewed_at: new Date().toISOString(), review_comment: p.comment })
    audit(actor, 'request', row.id, row.event_id, action === 'approve' ? 'approved' : 'rejected', p.comment, { description: row.description })
    return row.id
  }
  if (['correct-expense', 'void-expense'].includes(action)) {
    const row = state.finance_expenses.find((item) => item.id === p.id)
    if (row.version !== p.version) return fail('55000', 'This expense changed since you opened it. Refresh and try again.')
    if (action === 'void-expense') Object.assign(row, { voided_at: new Date().toISOString(), voided_by: actor, void_reason: p.reason })
    else Object.assign(row, { description: p.description, amount: p.amount ?? row.amount, category: p.category ?? row.category,
      department_id: 'departmentId' in p ? p.departmentId : row.department_id, paid_on: p.date })
    row.version += 1
    audit(actor, 'expense', row.id, row.event_id, action === 'void-expense' ? 'voided' : 'corrected', p.reason, { description: row.description })
    return row.id
  }
  if (action === 'revenue') {
    state.finance_revenue.unshift(revenue({ id: p.id, event_id: p.eventId, department_id: p.departmentId, source: p.source,
      description: p.description, amount: p.amount, status: p.status, expected_on: p.date,
      received_on: p.status === 'Received' ? p.date : null, received_by: p.status === 'Received' ? actor : null, recorded_by: actor }))
    audit(actor, 'revenue', p.id, p.eventId, 'created', null, creationDetails(actor, action, p))
    return p.id
  }
  if (action === 'receive-revenue') {
    const row = state.finance_revenue.find((item) => item.id === p.id)
    Object.assign(row, { status: 'Received', received_on: p.date, received_by: actor, version: row.version + 1 })
    audit(actor, 'revenue', row.id, row.event_id, 'received', null, { description: row.description })
    return row.id
  }
  return fail('22023', 'Unsupported finance operation.')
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

async function open(base, person, pathname, { width = 1440, height = 1000, timezoneId } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce', ...(timezoneId ? { timezoneId } : {}) })
  await context.addInitScript((session) => {
    if (!sessionStorage.getItem('finance-fixture')) {
      localStorage.setItem('sb-localhost-auth-token', JSON.stringify(session))
      sessionStorage.setItem('finance-fixture', 'seeded')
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
    if (/sample-|finance-(expense|request|revenue)-/.test(decodeURIComponent(req.url()) + (req.postData() ?? ''))) {
      state.writes.push({ leak: method + ' ' + url.pathname })
      return intercept.abort()
    }
    if (name === 'token') return respond(testSession(person))
    if (name === 'logout') return intercept.fulfill({ status: 204, headers })
    if (method === 'GET' && financeTables.includes(name)) {
      // The app reads finances only through get_finance_snapshot; a direct table read is a regression.
      state.directReads.push(id + ' ' + name)
      state.reads.push(id + ' ' + name)
      if (state.unavailable) return intercept.fulfill({ status: 404, headers, json: { code: 'PGRST205', message: 'schema unavailable' } })
      let rows = state[name].filter((row) => matches(row, url))
      if (isManager(id)) {
        rows = name === 'finance_expense_requests' ? rows.filter((row) => row.requested_by === id)
          : name === 'finance_activity' ? rows.filter((row) => row.entity === 'request' && state.finance_expense_requests.some((item) => item.id === row.entity_id && item.requested_by === id))
          : []
      }
      return respond(rows)
    }
    if (method === 'GET' && name === 'organization_departments') {
      return respond(state.departments.filter((row) => matches(row, url) && (!isManager(id)
        || state.departmentEvents.some((link) => link.department_id === row.id && state.eventTeam.some((team) => team.user_id === id && team.event_id === link.event_id)))))
    }
    if (method === 'GET' && name === 'organization_department_events') {
      return respond(state.departmentEvents.filter((row) => matches(row, url) && (!isManager(id) || state.eventTeam.some((team) => team.user_id === id && team.event_id === row.event_id))))
    }
    if (method === 'POST' && name === 'get_finance_snapshot') {
      state.reads.push(id + ' ' + name)
      if (state.slowReads.length) await delay(state.slowReads.shift())
      if (state.unavailable || state.failReads > 0) {
        state.failReads = Math.max(0, state.failReads - 1)
        return intercept.fulfill({ status: 404, headers, json: { code: 'PGRST202', message: 'function unavailable' } })
      }
      return respond(snapshotFor(id, req.postDataJSON().p_organization_id))
    }
    if (method === 'POST' && name === 'change_event_finance') {
      const body = req.postDataJSON()
      state.writes.push({ actor: id, ...body })
      await delay(60)
      const at = state.faults.findIndex((row) => row.action === body.p_action)
      const fault = at === -1 ? null : state.faults.splice(at, 1)[0].mode
      if (fault === 'drop-request') return intercept.abort('failed')
      const result = changeFinance(id, body.p_action, body.p_payload)
      if (fault === 'lose-response') return intercept.abort('failed')
      if (result && typeof result === 'object') return intercept.fulfill({ status: result.code === '42501' ? 403 : 400, headers, json: result })
      return respond(result)
    }
    if (method === 'POST') {
      const body = req.postDataJSON() ?? {}
      if (name === 'get_my_organization_access') return respond(id ? [membership(org, 'Finance Workspace', id, roleOf(id))] : [])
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
const lastWrite = () => state.writes.filter((row) => row.p_action).at(-1)
const metric = async (page, label) => (await main(page).locator('dl > div').filter({ has: page.getByText(label, { exact: true }) }).first().locator('dd').innerText()).replace(/\s/g, ' ')

async function overflow(page, label) {
  const wide = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)
  assert.equal(wide, false, 'Horizontal overflow on ' + label)
}

async function startServer(port, env, { build = false } = {}) {
  const vite = require.resolve('vite/package.json').replace(/package\.json$/, 'bin/vite.js')
  const outDir = build ? fs.mkdtempSync(path.join(os.tmpdir(), 'rally-finance-build-')) : null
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

const envFor = (finance) => ({
  ...process.env, VITE_SUPABASE_URL: api, VITE_SUPABASE_ANON_KEY: 'finance-browser-stub', VITE_RALLY_LIVE_DEPARTMENTS: '1',
  VITE_RALLY_LIVE_FINANCE: finance ? '1' : '0', VITE_RALLY_LIVE_TASKS: '0', VITE_RALLY_LIVE_APPROVALS: '0', VITE_RALLY_LIVE_OPERATIONS: '0',
  VITE_RALLY_DEPARTMENTS_PREVIEW: '0',
})

// ---- live interactions ----------------------------------------------------------
async function ownerFlows(base) {
  reset()
  const { context, page } = await open(base, owner, '/organizer/finance')
  await heading(page, 'Financial Overview').waitFor()
  await main(page).getByRole('table', { name: 'Event finances' }).waitFor()
  // budget 10,000,000 + archived 500,000; actual 3,400,000; nothing approved yet.
  assert.equal(await metric(page, 'Total budget'), 'GHS 105,000.00')
  assert.equal(await metric(page, 'Actual expenses'), 'GHS 34,000.00')
  assert.equal(await metric(page, 'Outstanding commitments'), 'GHS 0.00')
  assert.equal(await metric(page, 'Expected revenue'), 'GHS 60,000.00')
  await main(page).getByText('3 expense requests are pending review and not yet committed.', { exact: false }).waitFor()
  assert.equal(await main(page).getByText('Demo finance manager').count(), 0)
  assert.equal(await main(page).getByLabel('Recorded by').count(), 0)
  for (const name of ['Financial Overview', 'Budget Management', 'Expenses', 'Expense Requests', 'Revenue Management', 'Financial Reports']) {
    await page.getByRole('navigation', { name: 'Finance sections' }).getByRole('link', { name, exact: true }).waitFor()
  }
  await page.getByRole('link', { name: 'Finance', exact: true }).first().waitFor()
  done('owner overview: live totals, pending requests, six sections and no sample identity selector')

  // Budget: client validation sends nothing; a valid save sends version 0 and the allocations.
  await page.getByRole('navigation', { name: 'Finance sections' }).getByRole('link', { name: 'Budget Management', exact: true }).click()
  await heading(page, 'Budget Management').waitFor()
  assert.equal(await button(main(page), 'Edit budget').count(), 1, 'the archived event budget is read-only')
  await main(page).getByText('Archived event · read-only').waitFor()
  await button(main(page), 'Create event budget').click()
  let sheet = dialog(page, 'Create event budget')
  await sheet.getByLabel('Event').selectOption(forum)
  await sheet.getByLabel('Total budget (GHS)').fill('1,000')
  await button(sheet, 'Add allocation').click()
  await sheet.getByLabel('Department').selectOption(production)
  await sheet.getByLabel('Category').selectOption('Production')
  await sheet.getByLabel('Allocation amount (GHS)').fill('1500')
  const before = state.writes.length
  await button(sheet, 'Save budget').click()
  await sheet.getByRole('alert').filter({ hasText: 'Allocations cannot exceed the event budget.' }).waitFor()
  assert.equal(state.writes.length, before)
  await sheet.getByLabel('Allocation amount (GHS)').fill('750.50')
  await button(sheet, 'Save budget').click()
  await sheet.waitFor({ state: 'detached' })
  assert.deepEqual(lastWrite(), { actor: owner, p_organization_id: org, p_action: 'budget', p_payload: {
    eventId: forum, total: 100_000, allocations: [{ departmentId: production, category: 'Production', amount: 75_050 }], version: 0, reason: '' } })
  await main(page).getByRole('table', { name: 'Budget allocations for Founders Forum' }).waitFor()
  done('budget creation validates before saving and sends integer pesewas with version 0')

  // Direct expense, correction with a reason, and void.
  await page.goto(base + '/organizer/finance/expenses?event=' + summit, { waitUntil: 'domcontentloaded' })
  await heading(page, 'Expenses').waitFor()
  await button(main(page), 'Record expense').click()
  sheet = dialog(page, 'Record expense')
  await sheet.getByLabel('Description').fill('Badge printing')
  await sheet.getByLabel('Category').selectOption('Marketing')
  await sheet.getByLabel('Amount (GHS)').fill('0')
  await button(sheet, 'Record expense').click()
  await sheet.getByRole('alert').filter({ hasText: 'positive GHS amount' }).waitFor()
  await sheet.getByLabel('Amount (GHS)').fill('250')
  await button(sheet, 'Record expense').click()
  await sheet.waitFor({ state: 'detached' })
  const recorded = lastWrite()
  assert.equal(recorded.p_action, 'expense')
  assert.match(recorded.p_payload.id, /^[0-9a-f-]{36}$/)
  assert.deepEqual({ ...recorded.p_payload, id: '' }, { id: '', eventId: summit, departmentId: null, category: 'Marketing',
    description: 'Badge printing', amount: 25_000, date: recorded.p_payload.date })
  assert.equal(['recordedBy', 'personId', 'recorded_by', 'actor'].some((key) => key in recorded.p_payload), false)
  // Regression (the old amount was once sent): a field focused before the sheet's first
  // frame must keep focus. Before the fix, the sheet's delayed initial focus moved to
  // Description between a fill's focus and its typing, so '240' went into the
  // description and the amount stayed 250.00. Here the amount is focused the moment it
  // is inserted, the sheet's frame is allowed to pass, and only then is text typed.
  const focusedAfterFrame = await page.evaluate(async (label) => {
    await new Promise((resolve) => {
      const observer = new MutationObserver(() => {
        const amount = document.getElementById('cost-amount')
        if (!amount) return
        observer.disconnect()
        amount.focus()
        amount.select()
        resolve()
      })
      observer.observe(document.body, { childList: true, subtree: true })
      document.querySelector('[aria-label="' + label + '"]').click()
    })
    const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()))
    await frame()
    await frame()
    await new Promise((resolve) => setTimeout(resolve, 150))
    await frame()
    return document.activeElement?.id
  }, 'Correct expense Badge printing')
  sheet = dialog(page, 'Correct expense')
  assert.equal(focusedAfterFrame, 'cost-amount', 'the sheet must not move focus away from a field already in use')
  await page.keyboard.insertText('240')
  assert.deepEqual([await sheet.getByLabel('Amount (GHS)').inputValue(), await sheet.getByLabel('Description').inputValue()], ['240', 'Badge printing'])
  await button(sheet, 'Save correction').click()
  await sheet.getByRole('alert').filter({ hasText: 'Enter the reason for this correction.' }).waitFor()
  assert.equal(await sheet.getByLabel('Amount (GHS)').inputValue(), '240', 'a validation error keeps the typed amount')
  await sheet.getByLabel('Reason for correction').fill('Printer discount')
  await button(sheet, 'Save correction').click()
  await sheet.waitFor({ state: 'detached' })
  // The whole payload, not only the amount: the race corrupted the description.
  assert.deepEqual(lastWrite().p_payload, { id: recorded.p_payload.id, version: 1, departmentId: null, category: 'Marketing',
    description: 'Badge printing', amount: 24_000, date: recorded.p_payload.date, reason: 'Printer discount' })
  const persisted = state.finance_expenses.find((row) => row.id === recorded.p_payload.id)
  assert.deepEqual([persisted.amount, persisted.description, persisted.version], [24_000, 'Badge printing', 2])
  await main(page).getByRole('table', { name: 'Recorded expenses' }).getByText('GHS 240.00').waitFor()
  await button(main(page), 'Void expense Badge printing').click()
  sheet = dialog(page, 'Void expense')
  await sheet.getByLabel('Reason').fill('Duplicate entry')
  await button(sheet, 'Void record').click()
  await sheet.waitFor({ state: 'detached' })
  assert.equal(await main(page).getByRole('table', { name: 'Recorded expenses' }).getByText('Badge printing', { exact: true }).count(), 0)
  await main(page).getByLabel('Show 1 voided expense').check()
  await main(page).getByText('Voided by Ama Owner: Duplicate entry').waitFor()
  done('expenses: actor comes from the session, corrections need a reason and send exactly the typed values, voids stay visible')

  // Requests: no self-review, approve with comment, settle, then totals move.
  await page.goto(base + '/organizer/finance/requests', { waitUntil: 'domcontentloaded' })
  await heading(page, 'Expense Requests').waitFor()
  await button(main(page), 'Owner reception').click()
  sheet = dialog(page, 'Expense request details')
  await sheet.getByText('Another owner or administrator must review this request.').waitFor()
  assert.equal(await button(sheet, 'Approve request').count(), 0)
  await page.keyboard.press('Escape')
  await sheet.waitFor({ state: 'detached' })
  await button(main(page), 'Stage sound').click()
  sheet = dialog(page, 'Expense request details')
  await button(sheet, 'Approve request').click()
  await sheet.getByRole('alert').filter({ hasText: 'Enter a review comment.' }).waitFor()
  await sheet.getByLabel('Review comment').fill('Quote confirmed.')
  await button(sheet, 'Approve request').click()
  await sheet.getByText('Approved · unsettled').waitFor()
  assert.deepEqual(lastWrite().p_payload, { id: 'f0600000-0000-4000-8000-000000000040', comment: 'Quote confirmed.' })
  await sheet.getByText('It records the approved amount of GHS 12,000.00; a settlement cannot be partial or for a different amount.').waitFor()
  await button(sheet, 'Record settlement').click()
  await sheet.getByRole('table', { name: 'Request history' }).getByRole('cell', { name: 'Settled', exact: true }).waitFor()
  assert.equal(lastWrite().p_action, 'settle')
  assert.equal(await button(sheet, 'Record settlement').count(), 0, 'a settled request cannot be settled twice')
  await page.keyboard.press('Escape')
  // The settlement's correction and void explain the restriction truthfully: the amount stays the approved one.
  await page.goto(base + '/organizer/finance/expenses', { waitUntil: 'domcontentloaded' })
  await button(main(page), 'Correct expense Stage sound').click()
  sheet = dialog(page, 'Correct expense')
  await sheet.getByText('only its description and payment date can be corrected', { exact: false }).waitFor()
  await sheet.getByText('settling it again records the same approved amount', { exact: false }).waitFor()
  assert.equal(await sheet.getByLabel('Amount (GHS)').count(), 0)
  assert.equal(await sheet.getByText('record a different payment', { exact: false }).count(), 0)
  await page.keyboard.press('Escape')
  await button(main(page), 'Void expense Stage sound').click()
  sheet = dialog(page, 'Void expense')
  await sheet.getByText('Settling it again records the same approved amount.', { exact: false }).waitFor()
  await page.keyboard.press('Escape')
  await page.goto(base + '/organizer/finance?event=' + summit, { waitUntil: 'domcontentloaded' })
  await heading(page, 'Financial Overview').waitFor()
  await main(page).getByText('Manage event finances').waitFor()
  assert.equal(await metric(page, 'Actual expenses'), 'GHS 46,000.00') // 3,400,000 + 1,200,000 settled
  assert.equal(await metric(page, 'Outstanding commitments'), 'GHS 0.00')
  assert.equal(await metric(page, 'Available budget'), 'GHS 54,000.00')
  assert.equal(await metric(page, 'Budget utilization'), '46%')
  done('requests: no self-review, comments required, settlement moves the commitment to actual expenses')

  // Revenue: add expected, then confirm receipt.
  await page.goto(base + '/organizer/finance/revenue', { waitUntil: 'domcontentloaded' })
  await heading(page, 'Revenue Management').waitFor()
  await button(main(page), 'Record receipt for Headline sponsorship').click()
  sheet = dialog(page, 'Record receipt')
  await button(sheet, 'Confirm receipt').click()
  await sheet.waitFor({ state: 'detached' })
  assert.deepEqual([lastWrite().p_action, lastWrite().p_payload.version], ['receive-revenue', 1])
  assert.equal(await metric(page, 'Received revenue'), 'GHS 60,000.00')
  await button(main(page), 'Add revenue').click()
  sheet = dialog(page, 'Add revenue')
  await sheet.getByLabel('Description').fill('Ticket sales wave 1')
  await sheet.getByLabel('Event').selectOption(summit)
  await sheet.getByLabel('Revenue source').selectOption('Ticket sales')
  await sheet.getByLabel('Amount (GHS)').fill('1200.00')
  await button(sheet, 'Save revenue').click()
  await sheet.waitFor({ state: 'detached' })
  assert.deepEqual({ ...lastWrite().p_payload, id: '', date: '' }, { id: '', eventId: summit, status: 'Expected', departmentId: null,
    source: 'Ticket sales', description: 'Ticket sales wave 1', amount: 120_000, date: '' })
  done('revenue: expected revenue and receipt confirmation')

  // Reports flag unbudgeted and overspent lines and show the history.
  await page.goto(base + '/organizer/finance/reports?event=' + summit, { waitUntil: 'domcontentloaded' })
  await heading(page, 'Financial Reports').waitFor()
  const lines = main(page).getByRole('table', { name: 'Allocation variances' })
  await lines.getByRole('row', { name: /No department Travel/ }).getByText('Unbudgeted').waitFor()
  await lines.getByRole('row', { name: /Venue Operations Production/ }).getByText('Unbudgeted').waitFor()
  await main(page).getByRole('table', { name: 'Department expenditure' }).waitFor()
  await main(page).getByRole('table', { name: 'Category expenditure' }).waitFor()
  await main(page).getByRole('table', { name: 'Financial activity' }).getByText('Printer discount').waitFor()
  // Organization-wide, the Summit's Venue allocation must not cover Venue spending at Founders Forum, which has none.
  state.finance_expenses.unshift(expense({ id: randomUUID(), event_id: forum, department_id: venue, category: 'Venue', description: 'Forum hall', amount: 200_000 }))
  await page.goto(base + '/organizer/finance/reports', { waitUntil: 'domcontentloaded' })
  const orgLines = main(page).getByRole('table', { name: 'Allocation variances' })
  const venueLine = orgLines.getByRole('row', { name: /Venue Operations Venue/ })
  await venueLine.getByText('Unbudgeted', { exact: true }).waitFor()
  await venueLine.getByText('GHS 2,000.00 without an allocation in its event').waitFor()
  done('reports: department, category and allocation variances flag unbudgeted spending per event; history keeps reasons')

  // Event detail Finance tab.
  await page.goto(base + '/organizer/events/' + summit + '?tab=finance', { waitUntil: 'domcontentloaded' })
  const panel = main(page).getByRole('region', { name: 'Event finances' })
  await panel.getByText('Manage this event’s finances').waitFor()
  assert.equal((await panel.locator('dl > div').filter({ hasText: 'Total budget' }).locator('dd').innerText()).replace(/\s/g, ' '), 'GHS 100,000.00')
  await page.goto(base + '/organizer/events/' + archivedEvent + '?tab=finance', { waitUntil: 'domcontentloaded' })
  await main(page).getByRole('region', { name: 'Event finances' }).getByText('This event is archived. Its finances are read-only.').waitFor()
  done('event detail Finance tab shows that event only; archived events are read-only')

  // Phone layouts.
  await page.setViewportSize({ width: 320, height: 820 })
  await page.goto(base + '/organizer/finance/expenses', { waitUntil: 'domcontentloaded' })
  await heading(page, 'Expenses').waitFor()
  await overflow(page, 'expenses at 320px')
  await button(main(page), 'Record expense').click()
  await dialog(page, 'Record expense').waitFor()
  await overflow(page, 'record expense sheet at 320px')
  done('phone layout at 320px fits without horizontal overflow')
  await context.close()
}

async function managerFlows(base) {
  reset()
  const { context, page } = await open(base, manager, '/organizer/finance')
  await heading(page, 'Financial Overview').waitFor()
  await main(page).getByText('available to organization owners and administrators').waitFor()
  await page.getByRole('navigation', { name: 'Finance sections' }).getByRole('link', { name: 'Expense Requests', exact: true }).click()
  await heading(page, 'Expense Requests').waitFor()
  await main(page).getByRole('heading', { name: 'My expense requests' }).waitFor()
  await button(main(page), 'Stage sound').waitFor()
  assert.equal(await button(main(page), 'Owner reception').count(), 0)
  await button(main(page), 'Request funds').click()
  const sheet = dialog(page, 'Request funds')
  const eventOptions = await sheet.getByLabel('Event').locator('option').allInnerTexts()
  assert.deepEqual(eventOptions, ['Select event', 'Accra Summit'])
  await sheet.getByLabel('Event').selectOption(summit)
  assert.deepEqual(await sheet.getByLabel('Department').locator('option').allInnerTexts(), ['No department', 'Venue Operations'])
  await sheet.getByLabel('Description').fill('Extra microphones')
  await sheet.getByLabel('Department').selectOption(venue)
  await sheet.getByLabel('Category').selectOption('Production')
  await sheet.getByLabel('Amount (GHS)').fill('80')
  await button(sheet, 'Submit request').click()
  await sheet.waitFor({ state: 'detached' })
  assert.deepEqual({ ...lastWrite(), p_payload: { ...lastWrite().p_payload, id: '' } }, { actor: manager, p_organization_id: org, p_action: 'request',
    p_payload: { id: '', eventId: summit, departmentId: venue, category: 'Production', description: 'Extra microphones', amount: 8_000 } })
  await button(main(page), 'Extra microphones').click()
  const detail = dialog(page, 'Expense request details')
  assert.equal(await button(detail, 'Approve request').count(), 0)
  assert.equal(await button(detail, 'Record settlement').count(), 0)
  await page.keyboard.press('Escape')
  assert.ok(state.reads.includes(manager + ' get_finance_snapshot'))
  assert.deepEqual(state.reads.filter((row) => row.startsWith(manager) && !row.endsWith(' get_finance_snapshot')), [],
    'an event manager reads finances only through the snapshot, which RLS limits to their own requests')
  await page.goto(base + '/organizer/events/' + summit + '?tab=finance', { waitUntil: 'domcontentloaded' })
  await main(page).getByRole('region', { name: 'Event finances' }).getByRole('heading', { name: 'My expense requests' }).waitFor()
  done('event manager: permission state, own requests only, managed events and linked departments, no review or settlement')
  await context.close()
}

// Ambiguous network failures: the client keeps one id per intended record and
// reconciles from a fresh snapshot, so nothing is lost and nothing is recorded twice.
async function retryFlows(base) {
  reset()
  const accraToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Accra' }).format(new Date())
  // A browser in UTC+14 still offers and sends the Ghana business date.
  const { context, page } = await open(base, owner, '/organizer/finance/expenses', { timezoneId: 'Pacific/Kiritimati' })
  await heading(page, 'Expenses').waitFor()
  const writesOf = (action) => state.writes.filter((row) => row.p_action === action)

  // The expense commits but its response is lost: the client finds it in a fresh snapshot.
  state.faults.push({ action: 'expense', mode: 'lose-response' })
  await button(main(page), 'Record expense').click()
  let sheet = dialog(page, 'Record expense')
  const paymentDate = sheet.getByLabel('Payment date')
  assert.deepEqual([await paymentDate.getAttribute('max'), await paymentDate.inputValue()], [accraToday, accraToday])
  await sheet.getByLabel('Description').fill('Generator hire')
  await sheet.getByLabel('Event').selectOption(summit)
  await sheet.getByLabel('Category').selectOption('Production')
  await sheet.getByLabel('Amount (GHS)').fill('900')
  await button(sheet, 'Record expense').click()
  await sheet.waitFor({ state: 'detached' })
  assert.equal(writesOf('expense').length, 1)
  assert.equal(writesOf('expense')[0].p_payload.date, accraToday)
  assert.equal(state.finance_expenses.filter((row) => row.description === 'Generator hire').length, 1)
  await main(page).getByRole('table', { name: 'Recorded expenses' }).getByText('Generator hire').waitFor()
  done('a committed expense whose response is lost is confirmed from a fresh snapshot, once; dates follow Ghana in any browser time zone')

  // The revenue request never arrives: the form says so, and the retry reuses the same id.
  await page.goto(base + '/organizer/finance/revenue', { waitUntil: 'domcontentloaded' })
  await heading(page, 'Revenue Management').waitFor()
  state.faults.push({ action: 'revenue', mode: 'drop-request' })
  await button(main(page), 'Add revenue').click()
  sheet = dialog(page, 'Add revenue')
  await sheet.getByLabel('Description').fill('Merchandise')
  await sheet.getByLabel('Event').selectOption(summit)
  await sheet.getByLabel('Revenue source').selectOption('Other income')
  await sheet.getByLabel('Amount (GHS)').fill('350')
  await button(sheet, 'Save revenue').click()
  await sheet.getByRole('alert').filter({ hasText: 'the change is not in the latest records. Try again: it cannot be recorded twice.' }).waitFor()
  assert.equal(state.finance_revenue.filter((row) => row.description === 'Merchandise').length, 0)
  await button(sheet, 'Save revenue').click()
  await sheet.waitFor({ state: 'detached' })
  assert.equal(writesOf('revenue').length, 2)
  assert.equal(writesOf('revenue')[0].p_payload.id, writesOf('revenue')[1].p_payload.id)
  assert.equal(state.finance_revenue.filter((row) => row.description === 'Merchandise').length, 1)
  done('a revenue request lost in transit can be retried with the same id and is recorded once')

  // The request commits, its response is lost and the confirming read fails too: the
  // person retries, the database recognises the same creation, and there is still one.
  await page.goto(base + '/organizer/finance/requests', { waitUntil: 'domcontentloaded' })
  await heading(page, 'Expense Requests').waitFor()
  state.faults.push({ action: 'request', mode: 'lose-response' })
  state.failReads = 1
  await button(main(page), 'Request funds').click()
  sheet = dialog(page, 'Request funds')
  await sheet.getByLabel('Description').fill('Courier fees')
  await sheet.getByLabel('Event').selectOption(summit)
  await sheet.getByLabel('Category').selectOption('Other')
  await sheet.getByLabel('Amount (GHS)').fill('45')
  await button(sheet, 'Submit request').click()
  await sheet.getByRole('alert').filter({ hasText: 'the latest records could not be loaded' }).waitFor()
  assert.equal(state.finance_expense_requests.filter((row) => row.description === 'Courier fees').length, 1)
  await button(sheet, 'Submit request').click()
  await sheet.waitFor({ state: 'detached' })
  assert.equal(writesOf('request').length, 2)
  assert.equal(writesOf('request')[0].p_payload.id, writesOf('request')[1].p_payload.id)
  assert.equal(state.finance_expense_requests.filter((row) => row.description === 'Courier fees').length, 1)
  assert.equal(state.finance_activity.filter((row) => row.action === 'submitted' && row.after?.description === 'Courier fees').length, 1)
  await button(main(page), 'Courier fees').waitFor()
  done('a committed request whose response and confirmation are lost is retried safely: the database returns the original')

  // A settlement whose response is lost is confirmed by its request now being settled.
  const stage = state.finance_expense_requests.find((row) => row.description === 'Stage sound')
  Object.assign(stage, { status: 'Approved', reviewed_by: admin, reviewed_at: '2026-12-03T09:00:00Z', review_comment: 'Fine' })
  await page.reload({ waitUntil: 'domcontentloaded' })
  state.faults.push({ action: 'settle', mode: 'lose-response' })
  await button(main(page), 'Stage sound').click()
  sheet = dialog(page, 'Expense request details')
  await button(sheet, 'Record settlement').click()
  await sheet.getByRole('table', { name: 'Request history' }).getByRole('cell', { name: 'Settled', exact: true }).waitFor()
  assert.equal(await sheet.getByRole('alert').count(), 0)
  assert.equal(state.finance_expenses.filter((row) => row.request_id === stage.id).length, 1)
  done('a settlement whose response is lost is confirmed from the snapshot and never repeated')

  // A slow confirming read: the write lock and the pending state are held until the
  // outcome is established, so no further financial change can start meanwhile.
  await page.goto(base + '/organizer/finance/expenses', { waitUntil: 'domcontentloaded' })
  await heading(page, 'Expenses').waitFor()
  const before = writesOf('expense').length
  state.faults.push({ action: 'expense', mode: 'lose-response' })
  await button(main(page), 'Record expense').click()
  sheet = dialog(page, 'Record expense')
  await sheet.getByLabel('Description').fill('Ice delivery')
  await sheet.getByLabel('Event').selectOption(summit)
  await sheet.getByLabel('Category').selectOption('Hospitality')
  await sheet.getByLabel('Amount (GHS)').fill('120')
  const readsBefore = state.reads.length
  state.slowReads.push(2500)
  await button(sheet, 'Record expense').click()
  await until(() => writesOf('expense').length === before + 1 && state.reads.length > readsBefore, 'the confirming read starts')
  assert.equal(await button(sheet, 'Saving…').isDisabled(), true, 'the form stays saving while the outcome is checked')
  // A second submission (the button is disabled, so submit the form directly) is refused locally.
  await sheet.locator('form').evaluate((form) => form.requestSubmit())
  await sheet.getByRole('alert').filter({ hasText: 'Another financial change is still saving.' }).waitFor()
  assert.equal(writesOf('expense').length, before + 1, 'no second write while reconciling')
  assert.equal(await button(sheet, 'Saving…').isDisabled(), true)
  await sheet.waitFor({ state: 'detached' })
  assert.equal(writesOf('expense').length, before + 1)
  assert.equal(state.finance_expenses.filter((row) => row.description === 'Ice delivery').length, 1)
  done('a slow confirming read keeps the form saving and blocks further financial changes until it finishes')

  // A record already saved under this form's id with other details (an earlier attempt
  // whose outcome was lost, then the amount was changed) is not taken as this attempt.
  state.faults.push({ action: 'expense', mode: 'lose-response' })
  state.failReads = 1
  await button(main(page), 'Record expense').click()
  sheet = dialog(page, 'Record expense')
  await sheet.getByLabel('Description').fill('Cable ramps')
  await sheet.getByLabel('Event').selectOption(summit)
  await sheet.getByLabel('Category').selectOption('Production')
  await sheet.getByLabel('Amount (GHS)').fill('300')
  await button(sheet, 'Record expense').click()
  await sheet.getByRole('alert').filter({ hasText: 'the latest records could not be loaded' }).waitFor()
  const first = writesOf('expense').at(-1).p_payload
  assert.equal(state.finance_expenses.filter((row) => row.id === first.id && row.amount === first.amount).length, 1)
  await sheet.getByLabel('Amount (GHS)').fill('450')
  state.faults.push({ action: 'expense', mode: 'drop-request' })
  state.slowReads.push(800)
  await button(sheet, 'Record expense').click()
  await sheet.getByRole('alert').filter({ hasText: 'already saved from this form with different details' }).waitFor()
  const second = writesOf('expense').at(-1).p_payload
  assert.equal(second.id, first.id)
  assert.notEqual(second.amount, first.amount)
  assert.equal(await sheet.isVisible(), true, 'the form stays open: these details were not saved')
  assert.deepEqual(state.finance_expenses.filter((row) => row.id === first.id).map((row) => [row.amount, row.recorded_by]), [[first.amount, owner]])
  assert.equal(state.finance_activity.filter((row) => row.entity_id === first.id && row.action === 'created').length, 1)
  done('reconciliation never confirms different details because the record id already exists')
  await context.close()
}

async function until(check, what, timeout = 10_000) {
  const end = Date.now() + timeout
  while (!check()) {
    if (Date.now() > end) throw new Error('Timed out waiting until ' + what)
    await delay(20)
  }
}

async function failureStates(base) {
  reset()
  state.unavailable = true
  let { context, page } = await open(base, owner, '/organizer/finance')
  await main(page).getByRole('alert').getByText('Could not load financial records.', { exact: false }).waitFor()
  state.unavailable = false
  await button(main(page), 'Retry').click()
  await main(page).getByRole('table', { name: 'Event finances' }).waitFor()
  state.deny = true
  await page.goto(base + '/organizer/finance/requests', { waitUntil: 'domcontentloaded' })
  await button(main(page), 'Admin signage').click()
  const sheet = dialog(page, 'Expense request details')
  await sheet.getByLabel('Review comment').fill('Fine')
  await button(sheet, 'Approve request').click()
  await sheet.getByRole('alert').filter({ hasText: 'You do not have permission for this financial operation.' }).waitFor()
  await context.close()
  done('load failure offers Retry; a refused write shows a permission message')

  // Empty states.
  reset()
  for (const table of financeTables) state[table] = []
  ;({ context, page } = await open(base, owner, '/organizer/finance/budgets'))
  await main(page).getByText('No event budgets yet.').waitFor()
  await page.goto(base + '/organizer/finance/expenses', { waitUntil: 'domcontentloaded' })
  await main(page).getByText('No expenses match this view.').waitFor()
  await page.goto(base + '/organizer/finance/requests', { waitUntil: 'domcontentloaded' })
  await main(page).getByText('No expense requests yet.').waitFor()
  await page.goto(base + '/organizer/finance/reports', { waitUntil: 'domcontentloaded' })
  await main(page).getByText('No financial activity yet.').waitFor()
  await context.close()
  done('empty budgets, expenses, requests and history show empty states')

  // Sample Finance keeps its own route and never reaches the API with sample records.
  reset()
  ;({ context, page } = await open(base, owner, '/organizer/sample-finance'))
  await main(page).getByText(/Demo (finance manager|staff)/).first().waitFor()
  assert.equal(state.reads.length, 0, 'sample Finance reads no live finance tables')
  await page.goto(base + '/organizer/events/' + summit, { waitUntil: 'domcontentloaded' })
  const sampleNav = main(page).getByRole('navigation', { name: 'Sample event features' })
  await sampleNav.waitFor()
  assert.equal(await sampleNav.getByRole('button', { name: 'Finance', exact: true }).count(), 0)
  assert.deepEqual(state.writes.filter((row) => row.leak), [])
  await context.close()
  done('sample Finance stays on its own route; real events show only the live Finance tab')
}

async function productionChecks() {
  for (const finance of [true, false]) {
    const server = await startServer(finance ? 5262 : 5263, envFor(finance), { build: true })
    try {
      reset()
      const { context, page } = await open(server.base, owner, '/organizer/finance')
      if (finance) {
        await heading(page, 'Financial Overview').waitFor()
        await page.getByRole('link', { name: 'Finance', exact: true }).first().waitFor()
        await main(page).getByRole('table', { name: 'Event finances' }).waitFor()
        assert.ok(state.reads.includes(owner + ' get_finance_snapshot'))
        assert.deepEqual(state.directReads, [])
        done('production build with VITE_RALLY_LIVE_FINANCE=1 serves live Finance')
      } else {
        await page.waitForURL(server.base + '/organizer')
        assert.equal(await page.getByRole('link', { name: 'Finance', exact: true }).count(), 0)
        await page.goto(server.base + '/organizer/events/' + summit + '?tab=finance', { waitUntil: 'domcontentloaded' })
        await heading(page, 'Accra Summit').waitFor()
        assert.equal(await main(page).getByRole('button', { name: 'Finance', exact: true }).count(), 0)
        assert.equal(state.reads.length, 0, 'no finance table is read when the flag is off')
        const assets = fs.readdirSync(path.join(server.outDir, 'assets')).map((file) => fs.readFileSync(path.join(server.outDir, 'assets', file), 'utf8')).join('\n')
        assert.equal(assets.includes('change_event_finance'), false)
        assert.equal(assets.includes('get_finance_snapshot'), false)
        done('production build with the flag off has no Finance route, link, tab, reads or RPC')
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
    const server = await startServer(5261, envFor(true))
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
  assert.deepEqual(state.directReads, [], 'finances are read through get_finance_snapshot only')
  done('no page errors, sample data leaks, direct finance table reads or unexpected writes')
  console.log('TOTAL', checks.length, 'PASS')
}

run().catch((error) => {
  console.error(error)
  process.exitCode = 1
}).finally(async () => {
  await browser?.close().catch(() => {})
})
