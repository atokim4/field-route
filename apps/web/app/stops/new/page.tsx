import type { Metadata } from 'next'
import { stopDetail, workers } from '../../../src/server/dispatch.ts'
import { today } from '../../../src/server/office.ts'
import { dispatcherOrSignIn } from '../../../src/server/session.ts'
import { valuesOf } from '../../../src/server/stop-values.ts'
import { day, uuid } from '../../../src/server/validate.ts'
import { Shell } from '../../../src/ui/shell.tsx'
import { StopForm } from '../../../src/ui/stop-form.tsx'

export const metadata: Metadata = { title: 'New stop' }

export default async function NewStop({ searchParams }: PageProps<'/stops/new'>) {
  const asked = await searchParams
  const one = (name: string) => (typeof asked[name] === 'string' ? asked[name] : '')
  const who = await dispatcherOrSignIn(`/stops/new?${new URLSearchParams(Object.entries(asked).flatMap(([k, v]) => (typeof v === 'string' ? [[k, v]] : [])))}`)
  const date = day(one('date')) ? one('date') : today()
  const again = uuid(one('again')) ? (await stopDetail(one('again')).catch(() => null))?.stop : null // plan a closed stop once more
  const values = again
    ? { ...valuesOf(again), routeDate: date, position: '' }
    : { routeDate: date, position: one('position') || '1', customer: '', address: '', place: '', fenceM: '120', window: '', instructions: '', checklist: '', assigneeId: one('worker') }
  return (
    <Shell name={who.name}>
      <div className="page-head"><h1>{again ? `Plan ${again.customer} again` : 'New stop'}</h1></div>
      <StopForm editing={null} values={values} workers={await workers()} back={again ? `/stops/${again.id}` : `/day/${date}`} />
    </Shell>
  )
}
