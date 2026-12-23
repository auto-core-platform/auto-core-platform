import type { TyrePrepareItem } from '@/api/tyre-prepare'

import { TyrePrepareRow } from './TyrePrepareRow'
import { prepareRowKey } from './tyre-prepare-model'
import type { TyrePrepareSetAssign } from './TyrePrepareSetChoice'

type RowsProps = {
  items: readonly TyrePrepareItem[]
  selectedKey: string | null
  onSelect: (key: string) => void
  onToggle: (item: TyrePrepareItem) => void
  setChoice: TyrePrepareSetAssign
}

/** One column on the phone, two on a tablet. An order with several stored sets shows each set as its own row. */
export function TyrePrepareRows({ items, selectedKey, onSelect, onToggle, setChoice }: RowsProps) {
  return (
    <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
      {items.map((item) => (
        <TyrePrepareRow
          key={prepareRowKey(item)}
          item={item}
          setChoice={setChoice}
          selected={prepareRowKey(item) === selectedKey}
          onSelect={onSelect}
          onToggle={onToggle}
        />
      ))}
    </ul>
  )
}
