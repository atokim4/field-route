// Browser preview of the phone app: the same screens and the same engine, on SQLite in WebAssembly.
// Everything here lives in memory and is gone on reload. It is for looking at the screens, not for work.
import type { Db, Files, Row, SqlValue } from '@field/sync'
import initSqlJs from 'sql.js/dist/sql-wasm-browser.js'

export async function openDb(): Promise<Db> {
  const SQL = await initSqlJs({ locateFile: (name) => `/${name}` })
  const db = new SQL.Database()
  return {
    exec: (sql) => { db.run(sql) },
    run: (sql, params: SqlValue[] = []) => { db.run(sql, params) },
    all(sql, params: SqlValue[] = []) {
      const statement = db.prepare(sql, params)
      const rows: Row[] = []
      while (statement.step()) rows.push(statement.getAsObject() as Row)
      statement.free()
      return rows
    },
    transaction(work) {
      db.run('BEGIN')
      try { work(); db.run('COMMIT') } catch (error) { db.run('ROLLBACK'); throw error }
    },
  }
}

const kept = new Map<string, { bytes: Uint8Array<ArrayBuffer>; url: string }>()
export const photoUri = (name: string) => kept.get(name)?.url ?? ''

export function openFiles(): Files {
  return {
    async keep(sourceUri, name) {
      const bytes = new Uint8Array(await (await fetch(sourceUri)).arrayBuffer())
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
      kept.set(name, { bytes, url: URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' })) })
      return { size: bytes.length, sha256: [...digest].map((b) => b.toString(16).padStart(2, '0')).join('') }
    },
    async read(name, offset, length) {
      const file = kept.get(name)
      if (!file) throw new Error('no such file')
      return file.bytes.slice(offset, offset + length)
    },
    list: async () => [...kept.keys()],
    remove: async (name) => { kept.delete(name) },
  }
}
