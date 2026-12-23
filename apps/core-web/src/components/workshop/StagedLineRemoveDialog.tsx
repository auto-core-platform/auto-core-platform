import { ReturnStagedPartDialog } from '@/features/workshop/components/ReturnStagedPartDialog'
import type { TaskLineItem } from './TaskLineItemEditor'

interface StagedLineRemoveDialogProps {
  line: TaskLineItem | null
  onClose: () => void
  onConfirm: (params: { returnLocationId: string }) => void
}

export function StagedLineRemoveDialog({ line, onClose, onConfirm }: StagedLineRemoveDialogProps) {
  if (!line) return null
  return (
    <ReturnStagedPartDialog
      open
      mode='remove'
      line={line}
      isPending={false}
      onClose={onClose}
      onConfirm={onConfirm}
    />
  )
}
