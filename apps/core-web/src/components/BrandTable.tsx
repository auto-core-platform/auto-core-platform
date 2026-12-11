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
import { Trash2, Edit2 } from "lucide-react"
import type { Brand } from "@/api/types"
import { useDeleteBrand } from "@/api/brands"
import { toast } from "sonner"
import { getErrorMessage } from "@/lib/error-utils"
import { useIsMobile } from "@/hooks/use-mobile"

interface BrandTableProps {
    brands: Brand[]
    onEdit: (brand: Brand) => void
}

function BrandRowActions({
    brand,
    onEdit,
    onDelete,
}: {
    brand: Brand
    onEdit: (brand: Brand) => void
    onDelete: (id: number) => void
}) {
    const { t } = useTranslation('settings')
    const access = useAccess()

    return (
        <>
            {can(access, 'brand.update') ? (
                <Button variant="ghost" size="icon" aria-label={t('brands.table.editAria', { name: brand.name })} onClick={() => onEdit(brand)}>
                    <Edit2 className="h-4 w-4" />
                </Button>
            ) : null}
            {can(access, 'brand.delete') ? (
                <Button variant="ghost" size="icon" className="text-destructive" aria-label={t('brands.table.deleteAria', { name: brand.name })} onClick={() => onDelete(brand.id)}>
                    <Trash2 className="h-4 w-4" />
                </Button>
            ) : null}
        </>
    )
}

export function BrandTable({ brands, onEdit }: BrandTableProps) {
    const { t } = useTranslation('settings')
    const deleteMutation = useDeleteBrand()
    const isMobile = useIsMobile()

    const handleDelete = async (id: number) => {
        if (!confirm(t('brands.table.deleteConfirm'))) return
        try {
            await deleteMutation.mutateAsync(id)
            toast.success(t('brands.toast.deleted'))
        } catch (error: unknown) {
            toast.error(getErrorMessage(error, t('brands.toast.deleteFailed')))
        }
    }

    if (isMobile) {
        return (
            <ul className="divide-y rounded-md border">
                {brands.map((brand) => (
                    <li key={brand.id} className="flex items-center justify-between gap-3 p-3">
                        <div className="flex min-w-0 items-center gap-3">
                            {brand.logoUrl ? (
                                <img src={brand.logoUrl} alt={brand.name} className="h-8 w-8 shrink-0 rounded border bg-card object-contain" />
                            ) : (
                                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded border bg-muted/50 text-xs font-bold uppercase text-muted-foreground">
                                    {brand.name.substring(0, 2)}
                                </div>
                            )}
                            <div className="min-w-0 space-y-1">
                                <p className="break-words font-medium">{brand.name}</p>
                                <div className="flex flex-wrap gap-1">
                                    {brand.isVehicleMake && (
                                        <Badge>{t('brands.table.vehicleMakeBadge')}</Badge>
                                    )}
                                    {brand.isPartManufacturer && (
                                        <Badge variant="secondary">{t('brands.table.partManufacturerBadge')}</Badge>
                                    )}
                                </div>
                            </div>
                        </div>
                        <div className="flex shrink-0 gap-1">
                            <BrandRowActions brand={brand} onEdit={onEdit} onDelete={handleDelete} />
                        </div>
                    </li>
                ))}
            </ul>
        )
    }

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
                            <TableCell>
                                {brand.logoUrl ? (
                                    <img src={brand.logoUrl} alt={brand.name} className="w-8 h-8 object-contain rounded border bg-card" />
                                ) : (
                                    <div className="w-8 h-8 rounded border bg-muted/50 flex items-center justify-center text-xs text-muted-foreground font-bold uppercase">
                                        {brand.name.substring(0, 2)}
                                    </div>
                                )}
                            </TableCell>
                            <TableCell className="font-medium">{brand.name}</TableCell>
                            <TableCell>
                                <div className="flex gap-1 flex-wrap">
                                    {brand.isVehicleMake && (
                                        <Badge>{t('brands.table.vehicleMakeBadge')}</Badge>
                                    )}
                                    {brand.isPartManufacturer && (
                                        <Badge variant="secondary">{t('brands.table.partManufacturerBadge')}</Badge>
                                    )}
                                </div>
                            </TableCell>
                            <TableCell className="text-right">
                                <div className="flex justify-end gap-2">
                                    <BrandRowActions brand={brand} onEdit={onEdit} onDelete={handleDelete} />
                                </div>
                            </TableCell>
                        </TableRow>
                    ))}
                </TableBody>
            </Table>
        </div>
    )
}