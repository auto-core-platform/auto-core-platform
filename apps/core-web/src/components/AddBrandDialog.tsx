import * as React from "react"
import { useTranslation } from "react-i18next"
import { Plus } from "lucide-react"
import { toast } from "sonner"

import { can } from "@/access/access"
import { useAccess } from "@/access/use-access"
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
import { FieldError, fieldInvalidProps } from "@/components/ui/field-error"
import { Label } from "@/components/ui/label"
import { REQUIRED_LABEL_CLASS } from "@/components/ui/required-label"
import { Checkbox } from "@/components/ui/checkbox"
import { useCreateBrand, useUpdateBrand } from "@/api/brands"
import type { Brand } from "@/api/types"
import { brandSaveErrors, isValidLogoUrl, type BrandFormErrors } from "@/components/brand-form-errors"

interface AddBrandDialogProps {
    brand?: Brand | null
    onClose?: () => void
}

type BrandPayload = Pick<Brand, 'name' | 'isVehicleMake' | 'isPartManufacturer' | 'logoUrl'>

function readBrandForm(form: HTMLFormElement): { payload: BrandPayload; logoRaw: string } {
    const formData = new FormData(form)
    const logoRaw = formData.get("logoUrl") as string
    return {
        logoRaw,
        payload: {
            name: formData.get("name") as string,
            isVehicleMake: formData.get("isVehicleMake") === "on",
            isPartManufacturer: formData.get("isPartManufacturer") === "on",
            logoUrl: logoRaw.trim() || undefined,
        },
    }
}

function BrandFormFields({ brand, errors }: { brand?: Brand | null; errors: BrandFormErrors }) {
    const { t } = useTranslation('settings')
    return (
        <div className="grid gap-4 py-4">
            <div className="grid gap-2">
                <Label htmlFor="name" className={REQUIRED_LABEL_CLASS}>{t('brands.addDialog.name')}</Label>
                <Input
                    id="name"
                    name="name"
                    defaultValue={brand?.name}
                    placeholder={t('brands.addDialog.namePlaceholder')}
                    aria-required
                    {...fieldInvalidProps('brand-name-error', errors.name)}
                />
                <FieldError id="brand-name-error" message={errors.name} />
            </div>
            <div className="space-y-4">
                <Label id="brand-types-label">{t('brands.addDialog.typesLabel')}</Label>
                <div
                    role="group"
                    aria-labelledby="brand-types-label"
                    className="flex flex-col gap-3"
                    {...fieldInvalidProps('brand-types-error', errors.types)}
                >
                    <div className="flex items-center space-x-2">
                        <Checkbox id="isVehicleMake" name="isVehicleMake" defaultChecked={brand?.isVehicleMake} />
                        <Label htmlFor="isVehicleMake" className="font-normal">{t('brands.addDialog.vehicleMake')}</Label>
                    </div>
                    <div className="flex items-center space-x-2">
                        <Checkbox id="isPartManufacturer" name="isPartManufacturer" defaultChecked={brand?.isPartManufacturer} />
                        <Label htmlFor="isPartManufacturer" className="font-normal">{t('brands.addDialog.partManufacturer')}</Label>
                    </div>
                </div>
                <FieldError id="brand-types-error" message={errors.types} />
            </div>
            <div className="grid gap-2">
                <Label htmlFor="logoUrl">{t('brands.addDialog.logoUrl')}</Label>
                <Input
                    id="logoUrl"
                    name="logoUrl"
                    defaultValue={brand?.logoUrl ?? ''}
                    placeholder={t('brands.addDialog.logoUrlPlaceholder')}
                    {...fieldInvalidProps('brand-logo-url-error', errors.logoUrl)}
                />
                <FieldError id="brand-logo-url-error" message={errors.logoUrl} />
            </div>
            <FieldError message={errors.form} />
        </div>
    )
}

export function AddBrandDialog({ brand, onClose }: AddBrandDialogProps) {
    const { t } = useTranslation(['settings', 'common'])
    const [open, setOpen] = React.useState(false)
    const canCreate = can(useAccess(), 'brand.create')
    const createMutation = useCreateBrand()
    const updateMutation = useUpdateBrand()
    const [errors, setErrors] = React.useState<BrandFormErrors>({})

    React.useEffect(() => {
        if (brand) setOpen(true)
    }, [brand])

    const handleClose = (isOpen: boolean) => {
        setOpen(isOpen)
        setErrors({})
        if (!isOpen && onClose) onClose()
    }

    const save = async (payload: BrandPayload) => {
        if (brand) {
            await updateMutation.mutateAsync({ id: brand.id, ...payload })
            toast.success(t('brands.toast.updated'))
        } else {
            await createMutation.mutateAsync(payload)
            toast.success(t('brands.toast.created'))
        }
    }

    const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        if (createMutation.isPending || updateMutation.isPending) return
        const { payload, logoRaw } = readBrandForm(e.currentTarget)
        if (!payload.name.trim()) {
            setErrors({ name: t('formErrors.nameRequired') })
            return
        }
        if (!payload.isVehicleMake && !payload.isPartManufacturer) {
            setErrors({ types: t('brands.addDialog.typeRequired') })
            return
        }
        if (!isValidLogoUrl(logoRaw)) {
            setErrors({ logoUrl: t('brands.addDialog.logoUrlInvalid') })
            return
        }
        setErrors({})
        try {
            await save(payload)
            handleClose(false)
        } catch (error: unknown) {
            setErrors(brandSaveErrors(error, t('brands.toast.saveFailed')))
        }
    }

    return (
        <Dialog open={open} onOpenChange={handleClose}>
            {!brand && canCreate && (
                <DialogTrigger asChild>
                    <Button size="sm">
                        <Plus className="mr-2 h-4 w-4" /> {t('brands.addDialog.trigger')}
                    </Button>
                </DialogTrigger>
            )}
            <DialogContent>
                <form onSubmit={handleSubmit} noValidate>
                    <DialogHeader>
                        <DialogTitle>{brand ? t('brands.addDialog.editTitle') : t('brands.addDialog.addTitle')}</DialogTitle>
                    </DialogHeader>
                    <BrandFormFields brand={brand} errors={errors} />
                    <DialogFooter>
                        <Button type="button" variant="outline" onClick={() => handleClose(false)}>{t('common:actions.cancel')}</Button>
                        <Button type="submit" disabled={createMutation.isPending || updateMutation.isPending}>
                            {brand ? t('brands.addDialog.saveChanges') : t('brands.addDialog.create')}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    )
}
