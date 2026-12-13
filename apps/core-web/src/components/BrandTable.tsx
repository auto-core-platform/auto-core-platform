import * as React from "react"
import { useTranslation } from "react-i18next"
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from "@/components/ui/table"
import { Badge } from "@/components/ui/badge"
import { can } from "@/access/access"
import { useAccess } from "@/access/use-access"
import { Button } from "@/components/ui/button"
import {
    AlertDialog,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Trash2, Edit2, Merge, Power } from "lucide-react"
import type { Brand } from "@/api/types"
import { useDeleteBrand, useUpdateBrand } from "@/api/brands"
import { BrandMergeDialog } from "./BrandMergeDialog"
import { toast } from "sonner"
import { getErrorMessage } from "@/lib/error-utils"
import { useIsMobile } from "@/hooks/use-mobile"

interface BrandTableProps {
    brands: Brand[]
    /** All brands, so a merge can target a brand the list filter hides. */
    allBrands?: Brand[]
    onEdit: (brand: Brand) => void
}

function BrandActiveToggle({ brand }: { brand: Brand }) {
    const { t } = useTranslation('settings')
    const updateMutation = useUpdateBrand()
    const toggle = async () => {
        try {
            await updateMutation.mutateAsync({ id: brand.id, isActive: !brand.isActive })
            toast.success(brand.isActive ? t('brands.toast.deactivated') : t('brands.toast.activated'))
        } catch (caught: unknown) {
            toast.error(getErrorMessage(caught, t('brands.toast.saveFailed')))
        }
    }
    const aria = brand.isActive
        ? t('brands.table.deactivateAria', { name: brand.name })
        : t('brands.table.activateAria', { name: brand.name })
    return (
        <Button variant="ghost" size="icon" className="min-h-11 min-w-11" aria-label={aria} title={aria} disabled={updateMutation.isPending} onClick={toggle}>
            <Power className="h-4 w-4" />
        </Button>
    )
}

function BrandRowActions({
    brand,
    onEdit,
    onDelete,
    onMerge,
}: {
    brand: Brand
    onEdit: (brand: Brand) => void
    onDelete: (brand: Brand) => void
    onMerge: (brand: Brand) => void
}) {
    const { t } = useTranslation('settings')
    const access = useAccess()

    return (
        <>
            {can(access, 'brand.update') ? <BrandActiveToggle brand={brand} /> : null}
            {can(access, 'brand.update') ? (
                <Button variant="ghost" size="icon" className="min-h-11 min-w-11" aria-label={t('brands.table.mergeAria', { name: brand.name })} onClick={() => onMerge(brand)}>
                    <Merge className="h-4 w-4" />
                </Button>
            ) : null}
            {can(access, 'brand.update') ? (
                <Button variant="ghost" size="icon" className="min-h-11 min-w-11" aria-label={t('brands.table.editAria', { name: brand.name })} onClick={() => onEdit(brand)}>
                    <Edit2 className="h-4 w-4" />
                </Button>
            ) : null}
            {can(access, 'brand.delete') ? (
                <Button variant="ghost" size="icon" className="min-h-11 min-w-11 text-destructive" aria-label={t('brands.table.deleteAria', { name: brand.name })} onClick={() => onDelete(brand)}>
                    <Trash2 className="h-4 w-4" />
                </Button>
            ) : null}
        </>
    )
}

