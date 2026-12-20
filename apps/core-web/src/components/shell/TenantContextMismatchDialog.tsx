import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { subscribeTenantContextMismatch } from '@/api/tenant-write-context'
import type { AuthSessionMembership } from '@/api/auth-session'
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

type Props = {
  shownTenant: { id: string; name: string }
  memberships: readonly AuthSessionMembership[]
  /** Makes the tenant of this page the active one again, without reloading it, so the inputs stay. */
  restoreShownTenant: () => Promise<void>
}

/**
 * AUT-3220: a save was refused because the user works in another tenant by now (second tab). Names the active tenant,
 * says nothing was saved and offers the way back; the form behind the dialog keeps its inputs.
 */
export function TenantContextMismatchDialog({ shownTenant, memberships, restoreShownTenant }: Props) {
  const { t } = useTranslation('nav')
  const [activeTenantId, setActiveTenantId] = React.useState<string | null | undefined>(undefined)
  const [restoring, setRestoring] = React.useState(false)

  React.useEffect(() => subscribeTenantContextMismatch((mismatch) => setActiveTenantId(mismatch.activeTenantId)), [])

  const activeName = memberships.find((membership) => membership.tenantId === activeTenantId)?.tenantName
  const restore = async () => {
    setRestoring(true)
    try {
      await restoreShownTenant()
      setActiveTenantId(undefined)
    } catch {
      toast.error(t('tenantContextMismatch.backFailed'))
    } finally {
      setRestoring(false)
    }
  }

  return (
    <AlertDialog open={activeTenantId !== undefined} onOpenChange={(open) => !open && setActiveTenantId(undefined)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('tenantContextMismatch.title')}</AlertDialogTitle>
          <AlertDialogDescription>
            {activeName
              ? t('tenantContextMismatch.body', { active: activeName })
              : t('tenantContextMismatch.bodyUnknown')}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="min-h-11">{t('tenantContextMismatch.close')}</AlertDialogCancel>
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
