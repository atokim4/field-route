import type { ActionKind, ConflictKind, Payloads, Stop } from '@field/sync/protocol'
import type pg from 'pg'
import type { Person } from './auth.ts'
import { pool, transaction } from './db.ts'
import { Refusal } from './errors.ts'
import { day, integer, listOf, number, shape, text, uuid } from './validate.ts'
import { STOP_COLUMNS } from './work.ts'

const FIELDS = {
  routeDate: day, position: integer(1, 10_000), customer: text(200), address: text(300),
  lat: number(-90, 90), lng: number(-180, 180), fenceM: integer(10, 10_000), window: text(100, 0),
  instructions: text(2_000, 0), checklist: listOf(text(200), 50), assigneeId: (v: unknown) => v === null || uuid(v),
}
const COLUMN: Record<string, string> = {
  routeDate: 'route_date', position: 'position', customer: 'customer', address: 'address', lat: 'lat', lng: 'lng', fenceM: 'fence_m',
  window: 'time_window', instructions: 'instructions', checklist: 'checklist', assigneeId: 'assignee_id', status: 'status',
}
/** Changing one of these makes it a different job for a worker who has not seen it yet. */
const DETAILS = ['address', 'lat', 'lng', 'checklist']

async function assign(tx: pg.PoolClient, stopId: string, personId: string) {
  const added = await tx.query(
    `INSERT INTO stop_assignments (stop_id, person_id) SELECT $1, id FROM people WHERE id = $2 AND role = 'worker'
     ON CONFLICT (stop_id, person_id) DO UPDATE SET assigned_at = now()`, [stopId, personId])
  if (added.rowCount === 0) throw new Refusal('bad_request', 'There is no such worker')
}

export function createStop(body: unknown) {
  const stop = shape(body, FIELDS, 'stop')
  if (new Set(stop.checklist as string[]).size !== (stop.checklist as string[]).length) throw new Refusal('bad_request', 'stop: checklist items must differ')
  return transaction(async (tx) => {
    const keys = Object.keys(FIELDS)
    const row = (await tx.query(
      `INSERT INTO stops (${keys.map((k) => COLUMN[k]).join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING ${STOP_COLUMNS}`,
      keys.map((k) => stop[k]))).rows[0]
    if (stop.assigneeId) await assign(tx, row.id, stop.assigneeId as string)
    return row
  })
}

/** Edit, move or cancel. `version` is the one the dispatcher was looking at. */
export function editStop(dispatcher: Person, stopId: string, body: unknown) {
  const { version, ...change } = shape(body, {
    ...FIELDS, version: integer(1, 2 ** 31 - 1), status: (v) => v === 'cancelled' || v === 'planned',
  }, 'change', true)
  if (version === undefined) throw new Refusal('bad_request', 'change: version is missing')
  return transaction(async (tx) => {
    const now = (await tx.query(`SELECT ${STOP_COLUMNS}, assignee_id AS "assigneeId" FROM stops WHERE id = $1 FOR UPDATE`, [stopId])).rows[0]
    if (!now) throw new Refusal('bad_request', 'There is no such stop')
    if (now.version !== version) throw new Refusal('stale', 'Someone changed this stop since you opened it')
    if (now.status === 'done' || now.status === 'could_not') throw new Refusal('stale', 'The worker has already closed this stop')
    const changed = Object.keys(change).filter((k) => JSON.stringify(change[k]) !== JSON.stringify(now[k]))
    if (changed.length === 0) return now
    const next = now.version + 1
    const sets = changed.map((k, i) => `${COLUMN[k]} = $${i + 3}`)
    if (changed.some((k) => DETAILS.includes(k))) sets.push('details_version = $2')
    const row = (await tx.query(
      `UPDATE stops SET version = $2, ${sets.join(', ')} WHERE id = $1 RETURNING ${STOP_COLUMNS}`,
      [stopId, next, ...changed.map((k) => change[k])])).rows[0]
    if (changed.includes('assigneeId') && change.assigneeId) await assign(tx, stopId, change.assigneeId as string)
    await tx.query(`INSERT INTO stop_changes (stop_id, version, changed_by, change) VALUES ($1,$2,$3,$4)`, [stopId, next, dispatcher.id,
      Object.fromEntries(changed.map((k) => [k, { from: now[k], to: change[k] }]))])
    return row
  })
}

