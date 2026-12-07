import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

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
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'

export type BayDeactivationRequest = { id: string; name: string; openOrders: number }

type BayDeactivationDialogProps = {
  request: BayDeactivationRequest | null
  onConfirm: (request: BayDeactivationRequest) => void
  onCancel: () => void
}

/** AUT-2136: warns about open orders before a bay is deactivated. */
export function BayDeactivationDialog({ request, onConfirm, onCancel }: BayDeactivationDialogProps) {
  const { t } = useTranslation(['settings', 'common'])

  return (
    <AlertDialog open={request !== null} onOpenChange={(open) => !open && onCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('bays.deactivate.title')}</AlertDialogTitle>
          <AlertDialogDescription>
            {request
              ? t('bays.deactivate.description', { count: request.openOrders, name: request.name })
              : null}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <Link
          to={APP_ROUTE_PATHS.workshopPlanner}
          className='inline-flex min-h-11 items-center text-sm font-medium text-primary underline-offset-4 hover:underline'
        >
          {t('bays.deactivate.plannerLink')}
        </Link>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('common:actions.cancel')}</AlertDialogCancel>
          <AlertDialogAction onClick={() => request && onConfirm(request)}>
            {t('bays.deactivate.confirm')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
