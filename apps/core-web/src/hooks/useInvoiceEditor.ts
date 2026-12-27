import type { PriceNoteProps } from '@/components/parts/PriceNote'
import type { components } from '@/api/generated/openapi'
import { useState, useMemo, useCallback } from 'react'
import { generateId } from '@/lib/id'
import type { Customer } from '../api/types'
import type { DiscountType } from '@/api/types'
import { hasDateOutOfRange } from '@/lib/invoice-date-plausibility'
import { dueBeforeInvoiceDate } from '@/lib/invoice-due-date'
import { calculateDiscountAmount, parseDiscountValue } from '@/lib/discount'
import { centsToMoney, computeMoneyTotals } from '@/lib/money'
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
    /** Read-only: price incl. VAT of a line agreed gross (AUT-3985); it goes when price or rate change. */
    gross_unit_price?: number | null
    /** Read-only: the discount stored on the draft line (e.g. taken over from a sales order). */
    line_discount_type?: DiscountType | null
    line_discount_value?: number | string | null
    /** AUT-4354: set on a picked part so the server prices it; `MANUAL` once the price is typed over. */
    price_source?: components['schemas']['PriceSource']
    /** Why a picked part costs what it costs; shown under the line, never sent. */
    price_note?: PriceNoteProps
    /** AUT-4354: the server's price before the user typed over it; typing it again brings it back. */
    offered?: Pick<
        InvoiceEditorItem,
        'unit_price' | 'price_source' | 'price_note' | 'line_discount_type' | 'line_discount_value'
    >
}

/** Discount of one draft line in money; 0 for lines without a stored discount. */
export function invoiceEditorLineDiscount(item: InvoiceEditorItem): number {
    return calculateDiscountAmount(
        item.quantity * item.unit_price || 0,
        item.line_discount_type,
        parseDiscountValue(item.line_discount_value),
    )
}

/** What the lines agreed incl. VAT add to net + VAT, rounded as the server saves it. */
function grossPriceDifference(items: InvoiceEditorItem[]): number {
    if (!items.some(item => item.gross_unit_price != null)) return 0
    const totals = computeMoneyTotals(items.map(item => ({
        id: item.tempId,
        quantity: item.quantity || 0,
        unitPrice: item.unit_price || 0,
        grossUnitPrice: item.gross_unit_price,
        taxRate: item.tax_rate,
        discountType: item.line_discount_type,
        discountValue: parseDiscountValue(item.line_discount_value),
    })))
    return centsToMoney(totals.grossCents - totals.netCents - totals.taxCents)
}

/** True when the server would no longer keep the line's price incl. VAT after this change. */
function losesGrossPrice(current: InvoiceEditorItem, updates: Partial<InvoiceEditorItem>): boolean {
    return (['unit_price', 'tax_rate', 'description'] as const).some(
        key => updates[key] !== undefined && updates[key] !== current[key]
    )
}

interface InvoiceDraftState {
    customer: Customer | null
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
    if (!draft.customer) return false
    // The issue day is today at the earliest; an empty due date is computed from it.
    if (hasDateOutOfRange(draft)) return false
    return !dueBeforeInvoiceDate(new Date(), draft.dueDate) && !supplyRangeReversed(draft.supplyDate, draft.supplyDateTo) && linesValid(draft)
}

/** The price group's or price list's offer on a line, if it has one. */
function offeredPrice(item: InvoiceEditorItem): InvoiceEditorItem['offered'] {
    if (item.offered || !item.price_source || item.price_source === 'MANUAL') return item.offered
    const { unit_price, price_source, price_note, line_discount_type, line_discount_value } = item
    return { unit_price, price_source, price_note, line_discount_type, line_discount_value }
}

/**
 * A typed price is the user's own and drops the group's discount (AUT-4354). It is compared with the offered
 * price, not with the previous keystroke, so how the price was typed does not matter.
 */
function priceEdit(current: InvoiceEditorItem, updates: Partial<InvoiceEditorItem>): Partial<InvoiceEditorItem> {
    // A newly picked part or server price starts over.
    if (updates.price_source !== undefined) return { offered: undefined }
    if (updates.unit_price === undefined || !current.price_source) return {}
    const offered = offeredPrice(current)
    if (updates.unit_price === offered?.unit_price) return { ...offered, offered }
    const manual = { price_source: 'MANUAL' as const, price_note: undefined }
    // A discount on a line that was manual already is the user's own and stays.
    return offered ? { ...manual, ...NO_DISCOUNT, offered } : manual
}

function editedItem(current: InvoiceEditorItem, updates: Partial<InvoiceEditorItem>): InvoiceEditorItem {
    // The server keeps a stored discount only while the line is matched again; a renamed free
    // line is stored without it, so the editor stops showing it.
    const loseDiscount =
        !current.catalog_item_id &&
        updates.description !== undefined &&
        updates.description !== current.description
    return {
        ...current,
        ...updates,
        ...priceEdit(current, updates),
        ...(loseDiscount ? NO_DISCOUNT : {}),
        ...(losesGrossPrice(current, updates) ? { gross_unit_price: null } : {}),
    }
}

const NO_DISCOUNT = { line_discount_type: null, line_discount_value: null }

export function useInvoiceEditor() {
    const [customer, setCustomer] = useState<Customer | null>(null)
    /** Null while nobody set one: the server then counts the payment term from the issue day. */
    const [dueDate, setDueDateState] = useState<Date | null>(null)
    /** True once the due date was set by hand, now or in an earlier session. */
    const [dueDateManual, setDueDateManual] = useState(false)
    const setDueDate = useCallback((next: Date | null) => {
        setDueDateManual(true)
        setDueDateState(next)
    }, [])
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
            total: subtotal + taxTotal + grossPriceDifference(items)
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
            newItems[index] = editedItem(newItems[index], updates)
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
        dueDate: Date | null
        dueDateManual?: boolean
        supplyDate: Date | null
        supplyDateTo: Date | null
        items: InvoiceEditorItem[]
        allowedTaxRates?: readonly number[]
    }) => {
        if (snapshot.allowedTaxRates?.length) setAllowedTaxRates(snapshot.allowedTaxRates)
        setCustomer(snapshot.customer)
        setDueDateState(snapshot.dueDate)
        setDueDateManual(snapshot.dueDateManual ?? false)
        setSupplyDate(snapshot.supplyDate)
        setSupplyDateTo(snapshot.supplyDateTo)
        setItems(snapshot.items)
    }, [])

    const isValid = useMemo(
        () => isInvoiceDraftValid({ customer, dueDate, supplyDate, supplyDateTo, items, allowedTaxRates }),
        [customer, dueDate, supplyDate, supplyDateTo, items, allowedTaxRates],
    )

    return {
        customer,
        setCustomer,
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
