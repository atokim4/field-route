import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { LIMITS, type HttpReply } from '@field/sync'
import { leftOver } from '../../apps/mobile/src/standing.ts'
import { call, DAY, newStop, person, phone, sql, useServer, type Someone } from './setup.ts'

const NEXT_DAY = '2027-01-13'
let office: Someone, ann: Someone, ben: Someone
useServer(async () => { [office, ann, ben] = await Promise.all([person('dispatcher'), person('worker'), person('worker')]) })

const onServer = async (stopId: string) => (await call(office.token, 'GET', `dispatch/stops/${stopId}`)).body.actions as any[]
const reply = (status: number, body: unknown): HttpReply => ({ status, body, retryAfterMs: null })

test('a record is on the disk before the screen says done', async () => {
  const stop = await newStop(office, ann)
  const p = await phone(ann)
  // Another process records and is killed the moment record() has returned.
  const child = spawnSync(process.execPath, [path.join(import.meta.dirname, 'record-and-die.ts'), p.dir, ann.id, stop.id], { encoding: 'utf8' })
  assert.equal(child.signal, 'SIGKILL', child.stderr)
  assert.equal(p.engine.actions(stop.id).length, 1, 'the app said done, was killed, and the record is gone')
})

test('a record stays on the phone until the server has confirmed it', async () => {
  const stop = await newStop(office, ann)
  let up = false
  const p = await phone(ann, async (r, send) => { if (r.method === 'POST' && !up) throw new Error('no network'); return send() })
  p.engine.record(stop.id, 'note', { text: 'Dog in the yard' }, 'n1')
  await p.engine.flush()
  assert.equal(p.engine.summary().waitingRecords, 1, 'a record left the queue without an answer from the server')
  up = true
  await p.engine.retryNow()
  assert.deepEqual([p.engine.summary().waitingRecords, (await onServer(stop.id)).length], [0, 1])
})

test('a lost reply does not make a second record', async () => {
  const stop = await newStop(office, ann)
  let lose = 3
  const p = await phone(ann, async (r, send) => { const x = await send(); if (r.method === 'POST' && lose-- > 0) throw new Error('reply lost'); return x })
  p.engine.record(stop.id, 'finish', {}, '')
  for (let i = 0; i < 4; i += 1) await p.engine.retryNow()
  assert.deepEqual([(await onServer(stop.id)).length, p.engine.summary().waitingRecords, p.engine.summary().needAttention], [1, 0, 0], 'on the server, waiting, refused')
})

test('a login page of a public wifi is not a yes', async () => {
  const stop = await newStop(office, ann)
  let portal: HttpReply | null = null
  const p = await phone(ann, async (_, send) => portal ?? send())
  p.engine.record(stop.id, 'finish', {}, '')
  for (portal of [reply(200, null), reply(200, {})]) {
    await p.engine.retryNow()
    assert.equal(p.engine.summary().waitingRecords, 1, 'an answer that is not our receipt was taken as one')
  }
  portal = null
  await p.engine.retryNow()
  assert.equal((await onServer(stop.id)).length, 1)
})

test('double tap: the second tap finds the first', async () => {
  const stop = await newStop(office, ann)
  const p = await phone(ann)
  const tap = () => { try { return p.engine.record(stop.id, 'note', { text: 'x' }, 'same') } catch (e) { return String(e) } }
  assert.equal(tap(), tap(), 'the second tap did not give back the first record')
  const close = p.engine.record(stop.id, 'finish', {}, 'a')
  assert.equal(p.engine.record(stop.id, 'could_not', { reason: 'late' }, 'b'), close, 'a stop was closed twice')
})

test('double tap on the photo button: one record, one file', async () => {
  const stop = await newStop(office, ann)
  const p = await phone(ann)
  const file = p.picture()
  const ids = await Promise.all([1, 2].map(() => p.engine.recordPhoto(stop.id, file, '', 'photo').catch(String)))
  assert.equal(ids[0], ids[1], 'two taps made two photo records')
  assert.equal(readdirSync(path.join(p.dir, 'proof')).length, 1)
})

test('the system empties the cache folder: the photo still goes out', async () => {
  const stop = await newStop(office, ann)
  const p = await phone(ann)
  const file = p.picture()
  await p.engine.recordPhoto(stop.id, file, '', 'photo')
  rmSync(file)
  await p.engine.flush().catch(() => {})
  assert.equal((await onServer(stop.id))[0]?.photoComplete, true, 'the photo was gone with the cache')
})

