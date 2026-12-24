'use server'
// What the dispatcher's pages can do. Each one checks the sign-in itself: these are public addresses like any other.
import { refresh } from 'next/cache'
import { redirect } from 'next/navigation'
import { signIn, signOut } from './auth.ts'
import { createStop, editStop, resolveConflict } from './dispatch.ts'
import { Refusal } from './errors.ts'
import { dispatcher, dropToken, keepToken, readToken } from './session.ts'
import { FORM_FIELDS, stopFromForm, type FieldErrors, type FormValues } from './stop-form.ts'
import { integer, localPath, uuid } from './validate.ts'

export type Problem = { message: string; stale?: boolean; signIn?: boolean; errors?: FieldErrors }

/** A refusal is an answer for the person at the screen. Anything else is a bug and goes to the log. */
async function answer(work: () => Promise<void>): Promise<Problem | null> {
  try {
    await work()
    return null
  } catch (error) {
    if (!(error instanceof Refusal)) throw error
    if (error.body.error === 'signin_required') return { message: 'Your sign-in has run out. What you typed is still here.', signIn: true }
    return { message: error.message, stale: error.body.error === 'stale' }
  }
}

const text = (form: FormData, name: string) => { const v = form.get(name); return typeof v === 'string' ? v : '' }

export async function signInAction(form: FormData): Promise<Problem | null> {
  const [code, pin, next] = [text(form, 'code').trim().slice(0, 50), text(form, 'pin').slice(0, 200), text(form, 'next')]
  if (!code || !pin) return { message: 'Fill in the code and the PIN' }
  let session
  try {
    session = await signIn(code, pin)
  } catch (error) {
    if (error instanceof Refusal) return { message: error.message }
    throw error
  }
  if (session.role !== 'dispatcher') {
    await signOut(session.token)
    return { message: 'This code is for the phone app' }
  }
  await keepToken(session.token, session.expiresAt)
  redirect(localPath(next))
}

export async function signOutAction() {
  const token = await readToken()
  if (token) await signOut(token)
  await dropToken()
  redirect('/signin')
}

/** `editing` is the stop and the version the form was opened with, or null for a new stop. */
export async function saveStopAction(editing: { id: string; version: number } | null, form: FormData): Promise<Problem | null> {
  const parsed = stopFromForm(Object.fromEntries(FORM_FIELDS.map((f) => [f, text(form, f).replaceAll('\r', '')])) as FormValues)
  if ('errors' in parsed) return { message: 'Some fields need another look', errors: parsed.errors }
  let id = ''
  const problem = await answer(async () => {
    const who = await dispatcher()
    if (editing === null) id = (await createStop(parsed.stop)).id
    else {
      if (!uuid(editing.id) || !integer(1, 2 ** 31 - 1)(editing.version)) throw new Refusal('bad_request', 'There is no such stop')
      id = (await editStop(who, editing.id, { version: editing.version, ...parsed.stop })).id
    }
  })
  if (problem) return problem
  redirect(`/stops/${id}`)
}

export async function setCancelledAction(id: string, version: number, cancelled: boolean): Promise<Problem | null> {
  if (!uuid(id) || !integer(1, 2 ** 31 - 1)(version)) return { message: 'There is no such stop' }
  const problem = await answer(async () => { await editStop(await dispatcher(), id, { version, status: cancelled ? 'cancelled' : 'planned' }) })
  refresh()
  return problem
}

export async function decideAction(conflictId: string, decision: 'accept_work' | 'keep_plan', comment: string): Promise<Problem | null> {
  if (!uuid(conflictId)) return { message: 'There is no such conflict' }
  const problem = await answer(async () => { await resolveConflict(await dispatcher(), conflictId, { decision, comment }) })
  refresh()
  return problem
}
