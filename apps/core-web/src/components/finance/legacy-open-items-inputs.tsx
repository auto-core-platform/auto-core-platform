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
import { cn } from '@/lib/utils'

export const ALL_CUSTOMERS = 'all'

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
        <Command>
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
