import { useTranslation } from 'react-i18next'
import { useCustomFieldUsage, type CustomFieldDefinition } from '@/api/custom-fields'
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
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'

const REASON_ID = 'cf-archive-reason'

type Props = {
  /** The field to archive; `null` closes the dialog. */
  definition: CustomFieldDefinition | null
  onClose: () => void
  onConfirm: (definition: CustomFieldDefinition) => void
}

function reasonKey(isError: boolean, loaded: boolean) {
  if (isError) return 'customFields.removal.countFailed'
  return loaded ? null : 'customFields.removal.counting'
}

/** AUT-3531: archiving hides values, so it names how many records hold one. */
export function ArchiveCustomFieldDialog({ definition, onClose, onConfirm }: Props) {
  const { t } = useTranslation(['settings', 'common'])
  const { data, isError } = useCustomFieldUsage(definition?.id)
  const key = reasonKey(isError, data !== undefined)
  const reason = key ? t(`settings:${key}`) : null

  if (!definition) return null

  return (
    <AlertDialog open onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="wrap-anywhere">
            {t('settings:customFields.archive.title', { label: definition.label })}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {data
              ? t(`settings:customFields.archive.affected.${definition.entity}`, { count: data.total })
              : null}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="gap-2">
          <AlertDialogCancel className="max-sm:min-h-11">{t('common:actions.cancel')}</AlertDialogCancel>
          <div className="flex flex-col gap-1">
            <AlertDialogAction
              className="max-sm:min-h-11"
              disabled={reason !== null}
              aria-describedby={disabledReasonDescribedBy(REASON_ID, reason)}
              onClick={() => onConfirm(definition)}
            >
              {t('settings:customFields.actions.archive')}
            </AlertDialogAction>
            <DisabledReason id={REASON_ID} reason={reason} />
          </div>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
