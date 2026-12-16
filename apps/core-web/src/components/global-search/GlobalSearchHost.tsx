import * as React from 'react'
import { useGlobalSearchTypeAhead } from '@/hooks/useGlobalSearchTypeAhead'

const GlobalSearch = React.lazy(() =>
  import('@/components/GlobalSearch').then((m) => ({ default: m.GlobalSearch })),
)

/** Lazy palette with type-ahead, shared by the office and the mechanic shell. */
export function GlobalSearchHost({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [typedAhead, consumeTypeAhead] = useGlobalSearchTypeAhead(open)
  if (!open) return null
  return (
    <React.Suspense fallback={null}>
      <GlobalSearch open onOpenChange={onOpenChange} initialQuery={typedAhead} onInitialQueryUsed={consumeTypeAhead} />
    </React.Suspense>
  )
}
