import '@fontsource-variable/overpass/wght.css'
import type { Metadata, Viewport } from 'next'
import type { ReactNode } from 'react'
import './style.css'

export const metadata: Metadata = { title: { default: 'Field Route', template: '%s · Field Route' }, robots: 'noindex' }
export const viewport: Viewport = { themeColor: '#0b4a8f' }

export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="en"><body>{children}</body></html>
}
