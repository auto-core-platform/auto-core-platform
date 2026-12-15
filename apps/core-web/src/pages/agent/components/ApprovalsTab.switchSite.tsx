import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { ArrowLeftRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useMySites, useSetActiveSite } from '@/api/sites'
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
  const { data: sites } = useMySites()
  const switchSite = useSetActiveSite()
  if (!siteId || !sites?.some((site) => site.id === siteId)) return null
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={switchSite.isPending}
      onClick={() =>
        switchSite.mutate(siteId, {
          onError: (error: unknown) => toast.error(shellSwitchSiteFailedMessage(error)),
        })
      }
      className="pointer-coarse:min-h-11"
      data-testid={`switch-site-btn-${proposalId}`}
    >
      <ArrowLeftRight className="mr-1.5 h-4 w-4" aria-hidden="true" />
      {t('approvals.switchSite', { site: siteName ?? '' })}
    </Button>
  )
}
