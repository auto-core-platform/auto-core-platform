import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import type { BadDebtPreview } from '@/api/useBadDebts'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency } from '@/lib/format'

type Read = { data: BadDebtPreview | undefined; error: unknown; refetch: () => unknown }

function PreviewError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const { t } = useTranslation('finance')
  return (
    <div className="space-y-1">
      <p role="alert" className="text-sm text-destructive">{getErrorMessage(error, t('badDebt.previewFailed'))}</p>
      <Button type="button" variant="outline" size="sm" className="min-h-11" data-action-exempt="ui-state" onClick={onRetry}>
        {t('settlement.payments.retry')}
      </Button>
    </div>
  )
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt>{label}</dt>
      <dd className="shrink-0 font-medium tabular-nums">{formatCurrency(Number(value))}</dd>
    </div>
  )
}

/** Loss and VAT correction as the server splits them; the web never computes VAT. */
export function BadDebtPreviewPanel({ base, split, asked }: { base: Read; split: Read; asked: boolean }) {
  const { t } = useTranslation('finance')
  const failed = [base, split].find((read) => read.error)
  if (failed) return <PreviewError error={failed.error} onRetry={() => void failed.refetch()} />
  const figures = split.data
  if (!base.data || (asked && !figures)) return <p className="text-sm text-muted-foreground">{t('badDebt.loading')}</p>
  if (!asked || !figures?.net || !figures.tax) return null
  return (
    <dl className="space-y-1 rounded-md border p-3 text-sm" data-testid="bad-debt-preview">
      <Figure label={t('badDebt.loss')} value={figures.net} />
      <Figure label={t('badDebt.taxCorrection')} value={figures.tax} />
    </dl>
  )
}
