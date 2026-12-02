// Native PostgreSQL regression for partnership invitation transaction ordering.
// See tests/sql/README.md for dependencies, execution, and predecessor comparison.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { randomBytes, randomInt } from 'node:crypto'
import { setTimeout as pollDelay } from 'node:timers/promises'
import { STUBS, MIGRATIONS } from './boot.mjs'

const migration = '20261201000000_partnership_invitation_authorization.sql'
const args = process.argv.slice(2)
if (args.length && !(args.length === 1 && args[0] === '--baseline') &&
    !(args.length === 2 && args[0] === '--migration-file')) {
  throw new Error('Usage: node tests/sql/partnership-invitation-concurrency.pg.mjs [--baseline | --migration-file PATH]')
}

const require = createRequire(path.join(path.resolve(process.env.RALLY_PG_MODULES || '.'), 'noop.js'))
const { Client } = require('pg')
const { default: EmbeddedPostgres } = await import(pathToFileURL(require.resolve('embedded-postgres')).href)
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'rally-invitation-pg-'))
const databaseDir = path.join(scratch, 'cluster')
const port = randomInt(55000, 59000)
const password = randomBytes(24).toString('hex')
const server = new EmbeddedPostgres({
  databaseDir, port, user: 'postgres', password, persistent: true,
  initdbFlags: ['--encoding=UTF8', '--locale=C'], onLog: () => {},
})

const clients = []
let admin, a, b
let organizer, recipient, organizerOrg, sponsorOrg, partner
let fixtureNumber = 0
let pass = 0
let fail = 0
const email = 'recipient@invitation.test'
const otherEmail = 'other@invitation.test'

const sql = {
  issue: 'SELECT invite_partnership_representative($1, $2) AS id',
  resend: 'SELECT resend_partnership_invitation($1)',
  revoke: 'SELECT revoke_partnership_invitation($1)',
  decline: 'SELECT decline_partnership_invitation($1)',
  accept: 'SELECT accept_partnership_invitation_with_organization($1, $2)',
  acceptNew: 'SELECT create_sponsor_organization_for_partnership_invitation($1, $2)',
  archive: 'UPDATE events SET archived_at = now() WHERE id = $1',
  restore: 'UPDATE events SET archived_at = NULL WHERE id = $1',
  cancel: "UPDATE event_partnerships SET status = 'cancelled' WHERE id = $1",
}

function check(label, passed, details) {
  if (passed) pass++; else fail++
  console.log(passed ? 'PASS' : 'FAIL', label, JSON.stringify(details))
}

async function connect() {
  const client = new Client({ host: '127.0.0.1', port, database: 'postgres', user: 'postgres', password })
  await client.connect()
  clients.push(client)
  return client
}

const rows = async (text, params) => (await admin.query(text, params)).rows
const one = async (text, params) => (await rows(text, params))[0]
const result = (promise) => promise.then(({ rows }) => ({ rows }), (error) => ({ code: error.code, message: error.message }))

