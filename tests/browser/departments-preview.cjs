// Local organizer fixture. Auth and membership requests are intercepted, and
// every non-loopback browser request is blocked. The preview makes no API writes.
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { chromium } = require('playwright-core')
const { launchBrowser } = require('./launch.cjs')

const mode = process.argv[2] || '--test'
const ports = { '--test': 5237, '--production': 5238, '--disabled': 5239, '--operations': 5240, '--review': 5241, '--finance': 5242, '--procurement': 5243, '--logistics': 5244, '--analytics': 5245, '--unified': 5246, '--live-departments': 5247, '--live-departments-production': 5248, '--live-tasks': 5249, '--live-tasks-production': 5250, '--live-approvals': 5251, '--live-approvals-production': 5252, '--live-operations': 5253, '--live-operations-production': 5254 }
const port = ports[mode]
assert.ok(port, 'Unknown preview test mode')
const liveOperationsFixture = mode.startsWith('--live-operations')
const liveApprovalsFixture = liveOperationsFixture || mode.startsWith('--live-approvals')
const liveTasksFixture = liveApprovalsFixture || mode.startsWith('--live-tasks')
const liveDepartmentsFixture = liveTasksFixture || mode.startsWith('--live-departments')
const production = mode.endsWith('-production')
const base = 'http://127.0.0.1:' + port
const api = 'http://localhost:54321'
const route = '/organizer/departments'
const demoRoute = '/organizer/demo'
const operationsRoute = demoRoute + '/operations'
const notice = 'Development preview — sample data'
const uid = 'd0100000-0000-4000-8000-000000000001'
const uid2 = 'd0100000-0000-4000-8000-000000000002'
// B05: an event manager assigned to departmentEvent only.
const uid3 = 'd0100000-0000-4000-8000-000000000003'
const output = process.env.SHOTS_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'rally-departments-'))
const checks = []
const capture = []
const writes = []
const liveWrites = []
const unifiedFixture = liveDepartmentsFixture || ['--unified', '--disabled', '--review', '--production'].includes(mode)
const orgAlpha = liveDepartmentsFixture ? '42000000-0000-4000-8000-000000000011' : 'review-shell-alpha'
const orgBeta = liveDepartmentsFixture ? '42000000-0000-4000-8000-000000000012' : 'review-shell-beta'
const liveMember = '42000000-0000-4000-8000-000000000020'
const departmentEvent = '42000000-0000-4000-8000-000000000030'
const individualEvent = '42000000-0000-4000-8000-000000000031'
const departmentRows = []
const departmentMembers = []
const departmentEvents = []
const departmentWrites = []
let departmentApiUnavailable = false
let taskApiUnavailable = false
let taskMutationDenied = false
const taskDepartment = '42000000-0000-4000-8000-000000000040'
const otherTask = '42000000-0000-4000-8000-000000000041'
const taskRows = []
const taskChecks = []
const taskActivity = []
const submissions = []
const taskWrites = []
const taskReads = []
const operationReads = []
const taskEventStaff = new Map()
// B05 fixture: event ids are UUIDs because the live operations adapter rejects others.
const opsEmptyEvent = '42000000-0000-4000-8000-000000000032'
const opsArchivedEvent = '42000000-0000-4000-8000-000000000033'
const opsBetaEvent = '42000000-0000-4000-8000-000000000034'
const eventTeamRows = [{ user_id: liveMember, event_id: individualEvent },
  ...(liveOperationsFixture ? [{ user_id: uid3, event_id: departmentEvent }] : [])]
const managedBy = (person) => eventTeamRows.filter((row) => row.user_id === person).map((row) => row.event_id)
// PostgREST eq. and in.() filters; other parameters (select, order, limit) are ignored.
const matches = (row, url) => [...url.searchParams].every(([key, value]) => {
  if (value.startsWith('eq.')) return String(row[key]) === value.slice(3)
  if (value.startsWith('in.(')) return value.slice(4, -1).split(',').map((item) => item.replace(/^"|"$/g, '')).includes(String(row[key]))
  return true
})
const eqOnly = (row, url) => [...url.searchParams].every(([key, value]) => !value.startsWith('eq.') || String(row[key]) === value.slice(3))
const matchRow = liveOperationsFixture ? matches : eqOnly
// Emulates the B01/B03 read policies for the manager: event tasks of managed
// events only, departments assigned to managed events, no rosters.
function visibleTo(person, table, row) {
  if (!liveOperationsFixture || person !== uid3) return true
  const managed = managedBy(uid3)
  const taskVisible = (taskId) => taskRows.some((task) => task.id === taskId && managed.includes(task.event_id))
  if (table === 'organization_tasks') return managed.includes(row.event_id)
  if (table === 'organization_task_submissions' || table === 'organization_task_activity') return taskVisible(row.task_id)
  if (table === 'organization_department_members') return false
  if (table === 'organization_department_events') return managed.includes(row.event_id)
  if (table === 'organization_departments') return departmentEvents.some((assignment) => assignment.department_id === row.id && managed.includes(assignment.event_id))
  return true
}
const liveEvent = (id, name, org = orgAlpha) => ({
  id, name, organization_id: org, description: 'Live API fixture description', location: 'Accra',
  start_date: '2099-03-01', end_date: '2099-03-01', start_time: null, end_time: null, timezone: 'Africa/Accra',
  image_url: '', capacity: 200, status: 'upcoming', visibility: 'published', archived_at: null,
  created_by: uid, created_at: '2026-01-01', published_at: '2026-01-02',
})
const liveEvents = [
  liveEvent('fixture-event-one', 'Live Summit'), liveEvent('fixture-event-two', 'Live Forum'),
  liveEvent('fixture-event-private', 'Private fixture event'),
  liveEvent('fixture-event-beta', 'Live Expo', orgBeta),
  ...(liveDepartmentsFixture ? [liveEvent(departmentEvent, 'Live departments event'), liveEvent(individualEvent, 'Live individual event')] : []),
  ...(liveOperationsFixture ? [liveEvent(opsEmptyEvent, 'Empty operations event'),
    { ...liveEvent(opsArchivedEvent, 'Archived operations event'), archived_at: '2026-11-01' },
    liveEvent(opsBetaEvent, 'Beta operations event', orgBeta)] : []),
]
const shellReadRpcs = new Set([
  'organization_member_directory',
  'organization_event_counts',
  'organization_invitation_list',
])
const errors = []
let browser
let serverLog = ''

