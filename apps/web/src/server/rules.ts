import { FINISHING, type ActionKind, type ConflictKind, type StopStatus } from '@field/sync/protocol'

export type StopState = { assigneeId: string | null; status: StopStatus; detailsVersion: number }

/**
 * What a worker's record does to a stop that may have changed while the phone was offline.
 *
 *   the stop has moved to someone else   keep the record, hold it, ask a person
 *   the stop was cancelled               keep the record, hold it, ask a person
 *   it is already finished               keep the second finish, hold it, ask a person
 *   place or checklist changed since     keep the record, hold it, ask a person
 *   only the order or the time changed   apply it, the work is the same work
 *
 * A held record never changes the stop, and no rule throws a record away.
 */
export function decide(stop: StopState, action: { workerId: string; kind: ActionKind; baseVersion: number }):
  { conflict: ConflictKind | null; status: StopStatus } {
  const hold = (conflict: ConflictKind) => ({ conflict, status: stop.status })
  const finishing = FINISHING.includes(action.kind)
  if (stop.assigneeId !== action.workerId) return hold('worked_after_move')
  if (stop.status === 'cancelled') return hold('worked_after_cancel')
  const closed = stop.status === 'done' || stop.status === 'could_not'
  if (closed && finishing) return hold('finished_twice')
  if (action.baseVersion < stop.detailsVersion) return hold('details_changed')
  if (action.kind === 'finish') return { conflict: null, status: 'done' }
  if (action.kind === 'could_not') return { conflict: null, status: 'could_not' }
  return { conflict: null, status: closed ? stop.status : 'in_progress' }
}
