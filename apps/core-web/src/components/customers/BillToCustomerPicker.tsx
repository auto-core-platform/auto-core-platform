import { useEffect, useState } from 'react'
import { Check, ChevronsUpDown, X } from 'lucide-react'

import { useCustomers } from '@/api/customers'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { getCustomerListRowLabel } from '@/features/actions/customer-row-actions'
import { cn } from '@/lib/utils'

const SEARCH_DEBOUNCE_MS = 300
const PICKER_PAGE_SIZE = 10

export type BillToCustomerPickerLabels = {
  none: string
  search: string
  loading: string
  empty: string
  clear: string
  ariaLabel: string
}

export type BillToCustomerPickerProps = {
  value: { id: string; name: string } | null
  labels: BillToCustomerPickerLabels
  /** The customer the payer is chosen for: it never appears in the results (no self bill-to). */
  excludeId?: string
  disabled?: boolean
  testId?: string
  onChange: (customer: { id: string; name: string } | null) => void
}

/** Searches the tenant's customers while typing and picks one as payer; the pick can be cleared again. */
export function BillToCustomerPicker({ value, labels, excludeId, disabled, testId, onChange }: BillToCustomerPickerProps) {
  const [open, setOpen] = useState(false)
  const [input, setInput] = useState('')
  const [search, setSearch] = useState('')

  useEffect(() => {
    const timeout = setTimeout(() => setSearch(input.trim()), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timeout)
  }, [input])

  const { data, isLoading } = useCustomers(
    { page: 1, pageSize: PICKER_PAGE_SIZE, search: search || undefined, filters: [] },
    { enabled: open },
  )
  const customers = (data?.data ?? []).filter((customer) => customer.id !== excludeId)

  return (
    <div className="flex min-w-0 items-center gap-1" data-testid={testId}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="outline"
            role="combobox"
            aria-expanded={open}
            aria-label={labels.ariaLabel}
            disabled={disabled}
            className="min-h-11 min-w-0 flex-1 justify-between sm:min-h-9"
          >
            <span className="truncate">{value ? value.name : labels.none}</span>
            <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-[min(20rem,calc(100vw-2rem))] p-0" align="start">
          <Command shouldFilter={false}>
            <CommandInput value={input} onValueChange={setInput} placeholder={labels.search} />
            <CommandList>
              <CommandEmpty>{isLoading ? labels.loading : labels.empty}</CommandEmpty>
              <CommandGroup>
                {customers.map((customer) => (
                  <CommandItem
                    key={customer.id}
                    value={customer.id}
                    className="min-h-11 sm:min-h-0"
                    onSelect={() => {
                      onChange({ id: customer.id, name: getCustomerListRowLabel(customer) })
                      setOpen(false)
                    }}
                  >
                    <Check className={cn('mr-2 h-4 w-4', customer.id === value?.id ? 'opacity-100' : 'opacity-0')} />
                    <span className="truncate">{getCustomerListRowLabel(customer)}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {value && !disabled ? (
        <Button
          variant="ghost"
          size="icon"
          className="min-h-11 min-w-11 shrink-0 sm:min-h-9 sm:min-w-9"
          aria-label={labels.clear}
          onClick={() => onChange(null)}
        >
          <X className="h-4 w-4" />
        </Button>
      ) : null}
    </div>
  )
}
