// One seed = one worker's day: what they do, and what goes wrong. The plan is fixed by the seed;
// the exact millisecond at which a process dies is not, the operating system has a say in that.
import { seeded } from './random.ts'

export const FAULTS = [
  'lost reply', 'cut upload', 'app killed', 'double tap', 'server restart',
  'stop changed offline', 'sign-in expired', 'clock wrong', 'cache cleared', 'all together',
] as const
export type Fault = (typeof FAULTS)[number]
export type OfficeChange = 'move' | 'cancel' | 'details' | 'reorder'

export type Tap = {
  type: 'tap'
  /** Identifies this one thing the worker did, on both ends. */
  mark: string
  stop: number
  kind: 'checkin' | 'check' | 'photo' | 'signature' | 'note' | 'finish'
  double: boolean
  online: boolean
  /** Added to the phone's clock from here on. */
  clockMs: number
  photoBytes: number
}
/** The parent does something here while the phone waits. */
export type Pause = { type: 'pause'; id: number; clearCache: boolean; expireSignin: boolean; restartServer: boolean; change: { stop: number; what: OfficeChange } | null }
export type Step = Tap | Pause

export type Plan = {
  seed: number; fault: Fault; steps: Step[]; stops: number
  line: { lostReply: number; cutRequest: number }
  /** For each start of the app: die at the n-th internal step. After the list is used up it lives. */
  kills: number[]
}

export function makePlan(seed: number): Plan {
  const r = seeded(seed)
  const fault = FAULTS[seed % FAULTS.length]!
  const has = (f: Fault) => fault === f || fault === 'all together'
  const stops = r.int(2, 3)
  const steps: Step[] = []
  let clockMs = 0
  let pauses = 0
  const changedStop = has('stop changed offline') ? r.int(0, stops - 1) : -1

  for (let stop = 0; stop < stops; stop += 1) {
    const kinds: Tap['kind'][] = ['checkin', 'check', 'photo', 'check', 'note', ...(r.chance(0.5) ? ['photo' as const] : []), 'signature', 'finish']
    const pauseAt = r.int(1, kinds.length - 2)
    let offline = r.chance(0.5)
    kinds.forEach((kind, i) => {
      if (i === pauseAt) {
        const change = stop === changedStop ? { stop, what: r.pick(['move', 'cancel', 'details', 'reorder'] as const) } : null
        if (change) offline = true // stays offline to the end of the stop, so the worker can't know
        steps.push({ type: 'pause', id: pauses++, change, clearCache: has('cache cleared'), expireSignin: has('sign-in expired'), restartServer: has('server restart') })
      } else if (stop !== changedStop && r.chance(0.2)) offline = !offline
      if (has('clock wrong') && r.chance(0.35)) clockMs = r.int(-6, 6) * 3_600_000 + r.int(0, 59) * 60_000
      steps.push({ type: 'tap', mark: `s${stop}-${i}-${kind}`, stop, kind, double: has('double tap') && r.chance(0.5), online: !offline, clockMs, photoBytes: r.int(20_000, 90_000) })
    })
  }
  return {
    seed, fault, steps, stops,
    line: { lostReply: has('lost reply') ? 0.25 : 0, cutRequest: has('cut upload') ? 0.25 : 0 },
    kills: has('app killed') ? Array.from({ length: r.int(2, 4) }, () => r.int(1, 45)) : [],
  }
}
