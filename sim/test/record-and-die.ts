import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { openEngine } from '@field/sync'
import { openDb, openFiles } from '../lib/node-ports.ts'

const [dir, workerId, stopId] = process.argv.slice(2) as [string, string, string]
const engine = openEngine({
  db: openDb(path.join(dir, 'phone.db')), files: await openFiles(path.join(dir, 'proof')), http: async () => { throw new Error('offline') },
  now: Date.now, uptime: () => 0, random: Math.random, uuid: randomUUID,
})
engine.setSession({ workerId, token: 'x' })
engine.record(stopId, 'finish', {}, '')
process.kill(process.pid, 'SIGKILL')
