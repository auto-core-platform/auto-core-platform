import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/** The one button of a row: same size, same width, no icon. */
export const ROW_ACTION = 'min-h-11 w-32 shrink-0 sm:pointer-fine:h-8 sm:pointer-fine:min-h-8'

/** Card with one line per subject; each line has its title, what is known about it and at most one button. */
export function DocumentRows({ label, children, testId }: { label: string; children: ReactNode; testId?: string }) {
  return (
    <section aria-label={label} className="min-w-0 divide-y rounded-xl border bg-card text-sm not-has-[section]:hidden" data-testid={testId}>
      {children}
    </section>
  )
}

/** One subject. `children` (a result) stand below the line and only when there is one. */
export function DocumentRow({
  title,
  info,
  action,
  children,
  className,
  testId,
}: {
  title: string
  info?: ReactNode
  action?: ReactNode
  children?: ReactNode
  className?: string
  testId?: string
}) {
  return (
    <section className={cn('min-w-0 px-4 py-1.5', className)} data-testid={testId}>
      <div className="flex min-h-9 items-center gap-3">
        <div className="flex min-w-0 flex-1 gap-x-3 max-sm:flex-col sm:items-center">
          <h2 className="w-28 shrink-0 font-semibold">{title}</h2>
          <div className="min-w-0 flex-1 break-words text-muted-foreground empty:hidden">{info}</div>
        </div>
        {action}
      </div>
      {children ? <div className="space-y-2 pb-2 empty:hidden">{children}</div> : null}
    </section>
  )
}
