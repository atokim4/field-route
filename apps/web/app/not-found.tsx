import Link from 'next/link'
export default function NotFound() {
  return <main className="alone"><h1>There is nothing at this address</h1><p>The stop may belong to another server, or the link is cut off.</p><Link className="button" href="/">Today&apos;s routes</Link></main>
}
