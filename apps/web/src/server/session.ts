// The dispatcher's sign-in on the web pages: the same sessions as the phone, carried in a cookie no script can read.
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { cache } from 'react'
import { requirePerson, type Person } from './auth.ts'
import { Refusal } from './errors.ts'

const NAME = 'field_route_office'

export const readToken = async () => (await cookies()).get(NAME)?.value ?? null

export async function keepToken(token: string, expires: Date) {
  (await cookies()).set(NAME, token, { httpOnly: true, sameSite: 'lax', secure: process.env.INSECURE_COOKIE !== '1', path: '/', expires })
}
export async function dropToken() {
  (await cookies()).delete(NAME)
}

export const dispatcher = async (): Promise<Person> => requirePerson(await readToken(), 'dispatcher')

/** For pages: whoever is not signed in goes to the sign-in page and comes back to `from`. */
export const dispatcherOrSignIn = cache(async (from: string): Promise<Person> => {
  try {
    return await dispatcher()
  } catch (error) {
    if (error instanceof Refusal) redirect(`/signin?next=${encodeURIComponent(from)}`)
    throw error
  }
})
