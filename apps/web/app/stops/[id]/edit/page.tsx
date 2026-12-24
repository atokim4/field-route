import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { workers } from '../../../../src/server/dispatch.ts'
import { dispatcherOrSignIn } from '../../../../src/server/session.ts'
import { stopOr404 } from '../../../../src/server/stop-or-404.ts'
import { valuesOf } from '../../../../src/server/stop-values.ts'
import { Shell } from '../../../../src/ui/shell.tsx'
import { StopForm } from '../../../../src/ui/stop-form.tsx'

export const metadata: Metadata = { title: 'Change a stop' }

export default async function EditStop({ params }: PageProps<'/stops/[id]/edit'>) {
  const { id } = await params
  const who = await dispatcherOrSignIn(`/stops/${id}/edit`)
  const { stop } = await stopOr404(id)
  if (stop.status === 'done' || stop.status === 'could_not') redirect(`/stops/${id}`)
  const warning = stop.status === 'in_progress'
    ? `${stop.assigneeName ?? 'A worker'} has started this stop. If you change the address, the position, the checklist or the worker, what they still record before their phone knows waits for your decision.`
    : undefined
  return (
    <Shell name={who.name}>
      <div className="page-head"><h1>Change {stop.customer}</h1></div>
      <StopForm editing={{ id, version: stop.version }} values={valuesOf(stop)} workers={await workers()} back={`/stops/${id}`} {...(warning ? { warning } : {})} />
    </Shell>
  )
}
