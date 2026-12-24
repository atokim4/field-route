// Everything in one go: Postgres, the server, a made-up day, and the phone app as a browser preview.
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { openDemo } from './lib/demo.ts'

for (const port of [3000, 3001]) {
  const free = await new Promise((r) => { const probe = createServer().once('error', () => r(false)).listen(port, () => probe.close(() => r(true))) })
  if (!free) { console.error(`Port ${port} is in use. Stop what runs there and start the demo again.`); process.exit(1) }
}
const dir = await mkdtemp(path.join(tmpdir(), 'field-route-demo-'))
const demo = await openDemo(dir, { web: 3000, phone: 3001 })
console.log(`
Dispatcher    http://localhost:${demo.webPort}    code OFFICE, PIN ${demo.pin}
Phone app     http://localhost:${demo.phonePort}    code CLEO (or ANNA, BEN), PIN ${demo.pin}

The phone app here is a browser preview: same screens and same engine, but it forgets everything on reload.
Ctrl+C stops it and removes the data.`)
for (const signal of ['SIGINT', 'SIGTERM']) process.removeAllListeners(signal) // embedded-postgres would exit before the clean-up below
await new Promise((r) => { process.once('SIGINT', r); process.once('SIGTERM', r) })
await demo.close()
await rm(dir, { recursive: true, force: true })
process.exit(0)
