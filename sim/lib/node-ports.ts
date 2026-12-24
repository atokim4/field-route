// The same ports the app fills with Expo modules, filled with Node modules.
// SQLite is a real file with the same pragmas, so a killed process leaves what a killed app leaves.
import { createHash } from 'node:crypto'
import { copyFile, mkdir, open, readdir, readFile, rm } from 'node:fs/promises'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Db, Files, Http, Row, SqlValue } from '@field/sync'

export function openDb(file: string): Db {
  const db = new DatabaseSync(file)
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON;')
  return {
    exec: (sql) => db.exec(sql),
    run: (sql, params: SqlValue[] = []) => { db.prepare(sql).run(...params) },
    all: (sql, params: SqlValue[] = []) => db.prepare(sql).all(...params) as Row[],
    transaction(work) {
      db.exec('BEGIN')
      try { work(); db.exec('COMMIT') } catch (error) { db.exec('ROLLBACK'); throw error }
    },
  }
}

export async function openFiles(folder: string): Promise<Files> {
  await mkdir(folder, { recursive: true })
  return {
    async keep(source, name) {
      const copy = path.join(folder, name)
      await copyFile(source, copy)
      const bytes = await readFile(copy)
      return { size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }
    },
    async read(name, offset, length) {
      const handle = await open(path.join(folder, name))
      try {
        const { buffer, bytesRead } = await handle.read(new Uint8Array(length), 0, length, offset)
        return buffer.subarray(0, bytesRead)
      } finally { await handle.close() }
    },
    list: () => readdir(folder),
    remove: (name) => rm(path.join(folder, name), { force: true }),
  }
}

export function openHttp(baseUrl: string, online: () => boolean = () => true): Http {
  return async ({ method, path: p, token, json, bytes }) => {
    if (!online()) throw new Error('offline')
    const headers: Record<string, string> = {}
    if (token) headers.authorization = `Bearer ${token}`
    if (json !== undefined) headers['content-type'] = 'application/json'
    const response = await fetch(baseUrl + p, {
      method, headers, body: bytes ?? (json === undefined ? undefined : JSON.stringify(json)), signal: AbortSignal.timeout(5_000),
    })
    const text = await response.text()
    let body: unknown = null
    try { body = JSON.parse(text) } catch { /* not our server */ }
    return { status: response.status, body, retryAfterMs: null }
  }
}
