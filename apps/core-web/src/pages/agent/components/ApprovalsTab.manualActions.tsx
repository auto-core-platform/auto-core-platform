import { ExternalLink } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import type { AgentProposal } from '@/api/agent-proposals'
import { resolveManualTarget, type ManualTargetKind } from '../proposal-manual'

/** Opens the record of a manual-only proposal in a new tab, so the card stays ready to be marked done. */
export function ManualTargetLink({ proposal }: { proposal: AgentProposal }) {
  const { t } = useTranslation('agent')
  const target = resolveManualTarget(proposal)
  if (!target) return null
  const labels: Record<ManualTargetKind, string> = {
    invoice: t('approvals.manualTarget.invoice'),
    order: t('approvals.manualTarget.order'),
    salesOrder: t('approvals.manualTarget.salesOrder'),
    vehicle: t('approvals.manualTarget.vehicle'),
    customer: t('approvals.manualTarget.customer'),
  }
  return (
    <Button asChild variant="default" size="sm" className="pointer-coarse:min-h-11 max-sm:min-h-11">
      <a href={target.path} target="_blank" rel="noopener" data-testid={`manual-target-${proposal.id}`}>
        <ExternalLink className="mr-1.5 h-4 w-4" aria-hidden="true" />
        {labels[target.kind]}
        <span className="sr-only"> ({t('approvals.opensInNewTab')})</span>
      </a>
    </Button>
  )
}
