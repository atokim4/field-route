import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import pg from 'pg'

// dates as 'YYYY-MM-DD', not as a Date in the server's time zone
pg.types.setTypeParser(pg.types.builtins.DATE, (v) => v)

let shared: pg.Pool | null = null

export function pool(): pg.Pool {
  if (!shared) {
    if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set')
    shared = new pg.Pool({
      connectionString: process.env.DATABASE_URL, max: Number(process.env.DATABASE_POOL ?? 10),
      connectionTimeoutMillis: 5_000, statement_timeout: 15_000,
    })
    shared.on('error', (error) => console.error('idle database connection failed:', error.message))
  }
  return shared
}

export async function transaction<T>(work: (tx: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool().connect()
  let broken: Error | undefined
  try {
    await client.query('BEGIN')
    const result = await work(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK').catch((e: Error) => { broken = e })
    throw error
  } finally {
    client.release(broken)
  }
}

export async function migrate(db: pg.Pool, dir: string): Promise<string[]> {
  await db.query('CREATE TABLE IF NOT EXISTS migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())')
  const applied = new Set((await db.query('SELECT name FROM migrations')).rows.map((r) => r.name as string))
  const pending = (await readdir(dir)).filter((f) => f.endsWith('.sql') && !applied.has(f)).sort()
  for (const name of pending) {
    const sql = await readFile(path.join(dir, name), 'utf8')
    const client = await db.connect()
    try {
      await client.query('BEGIN')
      await client.query(sql)
      await client.query('INSERT INTO migrations (name) VALUES ($1)', [name])
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    } finally {
      client.release()
    }
  }
  return pending
}
