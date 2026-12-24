import pg from 'pg'
import { addDemoData } from 'web/scripts/demo-data.ts'
import { phone } from './morning.ts'
import { startPostgres } from './postgres.ts'
import { startPreview } from './preview.ts'
import { nextCommand, startService } from './service.ts'

const PIN = '4711'

export async function openDemo(dir: string, ports: { web: number; phone: number }) {
  const now = new Date()
  const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  const postgres = await startPostgres(['demo'])
  process.env.DATABASE_URL = postgres.url('demo')
  const db = new pg.Pool({ connectionString: postgres.url('demo'), max: 2 })
  db.on('error', () => {}) // Ctrl+C reaches Postgres as well, and it may be gone first
  const { ids, stops } = await addDemoData(db, date, { OFFICE: PIN, ANNA: PIN, BEN: PIN, CLEO: PIN })
  // The cookie is marked Secure unless told otherwise; this one runs on plain http on your own machine.
  const service = await startService(nextCommand, ports.web, { DATABASE_URL: postgres.url('demo'), INSECURE_COOKIE: '1' })
  const url = `http://127.0.0.1:${service.port}`

  const login = await fetch(`${url}/api/v1/login`, { method: 'POST', body: JSON.stringify({ code: 'OFFICE', pin: PIN }) })
  const { token } = await login.json() as { token: string }
  const office = async (customer: string, change: object) => {
    const reply = await fetch(`${url}/api/v1/dispatch/stops/${stops.get(customer)}`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ version: 1, ...change }) })
    if (!reply.ok) throw new Error(await reply.text())
  }

  const [anna, ben, cleo] = await Promise.all(['ANNA', 'BEN', 'CLEO'].map((code) => phone(dir, url, { id: ids.get(code)!, code, pin: PIN }, date)))
  await anna!.work('Linden Bakery', 150, { photos: ['filter.jpg', 'label.jpg'], signedBy: 'M. Linden' })
  await anna!.work('Harbour Dental', 85, { photos: ['filter.jpg'], signedBy: 'Front desk', note: 'The valve is stiff. Bring oil next time.' })
  await anna!.work('Copper Kettle Café', 12, { stopAfter: 'checkin' })
  await ben!.work('Elm Street School', 140, { photos: ['label.jpg'], signedBy: 'Caretaker' })
  await ben!.work('Old Mill Gym', 70, { couldNot: 'No access, the shutter is down', north: 310 })
  // Ben is out of reach when the office gives his library stop to Cleo. He does it anyway.
  await ben!.work('Parkside Library', 40, { photos: ['filter.jpg'], signedBy: 'T. Reader' })
  await office('Parkside Library', { assigneeId: ids.get('CLEO'), position: 4 })
  // Cleo's phone is three hours fast.
  cleo!.clock.offset = 3 * 3_600_000
  await cleo!.work('Corner Barbers', 60, { photos: ['bottles.jpg'], signedBy: 'Sam' })
  for (const p of [anna, ben, cleo]) if (!(await p!.engine.flush()).idle) throw new Error('the demo day was not sent completely')

  const preview = await startPreview(ports.phone, () => service.port)
  return {
    pin: PIN, date, stops, ids, webPort: service.port, phonePort: preview.port, preview, office, sql: (q: string, p: unknown[] = []) => db.query(q, p),
    async close() { preview.close(); await service.down(); await db.end(); await postgres.stop() },
  }
}
