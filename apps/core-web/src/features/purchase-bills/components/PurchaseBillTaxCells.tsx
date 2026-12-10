import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { TableCell } from '@/components/ui/table'
import { mobileNativeSelectClass } from '@/lib/mobile-field-text'
import { TAX_CODES, taxCodeUpdates, taxRateOptions } from '../bill-utils'
import type { BillLine, PurchaseTaxCode } from '../types'

const taxCodeLabel = (t: TFunction<'finance'>): Record<PurchaseTaxCode, string> => ({
  DOMESTIC: t('purchaseBills.taxCode.DOMESTIC'),
  INTRA_COMMUNITY: t('purchaseBills.taxCode.INTRA_COMMUNITY'),
  REVERSE_CHARGE: t('purchaseBills.taxCode.REVERSE_CHARGE'),
  THIRD_COUNTRY: t('purchaseBills.taxCode.THIRD_COUNTRY'),
})

interface Props {
  line: BillLine
  onChange: (updates: Partial<BillLine>) => void
}

export function PurchaseBillTaxCells({ line, onChange }: Props) {
  const { t } = useTranslation('finance')
  const labels = taxCodeLabel(t)
  return (
    <>
      <TableCell className="min-w-[7rem]">
        <select
          className={`${mobileNativeSelectClass} min-h-11`}
          aria-label={t('columns.taxPercent')}
          value={line.taxRate}
          onChange={(event) => onChange({ taxRate: Number(event.target.value) })}
        >
          {taxRateOptions(line.taxRate).map((rate) => (
            <option key={rate} value={rate}>
              {rate} %
            </option>
          ))}
        </select>
      </TableCell>
      <TableCell className="min-w-[12rem]">
        <select
          className={`${mobileNativeSelectClass} min-h-11`}
          aria-label={t('columns.taxCode')}
          value={line.taxCode}
          onChange={(event) => onChange(taxCodeUpdates(event.target.value as PurchaseTaxCode))}
        >
          {TAX_CODES.map((code) => (
            <option key={code} value={code}>
              {labels[code]}
            </option>
          ))}
        </select>
      </TableCell>
    </>
  )
}
