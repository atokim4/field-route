// The few things the engine needs from the outside. The app passes Expo modules,
// the fault runs pass Node modules. The engine itself is the same code in both.

export type SqlValue = string | number | null
export type Row = Record<string, SqlValue>

/** Synchronous on purpose: nothing else can slip a statement into an open transaction. */
export type Db = {
  exec(sql: string): void
  run(sql: string, params?: SqlValue[]): void
  all(sql: string, params?: SqlValue[]): Row[]
  transaction(work: () => void): void
}

export type Files = {
  /** Copy into the app's own folder. Resolves only when the copy is complete and hashed. */
  keep(sourceUri: string, name: string): Promise<{ size: number; sha256: string }>
  read(name: string, offset: number, length: number): Promise<Uint8Array<ArrayBuffer>>
  list(): Promise<string[]>
  remove(name: string): Promise<void>
}

export type HttpReply = { status: number; body: unknown; retryAfterMs: number | null }

export type Http = (request: {
  method: 'GET' | 'POST' | 'PUT'
  path: string
  token: string | null
  json?: unknown
  bytes?: Uint8Array<ArrayBuffer>
}) => Promise<HttpReply>

export type Ports = {
  db: Db
  files: Files
  http: Http
  now: () => number
  /** Milliseconds that only go up, whatever happens to the phone's clock. Used for retry timing. */
  uptime: () => number
  random: () => number
  uuid: () => string
  /** Named places where the fault runs may kill the process. Unset in the app. */
  step?: (name: string) => void
}