async function begin(client, actor) {
  await client.query("BEGIN; SET LOCAL statement_timeout = '8s'; SET LOCAL deadlock_timeout = '200ms'; SET LOCAL ROLE authenticated")
  await client.query("SELECT set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: actor, role: 'authenticated' })])
}

async function finish(client, outcome) {
  await client.query(outcome.code ? 'ROLLBACK' : 'COMMIT')
  return outcome
}

async function run(client, actor, statement, params) {
  await begin(client, actor)
  return finish(client, await result(client.query(statement, params)))
}

async function mustRun(client, actor, statement, params) {
  const outcome = await run(client, actor, statement, params)
  if (outcome.code) throw new Error(outcome.message)
  return outcome.rows
}

async function waitsFor(waiter, holder) {
  for (let attempt = 0; attempt < 80; attempt++) {
    const { waiting } = await one('SELECT $1::int = ANY(pg_blocking_pids($2::int)) AS waiting',
      [holder.processID, waiter.processID])
    if (waiting) return true
    await pollDelay(15)
  }
  return false
}

async function createUser(address) {
  return (await one('INSERT INTO auth.users (id,email,email_confirmed_at) VALUES (gen_random_uuid(),$1,now()) RETURNING id', [address])).id
}

async function fixture({ linked = false, issued = true } = {}) {
  await admin.query('SET session_replication_role = replica')
  let event
  try {
    event = (await one(`INSERT INTO events (name,status,visibility,organization_id,created_by,start_date,end_date)
      VALUES ($1,'upcoming','published',$2,$3,'2030-01-01','2030-01-02') RETURNING id`,
    ['Invitation race ' + ++fixtureNumber, organizerOrg, organizer])).id
  } finally {
    await admin.query('SET session_replication_role = origin')
  }
  const [{ id: partnership }] = linked
    ? await mustRun(a, organizer, 'INSERT INTO event_partnerships (event_id,partner_id) VALUES ($1,$2) RETURNING id', [event, partner])
    : await mustRun(a, organizer, 'INSERT INTO event_partnerships (event_id,company_name) VALUES ($1,$2) RETURNING id', [event, 'Example Sponsor'])
  const invitation = issued ? (await mustRun(a, organizer, sql.issue, [partnership, email]))[0].id : null
  return { event, partnership, invitation }
}

function action(name, f, address = email) {
  const actor = ['decline', 'accept', 'acceptNew'].includes(name) ? recipient : organizer
  const params = {
    issue: [f.partnership, address], accept: [f.invitation, sponsorOrg],
    acceptNew: [f.invitation, 'New sponsor for ' + fixtureNumber],
    archive: [f.event], restore: [f.event], cancel: [f.partnership],
  }[name] || [f.invitation]
  return { actor, statement: sql[name], params }
}

async function snapshot(f) {
  const partnership = await one(`SELECT p.status, p.sponsor_organization_id AS sponsor_org,
    p.acknowledged_at IS NOT NULL AS acknowledged, p.representative_email, p.company_name,
    e.archived_at IS NOT NULL AS archived
    FROM event_partnerships p JOIN events e ON e.id=p.event_id WHERE p.id=$1`, [f.partnership])
  const invitations = await rows(`SELECT i.id,i.status,i.invited_email,i.invited_user_id,
    count(q.id)::int AS queued,
    bool_and(q.status='queued' AND q.recipient_email=i.invited_email) AS queue_valid
    FROM event_partnership_invitations i LEFT JOIN partnership_invitation_emails q ON q.invitation_id=i.id
    WHERE i.partnership_id=$1 GROUP BY i.id ORDER BY i.status, i.id`, [f.partnership])
  return { ...partnership, pending: invitations.filter((i) => i.status === 'pending').length, invitations }
}

function expectedState(actual, expected, f) {
  const [status, invitationRows, archived = false, sponsor = null] = expected
  if (actual.status !== status || actual.archived !== archived ||
      actual.sponsor_org !== sponsor || actual.acknowledged !== Boolean(sponsor) ||
      actual.representative_email !== email ||
      actual.pending !== invitationRows.filter(([state]) => state === 'pending').length ||
      actual.invitations.length !== invitationRows.length) return false
  return actual.invitations.every((inv, index) => {
    const [state, queued, identity = 'original'] = invitationRows[index]
    const idMatches = identity === 'new' ? inv.id !== f.invitation :
      identity === 'original' ? inv.id === f.invitation : true
    return inv.status === state && inv.queued === queued && inv.queue_valid === true &&
      inv.invited_email === email && inv.invited_user_id === recipient && idMatches
  })
}

function errorMatches(outcome, expected) {
  return expected ? outcome.code === 'P0001' && expected.test(outcome.message) : !outcome.code
}

function display(outcome) {
  return outcome.code ? { code: outcome.code, message: outcome.message } : 'ok'
}

// The first transaction runs its operation before the second can proceed.
// For trigger inversions, acquire the first parent row before executing the
// update, so the second session actually reaches the contested lock.
async function race(label, f, first, second, expected, options = {}) {
  const x = action(first, f)
  const y = action(second, f, options.secondEmail)
  await begin(a, x.actor)
  let firstResult
  if (options.stage) {
    await a.query(options.stage === 'event'
      ? 'SELECT id FROM events WHERE id=$1 FOR NO KEY UPDATE'
      : 'SELECT id FROM event_partnerships WHERE id=$1 FOR NO KEY UPDATE',
    [options.stage === 'event' ? f.event : f.partnership])
  } else {
    firstResult = await result(a.query(x.statement, x.params))
  }

  await begin(b, y.actor)
  const pendingB = result(b.query(y.statement, y.params))
  const waiting = await waitsFor(b, a)

  let secondResult
  if (options.stage) {
    [firstResult, secondResult] = await Promise.all([
      result(a.query(x.statement, x.params)).then((outcome) => finish(a, outcome)),
      pendingB.then((outcome) => finish(b, outcome)),
    ])
  } else {
    await finish(a, firstResult)
    secondResult = await finish(b, await pendingB)
  }

  const state = await snapshot(f)
  const agreedId = options.sameIssue ? firstResult.rows?.[0]?.id === secondResult.rows?.[0]?.id &&
    firstResult.rows?.[0]?.id === state.invitations[0]?.id : true
  check(label, waiting && !firstResult.code && errorMatches(secondResult, options.refused) &&
    expectedState(state, expected, f) && agreedId && (!options.company || options.company === state.company_name),
  { waiting, first: display(firstResult), second: display(secondResult), state })
}

const originalRpcs = [
  'my_partnership_invitation(uuid)', 'my_partnership_invitation_obligations(uuid)',
  'my_pending_partnership_invitations()', 'my_eligible_sponsor_organizations(uuid)',
  'invite_partnership_representative(uuid,text)', 'decline_partnership_invitation(uuid)',
  'revoke_partnership_invitation(uuid)', 'resend_partnership_invitation(uuid)',
  'lock_acceptable_partnership_invitation(uuid)',
]
const privateRpcs = [
  'lock_partnership_invitation_parents(uuid,uuid)', 'lock_partnership_invitation_for_action(uuid,boolean)',
]

function catalog(signatures) {
  return rows(`SELECT p.proname, pg_get_userbyid(p.proowner) AS owner, p.prosecdef AS definer, p.proconfig,
    p.proacl::text AS acl, has_function_privilege('anon',p.oid,'EXECUTE') AS anon,
    has_function_privilege('authenticated',p.oid,'EXECUTE') AS authenticated,
    has_function_privilege('service_role',p.oid,'EXECUTE') AS service_role,
    EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
      WHERE a.grantee=0 AND a.privilege_type='EXECUTE') AS public_execute
    FROM pg_proc p WHERE p.oid IN (SELECT to_regprocedure('public.'||s) FROM unnest($1::text[]) s)
    ORDER BY p.proname`, [signatures])
}

try {
  await server.initialise()
  fs.appendFileSync(path.join(databaseDir, 'postgresql.conf'), "\nlisten_addresses = '127.0.0.1'\n")
  await server.start()
  ;[admin, a, b] = await Promise.all([connect(), connect(), connect()])
  const location = (await one('SHOW data_directory')).data_directory
  if (fs.realpathSync(location) !== fs.realpathSync(databaseDir)) throw new Error('Unexpected server data directory')
  await admin.query(STUBS)
  for (const file of fs.readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql') && f !== migration).sort()) {
    try { await admin.query(fs.readFileSync(path.join(MIGRATIONS, file), 'utf8')) } catch (error) {
      throw new Error(file + ': ' + error.message)
    }
  }
  const before = await catalog(originalRpcs)
  if (args[0] !== '--baseline') {
    const file = args[0] === '--migration-file' ? args[1] : path.join(MIGRATIONS, migration)
    await admin.query(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  }
  console.log('PostgreSQL', (await one('SHOW server_version')).server_version, args[0] || 'corrected schema')

  organizer = await createUser('organizer@invitation.test')
  recipient = await createUser(email)
  await createUser(otherEmail)
  await admin.query("UPDATE user_accounts SET account_type='organizer',status='active' WHERE user_id=$1", [organizer])
  organizerOrg = (await one("INSERT INTO organizations (name,org_type,approval_status,created_by) VALUES ('Host','organizer','approved',$1) RETURNING id", [organizer])).id
  sponsorOrg = (await one("INSERT INTO organizations (name,org_type,approval_status,created_by) VALUES ('Sponsor','sponsor','approved',$1) RETURNING id", [recipient])).id
  partner = (await mustRun(a, organizer, "INSERT INTO organization_partners (organization_id,company_name) VALUES ($1,'Linked') RETURNING id", [organizerOrg]))[0].id

  const accepted = ['active', [['accepted', 1]], false, sponsorOrg]
  const declined = ['draft', [['declined', 1]]]
  const revoked = ['draft', [['revoked', 1]]]

  let f = await fixture({ linked: true })
  await mustRun(a, organizer, sql.archive, [f.event])
  await mustRun(a, organizer, "UPDATE organization_partners SET company_name='Renamed while archived' WHERE id=$1", [partner])
  if ((await snapshot(f)).company_name !== 'Linked') throw new Error('Restore fixture must have stale linked details')
  await race('restore vs decline with stale linked details', f, 'restore', 'decline', declined,
    { stage: 'event', company: 'Renamed while archived' })

  f = await fixture({ linked: true })
  await mustRun(a, organizer, sql.archive, [f.event])
  const earlyDecline = await run(a, recipient, sql.decline, [f.invitation])
  const stillArchived = await snapshot(f)
  await mustRun(b, organizer, sql.restore, [f.event])
  const afterRestore = await snapshot(f)
  check('decline before restore refuses archived event without mutation',
    errorMatches(earlyDecline, /archived/) &&
    expectedState(stillArchived, ['invited', [['pending', 1]], true], f) &&
    expectedState(afterRestore, ['invited', [['pending', 1]]], f),
  { decline: display(earlyDecline), stillArchived, afterRestore })

  for (const [response, state] of [['accept', accepted], ['decline', declined]]) {
    await race('archive before ' + response, await fixture(), 'archive', response,
      ['invited', [['pending', 1]], true], { refused: /archived/ })
    await race(response + ' before archive', await fixture(), response, 'archive',
      [state[0], state[1], true, state[3]])
    await race('cancel before ' + response, await fixture(), 'cancel', response,
      ['cancelled', [['revoked', 1]]], { stage: 'partnership', refused: /revoked/ })
    await race(response + ' before cancel', await fixture(), response, 'cancel',
      ['cancelled', state[1], false, state[3]])
  }

  await race('accept before reissue', await fixture(), 'accept', 'issue', accepted, { refused: /cannot be invited/ })
  await race('reissue before accept', await fixture(), 'issue', 'accept',
    ['active', [['accepted', 2]], false, sponsorOrg])
  await race('revoke before resend', await fixture(), 'revoke', 'resend', revoked, { refused: /revoked/ })
  await race('resend before revoke', await fixture(), 'resend', 'revoke', ['draft', [['revoked', 2]]])

  for (const [first, second, state] of [
    ['accept', 'decline', accepted], ['decline', 'accept', declined], ['accept', 'revoke', accepted],
    ['revoke', 'accept', revoked], ['decline', 'revoke', declined], ['revoke', 'decline', revoked],
  ]) {
    await race(first + ' before ' + second, await fixture(), first, second, state,
      { refused: new RegExp(state[1][0][0]) })
  }

  await race('decline before reissue', await fixture(), 'decline', 'issue',
    ['invited', [['declined', 1], ['pending', 1, 'new']]])
  await race('reissue before decline', await fixture(), 'issue', 'decline', ['draft', [['declined', 2]]])
  await race('revoke before reissue', await fixture(), 'revoke', 'issue',
    ['invited', [['pending', 1, 'new'], ['revoked', 1]]])
  await race('reissue before revoke', await fixture(), 'issue', 'revoke', ['draft', [['revoked', 2]]])

  await race('same recipient concurrent first issue', await fixture({ issued: false }), 'issue', 'issue',
    ['invited', [['pending', 2, 'either']]], { sameIssue: true })
  await race('different recipients concurrent first issue', await fixture({ issued: false }), 'issue', 'issue',
    ['invited', [['pending', 1, 'either']]], { secondEmail: otherEmail, refused: /already has a pending invitation/ })
  await race('same recipient concurrent renewal', await fixture(), 'issue', 'issue',
    ['invited', [['pending', 3]]], { sameIssue: true })

  f = await fixture()
  await mustRun(a, organizer, sql.resend, [f.invitation])
  await race('concurrent resends respect three-row rate limit', f, 'resend', 'resend',
    ['invited', [['pending', 3]]], { refused: /sent several times/ })

  f = await fixture()
  await admin.query("UPDATE event_partnership_invitations SET expires_at=now()-interval '1 minute' WHERE id=$1", [f.invitation])
  const expiredResend = await run(a, organizer, sql.resend, [f.invitation])
  const expiredState = await snapshot(f)
  const [{ id: renewed }] = await mustRun(a, organizer, sql.issue, [f.partnership, email])
  const renewedState = await snapshot(f)
  check('expired resend refuses and legitimate reissue retains the invitation ID',
    errorMatches(expiredResend, /expired/) && renewed === f.invitation &&
    expectedState(expiredState, ['invited', [['pending', 1]]], f) &&
    expectedState(renewedState, ['invited', [['pending', 2]]], f),
  { resend: display(expiredResend), expiredState, renewedState })

  f = await fixture()
  const sponsorName = 'New sponsor for ' + fixtureNumber
  await mustRun(a, recipient, sql.acceptNew, [f.invitation, sponsorName])
  const createdSponsor = await one(`SELECT o.id FROM organizations o JOIN organization_members m ON m.organization_id=o.id
    WHERE o.name=$1 AND o.org_type='sponsor' AND m.user_id=$2 AND m.role='owner'`, [sponsorName, recipient])
  const newAcceptance = await snapshot(f)
  check('acceptance that creates a sponsor organization keeps the existing ownership and linkage behavior',
    Boolean(createdSponsor) && expectedState(newAcceptance, ['active', [['accepted', 1]], false, createdSponsor.id], f),
  newAcceptance)

  const after = await catalog(originalRpcs)
  check('replacement functions preserve owner, SECURITY DEFINER, path and EXECUTE ACLs',
    before.length === originalRpcs.length && JSON.stringify(before) === JSON.stringify(after) &&
    after.every((f) => f.owner === 'postgres' && f.definer && !f.anon && !f.public_execute &&
      f.proconfig.includes('search_path=public, pg_temp') &&
      f.authenticated === (f.proname !== 'lock_acceptable_partnership_invitation')), after)

  const privateFns = await catalog(privateRpcs)
  check('new helpers are owner-only, invoker, and have a pinned path',
    privateFns.length === privateRpcs.length &&
    privateFns.every((f) => f.owner === 'postgres' && !f.definer &&
      !f.anon && !f.authenticated && !f.service_role && !f.public_execute &&
      f.proconfig.includes('search_path=public, pg_temp')), privateFns)
} catch (error) {
  fail++
  console.error('ERROR', error.message)
} finally {
  await Promise.allSettled(clients.map((client) => client.end()))
  const stopped = await server.stop().then(() => true, () => false)
  if (stopped) fs.rmSync(scratch, { recursive: true, force: true })
}
console.log(`${pass} passed, ${fail} failed`)
process.exitCode = fail ? 1 : 0
