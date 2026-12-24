import type { Metadata } from 'next'
import Link from 'next/link'
import type { Change, SeenAction } from '../../../src/server/dispatch.ts'
import { workers } from '../../../src/server/dispatch.ts'
import { clock, dateAndClock, longDay } from '../../../src/server/office.ts'
import { dispatcherOrSignIn } from '../../../src/server/session.ts'
import { stopOr404 } from '../../../src/server/stop-or-404.ts'
import { CancelStop, Decide } from '../../../src/ui/decide.tsx'
import { KeepFresh } from '../../../src/ui/keep-fresh.tsx'
import { question, STATUS } from '../../../src/ui/labels.ts'
import { Proof } from '../../../src/ui/proof.tsx'
import { Shell } from '../../../src/ui/shell.tsx'
import { Shield } from '../../../src/ui/shield.tsx'

export const metadata: Metadata = { title: 'Stop' }

function describe(a: SeenAction): string {
  switch (a.kind) {
    case 'checkin': return `Checked in, ${a.payload.distanceM} m from the stop`
    case 'check': return `${a.payload.checked ? 'Ticked' : 'Unticked'}: ${a.payload.item}`
    case 'photo': return a.photoComplete ? 'Took a photo' : 'Took a photo, not here yet'
    case 'signature': return `Signature of ${a.payload.signedBy}`
    case 'note': return `Note: ${a.payload.text}`
    case 'finish': return 'Finished the stop'
    case 'could_not': return `Could not complete: ${a.payload.reason}`
  }
}

const FIELD: Record<string, string> = {
  routeDate: 'day', position: 'place in the route', customer: 'customer', address: 'address', lat: 'position', lng: 'position', fenceM: 'check-in circle',
  window: 'time', instructions: 'instructions', checklist: 'checklist', assigneeId: 'worker', status: 'status',
}
function describeChange({ change }: Change, names: Map<string, string>): string {
  const show = (key: string, value: unknown) => key === 'assigneeId' ? (names.get(String(value)) ?? 'nobody') : key === 'status' ? STATUS[value as keyof typeof STATUS].toLowerCase() : String(value)
  const parts = Object.entries(change).flatMap(([key, v]) => {
    if (typeof v === 'string' || key === 'lng') return []
    const short = ['routeDate', 'position', 'address', 'window', 'assigneeId', 'status', 'customer', 'fenceM'].includes(key)
    return [short ? `${FIELD[key]} from ${show(key, v.from) || 'empty'} to ${show(key, v.to) || 'empty'}` : FIELD[key]!]
  })
  return [...new Set(parts)].join(', ')
}

