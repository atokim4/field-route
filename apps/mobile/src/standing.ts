import type { Engine, LocalAction, LocalStop } from '@field/sync'

export type Standing = { label: string; tone: 'open' | 'started' | 'done' | 'not_done' | 'gone' | 'asked' }

/** Where a stop stands for the worker. What this phone recorded wins over what the server last told us. */
export function standing(stop: LocalStop, all: LocalAction[]): Standing {
  const actions = all.filter((a) => !a.setAside)
  const closing = actions.find((a) => a.kind === 'finish' || a.kind === 'could_not')
  const open = stop.status === 'planned' || stop.status === 'in_progress'
  // Held, and nothing has changed since: the office still has to look at it.
  if (closing?.receipt?.outcome === 'held' && (stop.movedAway || open)) return { label: 'Sent. The office decides if it counts', tone: 'asked' }
  if (stop.movedAway) return { label: 'Moved to someone else', tone: 'gone' }
  if (stop.status === 'cancelled') return { label: 'Cancelled by the office', tone: 'gone' }
  if (closing?.kind === 'could_not' || (!closing && stop.status === 'could_not')) return { label: 'Could not complete', tone: 'not_done' }
  if (closing || stop.status === 'done') return { label: 'Finished', tone: 'done' }
  if (actions.length > 0) return { label: 'Started', tone: 'started' }
  return { label: stop.window || 'Any time today', tone: 'open' }
}

/** The office does not have all of it yet. A photo counts once, however much of it is still to go. */
export const unsent = (a: LocalAction): boolean => a.state !== 'sent' || (a.photo !== null && a.photo.state !== 'sent')

/** Stops of earlier days that are not finished, or not sent completely. Midnight, or the new day's route, must not hide them. */
export function leftOver(engine: Pick<Engine, 'routeDates' | 'stops' | 'actions'>, today: string): LocalStop[] {
  return engine.routeDates().filter((d) => d < today).flatMap((d) => engine.stops(d)).filter((stop) => {
    const mine = engine.actions(stop.id)
    return ['open', 'started', 'asked'].includes(standing(stop, mine).tone) || mine.some(unsent)
  })
}
