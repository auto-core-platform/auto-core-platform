import { useState } from 'react'
import { LINE_SUM_TOO_LARGE, type LineItemSaveFailure } from './task-line-item-limits'
import type { TaskLineItem } from './TaskLineItemEditor'

type SaveLines = (items: TaskLineItem[]) => void | Promise<LineItemSaveFailure | undefined>

/** Saves the lines and remembers whether the server refused the order total (422), so the editor can say so (AUT-2495). */
export function useLineItemSave(saveLines: SaveLines) {
  const [sumTooLarge, setSumTooLarge] = useState(false)
  async function save(items: TaskLineItem[]) {
    setSumTooLarge((await saveLines(items)) === LINE_SUM_TOO_LARGE)
  }
  return { save, sumTooLarge }
}
