import { LIMITS, MAX_PHOTO_BYTES, type ActionKind, type ActionRequest } from '@field/sync/protocol'
import { Refusal } from './errors.ts'

type Check = (v: unknown) => boolean
type Shape = Record<string, Check>

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
export const uuid: Check = (v) => typeof v === 'string' && UUID.test(v)
export const text = (max: number, min = 1): Check => (v) => typeof v === 'string' && v.length >= min && v.length <= max && !/[\0\uD800-\uDFFF]/u.test(v) // half an emoji or a zero byte: Postgres would refuse it
export const number = (min: number, max: number): Check => (v) => typeof v === 'number' && v >= min && v <= max
export const integer = (min: number, max: number): Check => (v) => Number.isInteger(v) && number(min, max)(v)
const flag: Check = (v) => typeof v === 'boolean'
export const day: Check = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) 
  // V8 reads 31 February as 3 March, Postgres refuses it
  && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v)
export const listOf = (check: Check, max: number): Check => (v) => Array.isArray(v) && v.length <= max && v.every(check)

/** Where to go after the sign-in: a page of ours, or the start page. Browsers drop tabs and read \\ as /, so let URL do the reading. */
export function localPath(next: string): string {
  try {
    const url = new URL(next, 'http://here.invalid')
    if (next.startsWith('/') && url.origin === 'http://here.invalid' && !url.pathname.startsWith('//')) return url.pathname + url.search
  } catch { /* not an address */ }
  return '/'
}

/** Exactly these fields, each of the right kind. */
export function shape(value: unknown, fields: Shape, what: string, optional = false): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Refusal('bad_request', `${what} must be an object`)
  const given = value as Record<string, unknown>
  for (const key of Object.keys(given)) if (!Object.hasOwn(fields, key)) throw new Refusal('bad_request', `${what}: unknown field ${key}`)
  for (const [key, check] of Object.entries(fields)) {
    if (optional && given[key] === undefined) continue
    if (!check(given[key])) throw new Refusal('bad_request', `${what}: ${key} is missing or not valid`)
  }
  return given
}

const STROKE = /^M ?-?\d+(\.\d+)? -?\d+(\.\d+)?( ?[ML] ?-?\d+(\.\d+)? -?\d+(\.\d+)?)+$/

const PAYLOADS: Record<ActionKind, Shape> = {
  checkin: { lat: number(-90, 90), lng: number(-180, 180), accuracyM: number(0, 1e6), distanceM: number(0, 3e7), insideFence: flag },
  check: { item: text(LIMITS.item), checked: flag },
  photo: { photoId: uuid, sha256: (v) => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v), size: integer(1, MAX_PHOTO_BYTES), label: text(LIMITS.label, 0) },
  signature: { signedBy: text(LIMITS.signedBy), path: (v) => text(LIMITS.path)(v) && (v as string).includes('L') && STROKE.test(v as string) },
  note: { text: text(LIMITS.text) },
  finish: {},
  could_not: { reason: text(LIMITS.reason) },
}

const time = integer(0, 253_402_300_799_999) // to the end of the year 9999: a wrong clock is no reason to refuse work

export function parseAction(value: unknown): ActionRequest {
  const action = shape(value, {
    id: uuid, deviceId: uuid, stopId: uuid, seq: integer(1, 1e6), baseVersion: integer(1, 2 ** 31 - 1),
    kind: (v) => typeof v === 'string' && Object.hasOwn(PAYLOADS, v),
    payload: () => true, phoneTime: time, phoneSentAt: time,
  }, 'action') as ActionRequest
  shape(action.payload, PAYLOADS[action.kind], action.kind)
  return action
}
