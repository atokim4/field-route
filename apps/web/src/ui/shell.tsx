import Link from 'next/link'
import type { ReactNode } from 'react'
import { signOutAction } from '../server/actions.ts'

export function Shell({ name, children }: { name: string; children: ReactNode }) {
  return (
    <>
      <header className="bar">
        <Link href="/" className="brand">Field Route</Link>
        <span className="who">{name}</span>
        <form action={signOutAction}><button className="plain">Sign out</button></form>
      </header>
      <main>{children}</main>
    </>
  )
}
