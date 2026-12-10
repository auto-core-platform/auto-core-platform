import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useWorkshopSearch } from '@/api/workshop'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import type { IntakeCustomerMode } from '@/features/workshop/intake-form'

export interface QuickRegisterCustomer {
    id: string
    name: string
}

/** Customer choice of the quick registration: preselected from the parent context, switchable to a new customer. */
/** `onChange` fires when the choice changes, so a pending 409 prompt never resends the previous customer. */
export function useQuickRegisterCustomer(open: boolean, customer: QuickRegisterCustomer | undefined, onChange: () => void) {
    const [mode, setMode] = useState<IntakeCustomerMode>(customer ? 'existing' : 'new')
    const [selected, setSelected] = useState<QuickRegisterCustomer | null>(customer ?? null)
    const [missing, setMissing] = useState(false)
    useEffect(() => {
        if (!open) return
        setMode(customer ? 'existing' : 'new')
        setSelected(customer ?? null)
        setMissing(false)
    }, [open, customer])
    return {
        mode,
        selected,
        missing,
        setMode: (next: IntakeCustomerMode) => { setMode(next); setMissing(false); onChange() },
        select: (next: QuickRegisterCustomer | null) => { setSelected(next); setMissing(false); onChange() },
        /** The customerId to send, undefined for a new customer, null (and flags the picker) when none is chosen yet. */
        resolveCustomerId: (): string | undefined | null => {
            if (mode === 'new') return undefined
            if (selected) return selected.id
            setMissing(true)
            return null
        },
    }
}

type QuickRegisterCustomerChoice = ReturnType<typeof useQuickRegisterCustomer>

interface QuickRegisterCustomerSectionProps {
    choice: QuickRegisterCustomerChoice
    /** The new-customer fields, shown only in "new" mode. */
    children: ReactNode
}

function CustomerPicker({ onSelect, invalid }: { onSelect: (customer: QuickRegisterCustomer) => void; invalid: boolean }) {
    const { t } = useTranslation('workshop')
    const [search, setSearch] = useState('')
    const [debounced, setDebounced] = useState('')
    useEffect(() => {
        const timer = setTimeout(() => setDebounced(search), 300)
        return () => clearTimeout(timer)
    }, [search])
    const customers = useWorkshopSearch(debounced).data?.data.customers ?? []
    return (
        <div className="space-y-2">
            <Input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={t('quickRegister.searchCustomer')}
                aria-label={t('quickRegister.searchCustomer')}
                aria-invalid={invalid}
            />
            {invalid && <span className="text-destructive text-xs">{t('quickRegister.customerRequired')}</span>}
            {debounced.length >= 2 && (
                <div className="border rounded-md max-h-44 overflow-auto">
                    {customers.length === 0 && <div className="p-3 text-sm text-muted-foreground">{t('quickRegister.noCustomers')}</div>}
                    {customers.map((customer) => {
                        const name = `${customer.first_name} ${customer.last_name}`
                        return (
                            <button
                                type="button"
                                key={customer.id}
                                onClick={() => onSelect({ id: customer.id, name })}
                                className="w-full min-h-11 text-left px-3 py-2 border-b last:border-b-0 hover:bg-accent"
                            >
                                <div className="text-sm font-medium">{name}</div>
                                <div className="text-xs text-muted-foreground">{customer.email || customer.phone || ''}</div>
                            </button>
                        )
                    })}
                </div>
            )}
        </div>
    )
}

/** "Bestehender Kunde / Neuer Kunde" switch of the quick registration; a chosen customer collapses the block to its name. */
export function QuickRegisterCustomerSection({ choice, children }: QuickRegisterCustomerSectionProps) {
    const { t } = useTranslation('workshop')
    const { mode, selected } = choice
    return (
        <div className="pt-2 border-t space-y-3">
            <div className="flex gap-2">
                <Button type="button" size="sm" className="min-h-11 sm:min-h-8" variant={mode === 'existing' ? 'default' : 'outline'} aria-pressed={mode === 'existing'} onClick={() => choice.setMode('existing')}>
                    {t('quickRegister.existingCustomer')}
                </Button>
                <Button type="button" size="sm" className="min-h-11 sm:min-h-8" variant={mode === 'new' ? 'default' : 'outline'} aria-pressed={mode === 'new'} onClick={() => choice.setMode('new')}>
                    {t('quickRegister.newCustomer')}
                </Button>
            </div>
            {mode === 'new' && children}
            {mode === 'existing' && selected && (
                <div className="flex items-center justify-between gap-2 rounded-md border p-2 text-sm" data-testid="quick-register-customer">
                    <span className="font-medium">{selected.name}</span>
                    <Button type="button" size="sm" variant="ghost" className="min-h-11 sm:min-h-8" onClick={() => choice.select(null)}>
                        {t('quickRegister.changeCustomer')}
                    </Button>
                </div>
            )}
            {mode === 'existing' && !selected && <CustomerPicker onSelect={choice.select} invalid={choice.missing} />}
        </div>
    )
}
