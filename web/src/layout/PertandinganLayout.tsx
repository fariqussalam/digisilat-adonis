import type { ReactNode } from 'react'

export function PertandinganLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <link rel="stylesheet" href="/css/live.css" />
      {children}
    </>
  )
}
