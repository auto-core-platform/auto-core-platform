import { useTranslation } from 'react-i18next'
import type { ReceivableRow } from '@/api/receivables'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { formatIsoDateOnly } from '@/lib/format'

/** The mark of an open item with its note and end date, and the button that sets or changes it. */
export function ReceivableFlagCell({ row, onFlag }: { row: ReceivableRow; onFlag?: (row: ReceivableRow) => void }) {
  const { t } = useTranslation('finance')
  const { flag } = row
  const number = row.invoiceNumber ?? t('receivables.draftNumber')
  return (
    <div className='flex flex-col items-start gap-1' data-testid='receivable-flag'>
      {flag ? (
        <>
          <Badge variant='outline'>{t(`receivables.flag.kinds.${flag.kind}`)}</Badge>
          {flag.until ? (
            <span className='text-xs text-muted-foreground'>{t('receivables.flag.untilDate', { date: formatIsoDateOnly(flag.until) })}</span>
          ) : null}
          {flag.note ? <span className='max-w-56 break-words text-xs'>{flag.note}</span> : null}
        </>
      ) : null}
      {onFlag ? (
        <Button
          type='button'
          variant='ghost'
          className='min-h-11 px-2'
          data-action-id={ENTITY_ACTION_IDS.receivableSetFlag}
          aria-label={t(flag ? 'receivables.flag.editFor' : 'receivables.flag.addFor', { number })}
          onClick={(event) => {
            event.stopPropagation()
            onFlag(row)
          }}
        >
          {t(flag ? 'receivables.flag.edit' : 'receivables.flag.add')}
        </Button>
      ) : flag ? null : (
        <span>–</span>
      )}
    </div>
  )
}