export type DayStop = Stop & { assigneeId: string | null; openConflicts: number; photosOnTheWay: number }

export async function dayPlan(date: string): Promise<{ stops: DayStop[]; workers: Awaited<ReturnType<typeof workers>> }> {
  const stops = (await pool().query(
    `SELECT ${STOP_COLUMNS}, assignee_id AS "assigneeId",
       (SELECT count(*)::int FROM conflicts c WHERE c.stop_id = s.id AND c.resolved_at IS NULL) AS "openConflicts",
       (SELECT count(*)::int FROM photos p JOIN actions a ON a.id = p.action_id WHERE a.stop_id = s.id AND p.completed_at IS NULL) AS "photosOnTheWay"
     FROM stops s WHERE route_date = $1 ORDER BY assignee_id, position, id`, [date])).rows
  return { stops, workers: await workers() }
}

/** Everything a dispatcher still has to decide, on any day, oldest first. */
export async function openConflicts() {
  return (await pool().query(
    `SELECT c.id, c.kind, c.stop_id AS "stopId", s.customer, s.route_date AS "routeDate", w.name AS "workerName", o.name AS "assigneeName",
       EXISTS (SELECT 1 FROM actions a WHERE a.conflict_id = c.id AND a.kind IN ('finish', 'could_not')) AS closing
     FROM conflicts c JOIN stops s ON s.id = c.stop_id JOIN people w ON w.id = c.worker_id LEFT JOIN people o ON o.id = s.assignee_id
     WHERE c.resolved_at IS NULL ORDER BY c.opened_at, c.id`)).rows as {
    id: string; kind: ConflictKind; stopId: string; customer: string; routeDate: string; workerName: string; assigneeName: string | null; closing: boolean
  }[]
}

export async function workers() {
  return (await pool().query(`SELECT id, name, code FROM people WHERE role = 'worker' ORDER BY name`)).rows as { id: string; name: string; code: string }[]
}

/** One record as the office sees it. The four times: see the README on order. */
export type SeenAction = {
  [K in ActionKind]: {
    id: string; workerId: string; workerName: string; deviceId: string; seq: number; kind: K; payload: Payloads[K]
    outcome: 'applied' | 'held'; conflictId: string | null; phoneTime: Date; serverTime: Date; phoneClockOffS: number; estimatedTime: Date
    photoReceived: number | null; photoComplete: boolean
  }
}[ActionKind]
export type Conflict = {
  id: string; kind: ConflictKind; workerId: string; workerName: string; openedAt: Date
  resolvedAt: Date | null; resolvedBy: string | null; decision: 'accept_work' | 'keep_plan' | null; comment: string | null
}
export type Change = { version: number; changedAt: Date; changedBy: string; change: Record<string, { from: unknown; to: unknown } | string> }
export type StopDetail = { stop: Stop & { assigneeId: string | null; assigneeName: string | null }; actions: SeenAction[]; conflicts: Conflict[]; changes: Change[] }

