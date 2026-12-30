import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { hasReceivablesFilter, RECEIVABLE_FLAG_KINDS, type ReceivablesFilter } from '@/lib/receivables-filter'
import { ReceivablesDunningFilters } from './dunning/receivables-dunning-filters'
import { useDunningVisible } from './dunning/use-dunning-visible'
import { ReceivablesScopeFilters } from './receivables-scope-filters'
import { ReceivablesSearchField } from './receivables-search-field'

const ALL = 'all'
const AMOUNT = /^\d{1,10}([.,]\d{1,2})?$/

type Props = {
  filter: ReceivablesFilter
  onChange: (filter: ReceivablesFilter) => void
  /** Typing replaces the history entry instead of adding one per pause. */
  onSearchChange: (search: string | undefined) => void
}

/** Minimum open amount; applied once the text is a valid amount, an empty field clears it. */
function MinOutstandingField({ value, onChange }: { value: string | undefined; onChange: (value: string | undefined) => void }) {
  const { t } = useTranslation('finance')
  const [draft, setDraft] = useState(value ?? '')
  useEffect(() => setDraft(value ?? ''), [value])
  const invalid = draft !== '' && !AMOUNT.test(draft)
  return (
    <div className='space-y-1'>
      <Input data-list-filter
        inputMode='decimal'
        className='min-h-11 w-full sm:w-36'
        aria-label={t('receivables.filters.minOutstanding')}
        placeholder={t('receivables.filters.minOutstanding')}
        aria-invalid={invalid || undefined}
        value={draft}
        onChange={(event) => {
          const text = event.target.value.trim()
          setDraft(text)
          if (text === '') onChange(undefined)
          else if (AMOUNT.test(text)) onChange(text.replace(',', '.'))
        }}
      />
      {invalid ? <p role='alert' className='text-xs text-destructive'>{t('receivables.filters.invalidAmount')}</p> : null}
    </div>
  )
}

export function ReceivablesFilterBar({ filter, onChange, onSearchChange }: Props) {
  const { t } = useTranslation('finance')
  const showDunning = useDunningVisible()
  // A reset remounts the search box, so text that is still waiting for its pause is dropped too.
  const [resets, setResets] = useState(0)
  const reset = () => {
    setResets(resets + 1)
    onChange({})
  }
  const patch = (next: Partial<ReceivablesFilter>) => onChange({ ...filter, ...next })
  return (
    <div role='group' aria-label={t('receivables.filters.region')} className='flex flex-wrap items-start gap-2'>
      <ReceivablesSearchField key={resets} value={filter.search ?? ''} onChange={onSearchChange} />
      <ReceivablesScopeFilters filter={filter} onPatch={patch} />
      <Button
        type='button'
        variant={filter.overdueOnly ? 'default' : 'outline'}
        className='min-h-11'
        aria-pressed={Boolean(filter.overdueOnly)}
        onClick={() => patch({ overdueOnly: filter.overdueOnly ? undefined : true })}
      >
        {t('receivables.filters.overdueOnly')}
      </Button>
      <Button
        type='button'
        variant={filter.creditOnly ? 'default' : 'outline'}
        className='min-h-11'
        aria-pressed={Boolean(filter.creditOnly)}
        onClick={() => patch({ creditOnly: filter.creditOnly ? undefined : true })}
      >
        {t('receivables.filters.creditOnly')}
      </Button>
      <Button
        type='button'
        variant={filter.followUpDue ? 'default' : 'outline'}
        className='min-h-11'
        aria-pressed={Boolean(filter.followUpDue)}
        data-action-exempt='ui-state'
        onClick={() => patch({ followUpDue: filter.followUpDue ? undefined : true })}
      >
        {t('receivables.filters.followUpDue')}
      </Button>
      <Select
        value={filter.customerType ?? ALL}
        onValueChange={(value) => patch({ customerType: value === 'PRIVATE' || value === 'COMPANY' ? value : undefined })}
      >
        <SelectTrigger className='min-h-11 w-full sm:w-40' aria-label={t('receivables.filters.customerType')}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{t('receivables.filters.allTypes')}</SelectItem>
          <SelectItem value='PRIVATE'>{t('receivables.filters.PRIVATE')}</SelectItem>
          <SelectItem value='COMPANY'>{t('receivables.filters.COMPANY')}</SelectItem>
        </SelectContent>
      </Select>
      <Select
        value={filter.flag ?? ALL}
        onValueChange={(value) => patch({ flag: RECEIVABLE_FLAG_KINDS.find((kind) => kind === value) })}
      >
        <SelectTrigger className='min-h-11 w-full sm:w-44' aria-label={t('receivables.filters.flag')}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{t('receivables.filters.allFlags')}</SelectItem>
          {RECEIVABLE_FLAG_KINDS.map((kind) => (
            <SelectItem key={kind} value={kind}>
              {t(`receivables.flag.kinds.${kind}`)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <MinOutstandingField value={filter.minOutstanding} onChange={(minOutstanding) => patch({ minOutstanding })} />
      <div className='w-full sm:w-44'>
        <span className='text-xs text-muted-foreground'>{t('receivables.filters.dueFrom')}</span>
        <DateField
          value={filter.dueFrom ?? ''}
          onChange={(value) => patch({ dueFrom: value || undefined })}
          aria-label={t('receivables.filters.dueFrom')}
        />
      </div>
      <div className='w-full sm:w-44'>
        <span className='text-xs text-muted-foreground'>{t('receivables.filters.dueTo')}</span>
        <DateField
          value={filter.dueTo ?? ''}
          onChange={(value) => patch({ dueTo: value || undefined })}
          aria-label={t('receivables.filters.dueTo')}
        />
      </div>
      {showDunning ? <ReceivablesDunningFilters filter={filter} onPatch={patch} /> : null}
      {filter.customerId ? (
        <span className='inline-flex min-h-11 items-center rounded-md border px-3 text-sm'>{t('receivables.filters.customerActive')}</span>
      ) : null}
      {hasReceivablesFilter(filter) ? (
        <Button type='button' variant='ghost' className='min-h-11' onClick={reset}>
          {t('receivables.filters.reset')}
        </Button>
      ) : null}
    </div>
  )
}
