import { useTranslation } from 'react-i18next'
import type { Customer } from '@/api/types'
import { Alert } from '@/components/ui/alert'
import { formatIsoDateOnlyLocalized } from '@/lib/format'
import { isFuelType, isVehicleType } from './vehicle-technical'
import { useLocalizedCopy, VEHICLE_NOVA_CLASS_OPTIONS, VEHICLE_REGULATORY_FIELDS } from './vehicle-regulatory-copy'
import type { VehicleEditField, VehicleFieldConflict } from './vehicle-edit-payload'

const DIALOG_LABEL_KEYS = {
    make: 'dialog.make',
    model: 'dialog.model',
    year: 'dialog.year',
    engine_code: 'dialog.engineCode',
    vin: 'dialog.vin',
    plate: 'dialog.plate',
    customer_id: 'dialog.customer',
    pickerl_annual: 'dialog.conflict.annual',
    vehicle_type: 'technical.vehicleType',
    fuel_type: 'technical.fuelType',
    power_kw: 'technical.powerKw',
    color: 'technical.color',
    national_code: 'technical.nationalCode',
} as const

const REGULATORY_LABELS = {
    first_registration_date: VEHICLE_REGULATORY_FIELDS.firstRegistrationDate,
    co2_wltp_g_km: VEHICLE_REGULATORY_FIELDS.co2Wltp,
    co2_nedc_g_km: VEHICLE_REGULATORY_FIELDS.co2Nedc,
    typenschein_no: VEHICLE_REGULATORY_FIELDS.typenscheinNo,
    nova_class: VEHICLE_REGULATORY_FIELDS.novaClass,
    emission_class: VEHICLE_REGULATORY_FIELDS.emissionClass,
} as const

/** Fails the type check when a new editable field has no label. */
const LABELLED: Record<VehicleEditField, unknown> = { ...DIALOG_LABEL_KEYS, ...REGULATORY_LABELS }

export type VehicleConflictState = { message: string; rows: VehicleFieldConflict[] }

const ownerName = (value: unknown) => {
    const customer = value as Customer | null
    return customer ? customer.company_name || `${customer.first_name} ${customer.last_name}` : '—'
}

/** AUT-3634: names each field somebody else changed meanwhile, with the typed and the stored value. */
export function VehicleFieldConflictNotice({ conflict }: { conflict: VehicleConflictState | null }) {
    const { t, i18n } = useTranslation('vehicles')
    const localized = useLocalizedCopy()
    const { t: tCommon } = useTranslation('common')
    if (!conflict) return null

    const label = (field: VehicleEditField) =>
        field in REGULATORY_LABELS
            ? localized(LABELLED[field] as (typeof REGULATORY_LABELS)[keyof typeof REGULATORY_LABELS])
            : t(LABELLED[field] as (typeof DIALOG_LABEL_KEYS)[keyof typeof DIALOG_LABEL_KEYS])

    const choiceText = (field: VehicleEditField, value: unknown) => {
        if (field === 'vehicle_type' && isVehicleType(value)) return tCommon(`vehicleType.${value}`)
        if (field === 'fuel_type' && isFuelType(value)) return tCommon(`fuelType.${value}`)
        const nova = field === 'nova_class' ? VEHICLE_NOVA_CLASS_OPTIONS.find((option) => option.value === value) : undefined
        return nova ? localized(nova.copy) : String(value)
    }

    const text = (field: VehicleEditField, value: unknown) => {
        if (value === null || value === undefined || value === '') return '—'
        if (typeof value === 'boolean') return t(value ? 'dialog.conflict.yes' : 'dialog.conflict.no')
        if (field === 'first_registration_date') return formatIsoDateOnlyLocalized(String(value).slice(0, 10), i18n.language)
        return choiceText(field, value)
    }
    const values = ({ field, mine, theirs }: VehicleFieldConflict) =>
        field === 'customer_id'
            ? { mine: ownerName(mine), theirs: ownerName(theirs) }
            : { mine: text(field, mine), theirs: text(field, theirs) }

    const hasOwnerRow = conflict.rows.some((row) => row.field === 'customer_id')
    const hasOtherRows = conflict.rows.some((row) => row.field !== 'customer_id')

    return (
        <Alert variant="destructive" data-testid="vehicle-field-conflict" className="space-y-1 text-left">
            <p className="font-medium">{conflict.message}</p>
            <ul className="space-y-1 break-words">
                {conflict.rows.map((row) => (
                    <li key={row.field}>{t('dialog.conflict.row', { field: label(row.field), ...values(row) })}</li>
                ))}
            </ul>
            {hasOtherRows && <p>{t(hasOwnerRow ? 'dialog.conflict.overwriteExceptOwner' : 'dialog.conflict.overwrite')}</p>}
        </Alert>
    )
}
