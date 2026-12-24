import { signIn, requirePerson } from './auth.ts'
import { createStop, dayPlan, editStop, photoBytes, resolveConflict, stopDetail } from './dispatch.ts'
import { Refusal } from './errors.ts'
import { day, parseAction, shape, text, uuid } from './validate.ts'
import { photoProgress, routeFor, takeAction, takePart } from './work.ts'

const MAX_JSON = 512 * 1024
const MAX_PART = 1024 * 1024

async function readBody(request: Request, limit: number): Promise<Buffer> {
  const tooBig = () => new Refusal('bad_request', 'The request is too large')
  const declared = request.headers.get('content-length')
  if (Number(declared) > limit) throw tooBig()
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of request.body ?? []) {
    size += chunk.length
    if (size > limit) throw tooBig()
    chunks.push(chunk)
  }
  // A cut upload must not pass as a short one.
  if (declared !== null && Number(declared) !== size) throw new Refusal('cut_off', 'The request was cut off')
  return Buffer.concat(chunks)
}

async function readJson(request: Request): Promise<unknown> {
  const body = await readBody(request, MAX_JSON)
  try {
    return JSON.parse(body.toString('utf8'))
  } catch {
    throw new Refusal('bad_request', 'The request is not valid JSON')
  }
}

const token = (request: Request) => /^Bearer (\S+)$/.exec(request.headers.get('authorization') ?? '')?.[1] ?? null

function valid(check: (v: unknown) => boolean, value: unknown, what: string): string {
  if (!check(value)) throw new Refusal('bad_request', `${what} is missing or not valid`)
  return value as string
}

async function route(request: Request): Promise<unknown> {
  const url = new URL(request.url)
  const [area = '', id = '', sub = '', ...rest] = url.pathname.replace(/^\/api\/v1\//, '').split('/')
  if (rest.length > 0) return null
  const at = `${request.method} ${area}`

  if (at === 'POST login' && !id) {
    const { code, pin } = shape(await readJson(request), { code: text(50), pin: text(200) }, 'sign-in') as { code: string; pin: string }
    return signIn(code, pin)
  }

  if (area === 'dispatch') {
    const dispatcher = await requirePerson(token(request), 'dispatcher')
    switch (`${request.method} ${id}${sub ? '/:id' : ''}`) {
      case 'GET day': return dayPlan(valid(day, url.searchParams.get('date'), 'date'))
      case 'POST stops': return createStop(await readJson(request))
      case 'GET stops/:id': return stopDetail(valid(uuid, sub, 'stop'))
      case 'POST stops/:id': return editStop(dispatcher, valid(uuid, sub, 'stop'), await readJson(request))
      case 'POST conflicts/:id': return resolveConflict(dispatcher, valid(uuid, sub, 'conflict'), await readJson(request))
      case 'GET photos/:id': {
        const bytes = await photoBytes(valid(uuid, sub, 'photo'))
        if (!bytes) throw new Refusal('bad_request', 'This photo has not arrived yet')
        return new Response(new Uint8Array(bytes), { headers: {
          'content-type': 'image/jpeg', 'cache-control': 'private, max-age=86400',
          'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'",
        } })
      }
    }
    return null
  }

  if (!['route', 'actions', 'photos'].includes(area) || sub) return null
  const worker = await requirePerson(token(request), 'worker')
  switch (`${at}${id ? '/:id' : ''}`) {
    case 'GET route': return { stops: await routeFor(worker, valid(day, url.searchParams.get('date'), 'date')) }
    case 'POST actions': return takeAction(worker, parseAction(await readJson(request)))
    case 'GET photos/:id': return photoProgress(worker, valid(uuid, id, 'photo'))
    case 'PUT photos/:id': {
      const offset = valid((v) => typeof v === 'string' && /^\d{1,9}$/.test(v), url.searchParams.get('offset'), 'offset')
      return takePart(worker, valid(uuid, id, 'photo'), Number(offset), await readBody(request, MAX_PART))
    }
  }
  return null
}

export async function handle(request: Request): Promise<Response> {
  try {
    const result = await route(request)
    if (result instanceof Response) return result
    if (result === null) return Response.json({ error: 'bad_request', message: 'There is nothing at this address' }, { status: 404 })
    return Response.json(result, { headers: { 'cache-control': 'no-store' } })
  } catch (error) {
    if (error instanceof Refusal) return Response.json(error.body, { status: error.status })
    console.error(`${request.method} ${new URL(request.url).pathname} failed:`, error)
    // 503, not 4xx: the phone must keep the record and try again.
    return Response.json({ error: 'unavailable', message: 'The server could not do this right now' }, { status: 503, headers: { 'retry-after': '2' } })
  }
}
