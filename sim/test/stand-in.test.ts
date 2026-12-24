// The phone test brings a small server of its own (phone-test/server). A test against a server that is
// kinder than the real one proves nothing, so here both get the same requests and must give the same answers.
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { after, test } from 'node:test'
import { action, base, DAY, newStop, person, useServer, type Someone } from './setup.ts'

const jars = path.join(import.meta.dirname, '../../phone-test/server/build/computer')
const java = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin/java') : 'java'
const skip = existsSync(jars) ? false : 'build it first, see "On a real phone" in the README'

let office: Someone, worker: Someone, stopId: string
let standIn: { port: number; stop: string }
let child: ChildProcess | undefined
after(() => { child?.kill() })
if (!skip) {
  useServer(async () => {
    office = await person('dispatcher')
    worker = await person('worker')
    stopId = (await newStop(office, worker)).id
    const own = child = spawn(java, ['-cp', `${jars}/*`, 'dev.fieldroute.standin.Line'], { stdio: ['ignore', 'pipe', 'inherit'] })
    standIn = JSON.parse(String(await new Promise((resolve, reject) => {
      own.stdout.once('data', resolve)
      own.once('error', reject).once('exit', () => reject(new Error('the stand-in stopped at start')))
    })))
  })
}

test('the phone test\'s own server answers like the real one', { skip }, async () => {
  const picture = Uint8Array.from({ length: 5000 }, (_, i) => (i * 7) % 256)
  const sha256 = createHash('sha256').update(picture).digest('hex')
  const photoId = randomUUID(), damagedId = randomUUID()

  type Send = (method: string, path: string, body?: object | Uint8Array<ArrayBuffer>, token?: string | null) => Promise<void>
  /** The same conversation with either server. Every answer goes into the list. */
  async function talk(server: string, code: string, stop: string) {
    const answers: unknown[] = []
    let own: string | null = null
    const send: Send = async (method, p, body, token = own) => {
      const raw = body instanceof Uint8Array
      const reply = await fetch(`${server}/api/v1/${p}`, {
        method, headers: token ? { authorization: `Bearer ${token}` } : {}, body: raw ? body : body && JSON.stringify(body),
      })
      const said = await reply.json() as Record<string, unknown>
      if (typeof said.token === 'string') own = said.token
      answers.push([method, p.replace(stop, 'STOP'), reply.status, said])
    }
    const at = 1_800_000_000_000
    const a = (seq: number, kind: Parameters<typeof action>[2], payload: object = {}, more = {}) =>
      action(stop, seq, kind, payload, { phoneTime: at + seq, phoneSentAt: at, id: `00000000-0000-4000-9000-00000000000${seq}`, ...more })

    await send('GET', `route?date=${DAY}`)
    await send('POST', 'login', { code, pin: '0000' })
    await send('POST', 'login', { code, pin: '4711' })
    await send('GET', `route?date=${DAY}`)
    await send('GET', `route?date=${DAY}`, undefined, 'not-a-token')
    await send('POST', 'actions', a(2, 'note', { text: 'too early' }))
    const first = a(1, 'checkin', { lat: 41.31, lng: 69.28, accuracyM: 8, distanceM: 20, insideFence: true })
    await send('POST', 'actions', first)
    await send('POST', 'actions', { ...first, phoneSentAt: at + 99_999 }) // repeated later
    await send('POST', 'actions', { ...first, phoneTime: at }) // same id, other content
    await send('POST', 'actions', a(2, 'photo', { photoId, sha256, size: picture.length, label: '' }))
    await send('GET', `photos/${photoId}`)
    await send('PUT', `photos/${photoId}?offset=0`, picture.slice(0, 3000))
    await send('PUT', `photos/${photoId}?offset=0`, picture.slice(0, 3000)) // the answer was lost
    await send('PUT', `photos/${photoId}?offset=3000`, picture) // too much
    await send('PUT', `photos/${photoId}?offset=3000`, picture.slice(3000))
    await send('PUT', `photos/${photoId}?offset=3000`, picture.slice(3000))
    await send('GET', `photos/${photoId}`)
    await send('POST', 'actions', a(3, 'photo', { photoId: damagedId, sha256, size: picture.length, label: '' }))
    await send('PUT', `photos/${damagedId}?offset=0`, new Uint8Array(picture.length))
    await send('GET', `photos/${damagedId}`)
    await send('GET', `photos/00000000-0000-4000-8000-000000000bad`)
    await send('POST', 'actions', a(4, 'finish'))
    await send('POST', 'actions', a(5, 'finish')) // closed already
    await send('POST', 'actions', a(6, 'note', { text: 'one more thing' })) // still allowed
    await send('POST', 'actions', a(7, 'photo', { photoId, sha256, size: picture.length, label: '' })) // photoId already used
    await send('POST', 'actions', { ...a(1, 'note', { text: 'x' }, { id: randomUUID() }), stopId: randomUUID() })
    await send('GET', `route?date=${DAY}`)
    return answers
  }

  // Different on purpose: who and when.
  const same = (answers: unknown[], stop: string) => JSON.parse(JSON.stringify(answers, (key, value) =>
    ['token', 'expiresAt', 'serverTime', 'worker', 'address'].includes(key) ? typeof value : value === stop ? 'STOP' : value,
  ).replaceAll('"expiresAt":"string",', '').replaceAll(',"expiresAt":"string"', ''))

  const real = same(await talk(base, worker.code, stopId), stopId)
  const own = same(await talk(`http://127.0.0.1:${standIn.port}`, 'TEST-1', standIn.stop), standIn.stop)
  assert.equal(real.length, 27)
  for (const [i, answer] of real.entries()) assert.deepEqual(own[i], answer)
})
