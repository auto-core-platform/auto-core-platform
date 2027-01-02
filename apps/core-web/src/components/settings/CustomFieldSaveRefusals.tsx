import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { PrintChoiceQuestion, UnprintableRecords, type PrintChoice } from './CustomFieldPrintQuestions'
import type { useCustomFieldSaveErrors } from './use-custom-field-save-errors'

/** What a refused save shows above the buttons: the message, the records, the question and the reload. */
export function CustomFieldSaveRefusals({
  errors,
  askedCount,
  choice,
  onChoice,
  onReload,
}: {
  errors: ReturnType<typeof useCustomFieldSaveErrors>
  /** Number of records the print question is about; null while there is no question. */
  askedCount: number | null
  choice: PrintChoice | null
  onChoice: (choice: PrintChoice) => void
  onReload: () => void
}) {
  const { t } = useTranslation('settings')
  return (
    <>
      {errors.form && (
        <p className="text-sm text-destructive" role="alert">
          {errors.form}
        </p>
      )}
      {errors.unprintable && <UnprintableRecords content={errors.unprintable} />}
      {askedCount !== null && <PrintChoiceQuestion count={askedCount} choice={choice} onChoice={onChoice} />}
      {errors.versionConflict && (
        <Button type="button" variant="outline" className="min-h-11" data-action-exempt="ui-state" onClick={onReload}>
          {t('customFields.dialog.reload')}
        </Button>
      )}
    </>
  )
}
