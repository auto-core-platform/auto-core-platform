import { Loader2 } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useCreateLocation, type LocationType, type StorageLocation } from '@/api/locations'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { LocationTextInput, upperCaseLocationCode } from './location-text-field'
import { allowedParentTypes, parentRequired, selectableParents } from '@/lib/location-parent-rules'
import { LocationSeriesFields } from './location-series-fields'
import { useLocationCreateForm } from './use-location-create-form'

const LOCATION_TYPES: readonly LocationType[] = ['warehouse', 'aisle', 'shelf', 'bin', 'customer_storage', 'staging_tote']

interface ParentSelectProps {
    type: LocationType
    value: string
    locations: StorageLocation[]
    onChange: (parentId: string) => void
}

function ParentSelect({ type, value, locations, onChange }: ParentSelectProps) {
    const { t } = useTranslation('settings')
    const isRoot = type === 'warehouse'
    const required = parentRequired(type)
    const options = selectableParents(type, locations)
    return (
        <div className="space-y-2">
            <label htmlFor="location-parent" className="text-sm font-medium">
                {t('storageLocations.form.parent')}
                {required && <span aria-hidden="true" className="text-destructive"> *</span>}
            </label>
            <Select value={value} onValueChange={val => onChange(val === 'none' ? '' : val)} disabled={isRoot}>
                <SelectTrigger id="location-parent">
                    <SelectValue placeholder={isRoot ? t('storageLocations.form.parentNone') : t('storageLocations.form.parentSelect')} />
                </SelectTrigger>
                <SelectContent>
                    {!required && <SelectItem value="none">{t('storageLocations.form.parentNone')}</SelectItem>}
                    {options.map(loc => (
                        <SelectItem key={loc.id} value={loc.id}>
                            {loc.name} ({t(`storageLocations.types.${loc.type}`)})
                        </SelectItem>
                    ))}
                </SelectContent>
            </Select>
            {required && (
                <p className="text-sm text-muted-foreground">
                    {t('storageLocations.form.parentAllowed', { types: allowedParentTypes(type).map(ty => t(`storageLocations.types.${ty}`)).join(', ') })}
                </p>
            )}
        </div>
    )
}

interface LocationCreateCardProps {
    tree: StorageLocation[] | undefined
    refetch: () => unknown
    initialType?: LocationType
    returnTo?: string
}

/** "Lagerort anlegen" card: single location, or a numbered series for staging totes. */
export function LocationCreateCard({ tree, refetch, initialType, returnTo }: LocationCreateCardProps) {
    const { t } = useTranslation('settings')
    const createMutation = useCreateLocation()
    const form = useLocationCreateForm({ tree, createMutation, refetch, initialType })
    const { newItem, isTote, seriesEnabled, fieldErrors, clearFieldError } = form
    const submitReason = createMutation.isPending ? null : form.submitReason

    return (
        <div>
            <Card>
                <CardHeader>
                    <CardTitle>{t('storageLocations.add.title')}</CardTitle>
                </CardHeader>
                <CardContent>
                    <form onSubmit={form.handleCreate} noValidate className="space-y-4">
                        <LocationTextInput
                            id="location-name"
                            focusOnMount
                            label={t('storageLocations.form.name')}
                            value={newItem.name}
                            errorCode={fieldErrors.name}
                            placeholder={t('storageLocations.form.namePlaceholder')}
                            onChange={name => { form.setNewItem({ ...newItem, name }); clearFieldError('name') }}
                        />
                        <LocationTextInput
                            id="location-code"
                            label={t('storageLocations.form.code')}
                            value={newItem.code}
                            errorCode={fieldErrors.code ?? form.codeError}
                            placeholder={t('storageLocations.form.codePlaceholder')}
                            onChange={code => { form.setNewItem({ ...newItem, code: upperCaseLocationCode(code) }); clearFieldError('code') }}
                        />

                        <div className="space-y-2">
                            <label htmlFor="location-type" className="text-sm font-medium">{t('storageLocations.form.type')}</label>
                            <Select value={newItem.type} onValueChange={(val: LocationType) => form.changeType(val)}>
                                <SelectTrigger id="location-type">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    {LOCATION_TYPES.map(type => (
                                        <SelectItem key={type} value={type}>{t(`storageLocations.types.${type}`)}</SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>

                        <ParentSelect
                            type={newItem.type}
                            value={newItem.parentId}
                            locations={form.flatLocations}
                            onChange={parentId => form.setNewItem({ ...newItem, parentId })}
                        />

                        {isTote && (
                            <LocationSeriesFields
                                enabled={seriesEnabled}
                                range={form.seriesRange}
                                onEnabledChange={form.setSeriesEnabled}
                                onRangeChange={form.setSeriesRange}
                                preview={form.seriesPreview}
                            />
                        )}

                        <Button
                            type="submit"
                            className="w-full max-md:min-h-11"
                            disabled={createMutation.isPending || form.submitReason !== null}
                            aria-describedby={disabledReasonDescribedBy('location-submit-reason', submitReason)}
                        >
                            {createMutation.isPending && <Loader2 className="animate-spin mr-2 h-4 w-4" />}
                            {isTote && seriesEnabled ? t('storageLocations.series.submit') : t('storageLocations.form.submit')}
                        </Button>
                        <DisabledReason id="location-submit-reason" reason={submitReason} />
                    </form>
                    {returnTo && (
                        <Link to={returnTo} className="mt-4 inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4">
                            {t('storageLocations.series.backToPicking')}
                        </Link>
                    )}
                </CardContent>
            </Card>
        </div>
    )
}
