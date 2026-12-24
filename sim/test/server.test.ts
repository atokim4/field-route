import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { stopFromForm } from 'web/src/server/stop-form.ts'
import { question } from 'web/src/ui/labels.ts'
import { localPath } from 'web/src/server/validate.ts'
import { action, call, DAY, newStop, person, sql, useServer, type Someone } from './setup.ts'

let office: Someone, ann: Someone, ben: Someone
useServer(async () => { [office, ann, ben] = await Promise.all([person('dispatcher'), person('worker'), person('worker')]) })

const send = (who: Someone, a: object) => call(who.token, 'POST', 'actions', a)
const detail = async (id: string) => (await call(office.token, 'GET', `dispatch/stops/${id}`)).body
const edit = (stop: { id: string; version: number }, change: object) => call(office.token, 'POST', `dispatch/stops/${stop.id}`, { version: stop.version, ...change })

test('a repeated request gets the first answer again', async () => {
  const stop = await newStop(office, ann)
  const a = action(stop.id, 1, 'note', { text: 'Gate code changed' })
  const first = await send(ann, a)
  const again = await send(ann, { ...a, phoneSentAt: a.phoneSentAt + 9_000 })
  assert.deepEqual(again, first, 'the repeated key was not answered with the first receipt')
  assert.equal((await detail(stop.id)).actions.length, 1)
})

test('the same request 20 times at once is one record and one answer', async () => {
  const stop = await newStop(office, ann)
  const a = action(stop.id, 1, 'finish')
  const answers = await Promise.all(Array.from({ length: 20 }, () => send(ann, a)))
  assert.deepEqual([...new Set(answers.map((x) => JSON.stringify(x)))].length, 1, `parallel repeats were answered differently: ${answers.map((x) => x.status)}`)
  assert.equal(answers[0]!.status, 200)
  assert.equal((await detail(stop.id)).actions.length, 1)
})

test('the same id with other content is refused', async () => {
  const stop = await newStop(office, ann)
  const a = action(stop.id, 1, 'note', { text: 'one' })
  await send(ann, a)
  assert.equal((await send(ann, { ...a, payload: { text: 'two' } })).body.error, 'key_reused')
  assert.equal((await send(ben, a)).body.error, 'key_reused')
})

test('a photo id that was already used is refused', async () => {
  const [annStop, benStop] = await Promise.all([newStop(office, ann), newStop(office, ben)])
  const photo = { photoId: randomUUID(), sha256: 'a'.repeat(64), size: 12, label: '' }
  assert.equal((await send(ann, action(annStop.id, 1, 'photo', photo))).status, 200)
  assert.equal((await send(ann, action(annStop.id, 2, 'photo', photo))).body.error, 'key_reused', 'the reused photo id was not refused')
  assert.equal((await send(ben, action(benStop.id, 1, 'photo', photo))).body.error, 'key_reused', 'the reused photo id was not refused')
  assert.equal((await detail(annStop.id)).actions.length, 1)
})

test('the server refuses a record that skips one', async () => {
  const stop = await newStop(office, ann)
  const reply = await send(ann, action(stop.id, 2, 'finish'))
  assert.deepEqual([reply.status, reply.body.expectedSeq], [409, 1], 'a finish was taken before the record that comes first')
})

test('moved while offline: the proof is kept and held, the stop is not finished', async () => {
  const stop = await newStop(office, ann)
  await edit(stop, { assigneeId: ben.id })
  const reply = await send(ann, action(stop.id, 1, 'finish'))
  assert.equal(reply.body.conflict, 'worked_after_move', 'work on a moved stop was applied without asking a person')
  const d = await detail(stop.id)
  assert.deepEqual([d.stop.status, d.actions.length, d.conflicts.length], ['planned', 1, 1])
})

test('cancelled while offline: the proof is kept and held, the stop stays cancelled', async () => {
  const stop = await newStop(office, ann)
  await edit(stop, { status: 'cancelled' })
  const reply = await send(ann, action(stop.id, 1, 'finish'))
  assert.equal(reply.body.conflict, 'worked_after_cancel', 'work on a cancelled stop was applied without asking a person')
  assert.equal((await detail(stop.id)).stop.status, 'cancelled')
})

