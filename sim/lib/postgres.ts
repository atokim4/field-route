// A real Postgres from npm binaries, in a temporary folder. Nothing to install, nothing left behind.
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import EmbeddedPostgres from 'embedded-postgres'
import pg from 'pg'
import { migrate } from 'web/src/server/db.ts'

export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer().on('error', reject).listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as { port: number }
      probe.close(() => resolve(port))
    })
  })
}

export async function startPostgres(databases: string[]) {
  const dir = await mkdtemp(path.join(tmpdir(), 'field-route-pg-'))
  const port = await freePort()
  const server = new EmbeddedPostgres({
    databaseDir: path.join(dir, 'data'), port, user: 'sim', password: 'sim', persistent: false,
    initdbFlags: ['--encoding=UTF8', '--locale=C'], postgresFlags: ['-c', 'listen_addresses=127.0.0.1'], onLog: () => {}, onError: () => {},
  })
  await server.initialise()
  await server.start()
  const url = (name: string) => `postgres://sim:sim@127.0.0.1:${port}/${name}`
  for (const name of databases) {
    await server.createDatabase(name)
    const db = new pg.Pool({ connectionString: url(name), max: 1 })
    await migrate(db, path.join(import.meta.dirname, '../../apps/web/migrations'))
    await db.end()
  }
  return { url, async stop() { await server.stop(); await rm(dir, { recursive: true, force: true }) } }
}