const env = {
  ...process.env,
  VITE_SUPABASE_URL: api,
  VITE_SUPABASE_ANON_KEY: 'department-preview-stub',
  VITE_RALLY_LIVE_DEPARTMENTS: liveDepartmentsFixture ? '1' : '0',
  VITE_RALLY_LIVE_TASKS: liveTasksFixture ? '1' : '0',
  VITE_RALLY_LIVE_APPROVALS: liveApprovalsFixture ? '1' : '0',
  VITE_RALLY_LIVE_OPERATIONS: liveOperationsFixture ? '1' : '0',
  VITE_RALLY_DEPARTMENTS_PREVIEW: mode === '--test' ? '1' : mode === '--production' ? 'operations' : '0',
}
const vite = require.resolve('vite/package.json').replace(/package\.json$/, 'bin/vite.js')
const server = spawn(process.execPath,
  [vite, ...(production ? ['preview'] : []), '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
  { env, windowsHide: true })
server.stdout.on('data', (value) => { serverLog += value })
server.stderr.on('data', (value) => { serverLog += value })

function testSession(id) {
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')
  const body = Buffer.from(JSON.stringify({ sub: id, role: 'authenticated', exp: 4102444800 })).toString('base64url')
  return {
    access_token: header + '.' + body + '.fixture',
    refresh_token: 'test-refresh-' + id, token_type: 'bearer', expires_in: 3600, expires_at: 4102444800,
    user: { id, aud: 'authenticated', role: 'authenticated', email: 'fixture@example.test', app_metadata: {}, user_metadata: {} },
  }
}

function organization(id, name, owner, role = 'owner') {
  return {
    organization_id: id, organization_name: name, organization_slug: id, organization_description: '',
    organization_logo_url: '', organization_website: '', organization_type: 'organizer', approval_status: 'approved',
    archived_at: null, organization_created_by: owner, organization_created_at: '2026-01-01',
    organization_updated_at: '2026-01-01', organization_role: role, joined_at: '2026-01-01', event_assignments: [],
  }
}

function caller(request) {
  try {
    const token = request.headers().authorization.split(' ')[1]
    return JSON.parse(Buffer.from(token.split('.')[1], 'base64url')).sub
  } catch {
    return null
  }
}

async function fixture(pageContext, seedSession = true) {
  if (seedSession) await pageContext.addInitScript((session) => {
    if (!sessionStorage.getItem('department-browser-fixture')) {
      localStorage.setItem('sb-localhost-auth-token', JSON.stringify(session))
      sessionStorage.setItem('department-browser-fixture', 'seeded')
    }
  }, testSession(typeof seedSession === 'string' ? seedSession : uid))
  await pageContext.route('**/*', async (intercept) => {
    const req = intercept.request()
    const url = new URL(req.url())
    if (url.origin === base) return intercept.continue()
    if (url.origin !== api) return intercept.abort()
    const method = req.method()
    if (/sample-department|Technical Support|Only First Organizer|Regional Founders Forum|Accra Events Collective|sample-event-|sample-organizer-event-|sample-task-|sample-staff-|Order-specific sample follow-up/i
      .test(decodeURIComponent(req.url()) + (req.postData() ?? ''))) {
      writes.push('Synthetic department data in ' + method + ' ' + url.pathname)
      return intercept.abort()
    }
    const headers = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': '*',
      'access-control-allow-methods': '*',
      'content-range': '0-0/0',
    }
    const respond = (data) => intercept.fulfill({ status: 200, headers, json: data })
    if (method === 'OPTIONS' || method === 'HEAD') return intercept.fulfill({ status: 204, headers })
    const name = url.pathname.split('/').pop()
    const id = caller(req)
    if (name === 'logout') return intercept.fulfill({ status: 204, headers })
    if (name === 'token') return respond(testSession(url.searchParams.get('grant_type') === 'password' ? uid : uid2))
    if (liveTasksFixture && method === 'GET' && name.startsWith('organization_task')) {
      taskReads.push(url)
      if (liveOperationsFixture) operationReads.push(id + ' ' + name)
      if (taskApiUnavailable) return intercept.fulfill({ status: 404, headers, json: { code: 'PGRST205', message: 'Task schema unavailable' } })
      const rows = name === 'organization_tasks' ? taskRows : name === 'organization_task_checklist' ? taskChecks :
        name === 'organization_task_submissions' ? submissions : taskActivity
      return respond(rows.filter((row) => matchRow(row, url) && visibleTo(id, name, row)))
    }
    if (liveApprovalsFixture && name === 'change_task_submission' && method === 'POST') {
      const { p_organization_id: org, p_task_id: taskId, p_submission_id: submissionId, p_action: action,
        p_description: description, p_links: links, p_feedback: feedback } = req.postDataJSON()
      const task = taskRows.find((row) => row.id === taskId && row.organization_id === org)
      const latest = submissions.find((row) => row.task_id === taskId && row.organization_id === org)
      const reject = (code, message) => intercept.fulfill({ status: code === '42501' ? 403 : 400, headers, json: { code, message } })
      if (!task || (action === 'submit' ? task.assignee_id !== id : latest?.submitted_by === id)) {
        return reject('42501', 'Submission access denied.')
      }
      if ((latest?.id ?? null) !== submissionId) return reject('55000', 'This submission is no longer pending.')
      await delay(100)
      if (action === 'submit') {
        if (!(task.status === 'In Progress' && !latest) && !(task.status === 'Changes Requested' && latest?.status === 'Changes Requested')) {
          return reject('55000', 'This task is no longer ready.')
        }
        if (links.some((link) => !/^https:\/\/[^?#]+$/.test(link))) return reject('23514', 'Use valid HTTPS supporting links.')
        submissions.unshift({ id: require('node:crypto').randomUUID(), task_id: taskId, organization_id: org,
          version: (latest?.version ?? 0) + 1, description, supporting_links: links, submitted_by: id,
          submitted_at: new Date().toISOString(), status: 'Pending' })
        task.status = 'In Review'
      } else {
        if (task.status !== 'In Review' || latest?.status !== 'Pending') return reject('55000', 'This submission is no longer pending.')
        if (action === 'request-changes' && !feedback.trim()) return reject('23514', 'Describe the changes required.')
        latest.status = action === 'approve' ? 'Approved' : 'Changes Requested'
        Object.assign(latest, { reviewed_by: id, feedback, reviewed_at: new Date().toISOString() })
        task.status = action === 'approve' ? 'Completed' : 'Changes Requested'
      }
      return intercept.fulfill({ status: 204, headers })
    }
    const activeTaskEvent = (org, event) =>
      !event || liveEvents.some((row) => row.organization_id === org && row.id === event && !row.archived_at)
    const activeTaskDepartment = (org, department) =>
      !department || departmentRows.some((row) => row.organization_id === org && row.id === department && !row.archived_at)
    const taskDepartmentMember = (department, person) =>
      !department || departmentMembers.some((row) => row.department_id === department && row.user_id === person)
    const eligibleTaskStaff = (org, department, event) => {
      if (org !== orgAlpha) return []
      if (!activeTaskEvent(org, event) || !activeTaskDepartment(org, department)) return []
      return [uid, liveMember].filter((person) =>
        taskDepartmentMember(department, person) &&
        (!event || person === uid || taskEventStaff.get(event)?.includes(person)))
    }
    if (liveTasksFixture && name === 'task_eligible_assignees' && method === 'POST') {
      const { p_organization_id: org, p_department_id: department, p_event_id: event } = req.postDataJSON()
      return respond(eligibleTaskStaff(org, department, event).map((user_id) => ({ user_id })))
    }
    if (liveTasksFixture && name === 'change_organization_task' && method === 'POST') {
      const body = req.postDataJSON()
      const { p_organization_id: org, p_task_id: taskId, p_action: action, p_payload: fields } = body
      assert.equal(org, orgAlpha)
      assert.match(taskId, /^[a-f0-9-]{36}$/)
      assert.equal('actor_id' in fields, false)
      taskWrites.push(body)
      await delay(100)
      if (taskMutationDenied) return intercept.fulfill({ status: 403, headers, json: { code: '42501', message: 'Task access denied' } })
      const existing = taskRows.find((row) => row.id === taskId)
      const save = action === 'create' || action === 'edit'
      const personChanged = !!fields.personId && fields.personId !== existing?.assignee_id
      const departmentChanged = fields.departmentId !== existing?.department_id
      if (action === 'edit' && fields.eventId !== existing?.event_id) {
        return intercept.fulfill({ status: 400, headers, json: { code: '23514', message: 'The event is fixed when a task is created.' } })
      }
      if (save && !activeTaskEvent(org, fields.eventId)) {
        return intercept.fulfill({ status: 400, headers, json: { code: '23514', message: 'Choose an active event in this organization.' } })
      }
      if (save && fields.departmentId && (departmentChanged || personChanged) && (
        !activeTaskDepartment(org, fields.departmentId) || (fields.personId && !taskDepartmentMember(fields.departmentId, fields.personId))
      )) {
        return intercept.fulfill({ status: 400, headers, json: { code: '23514', message: 'Choose a staff member in the selected department.' } })
      }
      if (save && personChanged && !eligibleTaskStaff(org, '', fields.eventId).includes(fields.personId)) {
        return intercept.fulfill({ status: 400, headers, json: { code: '23514', message: 'Choose active staff with access to this task’s workspace and event.' } })
      }
      if (action === 'create') taskRows.push({ id: taskId, organization_id: org, status: 'To Do' })
      const task = taskRows.find((row) => row.id === taskId && row.organization_id === org)
      assert.ok(task)
      if (action === 'create' || action === 'edit') Object.assign(task, {
        title: fields.title, description: fields.description, priority: fields.priority, due_date: fields.due,
        assignee_id: fields.personId, department_id: fields.departmentId, event_id: fields.eventId,
      })
      if (action === 'status') task.status = fields.status
      if (action === 'check-add') taskChecks.push({ id: require('node:crypto').randomUUID(), task_id: taskId, title: fields.text, done: false })
      if (action === 'check') taskChecks.find((item) => item.id === fields.itemId).done = fields.done
      taskActivity.unshift({ id: require('node:crypto').randomUUID(), task_id: taskId,
        message: fields.text || (action === 'create' ? 'Created task' : 'Updated task'), actor_id: id, created_at: '2026-12-02' })
      return intercept.fulfill({ status: 204, headers })
    }
    if (liveDepartmentsFixture && method === 'GET' && name.startsWith('organization_department')) {
      if (departmentApiUnavailable) return intercept.fulfill({ status: 404, headers, json: { code: 'PGRST205', message: 'Department schema unavailable' } })
      const rows = name === 'organization_departments' ? departmentRows : name === 'organization_department_members' ? departmentMembers : departmentEvents
      if (liveOperationsFixture) {
        operationReads.push(id + ' ' + name)
        return respond(rows.filter((row) => matches(row, url) && visibleTo(id, name, row)))
      }
      return respond(rows.filter((row) => url.searchParams.get('organization_id') === 'eq.' + row.organization_id &&
        (!url.searchParams.has('user_id') || url.searchParams.get('user_id') === 'eq.' + row.user_id)))
    }
    if (liveDepartmentsFixture && name === 'change_organization_department' && method === 'POST') {
      const body = req.postDataJSON()
      departmentWrites.push(body)
      const { p_organization_id: org, p_department_id: id, p_action: action, p_payload: fields } = body
      assert.match(id, /^[a-f0-9-]{36}$/)
      assert.equal(org, orgAlpha)
      const current = departmentRows.find((row) => row.id === id && row.organization_id === org)
      if (action === 'create') {
        if (fields.name === 'Concurrent duplicate') return intercept.fulfill({ status: 409, headers,
          json: { code: '23505', message: 'organization_departments_org_name_unique' } })
        departmentRows.push({ ...fields, id, organization_id: org, archived_at: null })
      } else {
        assert.ok(current, 'write must target a previously loaded live department')
        if (action === 'edit') Object.assign(current, fields)
        if (action === 'archive' || action === 'restore') current.archived_at = action === 'archive' ? '2026-12-02' : null
        if (action === 'add-members') {
          assert.deepEqual(fields.personIds, [liveMember])
          departmentMembers.push({ organization_id: org, department_id: id, user_id: liveMember, responsibility: fields.responsibility, is_lead: false })
        }
        if (action === 'responsibility' || action === 'lead' || action === 'remove-member') {
          assert.equal(fields.personId, liveMember)
          const member = departmentMembers.find((row) => row.department_id === id)
          if (action === 'responsibility') member.responsibility = fields.responsibility
          if (action === 'lead') member.is_lead = true
          if (action === 'remove-member') departmentMembers.splice(departmentMembers.indexOf(member), 1)
        }
        if (action === 'add-events') {
          assert.deepEqual(fields.eventIds, [departmentEvent])
          departmentEvents.push({ organization_id: org, department_id: id, event_id: departmentEvent })
        }
        if (action === 'remove-event') {
          assert.equal(fields.eventId, departmentEvent)
          departmentEvents.splice(departmentEvents.findIndex((row) => row.department_id === id), 1)
        }
      }
      return intercept.fulfill({ status: 204, headers })
    }
    if (unifiedFixture && method === 'POST') {
      const body = req.postDataJSON() ?? {}
      if (name === 'can_manage_event') return respond(body.target_event_id !== 'fixture-event-private' &&
        (id !== uid3 || managedBy(uid3).includes(body.target_event_id)))
      if (liveOperationsFixture && name === 'event_team_list') {
        operationReads.push('rpc:event_team_list:' + body.target_event_id)
        if (id === uid3 && !managedBy(uid3).includes(body.target_event_id)) {
          return intercept.fulfill({ status: 400, headers, json: { code: 'P0001', message: 'You do not manage this event' } })
        }
        return respond(eventTeamRows.filter((row) => row.event_id === body.target_event_id).map((row) => ({
          user_id: row.user_id, full_name: row.user_id === uid3 ? 'Event Manager Fixture' : 'Live Fixture Member',
          job_title: row.user_id === uid3 ? 'Event manager' : '', photo_url: '', assigned_at: '2026-11-01',
        })))
      }
      if (name === 'account_is_active') return respond(true)
      if (name === 'event_attendee_page') return respond([{ total_count: body.status_filter === 'confirmed' ? 14 : 0, attendees: [] }])
      if (name === 'event_activity_counts') return respond([{ registrations: 14, checked_in: 10 }])
      if (['get_event_registration_counts', 'event_attendee_list', 'event_invitation_list'].includes(name)) return respond([])
      if (name === 'organization_member_directory') return respond([{
        user_id: liveDepartmentsFixture ? liveMember : uid, role: liveDepartmentsFixture ? 'manager' : 'owner', created_at: '2026-01-01', full_name: 'Live Fixture Member',
        job_title: 'Organizer', company: 'Fixture Workspace', photo_url: '', is_self: !liveDepartmentsFixture,
      }, ...(liveDepartmentsFixture ? [{ user_id: uid, role: 'owner', created_at: '2026-01-01',
        full_name: 'Fixture Organizer', is_self: id === uid }, ...(liveApprovalsFixture ? [
        { user_id: uid2, role: 'owner', full_name: 'Second Fixture Organizer', is_self: id === uid2 },
      ] : []), ...(liveOperationsFixture ? [
        { user_id: uid3, role: 'manager', full_name: 'Event Manager Fixture', is_self: id === uid3 },
      ] : [])] : [])])
    }
    if (unifiedFixture && method === 'PATCH' && name === 'events' && url.searchParams.get('id') === 'eq.fixture-event-one') {
      const body = req.postDataJSON()
      liveWrites.push({ id: 'fixture-event-one', body })
      Object.assign(liveEvents[0], body)
      return intercept.fulfill({ status: 204, headers })
    }
    if (method === 'POST' && url.pathname === '/rest/v1/rpc/' + name && shellReadRpcs.has(name)) return respond([])
    if (name === 'get_my_organization_access') {
      return respond(id ? [
        organization(orgAlpha, 'Review Workspace Alpha', id, id === uid3 ? 'manager' : 'owner'),
        ...(id === uid ? [organization(orgBeta, 'Review Workspace Beta', id)] : []),
      ] : [])
    }
    if (method === 'GET') {
      const single = (req.headers().accept || '').includes('pgrst.object')
      const rows = name === 'user_accounts' ? [{ user_id: id, account_type: 'organizer', status: 'active' }]
        : name === 'profiles' ? [{ id, full_name: id === uid2 ? 'Second Fixture Organizer' : 'Fixture Organizer',
            email: 'fixture@example.test', photo_url: '', job_title: 'Organizer', company: 'Shell Fixture' }]
        : liveOperationsFixture && name === 'event_team' ? eventTeamRows.filter((row) => matches(row, url))
        : liveDepartmentsFixture && name === 'event_team' ? [{ user_id: liveMember, event_id: individualEvent }]
        : unifiedFixture && name === 'events' ? liveEvents.filter((row) => matchRow(row, url))
        : []
      return respond(single ? rows[0] ?? null : rows)
    }
    writes.push(method + ' ' + url.pathname)
    return intercept.fulfill({ status: 403, headers, json: { message: 'Writes are blocked in this browser fixture.' } })
  })
}

async function open(width, height, pathname = route, seedSession = true) {
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' })
  await fixture(context, seedSession)
  const page = await context.newPage()
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(base + pathname, { waitUntil: 'domcontentloaded' })
  return { context, page }
}

function done(name) {
  checks.push(name)
  console.log('PASS', name)
}
const button = (page, name) => page.getByRole('button', { name, exact: true })
const tab = (page, name) => page.getByRole('tab', { name, exact: true })
const heading = (page, name) => page.getByRole('heading', { level: 1, name, exact: true })
const dialog = (page, name) => page.getByRole('dialog', { name, exact: true })
const main = (page) => page.getByRole('main')
const view = (page, name) => main(page).getByRole('link', { name: 'View ' + name, exact: true })

async function overflow(page, label) {
  const dimensions = await page.evaluate(() => {
    const viewport = window.innerWidth
    const documentWidth = document.documentElement.scrollWidth
    const dialogsFit = Array.from(document.querySelectorAll('main [role="dialog"] > div'))
      .every((box) => box.scrollWidth <= box.clientWidth + 1)
    if (documentWidth <= viewport && dialogsFit) return null
    return {
      viewport, documentWidth, dialogsFit,
      overflowing: Array.from(document.querySelectorAll('body *'))
        .filter((element) => element.getBoundingClientRect().right > viewport + 1)
        .slice(0, 10).map((element) => [element.tagName, element.textContent?.trim().slice(0, 60), element.getBoundingClientRect().right]),
    }
  })
  if (dimensions) throw new Error('Horizontal overflow on ' + label + ': ' + JSON.stringify(dimensions))
}

async function shot(page, label) {
  await overflow(page, label)
  const openDialog = page.getByRole('dialog')
  if (await openDialog.count()) {
    const box = await openDialog.boundingBox()
    const viewport = page.viewportSize()
    assert.deepEqual(box, { x: 0, y: 0, width: viewport.width, height: viewport.height },
      'Dialog overlay should cover the viewport on ' + label)
  }
  const name = label + '.png'
  await page.screenshot({ path: path.join(output, name), animations: 'disabled' })
  capture.push(name)
}

async function create(page, name, description = '') {
  await button(main(page), 'New department').click()
  const sheet = dialog(page, 'New department')
  await sheet.getByLabel('Department name').fill(name)
  if (description) await sheet.getByLabel('Description').fill(description)
  await button(sheet, 'Create department').click()
  await view(page, name).waitFor()
}

async function captureScreens(width, height, label) {
  const { context, page } = await open(width, height, '/organizer')
  if (width < 768) {
    await button(page, 'More menu').click()
    const menu = dialog(page, 'Organizer menu')
    await menu.getByRole('link', { name: 'Departments', exact: true }).click()
    await menu.waitFor({ state: 'hidden' })
  } else {
    await page.getByRole('link', { name: 'Departments', exact: true }).click()
  }

  await heading(page, 'Departments').waitFor()
  await view(page, 'Event Operations').waitFor()
  await shot(page, label + '-D01-directory')

  await button(main(page), 'New department').click()
  await dialog(page, 'New department').getByLabel('Department name').waitFor()
  await shot(page, label + '-D02-create')
  await button(dialog(page, 'New department'), 'Cancel').click()

  await view(page, 'Event Operations').click()
  await heading(page, 'Event Operations').waitFor()
  await shot(page, label + '-D03-detail')
  await button(main(page), 'Edit department').click()
  await dialog(page, 'Edit department').getByLabel('Department name').waitFor()
  await shot(page, label + '-D02-edit')
  await button(dialog(page, 'Edit department'), 'Cancel').click()

  await tab(page, 'Members').click()
  await main(page).getByText('Eli Duarte de la Cruz-Santiago', { exact: true }).waitFor()
  await shot(page, label + '-D04-members')
  await button(main(page), 'Add members').click()
  await dialog(page, 'Add members').getByLabel('Search organization members').waitFor()
  await shot(page, label + '-D04-add-members')
  await button(dialog(page, 'Add members'), 'Cancel').click()

  await button(main(page), 'Manage lead').click()
  await dialog(page, 'Manage department lead').getByLabel('Department lead').waitFor()
  await shot(page, label + '-D05-lead')
  await button(dialog(page, 'Manage department lead'), 'Cancel').click()

  await tab(page, 'Events').click()
  await main(page).getByText('Regional Founders Forum', { exact: true }).waitFor()
  await shot(page, label + '-D06-events')
  await button(main(page), 'Assign events').click()
  await dialog(page, 'Assign events').getByLabel('Search eligible events').waitFor()
  await shot(page, label + '-D06-assign-events')
  await button(dialog(page, 'Assign events'), 'Cancel').click()

  await button(main(page), 'Archive').click()
  await dialog(page, 'Archive department?').waitFor()
  await shot(page, label + '-archive-confirmation')
  await button(dialog(page, 'Archive department?'), 'Archive department').click()
  await button(main(page), 'Restore').waitFor()
  await shot(page, label + '-archived')
  done(width + 'px directory, detail, dialogs, members, leadership, events and archive fit')
  await context.close()
}

async function interactions() {
  const { context, page } = await open(1440, 1000)
  await view(page, 'Event Operations').waitFor()
  const container = main(page)
  assert.equal(await container.getByText(notice, { exact: true }).count(), 1)

  await container.getByLabel('Status', { exact: true }).selectOption('archived')
  assert.equal(await view(page, 'Finance and Administration').count(), 1)
  assert.equal(await view(page, 'Event Operations').count(), 0)
  await container.getByLabel('Search departments').fill('no matches at all')
  await container.getByRole('heading', { name: 'No departments match your filters' }).waitFor()
  await button(container, 'Clear filters').click()
  await view(page, 'Event Operations').waitFor()
  done('search, archive filter and no-results recovery')

  await button(container, 'New department').click()
  const sheet = dialog(page, 'New department')
  const name = sheet.getByLabel('Department name')
  await name.waitFor()
  await page.waitForFunction(() => document.activeElement?.matches('input[required]'))
  await page.keyboard.press('Shift+Tab')
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Close dialog')
  await page.keyboard.press('Shift+Tab')
  assert.equal(await page.evaluate(() => document.activeElement.textContent.trim()), 'Create department')
  await button(sheet, 'Create department').click()
  await sheet.getByRole('alert').getByText('Enter a department name.').waitFor()
  await name.fill(' EVENT    operations ')
  await button(sheet, 'Create department').click()
  await sheet.getByRole('alert').getByText('A department with this name already exists.').waitFor()
  await page.keyboard.press('Escape')
  const discard = dialog(page, 'Discard unsaved changes?')
  await discard.waitFor()
  await button(discard, 'Cancel').click()
  assert.equal(await name.inputValue(), ' EVENT    operations ')
  await button(sheet, 'Cancel').click()
  await button(discard, 'Discard changes').click()
  await sheet.waitFor({ state: 'hidden' })
  await page.waitForFunction(() => document.activeElement?.textContent.trim() === 'New department')
  done('required and duplicate validation, Escape, focus trap, discard confirmation and focus return')

  const longName = 'Worldwide-Production-Support-and-Cross-Department-Accessibility-Coordination-' + 'A'.repeat(19)
  await create(page, longName, 'Production support for workshops.')
  await view(page, longName).click()
  await heading(page, longName).waitFor()
  await page.setViewportSize({ width: 320, height: 820 })
  await page.waitForFunction(() => getComputedStyle(document.querySelector('main')).paddingLeft === '0px')
  await overflow(page, 'long department name at 320px')
  await page.setViewportSize({ width: 1440, height: 1000 })
  await button(container, 'Edit department').click()
  const edit = dialog(page, 'Edit department')
  await edit.getByLabel('Department name').fill('Technical Support')
  await edit.getByLabel('Responsibilities', { exact: true }).fill('Prepare audio and video for each session.')
  await button(edit, 'Save changes').click()
  await heading(page, 'Technical Support').waitFor()
  await container.getByText('Prepare audio and video for each session.', { exact: true }).waitFor()
  await container.getByText('Unassigned', { exact: true }).waitFor()
  done('create without a lead, long names at 320px and edit persisted between routes')

  await tab(page, 'Overview').focus()
  await page.keyboard.press('ArrowRight')
  await container.getByRole('heading', { name: 'No members assigned' }).waitFor()
  assert.equal(await tab(page, 'Members').getAttribute('aria-selected'), 'true')
  await button(container, 'Add members').click()
  const people = dialog(page, 'Add members')
  await people.getByLabel('Search organization members').fill('Jordan')
  await people.getByRole('checkbox', { name: /Jordan Okafor/ }).check()
  await people.getByLabel('Search organization members').fill('Amara')
  await people.getByRole('checkbox', { name: /Amara Bello/ }).check()
  await people.getByLabel('Responsibility for selected members').fill('Audio checks')
  await button(people, 'Add members').click()
  await container.getByText('Jordan Okafor', { exact: true }).waitFor()
  await container.getByText('Amara Bello', { exact: true }).waitFor()
  await button(container, 'Add members').click()
  assert.equal(await people.getByRole('checkbox', { name: /Jordan Okafor/ }).count(), 0)
  await button(people, 'Cancel').click()
  done('keyboard detail tabs, multi-select membership and duplicate eligibility')

  await button(container, 'Manage lead').click()
  const leadership = dialog(page, 'Manage department lead')
  const select = leadership.getByLabel('Department lead', { exact: true })
  await select.selectOption({ label: 'Jordan Okafor' })
  await button(leadership, 'Save lead').click()
  await container.getByText('Department lead updated.', { exact: true }).waitFor()
  await button(container, 'Manage lead').click()
  await select.selectOption({ label: 'Amara Bello' })
  await button(leadership, 'Save lead').click()
  await button(dialog(page, 'Replace department lead?'), 'Replace lead').click()
  await container.getByRole('listitem').filter({ hasText: 'Amara Bello' }).getByText('Lead', { exact: true }).waitFor()
  await button(container, 'Manage lead').click()
  await select.selectOption({ label: 'Unassigned' })
  await button(leadership, 'Save lead').click()
  await button(dialog(page, 'Remove department lead?'), 'Remove lead').click()
  await container.getByText('Department lead unassigned.', { exact: true }).waitFor()
  await button(container, 'Manage lead').click()
  await select.selectOption({ label: 'Amara Bello' })
  await button(leadership, 'Save lead').click()
  await button(container, 'Remove Amara Bello').click()
  const removal = dialog(page, 'Remove department member?')
  await removal.getByText(/lead position will become unassigned/).waitFor()
  await button(removal, 'Remove member').click()
  await container.getByText('Member removed. The department lead is now unassigned.', { exact: true }).waitFor()
  await container.getByText('Jordan Okafor', { exact: true }).waitFor()
  done('lead appoint, replace, remove and explicit vacancy when a lead leaves')

  await tab(page, 'Events').click()
  await container.getByRole('heading', { name: 'No events assigned' }).waitFor()
  await button(container, 'Assign events').click()
  const events = dialog(page, 'Assign events')
  assert.equal(await events.getByRole('checkbox', { name: /Partner Planning Retreat/ }).count(), 0)
  await events.getByLabel('Search eligible events').fill('Market')
  await events.getByRole('checkbox', { name: /City Makers Market/ }).check()
  await events.getByLabel('Search eligible events').fill('Forum')
  await events.getByRole('checkbox', { name: /Regional Founders Forum/ }).check()
  await button(events, 'Assign events').click()
  await container.getByText('City Makers Market', { exact: true }).waitFor()
  await container.getByText('Regional Founders Forum', { exact: true }).waitFor()
  await button(container, 'Assign events').click()
  assert.equal(await events.getByRole('checkbox', { name: /City Makers Market/ }).count(), 0)
  await button(events, 'Cancel').click()
  await button(container, 'Remove assignment for City Makers Market').click()
  await button(dialog(page, 'Remove event assignment?'), 'Remove assignment').click()
  await container.getByText('City Makers Market', { exact: true }).waitFor({ state: 'hidden' })
  await button(container, 'Assign events').click()
  await events.getByRole('checkbox', { name: /City Makers Market/ }).waitFor()
  await button(events, 'Cancel').click()
  done('event search, multiple assignments, archived and duplicate exclusion, and reversible removal')

  await button(container, 'Archive').click()
  await button(dialog(page, 'Archive department?'), 'Archive department').click()
  await button(container, 'Restore').waitFor()
  assert.equal(await button(container, 'Assign events').count(), 0)
  await container.getByText('Regional Founders Forum', { exact: true }).waitFor()
  await tab(page, 'Members').click()
  assert.equal(await button(container, 'Add members').count(), 0)
  await container.getByText('Jordan Okafor', { exact: true }).waitFor()
  await button(container, 'Restore').click()
  await button(container, 'Add members').waitFor()
  await tab(page, 'Overview').click()
  await container.getByText('Unassigned', { exact: true }).waitFor()
  done('archive blocks edits and preserves members, lead state and assignments through restore')

  await container.getByRole('link', { name: 'Departments', exact: true }).click()
  await view(page, 'Technical Support').waitFor()
  await page.getByRole('link', { name: 'Team', exact: true }).click()
  await heading(page, 'Team').waitFor()
  await page.getByRole('link', { name: 'Departments', exact: true }).click()
  await view(page, 'Technical Support').waitFor()
  await view(page, 'Technical Support').click()
  const switcher = page.getByRole('button', { name: /Switch workspace.*Review Workspace Alpha/ }).first()
  await switcher.click()
  await page.getByRole('menuitemradio', { name: /Review Workspace Beta/ }).click()
  await heading(page, 'Departments').waitFor()
  await view(page, 'Event Operations').waitFor()
  assert.equal(await view(page, 'Technical Support').count(), 0)
  done('preview state survives section navigation and resets on organization switch')

  await create(page, 'Only First Organizer')
  await page.getByRole('button', { name: 'Sign out', exact: true }).click()
  await page.waitForURL(base + '/login')
  await page.goto(base + route + '/sample-department-operations', { waitUntil: 'domcontentloaded' })
  await page.waitForURL(base + '/login')
  assert.equal(await page.getByText(notice, { exact: true }).count(), 0)
  done('signed-out department detail links require sign-in')
  await page.getByLabel('Email', { exact: true }).fill('second@example.test')
  await page.getByLabel('Password', { exact: true }).fill('fixture-password')
  await button(page, 'Sign in').click()
  await page.getByRole('link', { name: 'Departments', exact: true }).click()
  await view(page, 'Event Operations').waitFor()
  assert.equal(await view(page, 'Only First Organizer').count(), 0)
  assert.equal(await view(page, 'Technical Support').count(), 0)
  const stored = await page.evaluate(() => Object.entries(localStorage).map((entry) => entry.join(' ')).join('\n'))
  assert.doesNotMatch(stored, /Technical Support|Only First Organizer|sample-department|Regional Founders Forum/)
  assert.deepEqual(writes, [])
  done('identity change clears prototype state and prototype actions create no API writes or saved department data')
  await context.close()
}

async function operationsInteractions() {
  const { context, page } = await open(1440, 1000, demoRoute)

  await page.waitForURL(base + operationsRoute)
  const navigation = (name) => page.getByRole('navigation', { name: 'Demo workspace' }).getByRole('link', { name, exact: true })
  const link = (name) => main(page).getByRole('link', { name, exact: true })
  const identity = () => page.getByLabel('Viewing as')
  const title = 'Prepare the sponsor desk'
  const metric = (label) => main(page).getByRole('term').filter({ hasText: label }).locator('..').getByRole('definition')
  const readMetric = async (label) => Number(await metric(label).textContent())

  await heading(page, 'Operations Overview').waitFor({ timeout: 10000 }).catch(async (error) => {
    throw new Error(page.url() + '\n' + await page.locator('body').innerText() + '\n' + JSON.stringify(errors), { cause: error })
  })
  assert.equal(await readMetric('Active departments'), 6)
  assert.equal(await readMetric('Total staff'), 20)
  assert.equal(await readMetric('Active events'), 3)
  assert.equal(await readMetric('Total tasks'), 30)
  const initialPending = await readMetric('Pending approvals')
  const initialCompleted = await readMetric('Completed tasks')

  await navigation('Team').click()
  await main(page).getByLabel('Search staff').fill('Akosua')
  await main(page).getByLabel('Filter staff by department').selectOption('sample-production')
  await link('Akosua Boateng').click()
  await heading(page, 'Akosua Boateng').waitFor()
  await link('Event Operations').waitFor()
  await link('Technical Production').waitFor()
  await navigation('Team').click()
  await button(page, 'Invite staff').click()
  const invitation = dialog(page, 'Invite staff')
  await invitation.getByLabel('Full name').fill('Ama Test')
  await invitation.getByLabel('Email address').fill('ama@example.test')
  await invitation.getByRole('button', { name: 'Create simulated invitation' }).click()
  await main(page).getByText('ama@example.test', { exact: false }).waitFor()
  done('staff search, department filtering, multiple memberships and simulated invitation')

  await navigation('Tasks').click()
  await button(page, 'Create task').click()
  const editor = dialog(page, 'Create task')
  await editor.getByLabel('Task title').fill(title)
  await editor.getByLabel('Description and instructions').fill('Print a sign and bring spare badges.')
  await editor.getByLabel('Assignee').selectOption('sample-staff-1')
  await editor.getByLabel('Event').selectOption('sample-event-forum')
  await editor.getByLabel('Priority').selectOption('High')
  await editor.getByLabel('Due date').fill('2099-12-10')
  await editor.getByRole('button', { name: 'Create task' }).click()
  await heading(page, title).waitFor()
  await button(page, 'Edit task').click()
  const edit = dialog(page, 'Edit task')
  await edit.getByLabel('Priority').selectOption('Urgent')
  await edit.getByRole('button', { name: 'Save task' }).click()
  await main(page).getByText('Urgent', { exact: true }).waitFor()
  await navigation('Tasks').click()
  await main(page).getByLabel('Search tasks').fill(title)
  await main(page).getByLabel('Task department filter').selectOption('none')
  await button(page, 'Board').click()
  await link(title).waitFor()
  done('task creation and editing, direct assignment, search, filters and Kanban')

  await identity().selectOption('sample-staff-1')
  await navigation('My Tasks').click()
  await link(title).click()
  await button(page, 'Start task').click()
  await main(page).getByLabel('Progress update').fill('Picked up the printed signs.')
  await button(page, 'Post progress update').click()
  await main(page).getByText('Progress update: Picked up the printed signs.').waitFor()
  await main(page).getByLabel('New checklist item').fill('Pack spare badges')
  await button(page, 'Add item').click()
  await main(page).getByRole('checkbox', { name: 'Pack spare badges' }).check()
  async function submit(action, description) {
    await button(page, action).click()
    const form = dialog(page, 'Submit work for review')
    await form.getByLabel('Submitted work description').fill(description)
    await form.getByLabel('Simulated attachment names').fill('handoff.pdf')
    await form.getByRole('button', { name: 'Send for review' }).click()
    await main(page).getByText('In Review', { exact: true }).waitFor()
  }
  await submit('Submit for review', 'First delivery is ready.')
  await navigation('Operations Overview').click()
  assert.equal(await readMetric('Total tasks'), 31)
  assert.equal(await readMetric('Pending approvals'), initialPending + 1)
  await navigation('Approvals').click()
  await link(title).click()
  await main(page).getByText('handoff.pdf', { exact: true }).waitFor()
  assert.equal(await button(page, 'Approve').count(), 0)
  await identity().selectOption('sample-person-nadia')
  await main(page).getByLabel('Reviewer comments').fill('Include the staffing plan in the handoff.')
  await button(page, 'Request changes').click()
  await main(page).getByText('Include the staffing plan in the handoff.', { exact: true }).waitFor()
  await identity().selectOption('sample-staff-1')
  await navigation('My Tasks').click()
  await link(title).click()
  await main(page).getByText('Reviewer feedback', { exact: true }).waitFor()
  await submit('Resubmit for review', 'Staffing plan added.')
  await identity().selectOption('sample-person-nadia')
  await navigation('Events').click()
  await link('Ghana Business and Innovation Summit').click()
  await button(page, 'Operations').click()
  const eventPending = await readMetric('Pending approvals')
  const readiness = await metric('Overall readiness').textContent()
  await page.getByRole('region', { name: 'Pending approvals' }).getByRole('link', { name: title, exact: true }).click()
  await button(page, 'Approve').click()
  await link('Open task').click()
  await main(page).getByText('Completed', { exact: true }).waitFor()
  await navigation('Events').click()
  await link('Ghana Business and Innovation Summit').click()
  await button(page, 'Operations').click()
  assert.equal(await readMetric('Pending approvals'), eventPending - 1)
  assert.ok(parseInt(await metric('Overall readiness').textContent()) > parseInt(readiness))
  await link('Technical Production').click()
  await heading(page, 'Technical Production').waitFor()
  await navigation('Operations Overview').click()
  assert.equal(await readMetric('Completed tasks'), initialCompleted + 1)
  assert.equal(await readMetric('Pending approvals'), initialPending)
  await identity().selectOption('sample-staff-1')
  await navigation('My Tasks').click()
  await page.getByRole('region', { name: 'Completed history' }).getByRole('link', { name: title, exact: true }).waitFor()
  done('staff progress, review, revision, resubmission, approval and cross-module metric updates')

  await page.setViewportSize({ width: 320, height: 820 })
  await navigation('Tasks').click()
  await button(page, 'Board').click()
  await overflow(page, 'operations mobile board')
  await button(page, 'Reset demo').click()
  assert.equal(await readMetric('Total tasks'), 30)
  await page.getByRole('link', { name: 'Exit demo', exact: true }).click()
  await page.waitForURL(base + '/organizer')
  await main(page).getByRole('region', { name: 'Sample operations summary' }).waitFor()
  assert.deepEqual(writes, [])
  assert.deepEqual(errors, [])
  done('mobile navigation and scrollable board, reset, no observed backend writes or page errors')
  await context.close()
}
async function financeInteractions() {
  const { context, page } = await open(1440, 1000, demoRoute)

  const workspace = (name) => page.getByRole('navigation', { name: 'Demo workspace' }).getByRole('link', { name, exact: true })
  const section = (name) => page.getByRole('navigation', { name: 'Finance sections' }).getByRole('link', { name, exact: true })
  const identity = page.getByLabel('Viewing as')
  const metric = async (label) => {
    const text = await main(page).getByRole('term').filter({ hasText: label }).locator('..').getByRole('definition').textContent()
    return Number(text.replace(/[^\d.-]/g, ''))
  }
  const setEvent = (id) => main(page).getByLabel('Finance event').selectOption(id)
  const summit = 'sample-event-forum'
  const showcase = 'sample-event-showcase'
  const department = 'sample-production'
  const financeDepartment = 'sample-finance'
  const requestTitle = 'Rent a backup stage monitor'
  const realExpense = 'Rehearsal materials'

  await workspace('Finance').click()
  await heading(page, 'Financial Overview').waitFor()
  assert.equal(await metric('Total budget'), 182000)
  assert.equal(await metric('Received revenue'), 84500)
  assert.equal(await metric('Expected revenue'), 56000)
  await setEvent(showcase)
  await section('Budget Management').click()
  await button(page, 'Create event budget').click()
  const budgetForm = dialog(page, 'Create event budget')
  await budgetForm.getByLabel('Total budget (GHS)').fill('10000.50')
  await budgetForm.getByRole('button', { name: 'Add allocation' }).click()
  await budgetForm.getByLabel('Department', { exact: true }).selectOption(department)
  await budgetForm.getByLabel('Category', { exact: true }).selectOption('Production')
  await budgetForm.getByLabel('Allocation amount (GHS)').fill('12000')
  await budgetForm.getByRole('button', { name: 'Save budget' }).click()
  await budgetForm.getByRole('alert').getByText('Allocations must fit within the event budget.').waitFor()
  await budgetForm.getByLabel('Allocation amount (GHS)').fill('4500.25')
  await budgetForm.getByRole('button', { name: 'Save budget' }).click()
  await button(page, 'Edit budget').click()
  const budgetEdit = dialog(page, 'Edit budget')
  await budgetEdit.getByLabel('Total budget (GHS)').fill('11000.50')
  await budgetEdit.getByRole('button', { name: 'Save budget' }).click()
  await section('Financial Overview').click()
  assert.equal(await metric('Total budget'), 11000.5)
  done('create and edit an event budget with department and category allocations and validation')

  await setEvent(summit)
  const actualBefore = await metric('Actual expenses')
  const committedBefore = await metric('Outstanding commitments')
  const availableBefore = await metric('Available balance')
  await section('Expense Requests').click()
  await identity.selectOption('sample-staff-1')
  await button(page, 'Request funds').click()
  const requestForm = dialog(page, 'Request funds')
  await requestForm.getByLabel('Description').fill(requestTitle)
  await requestForm.getByLabel('Department', { exact: true }).selectOption(department)
  await requestForm.getByLabel('Category', { exact: true }).selectOption('Production')
  await requestForm.getByLabel('Amount (GHS)').fill('1250.75')
  await requestForm.getByRole('button', { name: 'Submit request' }).click()
  await button(page, requestTitle).click()
  const details = dialog(page, 'Expense request details')
  assert.equal(await details.getByRole('button', { name: 'Approve request' }).count(), 0)
  await details.getByRole('button', { name: 'Close dialog' }).click()
  await identity.selectOption('sample-person-nadia')
  await button(page, requestTitle).click()
  await details.getByLabel('Review comment').fill('Use the confirmed supplier quote.')
  await details.getByRole('button', { name: 'Approve request' }).click()
  await details.getByText('Use the confirmed supplier quote.').waitFor()
  await details.getByRole('button', { name: 'Close dialog' }).click()
  await section('Financial Overview').click()
  assert.equal(await metric('Actual expenses'), actualBefore)
  assert.equal(await metric('Outstanding commitments'), committedBefore + 1250.75)
  assert.equal(await metric('Available balance'), availableBefore - 1250.75)

  await section('Expense Requests').click()
  await button(page, requestTitle).click()
  await details.getByRole('button', { name: 'Record payment' }).click()
  await details.getByText('Paid', { exact: true }).waitFor()
  assert.equal(await details.getByRole('button', { name: 'Record payment' }).count(), 0)
  await details.getByRole('button', { name: 'Close dialog' }).click()
  await button(page, 'Print check-in badges and desk signs').click()
  await details.getByLabel('Review comment').fill('Use the remaining stock.')
  await details.getByRole('button', { name: 'Reject request' }).click()
  await details.getByText('Use the remaining stock.').waitFor()
  await details.getByRole('button', { name: 'Close dialog' }).click()

  await section('Financial Overview').click()
  assert.equal(await metric('Actual expenses'), actualBefore + 1250.75)
  assert.equal(await metric('Outstanding commitments'), committedBefore)
  assert.equal(await metric('Available balance'), availableBefore - 1250.75)
  done('staff request, management approval and rejection, and approved-to-paid reconciliation')

  await section('Expenses').click()
  await button(page, 'Record expense').click()
  const expenseForm = dialog(page, 'Record expense')
  await expenseForm.getByLabel('Description').fill(realExpense)
  await expenseForm.getByLabel('Department', { exact: true }).selectOption(department)
  await expenseForm.getByLabel('Category', { exact: true }).selectOption('Production')
  await expenseForm.getByLabel('Amount (GHS)').fill('200')
  await expenseForm.getByRole('button', { name: 'Record expense' }).click()
  await page.getByLabel('Search expenses').fill(realExpense)
  await page.getByLabel('Expense department filter').selectOption(department)
  await page.getByLabel('Expense category filter').selectOption('Production')
  await page.getByLabel('Expense source filter').selectOption('direct')
  await button(page, 'Edit expense ' + realExpense).click()
  const expenseEdit = dialog(page, 'Edit expense')
  await expenseEdit.getByLabel('Amount (GHS)').fill('250')
  await expenseEdit.getByRole('button', { name: 'Save expense' }).click()
  await page.getByRole('table', { name: 'Recorded expenses' }).getByText(/250\.00/).waitFor()
  done('record, edit, search and filter paid expenses')

  await section('Revenue Management').click()
  const receivedBefore = await metric('Received revenue')
  const expectedBefore = await metric('Expected revenue')
  await button(page, 'Add revenue').click()
  const revenueForm = dialog(page, 'Add revenue')
  await revenueForm.getByLabel('Description').fill('Supporting sponsor payment')
  await revenueForm.getByLabel('Department', { exact: true }).selectOption(financeDepartment)
  await revenueForm.getByLabel('Revenue source').selectOption('Sponsorship')
  await revenueForm.getByLabel('Amount (GHS)').fill('7800.25')
  await revenueForm.getByRole('button', { name: 'Save revenue' }).click()
  assert.equal(await metric('Expected revenue'), expectedBefore + 7800.25)
  assert.equal(await metric('Received revenue'), receivedBefore)
  const revenueRow = page.getByRole('row').filter({ hasText: 'Supporting sponsor payment' })
  await revenueRow.getByRole('button', { name: 'Record receipt' }).click()
  await dialog(page, 'Record receipt').getByRole('button', { name: 'Confirm receipt' }).click()
  assert.equal(await metric('Expected revenue'), expectedBefore)
  assert.equal(await metric('Received revenue'), receivedBefore + 7800.25)
  await section('Financial Reports').click()
  await page.getByRole('table', { name: 'Budget versus actual' }).getByText(/37,900\.75/).waitFor()
  await page.getByRole('table', { name: 'Departmental spending' }).getByText(/1,500\.75/).waitFor()
  await page.getByRole('table', { name: 'Event profitability' }).getByText(/54,399\.50/).waitFor()
  done('expected and received revenue and all three live financial reports')

  await workspace('Events').click()
  await main(page).getByRole('link', { name: 'Ghana Business and Innovation Summit', exact: true }).click()
  await button(page, 'Finance').click()
  assert.equal(await metric('Actual expenses'), actualBefore + 1500.75)
  await main(page).getByRole('link', { name: 'Financial reports', exact: true }).click()
  assert.equal(await page.getByLabel('Finance event').inputValue(), summit)
  await page.setViewportSize({ width: 320, height: 820 })
  await overflow(page, 'finance mobile reports')
  await workspace('Finance').click()
  await button(page, 'Reset demo').click()
  assert.equal(await metric('Total budget'), 182000)
  assert.equal(await metric('Actual expenses'), 50400)
  assert.equal(await metric('Outstanding commitments'), 22500)
  assert.equal(await metric('Received revenue'), 84500)
  assert.deepEqual(writes, [])
  assert.deepEqual(errors, [])
  done('event Finance tab, event-filtered links, mobile reports, shared reset and no observed backend writes')
  await context.close()
}
async function procurementInteractions() {
  const { page, context } = await open(1440, 1000, demoRoute)

  const workspace = (name) => page.getByRole('navigation', { name: 'Demo workspace' }).getByRole('link', { name, exact: true })
  const section = (name) => page.getByRole('navigation', { name: 'Procurement sections' }).getByRole('link', { name, exact: true })
  const anchor = (name) => main(page).getByRole('link', { name, exact: true })
  const identity = page.getByLabel('Viewing as')
  const metric = async (label) => {
    const text = await main(page).getByRole('term').filter({ hasText: label }).locator('..').getByRole('definition').textContent()
    return Number(text.replace(/[^\d.-]/g, ''))
  }
  const summit = 'sample-event-forum'
  const summitName = 'Ghana Business and Innovation Summit'
  const title = 'Hire conference recording kits'
  const manager = 'sample-person-nadia'
  await workspace('Procurement').click()
  await heading(page, 'Procurement Overview').waitFor()
  assert.equal(await metric('Active suppliers'), 10)
  assert.equal(await metric('Open purchase orders'), 1)
  assert.equal(await metric('Outstanding deliveries'), 1)
  assert.equal(await metric('Outstanding payments'), 4000)
  await section('Vendor Directory').click()
  await main(page).getByLabel('Search suppliers').fill('Tema Route')
  await main(page).getByLabel('Supplier category').selectOption('Logistics')
  await anchor('Tema Route Logistics').click()
  await main(page).getByText('sales-8@suppliers.example.test', { exact: true }).waitFor()
  await main(page).getByRole('region', { name: 'Associated events' }).getByRole('link', { name: 'City Makers Market' }).waitFor()
  await page.getByRole('table', { name: 'Supplier order history' }).getByText(/PO-001/).waitFor()
  await button(page, 'Edit supplier').click()
  const vendorForm = dialog(page, 'Edit supplier')
  await vendorForm.getByLabel('Contact name').fill('Kojo Quaye')
  await vendorForm.getByRole('button', { name: 'Save supplier' }).click()
  await main(page).getByText('Kojo Quaye', { exact: true }).waitFor()
  done('supplier directory search, profile, event association and transaction history')

  await workspace('Finance').click()
  await main(page).getByLabel('Finance event').selectOption(summit)
  const before = {
    actual: await metric('Actual expenses'), commitments: await metric('Outstanding commitments'),
    available: await metric('Available balance'),
  }
  await workspace('Procurement').click()
  await main(page).getByLabel('Procurement event').selectOption(summit)
  await section('Procurement Requests').click()
  await identity.selectOption('sample-staff-1')
  await button(page, 'Create procurement request').click()
  const request = dialog(page, 'Create procurement request')
  await request.getByLabel('Request title').fill(title)
  await request.getByLabel('Department', { exact: true }).selectOption('sample-production')
  await request.getByLabel('Service category').selectOption('Audiovisual')
  await request.getByLabel('Quantity').fill('5')
  await request.getByLabel('Estimated total (GHS)').fill('8000')
  await request.getByLabel('Required date').fill('2099-08-10')
  await request.getByLabel('Specifications or instructions').fill('Include five microphones and cables.')
  await request.getByRole('button', { name: 'Submit procurement request' }).click()
  await anchor(title).click()
  await anchor('Akosua Boateng').waitFor()
  await anchor('Technical Production').waitFor()
  assert.equal(await button(page, 'Approve procurement request').count(), 0)
  await identity.selectOption(manager)
  await main(page).getByLabel('Review comment').fill('Equipment list confirmed.')
  await button(page, 'Approve procurement request').click()
  await main(page).getByText('Equipment list confirmed.', { exact: true }).waitFor()
  await anchor('Compare supplier quotations').click()

  for (const [vendor, price, date, terms] of [
    ['sample-supplier-1', '8100', '2099-08-09', 'Pay within 7 days.'],
    ['sample-supplier-8', '7800.50', '2099-08-08', '30% deposit and balance on delivery.'],
  ]) {
    await button(page, 'Record quotation').click()
    const quote = dialog(page, 'Record quotation')
    await quote.getByLabel('Supplier').selectOption(vendor)
    await quote.getByLabel('Quoted total (GHS)').fill(price)
    await quote.getByLabel('Quoted delivery date').fill(date)
    await quote.getByLabel('Payment terms').fill(terms)
    await quote.getByRole('button', { name: 'Save quotation' }).click()
  }
  const comparison = page.getByRole('table', { name: 'Supplier quotation comparison' })
  assert.equal(await comparison.getByRole('row').count(), 3)
  await comparison.getByRole('row').filter({ hasText: 'Kantamanto Event Audio' }).getByRole('button', { name: 'Select supplier' }).click()
  await comparison.getByText('Preferred supplier').waitFor()
  const quotePage = page.url()
  await workspace('Finance').click()
  await main(page).getByLabel('Finance event').selectOption(summit)
  assert.equal(await metric('Outstanding commitments'), before.commitments)
  assert.equal(await metric('Actual expenses'), before.actual)
  await page.goBack()
  await page.goBack()
  await page.waitForURL(quotePage)
  await button(page, 'Create purchase order').click()
  assert.equal(await button(page, 'Create purchase order').count(), 0)
  await anchor('View PO-002').click()
  await anchor('View event finances').click()
  assert.equal(await metric('Outstanding commitments'), before.commitments + 7800.5)
  assert.equal(await metric('Actual expenses'), before.actual)
  assert.equal(await metric('Available balance'), before.available - 7800.5)
  done('staff request, management approval, multiple quote comparison, supplier selection and one purchase commitment')

  await workspace('Procurement').click()
  await section('Delivery Tracking').click()
  const orderTitle = 'PO-002 · ' + title
  await anchor(orderTitle).click()
  async function delivery(quantity) {
    await button(page, 'Record delivery').click()
    const sheet = dialog(page, 'Record delivery')
    await sheet.getByLabel('Quantity delivered').fill(quantity)
    await sheet.getByRole('button', { name: 'Record delivery' }).click()
  }
  await delivery('2')
  await main(page).getByText('Partially delivered', { exact: true }).waitFor()
  await delivery('3')
  await main(page).getByText('5 of 5 units', { exact: true }).waitFor()
  assert.equal(await button(page, 'Record delivery').count(), 0)
  await main(page).getByRole('region', { name: orderTitle }).getByRole('link', { name: 'Vendor payments' }).click()

  async function payment(amount, testInvalid = false) {
    await button(page, 'Record vendor payment').click()
    const sheet = dialog(page, 'Record vendor payment')
    if (testInvalid) {
      await sheet.getByLabel('Payment amount (GHS)').fill('8000')
      await sheet.getByRole('button', { name: 'Record vendor payment' }).click()
      await sheet.getByRole('alert').waitFor()
    }
    await sheet.getByLabel('Payment amount (GHS)').fill(amount)
    await sheet.getByRole('button', { name: 'Record vendor payment' }).click()
  }
  await payment('2500.25', true)
  await anchor('View event finances').click()
  assert.equal(await metric('Outstanding commitments'), before.commitments + 5300.25)
  assert.equal(await metric('Actual expenses'), before.actual + 2500.25)
  assert.equal(await metric('Available balance'), before.available - 7800.5)
  const financeNav = page.getByRole('navigation', { name: 'Finance sections' })
  await financeNav.getByRole('link', { name: 'Expenses', exact: true }).click()
  await main(page).getByLabel('Expense source filter').selectOption('purchase')
  const expenseTable = page.getByRole('table', { name: 'Recorded expenses' })
  assert.equal(await expenseTable.getByRole('row').count(), 2)
  await expenseTable.getByRole('link', { name: 'View order payments' }).click()
  await payment('5300.25')
  await main(page).getByText('Closed', { exact: true }).waitFor()
  assert.equal(await button(page, 'Record vendor payment').count(), 0)
  await anchor('View event finances').click()
  assert.equal(await metric('Outstanding commitments'), before.commitments)
  assert.equal(await metric('Actual expenses'), before.actual + 7800.5)
  assert.equal(await metric('Available balance'), before.available - 7800.5)
  await financeNav.getByRole('link', { name: 'Financial Reports' }).click()
  await page.getByRole('table', { name: 'Departmental spending' }).getByRole('row').filter({ hasText: 'Technical Production' }).getByText(/7,800\.50/).waitFor()
  done('partial and complete deliveries, partial and full payments, financial reconciliation and overpayment validation')

  await workspace('Procurement').click()
  await section('Procurement Requests').click()
  await anchor('Supply sponsor wayfinding boards').click()
  await main(page).getByLabel('Review comment').fill('Reuse the existing signs.')
  await button(page, 'Reject procurement request').click()
  await main(page).getByText('Reuse the existing signs.', { exact: true }).waitFor()
  await workspace('Events').click()
  await anchor(summitName).click()
  await button(page, 'Procurement').click()
  assert.equal(await metric('Open purchase orders'), 0)
  await main(page).getByRole('region', { name: 'Manage event procurement' }).getByRole('link', { name: 'Purchase Orders' }).click()
  assert.equal(await main(page).getByLabel('Procurement event').inputValue(), summit)
  await page.setViewportSize({ width: 320, height: 820 })
  await overflow(page, 'procurement mobile purchase orders')
  await button(page, 'Reset demo').click()
  await main(page).getByText('No purchase orders match this view.', { exact: true }).waitFor()
  await workspace('Finance').click()
  assert.equal(await metric('Actual expenses'), 50400)
  assert.equal(await metric('Outstanding commitments'), 22500)
  assert.deepEqual(writes, [])
  assert.deepEqual(errors, [])
  done('rejection, event Procurement tab, mobile navigation, shared reset and no observed backend writes')
  await context.close()
}
async function logisticsInteractions() {
  const { page, context } = await open(1440, 1000, demoRoute)

  const workspace = (name) => page.getByRole('navigation', { name: 'Demo workspace' }).getByRole('link', { name, exact: true })
  const section = (name) => page.getByRole('navigation', { name: 'Logistics sections' }).getByRole('link', { name, exact: true })
  const link = (name) => main(page).getByRole('link', { name, exact: true })
  const region = (name) => main(page).getByRole('region', { name, exact: true })
  const metric = async (label) => {
    const text = await main(page).getByRole('term').filter({ hasText: label }).locator('..').getByRole('definition').textContent()
    return Number(text.replace(/[^\d.-]/g, ''))
  }
  const inDays = (days) => {
    const date = new Date()
    date.setDate(date.getDate() + days)
    return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-')
  }
  const summit = 'sample-event-forum'
  const market = 'sample-event-market'
  const summitName = 'Ghana Business and Innovation Summit'
  const marketName = 'City Makers Market'
  const filter = (value) => page.getByLabel('Logistics event').selectOption(value)
  async function eventTab(name) {
    await workspace('Events').click()
    await link(name).click()
    await button(page, 'Logistics').click()
    await region('Manage event logistics').waitFor()
  }
  const eventSection = (name) => region('Manage event logistics').getByRole('link', { name, exact: true })

  await workspace('Logistics').click()
  await heading(page, 'Logistics Overview').waitFor()
  assert.equal(await metric('Upcoming supplier deliveries'), 1)
  await section('Resource Management').click()
  await page.getByLabel('Search resources').fill('conference chairs')
  await page.getByLabel('Resource category').selectOption('Furniture')
  await page.getByLabel('Availability on').fill(inDays(8))
  await button(page, 'Stackable conference chairs').click()
  const inventory = dialog(page, 'Stackable conference chairs')
  await inventory.getByText(/80 available on/).waitFor()
  await inventory.getByRole('button', { name: 'Edit resource' }).click()
  const editStock = dialog(page, 'Edit resource')
  await editStock.getByLabel('Serviceable quantity').fill('319')
  await editStock.getByRole('button', { name: 'Save resource' }).click()
  await editStock.getByRole('alert').getByText(/already reserved/).waitFor()
  await editStock.getByRole('button', { name: 'Close dialog' }).click()
  await inventory.getByRole('button', { name: 'Close dialog' }).click()

  await section('Resource Allocation').click()
  await filter(market)
  await button(page, 'Allocate resource').click()
  const reservation = dialog(page, 'Allocate resource')
  await reservation.getByLabel('Resource', { exact: true }).selectOption('sample-logistics-chairs')
  await reservation.getByLabel('Department', { exact: true }).selectOption('sample-event-operations')
  await reservation.getByLabel('Quantity').fill('81')
  await reservation.getByLabel('Start date').fill(inDays(10))
  await reservation.getByLabel('End date').fill(inDays(11))
  await reservation.getByRole('button', { name: 'Save allocation' }).click()
  await reservation.getByRole('alert').getByText('Only 80 units are available across these dates.').waitFor()
  await reservation.getByLabel('Quantity').fill('80')
  await reservation.getByRole('button', { name: 'Save allocation' }).click()
  const newlyAllocated = page.getByRole('table', { name: 'Resource allocations' }).getByRole('row').filter({ hasText: 'Stackable conference chairs' })
  await newlyAllocated.waitFor()
  await newlyAllocated.getByRole('checkbox', { name: 'Staged Stackable conference chairs' }).check()
  await newlyAllocated.getByRole('button', { name: 'Release' }).click()
  await dialog(page, 'Release resource allocation?').getByRole('button', { name: 'Release allocation' }).click()
  await newlyAllocated.waitFor({ state: 'detached' })
  done('inventory search, dated availability, overlap and stock validation, allocation staging and release')

  await eventTab(summitName)
  const readinessBefore = await metric('Logistics readiness')
  await eventSection('Venue Management').click()
  await region('Venue profiles').getByText('480 people').waitFor()
  await button(page, 'Book event hall').click()
  const venue = dialog(page, 'Book event hall')
  await venue.getByLabel('Hall').selectOption('sample-hall-harbour')
  await venue.getByLabel('Expected attendance').fill('490')
  await venue.getByLabel('Booking start date').fill(inDays(9))
  await venue.getByLabel('Booking end date').fill(inDays(10))
  await venue.getByRole('button', { name: 'Save booking' }).click()
  await venue.getByRole('alert').getByText(/hall capacity of 480/).waitFor()
  await venue.getByLabel('Expected attendance').fill('90')
  await venue.getByRole('button', { name: 'Save booking' }).click()
  await venue.getByRole('alert').getByText(/overlapping dates/).waitFor()
  await venue.getByLabel('Hall').selectOption('sample-hall-coast')
  await venue.getByRole('button', { name: 'Save booking' }).click()
  await region('Booking schedule').getByText(/90 attendees/).waitFor()
  await page.getByRole('checkbox', { name: 'Sign off stage and seating plan' }).check()
  await page.getByRole('checkbox', { name: 'Test backup power and Wi-Fi' }).check()
  await page.getByRole('checkbox', { name: 'Confirm workshop layout' }).check()
  await page.getByRole('checkbox', { name: 'Test presentation equipment' }).check()
  assert.equal(await region('Booking schedule').getByText('Venue ready', { exact: true }).count(), 2)
  await eventTab(summitName)
  assert.ok(await metric('Logistics readiness') > readinessBefore)
  done('venue profiles and hall capacity, overlap rejection, booking and venue readiness')

  await eventSection('Transport Management').click()
  await button(page, 'Schedule transport').click()
  const trip = dialog(page, 'Schedule transport')
  await trip.getByLabel('Trip name').fill('Crew transfer to Harbour Hall')
  await trip.getByLabel('Vehicle').selectOption('Sprinter passenger van')
  await trip.getByLabel('Driver').selectOption('sample-person-jordan')
  await trip.getByLabel('Pickup location').fill('Accra crew meeting point')
  await trip.getByLabel('Destination').fill('Harbour Hall')
  await trip.getByLabel('Pickup time').fill(inDays(8) + 'T08:00')
  await trip.getByLabel('Expected arrival').fill(inDays(8) + 'T09:00')
  await trip.getByRole('button', { name: 'Save transport' }).click()
  await trip.getByRole('alert').getByText(/vehicle or driver already has a trip/).waitFor()
  await trip.getByLabel('Pickup time').fill(inDays(8) + 'T09:00')
  await trip.getByLabel('Expected arrival').fill(inDays(8) + 'T10:00')
  await trip.getByRole('button', { name: 'Save transport' }).click()
  const tripRow = page.getByRole('table', { name: 'Transport schedule' }).getByRole('row').filter({ hasText: 'Crew transfer to Harbour Hall' })
  await tripRow.getByRole('button', { name: 'Start trip' }).click()
  await tripRow.getByText('In transit', { exact: true }).waitFor()
  await tripRow.getByRole('button', { name: 'Confirm arrival' }).click()
  await tripRow.getByText('Arrived', { exact: true }).waitFor()
  done('transport scheduling, vehicle and driver conflict checks, dispatch and confirmed arrival')

  await section('Event-Day Operations').click()
  await button(page, 'Add setup checkpoint').click()
  const check = dialog(page, 'Add setup checkpoint')
  await check.getByLabel('Checkpoint name').fill('Unlock the crew gate')
  await check.getByLabel('Scheduled time').fill(inDays(8) + 'T06:00')
  await check.getByLabel('Responsible staff').selectOption('sample-person-jordan')
  await check.getByLabel('Department', { exact: true }).selectOption('sample-event-operations')
  await check.getByRole('button', { name: 'Save checkpoint' }).click()
  await page.getByRole('checkbox', { name: 'Unlock the crew gate' }).check()
  await button(page, 'Report incident').click()
  const incident = dialog(page, 'Report incident')
  await incident.getByLabel('Incident name').fill('Loading bay signage displaced')
  await incident.getByLabel('Severity').selectOption('Urgent')
  await incident.getByLabel('What happened?').fill('Temporary signage shifted during unload.')
  await incident.getByRole('button', { name: 'Save incident' }).click()
  const entry = region('Incident log').getByRole('listitem').filter({ hasText: 'Loading bay signage displaced' })
  await entry.getByRole('button', { name: 'Resolve incident' }).click()
  const resolve = dialog(page, 'Resolve incident')
  await resolve.getByLabel('Resolution notes').fill('Signs secured in the marked positions.')
  await resolve.getByRole('button', { name: 'Mark resolved' }).click()
  await entry.getByText('Resolved', { exact: true }).waitFor()
  await filter(market)
  const taskLink = region('Linked event tasks').getByRole('link', { name: 'Publish the venue run of show' })
  await taskLink.click()
  await region('Submission history').getByRole('link', { name: /Pending/ }).click()
  await button(page, 'Approve').click()
  await page.goBack()
  await page.goBack()
  const tasks = region('Linked event tasks').getByRole('listitem').filter({ hasText: 'Publish the venue run of show' })
  await tasks.getByText('Completed', { exact: true }).waitFor()
  done('event-day checkpoints, incident report and resolution, and live existing Task status')

  await eventTab(marketName)
  const marketReadiness = await metric('Logistics readiness')
  const financeLink = eventSection('Event finances')
  await financeLink.click()
  const before = { actual: await metric('Actual expenses'), commitments: await metric('Outstanding commitments') }
  await eventTab(marketName)
  const order = main(page).getByRole('table', { name: 'Upcoming supplier deliveries' }).getByRole('link', { name: /PO-001/ })
  await order.click()
  await button(page, 'Record delivery').click()
  const delivery = dialog(page, 'Record delivery')
  await delivery.getByLabel('Quantity delivered').fill('7')
  await delivery.getByRole('button', { name: 'Record delivery' }).click()
  await main(page).getByText('12 of 12 units', { exact: true }).waitFor()
  await eventTab(marketName)
  assert.equal(await metric('Upcoming supplier deliveries'), 0)
  assert.ok(await metric('Logistics readiness') > marketReadiness)
  await financeLink.click()
  assert.equal(await metric('Actual expenses'), before.actual)
  assert.equal(await metric('Outstanding commitments'), before.commitments)
  await page.setViewportSize({ width: 320, height: 820 })
  await workspace('Logistics').click()
  await overflow(page, 'logistics mobile overview')
  await button(page, 'Reset demo').click()
  assert.equal(await metric('Upcoming supplier deliveries'), 1)
  assert.deepEqual(writes, [])
  assert.deepEqual(errors, [])
  done('event Logistics, linked Procurement delivery, unchanged finances, mobile layout and shared reset')
  await context.close()
}
async function analyticsInteractions() {
  const { page, context } = await open(1440, 1000, demoRoute)

  const workspace = (name) => page.getByRole('navigation', { name: 'Demo workspace' }).getByRole('link', { name, exact: true })
  const section = (name) => page.getByRole('navigation', { name: 'Analytics sections' }).getByRole('link', { name, exact: true })
  const analyticsNav = () => workspace('Analytics & Reports').click()
  const link = (name) => main(page).getByRole('link', { name, exact: true })
  const metric = async (label) => {
    const text = await main(page).getByRole('term').filter({ hasText: label }).locator('..').getByRole('definition').textContent()
    return Number(text.replace(/[^\d.-]/g, ''))
  }
  const summit = 'sample-event-forum'
  const market = 'sample-event-market'
  const summitName = 'Ghana Business and Innovation Summit'
  const marketName = 'City Makers Market'
  const eventFilter = () => page.getByLabel('Analytics event')
  const table = (name) => page.getByRole('table', { name, exact: true })

  await analyticsNav()
  await heading(page, 'Executive Overview').waitFor()
  assert.equal(await metric('Total events'), 3)
  assert.equal(await metric('Total revenue'), 84500)
  assert.equal(await metric('Total expenditure'), 50400)
  const allRegistrations = await metric('Total registrations')
  assert.ok(allRegistrations > 0)
  await main(page).getByText('Simulated history.', { exact: true }).waitFor()
  await page.getByRole('img', { name: 'Simulated registrations and attendance by registration cohort' }).waitFor()
  await eventFilter().selectOption(summit)
  assert.equal(await metric('Total events'), 1)
  assert.ok(await metric('Total registrations') < allRegistrations)
  await page.getByLabel('From date').fill('2099-01-01')
  await page.getByLabel('To date').fill('2098-01-01')
  await main(page).getByRole('alert').getByText('Choose a To date on or after the From date.').waitFor()
  await page.getByLabel('To date').fill('2099-12-31')
  assert.equal(await metric('Total registrations'), 0)
  assert.equal(await metric('Total events'), 0)
  await section('Attendee Analytics').click()
  assert.equal(await eventFilter().inputValue(), summit)
  assert.equal(await page.getByLabel('From date').inputValue(), '2099-01-01')
  await main(page).getByText('No registration cohorts match the selected dates.', { exact: true }).waitFor()
  await button(page, 'Clear filters').click()
  await table('Age groups').waitFor()
  const countries = table('Attendee country')
  const countryCounts = async () => (await countries.locator('tbody td:nth-child(2)').allTextContents())
    .reduce((total, value) => total + Number(value.replace(/[^0-9]/g, '')), 0)
  await countries.getByRole('rowheader', { name: 'Ghana', exact: true }).waitFor()
  assert.equal(await countryCounts(), allRegistrations)
  await eventFilter().selectOption(summit)
  assert.ok(await countryCounts() < allRegistrations)
  await button(page, 'Clear filters').click()
  await table('Registration sources').waitFor()
  await section('Event Analytics').click()
  assert.equal(await table('Event performance comparison').getByRole('row').count(), 4)
  done('executive and attendee trends, event comparison, live filters, invalid ranges and empty states')

  await section('Financial Analytics').click()
  const actual = await metric('Actual expenditure')
  const commitments = await metric('Outstanding commitments')
  const vendorPayments = await metric('Outstanding vendor payments')
  await page.getByLabel('From date').fill('2099-01-01')
  assert.equal(await metric('Actual expenditure'), 0)
  assert.equal(await metric('Outstanding commitments'), commitments)
  await button(page, 'Clear filters').click()
  await link('Outstanding vendor payments').click()
  await link('PO-001 · Transport modular vendor stalls').click()
  await button(page, 'Record vendor payment').click()
  const payment = dialog(page, 'Record vendor payment')
  await payment.getByLabel('Payment amount (GHS)').fill('1250.50')
  await payment.getByRole('button', { name: 'Record vendor payment' }).click()
  await analyticsNav()
  await section('Financial Analytics').click()
  assert.equal(await metric('Actual expenditure'), actual + 1250.5)
  assert.equal(await metric('Outstanding commitments'), commitments - 1250.5)
  assert.equal(await metric('Outstanding vendor payments'), vendorPayments - 1250.5)
  done('Procurement payments refresh financial analytics and period filters preserve current commitments')

  await section('Partnership Analytics').click()
  const sponsorRevenue = await metric('Sponsorship received')
  assert.ok(await metric('Active sponsors') > 0)
  await table('Sponsorship package performance').waitFor()
  await workspace('Finance').click()
  await page.getByRole('navigation', { name: 'Finance sections' }).getByRole('link', { name: 'Revenue Management' }).click()
  await table('Revenue records').getByRole('row').filter({ hasText: 'Showcase supporting sponsor' }).getByRole('button', { name: 'Record receipt' }).click()
  await dialog(page, 'Record receipt').getByRole('button', { name: 'Confirm receipt' }).click()
  await analyticsNav()
  await section('Partnership Analytics').click()
  assert.equal(await metric('Sponsorship received'), sponsorRevenue + 30000)
  await table('Sponsorship package performance').getByRole('row').filter({ hasText: 'Supporting partner' }).getByText(/30,000\.00/).waitFor()
  done('Finance receipt updates sponsorship totals and linked package performance')

  await section('Operational Analytics').click()
  const pending = await metric('Pending approvals')
  const completion = await metric('Task completion rate')
  await link('Pending approvals').click()
  await link('Publish the venue run of show').click()
  await button(page, 'Approve').click()
  await analyticsNav()
  await section('Operational Analytics').click()
  assert.equal(await metric('Pending approvals'), pending - 1)
  assert.ok(await metric('Task completion rate') > completion)
  await table('Staff workload').waitFor()
  const readiness = page.getByRole('progressbar', { name: summitName + ' readiness' })
  const readinessBefore = Number(await readiness.getAttribute('value'))
  await workspace('Logistics').click()
  await page.getByRole('navigation', { name: 'Logistics sections' }).getByRole('link', { name: 'Resource Allocation' }).click()
  await page.getByRole('checkbox', { name: 'Staged Stackable conference chairs' }).check()
  await analyticsNav()
  await section('Operational Analytics').click()
  assert.ok(Number(await readiness.getAttribute('value')) > readinessBefore)
  await table('Resource utilization').waitFor()
  done('shared Tasks, Approvals, Team and Logistics refresh operational analytics')

  await workspace('Events').click()
  await link(marketName).click()
  await button(page, 'Analytics').click()
  await table('Event performance comparison').waitFor()
  assert.equal(await table('Event performance comparison').getByRole('row').count(), 2)
  await link('Open event reports').click()
  assert.equal(await eventFilter().inputValue(), market)
  const template = page.getByLabel('Template', { exact: true })
  assert.equal(await template.getByRole('option').count(), 7)
  for (const name of ['Executive Event Report', 'Financial Performance Report', 'Attendance Report', 'Department Performance Report',
    'Sponsorship Report', 'Procurement Report', 'Post-Event Evaluation Report']) {
    await template.selectOption(name)
    await table(name).waitFor()
  }
  await template.selectOption('Attendance Report')
  await page.getByLabel('Registration source').selectOption('Partner referral')
  const downloadWait = page.waitForEvent('download')
  await button(page, 'Download CSV').click()
  const download = await downloadWait
  assert.equal(download.suggestedFilename(), 'attendance-report.csv')
  const csv = fs.readFileSync(await download.path(), 'utf8')
  assert.match(csv, /"Event","Registrations","Attended","No-shows"/)
  assert.match(csv, /"City Makers Market"/)
  assert.doesNotMatch(csv, /Ghana Business and Innovation Summit/)
  assert.equal(csv.split('\r\n').length, 2)
  await page.evaluate(() => {
    window.print = () => { document.body.dataset.testPrinted = 'yes' }
  })
  await button(page, 'Print report').click()
  assert.equal(await page.locator('body').getAttribute('data-test-printed'), 'yes')
  await page.emulateMedia({ media: 'print' })
  assert.equal(await table('Attendance Report').isVisible(), true)
  assert.equal(await page.getByRole('navigation', { name: 'Demo workspace' }).isVisible(), false)
  assert.equal(await button(page, 'Print report').isVisible(), false)
  await page.emulateMedia({ media: 'screen' })
  await page.getByLabel('From date').fill('2099-01-01')
  await main(page).getByText('No report rows match these filters.', { exact: true }).waitFor()
  assert.equal(await button(page, 'Download CSV').isDisabled(), true)
  await button(page, 'Clear filters').click()
  await page.setViewportSize({ width: 320, height: 820 })
  await overflow(page, 'analytics mobile report preview')
  await analyticsNav()
  await button(page, 'Reset demo').click()
  assert.equal(await metric('Total registrations'), allRegistrations)
  assert.equal(await metric('Total revenue'), 84500)
  assert.equal(await metric('Total expenditure'), 50400)
  assert.deepEqual(writes, [])
  assert.deepEqual(errors, [])
  done('event tab, seven report previews, filtered CSV, print layout, mobile preview and shared reset')
  await context.close()
}
async function unifiedInteractions() {
  const { page, context } = await open(1440, 1000, '/login', false)
  const navigation = (name) => page.locator('aside').getByRole('link', { name, exact: true })
  const link = (name) => main(page).getByRole('link', { name, exact: true })
  const eventTabs = () => main(page).getByRole('navigation', { name: 'Sample event features' })
  const scenario = () => main(page).getByRole('region', { name: 'Sample event scenario' })
  const task = 'Order-specific sample follow-up'

  await page.getByLabel('Email', { exact: true }).fill('fixture@example.test')
  await page.getByLabel('Password', { exact: true }).fill('fixture-password')
  await button(page, 'Sign in').click()
  await page.waitForURL(base + '/organizer')
  await main(page).getByRole('region', { name: 'Sample operations summary' }).waitFor()
  for (const name of ['Dashboard', 'Events', 'People', 'Partners', 'Team', 'Departments', 'Tasks', 'My Tasks', 'Approvals',
    'Finance', 'Procurement', 'Logistics', 'Analytics & Reports', 'My Invitations', 'Settings']) {
    assert.equal(await navigation(name).count(), 1)
  }
  await navigation('Events').click()
  assert.equal(await link('Ghana Business and Innovation Summit').count(), 0)
  await main(page).getByRole('link', { name: /^Live Summit/ }).click()
  await heading(page, 'Live Summit').waitFor()
  await main(page).getByRole('link', { name: 'Edit event', exact: true }).first().click()
  await page.getByLabel('Event name', { exact: false }).fill('Live Summit updated')
  await button(page, 'Save changes').click()
  await heading(page, 'Live Summit updated').waitFor()
  assert.equal(liveWrites.length, 1)
  assert.equal(liveWrites[0].body.name, 'Live Summit updated')
  for (const name of ['Overview', 'Registrations', 'Check-in', 'Attendees', 'Networking', 'Agenda', 'Speakers', 'Exhibitors', 'Partners', 'Invitations']) {
    await button(main(page), name).first().waitFor()
  }

  for (const name of ['Operations', 'Finance', 'Procurement', 'Logistics', 'Analytics']) {
    await eventTabs().getByRole('button', { name, exact: true }).click()
    await scenario().getByText('Ghana Business and Innovation Summit', { exact: true }).first().waitFor()
    await heading(page, 'Live Summit updated').waitFor()
  }
  await button(main(page), 'Overview').click()
  await scenario().waitFor({ state: 'detached' })
  await main(page).getByText('Live API fixture description', { exact: true }).first().waitFor()
  await navigation('Events').click()
  await main(page).getByRole('link', { name: /^Live Forum/ }).click()
  await eventTabs().getByRole('button', { name: 'Operations' }).click()
  await scenario().getByText('City Makers Market', { exact: true }).first().waitFor()
  await page.goto(base + '/organizer/events/fixture-event-private?tab=finance', { waitUntil: 'domcontentloaded' })
  await heading(page, "You don't manage this event").waitFor()
  assert.equal(await eventTabs().count(), 0)
  done('standard login, live Events and update, original tabs, isolated event scenarios and denied event access')

  await navigation('Team').click()
  await heading(page, 'Team').waitFor()
  await main(page).getByText('Live Fixture Member', { exact: false }).first().waitFor()
  await button(main(page), 'Invite someone').first().waitFor()
  await link('Sample staffing').click()
  await main(page).getByLabel('Search staff').fill('Akosua')
  await link('Akosua Boateng').click()
  await heading(page, 'Akosua Boateng').waitFor()
  await link('Technical Production').waitFor()
  assert.equal(await main(page).getByText('Live Fixture Member', { exact: false }).count(), 0)
  await link('Organization members').click()
  await main(page).getByText('Live Fixture Member', { exact: false }).first().waitFor()
  done('live Team membership and invitations alongside clearly labeled sample staffing')

  await navigation('Events').click()
  await main(page).getByRole('link', { name: /^Live Summit updated/ }).click()
  await eventTabs().getByRole('button', { name: 'Operations' }).click()
  await scenario().getByText('Ghana Business and Innovation Summit', { exact: true }).first().waitFor()
  await navigation('Tasks').click()
  await button(page, 'Create task').click()
  const form = dialog(page, 'Create task')
  await form.getByLabel('Task title').fill(task)
  await form.getByLabel('Description and instructions').fill('Temporary event scenario only.')
  await form.getByLabel('Assignee').selectOption('sample-person-nadia')
  await form.getByLabel('Event').selectOption('sample-event-forum')
  await form.getByRole('button', { name: 'Create task' }).click()
  await heading(page, task).waitFor()
  await link('Ghana Business and Innovation Summit').click()
  await page.waitForURL(base + '/organizer/events/fixture-event-one?tab=operations')
  await scenario().getByRole('link', { name: task, exact: true }).first().click()
  await button(page, 'Start task').click()
  await button(page, 'Submit for review').click()
  const submission = dialog(page, 'Submit work for review')
  await submission.getByLabel('Submitted work description').fill('Scenario report is ready.')
  await submission.getByRole('button', { name: 'Send for review' }).click()
  await main(page).getByLabel('Viewing as').selectOption('sample-person-jordan')
  await navigation('Approvals').click()
  await link(task).click()
  await button(page, 'Approve').click()
  await main(page).getByText('Approved', { exact: true }).first().waitFor()
  assert.equal(liveWrites.length, 1)

  await page.setViewportSize({ width: 320, height: 820 })
  await button(page, 'More menu').click()
  const menu = dialog(page, 'Organizer menu')
  const analyticsLink = menu.getByRole('link', { name: 'Analytics & Reports', exact: true })
  await analyticsLink.waitFor()
  assert.equal(await analyticsLink.count(), 1)
  await menu.getByRole('link', { name: 'Finance', exact: true }).click()
  await heading(page, 'Financial Overview').waitFor()
  await overflow(page, 'unified finance mobile')
  await page.setViewportSize({ width: 1440, height: 1000 })
  const switcher = page.getByRole('button', { name: /Switch workspace.*Review Workspace Alpha/ }).first()
  await switcher.click()
  await page.getByText('Review Workspace Beta', { exact: true }).first().click()
  await page.getByRole('button', { name: /Switch workspace.*Review Workspace Beta/ }).first().waitFor()
  await navigation('Tasks').click()
  await heading(page, 'Tasks').waitFor()
  await main(page).getByLabel('Search tasks').fill(task)
  assert.equal(await link(task).count(), 0)
  await button(page, 'Reset demo').click()
  await main(page).getByLabel('Viewing as').waitFor()
  assert.deepEqual(writes, [])
  assert.deepEqual(errors, [])
  done('task and real event linkage, mobile destinations, workspace isolation and no synthetic backend writes')
  await context.close()
}
// B05: live Event Operations, Operations Overview and dashboard summary.
async function liveOperationsInteractions() {
  const past = '2020-01-01'
  const future = '2099-01-01'
  const ids = (n) => '42000000-0000-4000-8000-0000000001' + String(n).padStart(2, '0')
  const [deptVenue, deptGuest, deptMarketing, deptBeta] = [1, 2, 3, 4].map(ids)
  const [t1, t2, t3, t4, t5, t6, t7] = [10, 11, 12, 13, 14, 15, 16].map(ids)
  const pendingId = ids(20)
  const department = (id, name, org = orgAlpha) => ({ id, organization_id: org, name, description: '', responsibilities: '', archived_at: null })
  departmentRows.push(department(deptVenue, 'Venue operations'), department(deptGuest, 'Guest services'),
    department(deptMarketing, 'Marketing'), department(deptBeta, 'Beta logistics', orgBeta))
  departmentMembers.push(
    { organization_id: orgAlpha, department_id: deptVenue, user_id: uid, responsibility: 'Venue lead', is_lead: true },
    { organization_id: orgAlpha, department_id: deptVenue, user_id: liveMember, responsibility: 'Ushers', is_lead: false })
  departmentEvents.push({ organization_id: orgAlpha, department_id: deptVenue, event_id: departmentEvent },
    { organization_id: orgAlpha, department_id: deptGuest, event_id: departmentEvent })
  const task = (id, title, fields, org = orgAlpha) => ({ id, organization_id: org, title, description: 'Never read by operations views',
    department_id: null, assignee_id: null, event_id: null, priority: 'Normal', due_date: null, status: 'To Do', ...fields })
  taskRows.push(
    task(t1, 'Confirm stage layout', { department_id: deptVenue, assignee_id: liveMember, event_id: departmentEvent, due_date: past, status: 'In Progress' }),
    task(t2, 'Brief ushers', { department_id: deptVenue, assignee_id: uid, event_id: departmentEvent, due_date: future, status: 'Completed' }),
    task(t3, 'Print badges', { department_id: deptVenue, assignee_id: liveMember, event_id: departmentEvent, due_date: future, status: 'In Review' }),
    task(t4, 'Order signage', { event_id: departmentEvent, due_date: '2098-06-01' }),
    task(t5, 'Archive report', { event_id: opsArchivedEvent, assignee_id: uid, status: 'Completed' }),
    task(t6, 'Plan budget', { department_id: deptMarketing, assignee_id: uid, due_date: past }),
    task(t7, 'Beta setup', { department_id: deptBeta, event_id: opsBetaEvent }, orgBeta))
  submissions.push({ id: pendingId, task_id: t3, organization_id: orgAlpha, version: 1, description: 'Badge proof',
    supporting_links: [], submitted_by: liveMember, submitted_at: '2026-12-06T10:00:00Z', status: 'Pending',
    reviewed_by: null, reviewed_at: null, feedback: null })
  taskActivity.push(
    { id: ids(30), task_id: t1, message: 'Moved to In Progress', actor_id: liveMember, created_at: '2026-12-05T09:00:00Z' },
    { id: ids(31), task_id: t3, message: 'Submitted work for review', actor_id: liveMember, created_at: '2026-12-06T10:00:00Z' },
    { id: ids(32), task_id: t6, message: 'Created task', actor_id: uid, created_at: '2026-12-01T08:00:00Z' },
    { id: ids(33), task_id: t7, message: 'Beta activity', actor_id: uid, created_at: '2026-12-07T08:00:00Z' })

  const region = (scope, name) => scope.getByRole('region', { name, exact: true })
  const metrics = (scope) => scope.locator('dl').first().evaluate((list) => Object.fromEntries([...list.children]
    .map((item) => [item.querySelector('dt').textContent.trim(), item.querySelector('dd').textContent.trim()])))
  const item = (scope, text) => scope.getByRole('listitem').filter({ hasText: text })
  const links = (scope) => scope.getByRole('link').allTextContents()
  const href = (scope, name) => scope.getByRole('link', { name, exact: true }).first().getAttribute('href')

  const owner = await open(1440, 1000, '/organizer')
  const { page } = owner
  const summary = region(main(page), 'Operations summary')
  await summary.locator('dl').waitFor()
  assert.deepEqual(await metrics(summary), { 'Active departments': '3', 'Task completion': '33%', 'Overdue tasks': '2', 'Pending approvals': '1' })
  assert.equal(await region(main(page), 'Sample operations summary').count(), 0)
  assert.equal(await href(summary, 'Pending approvals'), '/organizer/approvals')
  assert.equal(await page.locator('aside').getByRole('link', { name: 'Operations Overview', exact: true }).count(), 1)
  done('dashboard summary shows live metrics and replaces the sample summary')

  await summary.getByRole('link', { name: 'Open Operations Overview', exact: true }).click()
  await heading(page, 'Operations Overview').waitFor()
  await main(page).locator('dl').first().waitFor()
  assert.deepEqual(await metrics(main(page)), {
    'Active departments': '3', 'Organization staff': '4', 'Active events': '6', 'Total tasks': '6',
    'Tasks in progress': '1', 'Overdue tasks': '2', 'Pending approvals': '1', 'Completed tasks': '2',
  })
  const performance = region(main(page), 'Department performance')
  await item(performance, 'Venue operations').getByText('33% · 1/3 complete', { exact: true }).waitFor()
  await item(performance, 'Marketing').getByText('0% · 0/1 complete', { exact: true }).waitFor()
  await item(performance, 'Guest services').getByText('No tasks yet', { exact: true }).waitFor()
  assert.equal(await href(performance, 'Venue operations'), '/organizer/departments/' + deptVenue)
  const deadlines = region(main(page), 'Upcoming deadlines')
  assert.deepEqual(await links(deadlines), ['Order signage', 'Live departments event', 'Print badges', 'Live departments event'])
  assert.equal(await href(deadlines, 'Live departments event'), '/organizer/events/' + departmentEvent)
  const recent = region(main(page), 'Recent operational activity')
  assert.deepEqual(await links(recent), ['Print badges', 'Confirm stage layout', 'Plan budget'])
  assert.equal(await href(recent, 'Print badges'), '/organizer/tasks/' + t3)
  assert.equal(taskReads.some((url) => url.pathname.endsWith('organization_task_checklist')), false)
  assert.ok(taskReads.filter((url) => url.pathname.endsWith('organization_tasks')).every((url) => !url.searchParams.get('select').includes('description')))
  done('Operations Overview: organization metrics, department completion, deadlines and activity from live records')

  const readsBefore = taskReads.length
  await page.goto(base + '/organizer/events/' + departmentEvent + '?tab=operations', { waitUntil: 'domcontentloaded' })
  const ops = region(main(page), 'Event operations')
  await ops.locator('dl').waitFor()
  assert.deepEqual(await metrics(ops), { 'Task completion': '25%', 'Event tasks': '4', 'Pending approvals': '1', 'Overdue deliverables': '1' })
  await ops.getByText(/does not measure overall event readiness/).waitFor()
  const assigned = region(ops, 'Assigned departments')
  await item(assigned, 'Venue operations').getByText('Lead: Fixture Organizer', { exact: true }).waitFor()
  await item(assigned, 'Venue operations').getByText('33% · 1/3 complete', { exact: true }).waitFor()
  await item(assigned, 'Guest services').getByText('No tasks yet', { exact: true }).waitFor()
  assert.equal(await assigned.getByText('Marketing').count(), 0)
  const staff = region(ops, 'Department staff')
  await staff.getByText('Fixture Organizer (Lead)', { exact: false }).waitFor()
  await staff.getByText('· Ushers', { exact: true }).waitFor()
  const assignees = region(ops, 'Task assignees')
  await item(assignees, 'Live Fixture Member').getByText('2 open · 2 total', { exact: true }).waitFor()
  await item(assignees, 'Fixture Organizer').getByText('0 open · 1 total', { exact: true }).waitFor()
  await region(ops, 'Individual event access').getByText('Event Manager Fixture', { exact: true }).waitFor()
  assert.deepEqual(await links(region(ops, 'Overdue deliverables')), ['Confirm stage layout'])
  assert.deepEqual(await links(region(ops, 'Completed tasks')), ['Brief ushers'])
  assert.deepEqual((await links(region(ops, 'Event tasks'))).sort(), ['Brief ushers', 'Confirm stage layout', 'Order signage', 'Print badges'])
  assert.deepEqual(await links(region(ops, 'Recent operational activity')), ['Print badges', 'Confirm stage layout'])
  const approvals = region(ops, 'Pending approvals')
  await approvals.getByText('Version 1 · Live Fixture Member', { exact: true }).waitFor()
  assert.equal(await href(approvals, 'Print badges'), '/organizer/approvals/' + pendingId)
  assert.equal(await href(region(ops, 'Event tasks'), 'Order signage'), '/organizer/tasks/' + t4)
  const eventReads = taskReads.slice(readsBefore)
  assert.ok(eventReads.some((url) => url.pathname.endsWith('organization_task_submissions')))
  for (const url of eventReads.filter((read) => read.pathname.endsWith('organization_tasks'))) {
    assert.equal(url.searchParams.get('event_id'), 'eq.' + departmentEvent)
  }
  for (const url of eventReads.filter((read) => !read.pathname.endsWith('organization_tasks'))) {
    assert.match(url.searchParams.get('task_id') ?? '', /^in\.\(/)
  }
  assert.equal(eventReads.some((url) => url.pathname.endsWith('organization_task_checklist')), false)
  if (!production) {
    const sampleTabs = main(page).getByRole('navigation', { name: 'Sample event features' })
    assert.equal(await sampleTabs.getByRole('button', { name: 'Operations', exact: true }).count(), 0)
    assert.equal(await region(main(page), 'Sample event scenario').count(), 0)
  }
  await approvals.getByRole('link', { name: 'Print badges', exact: true }).click()
  await page.waitForURL(base + '/organizer/approvals/' + pendingId)
  done('Event Operations: event-scoped departments, leads, staff kinds, deadlines, approvals and activity with real links')

  await page.goto(base + '/organizer/events/' + opsEmptyEvent + '?tab=operations', { waitUntil: 'domcontentloaded' })
  await ops.locator('dl').waitFor()
  assert.deepEqual(await metrics(ops), { 'Task completion': 'No tasks', 'Event tasks': '0', 'Pending approvals': '0', 'Overdue deliverables': '0' })
  for (const text of ['No departments are assigned to this event.', 'No department staff for this event.', 'No tasks are linked to this event.',
    'No staff have individual access to this event.', 'No submissions are awaiting review.', 'No task activity for this event yet.']) {
    await ops.getByText(text, { exact: true }).waitFor()
  }
  await page.goto(base + '/organizer/events/' + opsArchivedEvent + '?tab=operations', { waitUntil: 'domcontentloaded' })
  await ops.getByText('This event is archived. Its operational records are read-only.', { exact: true }).waitFor()
  assert.deepEqual(await links(region(ops, 'Completed tasks')), ['Archive report'])
  assert.equal(await ops.getByRole('button').count(), 0)
  done('empty event shows no tasks rather than 0%, and an archived event is read-only')

  await page.setViewportSize({ width: 320, height: 820 })
  await page.goto(base + '/organizer/events/' + departmentEvent + '?tab=operations', { waitUntil: 'domcontentloaded' })
  await ops.locator('dl').waitFor()
  await overflow(page, 'event operations 320')
  await page.goto(base + '/organizer/operations', { waitUntil: 'domcontentloaded' })
  await heading(page, 'Operations Overview').waitFor()
  await main(page).locator('dl').first().waitFor()
  await overflow(page, 'operations overview 320')
  await button(page, 'More menu').click()
  await dialog(page, 'Organizer menu').getByRole('link', { name: 'Operations Overview', exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 1440, height: 1000 })
  done('phone layouts fit and the More drawer links Operations Overview')

  taskApiUnavailable = true
  await page.reload({ waitUntil: 'domcontentloaded' })
  await main(page).getByRole('alert').getByText(/Could not load operational records/).waitFor()
  assert.equal(await main(page).locator('dl').count(), 0)
  taskApiUnavailable = false
  await button(main(page), 'Retry').click()
  await main(page).locator('dl').first().waitFor()
  done('a backend failure shows an error with Retry, never sample figures')

  await page.getByRole('button', { name: /Switch workspace.*Review Workspace Alpha/ }).first().click()
  await page.getByText('Review Workspace Beta', { exact: true }).first().click()
  await page.getByRole('button', { name: /Switch workspace.*Review Workspace Beta/ }).first().waitFor()
  await heading(page, 'Operations Overview').waitFor()
  await region(main(page), 'Department performance').getByRole('link', { name: 'Beta logistics', exact: true }).waitFor()
  assert.equal((await metrics(main(page)))['Total tasks'], '1')
  assert.equal(await main(page).getByRole('link', { name: 'Venue operations', exact: true }).count(), 0)
  assert.deepEqual(await links(region(main(page), 'Recent operational activity')), ['Beta setup'])
  done('organization switching shows only the selected organization’s operations')

  if (!production) {
    const before = taskReads.length
    await page.goto(base + '/organizer/sample-operations', { waitUntil: 'domcontentloaded' })
    await heading(page, 'Operations Overview').waitFor()
    await main(page).getByLabel('Viewing as').waitFor()
    assert.equal(await main(page).getByText('Confirm stage layout').count(), 0)
    assert.equal(taskReads.length, before)
    await page.goto(base + '/organizer/events/' + departmentEvent + '?tab=finance', { waitUntil: 'domcontentloaded' })
    await region(main(page), 'Sample event scenario').waitFor()
    assert.equal(await region(main(page), 'Event operations').count(), 0)
    done('sample operations stay on their own routes and never read live tasks')
  } else {
    for (const file of fs.readdirSync('dist/assets').filter((name) => name.endsWith('.js'))) {
      assert.doesNotMatch(fs.readFileSync(path.join('dist/assets', file), 'utf8'),
        /sample-department-organization|sample-task-|Accra Events Collective|Regional Founders Forum|\/organizer\/sample-operations|Sample operations summary/)
    }
    done('production bundle contains no sample operations data')
  }
  await owner.context.close()

  const manager = await open(1440, 1000, '/organizer/events/' + departmentEvent + '?tab=operations', uid3)
  const managerPage = manager.page
  const managerOps = region(main(managerPage), 'Event operations')
  await managerOps.locator('dl').waitFor()
  assert.deepEqual(await metrics(managerOps), { 'Task completion': '25%', 'Event tasks': '4', 'Pending approvals': '1', 'Overdue deliverables': '1' })
  const restricted = 'Department rosters and leads are visible to organization owners and administrators.'
  await region(managerOps, 'Department staff').getByText(restricted, { exact: true }).waitFor()
  await region(managerOps, 'Assigned departments').getByText(restricted, { exact: true }).waitFor()
  await item(region(managerOps, 'Assigned departments'), 'Venue operations').getByText('33% · 1/3 complete', { exact: true }).waitFor()
  assert.equal(await managerOps.getByText(/^Lead/).count(), 0)
  assert.equal(operationReads.some((read) => read === uid3 + ' organization_department_members'), false)
  await managerPage.goto(base + '/organizer/events/' + individualEvent + '?tab=operations', { waitUntil: 'domcontentloaded' })
  await heading(managerPage, "You don't manage this event").waitFor()
  assert.equal(await region(main(managerPage), 'Event operations').count(), 0)
  assert.equal(operationReads.includes('rpc:event_team_list:' + individualEvent), false)
  await managerPage.goto(base + '/organizer/operations', { waitUntil: 'domcontentloaded' })
  await heading(managerPage, 'Operations Overview').waitFor()
  await main(managerPage).getByText('Showing departments, tasks and approvals for the events you manage, plus tasks assigned to you.', { exact: true }).waitFor()
  await main(managerPage).locator('dl').first().waitFor()
  assert.deepEqual(await metrics(main(managerPage)), {
    'Active departments': '2', 'Organization staff': '4', 'Active events': '1', 'Total tasks': '4',
    'Tasks in progress': '1', 'Overdue tasks': '1', 'Pending approvals': '1', 'Completed tasks': '1',
  })
  assert.equal(await main(managerPage).getByRole('link', { name: 'Marketing', exact: true }).count(), 0)
  assert.equal(await main(managerPage).getByText('Plan budget').count(), 0)
  done('event manager: only managed events’ records, restricted rosters and leads, unmanaged event denied')
  await manager.context.close()

  assert.deepEqual(writes, [])
  assert.deepEqual(errors, [])
  done('no backend writes and no page errors')
}

async function liveApprovalInteractions() {
  const taskId = '42000000-0000-4000-8000-000000000050'
  const title = 'Confirm venue handoff'
  const link = 'https://docs.example.org/handoff'
  const feedback = 'Add the venue contact.'
  taskRows.push({ id: taskId, organization_id: orgAlpha, title, description: 'Prepare the handoff.',
    assignee_id: uid, department_id: '', event_id: '', priority: 'High', due_date: '', status: 'In Progress' })
  const employee = await open(1440, 1000, '/organizer/my-tasks/' + taskId)
  const reviewer = await open(1440, 1000, '/organizer/approvals', uid2)
  const { page } = employee
  const reviewPage = reviewer.page
  const submissionForm = dialog(page, 'Submit work for review')

  await heading(reviewPage, 'Approvals').waitFor()
  await main(reviewPage).getByText('No submissions in this queue.').waitFor()
  await button(page, 'Submit for review').click()
  await submissionForm.getByLabel('Submitted work description').fill('The first handoff.')
  await submissionForm.getByLabel('Supporting links').fill('https://docs.example.org/handoff?token=secret')
  await button(submissionForm, 'Send for review').click()
  await submissionForm.getByText('Use valid HTTPS supporting links.').waitFor()
  await submissionForm.getByLabel('Supporting links').fill(link)
  await button(submissionForm, 'Send for review').click()
  const history = main(page).getByRole('region', { name: 'Submission history' })
  await history.getByRole('link', { name: /Version 1.*Pending/ }).click()
  await main(page).getByText('Another authorized reviewer must review your submission.').waitFor()
  assert.equal(await button(page, 'Approve').count(), 0)
  const material = main(page).getByRole('link', { name: link, exact: true })
  assert.equal(await material.getAttribute('href'), link)
  assert.equal(await material.getAttribute('rel'), 'noopener noreferrer')
  done('submitter sees supporting materials and self-review controls stay hidden')

  await reviewPage.reload({ waitUntil: 'domcontentloaded' })
  await main(reviewPage).getByRole('button', { name: /Pending.*1/ }).waitFor()
  await main(reviewPage).getByRole('link', { name: title, exact: true }).click()
  await button(reviewPage, 'Request changes').click()
  await main(reviewPage).getByText('Enter reviewer comments describing the changes required.').waitFor()
  await reviewPage.getByLabel('Reviewer comments').fill(feedback)
  await button(reviewPage, 'Request changes').click()
  await main(reviewPage).getByText(feedback, { exact: true }).waitFor()
  await page.goto(base + '/organizer/my-tasks/' + taskId)
  await main(page).getByText(feedback, { exact: true }).waitFor()
  await button(page, 'Resubmit for review').click()
  await submissionForm.getByLabel('Submitted work description').fill('The handoff includes the contact.')
  await button(submissionForm, 'Send for review').click()
  await history.getByRole('link', { name: /Version 2.*Pending/ }).waitFor()
  await history.getByRole('link', { name: /Version 1.*Changes Requested/ }).waitFor()
  done('review revision, feedback and version history')

  await reviewPage.goto(base + '/organizer/approvals')
  await main(reviewPage).getByRole('link', { name: title, exact: true }).click()
  await button(reviewPage, 'Approve').click()
  await main(reviewPage).getByText('Approved', { exact: true }).first().waitFor()
  await main(reviewPage).getByRole('link', { name: 'Open task' }).click()
  await main(reviewPage).getByText('Completed', { exact: true }).waitFor()
  assert.equal(submissions.length, 2)
  assert.equal(submissions[1].description, 'The first handoff.')
  assert.equal(submissions[1].feedback, feedback)
  assert.equal(submissions[0].reviewed_by, uid2)
  if (!production) {
    const count = submissions.length
    await reviewPage.goto(base + '/organizer/sample-approvals')
    await main(reviewPage).getByLabel('Viewing as').waitFor()
    assert.equal(await main(reviewPage).getByRole('link', { name: title, exact: true }).count(), 0)
    assert.equal(submissions.length, count)
  }
  assert.deepEqual(writes, [])
  assert.deepEqual(errors, [])
  done('approval completes the task and sample approvals remain isolated')
  await employee.context.close()
  await reviewer.context.close()
}

async function liveTaskInteractions() {
  departmentRows.push({ id: taskDepartment, organization_id: orgAlpha, name: 'Venue operations', archived_at: null })
  departmentMembers.push({ department_id: taskDepartment, organization_id: orgAlpha, user_id: uid })
  taskEventStaff.set(departmentEvent, [liveMember])
  taskRows.push({ id: otherTask, organization_id: orgAlpha, title: 'Another staff member’s task', status: 'To Do',
    assignee_id: liveMember, department_id: '', event_id: '', priority: 'Normal', due_date: '' })
  taskApiUnavailable = true
  const { context, page } = await open(1440, 1000, '/organizer/tasks')
  const link = (name) => main(page).getByRole('link', { name, exact: true })
  const nav = (name) => page.locator('aside').getByRole('link', { name, exact: true })
  await main(page).getByText(/Could not load tasks/).waitFor()
  assert.equal(await main(page).getByLabel('Viewing as').count(), 0)
  taskApiUnavailable = false
  await button(page, 'Retry').click()
  await heading(page, 'Tasks').waitFor()
  await button(page, 'Board').click()
  await page.getByLabel('Task board').waitFor()
  await button(page, 'Create task').click()
  const create = dialog(page, 'Create task')
  await create.getByLabel('Task title').fill('Prepare assignment handoff')
  await create.getByLabel('Description and instructions').fill('Confirm the venue and staffing plan.')
  const assignee = create.getByLabel('Assignee')
  const event = create.getByLabel('Event')
  await assignee.locator('option[value="' + liveMember + '"]').waitFor({ state: 'attached' })
  await assignee.selectOption(liveMember)
  await event.selectOption(individualEvent)
  await create.getByText('Choose an eligible staff member or clear the individual assignment.').waitFor()
  assert.equal(await button(create, 'Create task').isDisabled(), true)
  assert.equal(taskWrites.length, 0)
  await event.selectOption(departmentEvent)
  await assignee.locator('option[value="' + uid + '"]').waitFor({ state: 'attached' })
  await create.getByLabel('Department').selectOption(taskDepartment)
  await create.getByText('Choose an eligible staff member or clear the individual assignment.').waitFor()
  assert.equal(await button(create, 'Create task').isDisabled(), true)
  await assignee.selectOption(uid)
  assert.equal(await assignee.locator('option[value="' + liveMember + '"]').count(), 0)
  await create.getByLabel('Priority').selectOption('Urgent')
  await create.getByLabel('Due date').fill('2099-03-01')
  const member = departmentMembers.pop()
  await button(create, 'Create task').click()
  await create.getByText('Choose a staff member in the selected department.').waitFor()
  assert.equal(taskRows.length, 1)
  departmentMembers.push(member)
  await button(create, 'Create task').click()
  await button(create, 'Saving…').waitFor()
  await heading(page, 'Prepare assignment handoff').waitFor()
  const taskId = taskWrites[1].p_task_id
  assert.deepEqual(taskWrites[1].p_payload, {
    title: 'Prepare assignment handoff', description: 'Confirm the venue and staffing plan.',
    departmentId: taskDepartment, personId: uid, eventId: departmentEvent, priority: 'Urgent', due: '2099-03-01',
  })
  await main(page).getByText('Created task', { exact: true }).waitFor()
  await button(page, 'Edit task').click()
  const edit = dialog(page, 'Edit task')
  assert.equal(await edit.getByLabel('Event').isDisabled(), true)
  await edit.getByLabel('Priority').selectOption('High')
  taskMutationDenied = true
  await button(edit, 'Save task').click()
  await edit.getByText(/You do not have permission/).waitFor()
  assert.equal(await edit.getByLabel('Priority').inputValue(), 'High')
  taskMutationDenied = false
  await button(edit, 'Save task').click()
  await edit.waitFor({ state: 'hidden' })
  assert.equal(taskRows.find((row) => row.id === taskId).priority, 'High')
  done('eligible department and event staff, stale assignment rejection, and task mutation feedback')

  await nav('My Tasks').click()
  await heading(page, 'My Tasks').waitFor()
  assert.equal(await link('Another staff member’s task').count(), 0)
  assert.ok(taskReads.some((url) => url.searchParams.get('assignee_id') === 'eq.' + uid))
  await link('Prepare assignment handoff').click()
  await heading(page, 'Prepare assignment handoff').waitFor()
  await button(page, 'Start task').click()
  await main(page).getByText('In Progress', { exact: true }).waitFor()
  assert.equal(await button(page, 'Submit for review').count(), 0)
  await page.getByLabel('New checklist item').fill('Confirm staffing')
  await button(page, 'Add item').click()
  await page.getByRole('checkbox', { name: 'Confirm staffing' }).click()
  await page.getByRole('checkbox', { name: 'Confirm staffing', checked: true }).waitFor()
  await page.getByLabel('Progress update').fill('Staffing confirmed')
  await button(page, 'Post progress update').click()
  await main(page).getByText('Staffing confirmed', { exact: true }).waitFor()
  await page.reload({ waitUntil: 'domcontentloaded' })
  await main(page).getByText('Staffing confirmed', { exact: true }).waitFor()
  assert.equal(await page.getByRole('checkbox', { name: 'Confirm staffing' }).isChecked(), true)
  await page.goto(base + '/organizer/my-tasks/' + otherTask)
  await main(page).getByText(/Task unavailable or access denied/).waitFor()
  await page.goto(base + '/organizer/tasks/' + taskId)
  await page.getByLabel('Write a comment').fill('Ready for handoff')
  await button(page, 'Post comment').click()
  await main(page).getByText('Ready for handoff', { exact: true }).waitFor()
  await button(page, 'Edit task').click()
  await edit.getByLabel('Department').selectOption('')
  await edit.getByLabel('Assignee').selectOption(liveMember)
  await button(edit, 'Save task').click()
  await edit.waitFor({ state: 'hidden' })
  await nav('My Tasks').click()
  await heading(page, 'My Tasks').waitFor()
  assert.equal(await link('Prepare assignment handoff').count(), 0)
  done('auth identity isolation, status, persistent checklist, progress, comments and reassignment')

  await page.getByRole('button', { name: /Switch workspace.*Review Workspace Alpha/ }).first().click()
  await page.getByText('Review Workspace Beta', { exact: true }).first().click()
  await heading(page, 'My Tasks').waitFor()
  assert.ok(taskReads.some((url) => url.searchParams.get('organization_id') === 'eq.' + orgBeta))
  assert.equal(await link('Prepare assignment handoff').count(), 0)
  if (!production) {
    const previous = taskReads.length
    await page.goto(base + '/organizer/sample-tasks')
    await heading(page, 'Tasks').waitFor()
    await main(page).getByLabel('Viewing as').waitFor()
    assert.equal(taskReads.length, previous)
  } else {
    for (const file of fs.readdirSync('dist/assets').filter((name) => name.endsWith('.js'))) {
      assert.doesNotMatch(fs.readFileSync(path.join('dist/assets', file), 'utf8'),
        /sample-department-organization|sample-task-|Accra Events Collective|Regional Founders Forum|\/organizer\/sample-departments/)
    }
  }
  assert.deepEqual(writes, [])
  assert.deepEqual(errors, [])
  done('workspace isolation and no synthetic backend traffic')
  await context.close()
}

async function liveDepartmentInteractions() {
  const { context, page } = await open(1440, 1000)
  const name = 'Venue service desk'
  const detail = () => main(page).getByRole('link', { name: 'View ' + name, exact: true })
  const nav = (label) => page.locator('aside').getByRole('link', { name: label, exact: true })
  const form = (label) => dialog(page, label)

  await heading(page, 'Departments').waitFor()
  await main(page).getByText('No departments yet', { exact: true }).waitFor()
  assert.equal(await main(page).getByText(notice, { exact: true }).count(), 0)
  await button(page, 'New department').click()
  await form('New department').getByLabel('Department name').fill('Concurrent duplicate')
  await button(form('New department'), 'Create department').click()
  await form('New department').getByRole('alert').getByText('A department with this name already exists.').waitFor()
  await form('New department').getByLabel('Department name').fill(name)
  await button(form('New department'), 'Create department').click()
  await detail().click()
  await heading(page, name).waitFor()
  await button(page, 'Edit department').click()
  await form('Edit department').getByLabel('Description').fill('Coordinate on-site service requests')
  await button(form('Edit department'), 'Save changes').click()
  await main(page).getByText('Department updated.', { exact: true }).waitFor()
  done('live department creation, backend duplicate error and editing with shared D01–D06 views')

  await tab(page, 'Members').click()
  await button(page, 'Add members').click()
  await form('Add members').getByRole('checkbox', { name: /Live Fixture Member/ }).check()
  await form('Add members').getByLabel('Responsibility for selected members (optional)').fill('Service desk')
  await button(form('Add members'), 'Add members').click()
  await button(page, 'Edit responsibility for Live Fixture Member').click()
  await form('Edit individual responsibility').getByLabel('Responsibility').fill('Escalate venue issues')
  await button(form('Edit individual responsibility'), 'Save responsibility').click()
  await main(page).getByText(/Escalate venue issues/).waitFor()
  await button(page, 'Manage lead').click()
  await form('Manage department lead').getByLabel('Department lead').selectOption(liveMember)
  await button(form('Manage department lead'), 'Save lead').click()
  await main(page).getByText('Department lead updated.', { exact: true }).waitFor()
  await tab(page, 'Events').click()
  await button(page, 'Assign events').click()
  await form('Assign events').getByRole('checkbox', { name: /Live departments event/ }).check()
  await button(form('Assign events'), 'Assign events').click()
  await main(page).getByRole('link', { name: 'Live departments event', exact: true }).waitFor()
  assert.ok(departmentWrites.some(({ p_action }) => p_action === 'add-events'))
  done('real member and event pickers, responsibilities and leadership')

  await nav('Team').click()
  const openStaff = async () => {
    await button(main(page).getByRole('row').filter({ hasText: 'Live Fixture Member' }), 'Manage').click()
    return dialog(page, 'Live Fixture Member')
  }
  let staff = await openStaff()
  const staffDepartments = () => staff.getByRole('region', { name: 'Departments' })
  await staffDepartments().getByText('Department lead', { exact: true }).waitFor()
  await staffDepartments().getByText('Escalate venue issues', { exact: true }).waitFor()
  await staffDepartments().getByText(/Department events.*Live departments event/).waitFor()
  await staff.getByRole('region', { name: 'Individual event assignments' }).getByText('Live individual event', { exact: true }).waitFor()
  await button(staffDepartments(), 'Edit responsibility for ' + name).click()
  await staffDepartments().getByLabel('Individual responsibility').fill('Coordinate venue escalations')
  await button(staffDepartments(), 'Save responsibility').click()
  await staffDepartments().getByText('Responsibility updated.', { exact: true }).waitFor()
  await staffDepartments().getByRole('link', { name, exact: true }).click()
  await tab(page, 'Members').click()
  await main(page).getByText(/Coordinate venue escalations/).waitFor()
  await tab(page, 'Events').click()
  done('live staff detail, individual event access, and responsibility changes shared with Departments')

  await button(page, 'Archive').click()
  await button(form('Archive department?'), 'Archive department').click()
  await button(page, 'Restore').waitFor()
  assert.equal(await button(page, 'Assign events').count(), 0)
  await button(page, 'Restore').click()
  await button(page, 'Remove assignment for Live departments event').click()
  await button(form('Remove event assignment?'), 'Remove assignment').click()
  await main(page).getByText('Event assignment removed.', { exact: true }).waitFor()
  await tab(page, 'Members').click()
  await button(page, 'Remove Live Fixture Member').click()
  await button(form('Remove department member?'), 'Remove member').click()
  await main(page).getByText('Member removed. The department lead is now unassigned.', { exact: true }).waitFor()

  await nav('Team').click()
  staff = await openStaff()
  await staffDepartments().getByText('No department memberships.', { exact: true }).waitFor()
  await staffDepartments().getByLabel('Add to department').selectOption({ label: name })
  await staffDepartments().getByLabel('Responsibility (optional)').fill('Restore service desk coverage')
  await button(staffDepartments(), 'Add department membership').click()
  await staffDepartments().getByText('Restore service desk coverage', { exact: true }).waitFor()
  await button(staffDepartments(), 'Remove from ' + name).click()
  await button(form('Remove department membership?'), 'Remove membership').click()
  await staffDepartments().getByText('No department memberships.', { exact: true }).waitFor()
  await staff.getByRole('region', { name: 'Individual event assignments' }).getByText('Live individual event', { exact: true }).waitFor()
  await button(staff, 'Close dialog').click()
  done('Team adds and removes department membership while individual event access remains intact')
  await nav('Departments').click()

  const switcher = page.getByRole('button', { name: /Switch workspace.*Review Workspace Alpha/ }).first()
  await switcher.click()
  await page.getByText('Review Workspace Beta', { exact: true }).first().click()
  await page.getByRole('button', { name: /Switch workspace.*Review Workspace Beta/ }).first().waitFor()
  await main(page).getByText('No departments yet', { exact: true }).waitFor()
  assert.equal(await detail().count(), 0)
  done('archive and restore, assignment and leader removal, and workspace isolation')

  departmentApiUnavailable = true
  await page.reload({ waitUntil: 'domcontentloaded' })
  await main(page).getByText(/Could not load departments/).waitFor()
  assert.equal(await main(page).getByText(notice, { exact: true }).count(), 0)
  assert.equal(await button(page, 'New department').count(), 0)
  departmentApiUnavailable = false

  if (production) {
    assert.equal(await nav('Tasks').count(), 0)
    assert.equal(await nav('Analytics & Reports').count(), 0)
    const assets = fs.readdirSync('dist/assets').filter((file) => file.endsWith('.js'))
    for (const file of assets) {
      assert.doesNotMatch(fs.readFileSync(path.join('dist/assets', file), 'utf8'),
        /sample-department-organization|sample-department-|Accra Events Collective|Regional Founders Forum|\/organizer\/sample-departments/)
    }
  } else {
    await nav('Tasks').click()
    await heading(page, 'Tasks').waitFor()
    await page.goto(base + '/organizer/sample-departments', { waitUntil: 'domcontentloaded' })
    await main(page).getByText(notice, { exact: true }).waitFor()
  }
  assert.deepEqual(writes, [])
  assert.deepEqual(errors, [])
  done('backend failure stays visible and sample data follows its own route')
  await context.close()
}
function verifyProductionAssets() {
  const root = path.resolve('dist/assets')
  const scripts = fs.readdirSync(root).filter((name) => /\.m?js$/.test(name))
  assert.ok(scripts.length, 'Build assets are missing')
  for (const file of scripts) {
    const source = fs.readFileSync(path.join(root, file), 'utf8')
    assert.doesNotMatch(source, /\/organizer\/departments|sample-department-organization|Development preview — sample data|Regional Founders Forum|Accra Events Collective|Ghana Business and Innovation Summit|Financial Overview|finance-expense-venue|Procurement Overview|sample-supplier-|Logistics Overview|sample-logistics-|Executive Event Report|Analytics & Reports|\/organizer\/(operations|tasks|my-tasks|approvals|demo)/,
      'Prototype leaked into ' + file)
  }
  done('production JavaScript contains no department endpoints, UI notice or synthetic fixture')
}

async function mainTest() {
  for (let attempts = 0; ; attempts++) {
    if (server.exitCode !== null) throw new Error('Local Vite exited: ' + serverLog)
    try {
      if ((await fetch(base)).ok) break
    } catch { /* wait for the loopback preview */ }
    if (attempts >= 300) throw new Error('Local Vite did not start: ' + serverLog)
    await delay(100)
  }

  if (mode === '--review') {
    browser = await chromium.launch(process.env.CHROME_PATH
      ? { executablePath: process.env.CHROME_PATH, headless: false }
      : { channel: 'chrome', headless: false })
    const { page } = await open(1440, 1000, '/organizer')
    await main(page).getByRole('region', { name: 'Sample operations summary' }).waitFor()
    console.log('Local fixture review is open at ' + base + '/organizer' + '. Close the browser to stop the preview.')
    await new Promise((resolve) => { browser.once('disconnected', resolve); page.once('close', resolve) })
    return
  }

  browser = await launchBrowser()
  if (mode === '--production') {
    const { context, page } = await open(1440, 1000)
    await page.waitForURL(base + '/organizer')
    await page.getByRole('link', { name: 'Team', exact: true }).waitFor()
    assert.equal(await page.getByRole('link', { name: 'Departments', exact: true }).count(), 0)
    assert.equal(await page.getByText(notice, { exact: true }).count(), 0)
    await page.setViewportSize({ width: 320, height: 820 })
    await button(page, 'More menu').click()
    assert.equal(await dialog(page, 'Organizer menu').getByRole('link', { name: 'Departments', exact: true }).count(), 0)
    for (const name of ['Operations Overview', 'Tasks', 'My Tasks', 'Approvals', 'Finance', 'Procurement', 'Logistics', 'Analytics & Reports']) {
      assert.equal(await page.getByRole('link', { name, exact: true }).count(), 0)
    }
    if (mode === '--production') {
      assert.equal(await page.getByRole('link', { name: 'Open Demo Mode', exact: true }).count(), 0)
      for (const path of [demoRoute, demoRoute + '/finance', demoRoute + '/procurement', demoRoute + '/logistics', demoRoute + '/analytics/reports', demoRoute + '/events/sample/sample-event-forum?tab=analytics', demoRoute + '/events/sample/sample-event-forum?tab=logistics', demoRoute + '/events/sample/sample-event-forum?tab=finance', demoRoute + '/events/sample/sample-event-forum?tab=procurement']) {
        await page.goto(base + path, { waitUntil: 'domcontentloaded' })
        await page.waitForURL(base + '/organizer')
      }
    }
    for (const path of ['/organizer/operations', '/organizer/tasks', '/organizer/my-tasks', '/organizer/approvals', '/organizer/events/sample/sample-event-forum', '/organizer/finance', '/organizer/procurement', '/organizer/logistics', '/organizer/analytics', '/organizer/team/sample/sample-person-nadia']) {
      await page.goto(base + path, { waitUntil: 'domcontentloaded' })
      await page.waitForURL(base + '/organizer')
    }
    await page.goto(base + '/organizer/events/fixture-event-one?tab=finance', { waitUntil: 'domcontentloaded' })
    await heading(page, 'Live Summit').waitFor()
    assert.equal(await main(page).getByRole('navigation', { name: 'Sample event features' }).count(), 0)
    if (mode === '--production') verifyProductionAssets()
    done(mode + ' excludes the direct route and desktop and mobile links')
    await context.close()
  } else if (liveOperationsFixture) {
    await liveOperationsInteractions()
  } else if (liveApprovalsFixture) {
    await liveApprovalInteractions()
  } else if (liveTasksFixture) {
    await liveTaskInteractions()
  } else if (liveDepartmentsFixture) {
    await liveDepartmentInteractions()
  } else if (mode === '--unified' || mode === '--disabled') {
    await unifiedInteractions()
  } else if (mode === '--analytics') {
    await analyticsInteractions()
  } else if (mode === '--logistics') {
    await logisticsInteractions()
  } else if (mode === '--procurement') {
    await procurementInteractions()
  } else if (mode === '--finance') {
    await financeInteractions()
  } else if (mode === '--operations') {
    await operationsInteractions()
  } else {
    fs.mkdirSync(output, { recursive: true })
    await interactions()
    for (const [width, height, label] of [[1440, 1000, 'desktop'], [820, 1024, 'tablet'], [390, 844, 'mobile-390'], [320, 820, 'mobile-320']]) {
      await captureScreens(width, height, label)
    }
    assert.deepEqual(writes, [])
    assert.deepEqual(errors, [])
    done('no browser page errors or backend mutations')
    console.log('Screenshots', capture.length, output)
  }
  console.log('TOTAL', checks.length, 'PASS')
}

mainTest().catch((error) => {
  console.error(error)
  process.exitCode = 1
}).finally(async () => {
  await browser?.close().catch(() => {})
  server.kill()
})
