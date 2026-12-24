import type { ErrorBody, ErrorCode } from '@field/sync/protocol'

const STATUS: Record<ErrorCode, number> = {
  signin_required: 401, not_your_stop: 403, bad_request: 400, key_reused: 422,
  out_of_order: 409, wrong_offset: 409, hash_mismatch: 422, stale: 409, cut_off: 408,
}

/** An answer the client is meant to understand, as opposed to a bug. */
export class Refusal extends Error {
  readonly status: number
  readonly body: ErrorBody
  constructor(error: ErrorCode, message: string, extra: Partial<ErrorBody> = {}) {
    super(message)
    this.status = STATUS[error]
    this.body = { error, message, ...extra }
  }
}
