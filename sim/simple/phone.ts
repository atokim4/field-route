// The usual simple version, written fairly: the list is saved before the screen says done, an item leaves
// the list only after a 200, a failed one stays and is tried again, an expired sign-in does not empty it.
// What it does not have: ids, a copy of the photo, a rule for order, a check for double taps, or a conflict rule.
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { cachePhoto, config, pause, savedToken, say, signIn, sleep, step } from '../lib/phone-shell.ts'
import type { Tap } from '../lib/plan.ts'

type Item = { stopId: string; kind: Tap['kind']; mark: string; photoUri?: string; createdAt: number }

let online = true
let clockMs = 0
let token = savedToken() ?? (await signIn()).token

// AsyncStorage stand-in: one key, replaced in one piece.
const storage = path.join(config.dir, 'storage.json')
const state: { queue: Item[]; shownDone: string[] } = existsSync(storage) ? JSON.parse(readFileSync(storage, 'utf8')) : { queue: [], shownDone: [] }
function store() {
  writeFileSync(`${storage}.new`, JSON.stringify(state))
  step('storage.before')
  renameSync(`${storage}.new`, storage)
  step('storage.after')
}

async function tapOnce(tap: Tap) {
  await sleep(0) // the real call is async: a second tap gets in before the screen changes
  state.queue.push({
    stopId: config.stopIds[tap.stop]!, kind: tap.kind, mark: tap.mark, createdAt: Date.now() + clockMs,
    ...(tap.kind === 'photo' ? { photoUri: cachePhoto(tap) } : {}),
  })
  if (!state.shownDone.includes(tap.mark)) state.shownDone.push(tap.mark)
  store()
}

let sending = false
async function send(): Promise<boolean> {
  if (sending || !online) return false
  sending = true
  try {
    for (const item of [...state.queue]) {
      try {
        const photo = item.photoUri ? (await readFile(item.photoUri)).toString('base64') : null
        step('post.before')
        const reply = await fetch(`${config.url}/api/v1/records`, {
          method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
          body: JSON.stringify({ stopId: item.stopId, kind: item.kind, mark: item.mark, createdAt: item.createdAt, photo }), signal: AbortSignal.timeout(5_000),
        })
        step('post.replied')
        if (reply.status === 401) { token = (await signIn()).token; continue }
        if (reply.status !== 200) continue
        state.queue = state.queue.filter((x) => x !== item)
        store()
      } catch { /* stays in the list, next round */ }
    }
  } finally { sending = false }
  return state.queue.length === 0
}

for (const s of config.plan.steps) {
  if (s.type === 'pause') { await pause(s.id); continue }
  online = s.online
  clockMs = s.clockMs
  if (!state.shownDone.includes(s.mark)) await Promise.all(s.double ? [tapOnce(s), tapOnce(s)] : [tapOnce(s)])
  say({ saved: s.mark })
  if (online) void send()
  await sleep(2)
}

online = true
// Ends when all is sent, or when nothing has moved for 40 rounds (a photo whose file is gone never will).
let still = 0
let last = -1
while (still < 40) {
  if (await send()) break
  still = state.queue.length === last ? still + 1 : 0
  last = state.queue.length
  await sleep(5)
}
say({ done: { waitingRecords: state.queue.length } })
process.exit(0)
