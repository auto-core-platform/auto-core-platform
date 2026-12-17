import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { LocationType, StorageLocation, useCreateLocation } from '@/api/locations'
import { getErrorMessage } from '@/lib/error-utils'
import { parentRequired, selectableParents } from '@/lib/location-parent-rules'
import { buildLocationSeries, locationSeriesPreview, MAX_LOCATION_SERIES } from '@/lib/location-series'
import type { SeriesRange } from './location-series-fields'
import { locationFieldErrorsFromApi, locationCodeCharsError, locationRequiredErrors, type LocationFieldErrors, type LocationTextField } from './location-text-field'

const EMPTY_ITEM = { name: '', code: '', type: 'warehouse' as LocationType, parentId: '' }
const DEFAULT_RANGE: SeriesRange = { from: '1', to: '50' }

export function flattenLocations(nodes: StorageLocation[], result: StorageLocation[] = []) {
    nodes.forEach(node => {
        result.push(node)
        if (node.children) flattenLocations(node.children, result)
    })
    return result
}

const toNumber = (value: string) => (value.trim() === '' ? NaN : Number(value))

interface Options {
    tree: StorageLocation[] | undefined
    createMutation: ReturnType<typeof useCreateLocation>
    refetch: () => unknown
    initialType?: LocationType
}

/** Form state and submit handlers for creating one storage location or a numbered series of staging totes. */
export function useLocationCreateForm({ tree, createMutation, refetch, initialType }: Options) {
    const { t } = useTranslation('settings')
    const [newItem, setNewItem] = React.useState({ ...EMPTY_ITEM, type: initialType ?? EMPTY_ITEM.type })
    const [seriesEnabled, setSeriesEnabled] = React.useState(false)
    const [seriesRange, setSeriesRange] = React.useState(DEFAULT_RANGE)
    const [fieldErrors, setFieldErrors] = React.useState<LocationFieldErrors>({})
    const clearFieldError = (field: LocationTextField) => setFieldErrors(prev => ({ ...prev, [field]: undefined }))
    const isTote = newItem.type === 'staging_tote'

    const codeError = locationCodeCharsError(newItem.code)
    const needsParent = parentRequired(newItem.type) && !newItem.parentId
    const missingFields = [
        newItem.name === '' && t('storageLocations.form.name'),
        newItem.code === '' && t('storageLocations.form.codeShort'),
        needsParent && t('storageLocations.form.parent'),
    ].filter(Boolean).join(', ')
    // Why the primary action is disabled (shown under the button); null while the form can be submitted.
    const submitReason = missingFields
        ? t('formErrors.missing', { fields: missingFields })
        : codeError ? t('storageLocations.form.codeInvalidReason') : null

    const flatLocations = tree ? flattenLocations(tree) : []
    const warehouses = flatLocations.filter(loc => loc.type === 'warehouse')
    const onlyWarehouseId = warehouses.length === 1 ? warehouses[0].id : ''

    // A staging tote needs a warehouse parent: preselect it when there is exactly one (also once the tree has loaded).
    React.useEffect(() => {
        if (isTote && onlyWarehouseId) {
            setNewItem(prev => (prev.type === 'staging_tote' && !prev.parentId ? { ...prev, parentId: onlyWarehouseId } : prev))
        }
    }, [isTote, onlyWarehouseId])

    // Drop a chosen parent the new type does not accept, so the form never holds a combination the backend rejects.
    const changeType = (type: LocationType) =>
        setNewItem(prev => ({
            ...prev,
            type,
            parentId: selectableParents(type, flatLocations).some(loc => loc.id === prev.parentId) ? prev.parentId : '',
        }))

    const resetForm = () => {
        setNewItem(prev => ({ ...EMPTY_ITEM, type: prev.type, parentId: prev.type === 'staging_tote' ? prev.parentId : '' }))
        setFieldErrors({})
        setSeriesEnabled(false)
        setSeriesRange(DEFAULT_RANGE)
        refetch()
    }

    const seriesPreview = locationSeriesPreview({
        name: newItem.name,
        code: newItem.code,
        from: toNumber(seriesRange.from),
        to: toNumber(seriesRange.to),
    })

    const createSeries = async () => {
        const series = buildLocationSeries({
            name: newItem.name,
            code: newItem.code,
            from: toNumber(seriesRange.from),
            to: toNumber(seriesRange.to),
        })
        if (!series.ok) {
            toast.error(t(`storageLocations.series.errors.${series.error}`, { max: MAX_LOCATION_SERIES }))
            return
        }
        let created = 0
        try {
            for (const entry of series.entries) {
                await createMutation.mutateAsync({ ...entry, type: newItem.type, parentId: newItem.parentId || undefined })
                created += 1
            }
            toast.success(t('storageLocations.series.created', { count: created }))
            resetForm()
        } catch (error: unknown) {
            if (created > 0) refetch()
            const message = getErrorMessage(error, t('storageLocations.toast.createFailed'))
            toast.error(created > 0 ? `${message}. ${t('storageLocations.series.failed', { count: created })}` : message)
        }
    }

    const createSingle = async () => {
        try {
            await createMutation.mutateAsync({
                name: newItem.name,
                code: newItem.code,
                type: newItem.type,
                parentId: newItem.parentId || undefined,
            })
            toast.success(t('storageLocations.toast.created'))
            resetForm()
        } catch (error: unknown) {
            const fromApi = locationFieldErrorsFromApi(error)
            setFieldErrors(fromApi)
            if (Object.keys(fromApi).length === 0) toast.error(getErrorMessage(error, t('storageLocations.toast.createFailed')))
        }
    }

    const handleCreate = async (e: React.FormEvent) => {
        e.preventDefault()
        if (createMutation.isPending) return
        const missing = locationRequiredErrors(newItem)
        setFieldErrors(missing)
        if (Object.keys(missing).length > 0) return
        await (isTote && seriesEnabled ? createSeries() : createSingle())
    }

    return {
        newItem,
        setNewItem,
        isTote,
        seriesEnabled,
        setSeriesEnabled,
        seriesRange,
        seriesPreview,
        setSeriesRange,
        flatLocations,
        changeType,
        codeError,
        submitReason,
        needsParent,
        fieldErrors,
        clearFieldError,
        handleCreate,
    }
}
