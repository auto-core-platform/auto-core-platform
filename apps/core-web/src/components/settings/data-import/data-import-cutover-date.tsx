import { useTranslation } from 'react-i18next'

import { DateField } from '@/components/ui/date-field'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'

/** Opening stock: the day the stock counts from. The dry run needs it. */
export function DataImportCutoverDate(props: {
  value: string
  onChange: (iso: string) => void
  /** True while the typed text is no date, so the run does not use the date typed before. */
  onInvalidChange: (invalid: boolean) => void
}) {
  const { t } = useTranslation('settings')
  return (
    <div className="max-w-xs space-y-2">
      <div className="flex items-center gap-2">
        <Label htmlFor="import-cutover-date">{t('dataImport.mapping.options.cutoverDate')} *</Label>
        <InfoHint label={t('dataImport.mapping.options.cutoverDateHintLabel')}>
          {t('dataImport.mapping.options.cutoverDateHint')}
        </InfoHint>
      </div>
      <DateField
        id="import-cutover-date"
        required
        value={props.value}
        onChange={props.onChange}
        onInvalidChange={props.onInvalidChange}
      />
    </div>
  )
}