test('address changed while offline: held, but only if the worker had not seen it', async () => {
  const stop = await newStop(office, ann)
  await edit(stop, { address: '99 Other Street' })
  assert.equal((await send(ann, action(stop.id, 1, 'check', { item: 'Lock the gate', checked: true }))).body.conflict, 'details_changed', 'work for the old address was applied to the new one')
  assert.equal((await send(ann, action(stop.id, 2, 'finish', {}, { baseVersion: 2 }))).body.outcome, 'applied')
})

test('only the time or order changed: applied, nobody is asked', async () => {
  const stop = await newStop(office, ann)
  await edit(stop, { position: 9, window: '15:00 to 16:00' })
  assert.equal((await send(ann, action(stop.id, 1, 'finish'))).body.outcome, 'applied')
})

test('two workers finish the same stop: both proofs kept, the second is held', async () => {
  const stop = await newStop(office, ann)
  await edit(stop, { assigneeId: ben.id })
  assert.equal((await send(ben, action(stop.id, 1, 'finish', {}, { baseVersion: 2 }))).body.outcome, 'applied')
  await send(ann, action(stop.id, 1, 'could_not', { reason: 'Nobody there' }))
  const secondPhone = await send(ben, action(stop.id, 1, 'could_not', { reason: 'Closed' }, { baseVersion: 2, deviceId: randomUUID() }))
  assert.equal(secondPhone.body.conflict, 'finished_twice', 'a second finish replaced the first without asking a person')
  const d = await detail(stop.id)
  assert.deepEqual([d.stop.status, d.actions.length, d.conflicts.length], ['done', 3, 2])
})

test('a person decides a conflict once; the records stay either way', async () => {
  for (const [decision, status] of [['accept_work', 'done'], ['keep_plan', 'planned']] as const) {
    const stop = await newStop(office, ann)
    await edit(stop, { assigneeId: ben.id })
    await send(ann, action(stop.id, 1, 'finish'))
    const { conflicts } = await detail(stop.id)
    const decide = () => call(office.token, 'POST', `dispatch/conflicts/${conflicts[0].id}`, { decision, comment: 'Called Ann' })
    const replies = await Promise.all([decide(), decide()])
    assert.deepEqual(replies.map((r) => r.status).sort(), [200, 409])
    const d = await detail(stop.id)
    assert.deepEqual([d.stop.status, d.actions.length, d.conflicts[0].decision], [status, 1, decision])
  }
})

test('accepting a held record counts what is held now, not a finish that was turned down before', async () => {
  const stop = await newStop(office, ann)
  await edit(stop, { address: '2 Example Street' })
  await send(ann, action(stop.id, 1, 'finish'))
  const first = (await detail(stop.id)).conflicts[0]
  await call(office.token, 'POST', `dispatch/conflicts/${first.id}`, { decision: 'keep_plan', comment: '' })
  await send(ann, action(stop.id, 2, 'note', { text: 'Gate was open' })) // still from the old version, so held again
  const second = (await detail(stop.id)).conflicts[1]
  await call(office.token, 'POST', `dispatch/conflicts/${second.id}`, { decision: 'accept_work', comment: '' })
  assert.equal((await detail(stop.id)).stop.status, 'in_progress', 'a finish that was turned down closed the stop')
})

test('accepting a held check-in does not open a stop that was finished meanwhile', async () => {
  const stop = await newStop(office, ann)
  await edit(stop, { assigneeId: ben.id })
  await send(ann, action(stop.id, 1, 'note', { text: 'I was here first' }))
  await send(ben, action(stop.id, 1, 'finish', {}, { baseVersion: 2 }))
  await call(office.token, 'POST', `dispatch/conflicts/${(await detail(stop.id)).conflicts[0].id}`, { decision: 'accept_work', comment: '' })
  assert.equal((await detail(stop.id)).stop.status, 'done', 'a finished stop was opened again')
})

test('the page says what the answer will do: a finished stop is not called started', () => {
  const asked = { kind: 'worked_after_move', workerName: 'Ann', assigneeName: 'Ben', closing: false } as const
  assert.match(question(asked).accept, /counts as started/)
  assert.match(question({ ...asked, closed: true }).accept, /stays closed/)
})

test('a phone clock in the year 2099 does not break the page of the stop', async () => {
  const stop = await newStop(office, ann)
  const far = Date.UTC(2099, 11, 31)
  assert.equal((await send(ann, action(stop.id, 1, 'finish', {}, { phoneTime: far, phoneSentAt: far }))).status, 200)
  assert.equal((await call(office.token, 'GET', `dispatch/stops/${stop.id}`)).status, 200, 'the office can not open the stop any more')
})

