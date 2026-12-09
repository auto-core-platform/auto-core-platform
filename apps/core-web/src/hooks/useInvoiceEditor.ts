import { useState, useMemo, useCallback } from 'react'
import { generateId } from '@/lib/id'
import type { Customer } from '../api/types'
import { DEFAULT_INVOICE_TAX_RATES, invoiceLineHasError, invoiceTotalIsNegative } from '@/lib/invoice-line-validation'

export interface InvoiceEditorItem {
    id?: string
    tempId: string
    catalog_item_id?: string
    workshop_task_line_item_id?: string | null
    description: string
    quantity: number
    unit_price: number
    tax_rate: number
}

export function useInvoiceEditor() {
    const [customer, setCustomer] = useState<Customer | null>(null)
    const [date, setDate] = useState<Date | null>(new Date())
    const [dueDate, setDueDate] = useState<Date | null>(() => {
        const d = new Date()
        d.setDate(d.getDate() + 14)
        return d
    })
    const [supplyDate, setSupplyDate] = useState<Date | null>(() => new Date())
    const [supplyDateTo, setSupplyDateTo] = useState<Date | null>(null)
    const [items, setItems] = useState<InvoiceEditorItem[]>([])
    const [allowedTaxRates, setAllowedTaxRates] = useState<readonly number[]>(DEFAULT_INVOICE_TAX_RATES)

    const totals = useMemo(() => {
        let subtotal = 0
        let taxTotal = 0

        items.forEach(item => {
            const lineTotal = item.quantity * item.unit_price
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
            newItems[index] = { ...newItems[index], ...updates }
            return newItems
        })
    }

    const removeItem = (index: number) => {
        setItems(prev => prev.filter((_, i) => i !== index))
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
        setDate(snapshot.date)
        setDueDate(snapshot.dueDate)
        setSupplyDate(snapshot.supplyDate)
        setSupplyDateTo(snapshot.supplyDateTo)
        setItems(snapshot.items)
    }, [])

    const isValid = useMemo(() => {
        return !!customer && !!date && !!dueDate && !(supplyDate && supplyDateTo && supplyDateTo < supplyDate) && items.length > 0 && items.every(i => !invoiceLineHasError(i, allowedTaxRates)) && !invoiceTotalIsNegative(items)
    }, [customer, date, dueDate, supplyDate, supplyDateTo, items, allowedTaxRates])

    return {
        customer,
        setCustomer,
        date,
        setDate,
        dueDate,
        setDueDate,
        supplyDate,
        setSupplyDate,
        supplyDateTo,
        setSupplyDateTo,
        items,
        allowedTaxRates,
        addItem,
        updateItem,
        removeItem,
        hydrateFromSnapshot,
        totals,
        isValid
    }
}