test('a photo goes on where it was cut', async () => {
  const stop = await newStop(office, ann)
  const sent: { from: number; to: number }[] = []
  let cutAfter = 2
  const p = await phone(ann, async (r, send) => {
    if (r.method === 'PUT') { if (cutAfter-- === 0) throw new Error('cut'); const from = Number(r.path.split('=')[1]); sent.push({ from, to: from + r.bytes!.length }) }
    return send()
  })
  await p.engine.recordPhoto(stop.id, p.picture(4500), '', 'photo')
  await p.engine.flush()
  await p.engine.retryNow()
  assert.deepEqual(sent.map((x) => x.from), [0, ...sent.slice(0, -1).map((x) => x.to)], 'parts were sent again or left out')
  assert.equal(sent.at(-1)!.to, 4500)
  assert.equal((await onServer(stop.id))[0].photoComplete, true)
})

test('nothing overtakes a refused record of the same stop, other stops go on', async () => {
  const [a, b] = [await newStop(office, ann), await newStop(office, ann, { position: 2 })]
  const sent: string[] = []
  let refuse = true
  const p = await phone(ann, async (r, send) => {
    if (r.method !== 'POST') return send()
    const { payload } = r.json as { payload: { text: string } }
    sent.push(payload.text)
    return refuse && payload.text === 'a1' ? reply(400, { error: 'bad_request', message: 'No' }) : send()
  })
  for (const [stop, text] of [[a, 'a1'], [a, 'a2'], [b, 'b1']] as const) p.engine.record(stop.id, 'note', { text }, text)
  await p.engine.flush()
  assert.deepEqual(sent, ['a1', 'b1'], 'a later record was sent past a refused one')
  assert.equal(p.engine.summary().needAttention, 1)
  refuse = false
  await p.engine.retryRefused()
  assert.deepEqual((await onServer(a.id)).map((x) => x.payload.text), ['a1', 'a2'])
})

test('sign-in expires while offline: work goes on, everything goes out after the next sign-in', async () => {
  const cat = await person('worker')
  const stop = await newStop(office, cat)
  const p = await phone(cat)
  await sql(`UPDATE sessions SET expires_at = now() WHERE person_id = $1`, [cat.id])
  p.engine.record(stop.id, 'note', { text: 'one' }, '1')
  const result = await p.engine.flush()
  p.engine.record(stop.id, 'finish', {}, '')
  assert.deepEqual([result.signinRequired, p.engine.summary().waitingRecords, p.engine.summary().needAttention], [true, 2, 0], 'asked to sign in, waiting, refused')
  const { body } = await call(null, 'POST', 'login', { code: cat.code, pin: '4711' })
  p.engine.setSession({ workerId: cat.id, token: body.token })
  await p.engine.flush()
  assert.equal((await onServer(stop.id)).length, 2)
})

test("another worker signs in on the same phone: the first one's work waits and is not sent under the wrong name", async () => {
  const stop = await newStop(office, ann)
  let sent = 0
  const p = await phone(ann, async (r, send) => { if (r.method === 'POST') sent += 1; return send() })
  p.engine.record(stop.id, 'finish', {}, '')
  p.engine.setSession({ workerId: ben.id, token: ben.token })
  await p.engine.flush()
  assert.deepEqual([sent, p.engine.summary().waitingForOthers, p.engine.actions().length], [0, 1, 0], "Ann's work was sent, or refused, under Ben's name")
  p.engine.setSession({ workerId: ann.id, token: ann.token })
  await p.engine.flush()
  assert.equal((await sql(`SELECT worker_id FROM actions WHERE stop_id = $1`, [stop.id]))[0]?.worker_id, ann.id)
})

test('the route is loaded again: recorded work stays, also on a stop that was moved away', async () => {
  const dan = await person('worker')
  const stop = await newStop(office, dan)
  const untouched = await newStop(office, dan, { position: 2 })
  const p = await phone(dan)
  p.engine.record(stop.id, 'note', { text: 'x' }, 'x')
  for (const s of [stop, untouched]) await call(office.token, 'POST', `dispatch/stops/${s.id}`, { version: 1, assigneeId: ben.id })
  await p.engine.pull(DAY)
  assert.deepEqual(p.engine.stops(DAY).map((s) => [s.id, s.movedAway]), [[stop.id, true]], 'a stop with recorded work disappeared from the phone')
})

