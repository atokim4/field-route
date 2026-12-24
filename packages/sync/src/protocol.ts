// What the phone and the server say to each other. Shared by both sides, no dependencies.

export type StopStatus = 'planned' | 'in_progress' | 'done' | 'could_not' | 'cancelled'

export type ActionKind = 'checkin' | 'check' | 'photo' | 'signature' | 'note' | 'finish' | 'could_not'

export type Payloads = {
  checkin: { lat: number; lng: number; accuracyM: number; distanceM: number; insideFence: boolean }
  check: { item: string; checked: boolean }
  /** The picture itself travels separately, in parts. This record names it and fixes its hash. */
  photo: { photoId: string; sha256: string; size: number; label: string }
  /** Strokes as an SVG path, so the signature is part of the record and can't arrive without it. */
  signature: { signedBy: string; path: string }
  note: { text: string }
  finish: Record<string, never>
  could_not: { reason: string }
}

export type Stop = {
  id: string
  routeDate: string
  position: number
  customer: string
  address: string
  lat: number
  lng: number
  fenceM: number
  window: string
  instructions: string
  checklist: string[]
  status: StopStatus
  /** Goes up by one on every dispatcher edit. The phone sends back the version it was looking at. */
  version: number
  /** Ids of this worker's held records that a dispatcher accepted. Only in the worker's route. */
  accepted?: string[]
}

export type ActionRequest = {
  /** Made on the phone, once. Also the idempotency key. */
  id: string
  deviceId: string
  stopId: string
  /** 1, 2, 3… per stop and phone. The server takes them in this order only. */
  seq: number
  kind: ActionKind
  payload: Payloads[ActionKind]
  /** Version of the stop that was on the screen. */
  baseVersion: number
  /** Phone clock when the worker acted, and when this request left. Neither is trusted for order. */
  phoneTime: number
  phoneSentAt: number
}

/** `held` = stored in full, but a dispatcher has to decide what it does to the stop. */
export type Receipt = {
  actionId: string
  outcome: 'applied' | 'held'
  conflict: ConflictKind | null
  stopStatus: StopStatus
  serverTime: number
}

export type ConflictKind =
  | 'worked_after_move' // the stop now belongs to somebody else
  | 'worked_after_cancel' // the stop was cancelled
  | 'details_changed' // address or checklist changed after the worker last saw it
  | 'finished_twice' // somebody already closed it

export type PhotoProgress = { photoId: string; received: number; complete: boolean }

export type ErrorCode =
  | 'signin_required'
  | 'not_your_stop'
  | 'bad_request'
  | 'key_reused' // same id, different content
  | 'out_of_order' // an earlier action for this stop is missing; `expectedSeq` says which
  | 'wrong_offset' // `received` says where to go on
  | 'hash_mismatch' // the picture arrived damaged and was thrown away; start again
  | 'stale' // dispatcher edited an old version
  | 'cut_off' // the connection broke halfway; nothing is wrong with the record

export type ErrorBody = { error: ErrorCode; message: string; expectedSeq?: number; received?: number }

/** Longest text per field. The phone checks before it says saved: a record the server refuses would block its stop. */
export const LIMITS = { signedBy: 200, path: 200_000, text: 5_000, reason: 1_000, item: 200, label: 200 } as const
export const PART_SIZE = 256 * 1024
export const MAX_PHOTO_BYTES = 15 * 1024 * 1024
export const FINISHING: readonly ActionKind[] = ['finish', 'could_not']
