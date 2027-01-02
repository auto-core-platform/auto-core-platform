import { MemoryRouter } from 'react-router-dom'
import { LineEntriesProvider } from '@/components/workshop/LineEntriesProvider'
import { TaskLineItemEditor, type TaskLineItemEditorProps } from '@/components/workshop/TaskLineItemEditor'

/** The line editor as it stands on the order page: added lines go through the page, here to `onLineItemsChange`. */
export function TaskLineItemEditorOnPage(props: TaskLineItemEditorProps) {
  const { workshopOrderId, laborContext, taskId, taskCostBearer, lineItems, readOnly, onLineItemsChange } = props
  return (
    <LineEntriesProvider
      workshopOrderId={workshopOrderId}
      laborContext={laborContext}
      tasks={[{ id: taskId, cost_bearer: taskCostBearer }]}
      isLocked={() => readOnly}
      updateLines={(_taskId, update) => {
        onLineItemsChange(update(lineItems))
        return Promise.resolve(true)
      }}
      showScans={() => undefined}
    >
      {/* "Meinten Sie" under the entry field links into the app. */}
      <MemoryRouter>
        <TaskLineItemEditor {...props} />
      </MemoryRouter>
    </LineEntriesProvider>
  )
}
