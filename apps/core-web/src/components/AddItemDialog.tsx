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
import { BrandCombobox } from "@/components/BrandCombobox"
import { lookupInventorySku, type CreateInventoryItemInput } from "@/api/inventory"

/** Looks the SKU up when the field is left; a failed lookup stays silent (the create still answers). */
function useSkuDuplicate() {
    const [duplicate, setDuplicate] = React.useState<{ sku: string; itemId: string } | null>(null)
    const latest = React.useRef(0)
    const clear = React.useCallback(() => {
        latest.current += 1
        setDuplicate(null)
    }, [])
    const check = React.useCallback(async (raw: string) => {
        const sku = raw.trim()
        if (!sku) {
            clear()
            return
        }
        const request = ++latest.current
        const itemId = await lookupInventorySku(sku).catch(() => null)
        // A newer edit, check or close supersedes this answer.
        if (request === latest.current) setDuplicate(itemId ? { sku, itemId } : null)
    }, [clear])
    return { duplicate, check, clear }
}

export function AddItemDialog({ onCreate }: { onCreate: (input: CreateInventoryItemInput) => void }) {
    const { t } = useTranslation(['inventory', 'common'])
    const [open, setOpen] = React.useState(false)
    useActionParamOpen(INVENTORY_ITEM_CREATE_DIALOG_ACTION_ID, () => setOpen(true))
    const [selectedBrandId, setSelectedBrandId] = React.useState<number | undefined>()
    const skuDuplicate = useSkuDuplicate()

    const changeOpen = (next: boolean) => {
        setOpen(next)
        if (!next) skuDuplicate.clear()
    }

    const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        const formData = new FormData(e.currentTarget)
        onCreate({
            sku: formData.get("sku") as string,
            name: formData.get("name") as string,
            cost_price: parseFloat(formData.get("cost_price") as string),
            retail_price: parseFloat(formData.get("retail_price") as string),
            brandId: selectedBrandId,
        })
        setOpen(false)
        setSelectedBrandId(undefined)
        skuDuplicate.clear()
    }

    return (
        <Dialog open={open} onOpenChange={changeOpen}>
            <DialogTrigger asChild>
                <Button className="max-sm:min-h-11">
                    <Plus className="mr-2 h-4 w-4" /> {t('inventory:addItemDialog.trigger')}
                </Button>
            </DialogTrigger>
            <DialogContent className="sm:max-w-[425px]">
                <form onSubmit={handleSubmit}>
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
                                    aria-invalid={skuDuplicate.duplicate ? true : undefined}
                                    aria-describedby={skuDuplicate.duplicate ? 'sku-exists' : undefined}
                                    onChange={() => skuDuplicate.clear()}
                                    onBlur={(e) => void skuDuplicate.check(e.currentTarget.value)}
                                />
                                {skuDuplicate.duplicate ? (
                                    <p id="sku-exists" role="alert" className="text-sm text-destructive">
                                        {t('inventory:addItemDialog.skuExists', { sku: skuDuplicate.duplicate.sku })}{' '}
                                        <Link
                                            className="inline-flex min-h-11 items-center font-medium underline"
                                            to={`/inventory/${skuDuplicate.duplicate.itemId}/ledger?sku=${encodeURIComponent(skuDuplicate.duplicate.sku)}`}
                                            onClick={() => changeOpen(false)}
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
                        <div className="grid gap-2">
                            <Label htmlFor="name">{t('inventory:addItemDialog.name')}</Label>
                            <Input id="name" name="name" placeholder={t('inventory:addItemDialog.namePlaceholder')} required />
                        </div>
                        <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
                            <div className="grid min-w-0 gap-2">
                                <Label htmlFor="cost_price">{t('inventory:addItemDialog.costPrice')}</Label>
                                <Input id="cost_price" name="cost_price" type="number" step="0.01" required />
                            </div>
                            <div className="grid min-w-0 gap-2">
                                <Label htmlFor="retail_price">{t('inventory:addItemDialog.retailPrice')}</Label>
                                <Input id="retail_price" name="retail_price" type="number" step="0.01" required />
                            </div>
                        </div>
                    </div>
                    <DialogFooter>
                        <Button type="button" variant="outline" className="max-sm:min-h-11" onClick={() => changeOpen(false)}>{t('common:actions.cancel')}</Button>
                        <Button type="submit" className="max-sm:min-h-11">{t('inventory:addItemDialog.submit')}</Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    )
}
