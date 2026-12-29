import type { ReactNode } from 'react'

/** A titled group inside "Heute zu tun". */
export function LoanerTodaySection({ title, className, children }: { title: string; className?: string; children: ReactNode }) {
  return (
    <section className='space-y-2'>
      <h3 className={`text-sm font-semibold ${className ?? ''}`}>{title}</h3>
      {children}
    </section>
  )
}
