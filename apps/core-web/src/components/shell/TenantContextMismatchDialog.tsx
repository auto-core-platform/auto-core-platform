import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import type { AuthSessionMembership } from '@/api/auth-session'
import { useTenantFollow } from '@/components/shell/use-tenant-follow'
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
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'

type Props = {
  shownTenant: { id: string; name: string }
  shownSiteId: string | null
  memberships: readonly AuthSessionMembership[]
  /** Makes the tenant of this page the active one again, without reloading it, so the inputs stay. */
  restoreShownTenant: () => Promise<void>
}

/**
 * AUT-3220: a save was refused because the user works in another tenant by now (second tab). Names the active tenant,
 * says nothing was saved and offers the way back; the form behind the dialog keeps its inputs.
 * AUT-3221: the same dialog announces a switch made elsewhere before the page reloads and typed input is lost. It
 * cannot be closed then, because this page may not show data of the tenant left behind.
 */
export function TenantContextMismatchDialog({ shownTenant, shownSiteId, memberships, restoreShownTenant }: Props) {
  const { t } = useTranslation('nav')
  const { notice, dismiss, follow } = useTenantFollow(shownTenant.id, shownSiteId)
  const [restoring, setRestoring] = React.useState(false)
  const moved = notice?.kind === 'moved'

  const activeName = memberships.find((membership) => membership.tenantId === notice?.activeTenantId)?.tenantName
  const restore = async () => {
    setRestoring(true)
    try {
      await restoreShownTenant()
      dismiss()
    } catch {
      toast.error(t('tenantContextMismatch.backFailed'))
    } finally {
      setRestoring(false)
    }
  }

  const title = moved ? t('tenantContextMismatch.movedTitle') : t('tenantContextMismatch.title')
  const body = () => {
    if (!activeName) {
      return moved ? t('tenantContextMismatch.movedBodyUnknown') : t('tenantContextMismatch.bodyUnknown')
    }
    return moved
      ? t('tenantContextMismatch.movedBody', { active: activeName })
      : t('tenantContextMismatch.body', { active: activeName })
  }

  return (
    <AlertDialog open={notice !== null} onOpenChange={(open) => !open && !moved && dismiss()}>
      <AlertDialogContent onEscapeKeyDown={(event) => moved && event.preventDefault()}>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{body()}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className={moved ? 'gap-2 sm:space-x-0' : undefined}>
          {moved ? (
            <AlertDialogAction className={cn(buttonVariants({ variant: 'outline' }), 'min-h-11 text-foreground hover:text-accent-foreground')} onClick={() => void follow()}>
              {activeName
                ? t('tenantContextMismatch.load', { name: activeName })
                : t('tenantContextMismatch.reload')}
            </AlertDialogAction>
          ) : (
            <AlertDialogCancel className="min-h-11">{t('tenantContextMismatch.close')}</AlertDialogCancel>
          )}
          <AlertDialogAction
            className="min-h-11"
            disabled={restoring}
            onClick={(event) => {
              event.preventDefault()
              void restore()
            }}
          >
            {t('tenantContextMismatch.backTo', { name: shownTenant.name })}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
