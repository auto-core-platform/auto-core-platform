import type { ReactNode } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'

export interface PageCardProps {
  title: string
  /** At most one or two small buttons at the end of the title line. */
  action?: ReactNode
  /** Nothing to show: only the title line with its action stays. */
  empty?: boolean
  children?: ReactNode
  testId?: string
}

/** One subject of a page. Its size follows from where it stands (main column or side panel), never from a prop. */
export function PageCard({ title, action, empty = false, children, testId }: PageCardProps) {
  return (
    <Card data-testid={testId}>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {action}
      </CardHeader>
      {children && !empty ? <CardContent className="space-y-2">{children}</CardContent> : null}
    </Card>
  )
}