test('the server lost confirmed records (restored backup): the phone sends them again', async () => {
  const stop = await newStop(office, ann)
  const p = await phone(ann)
  for (const n of ['1', '2']) p.engine.record(stop.id, 'note', { text: n }, n)
  await p.engine.recordPhoto(stop.id, p.picture(), '', 'photo')
  await p.engine.flush()
  await sql(`DELETE FROM actions WHERE stop_id = $1 AND seq >= 2`, [stop.id])
  p.engine.record(stop.id, 'finish', {}, '')
  await p.engine.flush()
  const list = await onServer(stop.id)
  assert.deepEqual([list.map((a) => a.seq), list[2]?.photoComplete], [[1, 2, 3, 4], true], 'records the server had lost were not sent again')
})

test('the server lost confirmed records while only a photo remained: records and photo are sent again', async () => {
  const stop = await newStop(office, ann)
  let cutPhotos = true
  const p = await phone(ann, async (r, send) => {
    if (cutPhotos && r.bytes) throw new Error('cut')
    return send()
  })
  p.engine.record(stop.id, 'note', { text: '1' }, '1')
  await p.engine.recordPhoto(stop.id, p.picture(), '', 'photo')
  p.engine.record(stop.id, 'finish', {}, '')
  await p.engine.flush()
  assert.equal(p.engine.summary().waitingRecords, 0)
  await sql(`DELETE FROM actions WHERE stop_id = $1`, [stop.id])
  cutPhotos = false
  await p.engine.retryNow()
  const list = await onServer(stop.id)
  assert.deepEqual([list.map((a) => a.seq), list[1]?.photoComplete], [[1, 2, 3], true], 'lost records were not sent again when only a photo was left')
})

test('a server that is down is asked less and less often', async () => {
  const stop = await newStop(office, ann)
  let asked = 0
  const p = await phone(ann, async (r, send) => { if (r.method !== 'POST') return send(); asked += 1; return reply(503, {}) })
  p.engine.record(stop.id, 'finish', {}, '')
  for (let second = 0; second < 3600; second += 1) { p.clock.uptime = second * 1000; await p.engine.flush() }
  assert.ok(asked >= 10 && asked < 30, `${asked} requests in an hour`)
  assert.equal(p.engine.summary().waitingRecords, 1)
})

test('pictures without a record are removed at start, the others stay', async () => {
  const stop = await newStop(office, ann)
  const p = await phone(ann)
  await p.engine.recordPhoto(stop.id, p.picture(), '', 'photo')
  const orphan = path.join(p.dir, 'proof', 'left-by-a-crash.jpg')
  writeFileSync(orphan, 'x')
  assert.equal(await p.engine.removeOrphans(), 1)
  assert.deepEqual([existsSync(orphan), readdirSync(path.join(p.dir, 'proof')).length], [false, 1])
})

test('a photo that can no longer be read is shown to the worker and does not block the others', async () => {
  const stop = await newStop(office, ann)
  const p = await phone(ann)
  await p.engine.recordPhoto(stop.id, p.picture(), 'gone', '1')
  await p.engine.recordPhoto(stop.id, p.picture(), 'fine', '2')
  rmSync(path.join(p.dir, 'proof', p.engine.actions(stop.id)[0]!.photo!.file))
  await p.engine.flush().catch(() => {})
  assert.deepEqual((await onServer(stop.id)).map((a) => [a.payload.label, a.photoComplete]), [['gone', false], ['fine', true]], 'one unreadable photo blocked the next')
  assert.equal(p.engine.summary().needAttention, 1, 'the worker was not told about the unreadable photo')
})