test('two dispatchers edit the same stop: the second is told', async () => {
  const stop = await newStop(office, ann)
  assert.equal((await edit(stop, { position: 3 })).status, 200)
  assert.equal((await edit(stop, { position: 4 })).body.error, 'stale', 'an edit of an old version went through')
})

test('a stop the worker has closed can no longer be moved', async () => {
  const stop = await newStop(office, ann)
  await send(ann, action(stop.id, 1, 'finish'))
  assert.equal((await edit(stop, { assigneeId: ben.id })).body.error, 'stale')
})

test('move and finish at the same moment: finished and unmoved, or moved and held', async () => {
  for (let i = 0; i < 25; i += 1) {
    const stop = await newStop(office, ann)
    const [moved, finished] = await Promise.all([edit(stop, { assigneeId: ben.id }), send(ann, action(stop.id, 1, 'finish'))])
    const outcome = `${moved!.status} ${finished!.body.outcome}`
    assert.ok(['200 held', '409 applied'].includes(outcome), `move and finish both went through: ${outcome}`)
  }
})

const PICTURE = Buffer.from(Array.from({ length: 2500 }, (_, i) => i % 251))
async function photoOnServer(who: Someone, sha256 = createHash('sha256').update(PICTURE).digest('hex')) {
  const stop = await newStop(office, who)
  const photoId = randomUUID()
  assert.equal((await send(who, action(stop.id, 1, 'photo', { photoId, sha256, size: PICTURE.length, label: '' }))).status, 200)
  return { photoId, put: (offset: number, bytes: Buffer, as = who) => call(as.token, 'PUT', `photos/${photoId}?offset=${offset}`, new Uint8Array(bytes)) }
}

test('a repeated part is not added twice', async () => {
  const { put } = await photoOnServer(ann)
  await put(0, PICTURE.subarray(0, 1000))
  const again = await put(0, PICTURE.subarray(0, 1000))
  assert.deepEqual([again.body.error, again.body.received], ['wrong_offset', 1000], 'the server did not say where the picture stops')
  assert.equal((await put(1000, PICTURE.subarray(1000))).body.complete, true)
})

test('a damaged photo is thrown away and asked for again', async () => {
  const { put, photoId } = await photoOnServer(ann)
  const broken = Buffer.from(PICTURE)
  broken[1234]! ^= 1
  assert.equal((await put(0, broken)).body.error, 'hash_mismatch', 'a photo with a wrong byte was accepted')
  assert.equal((await call(ann.token, 'GET', `photos/${photoId}`)).body.received, 0)
  assert.equal((await put(0, PICTURE)).body.complete, true)
})

test('from the wrong account: another route can not be read', async () => {
  const stop = await newStop(office, ann)
  const mine = (await call(ben.token, 'GET', `route?date=${DAY}`)).body.stops.map((s: { id: string }) => s.id)
  assert.ok(!mine.includes(stop.id), "Ben's route contains Ann's stop")
})

test('from the wrong account: another route can not be written', async () => {
  const stop = await newStop(office, ann)
  const reply = await send(ben, action(stop.id, 1, 'finish'))
  assert.equal(reply.body.error, 'not_your_stop', "Ben could write to Ann's stop")
  assert.equal((await send(ben, action(randomUUID(), 1, 'finish'))).body.error, 'not_your_stop')
  assert.equal((await detail(stop.id)).actions.length, 0)
})

test('from the wrong account: another photo can not be read or written', async () => {
  const { put, photoId } = await photoOnServer(ann)
  assert.equal((await put(0, PICTURE, ben)).body.error, 'not_your_stop', "Ben could write into Ann's photo")
  assert.equal((await call(ben.token, 'GET', `photos/${photoId}`)).body.error, 'not_your_stop')
})

test('from the wrong account: a worker can not use the dispatcher side, nor the other way round', async () => {
  const stop = await newStop(office, ann)
  for (const [method, p] of [['GET', `dispatch/day?date=${DAY}`], ['GET', `dispatch/stops/${stop.id}`], ['POST', `dispatch/stops/${stop.id}`]] as const) {
    assert.equal((await call(ann.token, method, p, method === 'POST' ? { version: 1, position: 2 } : undefined)).status, 401, `a worker could ${method} ${p}`)
  }
  assert.equal((await call(office.token, 'GET', `route?date=${DAY}`)).status, 401)
  assert.equal((await call(null, 'GET', `route?date=${DAY}`)).status, 401)
})

