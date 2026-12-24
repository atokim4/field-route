// The bad line between phone and server. It carries real HTTP and breaks it in two ways:
//   lost reply   the server did the work and answered, the phone never hears it
//   cut request  half of the body arrives, then the connection is gone
import http from 'node:http'
import type { Random } from './random.ts'

export type LineFaults = { lostReply: number; cutRequest: number }

export async function startProxy(upstreamPort: number) {
  let faults: LineFaults = { lostReply: 0, cutRequest: 0 }
  let random: Random | null = null
  const counts = { lostReplies: 0, cutRequests: 0 }
  const agent = new http.Agent({ keepAlive: true })

  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('error', () => {})
    req.on('data', (c: Buffer) => chunks.push(c)).on('end', () => {
      const body = Buffer.concat(chunks)
      const writes = req.method !== 'GET' && !req.url!.endsWith('/login') && !req.url!.includes('/dispatch/')
      const cut = writes && body.length > 1 && random!.chance(faults.cutRequest)
      const lose = writes && !cut && random!.chance(faults.lostReply)
      const up = http.request({
        port: upstreamPort, host: '127.0.0.1', method: req.method, path: req.url, agent: cut ? false : agent,
        headers: { ...req.headers, 'content-length': body.length },
      }, (reply) => {
        const parts: Buffer[] = []
        reply.on('error', () => res.destroy())
        reply.on('data', (c: Buffer) => parts.push(c)).on('end', () => {
          if (lose) { counts.lostReplies += 1; res.destroy(); return }
          const headers = { ...reply.headers }
          delete headers['transfer-encoding']
          res.writeHead(reply.statusCode!, headers).end(Buffer.concat(parts))
        })
      })
      up.on('error', () => res.destroy())
      if (cut) {
        counts.cutRequests += 1
        up.write(body.subarray(0, body.length >> 1), () => setTimeout(() => { up.destroy(); res.destroy() }, 2))
      } else up.end(body)
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  return {
    url: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
    counts,
    set(next: LineFaults, r: Random) { faults = next; random = r },
    close() { server.closeAllConnections(); server.close(); agent.destroy() },
  }
}
