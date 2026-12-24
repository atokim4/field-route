'use client'
import Link from 'next/link'
import { useState, useTransition, type InputHTMLAttributes, type ReactNode } from 'react'
import { saveStopAction, type Problem } from '../server/actions.ts'
import type { FormField, FormValues } from '../server/stop-form.ts'
import { Trouble } from './trouble.tsx'

type Props = { editing: { id: string; version: number } | null; values: FormValues; workers: { id: string; name: string }[]; back: string; warning?: string }

export function StopForm({ editing, values, workers, back, warning }: Props) {
  const [busy, start] = useTransition()
  const [problem, setProblem] = useState<Problem | null>(null)
  // The version that was on the screen when typing began. A newer one must not slip in under the form.
  const [opened] = useState(editing)
  const wrong = problem?.errors ?? {}

  const field = (name: FormField, label: string, control: (extra: { id: string; name: string; 'aria-invalid'?: true; 'aria-describedby'?: string }) => ReactNode, hint?: string) => (
    <div className={`field ${name}`}>
      <label htmlFor={name}>{label}</label>
      {control({ id: name, name, ...(wrong[name] ? { 'aria-invalid': true as const } : {}), ...(wrong[name] || hint ? { 'aria-describedby': `${name}-hint` } : {}) })}
      {wrong[name] || hint ? <p id={`${name}-hint`} className={wrong[name] ? 'wrong' : 'hint'}>{wrong[name] ?? hint}</p> : null}
    </div>
  )
  const line = (name: FormField, label: string, more: InputHTMLAttributes<HTMLInputElement> = {}, hint?: string) =>
    field(name, label, (extra) => <input {...extra} {...more} defaultValue={values[name]} />, hint)

  return (
    // onSubmit, not action: React empties a form after its action, also when the answer is "try again".
    <form className="stop-form" noValidate onSubmit={(e) => {
      e.preventDefault()
      const form = new FormData(e.currentTarget)
      start(async () => { setProblem(await saveStopAction(opened, form)) })
    }}>
      {warning ? <p className="warning">{warning}</p> : null}
      {line('customer', 'Customer', { autoFocus: !editing })}
      {line('address', 'Address')}
      {line('place', 'Position', { inputMode: 'text' }, 'Latitude and longitude, as a map site copies them')}
      {line('fenceM', 'Check-in circle, metres', { inputMode: 'numeric' })}
      {line('routeDate', 'Day', { type: 'date' })}
      {field('assigneeId', 'Worker', (extra) => (
        <select {...extra} defaultValue={values.assigneeId}>
          <option value="">Nobody yet</option>
          {workers.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
        </select>
      ))}
      {line('position', 'Place in the route', { inputMode: 'numeric' })}
      {line('window', 'Time', { placeholder: '9:00 to 11:00' })}
      {field('instructions', 'What the worker should know', (extra) => <textarea {...extra} rows={3} defaultValue={values.instructions} />)}
      {field('checklist', 'Checklist', (extra) => <textarea {...extra} rows={5} defaultValue={values.checklist} />, 'One line for each thing to tick')}
      <div className="save">
        <button className="button" disabled={busy}>{busy ? 'Saving…' : editing ? 'Save the change' : 'Add the stop'}</button>
        <Link href={back} className="button quiet">Back</Link>
        <Trouble problem={problem} />
        {problem?.stale && editing ? <a href={`/stops/${editing.id}`}>See the stop as it is now</a> : null}
      </div>
    </form>
  )
}
