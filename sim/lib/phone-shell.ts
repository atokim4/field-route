// What both phone processes share: reading the plan, talking to the parent, dying on command.
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { createInterface } from 'node:readline'
import type { Plan, Tap } from './plan.ts'

export type PhoneConfig = { plan: Plan; dir: string; url: string; signinUrl: string; code: string; pin: string; stopIds: string[]; dieAtStep: number | null; routeDate: string }

export const config = JSON.parse(readFileSync(process.argv[2]!, 'utf8')) as PhoneConfig
const lines = createInterface({ input: process.stdin })[Symbol.asyncIterator]()

export const say = (message: object) => { process.stdout.write(`${JSON.stringify(message)}\n`) }

/** Tells the parent and waits until it has done its part. */
export async function pause(id: number) {
  say({ pause: id })
  await lines.next()
}

let passed = 0
/** Every internal step counts. At the planned one the process is gone: no cleanup, no flush, no goodbye. */
export function step(name: string) {
  passed += 1
  if (passed === config.dieAtStep) {
    say({ died: name })
    process.kill(process.pid, 'SIGKILL')
  }
}

const tokenFile = path.join(config.dir, 'token')
export const savedToken = () => (existsSync(tokenFile) ? readFileSync(tokenFile, 'utf8') : null)

/** The worker types the PIN again. */
export async function signIn(): Promise<{ token: string; workerId: string }> {
  for (;;) {
    const reply = await fetch(`${config.signinUrl}/login`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: config.code, pin: config.pin }),
    }).then(async (r) => (r.ok ? ((await r.json()) as { token: string; worker: { id: string } }) : null), () => null)
    if (reply) {
      writeFileSync(tokenFile, reply.token)
      return { token: reply.token, workerId: reply.worker.id }
    }
    await sleep(20)
  }
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
export const cachePhoto = (tap: Tap) => path.join(config.dir, 'cache', `${tap.mark}.jpg`)
