import { useTranslation } from 'react-i18next'
import { CircleAlert, CircleCheck, CircleDashed, ListChecks, type LucideIcon } from 'lucide-react'
import type { BankMatchQuality } from '@/api/useBankReconciliation'
import { Button } from '@/components/ui/button'
import { InfoHint } from '@/components/ui/info-hint'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { cn } from '@/lib/utils'
import type { BankBulkMatch } from '@/pages/finance/useBankBulkMatch'

const ICONS: Record<BankMatchQuality, { icon: LucideIcon; className: string }> = {
  UNAMBIGUOUS: { icon: CircleCheck, className: 'text-foreground' },
  REVIEW: { icon: CircleAlert, className: 'text-muted-foreground' },
  NONE: { icon: CircleDashed, className: 'text-muted-foreground' },
}

const FILTERS = ['', 'UNAMBIGUOUS', 'REVIEW', 'NONE'] as const

export function MatchQualityIcon({ quality }: { quality: BankMatchQuality | undefined }) {
  const { t } = useTranslation('finance')
  if (!quality) return null
  const { icon: Icon, className } = ICONS[quality]
  const label = t(`bankReconciliation.match.${quality}`)
  return (
    <span className="shrink-0" title={label} data-match-quality={quality}>
      <Icon className={cn('h-4 w-4', className)} aria-hidden="true" />
      <span className="sr-only">{label}</span>
    </span>
  )
}

/** Above the open list: how many payments are unambiguous, the bulk review and the quality filter. */
export function BankMatchToolbar({
  bulk,
  match,
  onMatchChange,
}: {
  bulk: BankBulkMatch
  match: BankMatchQuality | ''
  onMatchChange: (match: BankMatchQuality | '') => void
}) {
  const { t } = useTranslation('finance')
  return (
    <div className="mb-4 space-y-3">
      {bulk.unambiguousCount > 0 ? (
        <div className="flex flex-wrap items-center gap-3" data-testid="bank-bulk-summary">
          <p className="text-sm font-medium tabular-nums">
            {t('bankReconciliation.bulk.summary', { count: bulk.unambiguousCount, total: bulk.total })}
          </p>
          {bulk.canReview ? (
            <Button
              className="max-sm:min-h-11"
              data-action-id={ENTITY_ACTION_IDS.bankTransactionReviewMatches}
              onClick={bulk.review}
            >
              <ListChecks className="mr-2 h-4 w-4" aria-hidden="true" />
              {t('bankReconciliation.bulk.review')}
            </Button>
          ) : null}
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t('bankReconciliation.match.label')}>
        {FILTERS.map((filter) => (
          <Button
            key={filter || 'all'}
            type="button"
            size="sm"
            variant={match === filter ? 'default' : 'outline'}
            aria-pressed={match === filter}
            className="max-sm:min-h-11"
            data-action-exempt="ui-state"
            onClick={() => onMatchChange(filter)}
          >
            {t(`bankReconciliation.match.${filter || 'all'}`)}
          </Button>
        ))}
        <InfoHint label={t('bankReconciliation.match.hintLabel')}>{t('bankReconciliation.match.rule')}</InfoHint>
      </div>
    </div>
  )
}
