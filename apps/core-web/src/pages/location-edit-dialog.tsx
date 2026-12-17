import * as React from 'react'
import { Loader2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useUpdateLocation, type LocationType, type StorageLocation } from '@/api/locations'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { getErrorMessage } from '@/lib/error-utils'
import { InfoHint } from '@/components/ui/info-hint'
import { flattenLocations } from './use-location-create-form'
import { LocationTextInput, locationFieldErrorsFromApi, locationRequiredErrors, upperCaseLocationCode, type LocationFieldErrors } from './location-text-field'

// Mirrors the hierarchy rules of the API (location-hierarchy.helpers.ts).
const ALLOWED_PARENT_TYPES: Partial<Record<LocationType, readonly LocationType[]>> = {
    aisle: ['warehouse'],
    shelf: ['aisle', 'warehouse'],
    bin: ['shelf', 'aisle', 'warehouse'],
    customer_storage: ['warehouse'],
    staging_tote: ['warehouse'],
}

/** Active locations of an allowed type that the edited location may sit under. */
export function selectableParents(location: StorageLocation, tree: StorageLocation[]): StorageLocation[] {
    const allowed = ALLOWED_PARENT_TYPES[location.type] ?? []
    return flattenLocations(tree).filter(loc => loc.id !== location.id && loc.is_active !== false && allowed.includes(loc.type))
}

interface LocationEditDialogProps {
    location: StorageLocation | null
    tree: StorageLocation[]
    onClose: () => void
}

function EditForm({ location, tree, onClose }: { location: StorageLocation; tree: StorageLocation[]; onClose: () => void }) {
    const { t } = useTranslation(['settings', 'common'])
    const updateMutation = useUpdateLocation()
    const [fieldErrors, setFieldErrors] = React.useState<LocationFieldErrors>({})
    const [name, setName] = React.useState(location.name)
    const [code, setCode] = React.useState(location.code)
    const [parentId, setParentId] = React.useState(location.parent_id ?? '')
    const [isActive, setIsActive] = React.useState(location.is_active !== false)
    const isRoot = location.type === 'warehouse'
    const stockPositions = location._count?.countableStocks ?? 0
    const parents = selectableParents(location, tree)
    const currentParent = parents.some(loc => loc.id === location.parent_id)
        ? undefined
        : flattenLocations(tree).find(loc => loc.id === location.parent_id)

    const handleSubmit = async (event: React.FormEvent) => {
        event.preventDefault()
        if (updateMutation.isPending) return
        const missing = locationRequiredErrors({ name, code }, location.code)
        setFieldErrors(missing)
        if (Object.keys(missing).length > 0) return
        try {
            await updateMutation.mutateAsync({
                id: location.id,
                name: name.trim(),
                code: code.trim(),
                ...(isRoot || !parentId || parentId === location.parent_id ? {} : { parentId }),
                isActive,
            })
            toast.success(t('storageLocations.toast.updated'))
            onClose()
        } catch (error: unknown) {
            const fromApi = locationFieldErrorsFromApi(error)
            setFieldErrors(fromApi)
            if (Object.keys(fromApi).length === 0) toast.error(getErrorMessage(error, t('storageLocations.toast.updateFailed')))
        }
    }

    return (
        <form onSubmit={handleSubmit} noValidate className="space-y-4">
            <LocationTextInput
                id="location-edit-name"
                label={t('storageLocations.form.name')}
                value={name}
                errorCode={fieldErrors.name}
                onChange={value => { setName(value); setFieldErrors(prev => ({ ...prev, name: undefined })) }}
            />
            <LocationTextInput
                id="location-edit-code"
                label={t('storageLocations.form.code')}
                value={code}
                errorCode={fieldErrors.code}
                onChange={value => { setCode(upperCaseLocationCode(value)); setFieldErrors(prev => ({ ...prev, code: undefined })) }}
            />
            <div className="space-y-2">
                <label htmlFor="location-edit-parent" className="text-sm font-medium">{t('storageLocations.form.parent')}</label>
                <Select value={parentId} onValueChange={setParentId} disabled={isRoot}>
                    <SelectTrigger id="location-edit-parent">
                        <SelectValue placeholder={isRoot ? t('storageLocations.form.parentNone') : t('storageLocations.form.parentSelect')} />
                    </SelectTrigger>
                    <SelectContent>
                        {currentParent && (
                            <SelectItem value={currentParent.id} disabled>
                                {currentParent.name} ({t(`storageLocations.types.${currentParent.type}`)})
                            </SelectItem>
                        )}
                        {parents.map(loc => (
                            <SelectItem key={loc.id} value={loc.id}>
                                {loc.name} ({t(`storageLocations.types.${loc.type}`)})
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            </div>
            <div className="flex items-center gap-2">
                <label htmlFor="location-edit-active" className="flex min-h-11 items-center gap-2 text-sm font-medium">
                    <Checkbox id="location-edit-active" checked={isActive} onCheckedChange={checked => setIsActive(checked === true)} />
                    {t('storageLocations.edit.active')}
                </label>
                <InfoHint label={t('storageLocations.edit.activeHintAria')}>{t('storageLocations.edit.activeHint')}</InfoHint>
            </div>
            {!isActive && location.is_active !== false && stockPositions > 0 && (
                <p role="status" className="text-sm text-muted-foreground">
                    {t('storageLocations.edit.stockRemains', { count: stockPositions })}
                </p>
            )}
            <DialogFooter className="max-sm:gap-2">
                <Button type="button" variant="outline" className="max-md:min-h-11" onClick={onClose}>{t('storageLocations.cancel')}</Button>
                <Button type="submit" className="max-md:min-h-11" disabled={updateMutation.isPending}>
                    {updateMutation.isPending && <Loader2 className="animate-spin mr-2 h-4 w-4" />}
                    {t('storageLocations.edit.save')}
                </Button>
            </DialogFooter>
        </form>
    )
}

/** "Lagerort bearbeiten": name, code, parent and active flag of an existing location. */
export function LocationEditDialog({ location, tree, onClose }: LocationEditDialogProps) {
    const { t } = useTranslation('settings')
    return (
        <Dialog open={location !== null} onOpenChange={open => { if (!open) onClose() }}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>{t('storageLocations.edit.title')}</DialogTitle>
                </DialogHeader>
                {location ? <EditForm key={location.id} location={location} tree={tree} onClose={onClose} /> : null}
            </DialogContent>
        </Dialog>
    )
}
