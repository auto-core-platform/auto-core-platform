import type { ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { TableRow } from '@/components/ui/table'
import { cn } from '@/lib/utils'

/** A table row that opens its record by click, Enter or Space. */
export function ClickableRow({ to, ariaLabel, className, children }: { to: string; ariaLabel: string; className?: string; children: ReactNode }) {
  const navigate = useNavigate()

  return (
    <TableRow
      className={cn('cursor-pointer hover:bg-accent/50', className)}
      onClick={() => navigate(to)}
      tabIndex={0}
      role='button'
      aria-label={ariaLabel}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          navigate(to)
        }
      }}
    >
      {children}
    </TableRow>
  )
}
