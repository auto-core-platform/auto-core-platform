import { useState } from 'react'
import { Check, ChevronsUpDown, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { getCustomerListRowLabel } from '@/features/actions/customer-row-actions'
import { useCustomerPickerSearch } from '@/components/customers/use-customer-picker-search'
import { useCommandFirstHit } from '@/components/ui/use-search-hits'
import { cn } from '@/lib/utils'

type EstimateCustomerPickerProps = {
  customerId: string
  customerName: string
  onChange: (customer: { id: string; name: string } | null) => void
  /** Button text while no customer is chosen; the list filter says "all customers". */
  emptyLabel?: string
}

/** Searches customers on the server while typing; the chosen one is shown by name and can be cleared. */
export function EstimateCustomerPicker({ customerId, customerName, onChange, emptyLabel }: EstimateCustomerPickerProps) {
  const { t } = useTranslation('workshop')
  const [open, setOpen] = useState(false)
  const { input, setInput, customers, isLoading, settled } = useCustomerPickerSearch(open)
  const firstHit = useCommandFirstHit(customers.map((customer) => customer.id), settled)

  return (
    <div className="flex min-w-0 items-center gap-1">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="outline"
            role="combobox"
            aria-expanded={open}
            aria-label={t('estimateList.filters.customer')}
            className="min-w-0 flex-1 justify-between max-sm:min-h-11 sm:w-56 sm:flex-none"
          >
            <span className="truncate">{customerId ? customerName : (emptyLabel ?? t('estimateList.filters.customerAll'))}</span>
            <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-[min(20rem,calc(100vw-2rem))] p-0" align="start">
          <Command shouldFilter={false} {...firstHit}>
            <CommandInput
              value={input}
              onValueChange={setInput}
              placeholder={t('estimateList.filters.customerSearch')}
            />
            <CommandList>
              <CommandEmpty>
                {isLoading ? t('estimateList.filters.customerLoading') : t('estimateList.filters.customerEmpty')}
              </CommandEmpty>
              <CommandGroup>
                {customers.map((customer) => (
                  <CommandItem
                    key={customer.id}
                    value={customer.id}
                    onSelect={() => {
                      onChange({ id: customer.id, name: getCustomerListRowLabel(customer) })
                      setOpen(false)
                    }}
                  >
                    <Check className={cn('mr-2 h-4 w-4', customer.id === customerId ? 'opacity-100' : 'opacity-0')} />
                    <span className="truncate">{getCustomerListRowLabel(customer)}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {customerId ? (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="shrink-0"
          aria-label={t('estimateQuote.customerRemove')}
          onClick={() => onChange(null)}
        >
          <X className="h-4 w-4" />
        </Button>
      ) : null}
    </div>
  )
}
