// The server side of the simple version: insert what comes in, last write wins.
import { createHash } from 'node:crypto'
import http from 'node:http'
import pg from 'pg'

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 5 })
pool.on('error', () => {})
await pool.query(`CREATE TABLE IF NOT EXISTS simple_records (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, stop_id uuid NOT NULL, worker_id uuid NOT NULL,
  kind text NOT NULL, mark text NOT NULL, created_at timestamptz NOT NULL, photo bytea)`)

http.createServer(async (req, res) => {
  const answer = (status: number, body: object = {}) => { res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body)) }
  try {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c as Buffer)
    const token = req.headers.authorization?.slice(7) ?? ''
    const who = (await pool.query(`SELECT person_id FROM sessions WHERE token_hash = $1 AND expires_at > now()`, [createHash('sha256').update(token).digest()])).rows[0]
    if (!who) return answer(401)
    const r = JSON.parse(Buffer.concat(chunks).toString()) as { stopId: string; kind: string; mark: string; createdAt: number; photo: string | null }
    await pool.query(`INSERT INTO simple_records (stop_id, worker_id, kind, mark, created_at, photo) VALUES ($1,$2,$3,$4,to_timestamp($5::float8/1000),$6)`,
      [r.stopId, who.person_id, r.kind, r.mark, r.createdAt, r.photo === null ? null : Buffer.from(r.photo, 'base64')])
    if (r.kind === 'finish') await pool.query(`UPDATE stops SET status = 'done' WHERE id = $1`, [r.stopId])
    answer(200)
  } catch { if (!res.destroyed) answer(500) }
}).listen(Number(process.argv[2]), '127.0.0.1')
