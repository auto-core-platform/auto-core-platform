import type { ReactNode } from 'react'
import { CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { cn } from '@/lib/utils'

const LOOK = {
  full: { header: 'flex-wrap', title: 'text-base', content: '' },
  compact: { header: 'flex-nowrap px-4 py-2', title: 'text-sm font-semibold', content: 'px-4 pb-3' },
}

/** Title line of a card that is also used in a narrow side column (`compact`), with its button at the end. */
export function SideCardHeader({ title, compact, children }: { title: string; compact: boolean; children?: ReactNode }) {
  const look = LOOK[compact ? 'compact' : 'full']
  return (
    <CardHeader className={cn('flex flex-row items-center justify-between gap-2 space-y-0', look.header)}>
      <CardTitle className={look.title}>{title}</CardTitle>
      {children}
    </CardHeader>
  )
}

/** Content below it; in a side column an empty list leaves only the title line. */
export function SideCardContent({ compact, empty, className, children }: { compact: boolean; empty: boolean; className?: string; children: ReactNode }) {
  const look = LOOK[compact ? 'compact' : 'full']
  return <CardContent className={cn(className, look.content, compact && empty && 'hidden')}>{children}</CardContent>
}
