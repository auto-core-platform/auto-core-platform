import type { ReactNode } from 'react'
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
  allowedRates: readonly number[]
  onChange: (updates: Partial<BillLine>) => void
  /** Shown below the tax code. */
  note?: ReactNode
}

export function PurchaseBillTaxCells({ line, allowedRates, onChange, note }: Props) {
  const { t } = useTranslation('finance')
  const labels = taxCodeLabel(t)
  return (
    <>
      <TableCell data-label={t('columns.taxPercent')} className="@3xl:min-w-[7rem] @max-3xl:p-0 @max-3xl:before:mb-1 @max-3xl:before:block @max-3xl:before:text-xs @max-3xl:before:text-muted-foreground @max-3xl:before:content-[attr(data-label)]">
        <select
          className={`${mobileNativeSelectClass} min-h-11`}
          aria-label={t('columns.taxPercent')}
          value={line.taxRate}
          onChange={(event) => onChange({ taxRate: Number(event.target.value) })}
        >
          {taxRateOptions(line.taxRate, line.taxCode, allowedRates).map((rate) => (
            <option key={rate} value={rate}>
              {rate} %
            </option>
          ))}
        </select>
      </TableCell>
      <TableCell data-label={t('columns.taxCode')} className="@3xl:min-w-[12rem] @max-3xl:col-span-3 @max-3xl:p-0 @max-3xl:before:mb-1 @max-3xl:before:block @max-3xl:before:text-xs @max-3xl:before:text-muted-foreground @max-3xl:before:content-[attr(data-label)]">
        <div className="flex flex-wrap items-center gap-2">
          <select
            className={`${mobileNativeSelectClass} min-h-11`}
            aria-label={t('columns.taxCode')}
            value={line.taxCode}
            onChange={(event) => onChange(taxCodeUpdates(event.target.value as PurchaseTaxCode, line.exportTaxRate))}
          >
            {TAX_CODES.map((code) => (
              <option key={code} value={code}>
                {labels[code]}
              </option>
            ))}
          </select>
          {allowedRates.includes(19) && (line.taxCode === 'INTRA_COMMUNITY' || line.taxCode === 'REVERSE_CHARGE') ? (
            <select
              className={`${mobileNativeSelectClass} min-h-11`}
              aria-label={t('columns.exportTaxRate')}
              value={line.exportTaxRate ?? ''}
              onChange={(event) => onChange({ exportTaxRate: Number(event.target.value) as 19 | 7 })}
            >
              {line.exportTaxRate == null ? (
                <option value="" disabled>
                  {t('columns.exportTaxRateUnset')}
                </option>
              ) : null}
              {[19, 7].map((rate) => (
                <option key={rate} value={rate}>
                  {rate} %
                </option>
              ))}
            </select>
          ) : null}
        </div>
        {note}
      </TableCell>
    </>
  )
}
