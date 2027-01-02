import { useContext, type ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { CardPlaceContext, cn } from '@/lib/utils'

/** Size of every button in a side column. */
export const SIDE_ACTION = 'min-h-11 sm:pointer-fine:h-8 sm:pointer-fine:min-h-8'

/** Takes the frame off the cards inside, so that they are lines of one card; the first line needs no rule above it. */
export const SIDE_LINES =
  '[&>*]:rounded-none [&>*]:border-x-0 [&>*]:border-b-0 [&>*]:border-t [&>*]:shadow-none [&>p]:px-4 [&>p]:py-2'

/** The side column of a document as ONE card: a line per subject, higher where there is something to read. */
export function SidePanel({ children }: { children: ReactNode }) {
  return (
    <div className="col-span-full min-w-0 overflow-hidden rounded-xl border bg-card shadow-xs not-has-[>div>*:not(:empty)]:hidden" data-testid="document-side-panel">
      <div className={cn('-mt-px', SIDE_LINES)}>{children}</div>
    </div>
  )
}

/** A line that opens: what is needed now and then. */
export function SideDetails({ title, children, testId, defaultOpen }: { title: string; children: ReactNode; testId?: string; defaultOpen?: boolean }) {
  return (
    <details open={defaultOpen} className={cn('group text-sm', useContext(CardPlaceContext) === 'side' ? '' : 'rounded-xl border bg-card')} data-testid={testId}>
      <summary className="flex min-h-11 cursor-pointer select-none list-none items-center justify-between px-4 font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
        {title}
        <ChevronRight className="size-4 text-muted-foreground transition-transform group-open:rotate-90 motion-reduce:transition-none" aria-hidden="true" />
      </summary>
      <div className="space-y-1.5 px-4 pb-4">{children}</div>
    </details>
  )
}

const LOOK = {
  full: { header: 'flex-wrap', title: 'text-base', content: '' },
  compact: { header: 'min-h-11 flex-nowrap px-4 py-1 [&>button:last-child]:-mr-2 [&>div:has(button):last-child]:-mr-2', title: 'text-sm font-semibold', content: 'px-4 pb-3' },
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
export function SideCardContent({ id, compact, empty, className, children }: { id?: string; compact: boolean; empty: boolean; className?: string; children: ReactNode }) {
  const look = LOOK[compact ? 'compact' : 'full']
  return <CardContent id={id} className={cn(className, look.content, compact && empty && 'hidden')}>{children}</CardContent>
}
