import * as React from "react"
import { Plus } from "lucide-react"
import { useTranslation } from 'react-i18next'
import { Link } from "react-router-dom"

import { Button } from "@/components/ui/button"
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
    DialogFooter,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { INVENTORY_ITEM_CREATE_DIALOG_ACTION_ID } from "@/components/global-search/global-search-quick-actions-data"
import { useActionParamOpen } from "@/features/actions/use-action-dialog-param"
import { RetailSuggestion } from "@/components/inventory/RetailSuggestion"
import { PriceMarginHint } from "@/components/inventory/PriceMarginHint"
import { parseDecimalInput } from "@/lib/decimal-input"
import { BrandCombobox } from "@/components/BrandCombobox"
import { InventoryUnitSelect } from "@/components/inventory/InventoryUnitSelect"
import { RevenueGroupSelect, useRevenueGroupChoice } from "@/components/inventory/RevenueGroupSelect"
import { DEFAULT_INVENTORY_UNIT, INVENTORY_UNITS, type InventoryUnit } from "@/lib/inventory-unit"
import type { CreateInventoryItemInput } from "@/api/inventory"
import { SimilarSkuHint } from "@/components/inventory/SimilarSkuHint"
import { useSkuCheck } from "@/components/inventory/use-sku-check"
import { canReceiveInventoryStock } from "@/features/actions/action-role-predicates"
import { useActionAccess } from "@/features/actions/use-action-access"
import {
    EMPTY_INITIAL_STOCK,
    InitialStockFields,
    type InitialStockErrors,
    parseInitialStock,
} from "@/components/inventory/InitialStockFields"
import { useAddItemNumbers } from "@/components/inventory/useAddItemNumbers"
import { ItemNumbersFields } from "@/components/inventory/ItemNumbersFields"
import { StockLevelFields } from "@/components/inventory/StockLevelFields"
import { useAddStockLevel } from "@/components/inventory/useAddStockLevel"
import { validateAddItem, type AddItemDraft, type AddItemField, type AddItemFieldErrors } from "@/components/add-item-form"

type Values = { sku: string; name: string; cost_price: string; retail_price: string }
const EMPTY: Values = { sku: '', name: '', cost_price: '', retail_price: '' }

