import type { SeenAction } from '../server/dispatch.ts'
import { Place, Signature } from './figures.tsx'

/** Photos, signature, place, notes: what the worker can show for the stop. */
export function Proof({ stop, actions }: { stop: { lat: number; lng: number; fenceM: number }; actions: SeenAction[] }) {
  const photos = actions.filter((a) => a.kind === 'photo')
  const notes = actions.filter((a) => a.kind === 'note')
  return (
    <div className="proof">
      {actions.map((a) => (a.kind === 'checkin' ? <Place key={a.id} stop={stop} checkin={a.payload} /> : null))}
      {photos.length > 0 ? (
        <ul className="photos">
          {photos.map((a) => (
            <li key={a.id}>
              {a.photoComplete
                ? <a href={`/photos/${a.payload.photoId}`} target="_blank"><img src={`/photos/${a.payload.photoId}`} alt={`${a.payload.label || 'Photo'} by ${a.workerName}`} loading="lazy" /></a>
                : <p>Photo still on the phone, {Math.floor((100 * (a.photoReceived ?? 0)) / a.payload.size)}% here</p>}
            </li>
          ))}
        </ul>
      ) : null}
      {actions.map((a) => (a.kind === 'signature' ? <Signature key={a.id} {...a.payload} /> : null))}
      {notes.map((a) => <blockquote key={a.id}>{a.payload.text}</blockquote>)}
    </div>
  )
}
