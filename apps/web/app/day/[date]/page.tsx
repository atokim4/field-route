import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { dayPlan, openConflicts, type DayStop } from '../../../src/server/dispatch.ts'
import { longDay, shiftDay, today } from '../../../src/server/office.ts'
import { dispatcherOrSignIn } from '../../../src/server/session.ts'
import { day } from '../../../src/server/validate.ts'
import { KeepFresh } from '../../../src/ui/keep-fresh.tsx'
import { question, STATUS } from '../../../src/ui/labels.ts'
import { Shell } from '../../../src/ui/shell.tsx'
import { Shield } from '../../../src/ui/shield.tsx'

export async function generateMetadata({ params }: PageProps<'/day/[date]'>): Promise<Metadata> {
  const { date } = await params
  return { title: day(date) ? longDay(date) : 'Not found' }
}

function Route({ name, stops, add }: { name: string; stops: DayStop[]; add: string }) {
  const real = stops.filter((s) => s.status !== 'cancelled')
  const closed = real.filter((s) => s.status === 'done' || s.status === 'could_not').length
  return (
    <section className="route" aria-label={name}>
      <div className="route-head">
        <h2>{name}</h2>
        <p>{stops.length === 0 ? 'No stops' : `${closed} of ${real.length} closed`}</p>
        <Link href={add}>Add a stop</Link>
      </div>
      <ol className="road">
        {stops.map((s) => (
          <li key={s.id} className={s.openConflicts > 0 ? 'asks' : s.status}>
            <Shield position={s.position} status={s.status} asks={s.openConflicts > 0} />
            <Link href={`/stops/${s.id}`}>{s.customer}</Link>
            <span>{s.address}</span>
            <span>{s.window || 'Any time'}</span>
            <strong>{s.openConflicts > 0 ? 'Needs a decision' : STATUS[s.status]}</strong>
            {s.photosOnTheWay > 0 ? <span>{s.photosOnTheWay === 1 ? '1 photo is' : `${s.photosOnTheWay} photos are`} still on the phone</span> : null}
          </li>
        ))}
      </ol>
    </section>
  )
}

export default async function Day({ params }: PageProps<'/day/[date]'>) {
  const { date } = await params
  if (!day(date)) notFound()
  const who = await dispatcherOrSignIn(`/day/${date}`)
  const [{ stops, workers }, conflicts] = await Promise.all([dayPlan(date), openConflicts()])
  const unassigned = stops.filter((s) => s.assigneeId === null)
  const add = (worker: string, count: number) => `/stops/new?${new URLSearchParams({ date, worker, position: String(count + 1) })}`
  return (
    <Shell name={who.name}>
      <KeepFresh />
      <div className="page-head">
        <h1>{longDay(date)}</h1>
        <nav aria-label="Day">
          <Link href={`/day/${shiftDay(date, -1)}`}>Day before</Link>
          {date === today() ? null : <Link href={`/day/${today()}`}>Today</Link>}
          <Link href={`/day/${shiftDay(date, 1)}`}>Day after</Link>
        </nav>
        <Link className="button" href={add('', unassigned.length)}>Add a stop</Link>
      </div>
      {conflicts.length > 0 ? (
        <section className="asks-list" aria-labelledby="asks">
          <h2 id="asks">{conflicts.length === 1 ? 'One stop needs your decision' : `${conflicts.length} things need your decision`}</h2>
          <ul>
            {conflicts.map((c) => (
              <li key={c.id}><Link href={`/stops/${c.stopId}`}>{c.customer}</Link>{c.routeDate === date ? '' : `, ${longDay(c.routeDate)}`}. {question(c).what}.</li>
            ))}
          </ul>
        </section>
      ) : null}
      {unassigned.length > 0 ? <Route name="Nobody yet" stops={unassigned} add={add('', unassigned.length)} /> : null}
      {workers.map((w) => {
        const own = stops.filter((s) => s.assigneeId === w.id)
        return <Route key={w.id} name={w.name} stops={own} add={add(w.id, Math.max(0, ...own.map((s) => s.position)))} />
      })}
      {workers.length === 0 ? <p>There are no workers yet. Add people to the database first, the README shows how.</p> : null}
    </Shell>
  )
}
