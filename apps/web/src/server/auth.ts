import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { pool } from './db.ts'
import { Refusal } from './errors.ts'

const scrypt = promisify(scryptCallback) as (secret: string, salt: Buffer, length: number) => Promise<Buffer>
const SESSION_HOURS = Number(process.env.SESSION_HOURS ?? 14)
const MAX_FAILED = 5
const LOCK_MINUTES = 15

export type Person = { id: string; role: 'worker' | 'dispatcher'; name: string }

export async function hashSecret(secret: string): Promise<string> {
  const salt = randomBytes(16)
  return `${salt.toString('hex')}:${(await scrypt(secret, salt, 32)).toString('hex')}`
}

async function matches(secret: string, stored: string): Promise<boolean> {
  const [salt, hash] = stored.split(':')
  return timingSafeEqual(await scrypt(secret, Buffer.from(salt!, 'hex'), 32), Buffer.from(hash!, 'hex'))
}

const tokenHash = (token: string) => createHash('sha256').update(token).digest()

export async function signIn(code: string, pin: string) {
  const refused = new Refusal('signin_required', 'Wrong code or PIN')
  const known = (await pool().query(`SELECT id FROM people WHERE code = $1`, [code])).rows[0]
  if (!known) {
    await scrypt(pin, Buffer.alloc(16), 32) // the same wait, so that the time does not tell which codes exist
    throw refused
  }
  // A PIN is short, so guessing has to be slow. The try is counted before the PIN is looked at:
  // counted afterwards, a hundred guesses at once would all still find the door open.
  const person = (await pool().query(
    `UPDATE people SET failed_signins = CASE WHEN failed_signins + 1 >= $2 THEN 0 ELSE failed_signins + 1 END,
       locked_until = CASE WHEN failed_signins + 1 >= $2 THEN now() + make_interval(mins => $3) END
     WHERE id = $1 AND (locked_until IS NULL OR locked_until <= now()) RETURNING id, role, name, secret_hash`, [known.id, MAX_FAILED, LOCK_MINUTES])).rows[0]
  if (!person) throw new Refusal('signin_required', `Too many wrong PINs. Try again in ${LOCK_MINUTES} minutes.`)
  if (!(await matches(pin, person.secret_hash))) throw refused
  const token = randomBytes(32).toString('base64url')
  await pool().query(`UPDATE people SET failed_signins = 0, locked_until = NULL WHERE id = $1`, [person.id])
  await pool().query(`DELETE FROM sessions WHERE person_id = $1 AND expires_at < now()`, [person.id])
  const session = (await pool().query(
    `INSERT INTO sessions (token_hash, person_id, expires_at) VALUES ($1, $2, now() + make_interval(hours => $3)) RETURNING expires_at`,
    [tokenHash(token), person.id, SESSION_HOURS])).rows[0]
  return { token, worker: { id: person.id as string, name: person.name as string }, role: person.role as Person['role'], expiresAt: session.expires_at as Date }
}

export async function signOut(token: string): Promise<void> {
  await pool().query(`DELETE FROM sessions WHERE token_hash = $1`, [tokenHash(token)])
}

export async function requirePerson(token: string | null, role: Person['role']): Promise<Person> {
  const person = token === null ? undefined : (await pool().query(
    `SELECT p.id, p.role, p.name FROM sessions s JOIN people p ON p.id = s.person_id WHERE s.token_hash = $1 AND s.expires_at > now()`,
    [tokenHash(token)])).rows[0] as Person | undefined
  if (!person || person.role !== role) throw new Refusal('signin_required', 'Sign in again')
  return person
}
