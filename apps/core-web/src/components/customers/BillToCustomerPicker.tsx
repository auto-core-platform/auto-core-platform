import { useState } from 'react'
import { Check, ChevronsUpDown, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { getCustomerListRowLabel } from '@/features/actions/customer-row-actions'
import { cn } from '@/lib/utils'
import { useCustomerPickerSearch } from './use-customer-picker-search'

export type BillToCustomerPickerLabels = {
  none: string
  search: string
  loading: string
  empty: string
  /** Name of the clear button; not needed with `noneInList`. */
  clear?: string
  ariaLabel: string
}

export type BillToCustomerPickerProps = {
  value: { id: string; name: string } | null
  labels: BillToCustomerPickerLabels
  /** The customer the payer is chosen for: it never appears in the results (no self bill-to). */
  excludeId?: string
  disabled?: boolean
  required?: boolean
  testId?: string
  /** AUT-4587: offered first; the general list appears once a term is typed. */
  suggestions?: ReadonlyArray<{ id: string; name: string }>
  /** False hides the clear button for a value that is only proposed. */
  clearable?: boolean
  /** Offers `labels.none` as the first entry of the list instead of the clear button beside the field. */
  noneInList?: boolean
  onChange: (customer: { id: string; name: string } | null) => void
}

function PickerOption({ value, label, selected, onSelect }: { value: string; label: string; selected: boolean; onSelect: () => void }) {
  return (
    <CommandItem value={value} className="min-h-11 sm:min-h-0" onSelect={onSelect}>
      <Check className={cn('mr-2 h-4 w-4', selected ? 'opacity-100' : 'opacity-0')} />
      <span className="truncate">{label}</span>
    </CommandItem>
  )
}

/** The "none" entry keeps CommandEmpty away, so loading needs its own row. */
function LoadingRow({ label }: { label: string }) {
  return (
    <div role="status" className="px-2 py-1.5 text-sm text-muted-foreground">
      {label}
    </div>
  )
}

function PickerEmpty({ loading, labels }: { loading: boolean; labels: BillToCustomerPickerLabels }) {
  return <CommandEmpty>{loading ? labels.loading : labels.empty}</CommandEmpty>
}

function ClearButton({ label, onClear }: { label?: string; onClear: () => void }) {
  return (
    <Button
      // Not a submit: the picker also sits inside forms (AUT-4624).
      type="button"
      variant="ghost"
      size="icon"
      className="min-h-11 min-w-11 shrink-0 sm:min-h-9 sm:min-w-9"
      aria-label={label}
      onClick={onClear}
    >
      <X className="h-4 w-4" />
    </Button>
  )
}

/** Suggestions until something is typed, then all customers. */
function usePickerOptions(open: boolean, excludeId: string | undefined, suggestions: ReadonlyArray<{ id: string; name: string }>) {
  const { input, setInput, customers, isLoading } = useCustomerPickerSearch(open, excludeId)
  const untouched = input.trim() === ''
  const options =
    untouched && suggestions.length > 0
      ? suggestions
      : customers.map((customer) => ({ id: customer.id, name: getCustomerListRowLabel(customer) }))
  return { input, setInput, isLoading, untouched, options }
}

/** Searches the tenant's customers while typing and picks one as payer; the pick can be cleared again. */
export function BillToCustomerPicker({
  value,
  labels,
  excludeId,
  disabled,
  required,
  testId,
  suggestions = [],
  clearable = true,
  noneInList = false,
  onChange,
}: BillToCustomerPickerProps) {
  const [open, setOpen] = useState(false)
  const { input, setInput, isLoading, untouched, options } = usePickerOptions(open, excludeId, suggestions)
  const offersNone = noneInList && untouched
  const canClear = value && clearable && !noneInList && !disabled
  const pick = (next: { id: string; name: string } | null) => {
    onChange(next)
    setOpen(false)
  }

  return (
    <div className="flex min-w-0 items-center gap-1" data-testid={testId}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="outline"
            role="combobox"
            aria-expanded={open}
            aria-label={labels.ariaLabel}
            aria-required={required || undefined}
            disabled={disabled}
            className="min-h-11 min-w-0 flex-1 justify-between sm:min-h-9"
          >
            <span className="truncate">{value?.name ?? labels.none}</span>
            <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-[min(20rem,calc(100vw-2rem))] p-0" align="start">
          <Command shouldFilter={false}>
            <CommandInput value={input} onValueChange={setInput} placeholder={labels.search} />
            <CommandList>
              <PickerEmpty loading={isLoading} labels={labels} />
              <CommandGroup>
                {offersNone && <PickerOption value="none" label={labels.none} selected={!value} onSelect={() => pick(null)} />}
                {offersNone && isLoading && <LoadingRow label={labels.loading} />}
                {options.map((option) => (
                  <PickerOption
                    key={option.id}
                    value={option.id}
                    label={option.name}
                    selected={option.id === value?.id}
                    onSelect={() => pick({ id: option.id, name: option.name })}
                  />
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {canClear && <ClearButton label={labels.clear} onClear={() => onChange(null)} />}
    </div>
  )
}
