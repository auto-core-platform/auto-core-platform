import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { ClientValidationError } from '@/api/api-error'
import type { components } from '@/api/generated/openapi'
import { CapabilityGate } from '@/components/CapabilityGate'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { DateField } from '@/components/ui/date-field'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  type BilingualCopy,
  useLocalizedCopy,
  VEHICLE_NOVA_CLASS_OPTIONS,
  VEHICLE_SELECT_PLACEHOLDER,
  VEHICLE_REGULATORY_FIELDS,
  VEHICLE_REGULATORY_SECTION,
} from './vehicle-regulatory-copy'

export type VehicleNovaClass = NonNullable<
  components['schemas']['CreateVehicleDto']['nova_class']
>

export type VehicleRegulatoryValues = {
  first_registration_date?: string | null
  co2_wltp_g_km?: number | null
  co2_nedc_g_km?: number | null
  typenschein_no?: string | null
  nova_class?: VehicleNovaClass | null
  emission_class?: string | null
}

type VehicleRegulatorySectionProps = {
  values: VehicleRegulatoryValues
  /** Inline fields await a returned promise, so a refused save keeps the field open. */
  onChange: (patch: Partial<VehicleRegulatoryValues>) => void | Promise<unknown>
  mode: 'form' | 'inline'
  /** Form mode: CO₂ fields to flag with the range message (set by the dialog on submit). */
  co2Errors?: Partial<Record<'co2_wltp_g_km' | 'co2_nedc_g_km', true>>
  co2ErrorMessage?: string
  /** Inline mode: empty CO₂, Typenschein and emission class fields start collapsed. */
  collapseEmpty?: boolean
  renderInlineField?: (
    field: keyof VehicleRegulatoryValues,
    label: string,
    value: string,
    onSave: (next: string) => Promise<void>,
  ) => ReactNode
}

function toInputString(value: string | number | null | undefined) {
  if (value === null || value === undefined) {
    return ''
  }
  return String(value)
}

export function parseCo2FieldInput(next: string): number | null {
  if (next === '') {
    return null
  }
  const parsed = Number(next)
  if (!Number.isInteger(parsed)) {
    throw new Error('CO2 value must be a whole number')
  }
  return parsed
}

const CO2_INLINE_VALIDATION_ERROR: BilingualCopy = {
  en: 'CO₂ must be a whole number between 0 and 600',
  de: 'CO₂ muss eine ganze Zahl zwischen 0 und 600 sein',
}

function applyInlineCo2Change(
  field: 'co2_wltp_g_km' | 'co2_nedc_g_km',
  next: string,
  onChange: VehicleRegulatorySectionProps['onChange'],
  errorMessage: string,
) {
  let parsed: number | null
  try {
    parsed = parseCo2FieldInput(next)
  } catch {
    toast.error(errorMessage)
    // Carries the reason to the field, which stays open.
    throw new ClientValidationError(errorMessage)
  }
  return onChange({ [field]: parsed })
}

