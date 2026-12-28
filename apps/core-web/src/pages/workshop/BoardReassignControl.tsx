import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { Button } from '@/components/ui/button'
import { useBoardReassignPreview, type ReassignBoardPreview } from '@/api/workshop'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createBoardReassignAction } from '@/features/actions/workshop-board-actions'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { BoardReassignDialog } from './BoardReassignDialog'

function ReassignButton({
  mechanicId,
  preview,
  onOpen,
}: {
  mechanicId: string
  preview: ReassignBoardPreview
  onOpen: () => void
}) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const count = preview.orders.length
  const action = React.useMemo(
    () =>
      createBoardReassignAction(
        t('board.bulkReassign.action', { count }),
        t('board.bulkReassign.paletteAction', { count, name: preview.mechanicName }),
        mechanicId,
      ),
    [count, mechanicId, preview.mechanicName, t],
  )
  const definitions = React.useMemo(() => [action], [action])
  const record = React.useMemo(() => ({ id: mechanicId }), [mechanicId])
  const context = React.useMemo(() => ({ open: onOpen }), [onOpen])
  usePublishPageActions(definitions, record, context, access)
  return (
    <div className="border-b border-border p-2">
      <RegistryActionButton
        action={action}
        record={record}
        runContext={context}
        access={access}
        size="sm"
        className="min-h-11 w-full"
      />
    </div>
  )
}

/** Column header action of an absent mechanic; hidden while there is nothing to hand over. */
export function BoardReassignControl({ mechanicId, date }: { mechanicId: string; date?: string }) {
  const { t } = useTranslation('workshop')
  const { data, isError, refetch } = useBoardReassignPreview(mechanicId, date)
  const [open, setOpen] = React.useState(false)
  const show = React.useCallback(() => setOpen(true), [])
  if (!data) {
    if (!isError) return null
    return (
      <div role="alert" className="border-b border-border p-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-auto min-h-11 w-full whitespace-normal"
          data-action-exempt="ui-state"
          onClick={() => void refetch()}
        >
          {t('board.bulkReassign.loadError')}
        </Button>
      </div>
    )
  }
  return (
    <>
      {data.orders.length > 0 && <ReassignButton mechanicId={mechanicId} preview={data} onOpen={show} />}
      {open && <BoardReassignDialog mechanicId={mechanicId} preview={data} onClose={() => setOpen(false)} />}
    </>
  )
}