const minutes = (seconds: number) => {
  const m = Math.round(Math.abs(seconds) / 60)
  const text = m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`
  return `${text} ${seconds > 0 ? 'fast' : 'slow'}`
}

export default async function StopPage({ params }: PageProps<'/stops/[id]'>) {
  const { id } = await params
  const who = await dispatcherOrSignIn(`/stops/${id}`)
  const [{ stop, actions, conflicts, changes }, people] = await Promise.all([stopOr404(id), workers()])
  const names = new Map(people.map((p) => [p.id, p.name]))
  const open = conflicts.filter((c) => !c.resolvedAt)
  const decided = conflicts.filter((c) => c.resolvedAt)
  const accepted = new Set(decided.filter((c) => c.decision === 'accept_work').map((c) => c.id))
  const undecided = new Set(open.map((c) => c.id))
  // What counts for this stop. The rest is shown with the question it belongs to.
  const counted = actions.filter((a) => a.conflictId === null || accepted.has(a.conflictId))
  const ticked = new Map(counted.flatMap((a) => (a.kind === 'check' ? [[a.payload.item, a.payload.checked] as const] : [])))
  const closing = counted.findLast((a) => a.kind === 'finish' || a.kind === 'could_not')
  const isClosed = stop.status === 'done' || stop.status === 'could_not'

  return (
    <Shell name={who.name}>
      <KeepFresh />
      <p className="up"><Link href={`/day/${stop.routeDate}`}>{longDay(stop.routeDate)}</Link></p>
      <div className="page-head">
        <Shield position={stop.position} status={stop.status} asks={open.length > 0} />
        <h1>{stop.customer}</h1>
        <p className={`status ${stop.status}`}>{STATUS[stop.status]}{closing ? ` by ${closing.workerName}, ${clock(closing.estimatedTime)}` : ''}</p>
      </div>

      {open.map((c) => {
        const own = actions.filter((a) => a.conflictId === c.id)
        const q = question({ ...c, assigneeName: stop.assigneeName, closed: isClosed, closing: own.some((a) => a.kind === 'finish' || a.kind === 'could_not') })
        return (
          <section key={c.id} className="conflict" aria-label="Needs a decision">
            <h2>{q.what}</h2>
            <p>{own.length === 1 ? 'One record is' : `${own.length} records are`} kept here and did not change the stop. They stay either way.</p>
            <Proof stop={stop} actions={own} />
            <Decide id={c.id} accept={q.accept} keep={q.keep} worker={c.workerName} />
          </section>
        )
      })}

      <div className="stop-page">
        <div>
          <section>
            <h2>Proof</h2>
            {counted.length === 0 ? <p>{open.length > 0 ? 'Nothing counts yet. What is above waits for your decision.' : stop.status === 'cancelled' ? 'This stop is cancelled.' : 'Nothing has arrived yet. A worker without a network sends it later.'}</p> : <Proof stop={stop} actions={counted} />}
          </section>
          <section>
            <h2>What happened, in order</h2>
            {actions.length === 0 ? <p>No records yet.</p> : (
              <table>
                <thead><tr><th>Worker&apos;s time</th><th>Record</th><th>Arrived</th></tr></thead>
                <tbody>
                  {actions.map((a) => (
                    <tr key={a.id}>
                      <td>{clock(a.estimatedTime)}{Math.abs(a.phoneClockOffS) > 60 ? <small>phone said {clock(a.phoneTime)}, it is {minutes(a.phoneClockOffS)}</small> : null}</td>
                      <td>{describe(a)}<small>{a.workerName}{a.conflictId === null || accepted.has(a.conflictId) ? '' : undecided.has(a.conflictId) ? ', not decided yet' : ', not counted'}</small></td>
                      <td>{dateAndClock(a.serverTime)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
          {changes.length + decided.length > 0 ? (
            <section>
              <h2>What the office did</h2>
              <ul className="changes">
                {decided.map((c) => <li key={c.id}>{c.resolvedBy} {c.decision === 'accept_work' ? `counted ${c.workerName}'s work` : `kept the plan against ${c.workerName}'s work`}{c.comment ? `: ${c.comment}` : ''}<small>{dateAndClock(c.resolvedAt!)}</small></li>)}
                {changes.filter((c) => !('conflict' in c.change)).map((c) => <li key={c.version}>{c.changedBy} changed {describeChange(c, names)}<small>{dateAndClock(c.changedAt)}</small></li>)}
              </ul>
            </section>
          ) : null}
        </div>
        <aside>
          <h2>Plan</h2>
          <dl>
            <dt>Worker</dt><dd>{stop.assigneeName ?? 'Nobody yet'}</dd>
            <dt>Address</dt><dd>{stop.address}<br /><a href={`https://www.openstreetmap.org/?mlat=${stop.lat}&mlon=${stop.lng}#map=17/${stop.lat}/${stop.lng}`} target="_blank" rel="noreferrer">Show on a map</a></dd>
            <dt>Time</dt><dd>{stop.window || 'Any time'}</dd>
            {stop.instructions ? <><dt>To know</dt><dd>{stop.instructions}</dd></> : null}
            {stop.checklist.length > 0 ? <><dt>Checklist</dt><dd><ul className="ticks">{stop.checklist.map((item) => <li key={item} className={ticked.get(item) ? 'on' : ''}>{item}<span className="sr">{ticked.get(item) ? ', done' : ', open'}</span></li>)}</ul></dd></> : null}
          </dl>
          <div className="does">
            {isClosed ? <Link className="button quiet" href={`/stops/new?again=${stop.id}`}>Plan it again</Link> : (
              <>
                <Link className="button" href={`/stops/${stop.id}/edit`}>Change or move</Link>
                <CancelStop id={stop.id} version={stop.version} cancelled={stop.status === 'cancelled'} />
              </>
            )}
          </div>
        </aside>
      </div>
    </Shell>
  )
}
