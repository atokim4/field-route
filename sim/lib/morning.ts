// A made-up morning, recorded through the app's own engine and sent to the running server.
import { randomUUID } from 'node:crypto'
import { copyFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { openEngine } from '@field/sync'
import { openDb, openFiles, openHttp } from './node-ports.ts'

// A scribble in many short straight pieces, as a finger on the pad makes them.
const SIGNATURE = Array.from({ length: 120 }, (_, i) => {
  const t = i / 119
  const x = 30 + 230 * t + 16 * Math.sin(t * 38)
  const y = 90 - 42 * Math.sin(t * 31) * (1 - 0.7 * t) + 8 * Math.sin(t * 9)
  return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`
}).join('')

type Clock = { offset: number }

export async function phone(dir: string, url: string, who: { id: string; code: string; pin: string }, date: string) {
  const own = path.join(dir, who.code)
  await mkdir(own, { recursive: true })
  const http = openHttp(url)
  const clock: Clock = { offset: 0 }
  const engine = openEngine({
    db: openDb(path.join(own, 'phone.db')), files: await openFiles(path.join(own, 'proof')), http,
    now: () => Date.now() + clock.offset, uptime: () => performance.now(), random: Math.random, uuid: randomUUID,
  })
  const { body } = await http({ method: 'POST', path: '/api/v1/login', token: null, json: { code: who.code, pin: who.pin } })
  engine.setSession({ workerId: who.id, token: (body as { token: string }).token })
  await engine.pull(date)

  /** Does the whole stop, starting `minutesAgo`, on this phone's clock. */
  async function work(customer: string, minutesAgo: number, how: { photos?: string[]; signedBy?: string; note?: string; couldNot?: string; stopAfter?: 'checkin'; north?: number }) {
    const stop = engine.stops(date).find((x) => x.customer === customer)!
    const wrong = clock.offset
    let minute = minutesAgo
    const next = (minutes: number) => { minute -= minutes; clock.offset = wrong - minute * 60_000 }
    next(0)
    const metres = how.north ?? 24
    engine.record(stop.id, 'checkin', { lat: stop.lat + metres / 111_195, lng: stop.lng, accuracyM: 9, distanceM: metres, insideFence: metres <= stop.fenceM }, `${stop.id}:in`)
    if (how.couldNot) {
      next(6)
      engine.record(stop.id, 'could_not', { reason: how.couldNot }, '')
    } else {
      const items = how.stopAfter ? stop.checklist.slice(0, 1) : stop.checklist
      for (const item of items) { next(3); engine.record(stop.id, 'check', { item, checked: true }, `${stop.id}:${item}`) }
      for (const name of how.photos ?? []) {
        next(1)
        const cached = path.join(own, `${randomUUID()}.jpg`)
        await copyFile(path.join(import.meta.dirname, '../demo', name), cached)
        await engine.recordPhoto(stop.id, cached, 'Proof photo', cached)
      }
      if (how.note) { next(1); engine.record(stop.id, 'note', { text: how.note }, `${stop.id}:note`) }
      if (how.signedBy) { next(1); engine.record(stop.id, 'signature', { signedBy: how.signedBy, path: SIGNATURE }, `${stop.id}:sign`) }
      if (!how.stopAfter) { next(1); engine.record(stop.id, 'finish', {}, '') }
    }
    clock.offset = wrong
  }
  return { engine, clock, work }
}
