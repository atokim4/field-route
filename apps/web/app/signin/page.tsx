import type { Metadata } from 'next'
import { SignInForm } from '../../src/ui/signin-form.tsx'

export const metadata: Metadata = { title: 'Sign in' }

export default async function SignIn({ searchParams }: PageProps<'/signin'>) {
  const { next } = await searchParams
  return (
    <main className="signin">
      <h1>Field Route</h1>
      <p>Routes and proof of work, for the office</p>
      <SignInForm next={typeof next === 'string' ? next : '/'} />
    </main>
  )
}