export async function stopDetail(stopId: string): Promise<StopDetail> {
  const stop = (await pool().query(`SELECT ${STOP_COLUMNS}, assignee_id AS "assigneeId", (SELECT name FROM people WHERE id = assignee_id) AS "assigneeName" FROM stops WHERE id = $1`, [stopId])).rows[0]
  if (!stop) throw new Refusal('bad_request', 'There is no such stop')
  // Order is the order in which the worker acted (seq). The phone's clock is shown, never sorted by.
  const actions = (await pool().query(
    `SELECT a.id, a.worker_id AS "workerId", w.name AS "workerName", a.device_id AS "deviceId", a.seq, a.kind, a.payload,
       a.receipt->>'outcome' AS outcome, a.conflict_id AS "conflictId", a.phone_time AS "phoneTime", a.server_time AS "serverTime",
       round(extract(epoch FROM a.phone_sent_at - a.server_time))::float8 AS "phoneClockOffS",
       a.phone_time - (a.phone_sent_at - a.server_time) AS "estimatedTime",
       p.received AS "photoReceived", p.completed_at IS NOT NULL AS "photoComplete"
     FROM actions a JOIN people w ON w.id = a.worker_id LEFT JOIN photos p ON p.action_id = a.id
     WHERE a.stop_id = $1
     ORDER BY min(a.received_no) OVER (PARTITION BY a.worker_id, a.device_id), a.seq`, [stopId])).rows
  const conflicts = (await pool().query(
    `SELECT c.id, c.kind, c.worker_id AS "workerId", w.name AS "workerName", c.opened_at AS "openedAt",
       c.resolved_at AS "resolvedAt", d.name AS "resolvedBy", c.decision, c.comment
     FROM conflicts c JOIN people w ON w.id = c.worker_id LEFT JOIN people d ON d.id = c.resolved_by WHERE c.stop_id = $1 ORDER BY c.opened_at, c.id`, [stopId])).rows
  const changes = (await pool().query(
    `SELECT v.version, v.changed_at AS "changedAt", d.name AS "changedBy", v.change FROM stop_changes v JOIN people d ON d.id = v.changed_by
     WHERE v.stop_id = $1 ORDER BY v.version`, [stopId])).rows
  return { stop, actions, conflicts, changes }
}

/** A person decides: count the worker's held work, or leave the plan as it is. The records stay either way. */
export function resolveConflict(dispatcher: Person, conflictId: string, body: unknown) {
  const { decision, comment } = shape(body, {
    decision: (v) => v === 'accept_work' || v === 'keep_plan', comment: text(1_000, 0),
  }, 'decision') as { decision: 'accept_work' | 'keep_plan'; comment: string }
  return transaction(async (tx) => {
    const found = (await tx.query(`SELECT stop_id FROM conflicts WHERE id = $1`, [conflictId])).rows[0]
    if (!found) throw new Refusal('bad_request', 'There is no such conflict')
    // Same lock order as a worker's record: the stop first.
    const stop = (await tx.query(`SELECT status, version FROM stops WHERE id = $1 FOR UPDATE`, [found.stop_id])).rows[0]
    const conflict = (await tx.query(
      `UPDATE conflicts SET resolved_at = now(), resolved_by = $2, decision = $3, comment = $4
       WHERE id = $1 AND resolved_at IS NULL RETURNING stop_id, kind`, [conflictId, dispatcher.id, decision, comment])).rows[0]
    if (!conflict) throw new Refusal('stale', 'Someone already decided this one')
    if (decision === 'accept_work') {
      const last = (await tx.query(
        `SELECT kind FROM actions WHERE conflict_id = $1
         ORDER BY kind IN ('finish', 'could_not') DESC, received_no DESC LIMIT 1`, [conflictId])).rows[0]
      const status = last.kind === 'finish' ? 'done' : last.kind === 'could_not' ? 'could_not'
        : stop.status === 'done' || stop.status === 'could_not' ? stop.status : 'in_progress' // a check-in does not open a finished stop again
      await tx.query(`UPDATE stops SET status = $2, version = $3 WHERE id = $1`, [conflict.stop_id, status, stop.version + 1])
      await tx.query(`INSERT INTO stop_changes (stop_id, version, changed_by, change) VALUES ($1,$2,$3,$4)`,
        [conflict.stop_id, stop.version + 1, dispatcher.id, { status: { from: stop.status, to: status }, conflict: conflict.kind }])
    }
    return { stopId: conflict.stop_id as string }
  })
}

export async function photoBytes(photoId: string): Promise<Buffer | null> {
  const row = (await pool().query(
    `SELECT string_agg(t.bytes, ''::bytea ORDER BY t.start_at) AS bytes FROM photos p JOIN photo_parts t ON t.photo_id = p.id
     WHERE p.id = $1 AND p.completed_at IS NOT NULL`, [photoId])).rows[0]
  return row?.bytes ?? null
}