test('the timeline follows the order of the work, not the phone clock', async () => {
  const stop = await newStop(office, ann)
  const now = Date.now()
  await send(ann, action(stop.id, 1, 'note', { text: 'first' }, { phoneTime: now, phoneSentAt: now }))
  // The phone's clock is put back three hours.
  await send(ann, action(stop.id, 2, 'note', { text: 'second' }, { phoneTime: now - 10_800_000, phoneSentAt: now - 10_800_000 }))
  const { actions } = await detail(stop.id)
  assert.deepEqual(actions.map((a: any) => a.payload.text), ['first', 'second'], 'the timeline was sorted by the phone clock')
  assert.ok(Math.abs(actions[1].phoneClockOffS + 10_800) < 5, `clock error shown as ${actions[1].phoneClockOffS} s`)
  assert.ok(Math.abs(Date.parse(actions[1].estimatedTime) - now) < 5_000)
})

test('five wrong PINs lock the sign-in', async () => {
  const eve = await person('worker')
  for (let i = 0; i < 5; i += 1) assert.equal((await call(null, 'POST', 'login', { code: eve.code, pin: '0000' })).status, 401)
  assert.equal((await call(null, 'POST', 'login', { code: eve.code, pin: '4711' })).status, 401, 'the right PIN still worked after five wrong ones')
})

test('many guesses at once: only five are looked at', async () => {
  const eve = await person('worker')
  const replies = await Promise.all(Array.from({ length: 20 }, () => call(null, 'POST', 'login', { code: eve.code, pin: '0000' })))
  assert.equal(replies.filter((r) => /^Wrong/.test(r.body.message)).length, 5, 'guesses sent at once were not counted in time')
})

test('after the sign-in only a page of ours is opened', () => {
  for (const next of ['/day/2027-01-12', '/stops/new?worker=x']) assert.equal(localPath(next), next)
  for (const next of ['', 'day', '//evil.example', '/\\evil.example', '/\t/evil.example', '/.//evil.example', 'https://evil.example/', 'javascript:alert(1)']) {
    assert.equal(localPath(next), '/', `${JSON.stringify(next)} leads away`)
  }
})

test('nonsense is refused with a reason, not with a crash', async () => {
  const stop = await newStop(office, ann)
  const good = action(stop.id, 1, 'note', { text: 'x' })
  for (const bad of [{ ...good, seq: 0 }, { ...good, kind: 'constructor' }, { ...good, payload: { text: 'x', html: '<b>' } }, { ...good, id: 'x' }, { ...good, payload: null }, { ...good, payload: { text: 'a\0b' } }, { ...good, payload: { text: '\ud83d' } }, { ...good, kind: 'signature', payload: { signedBy: 'A', path: 'M' } }, []]) {
    const reply = await send(ann, bad)
    assert.deepEqual([reply.status, reply.body.error], [400, 'bad_request'], JSON.stringify(bad))
  }
  assert.equal((await call(ann.token, 'PUT', `photos/${randomUUID()}?offset=-1`, new Uint8Array(3))).status, 400)
  assert.equal((await call(ann.token, 'GET', 'nothing/here')).status, 404)
  assert.equal((await call(ann.token, 'POST', 'actions/extra', good)).status, 404)
  assert.equal((await sql(`SELECT count(*)::int AS n FROM actions WHERE stop_id = $1`, [stop.id]))[0].n, 0)
})

test('the stop form: good input becomes a stop, each mistake is named at its field', () => {
  const good = { routeDate: DAY, position: '2', customer: ' Example Bakery ', address: '1 Example Street', place: '-33.86, 151.21', fenceM: '120', window: '', instructions: '', checklist: 'a\n\n b ', assigneeId: '' }
  assert.deepEqual(stopFromForm(good), { stop: { routeDate: DAY, position: 2, customer: 'Example Bakery', address: '1 Example Street', lat: -33.86, lng: 151.21, fenceM: 120, window: '', instructions: '', checklist: ['a', 'b'], assigneeId: null } })
  const bad = stopFromForm({ ...good, routeDate: '2027-02-31', position: '1.5', customer: ' ', place: '95, 10', fenceM: '', checklist: 'a\na' })
  assert.deepEqual('errors' in bad && Object.keys(bad.errors).sort(), ['checklist', 'customer', 'fenceM', 'place', 'position', 'routeDate'])
})
