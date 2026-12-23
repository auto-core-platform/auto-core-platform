import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { cn } from '@/lib/utils'

type DashboardLinkCardProps = {
  to: string
  title: ReactNode
  /** Small line under the title, e.g. the site scope. */
  note?: ReactNode
  children: ReactNode
  className?: string
}

/**
 * Clickable KPI card: the title is a real `<Link>` stretched over the whole card (Tab, Enter,
 * middle click, Ctrl+click, focus ring). Interactive children (e.g. a retry button) stay outside
 * the link; give them `relative z-10` so they sit above the stretched area.
 */
export function DashboardLinkCard({ to, title, note, children, className }: DashboardLinkCardProps) {
  return (
    <Card className={cn('relative isolate min-h-11 transition-colors hover:bg-muted/50', className)}>
      <CardHeader className="pb-2 max-sm:p-4 max-sm:pb-2">
        <CardTitle className="flex items-center justify-between gap-2 text-sm font-medium text-muted-foreground">
          <Link
            to={to}
            className="max-sm:inline-flex max-sm:min-h-11 max-sm:items-center pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring"
          >
            {title}
          </Link>
          <ChevronRight className="size-4 shrink-0" aria-hidden="true" />
        </CardTitle>
        {note}
      </CardHeader>
      <CardContent className="max-sm:px-4 max-sm:pb-4">{children}</CardContent>
    </Card>
  )
}
