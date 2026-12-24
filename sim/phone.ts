// The app's engine in its own process, so that it can be killed like an app.
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { openEngine } from '@field/sync'
import { openDb, openFiles, openHttp } from './lib/node-ports.ts'
import { cachePhoto, config, pause, savedToken, say, signIn, sleep, step } from './lib/phone-shell.ts'
import type { Tap } from './lib/plan.ts'

let online = true
let clockMs = 0
const requests: string[] = [] // the last few, for when a run gets stuck
const line = openHttp(config.url, () => online)
const http: typeof line = async (request) => {
  const began = performance.now()
  const note = (what: unknown) => { requests.push(`${request.method} ${request.path.slice(0, 22)} ${what} ${Math.round(performance.now() - began)} ms`); if (requests.length > 12) requests.shift() }
  return line(request).then((r) => { note(r.status); return r }, (e: Error) => { note(e.name); throw e })
}
const files = await openFiles(path.join(config.dir, 'proof'))
const engine = openEngine({
  db: openDb(path.join(config.dir, 'phone.db')), files, http,
  now: () => Date.now() + clockMs, uptime: () => performance.now(), random: Math.random, uuid: randomUUID, step,
}, { partSize: 16 * 1024, backoffBaseMs: 4, backoffMaxMs: 60 })

const who = path.join(config.dir, 'worker')
let token = savedToken()
let workerId: string
if (token) workerId = readFileSync(who, 'utf8')
else {
  ({ token, workerId } = await signIn())
  writeFileSync(who, workerId)
}
engine.setSession({ workerId, token })
await engine.removeOrphans()
while (engine.stops(config.routeDate).length < config.plan.stops) {
  if ((await engine.pull(config.routeDate)) === 'signin_required') engine.setSession({ workerId, token: (await signIn()).token })
  else await sleep(5)
}

async function tapOnce(tap: Tap) {
  const stopId = config.stopIds[tap.stop]!
  const intent = `${stopId}:${tap.mark}`
  switch (tap.kind) {
    case 'checkin': engine.record(stopId, 'checkin', { lat: 41.31, lng: 69.28, accuracyM: 8, distanceM: 20, insideFence: true }, intent); return
    case 'check': engine.record(stopId, 'check', { item: tap.mark, checked: true }, intent); return
    case 'note': engine.record(stopId, 'note', { text: tap.mark }, intent); return
    case 'signature': engine.record(stopId, 'signature', { signedBy: tap.mark, path: 'M1 1L20 20' }, intent); return
    case 'finish': engine.record(stopId, 'finish', {}, intent); return
    case 'photo': await engine.recordPhoto(stopId, cachePhoto(tap), tap.mark, intent)
  }
}

const seen = (tap: Tap) => engine.hasIntent(tap.kind === 'finish' ? `${config.stopIds[tap.stop]}:close:0` : `${config.stopIds[tap.stop]}:${tap.mark}`)

for (const s of config.plan.steps) {
  if (s.type === 'pause') { await pause(s.id); continue }
  online = s.online
  clockMs = s.clockMs
  if (!seen(s)) await Promise.all(s.double ? [tapOnce(s), tapOnce(s)] : [tapOnce(s)])
  say({ saved: s.mark }) // the screen says done
  if (online) void engine.retryNow() // in the background, while the worker goes on
  await sleep(2)
}

online = true
const deadline = performance.now() + 20_000
for (;;) {
  const result = await engine.retryNow()
  if (result.idle || performance.now() > deadline) break
  if (result.signinRequired) engine.setSession({ workerId, token: (await signIn()).token })
  else await sleep(result.retryInMs ?? 5)
}
say({ done: engine.summary(), requests })
process.exit(0)
