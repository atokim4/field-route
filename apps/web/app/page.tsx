import { redirect } from 'next/navigation'
import { connection } from 'next/server'
import { today } from '../src/server/office.ts'

export default async function Home() {
  await connection() // "today" is asked for each time, not once at build
  redirect(`/day/${today()}`)
}
