import { LineSumTooLargeNote } from './LineSumTooLargeNote'
import { TaskLineItemEditor, type TaskLineItemEditorProps } from './TaskLineItemEditor'
import { useLineItemSave, type SaveLines } from './useLineItemSave'

/**
 * Line editor plus the "order total too large" note (AUT-2495). While a refusal stands, the editor shows the refused
 * lines so the typed value stays in its field; the saved lines still feed totals and checkout.
 */
type Props = Omit<TaskLineItemEditorProps, 'onLineItemsChange'> & { onLineItemsChange: SaveLines }

export function TaskLineItemEditorWithLimits({ onLineItemsChange, lineItems, ...rest }: Props) {
  const { save, refusedDraft } = useLineItemSave(rest.taskId, onLineItemsChange)
  return (
    <>
      <TaskLineItemEditor {...rest} lineItems={refusedDraft ?? lineItems} onLineItemsChange={save} />
      <LineSumTooLargeNote show={refusedDraft !== undefined} />
    </>
  )
}
