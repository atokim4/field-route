import { FINISHING, LIMITS, MAX_PHOTO_BYTES, PART_SIZE } from './protocol.ts'
import type { ActionKind, ActionRequest, ErrorBody, Payloads, PhotoProgress, Receipt, Stop } from './protocol.ts'
import type { HttpReply, Ports, Row } from './ports.ts'
import { SCHEMA } from './schema.ts'

export type Session = { workerId: string; token: string | null }

export type LocalAction = {
  id: string
  stopId: string
  seq: number
  kind: ActionKind
  payload: Payloads[ActionKind]
  phoneTime: number
  state: 'waiting' | 'sent' | 'attention'
  receipt: Receipt | null
  problem: string | null
  /** The office changed the stop and did not take this record; the stop is open again on this route. */
  setAside: boolean
  /** Only for photos. */
  photo: { file: string; size: number; sentBytes: number; state: string; problem: string | null } | null
}

export type LocalStop = Stop & { movedAway: boolean }

export type Summary = {
  waitingRecords: number
  waitingPhotos: number
  waitingBytes: number
  needAttention: number
  /** Recorded on this phone by someone who is not signed in now. */
  waitingForOthers: number
  signinRequired: boolean
  offline: boolean
}

export type FlushResult = { idle: boolean; signinRequired: boolean; retryInMs: number | null }

export type EngineOptions = { partSize?: number; backoffBaseMs?: number; backoffMaxMs?: number }

const MAX_RESTARTS = 3
/** Of the part size. 16 KB still arrives within the 30 seconds of a request on a very slow line. */
const SMALLEST_PART = 1 / 16
/** Failing after this long means a slow line. A line that is cut quickly gains nothing from smaller parts, only more requests. */
const SLOW_MS = 10_000

/** Nothing got through: no network, a cut connection, or a server that can't answer right now. */
class Unreachable extends Error {
  readonly retryAfterMs: number | null
  /** There was an answer, and it was a server error. Perhaps only this one record causes it. */
  readonly serverError: boolean
  constructor(retryAfterMs: number | null, serverError = false) {
    super('unreachable')
    this.retryAfterMs = retryAfterMs
    this.serverError = serverError
  }
}
class SigninRequired extends Error {}

/** Text the server is sure to take: half an emoji or a zero byte can't be stored, and too long is said now, not after sending. */
function storable<P extends object>(payload: P): P {
  return Object.fromEntries(Object.entries(payload).map(([field, value]) => {
    if (typeof value !== 'string') return [field, value]
    const max = LIMITS[field as keyof typeof LIMITS] ?? Infinity
    if (value.length > max) throw new Error(`Not saved: this is too long (${value.length} characters, ${max} fit)`)
    return [field, value.replace(/[\uD800-\uDFFF]/gu, '\uFFFD').replaceAll('\0', '\uFFFD')]
  })) as P
}

export type Engine = ReturnType<typeof openEngine>

