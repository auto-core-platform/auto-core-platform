import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Box, ChevronDown, ChevronRight, Folder, Pencil, Trash2 } from 'lucide-react'
import type { StorageLocation } from '@/api/locations'
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

// Editing and deleting need stock.location.manage; readers get no buttons.
function LocationRowActions({ location, onDelete, onEdit }: { location: StorageLocation; onDelete: (id: string) => void; onEdit: (location: StorageLocation) => void }) {
    const { t } = useTranslation(['settings'])
    const [confirmOpen, setConfirmOpen] = React.useState(false)
    return (
        <div className="ml-auto flex shrink-0 opacity-0 transition-opacity pointer-coarse:opacity-100 hover-capable:group-hover:opacity-100 focus-within:opacity-100">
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
                className="min-h-11 min-w-11 text-destructive hover:text-destructive/80 hover:bg-destructive/10"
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
        </div>
    )
}

interface LocationTreeItemProps {
    location: StorageLocation
    level?: number
    onDelete: (id: string) => void
    onEdit: (location: StorageLocation) => void
    canManage: boolean
}

export function LocationTreeItem({ location, level = 0, onDelete, onEdit, canManage }: LocationTreeItemProps) {
    const { t } = useTranslation(['settings'])
    const [expanded, setExpanded] = React.useState(true)
    const hasChildren = location.children && location.children.length > 0
    const inactive = location.is_active === false

    return (
        <div className="select-none">
            <div
                className={cn(
                    "flex items-center gap-2 p-2 hover:bg-muted rounded-md group",
                    level > 0 && "ml-4 border-l-2 border-border",
                    inactive && "opacity-60"
                )}
            >
                <button
                    type="button"
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                    onClick={() => setExpanded(!expanded)}
                    aria-expanded={hasChildren ? expanded : undefined}
                >
                    <span className="flex w-4 shrink-0 items-center gap-1 text-muted-foreground">
                        {hasChildren && (
                            expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />
                        )}
                    </span>

                    {location.type === 'warehouse' ? <Folder className="h-4 w-4 shrink-0 text-info" /> :
                        location.type === 'bin' ? <Box className="h-4 w-4 shrink-0 text-success" /> :
                            <span className="mx-1 h-2 w-2 shrink-0 rounded-full bg-muted-foreground/40" />}

                    <span className="flex min-w-0 flex-1 flex-col items-start gap-0.5 sm:flex-row sm:items-center sm:gap-2">
                        <span className="max-w-full break-normal font-medium text-sm">{location.name}</span>
                        <Badge variant="outline" className="h-5 shrink-0 whitespace-nowrap font-mono text-xs text-muted-foreground transition-colors group-hover:text-foreground sm:ml-2">
                            {location.code}
                        </Badge>
                        {inactive && (
                            <Badge variant="secondary" className="h-5 shrink-0 whitespace-nowrap text-xs">{t('storageLocations.inactive')}</Badge>
                        )}
                    </span>
                </button>

                {canManage && <LocationRowActions location={location} onDelete={onDelete} onEdit={onEdit} />}
            </div>

            {expanded && hasChildren && (
                <div className="ml-2">
                    {location.children!.map(child => (
                        <LocationTreeItem key={child.id} location={child} level={level + 1} onDelete={onDelete} onEdit={onEdit} canManage={canManage} />
                    ))}
                </div>
            )}
        </div>
    )
}
