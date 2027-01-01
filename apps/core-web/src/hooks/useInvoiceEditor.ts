import type { PriceNoteProps } from '@/components/parts/PriceNote'
import type { components } from '@/api/generated/openapi'
import { useState, useMemo, useCallback } from 'react'
import { generateId } from '@/lib/id'
import type { Customer } from '../api/types'
import type { DiscountType } from '@/api/types'
import { hasDateOutOfRange } from '@/lib/invoice-date-plausibility'
import { dueBeforeInvoiceDate } from '@/lib/invoice-due-date'
import { discountError, discountToSend, type DraftDiscount } from '@/lib/invoice-discount'
import { draftLineNet, draftMoneyTotals } from '@/lib/invoice-draft-money'
import { centsToMoney, roundMoney } from '@/lib/money'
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
    /** The line discount (e.g. taken over from a sales order), editable since AUT-3341. */
    line_discount_type?: DiscountType | null
    line_discount_value?: number | string | null
    /** AUT-4354: set on a picked part so the server prices it; `MANUAL` once the price is typed over. */
    price_source?: components['schemas']['PriceSource']
    /** Why a picked part costs what it costs; shown under the line, never sent. */
    price_note?: PriceNoteProps
    /** AUT-4908: core columns of a stored line; a line with `linked_line_id` belongs to the server. */
    line_kind?: components['schemas']['InvoiceLineKind'] | null
    linked_line_id?: string | null
    core_value_net?: number | null
    /** AUT-4354: the server's price before the user typed over it; typing it again brings it back. */
    offered?: Pick<
        InvoiceEditorItem,
        'unit_price' | 'price_source' | 'price_note' | 'line_discount_type' | 'line_discount_value'
    >
}

/** The net of all lines after their own discounts: what the discount on the whole invoice is taken from. */
function invoiceEditorSubtotal(items: InvoiceEditorItem[]): number {
    return roundMoney(items.reduce((sum, item) => sum + draftLineNet(item), 0))
}

/** Draft totals, rounded as the server saves them. */
function draftTotals(items: InvoiceEditorItem[], discount: DraftDiscount | null) {
    const totals = draftMoneyTotals(items, discount)
    const subtotal = invoiceEditorSubtotal(items)
    const net = centsToMoney(totals.netCents)
    return {
        subtotal,
        discountTotal: roundMoney(subtotal - net),
        net,
        taxTotal: centsToMoney(totals.taxCents),
        taxes: totals.buckets.map(({ rate, taxCents }) => ({ rate, tax: centsToMoney(taxCents) })),
        total: centsToMoney(totals.grossCents),
    }
}

/** True when the line or invoice discounts can be saved as typed. */
function discountsValid(items: InvoiceEditorItem[], discount: DraftDiscount | null): boolean {
    return (
        items.every(i => !discountError(i.line_discount_type, i.line_discount_value, i.quantity * i.unit_price)) &&
        !discountError(discount?.type, discount?.value, invoiceEditorSubtotal(items))
    )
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
    globalDiscount: DraftDiscount | null
}

function supplyRangeReversed(from: Date | null, to: Date | null): boolean {
    return Boolean(from && to && to < from)
}

function linesValid({ items, allowedTaxRates, globalDiscount }: InvoiceDraftState): boolean {
    return items.length > 0 && items.every(i => !invoiceLineHasError(i, allowedTaxRates)) && !invoiceTotalIsNegative(items, globalDiscount)
}