test('the office changed the stop after a held finish: the worker can finish it again, once', async () => {
  const stop = await newStop(office, ann)
  const p = await phone(ann)
  const first = p.engine.record(stop.id, 'finish', {}, '')
  await call(office.token, 'POST', `dispatch/stops/${stop.id}`, { version: stop.version, address: '2 Example Street' })
  assert.equal(p.engine.record(stop.id, 'finish', {}, ''), first)
  await p.engine.flush()
  await p.engine.pull(DAY)
  assert.deepEqual(p.engine.actions(stop.id).map((a) => a.setAside), [true], 'the phone still counts work the office did not take')
  const again = p.engine.record(stop.id, 'finish', {}, '')
  assert.notEqual(again, first, 'the worker could not finish the stop the office gave back')
  assert.equal(p.engine.record(stop.id, 'finish', {}, ''), again, 'a double tap finished it twice')
  await p.engine.flush()
  const d = (await call(office.token, 'GET', `dispatch/stops/${stop.id}`)).body
  assert.deepEqual([d.stop.status, d.actions.length], ['done', 2])
})

test('the office accepted held work: the phone counts it again', async () => {
  const stop = await newStop(office, ann)
  const p = await phone(ann)
  p.engine.record(stop.id, 'checkin', { lat: 41.31, lng: 69.28, accuracyM: 8, distanceM: 20, insideFence: true }, 'in')
  await call(office.token, 'POST', `dispatch/stops/${stop.id}`, { version: stop.version, address: '2 Example Street' })
  await p.engine.flush()
  const { conflicts } = (await call(office.token, 'GET', `dispatch/stops/${stop.id}`)).body
  await call(office.token, 'POST', `dispatch/conflicts/${conflicts[0].id}`, { decision: 'accept_work', comment: '' })
  await p.engine.pull(DAY)
  assert.deepEqual(p.engine.actions(stop.id).map((a) => a.setAside), [false], 'work the office accepted still looks set aside')
})

test("midnight: yesterday's open stop stays on the screen beside the new day's route, until it is done and sent", async () => {
  const open = await newStop(office, ann), done = await newStop(office, ann)
  await newStop(office, ann, { routeDate: NEXT_DAY, customer: 'Next Morning' })
  let up = true
  const p = await phone(ann, async (_, send) => { if (!up) throw new Error('no network'); return send() })
  p.engine.record(done.id, 'finish', {}, '')
  await p.engine.retryNow()
  await p.engine.pull(NEXT_DAY)
  const left = () => leftOver(p.engine, NEXT_DAY).map((s) => s.id).filter((id) => [open.id, done.id].includes(id))
  assert.equal(p.engine.stops(NEXT_DAY).length, 1)
  assert.deepEqual(left(), [open.id], "yesterday's open stop is hidden, or its finished one still shown")
  up = false
  p.engine.record(open.id, 'finish', {}, '')
  await p.engine.retryNow()
  assert.deepEqual(left(), [open.id], 'a stop with unsent work is hidden')
  up = true
  await p.engine.retryNow()
  assert.deepEqual(left(), [])
})

test('too long is said at once: a record the server would refuse never gets in front of the finish', async () => {
  const stop = await newStop(office, ann)
  const p = await phone(ann)
  for (const [kind, payload] of [['note', { text: 'x'.repeat(LIMITS.text + 1) }], ['signature', { signedBy: 'x'.repeat(LIMITS.signedBy + 1), path: 'M1 1L2 2' }]] as const) {
    assert.throws(() => p.engine.record(stop.id, kind, payload, kind), /too long/, 'the phone said saved to something the server refuses')
  }
  p.engine.record(stop.id, 'note', { text: `half an emoji ${'🙂'.slice(0, 1)} and a zero \0` }, 'odd')
  p.engine.record(stop.id, 'finish', {}, '')
  await p.engine.flush()
  assert.deepEqual([(await onServer(stop.id)).map((a) => a.kind), p.engine.summary().needAttention], [['note', 'finish'], 0])
})

test('an empty picture is said at once and leaves no file', async () => {
  const stop = await newStop(office, ann)
  const p = await phone(ann)
  await assert.rejects(p.engine.recordPhoto(stop.id, p.picture(0), '', 'empty'), /empty picture/)
  assert.deepEqual([p.engine.actions(stop.id).length, readdirSync(path.join(p.dir, 'proof')).length], [0, 0])
})

