import { openEngine, type Engine } from '@field/sync'
import * as Crypto from 'expo-crypto'
import * as ImagePicker from 'expo-image-picker'
import * as Network from 'expo-network'
import { useSyncExternalStore } from 'react'
import { Alert, AppState, Platform } from 'react-native'
import { openHttp } from './http'
import { openDb, openFiles } from './ports'
import { leftOver } from './standing'
import { loadAccount, saveAccount } from './vault'

type Account = { server: string; workerId: string; workerName: string; code: string; token: string | null; deviceId?: string }

let account: Account | null = null
let version = 0
let timer: ReturnType<typeof setTimeout> | null = null
const listeners = new Set<() => void>()

const http = openHttp(() => account?.server ?? '')

let engine: Engine // set by start(); no screen is shown before that

export const getAccount = () => account

/** Local date on the phone; the route is asked for by date. */
export function today(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function setAccount(next: Account | null) {
  account = next
  if (next) saveAccount(JSON.stringify(next))
  engine.setSession(next ? { workerId: next.workerId, token: next.token } : null)
}

/** Android may have closed the app while the camera was open. The picture is still there, once. */
async function savePendingPhoto(): Promise<void> {
  if (Platform.OS !== 'android' || !account) return
  try {
    const pending = await ImagePicker.getPendingResultAsync()
    if (!pending || !('assets' in pending)) return
    for (const asset of pending.assets ?? []) await engine.recordCameraPhoto(asset.uri, 'Proof photo')
  } catch (error) {
    Alert.alert('A photo was not saved', error instanceof Error ? error.message : 'Take it again.')
  }
}

function planMidnight() {
  const now = new Date()
  const wait = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1).getTime() - now.getTime()
  setTimeout(() => {
    version += 1
    listeners.forEach((l) => l())
    void sync(true)
    planMidnight()
  }, wait)
}

export async function start(): Promise<void> {
  engine = openEngine({
    db: await openDb(), files: openFiles(), http,
    now: () => Date.now(), uptime: () => performance.now(), random: Math.random, uuid: () => Crypto.randomUUID(),
  })
  engine.subscribe(() => {
    version += 1
    listeners.forEach((l) => l())
  })
  const saved = loadAccount()
  if (saved) {
    const found = JSON.parse(saved) as Account
    // iOS keeps the keychain when the app is deleted. After a new install that sign-in belongs to records that are gone.
    if (!found.deviceId || found.deviceId === engine.deviceId) setAccount(found)
  }
  await engine.removeOrphans()
  await savePendingPhoto()
  Network.addNetworkStateListener((s) => { if (s.isConnected) void sync(true) })
  AppState.addEventListener('change', (s) => { if (s === 'active') void savePendingPhoto().then(() => sync(true)) })
  planMidnight()
  void sync(true)
}

export async function signIn(server: string, code: string, pin: string): Promise<string | null> {
  const base = server.trim().replace(/\/+$/, '')
  try {
    const reply = await openHttp(() => base)({ method: 'POST', path: '/api/v1/login', token: null, json: { code, pin } })
    if (reply.status !== 200) {
      return (reply.body as { message?: string } | null)?.message ?? 'The server refused the sign-in'
    }
    const body = reply.body as { token: string; role: string; worker: { id: string; name: string } }
    if (body.role !== 'worker') {
      return "This code is for the office's web page, not for the phone"
    }
    setAccount({ server: base, code, workerId: body.worker.id, workerName: body.worker.name, token: body.token, deviceId: engine.deviceId })
    void sync(true)
    return null
  } catch {
    return 'No connection to the server'
  }
}

/** One pass: send what waits, then get the route. Plans the next try by itself. */
export async function sync(now = false): Promise<void> {
  if (!account) return
  if (timer) clearTimeout(timer)
  timer = null
  const result = now ? await engine.retryNow() : await engine.flush()
  if (result.signinRequired) return
  if (result.retryInMs !== null) {
    timer = setTimeout(() => void sync(), result.retryInMs)
    return
  }
  await engine.pull(today())
  for (const date of new Set(leftOver(engine, today()).map((s) => s.routeDate))) await engine.pull(date)
}

export function useEngine(): Engine {
  useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, () => version)
  return engine
}
