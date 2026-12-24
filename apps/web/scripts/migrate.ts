import path from 'node:path'
import { migrate, pool } from '../src/server/db.ts'

const applied = await migrate(pool(), path.join(import.meta.dirname, '../migrations'))
console.log(applied.length ? `applied ${applied.join(', ')}` : 'nothing to do')
await pool().end()
