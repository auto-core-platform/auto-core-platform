import { useEffect, useState } from 'react'
import { Check, ChevronsUpDown } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useLegacyOpenItemCustomerOptions, type LegacyOpenItemList } from '@/api/useLegacyOpenItems'
import { Button } from '@/components/ui/button'
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cn } from '@/lib/utils'

export const ALL_CUSTOMERS = 'all'
export const ALL_LEGAL_ENTITIES = 'all'

/** Shown from two legal entities on. */
export function LegacyOpenItemLegalEntitySelect({
  value,
  onChange,
  legalEntities,
}: {
  value: string
  onChange: (value: string) => void
  legalEntities: LegacyOpenItemList['legal_entities']
}) {
  const { t } = useTranslation('finance')
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className='min-h-11 w-full sm:w-64' aria-label={t('legacyOpenItems.legalEntityFilter')}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL_LEGAL_ENTITIES} className='min-h-11'>
          {t('legacyOpenItems.allLegalEntities')}
        </SelectItem>
        {legalEntities.map((entity) => (
          <SelectItem key={entity.legal_entity_id} value={entity.legal_entity_id} className='min-h-11'>
            {entity.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

const CUSTOMER_SEARCH_DEBOUNCE_MS = 300

export function LegacyOpenItemSearchInput({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useTranslation('finance')
  return (
    <Input
      type='search'
      className='min-h-11 w-full sm:w-72'
      value={value}
      maxLength={100}
      onChange={(event) => onChange(event.target.value)}
      placeholder={t('legacyOpenItems.searchPlaceholder')}
      aria-label={t('legacyOpenItems.search')}
    />
  )
}

type CustomerSelectProps = { value: string; onSelect: (value: string) => void }

function CustomerOption({ value, onSelect, id, label }: CustomerSelectProps & { id: string; label: string }) {
  return (
    <CommandItem className='min-h-11' value={id} onSelect={() => onSelect(id)}>
      <Check className={cn('mr-2 h-4 w-4', value === id ? 'opacity-100' : 'opacity-0')} />
      {label}
    </CommandItem>
  )
}

/** Mounted only while the popover is open, so nothing is loaded before and the typed text resets on close. */
function CustomerSearchList({ value, onSelect }: CustomerSelectProps) {
  const { t } = useTranslation(['finance', 'common'])
  const [input, setInput] = useState('')
  const [search, setSearch] = useState('')
  useEffect(() => {
    const timer = setTimeout(() => setSearch(input.trim()), input.trim() ? CUSTOMER_SEARCH_DEBOUNCE_MS : 0)
    return () => clearTimeout(timer)
  }, [input])
  const query = useLegacyOpenItemCustomerOptions({ search }, true)
  // Enter picks the highlighted first entry, so only entries that answer the typed text are offered.
  const typed = input.trim()
  const data = typed === search ? query.data : undefined
  return (
    <Command shouldFilter={false}>
      <CommandInput
        value={input}
        onValueChange={setInput}
        maxLength={100}
        placeholder={t('legacyOpenItems.customerSearchPlaceholder')}
      />
      <CommandList>
        <CommandGroup>
          {typed ? null : (
            <CustomerOption value={value} onSelect={onSelect} id={ALL_CUSTOMERS} label={t('legacyOpenItems.allCustomers')} />
          )}
          {data?.options.map((customer) => (
            <CustomerOption
              key={customer.customer_id}
              value={value}
              onSelect={onSelect}
              id={customer.customer_id}
              label={customer.customer_name}
            />
          ))}
        </CommandGroup>
        <CustomerListStatus
          isPending={typed !== search || query.isPending}
          isError={typed === search && query.isError}
          count={data?.options.length}
          hasMore={data?.has_more}
        />
      </CommandList>
    </Command>
  )
}

function CustomerListStatus({
  isPending,
  isError,
  count,
  hasMore,
}: {
  isPending: boolean
  isError: boolean
  count: number | undefined
  hasMore: boolean | undefined
}) {
  const { t } = useTranslation(['finance', 'common'])
  const message = () => {
    if (isError) return t('legacyOpenItems.customersLoadFailed')
    if (isPending) return t('common:shell.loading')
    if (count === 0) return t('legacyOpenItems.customerEmpty')
    return hasMore ? t('legacyOpenItems.moreCustomers') : null
  }
  const text = message()
  return text ? (
    <p role='status' className='px-3 py-2 text-sm text-muted-foreground'>
      {text}
    </p>
  ) : null
}

/** Customer filter searched on the server by first name, last name or company. */
export function LegacyOpenItemCustomerCombobox({
  value,
  selectedName,
  onChange,
}: {
  value: string
  selectedName: string | undefined
  onChange: (value: string) => void
}) {
  const { t } = useTranslation('finance')
  const [open, setOpen] = useState(false)
  const select = (next: string) => {
    onChange(next)
    setOpen(false)
  }
  const label = value === ALL_CUSTOMERS ? t('legacyOpenItems.allCustomers') : (selectedName ?? '…')
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant='outline'
          role='combobox'
          aria-expanded={open}
          aria-label={t('legacyOpenItems.customerFilter')}
          className='min-h-11 w-full justify-between font-normal sm:w-64'
        >
          <span className='truncate'>{label}</span>
          <ChevronsUpDown className='ml-2 h-4 w-4 shrink-0 opacity-50' />
        </Button>
      </PopoverTrigger>
      <PopoverContent className='w-[--radix-popover-trigger-width] min-w-64 p-0' align='start'>
        <CustomerSearchList value={value} onSelect={select} />
      </PopoverContent>
    </Popover>
  )
}
