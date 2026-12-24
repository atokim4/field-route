// One lane of fault runs: a real server process on its own database, a bad line in front of it,
// and a phone process that is started again every time it gets killed.
import { createHash, randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createInterface } from 'node:readline'
import pg from 'pg'
import { hashSecret } from 'web/src/server/auth.ts'
import type { Plan, Tap } from './plan.ts'
import { startProxy } from './proxy.ts'
import { freePort } from './postgres.ts'
import { seeded } from './random.ts'
import { nextCommand, startService } from './service.ts'

export type Variant = 'field-route' | 'simple'
export type SeedResult = {
  seed: number; fault: string; variant: Variant
  recorded: number; lost: string[]; doubled: string[]; stopsOutOfOrder: number; stopsOutOfOrderByPhoneTime: number
  officeChange: string | null; overwrittenSilently: boolean; conflictShown: string | null; wrongRule: string | null
  stuck: number; needAttention: number; killedAt: string[]; lastRequests?: string[]; lostReplies: number; cutRequests: number; serverRestarts: number; ms: number
}

const ROUTE_DATE = '2027-01-12'
const PIN = '4711'

export async function openLane(databaseUrl: string, variant: Variant, tmp: string) {
  // The dispatcher and the sign-in always use the real server. The simple version's records go to its own small one.
  const db = new pg.Pool({ connectionString: databaseUrl, max: 4 })
  db.on('error', () => {})
  const env = { DATABASE_URL: databaseUrl, DATABASE_POOL: '5' }
  const service = await startService(nextCommand, await freePort(), env)
  const simple = variant === 'simple' ? await startService((p) => [path.join(import.meta.dirname, '../simple/server.ts'), String(p)], await freePort(), env) : null
  const target = simple ?? service
  const proxy = await startProxy(target.port)
  const api = `http://127.0.0.1:${service.port}/api/v1`
  const secret = await hashSecret(PIN)

  const person = async (role: string) => (await db.query(
    `INSERT INTO people (role, code, name, secret_hash) VALUES ($1, $2, $2, $3) RETURNING id, code`, [role, `${role}-${randomUUID()}`, secret])).rows[0] as { id: string; code: string }
  const office = await person('dispatcher')
  let officeToken = ''

  async function call(method: string, p: string, body?: object) {
    const reply = await fetch(`${api}/${p}`, {
      method, headers: { authorization: `Bearer ${officeToken}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body),
    })
    const json = await reply.json() as Record<string, any>
    if (!reply.ok) throw new Error(`${method} ${p}: ${reply.status} ${JSON.stringify(json)}`)
    return json
  }
  officeToken = (await call('POST', 'login', { code: office.code, pin: PIN })).token

  async function run(plan: Plan): Promise<SeedResult> {
    const began = performance.now()
    const r = seeded(plan.seed + 1_000_000)
    const dir = path.join(tmp, `${variant}-${plan.seed}`)
    await mkdir(path.join(dir, 'cache'), { recursive: true })
    const [worker, other] = [await person('worker'), await person('worker')]
    const taps = plan.steps.filter((s): s is Tap => s.type === 'tap')
    const stops: { id: string; version: number }[] = []
    for (let i = 0; i < plan.stops; i += 1) {
      stops.push(await call('POST', 'dispatch/stops', {
        routeDate: ROUTE_DATE, position: i + 1, customer: `Customer ${i + 1}`, address: `${i + 1} Example Street`, lat: 41.31, lng: 69.28, fenceM: 120, window: '',
        instructions: '', checklist: taps.filter((t) => t.stop === i && t.kind === 'check').map((t) => t.mark), assigneeId: worker.id,
      }) as { id: string; version: number })
    }
    const photoHash = new Map<string, string>()
    for (const t of taps) if (t.kind === 'photo') {
      const bytes = r.bytes(t.photoBytes)
      photoHash.set(`${t.stop}/${t.mark}`, createHash('sha256').update(bytes).digest('hex'))
      await writeFile(path.join(dir, 'cache', `${t.mark}.jpg`), bytes)
    }

    const before = { ...proxy.counts, restarts: target.restarts() }
    proxy.set(plan.line, r)
    const saved = new Set<string>()
    const killedAt: string[] = []
    const pausesDone = new Set<number>()
    let office: string | null = null
    let restarting: Promise<void> = Promise.resolve()
    let summary = { waitingRecords: 0, waitingPhotos: 0, needAttention: 0 }

    let requests: string[] | undefined

    async function atPause(id: number) {
      if (pausesDone.has(id)) return
      pausesDone.add(id)
      const p = plan.steps.find((s) => s.type === 'pause' && s.id === id)
      if (p?.type !== 'pause') return
      if (p.clearCache) for (const f of await readdir(path.join(dir, 'cache'))) if (saved.has(f.slice(0, -4))) await rm(path.join(dir, 'cache', f))
      if (p.expireSignin) await db.query(`UPDATE sessions SET expires_at = now() - interval '1 second' WHERE person_id = $1`, [worker.id])
      if (p.change) {
        await restarting
        const stop = stops[p.change.stop]!
        office = p.change.what
        await call('POST', `dispatch/stops/${stop.id}`, { version: stop.version, ...{
          move: { assigneeId: other.id }, cancel: { status: 'cancelled' }, details: { address: '99 Other Street', lat: 41.35 }, reorder: { position: 50, window: '15:00 to 16:00' },
        }[p.change.what] })
      }
      if (p.restartServer) {
        const [wait, down] = [r.int(0, 30), r.int(5, 60)]
        restarting = restarting.then(() => new Promise((x) => setTimeout(x, wait))).then(() => target.restart(down))
      }
    }

    for (let start = 0; ; start += 1) {
      const file = path.join(dir, 'config.json')
      await writeFile(file, JSON.stringify({
        plan, dir, url: proxy.url, signinUrl: api, code: worker.code, pin: PIN, stopIds: stops.map((s) => s.id), dieAtStep: plan.kills[start] ?? null, routeDate: ROUTE_DATE,
      }))
      const child = spawn(process.execPath, [path.join(import.meta.dirname, variant === 'simple' ? '../simple/phone.ts' : '../phone.ts'), file], {
        env: { ...process.env, NODE_NO_WARNINGS: '1' }, stdio: ['pipe', 'pipe', 'pipe'],
      })
      let errors = ''
      child.stderr.on('data', (c: Buffer) => { errors += c })
      child.stdin.on('error', () => {})
      let hung = false
      const limit = setTimeout(() => { hung = true; child.kill('SIGKILL') }, 40_000)
      const gone = new Promise<void>((x) => child.once('close', () => x()))
      for await (const line of createInterface({ input: child.stdout })) {
        const m = JSON.parse(line) as { saved?: string; pause?: number; died?: string; done?: typeof summary; requests?: string[] }
        if (m.saved) saved.add(m.saved)
        if (m.died) killedAt.push(m.died)
        if (m.done) { summary = m.done; requests = m.requests }
        if (m.pause !== undefined) { await atPause(m.pause); child.stdin.write('go\n') }
      }
      await gone
      clearTimeout(limit)
      if (hung) throw new Error(`seed ${plan.seed} ${variant}: the phone process hung\n${errors}`)
      if (child.signalCode === 'SIGKILL') continue
      if (child.exitCode !== 0) throw new Error(`seed ${plan.seed} ${variant}: phone process failed\n${errors}`)
      break
    }
    await restarting

    // What the office has, read back independently of the phone.
    const lost: string[] = []
    const doubled: string[] = []
    let stopsOutOfOrder = 0
    let stopsOutOfOrderByPhoneTime = 0
    let conflictShown: string | null = null
    let overwrittenSilently = false
    let wrongRule: string | null = null
    for (let i = 0; i < stops.length; i += 1) {
      const id = stops[i]!.id
      const detail = await call('GET', `dispatch/stops/${id}`)
      const pictures = variant === 'simple'
        ? (await db.query(`SELECT mark, encode(sha256(photo), 'hex') AS hash FROM simple_records WHERE stop_id = $1 AND photo IS NOT NULL`, [id])).rows
        : (await db.query(`SELECT a.payload->>'label' AS mark, encode(sha256(string_agg(t.bytes, ''::bytea ORDER BY t.start_at)), 'hex') AS hash
             FROM actions a JOIN photos p ON p.action_id = a.id JOIN photo_parts t ON t.photo_id = p.id
             WHERE a.stop_id = $1 AND p.completed_at IS NOT NULL GROUP BY a.id`, [id])).rows
      const good = new Set(pictures.filter((p) => p.hash === photoHash.get(`${i}/${p.mark}`)).map((p) => p.mark as string))
      const mine = taps.filter((t) => t.stop === i).map((t) => t.mark)
      const markOf = (a: any): string => ({ check: a.payload.item, note: a.payload.text, signature: a.payload.signedBy, photo: a.payload.label } as Record<string, string>)[a.kind]
        ?? mine.find((m) => m.endsWith(a.kind))!
      const [arrived, byPhoneTime] = variant === 'simple'
        ? [(await db.query(`SELECT mark FROM simple_records WHERE stop_id = $1 ORDER BY id`, [id])).rows.map((x) => x.mark as string),
           (await db.query(`SELECT mark FROM simple_records WHERE stop_id = $1 ORDER BY created_at, id`, [id])).rows.map((x) => x.mark as string)]
        : [detail.actions.map(markOf) as string[], detail.actions.map(markOf) as string[]]

      for (const m of mine) {
        const times = arrived.filter((x) => x === m).length
        const whole = times > 0 && (!m.endsWith('photo') || good.has(m))
        if (saved.has(m) && !whole) lost.push(m)
        if (times > 1) doubled.push(m)
      }
      const inOrder = (list: string[]) => { const first = [...new Set(list)]; return first.every((m, k) => k === 0 || mine.indexOf(first[k - 1]!) < mine.indexOf(m)) }
      if (!inOrder(arrived)) stopsOutOfOrder += 1
      if (!inOrder(byPhoneTime)) stopsOutOfOrderByPhoneTime += 1

      const change = plan.steps.find((s) => s.type === 'pause' && s.change?.stop === i)
      const expected = change?.type === 'pause' ? { move: 'worked_after_move', cancel: 'worked_after_cancel', details: 'details_changed', reorder: null }[change.change!.what] : null
      const open = (detail.conflicts as { kind: string; resolvedAt: string | null }[]).filter((c) => !c.resolvedAt).map((c) => c.kind)
      if (change) conflictShown = open.join('+') || null
      if (expected && !open.includes(expected) && ['done', 'could_not'].includes(detail.stop.status)) overwrittenSilently = true
      if (variant === 'field-route') {
        const wanted = expected ? [expected] : []
        if (open.join() !== wanted.join()) wrongRule = `stop ${i}: conflicts [${open}] instead of [${wanted}]`
        if ((detail.stop.status === 'done') !== (expected === null)) wrongRule = `stop ${i}: status ${detail.stop.status}`
      }
    }
    await rm(dir, { recursive: true, force: true })
    return {
      seed: plan.seed, fault: plan.fault, variant, recorded: saved.size, lost, doubled, stopsOutOfOrder, stopsOutOfOrderByPhoneTime,
      officeChange: office, overwrittenSilently, conflictShown, wrongRule,
      stuck: summary.waitingRecords + (summary.waitingPhotos ?? 0), needAttention: summary.needAttention ?? 0, killedAt,
      ...(summary.waitingRecords + (summary.waitingPhotos ?? 0) > 0 && requests ? { lastRequests: requests } : {}),
      lostReplies: proxy.counts.lostReplies - before.lostReplies, cutRequests: proxy.counts.cutRequests - before.cutRequests,
      serverRestarts: target.restarts() - before.restarts, ms: Math.round(performance.now() - began),
    }
  }

  return { run, output: () => target.output(), async close() { proxy.close(); await service.down(); await simple?.down(); await db.end() } }
}
