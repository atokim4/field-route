import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { after, before } from 'node:test'
import { openEngine, type ActionRequest, type Engine, type HttpReply, type Ports } from '@field/sync'
import type pg from 'pg'
import { hashSecret } from 'web/src/server/auth.ts'
import { handle } from 'web/src/server/api.ts'
import { pool } from 'web/src/server/db.ts'
import { openDb, openFiles, openHttp } from '../lib/node-ports.ts'
import { startPostgres } from '../lib/postgres.ts'

export const DAY = '2027-01-12'
export const PIN = '4711'
export let base = ''
let db: pg.Pool
export const sql = async (text: string, params: unknown[] = []) => (await db.query(text, params)).rows

/** The app's request handler behind a plain Node server, on a real Postgres. The fault runs use Next.js itself. */
export function useServer(prepare: () => Promise<void>) {
  let server: Server
  let postgres: Awaited<ReturnType<typeof startPostgres>> | null = null
  before(async () => {
    if (!process.env.TEST_DATABASE_URL) postgres = await startPostgres(['test'])
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? postgres!.url('test')
    db = pool()
    server = createServer(async (req, res) => {
      const init: RequestInit & { duplex: 'half' } = { method: req.method!, headers: req.headers as Record<string, string>, duplex: 'half' }
      if (req.method !== 'GET') init.body = Readable.toWeb(req) as ReadableStream
      const reply = await handle(new Request(`http://localhost${req.url}`, init))
      res.writeHead(reply.status, Object.fromEntries(reply.headers)).end(Buffer.from(await reply.arrayBuffer()))
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`
    await prepare()
  })
  after(async () => {
    server.closeAllConnections()
    server.close()
    await db.end()
    await postgres?.stop()
  })
}

export async function call(token: string | null, method: string, p: string, body?: object | Uint8Array<ArrayBuffer>) {
  const raw = body instanceof Uint8Array
  const reply = await fetch(`${base}/api/v1/${p}`, {
    method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(raw ? {} : { 'content-type': 'application/json' }) },
    body: raw ? body : body && JSON.stringify(body),
  })
  return { status: reply.status, body: await reply.json() as any }
}

export async function person(role: 'worker' | 'dispatcher') {
  const code = `${role}-${randomUUID()}`
  const [{ id }] = await sql(`INSERT INTO people (role, code, name, secret_hash) VALUES ($1,$2,$2,$3) RETURNING id`, [role, code, await hashSecret(PIN)]) as [{ id: string }]
  const { body } = await call(null, 'POST', 'login', { code, pin: PIN })
  return { id, code, token: body.token as string }
}
export type Someone = Awaited<ReturnType<typeof person>>

export async function newStop(office: Someone, assignee: Someone, more: object = {}) {
  const { status, body } = await call(office.token, 'POST', 'dispatch/stops', {
    routeDate: DAY, position: 1, customer: 'Example Bakery', address: '1 Example Street', lat: 41.31, lng: 69.28, fenceM: 120,
    window: '9:00 to 11:00', instructions: '', checklist: ['Lock the gate', 'Read the meter'], assigneeId: assignee.id, ...more,
  })
  if (status !== 200) throw new Error(JSON.stringify(body))
  return body as { id: string; version: number }
}

export const action = (stopId: string, seq: number, kind: ActionRequest['kind'], payload: object = {}, more: Partial<ActionRequest> = {}) => ({
  id: randomUUID(), deviceId: '00000000-0000-4000-8000-000000000001', stopId, seq, kind, payload, baseVersion: 1,
  phoneTime: Date.now(), phoneSentAt: Date.now(), ...more,
}) as ActionRequest

/** A phone in this process, whose line the test can change. */
export async function phone(who: Someone | null, line?: (request: Parameters<Ports['http']>[0], send: () => Promise<HttpReply>) => Promise<HttpReply>, dir?: string) {
  const own = dir ?? mkdtempSync(path.join(tmpdir(), 'field-route-phone-'))
  if (!dir) after(() => rmSync(own, { recursive: true, force: true }))
  const http = openHttp(base)
  const clock = { offset: 0, uptime: 0 }
  const engine: Engine = openEngine({
    db: openDb(path.join(own, 'phone.db')), files: await openFiles(path.join(own, 'proof')), now: () => Date.now() + clock.offset,
    uptime: () => clock.uptime, random: () => 0.5, uuid: randomUUID, http: (r) => (line ? line(r, () => http(r)) : http(r)),
  }, { partSize: 1000, backoffBaseMs: 1000 })
  if (who) {
    engine.setSession({ workerId: who.id, token: who.token })
    await engine.pull(DAY)
  }
  let n = 0
  return { engine, clock, dir: own, picture(size = 2500) {
    const file = path.join(own, `camera-${n += 1}.jpg`)
    writeFileSync(file, Buffer.from(Array.from({ length: size }, (_, i) => (i * 7 + n) % 256)))
    return file
  } }
}
