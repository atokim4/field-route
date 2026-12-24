'use client'
export default function Problem({ retry }: { retry: () => void }) {
  return (
    <main className="alone">
      <h1>This page could not be loaded</h1>
      <p>The server or its database did not answer. What the workers record stays safe on their phones until it is back.</p>
      <button className="button" onClick={() => retry()}>Try again</button>
    </main>
  )
}
