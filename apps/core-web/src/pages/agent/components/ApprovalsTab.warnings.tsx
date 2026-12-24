import { TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { WARNING } from '@/components/status/status-class-map'
import { cn } from '@/lib/utils'
import type { AgentProposal } from '@/api/agent-proposals'
import { proposalRecordName } from '../proposal-label'
import { hasProposalWarnings, proposalWarnings } from '../agent-proposal-warnings'

function WarningList({ warnings }: { warnings: string[] }) {
  return (
    <ul className="space-y-0.5">
      {warnings.map((warning) => (
        <li key={warning} className="break-words">{warning}</li>
      ))}
    </ul>
  )
}

const boxClassName = cn('flex gap-2 rounded-md border p-3 text-sm font-semibold', WARNING, 'border-warning text-foreground')

/** The yellow box above the decision buttons of a pending card whose preview carries warnings. */
export function ProposalWarnings({ proposal }: { proposal: AgentProposal }) {
  const { t } = useTranslation('agent')
  const warnings = proposal.status === 'PENDING' ? proposalWarnings(proposal) : []
  if (warnings.length === 0) return null
  return (
    <div role="note" aria-label={t('approvals.warning.title')} className={boxClassName} data-testid={`proposal-warnings-${proposal.id}`}>
      <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
      <WarningList warnings={warnings} />
    </div>
  )
}

/** Approving a proposal with a warning asks first; every entry point (card button, Cmd+K) goes through here. */
export function useWarningConfirmation(approve: (proposal: AgentProposal) => unknown) {
  const [asked, setAsked] = useState<AgentProposal | null>(null)
  const requestApprove = (proposal: AgentProposal) => {
    if (hasProposalWarnings(proposal)) setAsked(proposal)
    else void approve(proposal)
  }
  const confirm = () => {
    if (asked) void approve(asked)
    setAsked(null)
  }
  return { requestApprove, dialog: { proposal: asked, onConfirm: confirm, onCancel: () => setAsked(null) } }
}

export function ConfirmWarningDialog({
  proposal,
  onConfirm,
  onCancel,
}: {
  proposal: AgentProposal | null
  onConfirm: () => void
  onCancel: () => void
}) {
  const { t } = useTranslation('agent')
  return (
    <AlertDialog open={proposal !== null} onOpenChange={(open) => !open && onCancel()}>
      <AlertDialogContent className="max-w-[calc(100vw-2rem)] sm:max-w-md" data-testid="confirm-warning-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>{t('approvals.warning.confirmTitle')}</AlertDialogTitle>
          <AlertDialogDescription>{proposal ? proposalRecordName(t, proposal) : null}</AlertDialogDescription>
        </AlertDialogHeader>
        {proposal ? (
          <div className={boxClassName}>
            <WarningList warnings={proposalWarnings(proposal)} />
          </div>
        ) : null}
        <AlertDialogFooter className="gap-2 sm:gap-0">
          <AlertDialogCancel className="min-h-11">{t('approvals.warning.cancel')}</AlertDialogCancel>
          <AlertDialogAction className="min-h-11" onClick={onConfirm} data-testid="confirm-warning-btn">
            {t('approvals.warning.approveAnyway')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/** Names the proposals a bulk approval left out because they carry a warning. */
export function BatchSkippedNotice({ skipped }: { skipped: AgentProposal[] }) {
  const { t } = useTranslation('agent')
  if (skipped.length === 0) return null
  return (
    <div role="status" className={boxClassName} data-testid="batch-skipped-notice">
      <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
      <div className="min-w-0">
        <p>{t('approvals.warning.skipped', { count: skipped.length })}</p>
        <ul className="font-normal">
          {skipped.map((proposal) => (
            <li key={proposal.id} className="break-words">{proposalRecordName(t, proposal)}</li>
          ))}
        </ul>
      </div>
    </div>
  )
}
