import { useTranslation } from 'react-i18next'
import { InfoHint } from '@/components/ui/info-hint'
import { formatCurrency, formatQuantityLocalized } from '@/lib/format'
import { findingLinesTotalNet, type FindingLine } from '@/lib/mechanic-finding-lines'

type MechanicFindingLinesProps = {
  lines: FindingLine[]
  testId: string
  /** False where no "Genehmigen" button stands next to the lines and accepting adds them. */
  showApproveNote?: boolean
}

/** Proposed positions of a finding: quantity, text and net price. */
export function MechanicFindingLines({ lines, testId, showApproveNote = true }: MechanicFindingLinesProps) {
  const { t, i18n } = useTranslation('workshop')
  if (lines.length === 0) return null
  return (
    <section className='space-y-1' data-testid={testId} aria-label={t('mechanicFinding.lines.title')}>
      <div className='flex items-center gap-1'>
        <h4 className='text-sm font-medium text-foreground'>{t('mechanicFinding.lines.title')}</h4>
        {showApproveNote && (
          <InfoHint label={t('mechanicFinding.lines.hintLabel')}>{t('mechanicFinding.lines.approveNote')}</InfoHint>
        )}
      </div>
      <ul className='divide-y divide-border text-sm'>
        {lines.map((line, index) => (
          <li key={`${line.itemNo}-${index}`} className='flex items-baseline justify-between gap-3 py-1'>
            <span className='min-w-0 break-words'>
              {formatQuantityLocalized(line.qty, i18n.language)} × {line.description}
              <span className='block text-xs text-muted-foreground'>
                {t('mechanicFinding.lines.unitPrice', { price: formatCurrency(line.unitPrice) })}
              </span>
            </span>
            <span className='shrink-0 tabular-nums'>{formatCurrency(line.qty * line.unitPrice)}</span>
          </li>
        ))}
      </ul>
      <p className='text-right text-sm font-medium tabular-nums'>
        {t('mechanicFinding.lines.total', { total: formatCurrency(findingLinesTotalNet(lines)) })}
      </p>
    </section>
  )
}
