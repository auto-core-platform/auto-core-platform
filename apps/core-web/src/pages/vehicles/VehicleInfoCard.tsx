import { isHuAuDue } from '@/lib/i18n/inspection-wording'
import { VehicleHuAuStatus } from '@/components/vehicles/VehicleHuAuStatus'
import { getErrorMessage } from '@/lib/error-utils'
import { cn } from '@/lib/utils'
import { formatVehicleLabel } from '@/features/vehicle-incomplete/vehicle-incomplete'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { z, type ZodType } from 'zod'
import { useQueryClient } from '@tanstack/react-query'
import { LazyNamespaceContentGate } from '@/features/i18n/LazyNamespaceContentGate'
import { TyreSetsSummary } from '@/features/tyre-storage/TyreSetsSummary'
import { InlineDateEdit } from '@/components/inline-edit/InlineDateEdit'
import { InlineEdit } from '@/components/inline-edit/InlineEdit'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { LegacyNumbers } from '@/components/LegacyNumbers'
import { CapabilityGate } from '@/components/CapabilityGate'
import { VehicleGewaehrleistungSection } from '@/components/vehicles/VehicleGewaehrleistungSection'
import { VehiclePickerlSection } from '@/components/vehicles/VehiclePickerlSection'
import { VIN_LENGTH, isShortVin, normalizeVin, vinMessageKey, vinProblem } from '@/components/vehicles/vehicle-vin'
import { maxVehicleYear, VEHICLE_YEAR_MIN, vehicleYearProblem } from '@/components/vehicles/vehicle-year'
import { describeVinSaveError } from '@/components/vehicles/vehicle-vin-duplicate'
import { hasEngine } from '@/components/vehicles/vehicle-technical'
import { VehicleKindBadges } from '@/components/vehicles/VehicleKindBadges'
import { VehicleTechnicalSection } from './VehicleTechnicalSection'
import { PickerlAnnualField } from '@/components/vehicles/PickerlAnnualField'
import { VehicleRegulatorySection } from '@/components/vehicles/VehicleRegulatorySection'
import type { VehicleNovaClass } from '@/components/vehicles/VehicleRegulatorySection'
import {
  getFirstRegistrationDate,
  type VehicleDetailResponse,
} from './vehicle-detail-model'
import { FieldSaveFailures } from '@/features/interaction/use-optimistic-field-save'
import { useVehicleFieldSaves, type EditableVehicleField } from './useVehicleDetailMutations'
import { useUpdateVehicle, vehicleKeys } from '@/api/vehicles'
import { VehicleDataFetch } from './VehicleDataFetch'
import { VehicleMileageSection } from './VehicleMileageSection'
import { useVehiclePlateInlineSave } from './useVehiclePlateInlineSave'
import { VehicleIncompleteNotice } from '@/features/vehicle-incomplete/VehicleIncompleteNotice'
import { CustomFieldsSection } from '@/components/custom-fields/CustomFieldsSection'

type VehicleInfoCardProps = {
  vehicle: VehicleDetailResponse
  className?: string
}

type EditableFieldConfig = {
  field: EditableVehicleField
  label: string
  value: string | null | undefined
  placeholder: string
  ariaLabel: string
  emptyText?: string
  wide?: boolean
  schema?: ZodType<string>
  describeDraft?: (draft: string) => string
  onSave: (nextValue: string) => Promise<void> | void
}

type FieldsInput = {
  t: TFunction<'vehicles'>
  vehicle: VehicleDetailResponse
  saveField: (field: EditableVehicleField, nextValue: string) => Promise<void> | void
  savePlate: (nextValue: string) => Promise<void> | void
}

