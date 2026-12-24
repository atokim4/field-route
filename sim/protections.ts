// Takes one protection out of a throwaway copy of the code and runs the test that guards it.
// Passes only if that test fails, and fails with the message that names the removed behaviour.
import { spawn } from 'node:child_process'
import { cp, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { startPostgres } from './lib/postgres.ts'

type Removal = { protection: string; file: string; find: string; replace: string; test: string; says: string }
const ENGINE = 'packages/sync/src/engine.ts'
const WORK = 'apps/web/src/server/work.ts'
const RULES = 'apps/web/src/server/rules.ts'
const DISPATCH = 'apps/web/src/server/dispatch.ts'
const AUTH = 'apps/web/src/server/auth.ts'

const REMOVALS: Removal[] = [
  { protection: 'write to disk before saying done', file: ENGINE, find: `    const id = ports.uuid()\n    db.transaction(() => {`, replace: `    const id = ports.uuid()\n    setTimeout(() => db.transaction(() => {`,
    test: 'a record is on the disk before the screen says done', says: 'the app said done, was killed, and the record is gone' },
  { protection: 'remove from the queue only after the answer', file: ENGINE, find: `    step('action.before_send')\n`, replace: `    db.run("UPDATE actions SET state = 'sent' WHERE id = ?", [request.id])\n`,
    test: 'a record stays on the phone until the server has confirmed it', says: 'a record left the queue without an answer from the server' },
  { protection: 'check that the answer is our receipt', file: ENGINE, find: `if (receipt.actionId !== request.id) throw new Unreachable(null)`, replace: ``,
    test: 'a login page of a public wifi is not a yes', says: 'an answer that is not our receipt was taken as one' },
  { protection: 'one id per tap', file: ENGINE, find: `return findIntent(workerId, key) ?? insertAction`, replace: `return insertAction`,
    test: 'double tap: the second tap finds the first', says: 'the second tap did not give back the first record' },
  { protection: 'one id per tap, while a photo is being copied', file: ENGINE, find: `    if (raced) {`, replace: `    if (false as boolean) {`,
    test: 'double tap on the photo button: one record, one file', says: 'two taps made two photo records' },
  { protection: 'copy the photo out of the cache folder (file adapter of the fault runs)', file: 'sim/lib/node-ports.ts', find: `await copyFile(source, copy)`, replace: `await (await import('node:fs/promises')).symlink(source, copy)`,
    test: 'the system empties the cache folder: the photo still goes out', says: 'the photo was gone with the cache' },
  { protection: 'go on where the photo was cut', file: ENGINE, find: `let reply = await call({ method: 'GET', path, token })`, replace: `let reply: HttpReply = { status: 200, body: { received: 0 }, retryAfterMs: null }`,
    test: 'a photo goes on where it was cut', says: 'parts were sent again or left out' },
  { protection: 'let other photos pass one that can not be read', file: ENGINE, find: `.catch(() => null)\n`, replace: `\n`,
    test: 'a photo that can no longer be read is shown to the worker and does not block the others', says: 'one unreadable photo blocked the next' },
  { protection: 'keep the order of a stop on the phone', file: ENGINE, find: `AND b.seq < a.seq AND b.state <> 'sent'`, replace: `AND b.seq < a.seq AND 1 = 0`,
    test: 'nothing overtakes a refused record of the same stop, other stops go on', says: 'a later record was sent past a refused one' },
  { protection: 'pause, not refuse, when the sign-in has expired', file: ENGINE, find: `if (reply.status === 401) throw new SigninRequired()`, replace: ``,
    test: 'sign-in expires while offline: work goes on, everything goes out after the next sign-in', says: 'asked to sign in, waiting, refused' },
  { protection: "send only the signed-in worker's records", file: ENGINE, find: `FROM actions a WHERE worker_id = ? AND state = 'waiting'`, replace: `FROM actions a WHERE ? <> '' AND state = 'waiting'`,
    test: "another worker signs in on the same phone: the first one's work waits and is not sent under the wrong name", says: "Ann's work was sent, or refused, under Ben's name" },
  { protection: 'keep a moved stop that has work on it', file: ENGINE, find: `(moved_away = 0 OR EXISTS (SELECT 1 FROM actions a WHERE a.worker_id = s.worker_id AND a.stop_id = s.id))`, replace: `moved_away = 0`,
    test: 'the route is loaded again: recorded work stays, also on a stop that was moved away', says: 'a stop with recorded work disappeared from the phone' },
  { protection: 'let the worker finish again what the office gave back', file: ENGINE, find: `:close:\${givenBack()}\``, replace: `:close:\${givenBack() * 0}\``,
    test: 'the office changed the stop after a held finish: the worker can finish it again, once', says: 'the worker could not finish the stop the office gave back' },
  { protection: 'count work again once the office accepted it', file: ENGINE, find: ` && !now.accepted?.includes(String(r.id))`, replace: ``,
    test: 'the office accepted held work: the phone counts it again', says: 'work the office accepted still looks set aside' },
  { protection: "keep yesterday's open stop on the screen after midnight", file: 'apps/mobile/src/standing.ts', find: `.filter((d) => d < today)`, replace: `.filter((d) => d < today && engine.stops(today).length === 0)`,
    test: "midnight: yesterday's open stop stays on the screen beside the new day's route, until it is done and sent", says: "yesterday's open stop is hidden" },
  { protection: 'refuse on the phone what the server would refuse', file: ENGINE, find: `if (value.length > max) throw`, replace: `if (false as boolean) throw`,
    test: 'too long is said at once: a record the server would refuse never gets in front of the finish', says: 'the phone said saved to something the server refuses' },
  { protection: 'smaller parts on a slow line', file: ENGINE, find: `const SMALLEST_PART = 1 / 16`, replace: `const SMALLEST_PART = 1`,
    test: 'a slow line: parts get smaller until they arrive', says: 'the same large part was tried for ever' },
  { protection: 'let the other stops pass a record that gives a server error', file: ENGINE, find: `errors(a) - errors(b)`, replace: `0 * (errors(a) - errors(b))`,
    test: 'one record that gives a server error does not hold up the other stops', says: 'the other stop waited for the bad record' },
  { protection: 'records before pictures again once the line fails', file: ENGINE, find: `            else serverErrors.clear()`, replace: `            // else`,
    test: 'one server error does not put the finish behind a photo that never gets through', says: 'the finish waited behind the photo' },
  { protection: 'record the version that was on the screen', file: ENGINE, find: `seen ?? (JSON.parse`, replace: `(JSON.parse`,
    test: 'the route changes while the phone looks for its position: the record keeps the version that was on the screen', says: 'a check-in at the old address was counted for the new one' },
  { protection: 'send again what the server has lost', file: ENGINE, find: `if (have.length > 0) {`, replace: `if (have.length < 0) {`,
    test: 'the server lost confirmed records (restored backup): the phone sends them again', says: 'records the server had lost were not sent again' },
  { protection: 'send again what the server has lost, when only a photo was left', file: ENGINE, find: `if (reply.status === 403 && body.error === 'not_your_stop'`, replace: `if (false as boolean && body.error === 'not_your_stop'`,
    test: 'the server lost confirmed records while only a photo remained: records and photo are sent again', says: 'lost records were not sent again when only a photo was left' },

  { protection: 'answer a repeated key with the first receipt', file: WORK, find: `    if (earlier) {`, replace: `    if (false as boolean) {`,
    test: 'a repeated request gets the first answer again', says: 'the repeated key was not answered with the first receipt' },
  { protection: 'refuse a photo id that was already used', file: WORK, find: ` ON CONFLICT (id) DO NOTHING`, replace: ``,
    test: 'a photo id that was already used is refused', says: 'the reused photo id was not refused' },
  { protection: 'lock the stop while a record is stored', file: WORK, find: `FROM stops WHERE id = $1 FOR UPDATE`, replace: `FROM stops WHERE id = $1`,
    test: 'the same request 20 times at once is one record and one answer', says: 'parallel repeats were answered differently' },
  { protection: 'lock the stop while it is moved', file: DISPATCH, find: `assignee_id AS "assigneeId" FROM stops WHERE id = $1 FOR UPDATE`, replace: `assignee_id AS "assigneeId" FROM stops WHERE id = $1`,
    test: 'move and finish at the same moment: finished and unmoved, or moved and held', says: 'move and finish both went through' },
  { protection: 'keep the order of a stop on the server', file: WORK, find: `if (action.seq !== expected) {`, replace: `if (false as boolean) {`,
    test: 'the server refuses a record that skips one', says: 'a finish was taken before the record that comes first' },
  { protection: 'add a photo part only at the right place', file: WORK, find: `if (offset !== photo.received) {`, replace: `if (false as boolean) {`,
    test: 'a repeated part is not added twice', says: 'the server did not say where the picture stops' },
  { protection: 'check the hash of the whole photo', file: WORK, find: `if (sha256 !== photo.sha256) {`, replace: `if (false as boolean) {`,
    test: 'a damaged photo is thrown away and asked for again', says: 'a photo with a wrong byte was accepted' },
  { protection: 'ask a person: moved', file: RULES, find: `if (stop.assigneeId !== action.workerId) return hold('worked_after_move')`, replace: ``,
    test: 'moved while offline: the proof is kept and held, the stop is not finished', says: 'work on a moved stop was applied without asking a person' },
  { protection: 'ask a person: cancelled', file: RULES, find: `if (stop.status === 'cancelled') return hold('worked_after_cancel')`, replace: ``,
    test: 'cancelled while offline: the proof is kept and held, the stop stays cancelled', says: 'work on a cancelled stop was applied without asking a person' },
  { protection: 'ask a person: address or checklist changed', file: RULES, find: `if (action.baseVersion < stop.detailsVersion) return hold('details_changed')`, replace: ``,
    test: 'address changed while offline: held, but only if the worker had not seen it', says: 'work for the old address was applied to the new one' },
  { protection: 'ask a person: finished twice', file: RULES, find: `if (closed && finishing) return hold('finished_twice')`, replace: ``,
    test: 'two workers finish the same stop: both proofs kept, the second is held', says: 'a second finish replaced the first without asking a person' },
  { protection: 'decide only about the records of this conflict', file: DISPATCH, find: `WHERE conflict_id = $1`, replace: `WHERE $1::uuid IS NOT NULL AND conflict_id IS NOT NULL AND stop_id = (SELECT stop_id FROM conflicts WHERE id = $1)`,
    test: 'accepting a held record counts what is held now, not a finish that was turned down before', says: 'a finish that was turned down closed the stop' },
  { protection: 'leave a finished stop finished', file: DISPATCH, find: `stop.status === 'done' || stop.status === 'could_not' ? stop.status : 'in_progress'`, replace: `'in_progress'`,
    test: 'accepting a held check-in does not open a stop that was finished meanwhile', says: 'a finished stop was opened again' },
  { protection: 'tell a dispatcher who edits an old version', file: DISPATCH, find: `if (now.version !== version) throw`, replace: `if (false as boolean) throw`,
    test: 'two dispatchers edit the same stop: the second is told', says: 'an edit of an old version went through' },
  { protection: 'sort by the order of the work, not the phone clock', file: DISPATCH, find: `ORDER BY min(a.received_no) OVER (PARTITION BY a.worker_id, a.device_id), a.seq`, replace: `ORDER BY a.phone_time`,
    test: 'the timeline follows the order of the work, not the phone clock', says: 'the timeline was sorted by the phone clock' },

  { protection: 'read only your own route', file: WORK, find: `WHERE assignee_id = $1 AND route_date = $2`, replace: `WHERE $1::uuid IS NOT NULL AND route_date = $2`,
    test: 'from the wrong account: another route can not be read', says: "Ben's route contains Ann's stop" },
  { protection: 'write only to stops that were yours', file: WORK, find: `if (assigned.rowCount === 0) throw notYours()`, replace: ``,
    test: 'from the wrong account: another route can not be written', says: "Ben could write to Ann's stop" },
  { protection: 'touch only your own photos', file: WORK, find: `AND a.worker_id = $2 \${lock}`, replace: `AND $2::uuid IS NOT NULL \${lock}`,
    test: 'from the wrong account: another photo can not be read or written', says: "Ben could write into Ann's photo" },
  { protection: 'dispatcher pages only for dispatchers', file: AUTH, find: `if (!person || person.role !== role)`, replace: `if (!person)`,
    test: 'from the wrong account: a worker can not use the dispatcher side, nor the other way round', says: 'a worker could GET dispatch' },
  { protection: 'lock after five wrong PINs', file: AUTH, find: ` AND (locked_until IS NULL OR locked_until <= now()) RETURNING`, replace: ` RETURNING`,
    test: 'five wrong PINs lock the sign-in', says: 'the right PIN still worked after five wrong ones' },
  { protection: 'open only our own pages after the sign-in', file: 'apps/web/src/server/validate.ts', find: ` && !url.pathname.startsWith('//')`, replace: ``,
    test: 'after the sign-in only a page of ours is opened', says: 'leads away' },
]

const LANES = 4
const root = path.join(import.meta.dirname, '..')
const tmp = await mkdtemp(path.join(tmpdir(), 'field-route-protections-'))
const postgres = await startPostgres(Array.from({ length: LANES }, (_, i) => `lane${i}`))

/** Own copies of our code; every other package is a link to the installed one. */
async function copyCode(to: string) {
  for (const p of ['packages/sync', 'apps/web/src', 'apps/web/migrations', 'apps/web/package.json', 'apps/mobile/src/standing.ts', 'sim']) {
    await cp(path.join(root, p), path.join(to, p), { recursive: true, filter: (f) => !/node_modules|results|\.next/.test(path.relative(root, f)) })
  }
  await mkdir(path.join(to, 'node_modules/@field'), { recursive: true })
  for (const name of await readdir(path.join(root, 'node_modules'))) {
    if (!['@field', 'web', 'sim', 'mobile'].includes(name)) await symlink(path.join(root, 'node_modules', name), path.join(to, 'node_modules', name))
  }
  await symlink(path.join(to, 'packages/sync'), path.join(to, 'node_modules/@field/sync'))
  await symlink(path.join(to, 'apps/web'), path.join(to, 'node_modules/web'))
}

function runTest(dir: string, name: string, db: string): Promise<{ ok: boolean; output: string }> {
  return new Promise((resolve) => {
    const file = ['server', 'engine'].map((f) => path.join(dir, `sim/test/${f}.test.ts`))
    const pattern = `^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`
    const child = spawn(process.execPath, ['--test', '--test-concurrency=1', '--test-reporter=tap', `--test-name-pattern=${pattern}`, ...file], {
      cwd: path.join(dir, 'sim'), env: { ...process.env, TEST_DATABASE_URL: db, NODE_NO_WARNINGS: '1' },
    })
    let output = ''
    child.stdout.on('data', (c) => { output += c })
    child.stderr.on('data', (c) => { output += c })
    const limit = setTimeout(() => child.kill('SIGKILL'), 30_000)
    child.on('close', (code) => { clearTimeout(limit); resolve({ ok: code === 0, output }) })
  })
}

const rows: { protection: string; 'with it': string; 'without it': string; guarded: boolean }[] = []
let next = 0
try {
  await Promise.all(Array.from({ length: LANES }, async (_, lane) => {
    const dir = path.join(tmp, `lane${lane}`)
    await copyCode(dir)
    while (next < REMOVALS.length) {
      const at = next++
      const r = REMOVALS[at]!
      const file = path.join(dir, r.file)
      const whole = await readFile(file, 'utf8')
      if (whole.split(r.find).length !== 2) throw new Error(`"${r.protection}": the code to remove is not there exactly once`)
      let changed = whole.replace(r.find, () => r.replace)
      if (r.replace.includes('setTimeout(() => db.transaction')) changed = changed.replace(`      step('record.before_commit')\n    })`, `      step('record.before_commit')\n    }))`)
      const normal = await runTest(dir, r.test, postgres.url(`lane${lane}`))
      const ran = normal.output.split('\n').some((l) => /^ok \d+ - /.test(l) && l.endsWith(`- ${r.test}`))
      await writeFile(file, changed)
      const without = await runTest(dir, r.test, postgres.url(`lane${lane}`))
      await writeFile(file, whole)
      const guarded = normal.ok && ran && !without.ok && without.output.includes(r.says)
      rows[at] = { protection: r.protection, 'with it': normal.ok && ran ? 'passes' : 'FAILS', 'without it': without.ok ? 'STILL PASSES' : without.output.includes(r.says) ? r.says : 'FAILS FOR ANOTHER REASON', guarded }
      if (!guarded) console.log(`--- ${r.protection}\n${(normal.ok ? without : normal).output.split('\n').filter((l) => /error:|^not ok|Error/.test(l)).slice(0, 8).join('\n')}`)
    }
  }))
} finally {
  await postgres.stop()
  await rm(tmp, { recursive: true, force: true })
}
for (const r of rows) console.log(`${r.guarded ? 'ok ' : 'BAD'}  ${r.protection}\n       without it: ${r['without it']}`)
console.log(`\n${rows.filter((r) => r.guarded).length} of ${rows.length} protections are guarded by a test that fails for the right reason`)
process.exitCode = rows.every((r) => r.guarded) ? 0 : 1
