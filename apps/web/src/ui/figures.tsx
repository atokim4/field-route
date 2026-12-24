import { distanceM, type Payloads } from '@field/sync'

/** Fits the strokes into the box, whatever size the pad on the phone had. */
export function Signature({ signedBy, path }: Payloads['signature']) {
  const numbers = (path.match(/-?\d+(\.\d+)?/g) ?? []).map(Number)
  const xs = numbers.filter((_, i) => i % 2 === 0)
  const ys = numbers.filter((_, i) => i % 2 === 1)
  const [x, y] = [xs.reduce((a, b) => Math.min(a, b), Infinity), ys.reduce((a, b) => Math.min(a, b), Infinity)]
  const [w, h] = [xs.reduce((a, b) => Math.max(a, b), -Infinity) - x, ys.reduce((a, b) => Math.max(a, b), -Infinity) - y]
  return (
    <figure className="signature">
      <svg viewBox={`${x - 4} ${y - 4} ${w + 8} ${h + 8}`} role="img" aria-label={`Signature of ${signedBy}`}>
        <path d={path} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <figcaption>Signed by {signedBy}</figcaption>
    </figure>
  )
}

/** Where the check-in was, drawn to scale around the stop. No map service and no key needed. */
export function Place({ stop, checkin }: { stop: { lat: number; lng: number; fenceM: number }; checkin: Payloads['checkin'] }) {
  // Measured against where the stop is now, which may have moved since; the phone's own number is in the text.
  const east = distanceM(stop, { lat: stop.lat, lng: checkin.lng }) * Math.sign(checkin.lng - stop.lng)
  const north = distanceM(stop, { lat: checkin.lat, lng: stop.lng }) * Math.sign(checkin.lat - stop.lat)
  const away = Math.hypot(east, north)
  const reach = Math.max(stop.fenceM, away + Math.min(checkin.accuracyM, 2 * stop.fenceM)) * 1.12
  const px = 100 / reach
  return (
    <figure className="place">
      <svg viewBox="-100 -100 200 200" role="img" aria-label={`Check-in ${Math.round(away)} metres from the stop, circle of ${stop.fenceM} metres`}>
        <circle r={stop.fenceM * px} className="fence" />
        <line x2={east * px} y2={-north * px} className="gap" />
        <circle cx={east * px} cy={-north * px} r={checkin.accuracyM * px} className="unsure" />
        <rect x="-5" y="-5" width="10" height="10" rx="2" className="stop" />
        <circle cx={east * px} cy={-north * px} r="4.5" className={checkin.insideFence ? 'phone in' : 'phone out'} />
      </svg>
      <figcaption>
        <strong>{checkin.insideFence ? 'Checked in at the stop' : 'Checked in away from the stop'}</strong>
        {checkin.distanceM} m away, the phone was sure to {checkin.accuracyM} m. The circle is {stop.fenceM} m, north is up.
      </figcaption>
    </figure>
  )
}
