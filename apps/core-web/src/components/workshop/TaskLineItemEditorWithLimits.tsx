import { LineSumTooLargeNote } from './LineSumTooLargeNote'
import type { LineItemSaveFailure } from './task-line-item-limits'
import { TaskLineItemEditor, type TaskLineItemEditorProps } from './TaskLineItemEditor'
import { useLineItemSave } from './useLineItemSave'

type Props = Omit<TaskLineItemEditorProps, 'onLineItemsChange'> & {
  onLineItemsChange: TaskLineItemEditorProps['onLineItemsChange'] | ((items: Parameters<TaskLineItemEditorProps['onLineItemsChange']>[0]) => Promise<LineItemSaveFailure | undefined>)
}

/** Line editor plus the "order total too large" note when the server refuses the save (AUT-2495). */
export function TaskLineItemEditorWithLimits({ onLineItemsChange, ...rest }: Props) {
  const { save, sumTooLarge } = useLineItemSave(onLineItemsChange)
  return (
    <>
      <TaskLineItemEditor {...rest} onLineItemsChange={save} />
      <LineSumTooLargeNote show={sumTooLarge} />
    </>
  )
}
