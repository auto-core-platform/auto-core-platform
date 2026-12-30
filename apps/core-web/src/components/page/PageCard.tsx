import { useContext, type ReactNode } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { CardPlaceContext } from '@/lib/utils'

export interface PageCardProps {
  title: string
  /** At most one or two small buttons at the end of the title line. */
  action?: ReactNode
  /** Nothing to show: only the title line with its action stays. In the side panel a card without an action disappears. */
  empty?: boolean
  /** Content up to the edge of the card, e.g. an editable line table. */
  flush?: boolean
  children?: ReactNode
  testId?: string
}

/** One subject of a page. Its size follows from where it stands (main column or side panel), never from a prop. */
export function PageCard({ title, action, empty = false, flush = false, children, testId }: PageCardProps) {
  const hasRoom = useContext(CardPlaceContext) !== 'side'
  if (empty && !action && !hasRoom) return null
  const content = empty ? null : children
  return (
    <Card data-testid={testId}>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {action}
      </CardHeader>
      {content ? <CardContent flush={flush} className={flush ? undefined : 'space-y-2'}>{content}</CardContent> : null}
    </Card>
  )
}
