import * as React from "react"
import { Check, ChevronsUpDown, Loader2Icon } from "lucide-react"
import { useTranslation } from 'react-i18next'

import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { useCustomers } from "@/api/customers"
import type { Customer } from "@/api/types"
import { CustomerBlockBadge } from '@/components/customers/CustomerBlockBadge'
import { useCommandFirstHit } from '@/components/ui/use-search-hits'
import { LocaleBundleLoadFailed, useLazyNamespaceBundleReady } from '@/lib/i18n'
import { CustomerDialog } from '@/components/customers/CustomerDialog'
import { customerHitDetail, newCustomerValues } from './customer-search-hits'
import { CREATE_CUSTOMER_VALUE, CustomerCreateItem, useCanCreateCustomer } from './CustomerCreateItem'

const CUSTOMER_NAMESPACES = ['customers'] as const

interface CustomerSearchProps {
    value?: Customer | null
    onChange: (customer: Customer | null) => void
    /** A server-confirmed write is in flight: only this button shows it, and it cannot be used again meanwhile. */
    pending?: boolean
    /** Id of a visible label element; names the combobox "<label> <visible button text>". */
    labelledBy?: string
    /** Takes the focus when it mounts and marks itself as the dialog's initial focus target (AUT-1163). */
    initialFocus?: boolean
    /** Offers "create customer" below the hits (needs `customer.create`); the new customer is picked. */
    allowCreate?: boolean
}

const getCustomerName = (customer: Customer) => {
    if (customer.type === 'COMPANY') return customer.company_name
    return `${customer.first_name} ${customer.last_name}`
}

export function CustomerSearch(props: CustomerSearchProps) {
  const { t } = useTranslation('common')
  const { status, retry } = useLazyNamespaceBundleReady(CUSTOMER_NAMESPACES)

  if (status === 'loading') {
    return (
      <p
        className="text-sm text-muted-foreground outline-none"
        data-dialog-autofocus={props.initialFocus ? true : undefined}
        tabIndex={props.initialFocus ? -1 : undefined}
      >
        {t('shell.loading')}
      </p>
    )
  }
  if (status === 'failed') {
    return <LocaleBundleLoadFailed onRetry={retry} />
  }
  if (status !== 'ready') {
    return null
  }

  return <CustomerSearchLoaded {...props} />
}

/** The namespace gate can mount the search after the dialog took its initial focus; claim it only if the user hasn't moved focus elsewhere. */
function useClaimInitialFocus(triggerRef: React.RefObject<HTMLButtonElement | null>, initialFocus: boolean) {
  React.useEffect(() => {
    if (!initialFocus) return
    const trigger = triggerRef.current
    if (!trigger) return
    const active = document.activeElement
    const dialog = trigger.closest('[role="dialog"]')
    if (active && active !== document.body && active !== dialog) return
    trigger.focus()
  }, [initialFocus, triggerRef])
}

type PickerResponse = { data?: unknown; meta?: { total?: number; similar?: boolean } }

function pickerResultOf(response: unknown) {
  if (Array.isArray(response)) return { customers: response as Customer[], total: response.length, similar: false }
  const { data, meta } = (response ?? {}) as PickerResponse
  const customers = Array.isArray(data) ? (data as Customer[]) : []
  return { customers, total: meta?.total ?? customers.length, similar: meta?.similar === true }
}

/** cmdk's own empty line hides as soon as the create item is listed, so say it here too. */
function CustomerSearchNote({ similar, nobody }: { similar: boolean; nobody: boolean }) {
  const { t } = useTranslation('customers')
  if (!similar && !nobody) return null
  return (
    <p className="px-3 pt-2 text-xs text-muted-foreground">
      {t('search.empty')}{similar ? ` ${t('search.similar')}` : null}
    </p>
  )
}

