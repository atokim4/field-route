import { createHash } from 'node:crypto'
import type { ActionRequest, PhotoProgress, Receipt, Stop } from '@field/sync/protocol'
import type pg from 'pg'
import type { Person } from './auth.ts'
import { pool, transaction } from './db.ts'
import { Refusal } from './errors.ts'
import { decide } from './rules.ts'

export const STOP_COLUMNS = `id, route_date AS "routeDate", position, customer, address, lat, lng, fence_m AS "fenceM",
  time_window AS "window", instructions, checklist, status, version`

const notYours = () => new Refusal('not_your_stop', 'This stop was never on your route')

export async function routeFor(worker: Person, date: string): Promise<Stop[]> {
  return (await pool().query(
    `SELECT ${STOP_COLUMNS}, ARRAY(SELECT a.id FROM actions a JOIN conflicts c ON c.id = a.conflict_id
         WHERE a.stop_id = stops.id AND a.worker_id = $1 AND c.decision = 'accept_work') AS accepted
     FROM stops WHERE assignee_id = $1 AND route_date = $2 ORDER BY position, id`, [worker.id, date])).rows
}

/** Everything that must be the same when a key is repeated. `phoneSentAt` changes with every try. */
function fingerprint(a: ActionRequest): Buffer {
  const payload = Object.entries(a.payload).sort(([x], [y]) => (x < y ? -1 : 1))
  return createHash('sha256').update(JSON.stringify([a.deviceId, a.stopId, a.seq, a.kind, payload, a.baseVersion, a.phoneTime])).digest()
}

/** Stores one record and its effect in one transaction. Repeating it gives the first answer again. */
export function takeAction(worker: Person, action: ActionRequest): Promise<Receipt> {
  const print = fingerprint(action)
  return transaction(async (tx) => {
    // The lock puts everything about one stop in a line: repeats, other phones, and the dispatcher.
    const stop = (await tx.query(
      `SELECT assignee_id, status, details_version FROM stops WHERE id = $1 FOR UPDATE`, [action.stopId])).rows[0]
    if (!stop) throw notYours()

    const earlier = (await tx.query(`SELECT worker_id, fingerprint, receipt FROM actions WHERE id = $1`, [action.id])).rows[0]
    if (earlier) {
      if (earlier.worker_id !== worker.id || !print.equals(earlier.fingerprint)) {
        throw new Refusal('key_reused', 'This id was already used for a different record')
      }
      return earlier.receipt as Receipt
    }

    const assigned = await tx.query(`SELECT 1 FROM stop_assignments WHERE stop_id = $1 AND person_id = $2`, [action.stopId, worker.id])
    if (assigned.rowCount === 0) throw notYours()

    const { expected } = (await tx.query(
      `SELECT coalesce(max(seq), 0) + 1 AS expected FROM actions WHERE stop_id = $1 AND worker_id = $2 AND device_id = $3`,
      [action.stopId, worker.id, action.deviceId])).rows[0]
    if (action.seq !== expected) {
      throw new Refusal('out_of_order', `Record ${expected} of this stop has to come first`, { expectedSeq: expected })
    }

    const { conflict, status } = decide(
      { assigneeId: stop.assignee_id, status: stop.status, detailsVersion: stop.details_version },
      { workerId: worker.id, kind: action.kind, baseVersion: action.baseVersion })
    const receipt: Receipt = {
      actionId: action.id, outcome: conflict ? 'held' : 'applied', conflict, stopStatus: status, serverTime: Date.now(),
    }
    // One open question per stop, worker and kind; later records join it.
    const conflictId = conflict && (await tx.query(
      `INSERT INTO conflicts (stop_id, worker_id, kind) VALUES ($1,$2,$3)
       ON CONFLICT (stop_id, worker_id, kind) WHERE resolved_at IS NULL DO UPDATE SET kind = excluded.kind RETURNING id`,
      [action.stopId, worker.id, conflict])).rows[0].id
    await tx.query(
      `INSERT INTO actions (id, stop_id, worker_id, device_id, seq, kind, payload, base_version, phone_time, phone_sent_at, server_time, fingerprint, receipt, conflict_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,to_timestamp($9::float8/1000),to_timestamp($10::float8/1000),to_timestamp($11::float8/1000),$12,$13,$14)`,
      [action.id, action.stopId, worker.id, action.deviceId, action.seq, action.kind, action.payload, action.baseVersion,
        action.phoneTime, action.phoneSentAt, receipt.serverTime, print, receipt, conflictId])
    if (action.kind === 'photo') {
      const p = action.payload as { photoId: string; size: number; sha256: string }
      const added = await tx.query(
        `INSERT INTO photos (id, action_id, size, sha256) VALUES ($1,$2,$3,$4) ON CONFLICT (id) DO NOTHING`,
        [p.photoId, action.id, p.size, p.sha256])
      if (added.rowCount === 0) throw new Refusal('key_reused', 'This photo id was already used')
    }
    if (!conflict && status !== stop.status) {
      await tx.query(`UPDATE stops SET status = $2 WHERE id = $1`, [action.stopId, status])
    }
    return receipt
  })
}