export function openEngine(ports: Ports, options: EngineOptions = {}) {
  const { db, files } = ports
  const partSize = options.partSize ?? PART_SIZE
  const backoffBase = options.backoffBaseMs ?? 1_000
  const backoffMax = options.backoffMaxMs ?? 5 * 60_000
  const step = ports.step ?? (() => {})

  db.exec(SCHEMA)
  db.run(`INSERT OR IGNORE INTO meta (k, v) VALUES ('device_id', ?)`, [ports.uuid()])
  const deviceId = String(db.all(`SELECT v FROM meta WHERE k = 'device_id'`)[0]!.v)

  let session: Session | null = null
  let signinRequired = false
  let failures = 0
  let retryAt = 0 // on the uptime clock
  let part = partSize // smaller after a part took too long
  const serverErrors = new Map<string, number>() // per record or photo, since something last went through or the line failed
  let running: Promise<FlushResult> | null = null
  const listeners = new Set<() => void>()
  const changed = () => listeners.forEach((l) => l())

  function worker(): string {
    if (!session) throw new Error('Nobody has signed in on this phone yet')
    return session.workerId
  }

  // ---------------------------------------------------------------- recording

  function findIntent(workerId: string, intent: string): string | null {
    const row = db.all(`SELECT id FROM actions WHERE worker_id = ? AND intent = ?`, [workerId, intent])[0]
    return row ? String(row.id) : null
  }

  function insertAction<K extends ActionKind>(
    workerId: string, stopId: string, kind: K, payload: Payloads[K], intent: string, seen: number | undefined, alsoInsert?: (actionId: string) => void,
  ): string {
    const id = ports.uuid()
    db.transaction(() => {
      const stop = db.all(`SELECT json FROM stops WHERE worker_id = ? AND id = ?`, [workerId, stopId])[0]
      if (!stop) throw new Error(`Stop ${stopId} is not on this phone`)
      const last = db.all(`SELECT coalesce(max(seq), 0) AS seq FROM actions WHERE worker_id = ? AND stop_id = ?`, [workerId, stopId])[0]!
      db.run(
        `INSERT INTO actions (id, intent, worker_id, stop_id, seq, kind, payload, base_version, phone_time) VALUES (?,?,?,?,?,?,?,?,?)`,
        [id, intent, workerId, stopId, Number(last.seq) + 1, kind, JSON.stringify(payload),
          seen ?? (JSON.parse(String(stop.json)) as Stop).version, ports.now()],
      )
      alsoInsert?.(id)
      step('record.before_commit')
    })
    step('record.committed')
    changed()
    return id
  }

  /**
   * Writes the action to disk and returns. The screen may say "done" only after this returned.
   * `intent` names the tap: the same intent twice gives back the first action.
   * `seen` is the version of the stop on the screen at the tap. A new route may have come in since.
   */
  function record<K extends Exclude<ActionKind, 'photo'>>(stopId: string, kind: K, payload: Payloads[K], intent: string, seen?: number): string {
    const workerId = worker()
    // A stop is closed once, whichever of the two buttons was pressed. If the office gave it back, once more.
    const givenBack = () => actions(stopId).filter((a) => a.setAside && FINISHING.includes(a.kind)).length
    const key = FINISHING.includes(kind) ? `${stopId}:close:${givenBack()}` : intent
    return findIntent(workerId, key) ?? insertAction(workerId, stopId, kind, storable(payload), key, seen)
  }

  /** Copies the picture out of the camera's cache folder, hashes it, then writes the record. */
  async function recordPhoto(stopId: string, sourceUri: string, label: string, intent: string, seen?: number): Promise<string> {
    const workerId = worker()
    const existing = findIntent(workerId, intent)
    if (existing) return existing
    const photoId = ports.uuid()
    const file = `${photoId}.jpg`
    const { size, sha256 } = await files.keep(sourceUri, file)
    if (size === 0 || size > MAX_PHOTO_BYTES) {
      await files.remove(file)
      throw new Error(size === 0 ? 'The camera gave an empty picture. Take it again.' : 'This picture is too large. Take it again with a lower camera resolution.')
    }
    step('photo.copied')
    const raced = findIntent(workerId, intent) // the second tap of a double tap, while we were copying
    if (raced) {
      await files.remove(file)
      return raced
    }
    return insertAction(workerId, stopId, 'photo', storable({ photoId, sha256, size, label }), intent, seen, (actionId) =>
      db.run(`INSERT INTO photos (id, action_id, file, size, sha256) VALUES (?,?,?,?,?)`, [photoId, actionId, file, size, sha256]))
  }

  /**
   * Call before the camera opens. Android may close the app meanwhile, and after the restart
   * the worker may be looking at another stop. The picture still belongs to this one.
   */
  function openingCamera(stopId: string, seen: number): void {
    db.run(`INSERT OR REPLACE INTO meta (k, v) VALUES ('camera', ?)`, [JSON.stringify({ workerId: worker(), stopId, seen })])
  }

  async function recordCameraPhoto(sourceUri: string, label: string): Promise<string> {
    const row = db.all(`SELECT v FROM meta WHERE k = 'camera'`)[0]
    const from = row && JSON.parse(String(row.v)) as { workerId: string; stopId: string; seen: number }
    if (!from || from.workerId !== worker()) throw new Error('It is not known which stop this picture belongs to. Take it again.')
    return recordPhoto(from.stopId, sourceUri, label, `photo:${sourceUri}`, from.seen)
  }

  // ------------------------------------------------------------------ sending

  async function call(request: Parameters<Ports['http']>[0]): Promise<HttpReply> {
    let reply: HttpReply
    try {
      reply = await ports.http(request)
    } catch {
      throw new Unreachable(null)
    }
    if (reply.status === 401) throw new SigninRequired()
    if (reply.status >= 500 || reply.status === 429 || reply.status === 408) throw new Unreachable(reply.retryAfterMs, reply.status >= 500)
    // A hotel or café login page answers 200 with HTML. That is not our server saying yes.
    if (reply.body === null || typeof reply.body !== 'object') throw new Unreachable(null)
    return reply
  }

  function park(table: 'actions' | 'photos', id: string, error: ErrorBody) {
    db.run(`UPDATE ${table} SET state = 'attention', problem = ? WHERE id = ?`, [error.message || error.error, id])
  }

  /** The server lost confirmed records (a restored backup, say). We still have them: send again from there. */
  function rewindSent(workerId: string, stopId: string, fromSeq: number): boolean {
    const lane = [workerId, stopId, fromSeq]
    const have = db.all(`SELECT 1 AS x FROM actions WHERE worker_id = ? AND stop_id = ? AND seq = ? AND state = 'sent'`, lane)
    if (have.length > 0) {
      db.transaction(() => {
        db.run(`UPDATE photos SET state = 'waiting', sent_bytes = 0, problem = NULL WHERE action_id IN
          (SELECT id FROM actions WHERE worker_id = ? AND stop_id = ? AND seq >= ?)`, lane)
        db.run(`UPDATE actions SET state = 'waiting' WHERE worker_id = ? AND stop_id = ? AND seq >= ? AND state = 'sent'`, lane)
      })
      return true
    }
    return false
  }

  async function sendAction(row: Row, token: string): Promise<void> {
    const request: ActionRequest = {
      id: String(row.id), deviceId, stopId: String(row.stop_id), seq: Number(row.seq),
      kind: row.kind as ActionKind, payload: JSON.parse(String(row.payload)),
      baseVersion: Number(row.base_version), phoneTime: Number(row.phone_time), phoneSentAt: ports.now(),
    }
    step('action.before_send')
    const reply = await call({ method: 'POST', path: '/api/v1/actions', token, json: request })
    step('action.replied')
    if (reply.status === 200) {
      const receipt = reply.body as Receipt
      if (receipt.actionId !== request.id) throw new Unreachable(null)
      db.run(`UPDATE actions SET state = 'sent', receipt = ?, problem = NULL WHERE id = ?`, [JSON.stringify(receipt), request.id])
      step('action.marked')
      return
    }
    const error = reply.body as ErrorBody
    if (error.error === 'out_of_order' && error.expectedSeq !== undefined && error.expectedSeq < request.seq
      && rewindSent(String(row.worker_id), String(row.stop_id), error.expectedSeq)) return
    park('actions', request.id, error)
  }

  async function sendPhoto(row: Row, token: string): Promise<void> {
    const id = String(row.id)
    const size = Number(row.size)
    const path = `/api/v1/photos/${id}`
    // The server's count is the truth, ours may be from before a cut.
    let reply = await call({ method: 'GET', path, token })
    for (;;) {
      const body = reply.body as PhotoProgress & ErrorBody
      if (reply.status === 200 && body.complete) {
        db.run(`UPDATE photos SET state = 'sent', sent_bytes = size, problem = NULL WHERE id = ?`, [id])
        step('photo.marked')
        changed()
        return
      }
      if (reply.status === 422 && body.error === 'hash_mismatch' && Number(row.restarts) < MAX_RESTARTS) {
        db.run(`UPDATE photos SET restarts = restarts + 1, sent_bytes = 0 WHERE id = ?`, [id])
        return
      }
      if (reply.status === 403 && body.error === 'not_your_stop' && Number(row.restarts) < MAX_RESTARTS) {
        db.run(`UPDATE photos SET restarts = restarts + 1 WHERE id = ?`, [id])
        if (rewindSent(String(row.worker_id), String(row.stop_id), Number(row.seq))) return
      }
      if (typeof body.received !== 'number' || (reply.status !== 200 && body.error !== 'wrong_offset') || body.received >= size) {
        park('photos', id, body)
        return
      }
      const offset = body.received
      db.run(`UPDATE photos SET sent_bytes = ? WHERE id = ?`, [offset, id])
      changed()
      const length = Math.min(part, size - offset)
      const bytes = await files.read(String(row.file), offset, length).catch(() => null)
      if (bytes?.length !== length) {
        // Tell the worker now, while they can take it again, and let the other photos through.
        park('photos', id, { error: 'bad_request', message: 'This photo can no longer be read on the phone. Take it again.' })
        return
      }
      step('part.before_send')
      const startedAt = ports.uptime()
      try {
        reply = await call({ method: 'PUT', path: `${path}?offset=${offset}`, token, bytes })
      } catch (error) {
        if (error instanceof Unreachable && ports.uptime() - startedAt > SLOW_MS) part = Math.max(Math.ceil(partSize * SMALLEST_PART), Math.floor(part / 2))
        throw error
      }
      step('part.replied')
    }
  }

  /**
   * Oldest record whose stop has nothing stuck in front of it. Records go before pictures:
   * on a bad line the office first learns that the job is done, then gets the images.
   * What gives a server error goes behind the rest, so that one bad record can't hold up the other stops.
   */
  function nextJob(workerId: string): { kind: 'action' | 'photo'; row: Row } | null {
    const actions = db.all(
      `SELECT * FROM actions a WHERE worker_id = ? AND state = 'waiting' AND NOT EXISTS (
         SELECT 1 FROM actions b WHERE b.worker_id = a.worker_id AND b.stop_id = a.stop_id AND b.seq < a.seq AND b.state <> 'sent')
       ORDER BY n`, [workerId])
    const photos = db.all(
      `SELECT p.*, a.worker_id, a.stop_id, a.seq FROM photos p JOIN actions a ON a.id = p.action_id
       WHERE a.worker_id = ? AND a.state = 'sent' AND p.state = 'waiting' ORDER BY a.n`, [workerId])
    const errors = (job: { row: Row }) => serverErrors.get(String(job.row.id)) ?? 0
    const jobs = [...actions.map((row) => ({ kind: 'action' as const, row })), ...photos.map((row) => ({ kind: 'photo' as const, row }))]
    return jobs.sort((a, b) => errors(a) - errors(b))[0] ?? null
  }

  async function drain(): Promise<FlushResult> {
    try {
      for (;;) {
        if (!session?.token) {
          signinRequired = true
          return { idle: false, signinRequired: true, retryInMs: null }
        }
        const wait = retryAt - ports.uptime()
        if (failures > 0 && wait > 0) return { idle: false, signinRequired: false, retryInMs: wait }
        const { workerId, token } = session
        const job = nextJob(workerId)
        if (!job) {
          part = partSize
          return { idle: true, signinRequired: false, retryInMs: null }
        }
        try {
          await (job.kind === 'action' ? sendAction(job.row, token!) : sendPhoto(job.row, token!))
          failures = 0
          serverErrors.clear()
        } catch (error) {
          if (error instanceof SigninRequired) {
            // Only if this is still the token that was refused; the worker may have signed in meanwhile.
            if (session?.token === token) session = { workerId, token: null }
          } else if (error instanceof Unreachable) {
            failures += 1
            const id = String(job.row.id)
            if (error.serverError) serverErrors.set(id, (serverErrors.get(id) ?? 0) + 1)
            else serverErrors.clear() // the line is the trouble now: back to records before pictures
            const ceiling = Math.min(backoffMax, backoffBase * 2 ** Math.min(failures - 1, 20))
            retryAt = ports.uptime() + Math.max(error.retryAfterMs ?? 0, ceiling * (0.5 + ports.random() / 2))
          } else throw error
        }
        changed()
      }
    } finally {
      changed()
    }
  }

  /** Sends what it can. Two calls at once share one run. */
  function flush(): Promise<FlushResult> {
    running ??= drain().finally(() => { running = null })
    return running
  }

  /** The network came back, or the worker pressed "send now": forget the waiting time. */
  function retryNow(): Promise<FlushResult> {
    retryAt = 0
    return flush()
  }

  /** Gets the day's route. Never touches what was recorded here, nor removes a stop: its screen may be open. */
  async function pull(routeDate: string): Promise<'ok' | 'offline' | 'signin_required'> {
    if (!session?.token) return 'signin_required'
    const { workerId, token } = session
    let reply: HttpReply
    try {
      reply = await call({ method: 'GET', path: `/api/v1/route?date=${encodeURIComponent(routeDate)}`, token })
    } catch (error) {
      if (error instanceof Unreachable) return 'offline'
      if (!(error instanceof SigninRequired)) throw error
      if (session?.token === token) session = { workerId, token: null }
      signinRequired = true
      changed()
      return 'signin_required'
    }
    const stops = (reply.body as { stops?: Stop[] }).stops
    if (reply.status !== 200 || !Array.isArray(stops)) return 'offline'
    db.transaction(() => {
      db.run(`UPDATE stops SET moved_away = 1 WHERE worker_id = ? AND route_date = ?`, [workerId, routeDate])
      for (const s of stops) {
        db.run(`INSERT INTO stops (id, worker_id, route_date, position, json, moved_away) VALUES (?,?,?,?,?,0)
          ON CONFLICT (worker_id, id) DO UPDATE SET route_date = excluded.route_date, position = excluded.position, json = excluded.json, moved_away = 0`,
          [s.id, workerId, s.routeDate, s.position, JSON.stringify(s)])
      }
    })
    changed()
    return 'ok'
  }

  // ------------------------------------------------------------------ reading

  /** The route as it is, and what was moved away after the worker had recorded something. */
  function stops(routeDate: string): LocalStop[] {
    return db.all(`SELECT json, moved_away FROM stops s WHERE worker_id = ? AND route_date = ?
        AND (moved_away = 0 OR EXISTS (SELECT 1 FROM actions a WHERE a.worker_id = s.worker_id AND a.stop_id = s.id))
      ORDER BY position, id`, [worker(), routeDate])
      .map((r) => ({ ...(JSON.parse(String(r.json)) as Stop), movedAway: r.moved_away === 1 }))
  }

  function routeDates(): string[] {
    return db.all(`SELECT DISTINCT route_date FROM stops WHERE worker_id = ? ORDER BY route_date`, [worker()])
      .map((r) => String(r.route_date))
  }

  function stop(id: string): LocalStop | null {
    const r = db.all(`SELECT json, moved_away FROM stops WHERE worker_id = ? AND id = ?`, [worker(), id])[0]
    return r ? { ...(JSON.parse(String(r.json)) as Stop), movedAway: r.moved_away === 1 } : null
  }

  function actions(stopId?: string): LocalAction[] {
    const known = new Map<string, LocalStop | null>()
    const setAside = (r: Row, receipt: Receipt | null) => {
      if (receipt?.outcome !== 'held') return false
      const id = String(r.stop_id)
      if (!known.has(id)) known.set(id, stop(id))
      const now = known.get(id)
      return !!now && !now.movedAway && (now.status === 'planned' || now.status === 'in_progress')
        && now.version > Number(r.base_version) && !now.accepted?.includes(String(r.id))
    }
    const rows = db.all(
      `SELECT a.*, p.file, p.size, p.sent_bytes, p.state AS photo_state, p.problem AS photo_problem
       FROM actions a LEFT JOIN photos p ON p.action_id = a.id
       WHERE a.worker_id = ? ${stopId ? 'AND a.stop_id = ?' : ''} ORDER BY a.n`, stopId ? [worker(), stopId] : [worker()])
    return rows.map((r) => ({ r, receipt: r.receipt ? JSON.parse(String(r.receipt)) as Receipt : null })).map(({ r, receipt }) => ({
      id: String(r.id), stopId: String(r.stop_id), seq: Number(r.seq), kind: r.kind as ActionKind,
      payload: JSON.parse(String(r.payload)), phoneTime: Number(r.phone_time), state: r.state as LocalAction['state'],
      receipt, setAside: setAside(r, receipt), problem: r.problem as string | null,
      photo: r.file === null ? null : {
        file: String(r.file), size: Number(r.size), sentBytes: Number(r.sent_bytes),
        state: String(r.photo_state), problem: r.photo_problem as string | null,
      },
    }))
  }

  function summary(): Summary {
    const me = session?.workerId ?? ''
    const count = (sql: string, params: string[]) => Number(db.all(sql, params)[0]!.c ?? 0)
    const openPhotos = `FROM photos p JOIN actions a ON a.id = p.action_id WHERE a.worker_id = ? AND p.state = `
    return {
      waitingRecords: count(`SELECT count(*) AS c FROM actions WHERE worker_id = ? AND state = 'waiting'`, [me]),
      waitingPhotos: count(`SELECT count(*) AS c ${openPhotos}'waiting'`, [me]),
      waitingBytes: count(`SELECT sum(p.size - p.sent_bytes) AS c ${openPhotos}'waiting'`, [me]),
      needAttention: count(`SELECT count(*) AS c FROM actions WHERE worker_id = ? AND state = 'attention'`, [me])
        + count(`SELECT count(*) AS c ${openPhotos}'attention'`, [me]),
      waitingForOthers: count(
        `SELECT count(*) AS c FROM actions a LEFT JOIN photos p ON p.action_id = a.id
         WHERE a.worker_id <> ? AND (a.state <> 'sent' OR p.state <> 'sent')`, [me]),
      signinRequired,
      offline: failures > 0,
    }
  }

  /** Puts everything the server refused back in the queue, after somebody fixed the cause. */
  function retryRefused(): Promise<FlushResult> {
    const me = worker()
    db.transaction(() => {
      db.run(`UPDATE actions SET state = 'waiting', problem = NULL WHERE worker_id = ? AND state = 'attention'`, [me])
      db.run(`UPDATE photos SET state = 'waiting', problem = NULL, restarts = 0
        WHERE state = 'attention' AND action_id IN (SELECT id FROM actions WHERE worker_id = ?)`, [me])
    })
    return retryNow()
  }

  /** Run once at start, before any recording: pictures copied just before a crash that no record points to. */
  async function removeOrphans(): Promise<number> {
    const known = new Set(db.all(`SELECT file FROM photos`).map((r) => r.file))
    const orphans = (await files.list()).filter((f) => !known.has(f))
    for (const f of orphans) await files.remove(f)
    return orphans.length
  }

  return {
    deviceId, record, recordPhoto, openingCamera, recordCameraPhoto, flush, retryNow, retryRefused, pull, stops, routeDates, stop, actions, summary, removeOrphans,
    hasIntent: (intent: string) => findIntent(worker(), intent) !== null,
    setSession(next: Session | null) {
      session = next
      signinRequired = next !== null && next.token === null
      failures = 0
      retryAt = 0
      changed()
    },
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
}