test('a slow line: parts get smaller until they arrive', async () => {
  const stop = await newStop(office, ann)
  let slow = false
  const parts: number[] = []
  const p = await phone(ann, async (r, send) => {
    if (r.bytes) parts.push(r.bytes.length)
    if ((r.bytes?.length ?? 0) <= 300) return send()
    if (slow) p.clock.uptime += 30_000
    throw new Error('timed out, or cut')
  })
  await p.engine.recordPhoto(stop.id, p.picture(2500), '', 'slow')
  for (let i = 0; i < 3; i += 1) await p.engine.retryNow()
  assert.deepEqual(new Set(parts), new Set([1000]), 'a line that is only cut gets more requests than it needs')
  slow = true
  for (let i = 0; i < 6; i += 1) await p.engine.retryNow()
  assert.equal((await onServer(stop.id))[0].photoComplete, true, 'the same large part was tried for ever')
})

test('one record that gives a server error does not hold up the other stops', async () => {
  const [bad, good] = [await newStop(office, ann), await newStop(office, ann)]
  const p = await phone(ann, async (r, send) => (r.json as { stopId?: string })?.stopId === bad.id ? reply(503, { error: 'x' }) : send())
  p.engine.record(bad.id, 'finish', {}, '')
  p.engine.record(good.id, 'finish', {}, '')
  await p.engine.recordPhoto(good.id, p.picture(), '', 'after')
  for (let i = 0; i < 8; i += 1) await p.engine.retryNow()
  assert.deepEqual((await onServer(good.id)).map((a) => [a.kind, a.photoComplete]), [['finish', false], ['photo', true]], 'the other stop waited for the bad record')
  assert.equal(p.engine.summary().waitingRecords, 1, 'the bad record has to stay in the queue')
})

test('one server error does not put the finish behind a photo that never gets through', async () => {
  const stop = await newStop(office, ann)
  let errors = 1
  const p = await phone(ann, async (r, send) => {
    if (r.bytes) throw new Error('cut')
    if (r.method === 'POST' && (r.json as { kind: string }).kind === 'finish' && errors-- > 0) return reply(503, { error: 'x' })
    return send()
  })
  await p.engine.recordPhoto(stop.id, p.picture(), '', 'photo')
  await p.engine.flush()
  p.engine.record(stop.id, 'finish', {}, '')
  for (let i = 0; i < 4; i += 1) await p.engine.retryNow()
  assert.deepEqual((await onServer(stop.id)).map((a) => a.kind), ['photo', 'finish'], 'the finish waited behind the photo')
})

test('the route changes while the phone looks for its position: the record keeps the version that was on the screen', async () => {
  const stop = await newStop(office, ann)
  const p = await phone(ann)
  const seen = p.engine.stop(stop.id)!.version
  await call(office.token, 'POST', `dispatch/stops/${stop.id}`, { version: 1, address: '2 Example Street' })
  await p.engine.pull(DAY)
  p.engine.record(stop.id, 'checkin', { lat: 41.31, lng: 69.28, accuracyM: 8, distanceM: 20, insideFence: true }, 'in', seen)
  await p.engine.flush()
  assert.equal(p.engine.actions(stop.id)[0]!.receipt?.conflict, 'details_changed', 'a check-in at the old address was counted for the new one')
})

test('the stop is moved away while the camera is open: the photo is kept and sent', async () => {
  const stop = await newStop(office, ann)
  const p = await phone(ann)
  p.engine.openingCamera(stop.id, 1)
  await call(office.token, 'POST', `dispatch/stops/${stop.id}`, { version: 1, assigneeId: ben.id })
  await p.engine.pull(DAY)
  await p.engine.recordCameraPhoto(p.picture(), '')
  await p.engine.flush()
  assert.deepEqual((await onServer(stop.id)).map((a) => [a.kind, a.outcome, a.photoComplete]), [['photo', 'held', true]])
})

test('the app is closed while the camera is open: the photo goes to the stop it was taken for', async () => {
  const [first, second] = [await newStop(office, ann), await newStop(office, ann)]
  const p = await phone(ann)
  const uri = p.picture()
  p.engine.openingCamera(first.id, 1)
  const again = await phone(ann, undefined, p.dir)
  await again.engine.recordCameraPhoto(uri, '')
  await again.engine.recordCameraPhoto(uri, '') // told twice
  assert.deepEqual([again.engine.actions(first.id).length, again.engine.actions(second.id).length], [1, 0])
  again.engine.setSession({ workerId: ben.id, token: ben.token })
  await assert.rejects(again.engine.recordCameraPhoto(uri, ''), /not known which stop/)
})
