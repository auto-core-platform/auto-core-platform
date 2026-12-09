import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAdminSites, type LegalEntityRecord } from '@/api/site-admin'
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
  entity: LegalEntityRecord
  isPending: boolean
  onConfirm: (entity: LegalEntityRecord) => void
  onClose: () => void
}

export function LegalEntityDeactivateDialog({ entity, isPending, onConfirm, onClose }: Props) {
  const { t } = useTranslation(['settings', 'common'])
  const { data: activeSites, isLoading } = useAdminSites(false)
  const blockingSites = (activeSites ?? []).filter(
    (site) => site.is_active && site.legal_entity_id === entity.id,
  )
  const isBlocked = blockingSites.length > 0

  return (
    <AlertDialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {isBlocked
              ? t('legalEntities.deactivateDialog.blockedTitle')
              : t('legalEntities.deactivateDialog.title', { name: entity.name })}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {isLoading
              ? t('legalEntities.deactivateDialog.checking')
              : isBlocked
                ? t('legalEntities.deactivateDialog.blocked', {
                    count: blockingSites.length,
                    sites: blockingSites.map((site) => site.name).join(', '),
                  })
                : t('legalEntities.deactivateDialog.confirmText')}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {isBlocked ? (
          <Link
            to="/settings/sites"
            className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline-offset-4 hover:underline"
          >
            {t('legalEntities.deactivateDialog.openSites')}
          </Link>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel className="min-h-11">
            {isBlocked ? t('legalEntities.deactivateDialog.close') : t('common:actions.cancel')}
          </AlertDialogCancel>
          {isBlocked ? null : (
            <AlertDialogAction
              className="min-h-11"
              disabled={isPending || isLoading}
              onClick={(event) => {
                event.preventDefault()
                onConfirm(entity)
              }}
            >
              {t('legalEntities.table.deactivate')}
            </AlertDialogAction>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
