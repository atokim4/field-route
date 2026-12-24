import type { StopStatus } from '@field/sync/protocol'

/** The number of a stop on its route, drawn like the shield of a road. */
export function Shield({ position, status, asks }: { position: number; status: StopStatus; asks?: boolean }) {
  const mark = asks ? null : status === 'done' ? 'M5 12.5l4.5 4.5L19 7.5' : status === 'could_not' ? 'M6.5 6.5l11 11M17.5 6.5l-11 11' : null
  return (
    <span className={`shield ${asks ? 'asks' : status}`} aria-hidden="true">
      {mark ? <svg viewBox="0 0 24 24" width="20" height="20"><path d={mark} fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /></svg> : position}
    </span>
  )
}
