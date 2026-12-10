// Unit tests for the B05 operations calculations (src/lib/operationsMetrics.ts):
// task completion, overdue and upcoming deadlines, and active events.
//   npm run test:unit
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isActiveEvent, isOverdue, localToday, taskCompletion, upcomingTasks } from '../src/lib/operationsMetrics.ts'

const task = (status, due = '') => ({ status, due })

test('completion is completed tasks divided by all tasks', () => {
  assert.deepEqual(taskCompletion([task('Completed'), task('In Progress'), task('In Review')]), { completed: 1, total: 3, percent: 33 })
  assert.deepEqual(taskCompletion([task('Completed'), task('Completed')]), { completed: 2, total: 2, percent: 100 })
})

test('no tasks is distinct from zero completion', () => {
  assert.deepEqual(taskCompletion([]), { completed: 0, total: 0, percent: null })
  assert.deepEqual(taskCompletion([task('To Do')]), { completed: 0, total: 1, percent: 0 })
})

test('review states are not counted as completed', () => {
  assert.equal(taskCompletion([task('In Review'), task('Changes Requested')]).percent, 0)
})

test('overdue: not completed, has a due date, due before today', () => {
  const today = '2026-12-10'
  assert.equal(isOverdue(task('In Progress', '2026-12-09'), today), true)
  assert.equal(isOverdue(task('In Review', '2026-12-01'), today), true)
  assert.equal(isOverdue(task('In Progress', '2026-12-10'), today), false)
  assert.equal(isOverdue(task('Completed', '2026-12-01'), today), false)
  assert.equal(isOverdue(task('To Do', ''), today), false)
})

test('upcoming: open tasks due today or later, soonest first', () => {
  const today = '2026-12-10'
  const rows = [task('To Do', '2026-12-20'), task('Completed', '2026-12-11'), task('In Progress', '2026-12-10'),
    task('To Do', ''), task('To Do', '2026-12-09')]
  assert.deepEqual(upcomingTasks(rows, today).map((row) => row.due), ['2026-12-10', '2026-12-20'])
})

test('local today is a calendar date in local time', () => {
  assert.equal(localToday(new Date(2026, 0, 5, 23, 30)), '2026-01-05')
})

test('active events are drafts, published and live, not completed or archived', () => {
  assert.deepEqual(['draft', 'published', 'live', 'completed', 'archived'].map(isActiveEvent), [true, true, true, false, false])
})
