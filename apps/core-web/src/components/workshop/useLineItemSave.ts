import { useRefusedLineDrafts } from './refused-line-drafts'
import { LINE_SUM_TOO_LARGE, type LineItemSaveFailure } from './task-line-item-limits'
import type { TaskLineItem } from './TaskLineItemEditor'

export type SaveLines = (items: TaskLineItem[]) => void | Promise<LineItemSaveFailure | undefined>

/** Saves the lines; when the server refuses the order total (422) the typed lines are kept as the task's refused draft (AUT-2495). */
export function useLineItemSave(taskId: string, saveLines: SaveLines) {
  const { drafts, setDraft } = useRefusedLineDrafts()
  async function save(items: TaskLineItem[]) {
    const failure = await saveLines(items)
    setDraft(taskId, failure === LINE_SUM_TOO_LARGE ? items : null)
  }
  return { save, refusedDraft: drafts[taskId] }
}