function CustomerSearchLoaded({ value, onChange, pending = false, labelledBy, initialFocus = false, allowCreate = false }: CustomerSearchProps) {
  const { t } = useTranslation('customers')
  const buttonId = React.useId()
  const triggerRef = React.useRef<HTMLButtonElement>(null)
  useClaimInitialFocus(triggerRef, initialFocus)
  const [open, setOpen] = React.useState(false)
  const [search, setSearch] = React.useState("")
  const changeOpen = (next: boolean) => {
    setOpen(next)
    // A reopened list starts empty, never with the last typed text.
    if (!next) setSearch('')
  }
  const { data: customersResponse, isPlaceholderData } = useCustomers({
    page: 1,
    pageSize: 10,
    search: search || undefined,
    filters: [{ field: 'picker', value: 'true' }],
  }, {
    enabled: open,
  })
  const { customers, total, similar } = pickerResultOf(customersResponse)
  const mayCreate = useCanCreateCustomer(allowCreate)
  const settled = !isPlaceholderData && customersResponse !== undefined
  const newName = mayCreate && settled ? search.trim() : ''
  const firstHit = useCommandFirstHit(
    [...customers.map((customer) => customer.id), ...(newName ? [CREATE_CUSTOMER_VALUE] : [])],
    !isPlaceholderData,
    similar ? search : undefined,
  )
  // Kept in state: the dialog resets its form whenever this object changes.
  const [createValues, setCreateValues] = React.useState<Partial<Customer> | null>(null)

  return (
    <>
    <Popover open={open} onOpenChange={changeOpen}>
      <PopoverTrigger asChild>
        <Button
          ref={triggerRef}
          variant="outline"
          role="combobox"
          onKeyDown={(event) => {
            // Typing on the focused trigger starts the search with that character instead of dropping it.
            if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey || event.key === ' ') return
            event.preventDefault()
            setSearch(event.key)
            setOpen(true)
          }}
          data-dialog-autofocus={initialFocus ? true : undefined}
          id={labelledBy ? buttonId : undefined}
          aria-labelledby={labelledBy ? `${labelledBy} ${buttonId}` : undefined}
          aria-expanded={open}
          aria-busy={pending}
          disabled={pending}
          className="w-full justify-between max-sm:min-h-11"
        >
          {value ? getCustomerName(value) : t('search.selectPlaceholder')}
          {pending ? (
            <Loader2Icon aria-hidden="true" className="ml-2 h-4 w-4 shrink-0 animate-spin motion-reduce:animate-none" />
          ) : (
            <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-(--radix-popover-trigger-width) min-w-60 p-0"
        onOpenAutoFocus={(event) => {
          // Radix selects the input text on focus, which would swallow a character typed on the trigger.
          const input = event.currentTarget instanceof HTMLElement ? event.currentTarget.querySelector('input') : null
          if (!input) return
          event.preventDefault()
          input.focus()
          input.setSelectionRange(input.value.length, input.value.length)
        }}
      >
        <Command shouldFilter={false} {...firstHit}>
          <CommandInput placeholder={t('search.searchPlaceholder')} value={search} onValueChange={setSearch} />
          <CommandList>
            <CommandEmpty>{t('search.empty')}</CommandEmpty>
            <CustomerSearchNote similar={similar} nobody={newName !== '' && customers.length === 0} />
            <CommandGroup>
              {customers.map((customer: Customer) => (
                <CommandItem
                  key={customer.id}
                  value={customer.id}
                  className="min-h-11"
                  onSelect={() => {
                    onChange(customer)
                    changeOpen(false)
                  }}
                >
                  <Check
                    className={cn(
                      "mr-2 h-4 w-4",
                      value?.id === customer.id ? "opacity-100" : "opacity-0"
                    )}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <span className="break-words">{getCustomerName(customer)}</span>
                      <CustomerBlockBadge blockLevel={customer.block_level} blockReason={customer.block_reason} />
                    </span>
                    <span className="block text-xs break-words text-muted-foreground empty:hidden">{customerHitDetail(customer)}</span>
                  </span>
                </CommandItem>
              ))}
              {newName ? (
                <CustomerCreateItem
                  name={newName}
                  onSelect={() => {
                    setCreateValues(newCustomerValues(newName))
                    changeOpen(false)
                  }}
                />
              ) : null}
            </CommandGroup>
            {total > customers.length ? (
              <p className="px-3 py-2 text-xs text-muted-foreground">{t('search.more', { shown: customers.length, total })}</p>
            ) : null}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
    {createValues ? (
      <CustomerDialog
        open
        initialValues={createValues}
        onOpenChange={(next) => { if (!next) setCreateValues(null) }}
        onCreated={onChange}
      />
    ) : null}
    </>
  )
}
