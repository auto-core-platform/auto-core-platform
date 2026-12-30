import type { ReactNode } from 'react'

export interface FactListItem {
  id: string
  label: string
  value: ReactNode
  testId?: string
}

/** Label and value of a card, one line each; the label is quiet, the value stands at the end. Empty values are left out. */
export function FactList({ items }: { items: readonly (FactListItem | null | false | undefined)[] }) {
  return (
    <dl className="space-y-1.5 text-sm">
      {items.map((item) =>
        item ? (
          <div key={item.id} className="flex flex-wrap items-baseline justify-between gap-x-3">
            <dt className="text-muted-foreground">{item.label}</dt>
            <dd className="ml-auto min-w-0 break-words text-right font-medium" data-testid={item.testId}>{item.value}</dd>
          </div>
        ) : null,
      )}
    </dl>
  )
}