function buildEditableFields({ t, vehicle, saveField, savePlate }: FieldsInput): EditableFieldConfig[] {
  const requiredText = z.string().trim().min(1, t('detail.requiredText'))
  // Same check as the create dialog, before anything is sent.
  const vinSchema = z.string().superRefine((value, ctx) => {
    const problem = vinProblem(value, vehicle.year)
    if (problem) ctx.addIssue({ code: 'custom', message: t(vinMessageKey(problem, vehicle.year)) })
  })
  const describeVin = (draft: string) => {
    const counter = t('dialog.vinCount', { count: normalizeVin(draft).length, max: VIN_LENGTH })
    return isShortVin(draft, vehicle.year) ? `${counter} · ${t('dialog.vinShort')}` : counter
  }
  // Same bounds and text as the dialog; a refused year stays in the field.
  const yearSchema = z.string().refine(
    (value) => vehicleYearProblem(value) === null,
    t('dialog.yearRange', { min: VEHICLE_YEAR_MIN, max: maxVehicleYear() }),
  )
  const fields: EditableFieldConfig[] = [
    {
      field: 'year',
      schema: yearSchema,
      onSave: (nextValue) => saveField('year', nextValue),
      label: t('detail.year'),
      value: vehicle.year > 0 ? String(vehicle.year) : '',
      placeholder: t('detail.placeholders.year'),
      ariaLabel: t('detail.aria.year'),
    },
    {
      field: 'engine_code',
      onSave: (nextValue) => saveField('engine_code', nextValue),
      label: t('detail.engine'),
      value: vehicle.engine_code,
      placeholder: t('detail.placeholders.engineCode'),
      emptyText: t('detail.empty.engineCode'),
      ariaLabel: t('detail.aria.engineCode'),
    },
    {
      field: 'make',
      onSave: (nextValue) => saveField('make', nextValue),
      label: t('detail.make'),
      value: vehicle.make,
      placeholder: t('detail.placeholders.make'),
      ariaLabel: t('detail.aria.make'),
      schema: requiredText,
    },
    {
      field: 'model',
      onSave: (nextValue) => saveField('model', nextValue),
      label: t('detail.model'),
      value: vehicle.model,
      placeholder: t('detail.placeholders.model'),
      ariaLabel: t('detail.aria.model'),
      schema: requiredText,
    },
    {
      field: 'vin',
      onSave: (nextValue) => saveField('vin', nextValue),
      label: t('detail.vin'),
      value: vehicle.vin,
      placeholder: t('detail.placeholders.vin'),
      emptyText: t('detail.empty.vin'),
      ariaLabel: t('detail.aria.vin'),
      wide: true,
      schema: vinSchema,
      describeDraft: describeVin,
    },
    {
      field: 'plate',
      onSave: savePlate,
      label: t('detail.plate'),
      value: vehicle.plate,
      placeholder: t('detail.placeholders.plate'),
      emptyText: t('detail.empty.plate'),
      ariaLabel: t('detail.aria.plate'),
      wide: true,
    },
  ]
  return hasEngine(vehicle.vehicle_type) ? fields : fields.filter(({ field }) => field !== 'engine_code')
}

