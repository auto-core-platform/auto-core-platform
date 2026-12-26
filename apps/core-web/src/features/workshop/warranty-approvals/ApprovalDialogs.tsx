import type { WarrantyApproval } from '@/api/types'
import { AnswerApprovalDialog } from './AnswerApprovalDialog'
import type { ApprovalLineOption } from './approval-form'
import { AskApprovalDialog } from './AskApprovalDialog'
import type { useApprovalCommands } from './use-approval-commands'

export type ApprovalDialogState = { kind: 'ask'; previousId: string | null } | { kind: 'answer'; requestId: string } | null

type ApprovalDialogsProps = {
  dialog: ApprovalDialogState
  approvals: WarrantyApproval[]
  lines: ApprovalLineOption[]
  commands: ReturnType<typeof useApprovalCommands>
  onClose: () => void
}

export function ApprovalDialogs({ dialog, approvals, lines, commands, onClose }: ApprovalDialogsProps) {
  const { create, answer, report } = commands
  if (dialog?.kind === 'ask') {
    return (
      <AskApprovalDialog
        lines={lines}
        previous={approvals.find((item) => item.id === dialog.previousId) ?? null}
        isSubmitting={create.isPending}
        onClose={onClose}
        onCreate={(payload) => create.mutate(payload, { onSuccess: onClose, onError: report })}
      />
    )
  }
  const answering = approvals.find((item) => item.id === dialog?.requestId)
  if (!answering) return null
  return (
    <AnswerApprovalDialog
      approval={answering}
      isSubmitting={answer.isPending}
      onClose={onClose}
      onSave={(payload) =>
        answer.mutate({ requestId: answering.id, payload }, { onSuccess: onClose, onError: report })
      }
    />
  )
}
