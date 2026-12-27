import { useTranslation } from 'react-i18next'
import {
  useNotExportedControlSums,
  type NotExportedControlSum,
  type NotExportedPeriod,
} from '@/api/useAccountingExportNotExported'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { InfoHint } from '@/components/ui/info-hint'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency, formatIsoDatePartsLocalized } from '@/lib/format/display'

const differs = (sum: NotExportedControlSum) => Number(sum.difference) !== 0

/** True only once the totals are loaded and every one fits. */
export function useControlSumsFit(period: NotExportedPeriod): boolean {
  const sums = useNotExportedControlSums(period).data
  return sums !== undefined && !sums.some(differs)
}

/** Per bank account and month: what the bank received against what is exported or listed (AUT-4673). */
export function NotExportedControlSums(period: NotExportedPeriod) {
  const { t } = useTranslation('finance')
  const sums = useNotExportedControlSums(period)

  if (sums.error) {
    return (
      <Alert variant="destructive">
        <AlertDescription>
          {getErrorMessage(sums.error, t('accountingExportReadiness.notExported.controlSum.loadError'))}
        </AlertDescription>
      </Alert>
    )
  }
  if (!sums.data?.length) return null

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 pt-2">
        <h3 className="font-semibold">{t('accountingExportReadiness.notExported.controlSum.title')}</h3>
        <InfoHint label={t('accountingExportReadiness.notExported.controlSum.hintLabel')}>
          {t('accountingExportReadiness.notExported.controlSum.info')}
        </InfoHint>
      </div>
      <ul className="space-y-2">
        {sums.data.map((sum) => (
          <ControlSumCard key={`${sum.month}.${sum.iban}`} sum={sum} />
        ))}
      </ul>
    </div>
  )
}

/** Groups of four, so a long account number wraps between groups. */
const groupedIban = (iban: string) => iban.replace(/(.{4})(?=.)/g, '$1 ')

const AMOUNTS = ['received', 'exported', 'notExported', 'difference'] as const

function ControlSumCard({ sum }: { sum: NotExportedControlSum }) {
  const { t, i18n } = useTranslation('finance')
  const month = formatIsoDatePartsLocalized(`${sum.month}-01`, i18n.language, { month: 'long', year: 'numeric' })
  const mismatch = differs(sum)
  return (
    <li className="rounded-md border bg-card p-3" data-testid={`control-sum-${sum.month}.${sum.iban}`}>
      <p className="font-medium">{`${month} · ${groupedIban(sum.iban)}`}</p>
      <dl className="mt-1 text-sm tabular-nums">
        {AMOUNTS.map((amount) => (
          <div
            key={amount}
            className={`flex justify-between gap-4 ${amount === 'difference' && mismatch ? 'font-medium text-destructive' : ''}`}
          >
            <dt>{t(`accountingExportReadiness.notExported.controlSum.${amount}`)}</dt>
            <dd>{formatCurrency(sum[amount])}</dd>
          </div>
        ))}
      </dl>
      {mismatch ? (
        <p role="alert" className="mt-1 text-sm text-destructive">
          {t('accountingExportReadiness.notExported.controlSum.mismatch')}
        </p>
      ) : null}
    </li>
  )
}
