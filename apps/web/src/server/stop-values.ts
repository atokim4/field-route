import type { StopDetail } from './dispatch.ts'
import type { FormValues } from './stop-form.ts'

/** A stop as the form shows it. Saving it unchanged must change nothing. */
export const valuesOf = (s: StopDetail['stop']): FormValues => ({
  routeDate: s.routeDate, position: String(s.position), customer: s.customer, address: s.address, place: `${s.lat}, ${s.lng}`, fenceM: String(s.fenceM),
  window: s.window, instructions: s.instructions, checklist: s.checklist.join('\n'), assigneeId: s.assigneeId ?? '',
})
