import { useTranslation } from 'react-i18next'

import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { formatNumber } from '@/lib/format'

export type PriceLossAcceptance = {
  acceptAll: boolean
  acceptedRowNumbers: number[]
  onAcceptAllChange: (checked: boolean) => void
  onToggleRow: (rowNo: number, accepted: boolean) => void
}

/** Confirmation of all rows priced below cost or without markup. */
export function DataImportLossAcceptance(props: PriceLossAcceptance & { count: number }) {
  const { t } = useTranslation(['settings', 'common'])
  if (props.count === 0) {
    return null
  }
  const confirmedRows = props.acceptedRowNumbers.length
  return (
    <div className="flex flex-wrap items-center gap-2 p-3 bg-muted/50 border rounded-md text-sm">
      <Label className="flex min-h-11 cursor-pointer items-center gap-2">
        <Checkbox
          id="step4-accept-price-losses"
          checked={props.acceptAll}
          onCheckedChange={(checked) => props.onAcceptAllChange(checked === true)}
        />
        {t('dataImport.dryRun.priceLosses.accept', { count: props.count })}
      </Label>
      <span className="text-xs text-muted-foreground">
        {!props.acceptAll && confirmedRows > 0
          ? t('dataImport.dryRun.priceLosses.acceptedRows', { rows: formatNumber(confirmedRows) })
          : ''}
      </span>
    </div>
  )
}