async function photoOf(db: pg.Pool | pg.PoolClient, worker: Person, photoId: string, lock = '') {
  const photo = (await db.query(
    `SELECT p.size, p.sha256, p.received, p.completed_at IS NOT NULL AS complete
     FROM photos p JOIN actions a ON a.id = p.action_id WHERE p.id = $1 AND a.worker_id = $2 ${lock}`, [photoId, worker.id])).rows[0]
  if (!photo) throw new Refusal('not_your_stop', 'No record of yours names this photo')
  return photo as { size: number; sha256: string; received: number; complete: boolean }
}

export async function photoProgress(worker: Person, photoId: string): Promise<PhotoProgress> {
  const { received, complete } = await photoOf(pool(), worker, photoId)
  return { photoId, received, complete }
}

/** Adds one part at exactly the place where the picture stops now. */
export async function takePart(worker: Person, photoId: string, offset: number, bytes: Buffer): Promise<PhotoProgress> {
  const result = await transaction(async (tx) => {
    const photo = await photoOf(tx, worker, photoId, 'FOR UPDATE OF p')
    if (photo.complete) return { photoId, received: photo.size, complete: true }
    if (offset !== photo.received) {
      throw new Refusal('wrong_offset', `Go on from byte ${photo.received}`, { received: photo.received })
    }
    if (bytes.length === 0 || offset + bytes.length > photo.size) throw new Refusal('bad_request', 'The part does not fit the photo')
    await tx.query(`INSERT INTO photo_parts (photo_id, start_at, bytes) VALUES ($1,$2,$3)`, [photoId, offset, bytes])
    const received = offset + bytes.length
    if (received < photo.size) {
      await tx.query(`UPDATE photos SET received = $2 WHERE id = $1`, [photoId, received])
      return { photoId, received, complete: false }
    }
    const { sha256 } = (await tx.query(
      `SELECT encode(sha256(string_agg(bytes, ''::bytea ORDER BY start_at)), 'hex') AS sha256 FROM photo_parts WHERE photo_id = $1`, [photoId])).rows[0]
    if (sha256 !== photo.sha256) {
      await tx.query(`DELETE FROM photo_parts WHERE photo_id = $1`, [photoId])
      await tx.query(`UPDATE photos SET received = 0 WHERE id = $1`, [photoId])
      return null // committed, so that the next try starts clean
    }
    await tx.query(`UPDATE photos SET received = size, completed_at = now() WHERE id = $1`, [photoId])
    return { photoId, received, complete: true }
  })
  if (!result) throw new Refusal('hash_mismatch', 'The photo arrived damaged, send it again', { received: 0 })
  return result
}
