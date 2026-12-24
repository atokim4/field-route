'use client'
import { useRouter } from 'next/navigation'
import { useEffect } from 'react'

/** Reads the page again while somebody is looking at it. */
export function KeepFresh({ seconds = 10 }: { seconds?: number }) {
  const router = useRouter()
  useEffect(() => {
    const look = () => { if (document.visibilityState === 'visible') router.refresh() }
    const timer = setInterval(look, seconds * 1000)
    document.addEventListener('visibilitychange', look)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', look) }
  }, [router, seconds])
  return null
}
