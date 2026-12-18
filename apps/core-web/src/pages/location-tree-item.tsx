import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Box, ChevronDown, ChevronRight, Folder } from 'lucide-react'
import type { StorageLocation } from '@/api/locations'
import { nameContainsCode } from '@/lib/location-label'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'

interface LocationTreeItemProps {
    location: StorageLocation
    level?: number
    /** Row actions (edit/delete); omitted for members without stock.location.manage. */
    renderActions?: (location: StorageLocation) => React.ReactNode
}

export function LocationTreeItem({ location, level = 0, renderActions }: LocationTreeItemProps) {
    const { t } = useTranslation(['settings'])
    const [expanded, setExpanded] = React.useState(true)
    const hasChildren = location.children && location.children.length > 0
    const inactive = location.is_active === false

    return (
        <div className="select-none">
            <div
                className={cn(
                    "flex items-center gap-2 p-2 hover:bg-muted rounded-md group max-sm:flex-wrap",
                    level > 0 && "ml-4 border-l-2 border-border",
                    inactive && "opacity-60"
                )}
            >
                <button
                    type="button"
                    className="flex min-w-0 flex-1 items-center gap-2 text-left max-sm:basis-full"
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
                        {nameContainsCode(location.name, location.code) ? null : (
                            <Badge variant="outline" className="h-5 shrink-0 whitespace-nowrap font-mono text-xs text-muted-foreground transition-colors group-hover:text-foreground sm:ml-2">
                                {location.code}
                            </Badge>
                        )}
                        {inactive && (
                            <Badge variant="secondary" className="h-5 shrink-0 whitespace-nowrap text-xs">{t('storageLocations.inactive')}</Badge>
                        )}
                    </span>
                </button>

                {renderActions?.(location)}
            </div>

            {expanded && hasChildren && (
                <div className="ml-2">
                    {location.children!.map(child => (
                        <LocationTreeItem key={child.id} location={child} level={level + 1} renderActions={renderActions} />
                    ))}
                </div>
            )}
        </div>
    )
}