export function VehicleInfoCard({ vehicle, className }: VehicleInfoCardProps) {
  const { t } = useTranslation('vehicles')
  const updateVehicle = useUpdateVehicle()
  const queryClient = useQueryClient()
  // AUT-4283: the sent value is shown at once, so a second edit does not compare against the old one and conflict with itself.
  const saveCustomField = (key: string, value: string | number | boolean | null, seen: unknown) => {
    const queryKey = vehicleKeys.detail(vehicle.id)
    void queryClient.cancelQueries({ queryKey })
    const previous = queryClient.getQueryData<VehicleDetailResponse>(queryKey)?.custom_fields?.[key] ?? null
    const showValue = (shown: unknown) =>
      queryClient.setQueryData<VehicleDetailResponse>(queryKey, (cached) =>
        cached && { ...cached, custom_fields: { ...cached.custom_fields, [key]: shown } },
      )
    showValue(value)
    return updateVehicle
      .mutateAsync({
        id: vehicle.id,
        data: { custom_fields: { [key]: value }, expected_values: { custom_fields: { [key]: seen } } },
      })
      .catch((error: unknown) => {
        // A refused save takes the value back at once, so a retry is sent again; a newer edit's value stays.
        if (queryClient.getQueryData<VehicleDetailResponse>(queryKey)?.custom_fields?.[key] === value) showValue(previous)
        void queryClient.invalidateQueries({ queryKey })
        throw error
      })
  }
  const { saveRegulatoryField, saveVehicleField, failures, retry, dismiss } = useVehicleFieldSaves(vehicle.id)
  const plateSave = useVehiclePlateInlineSave({
    vehicleId: vehicle.id,
    currentPlate: vehicle.plate,
    save: (nextValue) => saveVehicleField('plate', nextValue),
  })
  const firstRegistrationDate = getFirstRegistrationDate(vehicle)
  const describeRegulatoryError = (error: unknown) => getErrorMessage(error, t('detail.updateFailed'))
  const saveRegulatory = (patch: Parameters<typeof saveRegulatoryField>[0]) => {
    const saved = saveRegulatoryField(patch)
    // The hook has shown the error; only an inline field also waits for the rejection (to stay open).
    saved.catch(() => undefined)
    return saved
  }
  const editableFields = buildEditableFields({
    t,
    vehicle,
    saveField: saveVehicleField,
    savePlate: plateSave.savePlate,
  })

  return (
    <Card className={cn('lg:col-span-1', className)}>
      <CardHeader>
        <CardTitle className='text-base font-semibold'>{t('detail.vehicleInfo')}</CardTitle>
      </CardHeader>
      <CardContent className='space-y-3 text-sm'>
        <VehicleKindBadges vehicle={vehicle} />
        <VehicleIncompleteNotice vehicle={vehicle} linkToVehicle={false} />
        <FieldSaveFailures
          failures={failures}
          message={(field) =>
            t('detail.fieldSaveFailed', {
              record: `${formatVehicleLabel(vehicle)}`,
              field: t(`detail.fieldLabels.${field}`),
            })
          }
          onRetry={retry}
          onDismiss={dismiss}
        />
        <VehicleMileageSection vehicleId={vehicle.id} reading={vehicle.mileage_reading} />
        <LegacyNumbers
          legacyIds={vehicle.legacy_ids}
          sourceLabel={(source) => t('detail.legacyNumberSource', { source })}
        />
        {vehicle.customer?.id ? (
          <LazyNamespaceContentGate namespaces={['inventory']}>
            <TyreSetsSummary vehicleId={vehicle.id} customerId={vehicle.customer.id} nameOtherOwner />
          </LazyNamespaceContentGate>
        ) : null}
        <div className='grid grid-cols-2 gap-3'>
          {editableFields.map(({ field, label, value, placeholder, emptyText, ariaLabel, wide, schema, describeDraft, onSave }) => (
            <div key={field} className={wide ? 'col-span-2' : undefined}>
              <div className='text-muted-foreground'>{label}</div>
              <InlineEdit
                value={value}
                onSave={onSave}
                placeholder={placeholder}
                emptyText={emptyText}
                ariaLabel={ariaLabel}
                schema={schema}
                describeDraft={describeDraft}
                describeSaveError={field === 'vin' ? describeVinSaveError : undefined}
              />
            </div>
          ))}
        </div>
        {plateSave.notice}
        <VehicleDataFetch vehicle={vehicle} />

        <VehicleTechnicalSection vehicle={vehicle} onSave={saveRegulatoryField} />

        {isHuAuDue(vehicle.pickerl_due) ? (
          <VehicleHuAuStatus due={vehicle.pickerl_due} />
        ) : (
          <CapabilityGate capability="pickerl57a">
            <PickerlAnnualField
              checked={vehicle.pickerl_annual === true}
              onChange={(pickerl_annual) => saveRegulatory({ pickerl_annual })}
            />
            <VehiclePickerlSection vehicleId={vehicle.id} pickerlDue={vehicle.pickerl_due} />
          </CapabilityGate>
        )}

        <VehicleGewaehrleistungSection sales={vehicle.sales ?? []} />

        <VehicleRegulatorySection
          mode='inline'
          collapseEmpty
          values={{
            first_registration_date: firstRegistrationDate,
            co2_wltp_g_km: vehicle.co2_wltp_g_km ?? null,
            co2_nedc_g_km: vehicle.co2_nedc_g_km ?? null,
            typenschein_no: vehicle.typenschein_no ?? null,
            nova_class: (vehicle.nova_class as VehicleNovaClass | null) ?? null,
            emission_class: vehicle.emission_class ?? null,
          }}
          onChange={saveRegulatory}
          renderInlineField={(field, label, value, onSave) => (
            // The open date field takes the whole row, so TT.MM.JJJJ is never cut off.
            <div key={field} className={field === 'first_registration_date' ? 'has-[input]:col-span-2' : undefined}>
              <div className='text-muted-foreground'>{label}</div>
              {field === 'first_registration_date' ? (
                <InlineDateEdit
                  value={value}
                  onSave={onSave}
                  ariaLabel={label}
                  emptyText={t('shared.emDash')}
                  describeSaveError={describeRegulatoryError}
                />
              ) : (
                <InlineEdit
                  value={value}
                  onSave={onSave}
                  ariaLabel={label}
                  emptyText={t('shared.emDash')}
                  describeSaveError={describeRegulatoryError}
                />
              )}
            </div>
          )}
        />

        <CustomFieldsSection
          entity='VEHICLE'
          values={vehicle.custom_fields}
          onSaveField={saveCustomField}
        />
      </CardContent>
    </Card>
  )
}