function NovaClassSelect({
  value,
  onChange,
  className,
  ariaLabel,
}: {
  value: VehicleNovaClass | null | undefined
  onChange: (next: VehicleNovaClass | null) => void
  className?: string
  ariaLabel?: string
}) {
  const localized = useLocalizedCopy()

  return (
    <Select
      value={value ?? ''}
      onValueChange={(next) => onChange((next || null) as VehicleNovaClass | null)}
    >
      <SelectTrigger className={className} aria-label={ariaLabel}>
        <SelectValue placeholder={localized(VEHICLE_SELECT_PLACEHOLDER)} />
      </SelectTrigger>
      <SelectContent>
        {VEHICLE_NOVA_CLASS_OPTIONS.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {localized(option.copy)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

type InlineEmissionFieldsProps = Pick<VehicleRegulatorySectionProps, 'values' | 'onChange' | 'collapseEmpty'> & {
  renderInlineField: NonNullable<VehicleRegulatorySectionProps['renderInlineField']>
}

/** CO₂, Typenschein and emission class; with `collapseEmpty` the empty ones wait behind a toggle (AUT-3650). */
function InlineEmissionFields({ values, onChange, renderInlineField, collapseEmpty }: InlineEmissionFieldsProps) {
  const localized = useLocalizedCopy()
  const { t } = useTranslation('vehicles')
  const co2Error = localized(CO2_INLINE_VALIDATION_ERROR)
  const fields = [
    {
      field: 'co2_wltp_g_km' as const,
      label: VEHICLE_REGULATORY_FIELDS.co2Wltp,
      save: async (next: string) => { await applyInlineCo2Change('co2_wltp_g_km', next, onChange, co2Error) },
    },
    {
      field: 'co2_nedc_g_km' as const,
      label: VEHICLE_REGULATORY_FIELDS.co2Nedc,
      save: async (next: string) => { await applyInlineCo2Change('co2_nedc_g_km', next, onChange, co2Error) },
    },
    {
      field: 'typenschein_no' as const,
      label: VEHICLE_REGULATORY_FIELDS.typenscheinNo,
      save: async (next: string) => { await onChange({ typenschein_no: next || null }) },
    },
    {
      field: 'emission_class' as const,
      label: VEHICLE_REGULATORY_FIELDS.emissionClass,
      save: async (next: string) => { await onChange({ emission_class: next || null }) },
    },
  ]
  const render = ({ field, label, save }: (typeof fields)[number]) =>
    renderInlineField(field, localized(label), toInputString(values[field]), save)
  const hidden = collapseEmpty ? fields.filter(({ field }) => toInputString(values[field]) === '') : []
  return (
    <>
      {fields.filter((entry) => !hidden.includes(entry)).map(render)}
      {hidden.length > 0 ? (
        <Collapsible className="col-span-2">
          <CollapsibleTrigger asChild>
            <Button type="button" variant="ghost" size="sm" className="px-0 max-sm:min-h-11">
              {t('detail.emptyEmissionFields', { count: hidden.length })}
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent className="grid grid-cols-2 gap-3 pt-2">{hidden.map(render)}</CollapsibleContent>
        </Collapsible>
      ) : null}
    </>
  )
}

export function VehicleRegulatorySection({
  values,
  onChange,
  mode,
  co2Errors,
  co2ErrorMessage,
  renderInlineField,
  collapseEmpty,
}: VehicleRegulatorySectionProps) {
  const localized = useLocalizedCopy()
  const sectionTitle = localized(VEHICLE_REGULATORY_SECTION)

  if (mode === 'inline' && renderInlineField) {
    return (
      <div className="space-y-3 pt-3 border-t">
        <h3 className="text-sm font-semibold text-foreground">{sectionTitle}</h3>
        <div className="grid grid-cols-2 gap-3 text-sm">
          {renderInlineField(
            'first_registration_date',
            localized(VEHICLE_REGULATORY_FIELDS.firstRegistrationDate),
            toInputString(values.first_registration_date),
            async (next) => { await onChange({ first_registration_date: next || null }) },
          )}
          <InlineEmissionFields
            values={values}
            onChange={onChange}
            renderInlineField={renderInlineField}
            collapseEmpty={collapseEmpty}
          />
        </div>
        <CapabilityGate capability="nova">
          <div>
            <div className="text-muted-foreground text-xs mb-1">
              {localized(VEHICLE_REGULATORY_FIELDS.novaClass)}
            </div>
            <NovaClassSelect
              value={values.nova_class}
              onChange={(nova_class) => onChange({ nova_class })}
              className="h-9"
              ariaLabel={localized(VEHICLE_REGULATORY_FIELDS.novaClass)}
            />
          </div>
        </CapabilityGate>
      </div>
    )
  }

  return (
    <div className="space-y-4 rounded-lg border p-4">
      <h3 className="text-sm font-semibold text-foreground">{sectionTitle}</h3>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-1 text-sm">
          <span className="text-muted-foreground">
            {localized(VEHICLE_REGULATORY_FIELDS.firstRegistrationDate)}
          </span>
          <DateField
            aria-label={localized(VEHICLE_REGULATORY_FIELDS.firstRegistrationDate)}
            value={toInputString(values.first_registration_date)}
            onChange={(next) => onChange({ first_registration_date: next || null })}
          />
        </div>
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">{localized(VEHICLE_REGULATORY_FIELDS.co2Wltp)}</span>
          <Input
            type="number"
            min={0}
            max={600}
            aria-label={localized(VEHICLE_REGULATORY_FIELDS.co2Wltp)}
            aria-invalid={co2Errors?.co2_wltp_g_km ? true : undefined}
            value={toInputString(values.co2_wltp_g_km)}
            onChange={(event) => {
              try {
                onChange({ co2_wltp_g_km: parseCo2FieldInput(event.target.value) })
              } catch {
                // ignore invalid partial input while typing
              }
            }}
          />
          {co2Errors?.co2_wltp_g_km && <span role="alert" className="text-sm text-destructive">{co2ErrorMessage}</span>}
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">{localized(VEHICLE_REGULATORY_FIELDS.co2Nedc)}</span>
          <Input
            type="number"
            min={0}
            max={600}
            aria-label={localized(VEHICLE_REGULATORY_FIELDS.co2Nedc)}
            aria-invalid={co2Errors?.co2_nedc_g_km ? true : undefined}
            value={toInputString(values.co2_nedc_g_km)}
            onChange={(event) => {
              try {
                onChange({ co2_nedc_g_km: parseCo2FieldInput(event.target.value) })
              } catch {
                // ignore invalid partial input while typing
              }
            }}
          />
          {co2Errors?.co2_nedc_g_km && <span role="alert" className="text-sm text-destructive">{co2ErrorMessage}</span>}
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">
            {localized(VEHICLE_REGULATORY_FIELDS.typenscheinNo)}
          </span>
          <Input
            aria-label={localized(VEHICLE_REGULATORY_FIELDS.typenscheinNo)}
            value={toInputString(values.typenschein_no)}
            onChange={(event) => onChange({ typenschein_no: event.target.value || null })}
          />
        </label>
        <CapabilityGate capability="nova">
          <label className="space-y-1 text-sm">
            <span className="text-muted-foreground">{localized(VEHICLE_REGULATORY_FIELDS.novaClass)}</span>
            <NovaClassSelect
              value={values.nova_class}
              onChange={(nova_class) => onChange({ nova_class })}
            />
          </label>
        </CapabilityGate>
        <label className="space-y-1 text-sm sm:col-span-2">
          <span className="text-muted-foreground">
            {localized(VEHICLE_REGULATORY_FIELDS.emissionClass)}
          </span>
          <Input
            aria-label={localized(VEHICLE_REGULATORY_FIELDS.emissionClass)}
            value={toInputString(values.emission_class)}
            onChange={(event) => onChange({ emission_class: event.target.value || null })}
          />
        </label>
      </div>
    </div>
  )
}
