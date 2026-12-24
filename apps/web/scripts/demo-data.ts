// Made-up people and stops for one day. Run by hand it refuses a database that already has people in it:
//   node --env-file=apps/web/.env.local apps/web/scripts/demo-data.ts
import { randomInt } from 'node:crypto'
import type pg from 'pg'
import { hashSecret } from '../src/server/auth.ts'
import { createStop } from '../src/server/dispatch.ts'
import { pool } from '../src/server/db.ts'

const FILTER = ['Shut the water valve', 'Change the filter', 'Run two litres through', 'Stick on the date label']
const COOLER = ['Bring the new bottles in', 'Clean the tap', 'Take the empty bottles']

// customer, address, lat, lng, time, what to do, checklist, who
const STOPS: [string, string, number, number, string, string, string[], string | null][] = [
  ['Linden Bakery', '12 Sample Street', 53.5561, 9.9921, '8:00 to 9:00', 'Filter is under the left sink. The oven room is hot, keep the door shut.', FILTER, 'ANNA'],
  ['Harbour Dental', '3 Example Quay', 53.5472, 9.9807, '9:00 to 10:00', 'Report at the front desk.', FILTER, 'ANNA'],
  ['Copper Kettle Café', '41 Sample Street', 53.5588, 9.9969, '10:30 to 11:30', '', COOLER, 'ANNA'],
  ['Nova Print', '8 Test Yard', 53.5634, 10.0112, '13:00 to 15:00', 'Goods lift at the back.', COOLER, 'ANNA'],
  ['Elm Street School', '20 Example Road', 53.5701, 9.9744, '8:00 to 9:30', 'No work in the corridor during the break, 9:40 to 10:00.', FILTER, 'BEN'],
  ['Old Mill Gym', '5 Mill Path', 53.5745, 9.9688, '9:30 to 10:30', '', COOLER, 'BEN'],
  ['Parkside Library', '1 Example Park', 53.5812, 9.9795, '10:30 to 12:00', 'Ask for the caretaker.', FILTER, 'BEN'],
  ['Corner Barbers', '77 Sample Street', 53.5607, 10.0031, '9:00 to 10:00', '', COOLER, 'CLEO'],
  ['Quay Offices, floor 4', '15 Example Quay', 53.5455, 9.9862, '10:00 to 12:00', 'Badge from reception.', FILTER, 'CLEO'],
  ['Tulip Florist', '9 Test Lane', 53.5519, 10.0203, '13:00 to 14:00', '', COOLER, 'CLEO'],
  ['North Garage', '30 Example Road', 53.5790, 9.9911, '', 'Called in this morning: the cooler leaks.', ['Look for the leak', 'Shut the water valve'], null],
]

export async function addDemoData(db: pg.Pool, date: string, pins: Record<string, string>) {
  if ((await db.query('SELECT 1 FROM people LIMIT 1')).rowCount) throw new Error('This database already has people in it. Nothing was added.')
  const ids = new Map<string, string>()
  for (const [code, name, role] of [['OFFICE', 'Dana Office', 'dispatcher'], ['ANNA', 'Anna Sample', 'worker'], ['BEN', 'Ben Example', 'worker'], ['CLEO', 'Cleo Test', 'worker']] as const) {
    const row = (await db.query(`INSERT INTO people (role, code, name, secret_hash) VALUES ($1,$2,$3,$4) RETURNING id`, [role, code, name, await hashSecret(pins[code]!)])).rows[0]
    ids.set(code, row.id)
  }
  const stops = new Map<string, string>()
  const position = new Map<string | null, number>()
  for (const [customer, address, lat, lng, window, instructions, checklist, who] of STOPS) {
    position.set(who, (position.get(who) ?? 0) + 1)
    const stop = await createStop({ routeDate: date, position: position.get(who), customer, address, lat, lng, fenceM: 120, window, instructions, checklist, assigneeId: who && ids.get(who) })
    stops.set(customer, stop.id)
  }
  return { ids, stops }
}

if (import.meta.main) {
  const now = new Date()
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  const pins = Object.fromEntries(['OFFICE', 'ANNA', 'BEN', 'CLEO'].map((c) => [c, String(randomInt(100_000, 1_000_000))]))
  await addDemoData(pool(), today, pins)
  console.log(`Added 11 stops for ${today}. Codes and PINs, shown only once:`)
  console.table(pins)
  await pool().end()
}
