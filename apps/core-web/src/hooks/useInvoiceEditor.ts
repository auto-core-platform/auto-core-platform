import { useState, useMemo, useCallback } from 'react'
import { generateId } from '@/lib/id'
import type { Customer } from '../api/types'
import type { DiscountType } from '@/api/types'
import { dueBeforeInvoiceDate } from '@/lib/invoice-due-date'
import { calculateDiscountAmount, parseDiscountValue } from '@/lib/discount'
import { DEFAULT_INVOICE_TAX_RATES, invoiceLineHasError, invoiceTotalIsNegative } from '@/lib/invoice-line-validation'

export interface InvoiceEditorItem {
    id?: string
    tempId: string
    catalog_item_id?: string
    /** Read-only part number of the catalog item, shown once under the description. */
    sku?: string | null
    workshop_task_line_item_id?: string | null
    description: string
    quantity: number
    unit_price: number
    tax_rate: number
    /** Read-only: the discount stored on the draft line (e.g. taken over from a sales order). */
    line_discount_type?: DiscountType | null
    line_discount_value?: number | string | null
}

/** Discount of one draft line in money; 0 for lines without a stored discount. */
export function invoiceEditorLineDiscount(item: InvoiceEditorItem): number {
    return calculateDiscountAmount(
        item.quantity * item.unit_price || 0,
        item.line_discount_type,
        parseDiscountValue(item.line_discount_value),
    )
}

/** Default payment term: 14 days after the invoice date. */
function defaultDueDate(from: Date): Date {
    const d = new Date(from)
    d.setDate(d.getDate() + 14)
    return d
}

interface InvoiceDraftState {
    customer: Customer | null
    date: Date | null
    dueDate: Date | null
    supplyDate: Date | null
    supplyDateTo: Date | null
    items: InvoiceEditorItem[]
    allowedTaxRates: readonly number[]
}

function supplyRangeReversed(from: Date | null, to: Date | null): boolean {
    return Boolean(from && to && to < from)
}

function linesValid({ items, allowedTaxRates }: InvoiceDraftState): boolean {
    return items.length > 0 && items.every(i => !invoiceLineHasError(i, allowedTaxRates)) && !invoiceTotalIsNegative(items)
}

/** True when the draft may be issued. */
function isInvoiceDraftValid(draft: InvoiceDraftState): boolean {
    const { customer, date, dueDate } = draft
    if (!customer || !date || !dueDate) return false
    return !dueBeforeInvoiceDate(date, dueDate) && !supplyRangeReversed(draft.supplyDate, draft.supplyDateTo) && linesValid(draft)
}

export function useInvoiceEditor() {
    const [customer, setCustomer] = useState<Customer | null>(null)
    const [date, setDateState] = useState<Date | null>(new Date())
    const [dueDate, setDueDateState] = useState<Date | null>(() => defaultDueDate(new Date()))
    /** True once the user typed the due date; until then it follows the invoice date. */
    const [dueDateManual, setDueDateManual] = useState(false)
    const setDueDate = useCallback((next: Date | null) => {
        setDueDateManual(true)
        setDueDateState(next)
    }, [])
    const setDate = useCallback((next: Date | null) => {
        setDateState(next)
        if (!dueDateManual && next) setDueDateState(defaultDueDate(next))
    }, [dueDateManual])
    const [supplyDate, setSupplyDate] = useState<Date | null>(() => new Date())
    const [supplyDateTo, setSupplyDateTo] = useState<Date | null>(null)
    const [items, setItems] = useState<InvoiceEditorItem[]>([])
    const [allowedTaxRates, setAllowedTaxRates] = useState<readonly number[]>(DEFAULT_INVOICE_TAX_RATES)

    const totals = useMemo(() => {
        let subtotal = 0
        let taxTotal = 0

        items.forEach(item => {
            // A line with unreadable input counts as 0 until it is fixed.
            const lineTotal = (item.quantity * item.unit_price || 0) - invoiceEditorLineDiscount(item)
            const lineTax = lineTotal * (item.tax_rate / 100)
            subtotal += lineTotal
            taxTotal += lineTax
        })

        return {
            subtotal,
            taxTotal,
            total: subtotal + taxTotal
        }
    }, [items])

    const addItem = () => {
        setItems(prev => [
            ...prev,
            {
                tempId: generateId(),
                description: '',
                quantity: 1,
                unit_price: 0,
                tax_rate: allowedTaxRates[0] ?? 20
            }
        ])
    }

    const updateItem = (index: number, updates: Partial<InvoiceEditorItem>) => {
        setItems(prev => {
            const newItems = [...prev]
            const current = newItems[index]
            // The server keeps a stored discount only while the line is matched again; a renamed free
            // line is stored without it, so the editor stops showing it.
            const loseDiscount =
                !current.catalog_item_id &&
                updates.description !== undefined &&
                updates.description !== current.description
            newItems[index] = {
                ...current,
                ...updates,
                ...(loseDiscount ? { line_discount_type: null, line_discount_value: null } : {}),
            }
            return newItems
        })
    }

    const removeItem = (index: number) => {
        setItems(prev => prev.filter((_, i) => i !== index))
    }

    /** Puts a removed line back at its old position (undo of `removeItem`), keeping all its fields. */
    const restoreItem = (item: InvoiceEditorItem, index: number) => {
        setItems(prev => {
            if (prev.some(i => i.tempId === item.tempId)) return prev
            const next = [...prev]
            next.splice(Math.min(index, next.length), 0, item)
            return next
        })
    }

    const hydrateFromSnapshot = useCallback((snapshot: {
        customer: Customer | null
        date: Date | null
        dueDate: Date | null
        supplyDate: Date | null
        supplyDateTo: Date | null
        items: InvoiceEditorItem[]
        allowedTaxRates?: readonly number[]
    }) => {
        if (snapshot.allowedTaxRates?.length) setAllowedTaxRates(snapshot.allowedTaxRates)
        setCustomer(snapshot.customer)
        setDateState(snapshot.date)
        setDueDateState(snapshot.dueDate)
        setDueDateManual(false)
        setSupplyDate(snapshot.supplyDate)
        setSupplyDateTo(snapshot.supplyDateTo)
        setItems(snapshot.items)
    }, [])

    const isValid = useMemo(
        () => isInvoiceDraftValid({ customer, date, dueDate, supplyDate, supplyDateTo, items, allowedTaxRates }),
        [customer, date, dueDate, supplyDate, supplyDateTo, items, allowedTaxRates],
    )

    return {
        customer,
        setCustomer,
        date,
        setDate,
        dueDate,
        setDueDate,
        dueDateManual,
        supplyDate,
        setSupplyDate,
        supplyDateTo,
        setSupplyDateTo,
        items,
        allowedTaxRates,
        addItem,
        updateItem,
        removeItem,
        restoreItem,
        hydrateFromSnapshot,
        totals,
        isValid
    }
}
