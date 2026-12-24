import type { Problem } from '../server/actions.ts'

export function Trouble({ problem }: { problem: Problem | null }) {
  if (!problem) return null
  return (
    <p role="alert" className="trouble">
      {problem.message}
      {problem.signIn ? <> <a href="/signin" target="_blank">Sign in again in a new tab</a>, then save here.</> : null}
    </p>
  )
}
