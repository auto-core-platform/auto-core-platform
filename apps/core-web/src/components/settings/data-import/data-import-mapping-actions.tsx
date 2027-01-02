import { useTranslation } from 'react-i18next'
import { Loader2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'

import type { DataImportMappingStepProps } from './data-import-mapping-step'
import { DataImportNumberFormat } from './data-import-number-format'

type DataImportMappingActionsProps = Pick<
  DataImportMappingStepProps,
  'numberFormat' | 'canRunDryRun' | 'isDryRunPending' | 'onBack' | 'onRunDryRun'
>  & { brandMissing?: boolean; dateMissing?: boolean }

/** Back and dry-run buttons of the mapping step, with the number-format question that blocks the run. */
export function DataImportMappingActions(props: DataImportMappingActionsProps) {
  const { t } = useTranslation('settings')
  const { question, isUnanswered, choose } = props.numberFormat
  const reason = isUnanswered
    ? t('dataImport.numberFormat.reason')
    : props.brandMissing
      ? t('dataImport.mapping.options.fileBrandReason')
      : props.dateMissing
        ? t('dataImport.mapping.options.cutoverDateReason')
        : null

  return (
    <>
      {question ? <DataImportNumberFormat question={question} onChoose={choose} /> : null}

      <div className="flex flex-wrap items-start gap-2">
        <Button type="button" variant="outline" onClick={props.onBack}>
          {t('dataImport.mapping.back')}
        </Button>
        <div className="space-y-1">
          <Button
            type="button"
            disabled={!props.canRunDryRun || isUnanswered || props.brandMissing || props.dateMissing}
            aria-describedby={disabledReasonDescribedBy('import-dry-run-reason', reason)}
            onClick={props.onRunDryRun}
          >
            {props.isDryRunPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            {t('dataImport.mapping.runDryRun')}
          </Button>
          <DisabledReason id="import-dry-run-reason" reason={reason} />
        </div>
      </div>
    </>
  )
}