function BrandDeleteDialog({ brand, open, onClose }: { brand: Brand | null; open: boolean; onClose: () => void }) {
    const { t } = useTranslation('settings')
    const deleteMutation = useDeleteBrand()
    const [error, setError] = React.useState<string | null>(null)

    const close = () => {
        setError(null)
        onClose()
    }

    const confirm = async () => {
        if (!brand) return
        try {
            await deleteMutation.mutateAsync(brand.id)
            toast.success(t('brands.toast.deleted'))
            close()
        } catch (caught: unknown) {
            setError(getErrorMessage(caught, t('brands.toast.deleteFailed')))
        }
    }

    return (
        <AlertDialog open={open} onOpenChange={(open) => { if (!open) close() }}>
            <AlertDialogContent>
                <AlertDialogHeader>
                    <AlertDialogTitle>{t('brands.table.deleteTitle', { name: brand?.name ?? '' })}</AlertDialogTitle>
                    <AlertDialogDescription>{t('brands.table.deleteConfirm')}</AlertDialogDescription>
                </AlertDialogHeader>
                {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                <AlertDialogFooter>
                    <AlertDialogCancel className="min-h-11">{t('brands.table.deleteCancel')}</AlertDialogCancel>
                    {/* A plain button: AlertDialogAction would close the dialog before the delete result is known. */}
                    <Button
                        variant="destructive"
                        className="min-h-11"
                        disabled={deleteMutation.isPending}
                        onClick={confirm}
                    >
                        {t('brands.table.deleteAction')}
                    </Button>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    )
}

type RowListProps = {
    brands: Brand[]
    onEdit: (brand: Brand) => void
    onDelete: (brand: Brand) => void
    onMerge: (brand: Brand) => void
}

function BrandLogo({ brand, className }: { brand: Brand; className: string }) {
    return brand.logoUrl ? (
        <img src={brand.logoUrl} alt={brand.name} className={`${className} rounded border bg-card object-contain`} />
    ) : (
        <div className={`${className} flex items-center justify-center rounded border bg-muted/50 text-xs font-bold uppercase text-muted-foreground`}>
            {brand.name.substring(0, 2)}
        </div>
    )
}

function BrandTypeBadges({ brand }: { brand: Brand }) {
    const { t } = useTranslation('settings')
    return (
        <div className="flex flex-wrap gap-1">
            {brand.isVehicleMake && <Badge>{t('brands.table.vehicleMakeBadge')}</Badge>}
            {brand.isPartManufacturer && <Badge variant="secondary">{t('brands.table.partManufacturerBadge')}</Badge>}
            {!brand.isActive && <Badge variant="outline">{t('brands.table.inactiveBadge')}</Badge>}
        </div>
    )
}

function BrandMobileList({ brands, onEdit, onDelete, onMerge }: RowListProps) {
    return (
        <ul className="divide-y rounded-md border">
            {brands.map((brand) => (
                <li key={brand.id} className="flex items-center justify-between gap-3 p-3">
                    <div className="flex min-w-0 items-center gap-3">
                        <BrandLogo brand={brand} className="h-8 w-8 shrink-0" />
                        <div className="min-w-0 space-y-1">
                            <p className="break-words font-medium">{brand.name}</p>
                            <BrandTypeBadges brand={brand} />
                        </div>
                    </div>
                    <div className="flex shrink-0 gap-1">
                        <BrandRowActions brand={brand} onEdit={onEdit} onDelete={onDelete} onMerge={onMerge} />
                    </div>
                </li>
            ))}
        </ul>
    )
}

function BrandDesktopTable({ brands, onEdit, onDelete, onMerge }: RowListProps) {
    const { t } = useTranslation('settings')
    return (
        <div className="border rounded-md">
            <Table>
                <TableHeader>
                    <TableRow>
                        <TableHead className="w-[80px]">{t('brands.table.logo')}</TableHead>
                        <TableHead>{t('brands.table.name')}</TableHead>
                        <TableHead>{t('brands.table.type')}</TableHead>
                        <TableHead className="text-right">{t('brands.table.actions')}</TableHead>
                    </TableRow>
                </TableHeader>
                <TableBody>
                    {brands.map((brand) => (
                        <TableRow key={brand.id}>
                            <TableCell><BrandLogo brand={brand} className="h-8 w-8" /></TableCell>
                            <TableCell className="font-medium">{brand.name}</TableCell>
                            <TableCell><BrandTypeBadges brand={brand} /></TableCell>
                            <TableCell className="text-right">
                                <div className="flex justify-end gap-2">
                                    <BrandRowActions brand={brand} onEdit={onEdit} onDelete={onDelete} onMerge={onMerge} />
                                </div>
                            </TableCell>
                        </TableRow>
                    ))}
                </TableBody>
            </Table>
        </div>
    )
}

export function BrandTable({ brands, allBrands, onEdit }: BrandTableProps) {
    const isMobile = useIsMobile()
    const [pendingDelete, setPendingDelete] = React.useState<Brand | null>(null)
    // The brand stays set while the dialog closes, so its title does not go blank mid-animation.
    const [deleteOpen, setDeleteOpen] = React.useState(false)
    const requestDelete = (brand: Brand) => {
        setPendingDelete(brand)
        setDeleteOpen(true)
    }
    const [mergeSource, setMergeSource] = React.useState<Brand | null>(null)
    const { t } = useTranslation('settings')
    const List = isMobile ? BrandMobileList : BrandDesktopTable

    return (
        <>
            {brands.length === 0 ? (
                <p className="py-8 text-center text-sm text-muted-foreground">{t('brands.filters.empty')}</p>
            ) : (
                <List brands={brands} onEdit={onEdit} onDelete={requestDelete} onMerge={setMergeSource} />
            )}
            <BrandMergeDialog brand={mergeSource} brands={allBrands ?? brands} open={mergeSource !== null} onClose={() => setMergeSource(null)} />
            <BrandDeleteDialog brand={pendingDelete} open={deleteOpen} onClose={() => setDeleteOpen(false)} />
        </>
    )
}
