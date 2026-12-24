import { spawn, type ChildProcess } from 'node:child_process'
import { createRequire } from 'node:module'
import path from 'node:path'

const web = path.join(import.meta.dirname, '../../apps/web')

export const nextCommand = (port: number) => [
  createRequire(path.join(web, 'package.json')).resolve('next/dist/bin/next'), 'start', web, '-p', String(port), '-H', '127.0.0.1']

/** A server process that can be killed the hard way and started again. */
export async function startService(command: (port: number) => string[], port: number, env: Record<string, string>) {
  let child: ChildProcess
  let output = ''
  let restarts = 0

  async function up() {
    child = spawn(process.execPath, command(port), {
      env: { ...process.env, NODE_ENV: 'production', NODE_NO_WARNINGS: '1', NEXT_TELEMETRY_DISABLED: '1', ...env }, stdio: ['ignore', 'pipe', 'pipe'],
    })
    const keep = (c: Buffer) => { output = (output + c).slice(-20_000) }
    child.stdout!.on('data', keep)
    child.stderr!.on('data', keep)
    for (let i = 0; i < 600; i += 1) {
      if (child.exitCode !== null) throw new Error(`server stopped at start:\n${output}`)
      // 401 means the server is up and can reach its database.
      const status = await fetch(`http://127.0.0.1:${port}/api/v1/route?date=2027-01-01`).then((r) => r.status, () => 0)
      if (status === 401) return
      await new Promise((r) => setTimeout(r, 25))
    }
    throw new Error(`server did not start:\n${output}`)
  }
  async function down() {
    if (child.exitCode !== null || child.signalCode !== null) return
    const gone = new Promise((r) => child.once('exit', r))
    child.kill('SIGKILL')
    await gone
  }
  await up()
  return { port, down, up, output: () => output, restarts: () => restarts, async restart(pauseMs: number) {
    await down()
    await new Promise((r) => setTimeout(r, pauseMs))
    await up()
    restarts += 1
  } }
}