export function AddItemDialog({
    onCreate,
    draft,
    onDraftConsumed,
}: {
    onCreate: (input: CreateInventoryItemInput) => void
    /** A refused create to edit again: opens the dialog with its entries and the refused fields marked. */
    draft?: AddItemDraft | null
    onDraftConsumed?: () => void
}) {
    const { t } = useTranslation(['inventory', 'common'])
    const [open, setOpen] = React.useState(false)
    useActionParamOpen(INVENTORY_ITEM_CREATE_DIALOG_ACTION_ID, () => setOpen(true))
    const [selectedBrandId, setSelectedBrandId] = React.useState<number | undefined>()
    const [unit, setUnit] = React.useState<InventoryUnit>(DEFAULT_INVENTORY_UNIT)
    const revenueGroup = useRevenueGroupChoice(open)
    const { reset: resetRevenueGroup } = revenueGroup
    const [initialStock, setInitialStock] = React.useState(EMPTY_INITIAL_STOCK)
    const canReceive = canReceiveInventoryStock(useActionAccess())
    const [values, setValues] = React.useState<Values>(EMPTY)
    const [stockErrors, setStockErrors] = React.useState<InitialStockErrors>({})
    const [errors, setErrors] = React.useState<AddItemFieldErrors>({})
    const skuCheck = useSkuCheck(selectedBrandId)
    const { check: checkSku } = skuCheck
    const numbers = useAddItemNumbers()
    const { restore: restoreNumbers } = numbers
    const stockLevel = useAddStockLevel()
    const { restore: restoreStockLevel } = stockLevel

    React.useEffect(() => {
        if (!draft) return
        const { payload } = draft
        setValues({
            sku: payload.sku,
            name: payload.name,
            cost_price: String(payload.cost_price),
            retail_price: String(payload.retail_price),
        })
        setSelectedBrandId(payload.brandId)
        resetRevenueGroup(payload.revenue_group_id ?? null)
        setUnit(INVENTORY_UNITS.find((candidate) => candidate === payload.unit) ?? DEFAULT_INVENTORY_UNIT)
        setInitialStock(
            payload.initial_stock
                ? { locationId: payload.initial_stock.locationId, quantity: String(payload.initial_stock.quantity) }
                : EMPTY_INITIAL_STOCK,
        )
        restoreNumbers(payload, draft.eanConflict ?? null)
        restoreStockLevel(payload)
        setErrors(draft.errors)
        void checkSku(payload.sku)
        setOpen(true)
        onDraftConsumed?.()
    }, [draft, onDraftConsumed, resetRevenueGroup, checkSku, restoreNumbers, restoreStockLevel])

    const handleOpenChange = (next: boolean) => {
        setOpen(next)
        if (!next) {
            skuCheck.clear()
            setValues(EMPTY)
            setErrors({})
            setSelectedBrandId(undefined)
            setUnit(DEFAULT_INVENTORY_UNIT)
            resetRevenueGroup(undefined)
            setInitialStock(EMPTY_INITIAL_STOCK)
            setStockErrors({})
            numbers.reset()
            stockLevel.reset()
        }
    }

    const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        const formData = new FormData(e.currentTarget)
        const read = (name: keyof Values) => String(formData.get(name) ?? '')
        const result = validateAddItem({
            sku: read('sku'),
            name: read('name'),
            cost_price: read('cost_price'),
            retail_price: read('retail_price'),
        })
        const stock = canReceive ? parseInitialStock(initialStock) : null
        const stockErrors = stock && 'errors' in stock ? stock.errors : {}
        setStockErrors(stockErrors)
        const similarAllowed = skuCheck.allowSubmit()
        const levels = stockLevel.submit(unit)
        if (!result.input || Object.keys(stockErrors).length > 0 || !similarAllowed || !levels) {
            setValues({ sku: read('sku'), name: read('name'), cost_price: read('cost_price'), retail_price: read('retail_price') })
            setErrors(result.errors)
            return
        }
        onCreate({ ...result.input, ...skuCheck.confirmation, brandId: selectedBrandId, unit, ...(revenueGroup.value === null ? {} : { revenue_group_id: revenueGroup.value }), ...(stock && 'initial_stock' in stock ? { initial_stock: stock.initial_stock } : {}), ...numbers.payload(), ...levels })
        handleOpenChange(false)
    }

    const fieldError = (field: AddItemField) => {
        const kind = errors[field]
        return kind ? t(`inventory:addItemDialog.errors.${kind}`) : undefined
    }
    const fieldProps = (field: AddItemField) => ({
        defaultValue: values[field],
        'aria-invalid': errors[field] ? true : undefined,
        'aria-describedby': errors[field] ? `${field}-error` : undefined,
    })
    const renderError = (field: AddItemField) =>
        errors[field] ? (
            <p id={`${field}-error`} role="alert" className="text-sm text-destructive">
                {fieldError(field)}
            </p>
        ) : null

    return (
        <Dialog open={open} onOpenChange={handleOpenChange}>
            <DialogTrigger asChild>
                <Button className="max-sm:min-h-11">
                    <Plus className="mr-2 h-4 w-4" /> {t('inventory:addItemDialog.trigger')}
                </Button>
            </DialogTrigger>
            <DialogContent className="sm:max-w-[425px]">
                <form onSubmit={handleSubmit} noValidate>
                    <DialogHeader>
                        <DialogTitle>{t('inventory:addItemDialog.title')}</DialogTitle>
                    </DialogHeader>
                    <div className="grid min-w-0 gap-4 py-4">
                        <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
                            <div className="grid min-w-0 gap-2">
                                <Label htmlFor="sku">{t('inventory:addItemDialog.sku')}</Label>
                                <Input
                                    id="sku"
                                    name="sku"
                                    placeholder={t('inventory:addItemDialog.skuPlaceholder')}
                                    required
                                    maxLength={64}
                                    {...fieldProps('sku')}
                                    {...(skuCheck.duplicate ? { 'aria-invalid': true, 'aria-describedby': 'sku-exists' } : {})}
                                    onChange={() => skuCheck.clear()}
                                    onBlur={(e) => void skuCheck.check(e.currentTarget.value)}
                                />
                                {renderError("sku")}
                                {skuCheck.duplicate ? (
                                    <p id="sku-exists" role="alert" className="text-sm text-destructive">
                                        {t('inventory:addItemDialog.skuExists', { sku: skuCheck.duplicate.sku })}{' '}
                                        <Link
                                            className="inline-flex min-h-11 items-center font-medium underline"
                                            to={`/inventory/${skuCheck.duplicate.itemId}/ledger?sku=${encodeURIComponent(skuCheck.duplicate.sku)}`}
                                            onClick={() => handleOpenChange(false)}
                                        >
                                            {t('inventory:addItemDialog.skuExistsOpen')}
                                        </Link>
                                    </p>
                                ) : null}
                            </div>
                            <div className="grid min-w-0 gap-2">
                                <Label>{t('inventory:addItemDialog.brand')}</Label>
                                <BrandCombobox value={selectedBrandId} onChange={setSelectedBrandId} />
                            </div>
                        </div>
                        <SimilarSkuHint state={skuCheck} onOpen={() => handleOpenChange(false)} />
                        <div className="grid gap-2">
                            <Label htmlFor="name">{t('inventory:addItemDialog.name')}</Label>
                            <Input id="name" name="name" placeholder={t('inventory:addItemDialog.namePlaceholder')} required maxLength={200} {...fieldProps('name')} />
                            {renderError("name")}
                        </div>
                        <InventoryUnitSelect id="unit" value={unit} onChange={(next) => setUnit(INVENTORY_UNITS.find((candidate) => candidate === next) ?? DEFAULT_INVENTORY_UNIT)} />
                        <RevenueGroupSelect id="revenue_group" value={revenueGroup.value} onChange={revenueGroup.setChosen} groups={revenueGroup.groups} />
                        <StockLevelFields idPrefix="add" draft={stockLevel.draft} errors={stockLevel.errors} onChange={stockLevel.set} />
                        <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
                            <div className="grid min-w-0 gap-2">
                                <Label htmlFor="cost_price">{t('inventory:addItemDialog.costPrice')}</Label>
                                <Input id="cost_price" name="cost_price" type="number" step="0.01" min="0" required {...fieldProps('cost_price')} defaultValue={undefined} value={values.cost_price} onChange={(e) => setValues((prev) => ({ ...prev, cost_price: e.target.value }))} />
                                {renderError("cost_price")}
                            </div>
                            <div className="grid min-w-0 gap-2">
                                <Label htmlFor="retail_price">{t('inventory:addItemDialog.retailPrice')}</Label>
                                <Input id="retail_price" name="retail_price" type="number" step="0.01" min="0" required {...fieldProps('retail_price')} defaultValue={undefined} value={values.retail_price} onChange={(e) => setValues((prev) => ({ ...prev, retail_price: e.target.value }))} />
                                {renderError("retail_price")}
                            </div>
                        </div>
                        <PriceMarginHint costText={values.cost_price} retailText={values.retail_price} />
                        <RetailSuggestion
                            costText={values.cost_price}
                            brandId={selectedBrandId}
                            revenueGroupId={revenueGroup.value}
                            currentRetail={parseDecimalInput(values.retail_price)}
                            onApply={(price) => setValues((prev) => ({ ...prev, retail_price: String(price) }))}
                        />
                        <ItemNumbersFields idPrefix="add" value={numbers.value} onChange={numbers.patch} eanConflict={numbers.eanConflict} onOpenConflict={() => handleOpenChange(false)} />
                        {canReceive ? (
                            <div className="grid min-w-0 gap-2">
                                <p className="text-sm font-medium">{t('inventory:addItemDialog.initialStock.heading')}</p>
                                <InitialStockFields draft={initialStock} onChange={setInitialStock} errors={stockErrors} />
                            </div>
                        ) : null}
                    </div>
                    <DialogFooter>
                        <Button type="button" variant="outline" className="max-sm:min-h-11" onClick={() => handleOpenChange(false)}>{t('common:actions.cancel')}</Button>
                        <Button type="submit" className="max-sm:min-h-11">{t('inventory:addItemDialog.submit')}</Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    )
}
