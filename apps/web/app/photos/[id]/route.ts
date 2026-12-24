import { photoBytes } from '../../../src/server/dispatch.ts'
import { Refusal } from '../../../src/server/errors.ts'
import { dispatcher } from '../../../src/server/session.ts'
import { uuid } from '../../../src/server/validate.ts'

/** The same pictures as the API gives, for a browser that signs in with a cookie. */
export async function GET(_: Request, { params }: RouteContext<'/photos/[id]'>) {
  try {
    await dispatcher()
  } catch (error) {
    if (error instanceof Refusal) return new Response('Sign in again', { status: 401 })
    throw error
  }
  const { id } = await params
  const bytes = uuid(id) ? await photoBytes(id) : null
  if (!bytes) return new Response('This photo has not arrived', { status: 404 })
  return new Response(new Uint8Array(bytes), { headers: {
    'content-type': 'image/jpeg', 'cache-control': 'private, max-age=86400',
    'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'",
  } })
}
