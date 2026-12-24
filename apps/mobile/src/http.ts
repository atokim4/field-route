import type { Http } from '@field/sync'
import { fetch } from 'expo/fetch'

const TIMEOUT_MS = 30_000

export function openHttp(baseUrl: () => string): Http {
  return async ({ method, path, token, json, bytes }) => {
    const abort = new AbortController()
    const timer = setTimeout(() => abort.abort(), TIMEOUT_MS)
    try {
      const headers: Record<string, string> = { accept: 'application/json' }
      if (token) headers.authorization = `Bearer ${token}`
      if (json !== undefined) headers['content-type'] = 'application/json'
      if (bytes) headers['content-type'] = 'application/octet-stream'
      const response = await fetch(baseUrl() + path, {
        method, headers, signal: abort.signal, body: bytes ?? (json === undefined ? undefined : JSON.stringify(json)),
      })
      const text = await response.text()
      let body: unknown = null
      try { body = JSON.parse(text) } catch { /* not our server; the engine treats it as unreachable */ }
      const seconds = Number(response.headers.get('retry-after'))
      return { status: response.status, body, retryAfterMs: seconds > 0 ? seconds * 1000 : null }
    } finally {
      clearTimeout(timer)
    }
  }
}
