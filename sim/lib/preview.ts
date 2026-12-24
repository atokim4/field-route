// Serves the browser preview of the phone app and passes /api on to the server, so both share one address.
import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer, request } from 'node:http'
import { createRequire } from 'node:module'
import path from 'node:path'

const dist = path.join(import.meta.dirname, '../../apps/mobile/dist')
const wasm = path.join(path.dirname(createRequire(path.join(dist, '../package.json')).resolve('sql.js')), 'sql-wasm-browser.wasm')
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm', '.ttf': 'font/ttf', '.css': 'text/css', '.json': 'application/json' }

export async function startPreview(port: number, api: () => number) {
  if (!existsSync(path.join(dist, 'index.html'))) throw new Error('Build the preview first: npm run preview -w mobile')
  let online = true
  const server = createServer((req, res) => {
    const { pathname } = new URL(req.url!, 'http://x')
    if (pathname.startsWith('/api/')) {
      if (!online) { req.socket.destroy(); return }
      const on = request({ port: api(), host: '127.0.0.1', path: req.url, method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode!, r.headers); r.pipe(res) })
      on.on('error', () => res.destroy())
      req.pipe(on)
      return
    }
    let decoded: string
    try { decoded = decodeURIComponent(pathname) } catch { res.writeHead(400).end('Bad URL'); return }
    let file = pathname === '/sql-wasm-browser.wasm' ? wasm : path.resolve(dist, `.${decoded}`)
    if (file !== wasm && (!file.startsWith(dist + path.sep) || !existsSync(file) || !statSync(file).isFile())) file = path.join(dist, 'index.html')
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' })
    createReadStream(file).pipe(res)
  })
  await new Promise<void>((r) => server.listen(port, '127.0.0.1', r))
  return { port: (server.address() as { port: number }).port, setOnline(next: boolean) { online = next }, close() { server.closeAllConnections(); server.close() } }
}