/** True when the draft may be issued. */
function isInvoiceDraftValid(draft: InvoiceDraftState): boolean {
    if (!draft.customer) return false
    // The issue day is today at the earliest; an empty due date is computed from it.
    if (hasDateOutOfRange(draft)) return false
    return !dueBeforeInvoiceDate(new Date(), draft.dueDate) && !supplyRangeReversed(draft.supplyDate, draft.supplyDateTo) && linesValid(draft) && discountsValid(draft.items, draft.globalDiscount)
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

/** As the server compares them: 10 % and 10 € differ, an empty field and no discount do not. */
function sameDiscount(a: InvoiceEditorItem, b: InvoiceEditorItem): boolean {
    const [first, second] = [a, b].map(i => discountToSend(i.line_discount_type, i.line_discount_value))
    return first?.type === second?.type && first?.value === second?.value
}

/** AUT-3341: a changed discount is the user's own, so a group-priced line keeps it as a manual one. */
function discountEdit(current: InvoiceEditorItem, updates: Partial<InvoiceEditorItem>): Partial<InvoiceEditorItem> {
    if (!current.price_source || updates.price_source !== undefined) return {}
    if (updates.line_discount_value === undefined && updates.line_discount_type === undefined) return {}
    if (sameDiscount(current, { ...current, ...updates })) return {}
    return { price_source: 'MANUAL', price_note: undefined, offered: undefined }
}

function editedItem(current: InvoiceEditorItem, updates: Partial<InvoiceEditorItem>): InvoiceEditorItem {
    return {
        ...current,
        ...updates,
        ...priceEdit(current, updates),
        ...discountEdit(current, updates),
        ...(losesGrossPrice(current, updates) ? { gross_unit_price: null } : {}),
    }
}

/**
 * AUT-4908: linked lines name their part by the server's id. A line the server stored under a new id takes it over,
 * known by article and text; new lines of the same kind keep their order.
 */
function adoptPartIds(items: InvoiceEditorItem[], saved: InvoiceEditorItem[]): InvoiceEditorItem[] {
    const held = new Set(items.map(item => item.id))
    const fresh = saved.filter(line => !held.has(line.id))
    if (!fresh.length) return items
    const stored = new Set(saved.map(line => line.id))
    let changed = false
    const next = items.map(item => {
        if (item.id && stored.has(item.id)) return item
        const index = fresh.findIndex(line => line.description === item.description && line.catalog_item_id === item.catalog_item_id)
        if (index === -1) return item
        changed = true
        return { ...item, id: fresh.splice(index, 1)[0].id }
    })
    return changed ? next : items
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
    /** Null while the draft never had a discount on the whole invoice: then none is sent. */
    const [globalDiscount, setGlobalDiscount] = useState<DraftDiscount | null>(null)

    const [storedLinked, setStoredLinked] = useState<InvoiceEditorItem[]>([])
    /** A linked line shows and counts only while its part is there, so removing and undoing covers it. */
    const linkedLines = useMemo(
        () => storedLinked.filter(line => items.some(i => i.id === line.linked_line_id)),
        [storedLinked, items],
    )
    const billed = useMemo(() => [...items, ...linkedLines], [items, linkedLines])
    const totals = useMemo(() => draftTotals(billed, globalDiscount), [billed, globalDiscount])
    const discountBase = useMemo(() => invoiceEditorSubtotal(billed), [billed])

    /** Takes over the linked lines of a loaded or saved draft. */
    const syncLinkedLines = useCallback((lines: InvoiceEditorItem[]) => {
        const next = lines.filter(line => line.linked_line_id)
        setStoredLinked(prev => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next))
        if (next.length) setItems(prev => adoptPartIds(prev, lines.filter(line => !line.linked_line_id)))
    }, [])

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
        globalDiscount?: DraftDiscount | null
    }) => {
        setGlobalDiscount(snapshot.globalDiscount ?? null)
        if (snapshot.allowedTaxRates?.length) setAllowedTaxRates(snapshot.allowedTaxRates)
        setCustomer(snapshot.customer)
        setDueDateState(snapshot.dueDate)
        setDueDateManual(snapshot.dueDateManual ?? false)
        setSupplyDate(snapshot.supplyDate)
        setSupplyDateTo(snapshot.supplyDateTo)
        setItems(snapshot.items.filter(line => !line.linked_line_id))
        syncLinkedLines(snapshot.items)
    }, [syncLinkedLines])

    const isValid = useMemo(
        () => isInvoiceDraftValid({ customer, dueDate, supplyDate, supplyDateTo, items: billed, allowedTaxRates, globalDiscount }),
        [customer, dueDate, supplyDate, supplyDateTo, billed, allowedTaxRates, globalDiscount],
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
        linkedLines,
        syncLinkedLines,
        allowedTaxRates,
        addItem,
        updateItem,
        removeItem,
        restoreItem,
        hydrateFromSnapshot,
        globalDiscount,
        setGlobalDiscount,
        discountBase,
        totals,
        isValid
    }
}
