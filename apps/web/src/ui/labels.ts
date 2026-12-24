import type { ConflictKind, StopStatus } from '@field/sync/protocol'

export const STATUS: Record<StopStatus, string> = {
  planned: 'Planned', in_progress: 'Started', done: 'Finished', could_not: 'Could not complete', cancelled: 'Cancelled',
}

type Asked = { kind: ConflictKind; workerName: string; assigneeName: string | null; closing: boolean; closed?: boolean }

/** What happened, in one sentence, and what each answer does. */
export function question(asked: Asked): { what: string; accept: string; keep: string } {
  const q = open(asked)
  // Meanwhile somebody closed the stop in the normal way.
  if (!asked.closed || asked.kind === 'finished_twice') return q
  return { ...q, accept: asked.closing ? q.accept : 'The stop stays closed, and this work counts as well.', keep: 'The stop stays closed as it is.' }
}

function open({ kind, workerName, assigneeName, closing }: Asked) {
  const did = closing ? 'closed it' : 'worked on it'
  const owner = assigneeName ?? 'nobody'
  const result = closing ? 'The stop is closed the way they recorded it.' : 'The stop counts as started.'
  switch (kind) {
    case 'worked_after_move': return {
      what: `${workerName} ${did} without knowing that the office had given it to ${owner}`,
      accept: `${result}${closing && assigneeName ? ` ${assigneeName} no longer has to go.` : ''}`,
      keep: assigneeName ? `${assigneeName} still has the stop.` : 'The stop stays open with nobody on it.',
    }
    case 'worked_after_cancel': return {
      what: `${workerName} ${did} without knowing that the office had cancelled it`, accept: result, keep: 'The stop stays cancelled.',
    }
    case 'details_changed': return {
      what: `${workerName} ${did} before seeing the new address or checklist`,
      accept: result, keep: `${owner === 'nobody' ? 'Somebody' : owner} has to do the stop as it stands now.`,
    }
    case 'finished_twice': return {
      what: `${workerName} closed it after it was already closed`, accept: 'The stop is closed the way this one says.', keep: 'The first one stands.',
    }
  }
}
