import type { Db, Files, SqlValue, Row } from '@field/sync'
import { Directory, File, FileMode, Paths } from 'expo-file-system'
import { openDatabaseSync } from 'expo-sqlite'

export async function openDb(): Promise<Db> {
  const db = openDatabaseSync('field-route.db')
  // FULL: a commit is on the disk before we say so, also when the battery dies right after.
  // On an iPhone that takes fullfsync too, or the commit may still sit in the drive's own cache. Android ignores it.
  db.execSync('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA fullfsync = ON; PRAGMA foreign_keys = ON;')
  return {
    exec: (sql) => db.execSync(sql),
    run: (sql, params: SqlValue[] = []) => { db.runSync(sql, params) },
    all: (sql, params: SqlValue[] = []) => db.getAllSync<Row>(sql, params),
    transaction: (work) => db.withTransactionSync(work),
  }
}

const folder = new Directory(Paths.document, 'proof')
const hex = (buffer: ArrayBuffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('')

export const photoUri = (name: string) => new File(folder, name).uri

export function openFiles(): Files {
  if (!folder.exists) folder.create({ intermediates: true })
  return {
    async keep(sourceUri, name) {
      const copy = new File(folder, name)
      await new File(sourceUri).copy(copy)
      // Hash the copy, not the source: this is the file we are going to send.
      const digest = await copy.digest('SHA-256')
      return { size: copy.size ?? 0, sha256: typeof digest === 'string' ? digest : hex(digest) }
    },
    async read(name, offset, length) {
      const handle = new File(folder, name).open(FileMode.ReadOnly)
      try {
        handle.offset = offset
        return await handle.readBytes(length)
      } finally {
        handle.close()
      }
    },
    list: async () => folder.list().map((entry) => entry.name),
    remove: async (name) => {
      const file = new File(folder, name)
      if (file.exists) file.delete()
    },
  }
}
