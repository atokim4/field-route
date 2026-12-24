'use client'
import { useState, useTransition } from 'react'
import { signInAction, type Problem } from '../server/actions.ts'
import { Trouble } from './trouble.tsx'

export function SignInForm({ next }: { next: string }) {
  const [busy, start] = useTransition()
  const [problem, setProblem] = useState<Problem | null>(null)
  return (
    <form method="post" onSubmit={(e) => {
      e.preventDefault()
      const form = new FormData(e.currentTarget)
      start(async () => { setProblem(await signInAction(form)) })
    }}>
      <input type="hidden" name="next" value={next} />
      <div className="field"><label htmlFor="code">Code</label><input id="code" name="code" autoComplete="username" autoCapitalize="characters" autoFocus /></div>
      <div className="field"><label htmlFor="pin">PIN</label><input id="pin" name="pin" type="password" autoComplete="current-password" /></div>
      <button className="button" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      <Trouble problem={problem} />
    </form>
  )
}
