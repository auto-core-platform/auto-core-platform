import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { useMySites, useSetActiveSite } from '@/api/sites'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createAgentProposalSwitchSiteAction } from '@/features/actions/agent-proposal-actions'
import { shellSwitchSiteFailedMessage } from '@/lib/shell-session-toasts'

/** One-click switch of the active site for a proposal of another, authorized site (AUT-2324). Stays on the page. */
export function SwitchSiteButton({
  siteId,
  siteName,
  proposalId,
}: {
  siteId: string | null | undefined
  siteName: string | null | undefined
  proposalId: string
}) {
  const { t } = useTranslation('agent')
  const access = useAccess()
  const { data: sites } = useMySites()
  const switchSite = useSetActiveSite()
  const mutate = switchSite.mutate
  const action = useMemo(() => createAgentProposalSwitchSiteAction(t, siteName ?? null), [t, siteName])
  const runContext = useMemo(
    () => ({
      switchSite: (id: string) =>
        mutate(id, { onError: (error: unknown) => toast.error(shellSwitchSiteFailedMessage(error)) }),
    }),
    [mutate],
  )
  if (!siteId || !sites?.some((site) => site.id === siteId)) return null
  return (
    <RegistryActionButton
      action={action}
      record={{ id: proposalId, siteId, siteName: siteName ?? null }}
      runContext={runContext}
      access={access}
      variant="outline"
      size="sm"
      loading={switchSite.isPending}
      className="pointer-coarse:min-h-11"
      data-testid={`switch-site-btn-${proposalId}`}
    />
  )
}
