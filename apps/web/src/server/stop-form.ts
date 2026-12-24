import { day } from './validate.ts'

export const FORM_FIELDS = ['routeDate', 'position', 'customer', 'address', 'place', 'fenceM', 'window', 'instructions', 'checklist', 'assigneeId'] as const
export type FormField = (typeof FORM_FIELDS)[number]
export type FormValues = Record<FormField, string>
export type FieldErrors = Partial<Record<FormField, string>>

/** Turns what was typed into a stop, or says for each field what is wrong with it. */
export function stopFromForm(v: FormValues): { stop: Record<string, unknown> } | { errors: FieldErrors } {
  const errors: FieldErrors = {}
  const need = (field: FormField, max: number, name: string) => {
    if (!v[field].trim()) errors[field] = `Fill in the ${name}`
    else if (v[field].trim().length > max) errors[field] = `Keep the ${name} under ${max} characters`
  }
  need('customer', 200, 'customer')
  need('address', 300, 'address')
  if (!day(v.routeDate)) errors.routeDate = 'Pick a day'
  const position = Number(v.position)
  if (!Number.isInteger(position) || position < 1 || position > 10_000) errors.position = 'A whole number from 1'
  const fenceM = Number(v.fenceM)
  if (!Number.isInteger(fenceM) || fenceM < 10 || fenceM > 10_000) errors.fenceM = 'Between 10 and 10,000 metres'
  const place = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(v.place)
  const [lat, lng] = [Number(place?.[1]), Number(place?.[2])]
  if (!place || Math.abs(lat) > 90 || Math.abs(lng) > 180) errors.place = 'Two numbers like 53.5561, 9.9921'
  if (v.window.trim().length > 100) errors.window = 'Keep the time under 100 characters'
  if (v.instructions.trim().length > 2_000) errors.instructions = 'Keep the instructions under 2,000 characters'
  const checklist = v.checklist.split('\n').map((x) => x.trim()).filter(Boolean)
  if (checklist.length > 50) errors.checklist = 'At most 50 lines'
  else if (checklist.some((x) => x.length > 200)) errors.checklist = 'Keep each line under 200 characters'
  else if (new Set(checklist).size !== checklist.length) errors.checklist = 'Two lines are the same'
  if (Object.keys(errors).length > 0) return { errors }
  return { stop: {
    routeDate: v.routeDate, position, customer: v.customer.trim(), address: v.address.trim(), lat, lng, fenceM, window: v.window.trim(),
    instructions: v.instructions.trim(), checklist, assigneeId: v.assigneeId || null,
  } }
}
