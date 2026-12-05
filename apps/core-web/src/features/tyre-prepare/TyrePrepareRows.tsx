import { useMemo } from 'react'

import type { TyrePrepareItem } from '@/api/tyre-prepare'

import { TyrePrepareRow } from './TyrePrepareRow'
import { prepareRowKey } from './tyre-prepare-model'

type RowsProps = {
  items: readonly TyrePrepareItem[]
  selectedKey: string | null
  onSelect: (key: string) => void
  onToggle: (item: TyrePrepareItem) => void
}

/** One column on the phone, two on a tablet. An order with several stored sets shows each set as its own row. */
export function TyrePrepareRows({ items, selectedKey, onSelect, onToggle }: RowsProps) {
  const setsPerOrder = useMemo(() => {
    const counts = new Map<string, number>()
    for (const item of items) counts.set(item.workshopOrderId, (counts.get(item.workshopOrderId) ?? 0) + 1)
    return counts
  }, [items])

  return (
    <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
      {items.map((item) => (
        <TyrePrepareRow
          key={prepareRowKey(item)}
          item={item}
          multipleSets={(setsPerOrder.get(item.workshopOrderId) ?? 0) > 1}
          selected={prepareRowKey(item) === selectedKey}
          onSelect={onSelect}
          onToggle={onToggle}
        />
      ))}
    </ul>
  )
}
