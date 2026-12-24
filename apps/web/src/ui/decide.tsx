'use client'
import { useState, useTransition } from 'react'
import { decideAction, setCancelledAction, type Problem } from '../server/actions.ts'
import { Trouble } from './trouble.tsx'

export function Decide({ id, accept, keep, worker }: { id: string; accept: string; keep: string; worker: string }) {
  const [busy, start] = useTransition()
  const [problem, setProblem] = useState<Problem | null>(null)
  const [comment, setComment] = useState('')
  const answer = (decision: 'accept_work' | 'keep_plan') => start(async () => { setProblem(await decideAction(id, decision, comment)) })
  return (
    <div className="decide">
      <label>Comment, if you like<input value={comment} maxLength={1000} onChange={(e) => setComment(e.target.value)} /></label>
      <div className="answers">
        <div><button className="button" disabled={busy} onClick={() => answer('accept_work')}>Count {worker}&apos;s work</button><p>{accept}</p></div>
        <div><button className="button quiet" disabled={busy} onClick={() => answer('keep_plan')}>Keep the plan</button><p>{keep}</p></div>
      </div>
      <Trouble problem={problem} />
    </div>
  )
}

export function CancelStop({ id, version, cancelled }: { id: string; version: number; cancelled: boolean }) {
  const [busy, start] = useTransition()
  const [problem, setProblem] = useState<Problem | null>(null)
  return (
    <>
      <button className="button quiet" disabled={busy} onClick={() => start(async () => { setProblem(await setCancelledAction(id, version, !cancelled)) })}>
        {cancelled ? 'Put back on the route' : 'Cancel this stop'}
      </button>
      <Trouble problem={problem} />
    </>
  )
}
