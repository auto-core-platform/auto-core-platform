import { useState } from 'react'
import { Check, ChevronsUpDown } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { LegacyOpenItemList } from '@/api/useLegacyOpenItems'
import { Button } from '@/components/ui/button'
import {
  Command,
  CommandEmpty,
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

/** Matches the typed text against the keywords only; the item value is an id and must not take part. */
export function matchesCustomerKeywords(_itemValue: string, search: string, keywords: string[] = []) {
  const needle = search.trim().toLowerCase()
  if (!needle) return 1
  return keywords.some((keyword) => keyword.toLowerCase().includes(needle)) ? 1 : 0
}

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

/** Searchable customer filter: typing narrows the options by first name, last name or company. */
export function LegacyOpenItemCustomerCombobox({
  value,
  onChange,
  customers,
}: {
  value: string
  onChange: (value: string) => void
  customers: LegacyOpenItemList['customers']
}) {
  const { t } = useTranslation('finance')
  const [open, setOpen] = useState(false)
  const selected = customers.find((customer) => customer.customer_id === value)
  const select = (next: string) => {
    onChange(next)
    setOpen(false)
  }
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
          <span className='truncate'>{selected?.customer_name ?? t('legacyOpenItems.allCustomers')}</span>
          <ChevronsUpDown className='ml-2 h-4 w-4 shrink-0 opacity-50' />
        </Button>
      </PopoverTrigger>
      <PopoverContent className='w-[--radix-popover-trigger-width] min-w-64 p-0' align='start'>
        <Command filter={matchesCustomerKeywords}>
          <CommandInput placeholder={t('legacyOpenItems.customerSearchPlaceholder')} />
          <CommandList>
            <CommandEmpty>{t('legacyOpenItems.customerEmpty')}</CommandEmpty>
            <CommandGroup>
              <CommandItem value={ALL_CUSTOMERS} keywords={[t('legacyOpenItems.allCustomers')]} onSelect={() => select(ALL_CUSTOMERS)}>
                <Check className={cn('mr-2 h-4 w-4', value === ALL_CUSTOMERS ? 'opacity-100' : 'opacity-0')} />
                {t('legacyOpenItems.allCustomers')}
              </CommandItem>
              {customers.map((customer) => (
                <CommandItem
                  key={customer.customer_id}
                  value={customer.customer_id}
                  keywords={[customer.customer_name]}
                  onSelect={() => select(customer.customer_id)}
                >
                  <Check className={cn('mr-2 h-4 w-4', value === customer.customer_id ? 'opacity-100' : 'opacity-0')} />
                  {customer.customer_name}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
