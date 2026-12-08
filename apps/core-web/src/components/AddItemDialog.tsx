import * as React from "react"
import { Plus } from "lucide-react"
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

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
import type { CreateInventoryItemInput } from "@/api/inventory"
import { canReceiveInventoryStock } from "@/features/actions/action-role-predicates"
import { useActionAccess } from "@/features/actions/use-action-access"
import {
    EMPTY_INITIAL_STOCK,
    InitialStockFields,
    parseInitialStock,
} from "@/components/inventory/InitialStockFields"

export function AddItemDialog({ onCreate }: { onCreate: (input: CreateInventoryItemInput) => void }) {
    const { t } = useTranslation(['inventory', 'common'])
    const [open, setOpen] = React.useState(false)
    useActionParamOpen(INVENTORY_ITEM_CREATE_DIALOG_ACTION_ID, () => setOpen(true))
    const [selectedBrandId, setSelectedBrandId] = React.useState<number | undefined>()
    const [initialStock, setInitialStock] = React.useState(EMPTY_INITIAL_STOCK)
    const canReceive = canReceiveInventoryStock(useActionAccess())

    const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        const formData = new FormData(e.currentTarget)
        const stock = canReceive ? parseInitialStock(initialStock) : null
        if (stock === 'incomplete') {
            toast.error(t('inventory:addItemDialog.initialStock.incomplete'))
            return
        }
        onCreate({
            sku: formData.get("sku") as string,
            name: formData.get("name") as string,
            cost_price: parseFloat(formData.get("cost_price") as string),
            retail_price: parseFloat(formData.get("retail_price") as string),
            brandId: selectedBrandId,
            ...(stock ? { initial_stock: stock } : {}),
        })
        setOpen(false)
        setSelectedBrandId(undefined)
        setInitialStock(EMPTY_INITIAL_STOCK)
    }

    return (
        <Dialog open={open} onOpenChange={setOpen}>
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
                                <Input id="sku" name="sku" placeholder={t('inventory:addItemDialog.skuPlaceholder')} required />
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
                        {canReceive ? (
                            <div className="grid min-w-0 gap-2">
                                <p className="text-sm font-medium">{t('inventory:addItemDialog.initialStock.heading')}</p>
                                <InitialStockFields draft={initialStock} onChange={setInitialStock} />
                            </div>
                        ) : null}
                    </div>
                    <DialogFooter>
                        <Button type="button" variant="outline" className="max-sm:min-h-11" onClick={() => setOpen(false)}>{t('common:actions.cancel')}</Button>
                        <Button type="submit" className="max-sm:min-h-11">{t('inventory:addItemDialog.submit')}</Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    )
}
