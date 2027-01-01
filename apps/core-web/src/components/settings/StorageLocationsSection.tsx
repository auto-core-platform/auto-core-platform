import * as React from "react"
import { useTranslation } from "react-i18next"
import { useSearchParams } from "react-router-dom"
import { Pencil, Trash2 } from "lucide-react"
import { toast } from "sonner"

import { can } from "@/access/access"
import { useAccess } from "@/access/use-access"
import { useLocationTree, useDeleteLocation, type StorageLocation } from "@/api/locations"
import { LocationRowActions } from "@/components/settings/location-row-actions"
import { SettingsTabLoadingState } from "@/components/settings/settings-tab-shared"
import { useBinLabelPalette } from "@/components/settings/use-bin-label-palette"
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Empty, EmptyDescription } from "@/components/ui/empty"
import { PrintLabelDialog } from "@/features/labels/PrintLabelDialog"
import { getErrorMessage } from "@/lib/error-utils"
import { safeReturnPath } from "@/lib/safe-return-path"
import { LocationCreateCard } from "@/pages/location-create-card"
import { LocationEditDialog } from "@/pages/location-edit-dialog"
import { LocationTreeItem } from "@/pages/location-tree-item"

// Editing and deleting need stock.location.manage; readers only get the label button of a bin.
function LocationManageActions({ location, onDelete, onEdit }: { location: StorageLocation; onDelete: (id: string) => void; onEdit: (location: StorageLocation) => void }) {
    const { t } = useTranslation(['settings'])
    const [confirmOpen, setConfirmOpen] = React.useState(false)
    return (
        <>
            <Button
                variant="ghost"
                size="icon"
                className="min-h-11 min-w-11"
                aria-label={t('storageLocations.editAria', { name: location.name, code: location.code })}
                onClick={(e) => {
                    e.stopPropagation()
                    onEdit(location)
                }}
            >
                <Pencil className="h-4 w-4" />
            </Button>
            <Button
                variant="ghost"
                size="icon"
                className="min-h-11 min-w-11 text-destructive hover:text-destructive/80"
                aria-label={t('storageLocations.deleteAria', { name: location.name, code: location.code })}
                onClick={(e) => {
                    e.stopPropagation()
                    setConfirmOpen(true)
                }}
            >
                <Trash2 className="h-4 w-4" />
            </Button>
            <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>{t('storageLocations.deleteTitle')}</AlertDialogTitle>
                        <AlertDialogDescription>{t('storageLocations.deleteConfirm', { name: location.name })}</AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>{t('storageLocations.cancel')}</AlertDialogCancel>
                        <AlertDialogAction onClick={() => onDelete(location.id)}>{t('storageLocations.deleteAction')}</AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </>
    )
}

export function StorageLocationsSection() {
    const { t } = useTranslation(['settings', 'common'])
    const { data: tree, isLoading, refetch } = useLocationTree({ includeInactive: true })
    const { data: activeTree } = useLocationTree()
    const [editing, setEditing] = React.useState<StorageLocation | null>(null)
    const deleteMutation = useDeleteLocation()
    const canManage = can(useAccess(), 'stock.location.manage')
    const [labelBin, setLabelBin] = React.useState<StorageLocation | null>(null)
    useBinLabelPalette(tree, setLabelBin)
    const [searchParams] = useSearchParams()
    const initialType = searchParams.get('type') === 'staging_tote' ? 'staging_tote' : undefined
    const returnTo = safeReturnPath(searchParams.get('returnTo'))

    const handleDelete = async (id: string) => {
        try {
            await deleteMutation.mutateAsync(id)
            toast.success(t('storageLocations.toast.deleted'))
            refetch()
        } catch (error: unknown) {
            toast.error(getErrorMessage(error, t('storageLocations.toast.deleteFailed')))
        }
    }

    return (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="md:col-span-2 space-y-4">
                <Card>
                    <CardContent className="p-4">
                        {isLoading ? (
                            <SettingsTabLoadingState className="p-8" label={t('storageLocations.loading')} />
                        ) : tree?.length === 0 ? (
                            <Empty>
                                <EmptyDescription>{t('storageLocations.empty')}</EmptyDescription>
                            </Empty>
                        ) : (
                            <div className="space-y-1">
                                {tree?.map(loc => (
                                    <LocationTreeItem
                                        key={loc.id}
                                        location={loc}
                                        renderActions={row => (
                                            <LocationRowActions location={row} onPrintLabel={setLabelBin}>
                                                {canManage ? <LocationManageActions location={row} onDelete={handleDelete} onEdit={setEditing} /> : null}
                                            </LocationRowActions>
                                        )}
                                    />
                                ))}
                            </div>
                        )}
                    </CardContent>
                </Card>
            </div>

            {canManage ? <LocationCreateCard tree={activeTree} refetch={refetch} initialType={initialType} returnTo={returnTo} /> : null}
            {canManage ? <LocationEditDialog location={editing} tree={tree ?? []} onClose={() => setEditing(null)} /> : null}
            {labelBin ? <PrintLabelDialog label={{ code: labelBin.code, name: labelBin.name }} onClose={() => setLabelBin(null)} /> : null}
        </div>
    )
}
