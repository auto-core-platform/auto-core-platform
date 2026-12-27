import * as React from 'react'

import type { InventoryItem } from '@/api/types'
import { BulkPriceDialog } from './InventoryBulkActions'
import { InventoryPriceOperationsPanel } from './InventoryPriceOperationsPanel'

/** Unfinished price changes of the parts list, and the dialog that previews one of them again. */
export function InventoryPriceRepreview({ enabled }: { enabled: boolean }) {
  const [item, setItem] = React.useState<Pick<InventoryItem, 'id' | 'sku' | 'name'> | null>(null)
  const [openings, setOpenings] = React.useState(0)

  return (
    <>
      <InventoryPriceOperationsPanel
        enabled={enabled}
        onNewPreview={(target) => {
          setItem(target)
          setOpenings((count) => count + 1)
        }}
      />
      {item ? (
        <BulkPriceDialog
          key={`repreview-${openings}`}
          items={[item]}
          open
          onOpenChange={(open) => {
            if (!open) setItem(null)
          }}
          onDone={() => setItem(null)}
          onPartial={() => undefined}
        />
      ) : null}
    </>
  )
}
