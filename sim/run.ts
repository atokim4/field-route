// node run.ts [--seeds 300] [--from 0] [--every 1] [--lanes 4] [--only field-route|simple] [--out results/faults.json]
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { FAULTS, makePlan } from './lib/plan.ts'
import { startPostgres } from './lib/postgres.ts'
import { openLane, type SeedResult, type Variant } from './lib/world.ts'

const { values } = parseArgs({ options: {
  seeds: { type: 'string', default: '300' }, from: { type: 'string', default: '0' }, every: { type: 'string', default: '1' }, lanes: { type: 'string', default: '4' },
  only: { type: 'string' }, verbose: { type: 'boolean' }, out: { type: 'string' },
} })
const variants = (values.only ? [values.only] : ['field-route', 'simple']) as Variant[]
const count = Number(values.seeds)
const from = Number(values.from)
const every = Number(values.every) // 10 = only one kind of fault
const laneCount = Math.max(variants.length, Number(values.lanes))

const tmp = await mkdtemp(path.join(tmpdir(), 'field-route-sim-'))
const postgres = await startPostgres(Array.from({ length: laneCount }, (_, i) => `lane${i}`))
const results: SeedResult[] = []
const began = performance.now()
let failed = false
try {
  const next = Object.fromEntries(variants.map((v) => [v, 0])) as Record<Variant, number>
  await Promise.all(Array.from({ length: laneCount }, async (_, i) => {
    const variant = variants[i % variants.length]!
    const lane = await openLane(postgres.url(`lane${i}`), variant, tmp)
    try {
      while (next[variant] < count) {
        const r = await lane.run(makePlan(from + every * next[variant]++))
        results.push(r)
        if (values.verbose) console.log(variant, r.seed, r.fault, r.ms, 'ms')
      }
    } catch (error) { console.error(lane.output()); throw error } finally { await lane.close() }
  }))
} finally {
  await postgres.stop()
  await rm(tmp, { recursive: true, force: true })
}
results.sort((a, b) => a.variant.localeCompare(b.variant) || a.seed - b.seed)

const sum = (list: SeedResult[], f: (r: SeedResult) => number) => list.reduce((n, r) => n + f(r), 0)
for (const v of variants) {
  const mine = results.filter((r) => r.variant === v)
  console.log(`\n${v}: ${mine.length} seeds, ${sum(mine, (r) => r.recorded)} things recorded`)
  console.table(Object.fromEntries([...FAULTS, 'TOTAL'].map((f) => {
    const l = mine.filter((r) => f === 'TOTAL' || r.fault === f)
    return [f, {
      seeds: l.length, recorded: sum(l, (r) => r.recorded), lost: sum(l, (r) => r.lost.length), doubled: sum(l, (r) => r.doubled.length),
      'stops out of order': sum(l, (r) => r.stopsOutOfOrder), 'by phone time': sum(l, (r) => r.stopsOutOfOrderByPhoneTime),
      'office change overwritten': sum(l, (r) => Number(r.overwrittenSilently)),
      'kills / lost replies / cuts / restarts': [sum(l, (r) => r.killedAt.length), sum(l, (r) => r.lostReplies), sum(l, (r) => r.cutRequests), sum(l, (r) => r.serverRestarts)].join(' / '),
    }]
  })))
  if (v === 'field-route') {
    const bad = mine.filter((r) => r.lost.length || r.doubled.length || r.stopsOutOfOrder || r.stuck || r.needAttention || r.wrongRule)
    failed = bad.length > 0
    for (const r of bad.slice(0, 10)) console.log(JSON.stringify(r))
    const kills: Record<string, number> = {}
    for (const k of mine.flatMap((r) => r.killedAt)) kills[k] = (kills[k] ?? 0) + 1
    console.log('killed at:', kills)
  }
}
console.log(`\n${Math.round((performance.now() - began) / 1000)} s`)
if (values.out) {
  await mkdir(path.dirname(values.out), { recursive: true })
  await writeFile(values.out, `${JSON.stringify({ node: process.version, seeds: count, from, results }, null, 1)}\n`)
}
process.exitCode = failed ? 1 : 0
